-- Tsuzuki 2.2: friends, shared lists and recommendations.
-- Run once in Supabase → SQL Editor (safe to run again). Also part of schema.sql.
--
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
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' = 'watching') end,
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' = 'done') end,
    case when f.status = 'accepted' then (select count(*)::int from public.anime_items i where i.user_id = p.id and not i.deleted and i.data->>'status' <> 'deleted') end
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
    and (friend = auth.uid() or public.are_friends(auth.uid(), friend));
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
  public.my_shared_lists(), public.friend_names() from anon, public;
