begin;

create function shibalab.member_role(circle uuid) returns text
language sql stable set search_path = '' as $$
  select m.role from shibalab.memberships m
  where m.circle_id = circle and m.user_id = auth.uid() and m.status = 'active'
$$;

create function shibalab.assert_member(circle uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if shibalab.member_role(circle) is null then raise exception 'membership_required' using errcode = '42501'; end if;
end;
$$;

create function shibalab.can_manage(circle uuid, creator uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(shibalab.member_role(circle) in ('owner','admin') or
    (shibalab.member_role(circle) is not null and auth.uid() = creator), false)
$$;

create function public.app_memberships() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name,
    'display_name', m.display_name, 'role', m.role, 'status', m.status) order by c.name), '[]'::jsonb)
  from shibalab.memberships m join shibalab.circles c on c.id = m.circle_id
  where m.user_id = auth.uid()
$$;

create function public.app_members(p_circle uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(shibalab.member_role(p_circle) in ('owner','admin'), false) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id,
      'display_name', m.display_name, 'role', m.role, 'status', m.status) order by m.display_name), '[]'::jsonb)
      from shibalab.memberships m where m.circle_id = p_circle),
    'invites', (select coalesce(jsonb_agg(jsonb_build_object('code', left(i.token_hash, 12),
      'expires_at', i.expires_at, 'uses', i.uses, 'max_uses', i.max_uses) order by i.expires_at), '[]'::jsonb)
      from shibalab.invites i where i.circle_id = p_circle and i.revoked_at is null and i.expires_at > now())
  );
end;
$$;

create function public.app_invite_create(p_circle uuid, p_hash text, p_days integer, p_uses integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(shibalab.member_role(p_circle) in ('owner','admin'), false) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 30 then raise exception 'invalid_expiry' using errcode = '22023'; end if;
  insert into shibalab.invites(circle_id, token_hash, expires_at, max_uses)
  values (p_circle, p_hash, clock_timestamp() + make_interval(days => p_days), p_uses);
  insert into shibalab.audit_logs(circle_id, actor_id, operation) values (p_circle, auth.uid(), 'invite_created');
end;
$$;

create function public.app_invite_revoke(p_circle uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(shibalab.member_role(p_circle) in ('owner','admin'), false) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if coalesce(p_code, '') !~ '^[a-f0-9]{12}$' then raise exception 'invalid_invite' using errcode = '22023'; end if;
  update shibalab.invites set revoked_at = clock_timestamp()
  where circle_id = p_circle and left(token_hash, 12) = p_code and revoked_at is null;
  insert into shibalab.audit_logs(circle_id, actor_id, operation) values (p_circle, auth.uid(), 'invite_revoked');
end;
$$;

create function public.app_invite_accept(p_hash text, p_actor uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  invite shibalab.invites%rowtype;
  membership_state text;
begin
  select * into invite from shibalab.invites where token_hash = p_hash for update;
  if not found or invite.revoked_at is not null or invite.expires_at <= clock_timestamp() then
    raise exception 'invalid_invite' using errcode = '22023';
  end if;
  select status into membership_state from shibalab.memberships where circle_id = invite.circle_id and user_id = p_actor;
  if membership_state is not null then return membership_state; end if;
  if invite.uses >= invite.max_uses then raise exception 'invalid_invite' using errcode = '22023'; end if;
  insert into shibalab.memberships(circle_id, user_id, display_name)
  values (invite.circle_id, p_actor, trim(p_name)) on conflict do nothing;
  if found then
    update shibalab.invites set uses = uses + 1 where token_hash = p_hash;
    insert into shibalab.audit_logs(circle_id, actor_id, operation) values (invite.circle_id, p_actor, 'invite_accepted');
  end if;
  return 'pending';
end;
$$;

create function public.app_member_update(p_circle uuid, p_user uuid, p_status text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  caller_role text;
  target_role text;
begin
  -- Serialize role changes to keep the administrative checks valid until commit.
  perform 1 from shibalab.circles where id = p_circle for update;
  caller_role := shibalab.member_role(p_circle);
  select role into target_role from shibalab.memberships where circle_id = p_circle and user_id = p_user;
  if not coalesce(caller_role in ('owner','admin'), false) or target_role is null or target_role = 'owner'
    or (caller_role = 'admin' and (target_role = 'admin' or p_role <> 'member')) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'suspended') or p_role is null or p_role not in ('member','admin') then
    raise exception 'invalid_membership' using errcode = '22023';
  end if;
  update shibalab.memberships set status = p_status, role = p_role where circle_id = p_circle and user_id = p_user;
  insert into shibalab.audit_logs(circle_id, actor_id, operation, target_id)
  values (p_circle, auth.uid(), 'member_updated', p_user);
end;
$$;

create function public.app_snapshot(p_circle uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform shibalab.assert_member(p_circle);
  return jsonb_build_object(
    'events', (select coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object(
      'interested', exists(select 1 from shibalab.event_interests i where i.event_id = e.id and i.user_id = auth.uid()),
      'can_manage', shibalab.can_manage(p_circle, e.created_by)) order by e.starts_on, e.title), '[]'::jsonb)
      from shibalab.events e where e.circle_id = p_circle),
    'polls', (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'slots', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at)
        order by s.starts_at), '[]'::jsonb) from shibalab.poll_slots s where s.poll_id = p.id and s.retired_at is null)
      ) order by p.deadline), '[]'::jsonb) from shibalab.polls p where p.circle_id = p_circle
        and (p.published_at is not null or shibalab.can_manage(p_circle, p.created_by))),
    'activities', (select coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object(
      'attendance', (select attendee.attendance from shibalab.activity_attendees attendee
        where attendee.activity_id = a.id and attendee.user_id = auth.uid()),
      'can_manage', shibalab.can_manage(p_circle, p.created_by)) order by a.starts_at), '[]'::jsonb)
      from shibalab.activities a join shibalab.polls p on p.id = a.poll_id where a.circle_id = p_circle)
  );
