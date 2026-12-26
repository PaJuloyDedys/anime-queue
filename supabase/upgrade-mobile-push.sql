-- Tsuzuki: notifications about new episodes on the phone (mobile site).
-- First deploy the Edge Function `push` (supabase/functions/push/index.ts, "Verify JWT" off), then run this once in
-- Supabase -> SQL Editor; safe to run again. All tables are closed to clients: the site uses the functions below,
-- the Edge Function uses the project's secret key.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- One row per phone. The address is a secret only that phone knows; only the browsers' own push services are allowed.
create table if not exists public.push_subs (
  endpoint   text primary key check (length(endpoint) <= 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'),
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null check (length(p256dh) between 80 and 100),
  auth       text not null check (length(auth) between 16 and 40),
  lang       text not null default 'uk' check (lang in ('uk', 'en', 'ru')),
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);

-- How many episodes of a title were out at the last check.
create table if not exists public.push_aired (
  slug       text primary key,
  aired      integer not null,
  released   boolean not null default false,
  changed_at timestamptz not null default now()
);

-- The sender's key pair (made by the Edge Function on its first run) and the token of the cron job.
create table if not exists public.push_keys (
  id    integer primary key default 1 check (id = 1),
  token text not null default gen_random_uuid()::text,
  pub   text,
  priv  jsonb
);
insert into public.push_keys (id) values (1) on conflict (id) do nothing;

alter table public.push_subs enable row level security;
alter table public.push_aired enable row level security;
alter table public.push_keys enable row level security;
revoke all on public.push_subs, public.push_aired, public.push_keys from anon, authenticated;
grant select, insert, update, delete on public.push_subs, public.push_aired, public.push_keys to service_role;

-- The public half of the key; null until the Edge Function has run, and the site then shows no switch.
create or replace function public.push_key() returns text
language sql stable security definer set search_path = public as $$
  select pub from public.push_keys;
$$;

-- This phone wants messages for the signed-in account (also when it was another account's before). At most 10 phones each.
create or replace function public.push_on(address text, phone_key text, phone_secret text, lang text) returns void
language sql security definer set search_path = public as $$
  insert into public.push_subs as s (endpoint, user_id, p256dh, auth, lang) values ($1, auth.uid(), $2, $3, $4)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, updated_at = now();
  delete from public.push_subs where user_id = auth.uid() and endpoint in
    (select endpoint from public.push_subs where user_id = auth.uid() order by updated_at desc offset 10);
$$;

create or replace function public.push_off(address text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subs where endpoint = $1 and user_id = auth.uid();
$$;

-- Ask the Edge Function to check for new episodes.
create or replace function public.push_run() returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://dhcfyoqcfuoplhtycuor.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-token', (select token from public.push_keys)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$$;

revoke execute on function public.push_key(), public.push_on(text, text, text, text), public.push_off(text), public.push_run() from anon, authenticated, public;
grant execute on function public.push_key(), public.push_on(text, text, text, text), public.push_off(text) to authenticated;

select cron.schedule('push-new-episodes', '*/20 * * * *', 'select public.push_run()');
select public.push_run();      -- the first run makes the keys
