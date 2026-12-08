-- Tsuzuki 2.8: performance reports. One row per user (upserted at most once a day by the
-- extension when "Share performance stats" is on). Numbers only: timings, list size, storage;
-- no titles or URLs. Users write their own row; only the admin reads them (perf_overview()).
-- Run once in Supabase → SQL Editor; safe to run again.

create table if not exists public.perf_reports (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  version     text,
  data        jsonb not null default '{}',
  reported_at timestamptz not null default now()
);
alter table public.perf_reports enable row level security;

drop policy if exists "own perf report insert" on public.perf_reports;
create policy "own perf report insert" on public.perf_reports for insert with check (user_id = auth.uid());
drop policy if exists "own perf report update" on public.perf_reports;
create policy "own perf report update" on public.perf_reports for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own or admin reads perf" on public.perf_reports;
create policy "own or admin reads perf" on public.perf_reports for select using (user_id = auth.uid() or public.is_admin());

grant select, insert, update on public.perf_reports to authenticated;
revoke all on public.perf_reports from anon;

create or replace function public.perf_overview()
returns table (user_id uuid, name text, email text, version text, data jsonb, reported_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.user_id, p.display_name, p.email, r.version, r.data, r.reported_at
  from public.perf_reports r join public.profiles p on p.id = r.user_id
  where public.is_admin()
  order by r.reported_at desc;
$$;
revoke execute on function public.perf_overview() from anon, public;
grant execute on function public.perf_overview() to authenticated;
