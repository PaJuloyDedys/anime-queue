# Performance

Measured 2026-12-08 in headless Chrome 158 (sandbox, Linux) with the QA stress test
(Admin panel → Test events → "Stress test: 1000 titles", run three times → 3000 titles).
Real machines are usually faster; the admin panel's *Performance* card shows live numbers
for this browser and the daily reports from every user.

## 3000 titles, before and after 2.8.0

| What | 2.7.1 | 2.8.0 |
| --- | --- | --- |
| Save one change (mutate, p95) | 611 ms | 119 ms |
| Read the whole list | 154 ms | 34 ms |
| Add 1000 titles at once | 410 ms | 85 ms |
| Open the dashboard (p50) | 760 ms | 208 ms |
| Redraw the dashboard (p50) | 485 ms | 107 ms |
| Open the popup | 4528 ms | 312 ms |
| Push 3000 titles to the server | 4.1 s | 1.5 s |
| List size in storage | 1.2 MB | 1.3 MB |

At the owner's real size (~230 titles) everything is roughly 10× smaller: a save is a few
milliseconds, and the whole list is ~100 KB.

## What changed in 2.8.0

- `items` is stored as one JSON string: `chrome.storage` writes a 1.2 MB object array in
  ~210 ms but the same data as a string in ~45 ms.
- The service worker keeps the list in memory between saves (it is the only writer), reuses the
  previous fingerprints and skips rewriting the list when nothing changed.
- The 18+ check per title is memoized per site settings.
- The dashboard draws tiles in chunks of 120 (more as you scroll); the popup shows 40 rows with
  "Show more".

## Extension vs open tabs

A title in the list costs a few kilobytes of storage and no memory while it isn't open. An open
YummyAnime title page measured 13 MB of JS heap in its main frame alone (22 MB allocated,
2026-12-08), and the Kodik player runs in a separate iframe process on top of that; Chrome's Task
Manager (Shift+Esc) typically shows tens to hundreds of MB per such tab. Parking 10 tabs therefore
frees far more memory than the extension uses in total (its dashboard page is ~3–7 MB of heap).

## Reports from users

With *Settings → Data → Performance stats* on (default), each signed-in install upserts one row
per day into `perf_reports` (numbers only: timings, list size, storage, Chrome version). Only the
admin can read them (`perf_overview()`); see `supabase/upgrade-2.8-perf.sql`.
