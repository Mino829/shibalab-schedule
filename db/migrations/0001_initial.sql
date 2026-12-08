create table profiles (
  id text not null primary key,
  google_sub text not null unique,
  display_name text not null default '' check (length(display_name) <= 80)
) strict;

create table sessions (
  token_hash text not null primary key check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  user_id text not null references profiles(id) on delete cascade,
  hosted_domain text not null,
  expires_at integer not null
) strict;
create index sessions_by_expiry on sessions(expires_at, token_hash);

create table circles (
  id text not null primary key,
  name text not null check (length(name) between 1 and 100)
) strict;

create table memberships (
  circle_id text not null references circles(id) on delete cascade,
  user_id text not null references profiles(id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 80),
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  primary key (circle_id, user_id)
) strict;
create index memberships_by_user on memberships(user_id, status);

create table invites (
  circle_id text not null references circles(id) on delete cascade,
  token_hash text not null primary key check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  expires_at integer not null,
  max_uses integer not null check (max_uses between 1 and 100),
  uses integer not null default 0 check (uses between 0 and max_uses),
  revoked_at integer
) strict;

create table events (
  id text not null primary key,
  circle_id text not null references circles(id) on delete cascade,
  created_by text not null,
  title text not null check (length(title) between 1 and 120),
  kind text not null check (kind in ('exhibition', 'other')),
  venue text not null default '' check (length(venue) <= 120),
  starts_on text not null,
  ends_before text not null check (ends_before > starts_on),
  price text not null default '' check (length(price) <= 100),
  hours text not null default '' check (length(hours) <= 250),
  closed_days text not null default '' check (length(closed_days) <= 250),
  opens_at text,
  closes_at text,
  closed_weekdays text not null default '[]' check (json_valid(closed_weekdays)),
  reservation text not null default '' check (length(reservation) <= 250),
  source_url text not null default '' check (length(source_url) <= 2048 and (source_url = '' or source_url like 'https://%' or source_url like 'http://%')),
  deadline integer,
  unique (circle_id, id),
  foreign key (circle_id, created_by) references memberships(circle_id, user_id),
  check ((opens_at is null and closes_at is null) or (opens_at is not null and closes_at is not null and closes_at > opens_at))
) strict;
create index events_by_date on events(circle_id, starts_on, ends_before);

create table event_interests (
  circle_id text not null,
  event_id text not null,
  user_id text not null,
  primary key (event_id, user_id),
  foreign key (circle_id, event_id) references events(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references memberships(circle_id, user_id)
) strict;

create table polls (
  id text not null primary key,
  circle_id text not null references circles(id) on delete cascade,
  created_by text not null,
  event_id text,
  title text not null check (length(title) between 1 and 120),
  description text not null default '' check (length(description) <= 800),
  deadline integer not null,
  state text not null default 'open' check (state in ('draft', 'open', 'closed', 'finalized', 'cancelled')),
  published_at integer,
  cancelled_at integer,
  version integer not null default 1,
  unique (circle_id, id),
  foreign key (circle_id, created_by) references memberships(circle_id, user_id),
  foreign key (circle_id, event_id) references events(circle_id, id)
) strict;
create index polls_by_deadline on polls(circle_id, deadline);

create table poll_slots (
  id text not null primary key,
  poll_id text not null references polls(id) on delete cascade,
  starts_at integer not null,
  ends_at integer not null check (ends_at > starts_at),
  retired_at integer,
  unique (poll_id, id)
) strict;
create unique index active_slot_dates on poll_slots(poll_id, starts_at, ends_at) where retired_at is null;

create table poll_participants (
  circle_id text not null,
  poll_id text not null,
  user_id text not null,
  primary key (poll_id, user_id),
  foreign key (circle_id, poll_id) references polls(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references memberships(circle_id, user_id)
) strict;

create table poll_share_links (
  token_hash text not null primary key check (length(token_hash) = 64 and token_hash not glob '*[^0-9a-f]*'),
  poll_id text not null references polls(id) on delete cascade,
  expires_at integer not null,
  revoked_at integer
) strict;
create unique index one_active_share_link on poll_share_links(poll_id) where revoked_at is null;

create table poll_respondents (
  id text not null primary key,
  circle_id text not null,
  poll_id text not null,
  user_id text,
  guest_name text check (length(guest_name) between 1 and 80),
  edit_hash text check (edit_hash is null or (length(edit_hash) = 64 and edit_hash not glob '*[^0-9a-f]*')),
  invalidated_at integer,
  unique (poll_id, id),
  unique (poll_id, user_id),
  unique (poll_id, edit_hash),
  foreign key (circle_id, poll_id) references polls(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references memberships(circle_id, user_id),
  check ((user_id is not null and guest_name is null and edit_hash is null) or
         (user_id is null and (guest_name is not null or invalidated_at is not null) and edit_hash is not null))
) strict;

create table votes (
  poll_id text not null,
  slot_id text not null,
  respondent_id text not null,
  answer text not null check (answer in ('yes', 'maybe', 'no')),
  primary key (slot_id, respondent_id),
  foreign key (poll_id, slot_id) references poll_slots(poll_id, id) on delete cascade,
  foreign key (poll_id, respondent_id) references poll_respondents(poll_id, id) on delete cascade
) strict;
create index votes_by_respondent on votes(respondent_id);

create table activities (
  id text not null primary key,
  circle_id text not null,
  poll_id text not null unique,
  slot_id text not null,
  event_id text,
  title text not null,
  venue text not null default '',
  starts_at integer not null,
  ends_at integer not null check (ends_at > starts_at),
  updated_at integer not null default (cast(unixepoch('subsec') * 1000 as integer)),
  version integer not null default 0,
  cancelled_at integer,
  unique (circle_id, id),
  foreign key (circle_id, poll_id) references polls(circle_id, id),
  foreign key (poll_id, slot_id) references poll_slots(poll_id, id),
  foreign key (circle_id, event_id) references events(circle_id, id)
) strict;
create index activities_by_date on activities(circle_id, starts_at);

create table activity_attendees (
  circle_id text not null,
  activity_id text not null,
  user_id text not null,
  attendance text not null check (attendance in ('going', 'not_going')),
  primary key (activity_id, user_id),
  foreign key (circle_id, activity_id) references activities(circle_id, id) on delete cascade,
  foreign key (circle_id, user_id) references memberships(circle_id, user_id)
) strict;

create table audit_logs (
  id integer primary key,
  circle_id text not null references circles(id) on delete cascade,
  actor_id text not null,
  operation text not null,
  target_id text,
  recorded_at integer not null default (cast(unixepoch('subsec') * 1000 as integer))
) strict;

-- Short-lived transaction markers. A marker and every dependent statement run in one D1 batch.
create table write_guards (
  id text not null primary key,
  target_id text not null
) strict;

create index invites_by_circle on invites(circle_id, expires_at) where revoked_at is null;
create unique index invite_code_by_circle on invites(circle_id, substr(token_hash, 1, 12));
create index events_by_deadline on events(circle_id, deadline) where deadline is not null;
create index guest_cleanup on poll_respondents(poll_id, id) where user_id is null;
