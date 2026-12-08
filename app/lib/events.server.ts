import type { z } from "zod";
import { asMember, changed, guardedBatch, manages, isoOptional, runQuery } from "./db.server";
import type { Actor } from "./db.server";
import type { eventInput } from "./forms";
import type { CalendarEvent } from "./schedule";

type EventInput = z.output<typeof eventInput>;
type EventRow = Omit<CalendarEvent, "closed_weekdays" | "deadline" | "interested" | "can_manage" | "interest_count"> & {
  deadline: number | null; closed_weekdays: string; interested: number; can_manage: number; interest_count: number;
};

const eventProjection = `e.id, e.title, e.kind, e.venue, e.starts_on, e.ends_before, e.deadline,
  e.price, e.hours, e.closed_days, e.opens_at, e.closes_at, e.closed_weekdays, e.reservation, e.source_url,
  exists (select 1 from event_interests i where i.event_id = e.id and i.user_id = actor.user_id) interested,
  (select count(*) from event_interests i join memberships m on m.circle_id = i.circle_id and m.user_id = i.user_id
    where i.event_id = e.id and m.status = 'active') interest_count,
  ${manages("e.created_by")} as can_manage`;

export async function listEvents(db: D1Database, actor: Actor, circle: string, item?: string) {
  const { results } = await runQuery(asMember(db, actor, circle, `select ${eventProjection}
    from actor join events e on e.circle_id = actor.circle_id
    ${item ? "where e.id = ?" : "order by e.starts_on, e.title"}`, ...(item ? [item] : [])).all<EventRow>());
  return results.map((event): CalendarEvent => ({ ...event, deadline: isoOptional(event.deadline),
    closed_weekdays: JSON.parse(event.closed_weekdays) as number[], interested: !!event.interested, can_manage: !!event.can_manage,
    interest_count: Number(event.interest_count) }));
}

export async function saveEvent(db: D1Database, actor: Actor, circle: string, existing: string | null, input: EventInput) {
  const id = existing ?? crypto.randomUUID();
  const fields = [input.title, input.kind, input.venue, input.starts_on, input.ends_before, input.price, input.hours,
    input.closed_days, input.opens_at, input.closes_at, JSON.stringify(input.closed_weekdays), input.reservation,
    input.source_url, input.deadline ? Date.parse(input.deadline) : null];
  const query = existing
    ? asMember(db, actor, circle, `update events as e set title = ?, kind = ?, venue = ?, starts_on = ?, ends_before = ?,
      price = ?, hours = ?, closed_days = ?, opens_at = ?, closes_at = ?, closed_weekdays = ?, reservation = ?, source_url = ?, deadline = ?
      where e.id = ? and exists (select 1 from actor where actor.circle_id = e.circle_id and ${manages("e.created_by")})`, ...fields, id)
    : asMember(db, actor, circle, `insert into events (id, circle_id, created_by, title, kind, venue, starts_on, ends_before,
      price, hours, closed_days, opens_at, closes_at, closed_weekdays, reservation, source_url, deadline)
      select ?, actor.circle_id, actor.user_id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? from actor`, id, ...fields);
  changed(await runQuery(query.run()));
  return id;
}

export async function eventInterest(db: D1Database, actor: Actor, circle: string, event: string, interested: boolean) {
  // The guard confirms the event belongs to the actor's circle, so an unknown event is reported instead of ignored.
  const [result] = await guardedBatch(db, guard => asMember(db, actor, circle, `insert into write_guards
    select ?, e.id from actor join events e on e.circle_id = actor.circle_id where e.id = ?`, guard, event), guard => [
    interested
      ? asMember(db, actor, circle, `insert into event_interests (circle_id, event_id, user_id)
        select actor.circle_id, g.target_id, actor.user_id from actor, write_guards g where g.id = ?
        on conflict(event_id, user_id) do nothing`, guard)
      : asMember(db, actor, circle, `delete from event_interests where event_id = (select target_id from write_guards where id = ?)
        and exists (select 1 from actor where actor.circle_id = event_interests.circle_id and actor.user_id = event_interests.user_id)`, guard),
  ]);
  changed(result, "not_found", 404);
}
