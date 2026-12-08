import { asMember, changed, DatabaseError, dbNow, guardedBatch, isoOptional, isoTime, manages, runQuery } from "./db.server";
import type { Actor } from "./db.server";
import type { Activity, ActivityAttendee } from "./schedule";

type ActivityRow = Omit<Activity, "starts_at" | "ends_at" | "updated_at" | "cancelled_at" | "can_manage" | "attendees"> & {
  starts_at: number; ends_at: number; updated_at: number; cancelled_at: number | null; can_manage: number;
};
type ActivityAction = { kind: "attendance"; attendance: "going" | "not_going" }
  | { kind: "move"; start: string; end: string } | { kind: "cancel" };

const manageable = `from actor join activities a on a.circle_id = actor.circle_id join polls p on p.id = a.poll_id
  where a.id = ? and a.cancelled_at is null and ${manages("p.created_by")}`;

// Binds start, end, end, start, end. The latest event constraints are checked in the same batch as the update. Times are JST (fixed +9 hours).
const withinEvent = `(a.event_id is null or exists (
  select 1 from events e, (select
    date(? / 1000.0, 'unixepoch', '+9 hours') start_day,
    date((? - 1) / 1000.0, 'unixepoch', '+9 hours') last_day,
    date(? / 1000.0, 'unixepoch', '+9 hours') end_day,
    time(? / 1000.0, 'unixepoch', '+9 hours') start_time,
    time(? / 1000.0, 'unixepoch', '+9 hours') end_time) s
  where e.id = a.event_id and e.circle_id = a.circle_id
    and s.start_day >= e.starts_on and s.last_day < e.ends_before
    and not exists (select 1 from json_each(e.closed_weekdays) closed where
      (cast(closed.value as integer) % 7 - cast(strftime('%w', s.start_day) as integer) + 7) % 7
        <= julianday(s.last_day) - julianday(s.start_day))
    and (e.opens_at is null or (s.start_day = s.end_day
      and s.start_time >= substr(e.opens_at, 1, 5) || ':00' and s.end_time <= substr(e.closes_at, 1, 5) || ':00'))
))`;

export async function getActivity(db: D1Database, actor: Actor, circle: string, id: string) {
  const [activity, attendees] = await runQuery(db.batch([
    asMember(db, actor, circle, `select a.id, a.poll_id, a.event_id, a.title, a.venue, a.starts_at,
      a.ends_at, a.cancelled_at, a.updated_at, a.version, ${manages("p.created_by")} as can_manage,
      (select attendance from activity_attendees r where r.activity_id = a.id and r.user_id = actor.user_id) attendance
      from actor join activities a on a.circle_id = actor.circle_id join polls p on p.id = a.poll_id where a.id = ?`, id),
    asMember(db, actor, circle, `select m.user_id, m.display_name, r.attendance
      from actor join activities a on a.circle_id = actor.circle_id and a.id = ?
      join memberships m on m.circle_id = a.circle_id and m.status = 'active'
      left join activity_attendees r on r.activity_id = a.id and r.user_id = m.user_id
      order by m.display_name, m.user_id`, id),
  ]));
  const row = (activity.results as ActivityRow[])[0];
  if (!row) return null;
  const result: Activity = { ...row, starts_at: isoTime(row.starts_at), ends_at: isoTime(row.ends_at),
    updated_at: isoTime(row.updated_at), cancelled_at: isoOptional(row.cancelled_at), can_manage: !!row.can_manage,
    attendees: attendees.results as ActivityAttendee[] };
  return result;
}

export async function updateActivity(db: D1Database, actor: Actor, circle: string, id: string, action: ActivityAction) {
  if (action.kind === "attendance") {
    changed(await runQuery(asMember(db, actor, circle, `insert into activity_attendees (circle_id, activity_id, user_id, attendance)
      select a.circle_id, a.id, actor.user_id, ? from actor join activities a on a.circle_id = actor.circle_id
      where a.id = ? and a.cancelled_at is null on conflict(activity_id, user_id) do update set attendance = excluded.attendance`,
    action.attendance, id).run()));
    return;
  }
  if (action.kind === "move") {
    const start = Date.parse(action.start);
    const end = Date.parse(action.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new DatabaseError("invalid_data", 400);
    const results = await guardedBatch(db, guard => asMember(db, actor, circle, `insert into write_guards
      select ?, a.id ${manageable} and ${withinEvent}`,
    guard, id, start, end, end, start, end), guard => [
      db.prepare(`update activities set starts_at = ?, ends_at = ?, updated_at = ${dbNow}, version = version + 1
        where id = (select target_id from write_guards where id = ?)`).bind(start, end, guard),
      audit(db, circle, actor, "activity_move", guard),
      // Distinguishes an event window failure from a missing permission when the guard was not created.
      asMember(db, actor, circle, `select a.event_id ${manageable}`, id),
    ]);
    if (!results[0].meta.changes) {
      const allowed = results[3].results as { event_id: string | null }[];
      if (allowed.length && allowed[0].event_id) throw new DatabaseError("outside_event_window", 400);
      throw new DatabaseError("forbidden", 403);
    }
    return;
  }
  const [result] = await guardedBatch(db, guard => asMember(db, actor, circle, `insert into write_guards
    select ?, a.id ${manageable}`, guard, id), guard => [
    db.prepare(`update activities set cancelled_at = ${dbNow}, updated_at = ${dbNow}, version = version + 1
      where id = (select target_id from write_guards where id = ?)`).bind(guard),
    audit(db, circle, actor, "activity_cancel", guard),
  ]);
  changed(result);
}

function audit(db: D1Database, circle: string, actor: Actor, operation: string, guard: string) {
  return db.prepare(`insert into audit_logs (circle_id, actor_id, operation, target_id)
    select ?, ?, ?, target_id from write_guards where id = ?`).bind(circle, actor.id, operation, guard);
}
