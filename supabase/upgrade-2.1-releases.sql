-- Tsuzuki 2.1: releases table and public "releases" storage bucket. Run once in Supabase → SQL Editor; safe to run again.

-- ---------- Releases (distribution without the Chrome Web Store) ----------
-- The admin panel uploads tsuzuki-<version>.zip and tsuzuki-latest.zip to the public "releases"
-- bucket and writes a row here. Every install, signed in or not, reads the newest row to show
-- "new version + what changed". Only the admin can publish.

create table if not exists public.releases (
  version      text primary key,
  notes        jsonb not null default '{}',     -- { "en": [..], "uk": [..], "ru": [..] }
  file_path    text not null,                    -- object name in the releases bucket
  size         bigint,
  published_at timestamptz not null default now(),
  published_by uuid default auth.uid() references auth.users (id) on delete set null
);
alter table public.releases enable row level security;

drop policy if exists "anyone reads releases" on public.releases;
create policy "anyone reads releases" on public.releases for select using (true);
drop policy if exists "admin publishes" on public.releases;
create policy "admin publishes" on public.releases for insert with check (public.is_admin());
drop policy if exists "admin edits releases" on public.releases;
create policy "admin edits releases" on public.releases for update using (public.is_admin()) with check (public.is_admin());

grant select on public.releases to anon, authenticated;
grant insert, update on public.releases to authenticated;

-- Public bucket: files are downloadable by link; uploads are admin-only.
insert into storage.buckets (id, name, public) values ('releases', 'releases', true)
  on conflict (id) do update set public = true;
drop policy if exists "admin uploads releases" on storage.objects;
create policy "admin uploads releases" on storage.objects for insert to authenticated
  with check (bucket_id = 'releases' and public.is_admin());
drop policy if exists "admin replaces releases" on storage.objects;
create policy "admin replaces releases" on storage.objects for update to authenticated
  using (bucket_id = 'releases' and public.is_admin()) with check (bucket_id = 'releases' and public.is_admin());
drop policy if exists "admin reads release objects" on storage.objects;
create policy "admin reads release objects" on storage.objects for select to authenticated
  using (bucket_id = 'releases' and public.is_admin());
