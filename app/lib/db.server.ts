export const dbNow = "cast(unixepoch('subsec') * 1000 as integer)";
export const dayMs = 86_400_000;

export type Actor = { id: string; sessionHash: string };
export type Binding = string | number | null;

export class DatabaseError extends Error {
  constructor(readonly reason: string, readonly status: number) { super(reason); }
}

export async function runQuery<T>(query: Promise<T>): Promise<T> {
  try {
    return await query;
  } catch (cause) {
    if (cause instanceof Error && /(?:CHECK|FOREIGN KEY|UNIQUE|NOT NULL) constraint failed/i.test(cause.message)) {
      throw new DatabaseError("invalid_data", 400);
    }
    throw new DatabaseError("database_unavailable", 503);
  }
}

export const activeSession = `select 1 from sessions s where s.token_hash = ? and s.user_id = ? and s.expires_at > ${dbNow}`;
export const adminRole = "actor.role in ('owner', 'admin')";
export const manages = (creator: string) => `(${adminRole} or actor.user_id = ${creator})`;

export function asMember(db: D1Database, actor: Actor, circle: string, sql: string, ...parameters: Binding[]) {
  return db.prepare(`with actor as (
    select m.circle_id, m.user_id, m.role from memberships m
    where m.user_id = ? and m.circle_id = ? and m.status = 'active' and exists (${activeSession})
  ) ${sql}`).bind(actor.id, circle, actor.sessionHash, actor.id, ...parameters);
}

// Only a successful authorization/condition check creates a marker. The batch also removes it.
export function guardedBatch(db: D1Database, condition: (id: string) => D1PreparedStatement,
  changes: (id: string) => D1PreparedStatement[]) {
  const id = crypto.randomUUID();
  return runQuery(db.batch([condition(id), ...changes(id), db.prepare("delete from write_guards where id = ?").bind(id)]));
}

export function changed(result: D1Result, reason = "forbidden", status = 403) {
  if (!result.meta.changes) throw new DatabaseError(reason, status);
}

export const isoTime = (time: number) => new Date(time).toISOString();
export const isoOptional = (time: number | null) => time === null ? null : isoTime(time);

/** Shared JST (+9h, sub-second) slot projection for validating poll slots and activity times against event constraints. */
export function slotTimesCte(source: string) {
  return `, slot_times as (select
    date(starts_at / 1000.0, 'unixepoch', '+9 hours') start_day,
    date((ends_at - 1) / 1000.0, 'unixepoch', '+9 hours') last_day,
    date(ends_at / 1000.0, 'unixepoch', '+9 hours') end_day,
    time(starts_at / 1000.0, 'unixepoch', '+9 hours', 'subsec') start_time,
    time(ends_at / 1000.0, 'unixepoch', '+9 hours', 'subsec') end_time from ${source})`;
}

export function slotsInEventWindow(eventId: string, circleExpr = "actor.circle_id") {
  return `(${eventId} is null or exists (
    select 1 from events e where e.id = ${eventId} and e.circle_id = ${circleExpr} and not exists (
      select 1 from slot_times s where s.start_day < e.starts_on or s.last_day >= e.ends_before
        or exists (select 1 from json_each(e.closed_weekdays) closed where
          (cast(closed.value as integer) % 7 - cast(strftime('%w', s.start_day) as integer) + 7) % 7
            <= julianday(s.last_day) - julianday(s.start_day))
        or (e.opens_at is not null and (s.start_day <> s.end_day
          or s.start_time < substr(e.opens_at, 1, 5) || ':00.000'
          or s.end_time > substr(e.closes_at, 1, 5) || ':00.000'))
    )
  ))`;
}
