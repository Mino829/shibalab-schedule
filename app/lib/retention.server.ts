import { dayMs, dbNow, runQuery } from "./db.server";

export async function expireRecords(db: D1Database) {
  const [sessions, guests] = await runQuery(db.batch([
    db.prepare(`delete from sessions where token_hash in (
      select token_hash from sessions where expires_at <= ${dbNow} order by expires_at limit 500)`),
    db.prepare(`delete from poll_respondents where id in (
      select r.id from poll_respondents r join polls p on p.id = r.poll_id left join activities a on a.poll_id = p.id
      where r.user_id is null and coalesce(a.cancelled_at, a.ends_at, p.cancelled_at,
        (select max(s.ends_at) from poll_slots s where s.poll_id = p.id and s.retired_at is null), p.deadline)
        <= ${dbNow} - ? limit 500)`).bind(90 * dayMs),
  ]));
  return { sessions: sessions.meta.changes, guestResponses: guests.meta.changes };
}
