-- Tsuzuki: full database schema (sync, roles, releases, friends).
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

-- ======================================================================
-- Friends, shared lists and recommendations (2.2)
-- ======================================================================
-- Privacy model:
--  * friends find each other by a personal friend code, never by browsing users;
--  * a friend sees your lists through friend_items(): title, link, poster, list, progress,
--    favourite and score, but not your notes or reviews;
--  * shared lists and recommendations are visible only to their members / sender and recipient.

-- ---------- profiles: friend code and editable name ----------

alter table public.profiles add column if not exists friend_code text unique;

create or replace function public.new_friend_code() returns text
language plpgsql volatile set search_path = public as $$
declare c text;
begin
  loop
    c := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    exit when not exists (select 1 from public.profiles where friend_code = c);
  end loop;
  return c;
end $$;

update public.profiles set friend_code = public.new_friend_code() where friend_code is null;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, role, friend_code)
  values (
    new.id, new.email, split_part(new.email, '@', 1),
    case when exists (select 1 from public.profiles) then 'user' else 'admin' end,
    public.new_friend_code()
  );
  return new;
end $$;

create or replace function public.set_my_name(name text) returns void
language sql security definer set search_path = public as $$
  update public.profiles set display_name = left(trim(name), 40)
  where id = auth.uid() and length(trim(name)) between 1 and 40;
$$;

-- ---------- friendships ----------
-- One row per pair, stored with user_a < user_b. requested_by tells who sent the request.

