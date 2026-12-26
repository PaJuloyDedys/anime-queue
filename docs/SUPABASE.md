# Sync via Supabase

Status: live since 1.5.0. Project URL and publishable key are in `config.mjs`.

## Done
- Every item carries `updatedAt`, the time of its last change, set by `background.mjs` on any modification.
- Purged items leave a tombstone (`tombstones`) so other devices delete them as well.
- `supabase/schema.sql` creates the `anime_items` and `anime_kv` tables, row-level security (each user sees only their own rows), and a trigger that keeps an older version from overwriting a newer one.
- `sync.mjs` handles email/password auth, pushing changed items, pulling remote changes, and merging them with "newest wins". The merge logic is covered by a test.

## Supabase Free plan
- 2 active projects, 500 MB database per project, unlimited API requests. A list of 1,000 titles takes roughly 2-3 MB.
- Free projects pause after a week of inactivity. The extension syncs several times a day while Chrome is in use, so a pause only happens if Chrome stays closed for a week. Resuming is one click in the Supabase dashboard.

## Enabling it
1. Create a Free project at supabase.com.
2. SQL Editor: paste `supabase/schema.sql` and run it.
   Already set up before? Run only the `supabase/upgrade-*.sql` files newer than your version instead (2.0: QA role, 2.1: releases, 2.2: friends, 2.5: 18+ hidden from friends, 2.8: performance reports).
3. Settings → API: copy the Project URL and the `anon` key. These are safe to ship in the extension: RLS protects the data.
4. Authentication → Providers → Email: enabled.
5. Next extension release: a *Sync* panel with sign-up / sign-in, a "Sync now" button, and automatic sync every 30 minutes and after changes.

## Users and roles
- `profiles` stores a display name and a role (`admin` or `user`) for every account in Supabase Auth.
- The first account to sign up becomes admin; admins can read every list and change roles, users only see their own data.
- On first sign-in the extension uploads everything stored locally, and automatic backups keep a copy in the browser either way.

## Notifications on phones (mobile site)
Optional: without it the site simply shows no switch.
1. Edge Functions: deploy a function named `push` with the code of `supabase/functions/push/index.ts` and turn "Verify JWT" off
   (the function checks its callers itself). In your own copy also change `SITE` in it.
2. SQL Editor: run `supabase/upgrade-mobile-push.sql` (in your own copy with your project URL). It makes the tables and a job that
   calls the function every 20 minutes; the first call makes the key pair phones subscribe with.
3. Check: `select status_code, content from net._http_response order by created desc limit 3;` should show 200.

## Later
- Mobile: the same dashboard served as a regular website that reads from Supabase. The layout is already responsive.
