-- Аніме-черга: схема для синхронізації між пристроями.
-- Виконати один раз у Supabase: SQL Editor → New query → вставити → Run.

-- Один рядок = один тайтл одного користувача. Сам запис лежить у data (jsonb),
-- щоб нові поля в розширенні не вимагали міграцій бази.
create table if not exists public.anime_items (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  id         text    not null,
  data       jsonb   not null default '{}'::jsonb,
  updated_at bigint  not null,                 -- час зміни на пристрої (мс), по ньому вирішуємо, чия версія новіша
  deleted    boolean not null default false,   -- «надгробок»: запис стерли назавжди
  server_updated_at timestamptz not null default now(),  -- по цьому полю пристрої забирають зміни
  primary key (user_id, id)
);

create index if not exists anime_items_pull_idx on public.anime_items (user_id, server_updated_at);

-- Налаштування й прогрес тайтлів поза списком: ключ → json.
create table if not exists public.anime_kv (
  user_id    uuid   not null default auth.uid() references auth.users (id) on delete cascade,
  key        text   not null,
  data       jsonb  not null default '{}'::jsonb,
  updated_at bigint not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Кожен бачить і змінює тільки свої рядки.
alter table public.anime_items enable row level security;
alter table public.anime_kv    enable row level security;

drop policy if exists "own items" on public.anime_items;
create policy "own items" on public.anime_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own kv" on public.anime_kv;
create policy "own kv" on public.anime_kv
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Старіша версія ніколи не перезаписує новішу (захист від гонок між пристроями),
-- а server_updated_at завжди ставить сервер.
create or replace function public.anime_keep_newest() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;            -- пропустити оновлення, лишити новіший рядок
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
