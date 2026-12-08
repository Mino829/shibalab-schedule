begin;

create function shibalab.save_votes(p_poll uuid, p_respondent uuid, p_votes jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_votes), '') <> 'object' or p_votes = '{}'::jsonb then
    raise exception 'invalid_votes' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each_text(p_votes) as entry(slot, answer)
    left join shibalab.poll_slots s on s.poll_id = p_poll and s.id::text = entry.slot and s.retired_at is null
    where s.id is null or entry.answer is null or entry.answer not in ('yes','maybe','no')
  ) then raise exception 'invalid_votes' using errcode = '22023'; end if;

  delete from shibalab.votes v using shibalab.poll_slots s
  where v.poll_id = p_poll and v.respondent_id = p_respondent and s.id = v.slot_id and s.retired_at is null;
  insert into shibalab.votes (poll_id, slot_id, respondent_id, answer)
  select p_poll, slot::uuid, p_respondent, answer from jsonb_each_text(p_votes) as entry(slot, answer);
end;
$$;

create function shibalab.current_votes(p_poll uuid, p_respondent uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(v.slot_id, v.answer), '{}'::jsonb)
  from shibalab.votes v join shibalab.poll_slots s on s.poll_id = v.poll_id and s.id = v.slot_id
  where v.poll_id = p_poll and v.respondent_id = p_respondent and s.retired_at is null
$$;

