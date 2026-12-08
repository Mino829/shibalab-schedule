begin;

create function shibalab.purge_expired_guests() returns bigint
language sql set search_path = '' as $$
  with removed as (
    delete from shibalab.poll_respondents r using shibalab.polls p
    where r.poll_id = p.id and r.user_id is null and coalesce(
      (select a.ends_at from shibalab.activities a where a.poll_id = p.id),
      (select max(s.ends_at) from shibalab.poll_slots s where s.poll_id = p.id and s.retired_at is null),
      p.deadline
    ) + interval '90 days' <= clock_timestamp()
    returning 1
  ) select count(*) from removed
$$;

revoke execute on function shibalab.purge_expired_guests() from public, anon, authenticated, service_role;

commit;
