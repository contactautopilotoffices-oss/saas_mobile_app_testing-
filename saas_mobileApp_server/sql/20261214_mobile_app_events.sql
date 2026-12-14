-- App usage analytics (owner 2026-12-14: "nothing tracks how tenants use the app").
-- One row per event sent by the mobile app through POST /api/analytics/events.
-- Writes and reads go through the server's service role only: RLS is on with no policies,
-- so no client can read other people's events. No names, emails or phone numbers are stored:
-- the person is the auth user id, screens are route patterns (ids removed), and the server drops
-- any property key that looks personal.
--
-- Run once in Supabase (SQL editor) before deploying the server route. Safe to re-run.

create table if not exists public.mobile_app_events (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  session_id   text not null,
  name         text not null,
  screen       text,
  property_id  uuid,
  props        jsonb not null default '{}'::jsonb,
  platform     text,
  app_version  text,
  is_dev       boolean not null default false,
  occurred_at  timestamptz not null,
  received_at  timestamptz not null default now()
);

create index if not exists app_events_occurred_idx on public.mobile_app_events (occurred_at desc);
create index if not exists app_events_name_time_idx on public.mobile_app_events (name, occurred_at desc);
create index if not exists app_events_user_time_idx on public.mobile_app_events (user_id, occurred_at desc);
create index if not exists app_events_property_time_idx on public.mobile_app_events (property_id, occurred_at desc);

alter table public.mobile_app_events enable row level security;
-- (no policies on purpose: only the service role can read or write)

-- Keep 13 months of history. Call from a daily cron if wanted:
--   delete from public.mobile_app_events where occurred_at < now() - interval '13 months';

-- Handy views for reports (release builds only, dev phones excluded).

-- Daily active users per property and role-free (role comes from memberships when joining).
create or replace view public.mobile_app_daily_active as
select date_trunc('day', occurred_at at time zone 'Asia/Kolkata')::date as day,
       property_id,
       count(distinct user_id) as active_users,
       count(distinct session_id) as sessions
from public.mobile_app_events
where not is_dev
group by 1, 2;

-- Which screens people open, per day.
create or replace view public.mobile_app_screen_views as
select date_trunc('day', occurred_at at time zone 'Asia/Kolkata')::date as day,
       screen,
       count(*) as views,
       count(distinct user_id) as users
from public.mobile_app_events
where name = 'screen_view' and not is_dev
group by 1, 2;

-- Funnels: of the people who opened a flow, how many finished it (per day).
create or replace view public.mobile_app_funnels as
with steps as (
  select date_trunc('day', occurred_at at time zone 'Asia/Kolkata')::date as day, user_id, name
  from public.mobile_app_events
  where not is_dev
    and name in ('request_raise_opened', 'request_raised', 'room_opened', 'booking_confirmed', 'booking_cancelled')
)
select day,
       count(distinct user_id) filter (where name = 'request_raise_opened') as raise_opened,
       count(distinct user_id) filter (where name = 'request_raised')       as raise_done,
       count(distinct user_id) filter (where name = 'room_opened')          as booking_opened,
       count(distinct user_id) filter (where name = 'booking_confirmed')    as booking_done,
       count(distinct user_id) filter (where name = 'booking_cancelled')    as booking_cancelled
from steps
group by day;

revoke all on public.mobile_app_daily_active, public.mobile_app_screen_views, public.mobile_app_funnels from anon, authenticated;