create table if not exists public.friendships (
  user_a       uuid not null references auth.users (id) on delete cascade,
  user_b       uuid not null references auth.users (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted')),
  requested_by uuid not null references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
alter table public.friendships enable row level security;
drop policy if exists "see own friendships" on public.friendships;
create policy "see own friendships" on public.friendships for select
  using (auth.uid() in (user_a, user_b));
-- All changes go through the functions below.

create or replace function public.are_friends(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships
    where user_a = least(x, y) and user_b = greatest(x, y) and status = 'accepted');
$$;

create or replace function public.my_friend_code() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select friend_code into c from public.profiles where id = auth.uid();
  if c is null then
    c := public.new_friend_code();
    update public.profiles set friend_code = c where id = auth.uid();
  end if;
  return c;
end $$;

-- Send a request by code. If the other person already asked you, this accepts it.
create or replace function public.send_friend_request(code text) returns json
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); other uuid; other_name text; row public.friendships;
begin
  if me is null then raise exception 'not signed in'; end if;
  select id, display_name into other, other_name from public.profiles where friend_code = upper(trim(code));
  if other is null then raise exception 'friend_code_not_found'; end if;
  if other = me then raise exception 'own_friend_code'; end if;
  select * into row from public.friendships where user_a = least(me, other) and user_b = greatest(me, other);
  if row.user_a is null then
    insert into public.friendships (user_a, user_b, requested_by) values (least(me, other), greatest(me, other), me);
    return json_build_object('name', other_name, 'status', 'outgoing');
  end if;
  if row.status = 'pending' and row.requested_by = other then
    update public.friendships set status = 'accepted' where user_a = row.user_a and user_b = row.user_b;
    return json_build_object('name', other_name, 'status', 'friend');
  end if;
  return json_build_object('name', other_name, 'status', case when row.status = 'accepted' then 'friend' else 'outgoing' end);
end $$;

create or replace function public.respond_friend_request(other uuid, accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if accept then
    update public.friendships set status = 'accepted'
      where user_a = least(me, other) and user_b = greatest(me, other) and status = 'pending' and requested_by = other;
  else
    delete from public.friendships
      where user_a = least(me, other) and user_b = greatest(me, other) and status = 'pending';
  end if;
end $$;

create or replace function public.remove_friend(other uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  -- Shared lists keep both members: unfriending doesn't silently take a list away.
  delete from public.friendships where user_a = least(me, other) and user_b = greatest(me, other);
end $$;

create or replace function public.list_friends()
returns table (id uuid, name text, status text, since timestamptz, watching int, done int, total int)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name,
    case when f.status = 'accepted' then 'friend' when f.requested_by = auth.uid() then 'outgoing' else 'incoming' end,
    f.created_at,
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' = 'watching' and coalesce((i.data->>'adult')::boolean, false) = false) end,
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' = 'done' and coalesce((i.data->>'adult')::boolean, false) = false) end,
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' <> 'deleted' and coalesce((i.data->>'adult')::boolean, false) = false) end
  from public.friendships f
  join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
  where auth.uid() in (f.user_a, f.user_b)
  order by f.status, p.display_name;
$$;

-- A friend's lists, without private notes and reviews.
create or replace function public.friend_items(friend uuid)
returns table (id text, title text, url text, poster text, status text, watched int, episode int, total int,
               fav boolean, my_rating int, updated_at bigint)
language sql stable security definer set search_path = public as $$
  select i.id, i.data->>'title', i.data->>'url', i.data->>'poster', i.data->>'status',
    coalesce(jsonb_array_length(case when jsonb_typeof(i.data->'watched') = 'array' then i.data->'watched' end), 0),
    coalesce((i.data->>'episode')::int, 0), coalesce((i.data->>'total')::int, 0),
    coalesce((i.data->>'fav')::boolean, false), coalesce((i.data->>'myRating')::int, 0), i.updated_at
  from public.anime_items i
  where i.user_id = friend and not i.deleted and i.data->>'status' <> 'deleted'
    and (friend = auth.uid() or (public.are_friends(auth.uid(), friend) and coalesce((i.data->>'adult')::boolean, false) = false));
$$;

-- ---------- shared lists ----------

create table if not exists public.shared_lists (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 60),
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.shared_list_members (
  list_id  uuid not null references public.shared_lists (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create table if not exists public.shared_list_items (
  list_id  uuid not null references public.shared_lists (id) on delete cascade,
  item_key text not null,                         -- normalized title URL, same on every member's side
  title    text not null,
  url      text not null,
  poster   text,
  added_by uuid references auth.users (id) on delete set null default auth.uid(),
  added_at timestamptz not null default now(),
  primary key (list_id, item_key)
);
alter table public.shared_lists enable row level security;
alter table public.shared_list_members enable row level security;
alter table public.shared_list_items enable row level security;

create or replace function public.is_list_member(list uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shared_list_members where list_id = list and user_id = auth.uid());
$$;

drop policy if exists "members see lists" on public.shared_lists;
create policy "members see lists" on public.shared_lists for select using (public.is_list_member(id) or owner = auth.uid());
drop policy if exists "members rename lists" on public.shared_lists;
create policy "members rename lists" on public.shared_lists for update using (public.is_list_member(id)) with check (public.is_list_member(id));
drop policy if exists "owner deletes lists" on public.shared_lists;
create policy "owner deletes lists" on public.shared_lists for delete using (owner = auth.uid());

drop policy if exists "members see members" on public.shared_list_members;
create policy "members see members" on public.shared_list_members for select using (public.is_list_member(list_id));
drop policy if exists "leave a list" on public.shared_list_members;
create policy "leave a list" on public.shared_list_members for delete using (user_id = auth.uid());

drop policy if exists "members see items" on public.shared_list_items;
create policy "members see items" on public.shared_list_items for select using (public.is_list_member(list_id));
drop policy if exists "members add items" on public.shared_list_items;
create policy "members add items" on public.shared_list_items for insert with check (public.is_list_member(list_id) and added_by = auth.uid());
drop policy if exists "members remove items" on public.shared_list_items;
create policy "members remove items" on public.shared_list_items for delete using (public.is_list_member(list_id));

-- Create a list with friends in one call; only accepted friends can be added.
create or replace function public.create_shared_list(name text, members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); lid uuid; m uuid;
begin
  if me is null then raise exception 'not signed in'; end if;
  insert into public.shared_lists (name, owner) values (left(trim(name), 60), me) returning id into lid;
  insert into public.shared_list_members (list_id, user_id) values (lid, me);
  foreach m in array coalesce(members, '{}') loop
    if public.are_friends(me, m) then
      insert into public.shared_list_members (list_id, user_id) values (lid, m) on conflict do nothing;
    end if;
  end loop;
  return lid;
end $$;

create or replace function public.add_list_member(list uuid, member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_list_member(list) then raise exception 'not a member'; end if;
  if not public.are_friends(auth.uid(), member) then raise exception 'not a friend'; end if;
  insert into public.shared_list_members (list_id, user_id) values (list, member) on conflict do nothing;
end $$;

-- Lists I'm in, with members' names.
create or replace function public.my_shared_lists()
returns table (id uuid, name text, owner uuid, created_at timestamptz, members json, items int)
language sql stable security definer set search_path = public as $$
  select l.id, l.name, l.owner, l.created_at,
    (select json_agg(json_build_object('id', p.id, 'name', p.display_name) order by m.added_at)
       from public.shared_list_members m join public.profiles p on p.id = m.user_id where m.list_id = l.id),
    (select count(*)::int from public.shared_list_items i where i.list_id = l.id)
  from public.shared_lists l
  where public.is_list_member(l.id)
  order by l.created_at;
$$;

-- ---------- recommendations ----------

create table if not exists public.recommendations (
  id         uuid primary key default gen_random_uuid(),
  from_user  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  to_user    uuid not null references auth.users (id) on delete cascade,
  item_key   text not null,
  title      text not null,
  url        text not null,
  poster     text,
  message    text check (length(message) <= 500),
  status     text not null default 'new' check (status in ('new', 'planned', 'dismissed')),
  created_at timestamptz not null default now()
);
alter table public.recommendations enable row level security;
drop policy if exists "sender and recipient see" on public.recommendations;
create policy "sender and recipient see" on public.recommendations for select using (auth.uid() in (from_user, to_user));
drop policy if exists "recommend to friends" on public.recommendations;
create policy "recommend to friends" on public.recommendations for insert
  with check (from_user = auth.uid() and public.are_friends(auth.uid(), to_user));
drop policy if exists "recipient answers" on public.recommendations;
create policy "recipient answers" on public.recommendations for update using (to_user = auth.uid()) with check (to_user = auth.uid());
drop policy if exists "sender deletes" on public.recommendations;
create policy "sender deletes" on public.recommendations for delete using (from_user = auth.uid());

-- Names for the people in my recommendations and shared lists (friends only).
create or replace function public.friend_names()
returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name from public.profiles p
  where p.id = auth.uid() or public.are_friends(auth.uid(), p.id)
     or exists (select 1 from public.shared_list_members a join public.shared_list_members b on a.list_id = b.list_id
                where a.user_id = auth.uid() and b.user_id = p.id);
$$;

-- ---------- grants ----------
grant select on public.friendships to authenticated;
grant select, update, delete on public.shared_lists to authenticated;
grant select, delete on public.shared_list_members to authenticated;
grant select, insert, delete on public.shared_list_items to authenticated;
grant select, insert, update, delete on public.recommendations to authenticated;
revoke all on public.friendships, public.shared_lists, public.shared_list_members, public.shared_list_items, public.recommendations from anon;
revoke execute on function public.new_friend_code() from anon, authenticated, public;
grant execute on function public.set_my_name(text), public.my_friend_code(), public.send_friend_request(text),
  public.respond_friend_request(uuid, boolean), public.remove_friend(uuid), public.list_friends(),
  public.friend_items(uuid), public.create_shared_list(text, uuid[]), public.add_list_member(uuid, uuid),
  public.my_shared_lists(), public.friend_names(), public.are_friends(uuid, uuid), public.is_list_member(uuid)
  to authenticated;
revoke execute on function public.set_my_name(text), public.my_friend_code(), public.send_friend_request(text),
  public.respond_friend_request(uuid, boolean), public.remove_friend(uuid), public.list_friends(),
  public.friend_items(uuid), public.create_shared_list(text, uuid[]), public.add_list_member(uuid, uuid),
  public.my_shared_lists(), public.friend_names(), public.are_friends(uuid, uuid) from anon, public;

-- ======================================================================
-- Performance reports (2.8)
-- ======================================================================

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

-- ======================================================================
-- Watching together (3.1)
-- ======================================================================
-- Tsuzuki 3.1: watching together.
-- A room is one title + episode + dub that its members watch in sync. Anyone signed in who has
-- the room code can join (the code is the invitation); members can invite their friends, and the
-- invite shows up in the friend's bell. All access goes through the functions below; the tables
-- themselves are closed to clients.
-- Play/pause/seek travel over Supabase Realtime broadcast on the room's secret `channel`; the
-- room row is the source of truth (`seq` grows with every change) and is polled as a fallback
-- when the websocket is blocked.
-- Run once in Supabase → SQL Editor; safe to run again.

create table if not exists public.watch_rooms (
  id         text primary key,                                   -- 6-character room code
  host       uuid not null references auth.users (id) on delete cascade,
  channel    uuid not null default gen_random_uuid(),            -- Realtime topic, members only
  title_url  text not null check (length(title_url) <= 500),
  title      text check (length(title) <= 300),
  poster     text check (length(poster) <= 500),
  episode    text check (length(episode) <= 20),
  dub        jsonb,
  state      jsonb not null default '{"playing": false, "t": 0}',
  seq        bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.watch_room_members (
  room_id   text not null references public.watch_rooms (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  ready     text,                                                -- '<episode>|<dub key>' once the player started
  primary key (room_id, user_id)
);
create table if not exists public.watch_room_invites (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.watch_rooms (id) on delete cascade,
  from_user  uuid not null references auth.users (id) on delete cascade,
  to_user    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (room_id, to_user)
);
alter table public.watch_rooms enable row level security;
alter table public.watch_room_members enable row level security;
alter table public.watch_room_invites enable row level security;
revoke all on public.watch_rooms, public.watch_room_members, public.watch_room_invites from anon, authenticated;

create or replace function public.is_room_member(room text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.watch_room_members where room_id = room and user_id = auth.uid());
$$;

-- What a member sees: the room, its members (with names) and the server clock in ms.
create or replace function public.room_view(room text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', r.id, 'me', auth.uid(), 'host', r.host, 'channel', r.channel, 'title_url', r.title_url, 'title', r.title,
    'poster', r.poster, 'episode', r.episode, 'dub', r.dub, 'state', r.state, 'seq', r.seq,
    'now', floor(extract(epoch from clock_timestamp()) * 1000),
    'members', coalesce((select json_agg(json_build_object(
        'id', m.user_id, 'name', coalesce(p.display_name, ''), 'ready', m.ready,
        'online', m.last_seen > now() - interval '20 seconds') order by m.joined_at)
      from public.watch_room_members m left join public.profiles p on p.id = m.user_id
      where m.room_id = r.id), '[]'::json))
  from public.watch_rooms r where r.id = room;
$$;

create or replace function public.room_create(title_url text, title text, poster text, episode text, dub jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare code text; abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  -- housekeeping: rooms nobody touched for a day
  delete from public.watch_rooms where updated_at < now() - interval '1 day';
  loop
    code := '';
    for i in 1..6 loop code := code || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from public.watch_rooms where id = code);
  end loop;
  insert into public.watch_rooms (id, host, title_url, title, poster, episode, dub)
  values (code, auth.uid(), room_create.title_url, left(room_create.title, 300), left(room_create.poster, 500), room_create.episode, room_create.dub);
  insert into public.watch_room_members (room_id, user_id) values (code, auth.uid());
  return public.room_view(code);
end $$;

create or replace function public.room_join(room text) returns json
language plpgsql security definer set search_path = public as $$
declare code text := upper(trim(room));
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.watch_rooms where id = code and updated_at > now() - interval '1 day') then
    raise exception 'room_not_found';
  end if;
  if not public.is_room_member(code) then
    if (select count(*) from public.watch_room_members where room_id = code) >= 8 then raise exception 'room_full'; end if;
    insert into public.watch_room_members (room_id, user_id) values (code, auth.uid()) on conflict do nothing;
  end if;
  update public.watch_room_members set last_seen = now() where room_id = code and user_id = auth.uid();
  delete from public.watch_room_invites where room_id = code and to_user = auth.uid();
  return public.room_view(code);
end $$;

-- Heartbeat: marks me online (and whether my player is ready), returns the room.
create or replace function public.room_poll(room text, ready text) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_member(room) then raise exception 'not a room member'; end if;
  update public.watch_room_members set last_seen = now(), ready = left(room_poll.ready, 200)
  where room_id = room and user_id = auth.uid();
  return public.room_view(room);
end $$;

-- A control action by any member: the new playback state (and episode/dub when they change).
-- `at` is stamped with the server clock so every member can extrapolate the position.
create or replace function public.room_set(room text, state jsonb, episode text, dub jsonb) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_member(room) then raise exception 'not a room member'; end if;
  update public.watch_rooms r set
    state = jsonb_build_object('playing', coalesce((room_set.state->>'playing')::boolean, false),
                               't', greatest(0, coalesce((room_set.state->>'t')::numeric, 0)),
                               'at', floor(extract(epoch from clock_timestamp()) * 1000),
                               'by', auth.uid(), 'action', left(room_set.state->>'action', 20)),
    episode = coalesce(room_set.episode, r.episode),
    dub = coalesce(room_set.dub, r.dub),
    seq = r.seq + 1, updated_at = now()
  where r.id = room;
  if room_set.episode is not null then   -- a new episode: everyone has to start their player again
    update public.watch_room_members set ready = null where room_id = room;
  end if;
  update public.watch_room_members set last_seen = now() where room_id = room and user_id = auth.uid();
  return public.room_view(room);
end $$;

create or replace function public.room_leave(room text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.watch_room_members where room_id = room and user_id = auth.uid();
  delete from public.watch_rooms r where r.id = room
    and not exists (select 1 from public.watch_room_members m where m.room_id = r.id);
end $$;

create or replace function public.room_invite(room text, friend uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_member(room) then raise exception 'not a room member'; end if;
  if not public.are_friends(auth.uid(), friend) then raise exception 'not a friend'; end if;
  insert into public.watch_room_invites (room_id, from_user, to_user) values (room, auth.uid(), friend)
  on conflict (room_id, to_user) do update set from_user = excluded.from_user, created_at = now();
end $$;

-- Invites to me from the last 3 hours, for rooms that still exist and I'm not in yet.
create or replace function public.my_room_invites()
returns table (id uuid, room_id text, from_name text, title text, poster text, title_url text, episode text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.room_id, coalesce(p.display_name, ''), r.title, r.poster, r.title_url, r.episode, i.created_at
  from public.watch_room_invites i
  join public.watch_rooms r on r.id = i.room_id
  left join public.profiles p on p.id = i.from_user
  where i.to_user = auth.uid() and i.created_at > now() - interval '3 hours'
    and not exists (select 1 from public.watch_room_members m where m.room_id = i.room_id and m.user_id = auth.uid())
  order by i.created_at desc limit 20;
$$;

revoke execute on function public.is_room_member(text), public.room_view(text), public.room_create(text, text, text, text, jsonb),
  public.room_join(text), public.room_poll(text, text), public.room_set(text, jsonb, text, jsonb), public.room_leave(text),
  public.room_invite(text, uuid), public.my_room_invites() from anon, public;
revoke execute on function public.room_view(text) from authenticated;
grant execute on function public.is_room_member(text), public.room_create(text, text, text, text, jsonb),
  public.room_join(text), public.room_poll(text, text), public.room_set(text, jsonb, text, jsonb), public.room_leave(text),
  public.room_invite(text, uuid), public.my_room_invites() to authenticated;
