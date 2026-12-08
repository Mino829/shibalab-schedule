import { asMember, isoOptional, isoTime, runQuery } from "./db.server";
import type { Actor } from "./db.server";
import { localDate } from "./schedule";
import type { Poll, Slot } from "./schedule";

type EventRow = { id: string; title: string; starts_on: string; ends_before: string; deadline: number | null };
type PollRow = Pick<Poll, "id" | "title" | "state"> & { deadline: number };
type SlotRow = { id: string; poll_id: string; starts_at: number; ends_at: number };
type ActivityRow = Omit<SlotRow, "poll_id"> & { title: string; cancelled_at: number | null };

export async function calendarWindow(db: D1Database, actor: Actor, circle: string, from: string, until: string) {
  const start = localDate(from).toMillis();
  const end = localDate(until).toMillis();
  const overlap = "s.starts_at < ? and s.ends_at > ? and s.retired_at is null";
  const open = "p.state = 'open' and p.published_at is not null";
  const [events, polls, slots, activities] = await runQuery(db.batch([
    asMember(db, actor, circle, `select e.id, e.title, e.starts_on, e.ends_before,
      case when e.deadline >= ? and e.deadline < ? then e.deadline end deadline
      from actor join events e on e.circle_id = actor.circle_id
      where (e.starts_on < ? and e.ends_before > ?) or (e.deadline >= ? and e.deadline < ?)
      order by e.starts_on, e.title`, start, end, until, from, start, end),
    asMember(db, actor, circle, `select p.id, p.title, p.state, p.deadline from actor join polls p on p.circle_id = actor.circle_id
      where ${open} and ((p.deadline >= ? and p.deadline < ?) or exists (
        select 1 from poll_slots s where s.poll_id = p.id and ${overlap})) order by p.deadline`, start, end, end, start),
    asMember(db, actor, circle, `select s.id, s.poll_id, s.starts_at, s.ends_at from actor
      join polls p on p.circle_id = actor.circle_id join poll_slots s on s.poll_id = p.id
      where ${open} and ${overlap} order by s.starts_at`, end, start),
    asMember(db, actor, circle, `select a.id, a.title, a.starts_at, a.ends_at, a.cancelled_at from actor
      join activities a on a.circle_id = actor.circle_id
      where a.cancelled_at is null and a.starts_at < ? and a.ends_at > ? order by a.starts_at`, end, start),
  ]));
  const byPoll = new Map<string, Slot[]>();
  for (const row of slots.results as SlotRow[]) {
    const rows = byPoll.get(row.poll_id) ?? [];
    rows.push({ id: row.id, starts_at: isoTime(row.starts_at), ends_at: isoTime(row.ends_at) });
    byPoll.set(row.poll_id, rows);
  }
  return {
    events: (events.results as EventRow[]).map(row => ({ ...row, deadline: isoOptional(row.deadline) })),
    polls: (polls.results as PollRow[]).map(row => ({ ...row, deadline: isoTime(row.deadline), slots: byPoll.get(row.id) ?? [] })),
    activities: (activities.results as ActivityRow[]).map(row => ({ ...row,
      starts_at: isoTime(row.starts_at), ends_at: isoTime(row.ends_at), cancelled_at: isoOptional(row.cancelled_at) })),
  };
}
