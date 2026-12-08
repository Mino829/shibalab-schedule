import { asMember, changed, DatabaseError, dbNow, guardedBatch, runQuery } from "./db.server";
import type { Actor } from "./db.server";
import type { Votes } from "./schedule";

const accepting = `p.state = 'open' and p.deadline > ${dbNow}`;
const validLink = `l.token_hash = ? and l.revoked_at is null and l.expires_at > ${dbNow}`;

async function saveVotes(db: D1Database, votes: Votes, condition: (guard: string) => D1PreparedStatement,
  respondent: (guard: string) => D1PreparedStatement[], lookup: string, by: string) {
  const answers = Object.entries(votes);
  if (answers.length < 1 || answers.length > 30 || answers.some(([, answer]) => !["yes", "maybe", "no"].includes(answer))) {
    throw new DatabaseError("invalid_votes", 400);
  }
  const json = JSON.stringify(votes);
  try {
    const [result] = await guardedBatch(db, condition, guard => [
      ...respondent(guard),
      db.prepare(`delete from votes where respondent_id = (select r.id from write_guards g
        join poll_respondents r on r.poll_id = g.target_id where g.id = ? and ${lookup})
        and slot_id in (select id from poll_slots s where s.poll_id = votes.poll_id and s.retired_at is null)`).bind(guard, by),
      // A missing or retired slot produces NULL and the NOT NULL constraint rolls back the full vote.
      db.prepare(`insert into votes (poll_id, slot_id, respondent_id, answer)
        select g.target_id, (select s.id from poll_slots s where s.poll_id = g.target_id
          and s.id = ballot.key and s.retired_at is null), r.id, ballot.value
        from write_guards g join poll_respondents r on r.poll_id = g.target_id cross join json_each(?) ballot
        where g.id = ? and ${lookup}`).bind(json, guard, by),
    ]);
    return !!result.meta.changes;
  } catch (error) {
    if (error instanceof DatabaseError && error.reason === "invalid_data") throw new DatabaseError("invalid_votes", 400);
    throw error;
  }
}

export async function memberVote(db: D1Database, actor: Actor, circle: string, poll: string, votes: Votes) {
  const ok = await saveVotes(db, votes, guard => asMember(db, actor, circle, `insert into write_guards
    select ?, p.id from actor join polls p on p.circle_id = actor.circle_id where p.id = ? and ${accepting}`, guard, poll),
  guard => [
    db.prepare(`insert into poll_participants (circle_id, poll_id, user_id)
      select ?, target_id, ? from write_guards where id = ? on conflict(poll_id, user_id) do nothing`)
      .bind(circle, actor.id, guard),
    db.prepare(`insert into poll_respondents (id, circle_id, poll_id, user_id)
      select ?, ?, target_id, ? from write_guards where id = ? on conflict(poll_id, user_id) do nothing`)
      .bind(crypto.randomUUID(), circle, actor.id, guard),
  ], "r.user_id = ?", actor.id);
  if (!ok) throw new DatabaseError("poll_closed", 409);
}

export async function guestVote(db: D1Database, hash: string, edit: string, name: string, votes: Votes) {
  const ok = await saveVotes(db, votes, guard => db.prepare(`insert into write_guards
    select ?, p.id from poll_share_links l join polls p on p.id = l.poll_id
    where ${validLink} and ${accepting} and not exists (select 1 from poll_respondents r where r.poll_id = p.id
      and r.edit_hash = ? and r.invalidated_at is not null)`).bind(guard, hash, edit),
  guard => [db.prepare(`insert into poll_respondents (id, circle_id, poll_id, guest_name, edit_hash)
    select ?, p.circle_id, p.id, ?, ? from write_guards g join polls p on p.id = g.target_id
    where g.id = ? on conflict(poll_id, edit_hash) do update set guest_name = excluded.guest_name`)
    .bind(crypto.randomUUID(), name, edit, guard)], "r.edit_hash = ? and r.user_id is null", edit);
  if (ok) return;
  const unavailable = await runQuery(db.prepare(`select 1 from poll_share_links l join polls p on p.id = l.poll_id
    join poll_respondents r on r.poll_id = p.id where ${validLink} and ${accepting}
    and r.edit_hash = ? and r.invalidated_at is not null`).bind(hash, edit).first());
  throw new DatabaseError(unavailable ? "response_unavailable" : "poll_closed", 409);
}