create function public.app_poll_save(p_circle uuid, p_poll uuid, p_version bigint, p_input jsonb, p_slots jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  submission_deadline timestamptz := (p_input->>'deadline')::timestamptz;
  related_event uuid := (p_input->>'event_id')::uuid;
  target_event shibalab.events%rowtype;
begin
  perform shibalab.assert_member(p_circle);
  if p_poll is not null then
    select * into item from shibalab.polls where id = p_poll and circle_id = p_circle for update;
    if not found or not shibalab.can_manage(p_circle, item.created_by) then raise exception 'poll_not_found' using errcode = '42501'; end if;
    if item.state not in ('draft','open') or item.version is distinct from p_version then raise exception 'poll_changed' using errcode = 'P0001'; end if;
  end if;
  if submission_deadline is null or submission_deadline <= clock_timestamp() or coalesce(jsonb_typeof(p_slots),'') <> 'array' then
    raise exception 'invalid_slots' using errcode = '22023';
  end if;
  if jsonb_array_length(p_slots) not between 1 and 30 or exists (
    select 1 from jsonb_to_recordset(p_slots) as s(starts_at timestamptz, ends_at timestamptz)
    where s.starts_at is null or s.ends_at is null or s.starts_at <= submission_deadline or s.ends_at <= s.starts_at
  ) or jsonb_array_length(p_slots) <> (
    select count(distinct (s.starts_at, s.ends_at)) from jsonb_to_recordset(p_slots) as s(starts_at timestamptz, ends_at timestamptz)
  ) then raise exception 'invalid_slots' using errcode = '22023'; end if;

  if related_event is not null then
    select * into target_event from shibalab.events where id = related_event and circle_id = p_circle;
    if not found then raise exception 'event_not_found' using errcode = '42501'; end if;
    if exists (
      select 1 from jsonb_to_recordset(p_slots) as s(starts_at timestamptz, ends_at timestamptz)
      cross join lateral (select s.starts_at at time zone 'Asia/Tokyo' as start_local,
        s.ends_at at time zone 'Asia/Tokyo' as end_local) as local
      where local.start_local::date < target_event.starts_on or local.end_local > target_event.ends_before::timestamp
        or exists(select 1 from generate_series(local.start_local::date::timestamp,
          date_trunc('day', local.end_local - interval '1 microsecond'), interval '1 day') as dates(day)
          where extract(isodow from dates.day)::smallint = any(target_event.closed_weekdays))
        or (target_event.opens_at is not null and (local.start_local::date <> local.end_local::date or
          local.start_local::time < target_event.opens_at or local.end_local::time > target_event.closes_at))
    ) then raise exception 'outside_event_window' using errcode = '22023'; end if;
  end if;

  if p_poll is null then
    insert into shibalab.polls(circle_id, created_by, event_id, title, description, deadline, state, published_at)
    values (p_circle, auth.uid(), related_event, trim(p_input->>'title'), coalesce(p_input->>'description',''), submission_deadline,
      case when p_input->>'initial_state' = 'draft' then 'draft' else 'open' end,
      case when p_input->>'initial_state' = 'draft' then null else clock_timestamp() end)
    returning * into item;
    insert into shibalab.poll_participants(circle_id, poll_id, user_id)
    select p_circle, item.id, m.user_id from shibalab.memberships m where m.circle_id = p_circle and m.status = 'active';
  else
    update shibalab.polls set event_id = related_event, title = trim(p_input->>'title'),
      description = coalesce(p_input->>'description',''), deadline = submission_deadline, version = version + 1
      where id = item.id;
    update shibalab.poll_slots old set retired_at = clock_timestamp()
      where old.poll_id = item.id and old.retired_at is null and not exists (
        select 1 from jsonb_to_recordset(p_slots) as s(starts_at timestamptz, ends_at timestamptz)
        where s.starts_at = old.starts_at and s.ends_at = old.ends_at
      );
  end if;
  insert into shibalab.poll_slots(poll_id, starts_at, ends_at)
  select item.id, s.starts_at, s.ends_at from jsonb_to_recordset(p_slots) as s(starts_at timestamptz, ends_at timestamptz)
  on conflict (poll_id, starts_at, ends_at) where retired_at is null do nothing;
  return item.id;
end;
$$;

create function public.app_poll_view(p_circle uuid, p_poll uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  manager boolean;
  attempts uuid;
begin
  perform shibalab.assert_member(p_circle);
  select * into item from shibalab.polls where id = p_poll and circle_id = p_circle;
  if not found then return null; end if;
  manager := shibalab.can_manage(p_circle, item.created_by);
  if item.published_at is null and not manager then return null; end if;
  select id into attempts from shibalab.poll_respondents where poll_id = item.id and user_id = auth.uid() and invalidated_at is null;
  return to_jsonb(item) || jsonb_build_object(
    'can_manage', manager,
    'my_votes', shibalab.current_votes(item.id, attempts),
    'has_share', exists(select 1 from shibalab.poll_share_links l where l.poll_id = item.id and l.revoked_at is null and l.expires_at > now()),
    'activity_id', (select id from shibalab.activities where poll_id = item.id),
    'member_total', (select count(*) from shibalab.poll_participants p join shibalab.memberships m using (circle_id, user_id)
      where p.poll_id = item.id and m.status = 'active'),
    'member_answered', (select count(*) from shibalab.poll_participants p join shibalab.memberships m using (circle_id, user_id)
      join shibalab.poll_respondents r using (poll_id, user_id) where p.poll_id = item.id and m.status = 'active'
        and r.invalidated_at is null and shibalab.current_votes(item.id, r.id) <> '{}'::jsonb),
    'guest_count', (select count(*) from shibalab.poll_respondents r where r.poll_id = item.id and r.user_id is null
      and r.invalidated_at is null and shibalab.current_votes(item.id, r.id) <> '{}'::jsonb),
    'guest_respondents', case when manager then (select coalesce(jsonb_agg(jsonb_build_object('id', r.id,
      'name', r.guest_name) order by r.guest_name), '[]'::jsonb) from shibalab.poll_respondents r
      where r.poll_id = item.id and r.user_id is null and r.invalidated_at is null) else '[]'::jsonb end,
    'slots', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.yes desc, t.maybe desc, t.no, t.starts_at), '[]'::jsonb)
      from (select s.id, s.starts_at, s.ends_at, answers.yes, answers.maybe, answers.no,
        (select count(*) from shibalab.poll_participants p join shibalab.memberships m using (circle_id, user_id)
         where p.poll_id = item.id and m.status = 'active' and not exists (
           select 1 from shibalab.votes v join shibalab.poll_respondents r on r.id = v.respondent_id
           where v.slot_id = s.id and r.user_id = p.user_id and r.invalidated_at is null
         )) as unanswered
        from shibalab.poll_slots s cross join lateral (
          select count(*) filter(where v.answer = 'yes') as yes, count(*) filter(where v.answer = 'maybe') as maybe,
            count(*) filter(where v.answer = 'no') as no
          from shibalab.votes v join shibalab.poll_respondents r on r.id = v.respondent_id
          where v.slot_id = s.id and r.invalidated_at is null
        ) answers where s.poll_id = item.id and s.retired_at is null) t
    )
  );
