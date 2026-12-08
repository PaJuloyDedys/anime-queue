-- Tsuzuki 2.5: 18+ titles (data.adult = true) are never shown to friends:
-- not in friend_items() (friend lists, shared-list progress) and not in list_friends() counters.
-- Run once in Supabase → SQL Editor; safe to run again.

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
