# Sync via Supabase

Status: foundation in place, not yet enabled in the extension.

## Done
- Every item carries `updatedAt`, the time of its last change, set by `background.js` on any modification.
- Purged items leave a tombstone (`tombstones`) so other devices delete them as well.
- `supabase/schema.sql` creates the `anime_items` and `anime_kv` tables, row-level security (each user sees only their own rows), and a trigger that keeps an older version from overwriting a newer one.
- `sync.js` handles email/password auth, pushing changed items, pulling remote changes, and merging them with "newest wins". The merge logic is covered by a test.

## Supabase Free plan
- 2 active projects, 500 MB database per project, unlimited API requests. A list of 1,000 titles takes roughly 2-3 MB.
- Free projects pause after a week of inactivity. The extension syncs several times a day while Chrome is in use, so a pause only happens if Chrome stays closed for a week. Resuming is one click in the Supabase dashboard.

## Enabling it
1. Create a Free project at supabase.com.
2. SQL Editor: paste `supabase/schema.sql` and run it.
3. Settings → API: copy the Project URL and the `anon` key. These are safe to ship in the extension: RLS protects the data.
4. Authentication → Providers → Email: enabled.
5. Next extension release: a *Sync* panel with sign-up / sign-in, a "Sync now" button, and automatic sync every 30 minutes and after changes.

## Later
- Multiple users: each person signs up in the extension and gets a private list; Supabase Auth stores the accounts.
- Mobile: the same dashboard served as a regular website that reads from Supabase. The layout is already responsive.
