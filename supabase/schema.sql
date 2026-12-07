-- Anime Queue: schema for cross-device sync.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.

-- One row = one title of one user. The item itself lives in `data` (jsonb),
-- so new extension fields never require a migration.
create table if not exists public.anime_items (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  id         text    not null,
  data       jsonb   not null default '{}'::jsonb,
  updated_at bigint  not null,                 -- device change time (ms); decides which version wins
  deleted    boolean not null default false,   -- tombstone: the item was purged
  server_updated_at timestamptz not null default now(),  -- devices pull changes by this column
  primary key (user_id, id)
);

create index if not exists anime_items_pull_idx on public.anime_items (user_id, server_updated_at);

-- Settings and progress of unlisted titles: key -> json.
create table if not exists public.anime_kv (
  user_id    uuid   not null default auth.uid() references auth.users (id) on delete cascade,
  key        text   not null,
  data       jsonb  not null default '{}'::jsonb,
  updated_at bigint not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Every user can only see and change their own rows.
alter table public.anime_items enable row level security;
alter table public.anime_kv    enable row level security;

drop policy if exists "own items" on public.anime_items;
create policy "own items" on public.anime_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own kv" on public.anime_kv;
create policy "own kv" on public.anime_kv
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- An older version never overwrites a newer one (guards against device races),
-- and server_updated_at is always set by the server.
create or replace function public.anime_keep_newest() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;            -- skip the update, keep the newer row
  end if;
  new.server_updated_at := now();
  return new;
end $$;

drop trigger if exists anime_items_keep_newest on public.anime_items;
create trigger anime_items_keep_newest before insert or update on public.anime_items
  for each row execute function public.anime_keep_newest();

drop trigger if exists anime_kv_keep_newest on public.anime_kv;
create trigger anime_kv_keep_newest before insert or update on public.anime_kv
  for each row execute function public.anime_keep_newest();

-- ---------- Users and roles ----------
-- Supabase Auth keeps the accounts (auth.users). profiles adds a display name and a role.
-- The very first account to sign up becomes 'admin'; everyone after that is 'user'.
-- 'qa' is a test account: it can use the admin panel's fake-event tools on its own list.

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text,
  display_name text,
  role         text not null default 'user' check (role in ('admin', 'qa', 'user')),
  created_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- security definer so policies can check the role without recursive RLS lookups
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (
    new.id, new.email, split_part(new.email, '@', 1),
    case when exists (select 1 from public.profiles) then 'user' else 'admin' end
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users see and edit their own profile; admins see everyone and may change roles.
drop policy if exists "read own or admin" on public.profiles;
create policy "read own or admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

-- (No self-update policy: a policy that reads profiles from inside profiles recurses. Admins manage profiles.)
drop policy if exists "update own name" on public.profiles;

drop policy if exists "admin manages roles" on public.profiles;
create policy "admin manages roles" on public.profiles
  for update using (public.is_admin()) with check (public.is_admin());

-- Admins can read (not change) everyone's lists, e.g. for support or stats.
drop policy if exists "admin reads items" on public.anime_items;
create policy "admin reads items" on public.anime_items
  for select using (public.is_admin());

-- Upgrade from 1.x: allow the 'qa' role on an existing table.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'qa', 'user'));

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

-- ---------- API access ----------
-- Explicit grants, so the schema works even if the project was created without
-- "Grant API access to new tables automatically". Signed-out visitors get nothing.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.anime_items to authenticated;
grant select, insert, update, delete on public.anime_kv    to authenticated;
grant select, update                 on public.profiles    to authenticated;
grant execute on function public.is_admin() to authenticated;
revoke all on public.anime_items, public.anime_kv, public.profiles from anon;
