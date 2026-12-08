begin;

create index events_by_deadline on shibalab.events(circle_id, deadline) where deadline is not null;

create function public.app_calendar_window(p_circle uuid, p_from date, p_until date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  window_start timestamptz := p_from::timestamp at time zone 'Asia/Tokyo';
  window_end timestamptz := p_until::timestamp at time zone 'Asia/Tokyo';
begin
  perform shibalab.assert_member(p_circle);
  if p_from is null or p_until is null or p_until - p_from not between 1 and 62 then
    raise exception 'invalid_calendar_window' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'starts_on', e.starts_on,
        'ends_before', e.ends_before, 'deadline', e.deadline) order by e.starts_on, e.title), '[]'::jsonb)
      from shibalab.events e where e.circle_id = p_circle and (
        (e.starts_on < p_until and e.ends_before > p_from) or (e.deadline >= window_start and e.deadline < window_end)
      )
    ),
    'polls', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'state', p.state,
        'deadline', p.deadline, 'slots', candidates.slots) order by p.deadline), '[]'::jsonb)
      from shibalab.polls p cross join lateral (
        select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at)
          order by s.starts_at), '[]'::jsonb) slots
        from shibalab.poll_slots s where s.poll_id = p.id and s.retired_at is null
          and s.starts_at < window_end and s.ends_at > window_start
      ) candidates
      where p.circle_id = p_circle and p.state = 'open' and p.published_at is not null
        and ((p.deadline >= window_start and p.deadline < window_end) or candidates.slots <> '[]'::jsonb)
    ),
    'activities', (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'starts_at', a.starts_at,
        'ends_at', a.ends_at, 'cancelled_at', a.cancelled_at) order by a.starts_at), '[]'::jsonb)
      from shibalab.activities a where a.circle_id = p_circle and a.cancelled_at is null
        and a.starts_at < window_end and a.ends_at > window_start
    )
  );
end;
$$;

revoke execute on function public.app_calendar_window(uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.app_calendar_window(uuid, date, date) to authenticated;

commit;
