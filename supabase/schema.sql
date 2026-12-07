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