end;
$$;

create function public.app_member_vote(p_circle uuid, p_poll uuid, p_votes jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  respondent uuid;
begin
  select * into item from shibalab.polls where id = p_poll and circle_id = p_circle for update;
  perform shibalab.assert_member(p_circle);
  if item.id is null or item.state <> 'open' or item.deadline <= clock_timestamp() then raise exception 'poll_closed' using errcode = 'P0001'; end if;
  insert into shibalab.poll_respondents(circle_id, poll_id, user_id) values (p_circle, p_poll, auth.uid())
  on conflict (poll_id, user_id) do update set user_id = excluded.user_id returning id into respondent;
  perform shibalab.save_votes(item.id, respondent, p_votes);
end;
$$;

create function public.app_poll_manage(p_circle uuid, p_poll uuid, p_action text, p_value text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  slot shibalab.poll_slots%rowtype;
  activity_id uuid;
  event_venue text;
begin
  select * into item from shibalab.polls where id = p_poll and circle_id = p_circle for update;
  if not found or not shibalab.can_manage(p_circle, item.created_by) then raise exception 'poll_not_found' using errcode = '42501'; end if;
  if p_action = 'finalize' then
    select id into activity_id from shibalab.activities a where a.poll_id = item.id and a.slot_id = p_value::uuid;
    if activity_id is not null then return activity_id; end if;
    if item.state not in ('open','closed') then raise exception 'poll_closed' using errcode = 'P0001'; end if;
    select * into slot from shibalab.poll_slots where id = p_value::uuid and poll_id = item.id and retired_at is null;
    if not found or slot.starts_at <= clock_timestamp() then raise exception 'invalid_slot' using errcode = '22023'; end if;
    select venue into event_venue from shibalab.events where id = item.event_id;
    insert into shibalab.activities(circle_id, poll_id, slot_id, event_id, title, venue, starts_at, ends_at)
    values (p_circle, item.id, slot.id, item.event_id, item.title, coalesce(event_venue,''), slot.starts_at, slot.ends_at)
    returning id into activity_id;
    update shibalab.polls set state = 'finalized', version = version + 1 where id = item.id;
  elsif p_action = 'open' then
    if item.state <> 'draft' or item.deadline <= clock_timestamp() then raise exception 'poll_closed' using errcode = 'P0001'; end if;
    update shibalab.polls set state = 'open', published_at = clock_timestamp(), version = version + 1 where id = item.id;
    insert into shibalab.poll_participants(circle_id, poll_id, user_id)
    select p_circle, item.id, m.user_id from shibalab.memberships m where m.circle_id = p_circle and m.status = 'active'
    on conflict do nothing;
  elsif p_action = 'close' or p_action = 'cancel' then
    if (p_action = 'close' and item.state <> 'open') or (p_action = 'cancel' and item.state not in ('draft','open','closed')) then
      raise exception 'poll_closed' using errcode = 'P0001';
    end if;
    update shibalab.polls set state = case when p_action = 'close' then 'closed' else 'cancelled' end, version = version + 1 where id = item.id;
    if p_action = 'cancel' then
      update shibalab.poll_share_links set revoked_at = clock_timestamp() where poll_id = item.id and revoked_at is null;
    end if;
  elsif p_action = 'share' or p_action = 'unshare' then
    if p_action = 'share' and (item.state <> 'open' or item.deadline <= clock_timestamp()) then
      raise exception 'poll_closed' using errcode = 'P0001';
    end if;
    update shibalab.poll_share_links set revoked_at = clock_timestamp() where poll_id = item.id and revoked_at is null;
    if p_action = 'share' then
      insert into shibalab.poll_share_links (poll_id, token_hash, expires_at) values (item.id, p_value, item.deadline + interval '7 days');
    end if;
  elsif p_action = 'invalidate_guest' then
    update shibalab.poll_respondents set invalidated_at = clock_timestamp(), guest_name = null
      where poll_id = item.id and id = p_value::uuid and user_id is null and invalidated_at is null;
    if found then delete from shibalab.votes where poll_id = item.id and respondent_id = p_value::uuid; end if;
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  insert into shibalab.audit_logs(circle_id, actor_id, operation, target_id) values (p_circle, auth.uid(), 'poll_' || p_action, item.id);
  return activity_id;
end;
$$;

create function public.app_guest_view(p_hash text, p_edit text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  respondent shibalab.poll_respondents%rowtype;
begin
  select p.* into item from shibalab.polls p join shibalab.poll_share_links l on p.id = l.poll_id
  where l.token_hash = p_hash and l.revoked_at is null and l.expires_at > now();
  if not found then return null; end if;
  select * into respondent from shibalab.poll_respondents where poll_id = item.id and edit_hash = p_edit and invalidated_at is null;
  return jsonb_build_object('title', item.title, 'description', item.description, 'deadline', item.deadline,
    'accepting', item.state = 'open' and item.deadline > now(), 'name', respondent.guest_name,
    'votes', shibalab.current_votes(item.id, respondent.id), 'slots', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at)
        order by s.starts_at), '[]'::jsonb) from shibalab.poll_slots s where s.poll_id = item.id and s.retired_at is null
    ));
