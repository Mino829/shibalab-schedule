begin;

create schema shibalab;
revoke all on schema shibalab from public, anon, authenticated;

create table shibalab.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100)
);

create table shibalab.memberships (
  circle_id uuid not null references shibalab.circles on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  primary key (circle_id, user_id)
);
create index memberships_by_user on shibalab.memberships(user_id, status);

create table shibalab.invites (
  circle_id uuid not null references shibalab.circles on delete cascade,
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  max_uses integer not null check (max_uses between 1 and 100),
  uses integer not null default 0 check (uses between 0 and max_uses),
  revoked_at timestamptz
);

create table shibalab.events (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references shibalab.circles on delete cascade,
  created_by uuid not null,
  title text not null check (char_length(title) between 1 and 120),
  kind text not null check (kind in ('exhibition', 'other')),
  venue text not null default '' check (char_length(venue) <= 120),
  starts_on date not null,
  ends_before date not null check (ends_before > starts_on),
  price text not null default '' check (char_length(price) <= 100),
  hours text not null default '' check (char_length(hours) <= 250),
  closed_days text not null default '' check (char_length(closed_days) <= 250),
  opens_at time,
  closes_at time,
  closed_weekdays smallint[] not null default '{}',
  reservation text not null default '' check (char_length(reservation) <= 250),
  source_url text not null default '' check (char_length(source_url) <= 2048 and (source_url = '' or source_url ~ '^https?://')),
  deadline timestamptz,
  unique (circle_id, id),
  foreign key (circle_id, created_by) references shibalab.memberships(circle_id, user_id),
  check ((opens_at is null and closes_at is null) or (opens_at is not null and closes_at > opens_at)),
  check (closed_weekdays <@ array[1,2,3,4,5,6,7]::smallint[] and array_position(closed_weekdays, null) is null)
);
create index events_by_date on shibalab.events(circle_id, starts_on, ends_before);

create table shibalab.event_interests (
  circle_id uuid not null,
  event_id uuid not null,
  user_id uuid not null,
  primary key (event_id, user_id),
  foreign key (circle_id, event_id) references shibalab.events(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references shibalab.memberships(circle_id, user_id)
);

create table shibalab.polls (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references shibalab.circles on delete cascade,
  created_by uuid not null,
  event_id uuid,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 800),
  deadline timestamptz not null,
  state text not null default 'open' check (state in ('draft', 'open', 'closed', 'finalized', 'cancelled')),
  published_at timestamptz,
  version bigint not null default 1,
  unique (circle_id, id),
  foreign key (circle_id, created_by) references shibalab.memberships(circle_id, user_id),
  foreign key (circle_id, event_id) references shibalab.events(circle_id, id)
);
create index polls_by_deadline on shibalab.polls(circle_id, deadline);

create table shibalab.poll_slots (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references shibalab.polls on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  retired_at timestamptz,
  unique (poll_id, id)
);
create unique index active_slot_dates on shibalab.poll_slots(poll_id, starts_at, ends_at) where retired_at is null;

create table shibalab.poll_participants (
  circle_id uuid not null,
  poll_id uuid not null,
  user_id uuid not null,
  primary key (poll_id, user_id),
  foreign key (circle_id, poll_id) references shibalab.polls(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references shibalab.memberships(circle_id, user_id)
);

create table shibalab.poll_share_links (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  poll_id uuid not null references shibalab.polls on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create unique index one_active_share_link on shibalab.poll_share_links(poll_id) where revoked_at is null;

create table shibalab.poll_respondents (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null,
  poll_id uuid not null,
  user_id uuid,
  guest_name text check (char_length(guest_name) between 1 and 80),
  edit_hash text check (edit_hash ~ '^[a-f0-9]{64}$'),
  invalidated_at timestamptz,
  unique (poll_id, id),
  unique (poll_id, user_id),
  unique (poll_id, edit_hash),
  foreign key (circle_id, poll_id) references shibalab.polls(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references shibalab.memberships(circle_id, user_id),
  check ((user_id is not null and guest_name is null and edit_hash is null) or
         (user_id is null and (guest_name is not null or invalidated_at is not null) and edit_hash is not null))
);

create table shibalab.votes (
  poll_id uuid not null,
  slot_id uuid not null,
  respondent_id uuid not null,
  answer text not null check (answer in ('yes', 'maybe', 'no')),
  primary key (slot_id, respondent_id),
  foreign key (poll_id, slot_id) references shibalab.poll_slots(poll_id, id) on delete cascade,
  foreign key (poll_id, respondent_id) references shibalab.poll_respondents(poll_id, id) on delete cascade
);
create index votes_by_respondent on shibalab.votes(respondent_id);

create table shibalab.activities (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null,
  poll_id uuid not null unique,
  slot_id uuid not null,
  event_id uuid,
  title text not null,
  venue text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  updated_at timestamptz not null default clock_timestamp(),
  version integer not null default 0,
  cancelled_at timestamptz,
  unique (circle_id, id),
  foreign key (circle_id, poll_id) references shibalab.polls(circle_id, id),
  foreign key (poll_id, slot_id) references shibalab.poll_slots(poll_id, id),
  foreign key (circle_id, event_id) references shibalab.events(circle_id, id)
);
create index activities_by_date on shibalab.activities(circle_id, starts_at);

create table shibalab.activity_attendees (
  circle_id uuid not null,
  activity_id uuid not null,
  user_id uuid not null,
  attendance text not null check (attendance in ('going', 'not_going')),
  primary key (activity_id, user_id),
  foreign key (circle_id, activity_id) references shibalab.activities(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references shibalab.memberships(circle_id, user_id)
);

create table shibalab.audit_logs (
  id bigint generated always as identity primary key,
  circle_id uuid not null references shibalab.circles on delete cascade,
  actor_id uuid not null,
  operation text not null,
  target_id uuid,
  recorded_at timestamptz not null default clock_timestamp()
);

-- All request access goes through the narrowly granted RPCs in the next migration.
alter table shibalab.circles enable row level security;
alter table shibalab.memberships enable row level security;
alter table shibalab.invites enable row level security;
alter table shibalab.events enable row level security;
alter table shibalab.event_interests enable row level security;
alter table shibalab.polls enable row level security;
alter table shibalab.poll_slots enable row level security;
alter table shibalab.poll_participants enable row level security;
alter table shibalab.poll_share_links enable row level security;
alter table shibalab.poll_respondents enable row level security;
alter table shibalab.votes enable row level security;
alter table shibalab.activities enable row level security;
alter table shibalab.activity_attendees enable row level security;
alter table shibalab.audit_logs enable row level security;

commit;
