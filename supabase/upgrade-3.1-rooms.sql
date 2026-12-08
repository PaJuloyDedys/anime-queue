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