end;
$$;

create function public.app_guest_vote(p_hash text, p_edit text, p_name text, p_votes jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.polls%rowtype;
  respondent uuid;
begin
  -- Acquire the poll lock first. Read the link again to observe a concurrent unshare.
  select p.* into item from shibalab.polls p join shibalab.poll_share_links l on p.id = l.poll_id
  where l.token_hash = p_hash for update of p;
  if item.id is null or item.state <> 'open' or item.deadline <= clock_timestamp() or not exists (
    select 1 from shibalab.poll_share_links l where l.token_hash = p_hash and l.revoked_at is null and l.expires_at > clock_timestamp()
  ) then raise exception 'poll_closed' using errcode = 'P0001'; end if;
  insert into shibalab.poll_respondents as r (circle_id, poll_id, guest_name, edit_hash)
  values (item.circle_id, item.id, trim(p_name), p_edit)
  on conflict (poll_id, edit_hash) do update set guest_name = excluded.guest_name
    where r.invalidated_at is null returning id into respondent;
  if not found then raise exception 'response_unavailable' using errcode = 'P0001'; end if;
  perform shibalab.save_votes(item.id, respondent, p_votes);
end;
$$;

create function public.app_activity_update(p_circle uuid, p_activity uuid, p_action text, p_input jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.activities%rowtype;
  creator uuid;
begin
  perform shibalab.assert_member(p_circle);
  select * into item from shibalab.activities where id = p_activity and circle_id = p_circle for update;
  if not found or item.cancelled_at is not null then raise exception 'activity_not_found' using errcode = '42501'; end if;
  if p_action = 'attendance' then
    insert into shibalab.activity_attendees values (p_circle, item.id, auth.uid(), p_input->>'attendance')
    on conflict (activity_id, user_id) do update set attendance = excluded.attendance;
    return;
  end if;
  select created_by into creator from shibalab.polls where id = item.poll_id;
  if not shibalab.can_manage(p_circle, creator) then raise exception 'admin_required' using errcode = '42501'; end if;
  if p_action = 'cancel' then
    update shibalab.activities set cancelled_at = clock_timestamp(), updated_at = clock_timestamp(), version = version + 1 where id = item.id;
  elsif p_action = 'move' then
    update shibalab.activities set starts_at = (p_input->>'start')::timestamptz, ends_at = (p_input->>'end')::timestamptz,
      updated_at = clock_timestamp(), version = version + 1 where id = item.id;
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  insert into shibalab.audit_logs(circle_id, actor_id, operation, target_id) values (p_circle, auth.uid(), 'activity_' || p_action, item.id);
end;
$$;

revoke execute on function public.app_poll_save(uuid, uuid, bigint, jsonb, jsonb), public.app_poll_view(uuid, uuid),
  public.app_member_vote(uuid, uuid, jsonb), public.app_poll_manage(uuid, uuid, text, text),
  public.app_guest_view(text, text), public.app_guest_vote(text, text, text, jsonb),
  public.app_activity_update(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.app_poll_save(uuid, uuid, bigint, jsonb, jsonb), public.app_poll_view(uuid, uuid),
  public.app_member_vote(uuid, uuid, jsonb), public.app_poll_manage(uuid, uuid, text, text),
  public.app_activity_update(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.app_guest_view(text, text), public.app_guest_vote(text, text, text, jsonb) to service_role;

commit;