end;
$$;

create function public.app_event_save(p_circle uuid, p_event uuid, p_input jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  item shibalab.events%rowtype;
begin
  perform shibalab.assert_member(p_circle);
  if p_event is not null then
    select * into item from shibalab.events where id = p_event and circle_id = p_circle for update;
    if not found or not shibalab.can_manage(p_circle, item.created_by) then
      raise exception 'event_not_found' using errcode = '42501';
    end if;
  end if;
  item.id := coalesce(p_event, gen_random_uuid());
  item.circle_id := p_circle;
  item.created_by := coalesce(item.created_by, auth.uid());
  item.title := trim(p_input->>'title');
  item.kind := p_input->>'kind';
  item.venue := coalesce(p_input->>'venue', '');
  item.starts_on := (p_input->>'starts_on')::date;
  item.ends_before := (p_input->>'ends_before')::date;
  item.price := coalesce(p_input->>'price', '');
  item.hours := coalesce(p_input->>'hours', '');
  item.closed_days := coalesce(p_input->>'closed_days', '');
  item.opens_at := (p_input->>'opens_at')::time;
  item.closes_at := (p_input->>'closes_at')::time;
  item.closed_weekdays := array(select jsonb_array_elements_text(p_input->'closed_weekdays')::smallint);
  item.reservation := coalesce(p_input->>'reservation', '');
  item.source_url := coalesce(p_input->>'source_url', '');
  item.deadline := (p_input->>'deadline')::timestamptz;
  insert into shibalab.events select item.* on conflict (id) do update set
    title = excluded.title, kind = excluded.kind, venue = excluded.venue, starts_on = excluded.starts_on,
    ends_before = excluded.ends_before, price = excluded.price, hours = excluded.hours, closed_days = excluded.closed_days,
    opens_at = excluded.opens_at, closes_at = excluded.closes_at, closed_weekdays = excluded.closed_weekdays,
    reservation = excluded.reservation, source_url = excluded.source_url, deadline = excluded.deadline;
  return item.id;
end;
$$;

create function public.app_event_interest(p_circle uuid, p_event uuid, p_interested boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform shibalab.assert_member(p_circle);
  if p_interested then
    insert into shibalab.event_interests values (p_circle, p_event, auth.uid()) on conflict do nothing;
  else
    delete from shibalab.event_interests where circle_id = p_circle and event_id = p_event and user_id = auth.uid();
  end if;
end;
$$;

revoke execute on function public.app_memberships(), public.app_members(uuid),
  public.app_member_update(uuid, uuid, text, text), public.app_invite_create(uuid, text, integer, integer),
  public.app_invite_revoke(uuid, text), public.app_invite_accept(text, uuid, text), public.app_snapshot(uuid),
  public.app_event_save(uuid, uuid, jsonb), public.app_event_interest(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.app_memberships(), public.app_members(uuid),
  public.app_member_update(uuid, uuid, text, text), public.app_invite_create(uuid, text, integer, integer),
  public.app_invite_revoke(uuid, text), public.app_snapshot(uuid), public.app_event_save(uuid, uuid, jsonb),
  public.app_event_interest(uuid, uuid, boolean) to authenticated;
grant execute on function public.app_invite_accept(text, uuid, text) to service_role;

commit;
