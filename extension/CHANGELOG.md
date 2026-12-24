# Changelog

## 3.3.0 - 2026-12-25
- Settings, with your own sites and their 18+ marks, are now kept in the account and come back after a reinstall or on another computer. Before, they lived only in the browser and were lost with it. Two browsers with different sites get both lists on the first sync. The birthday stays on the device.
- Title card redesign: the poster behind the header, one big play button, one switch for lists, everything else in a "⋯" menu. Watched episodes are pale and the next one is bright; a title with more than 48 episodes shows two rows around the next one. The note and a long description unfold on demand. The garland no longer crosses the card, and an update in the background no longer erases a note being typed.
- Descriptions are no longer cut at 600 characters (now 2000).
- Friends page redesign: friends first, with posters of what they watch now; a request to be friends is on top; the code, adding a friend and the name friends see are one card; removing a friend moved to a "⋯" menu; the form for a new shared list opens on demand.
- Settings are split into Appearance, Watching, Account, and Updates and data. The open section is kept in the address. All settings stayed.
- Admin panel is split into Overview, Users, Performance, and Tests and backups. Roles and speed reports are one table; only the last 3 backups are shown until asked for all.
- On narrow tiles the quick buttons are a little smaller, so the play button no longer covers "Dropped"; they stay in one line with it.
- Side panel: Friends is near the top with a count of requests and new recommendations, Watching shows its total beside the new ones, the four stat boxes became one, and the account row at the bottom shows the sync and leads to Settings and the admin panel. The version is in Settings, Updates and data.

## 3.2.2 - 2026-12-25
- Popup redesign. It is exactly as tall as Chrome allows and only the list scrolls, with the scrollbar hidden and a soft fade at the bottom; before, the page and the list both had scrollbars.
- Rows: one progress bar, what's next on the left, progress on the right, "+N new" beside the title. On hover the poster shows a play sign and the title line gets "⋯" with a menu in words (pause, planned, delete), so nothing covers the row and "untouched for N days" is no longer cut off.
- The anime in the current tab takes one compact row with its poster.
- Account: an avatar with a sync dot opens a menu over the list (sync and its error, other accounts, settings, sign out), or the sign-in form when signed out. Escape or a click outside closes it.
- Notifications in the same style: "Remind tomorrow" is an icon, only room invitations have a red button, and the bell stays visible when there is nothing new.
- Friends page: the hint about rooms no longer mentions an emoji the button lost in 3.2.1.

## 3.2.1 - 2026-12-25
- Watch page header: a frosted bar with the logo in the middle, the YummyAnime link on the left, Together and Theater on the right. Its text was muted and lay straight on the ambient poster, unreadable on some colours. Together has a line icon instead of an emoji that vanished on dark.
- The description, genres and facts are in a card as wide as the player; the title isn't repeated there (it stays next to the poster, and for screen readers).
- Watched episode numbers have more contrast; no sideways scrolling in narrow windows (the glow behind the player stuck out).

## 3.2.0 - 2026-12-25
- Watch page on wide screens (over 1500 px): episodes and dubs move to a panel on the left of the player, so the dub list gets the full height; the right side keeps the room, the title and the list. Narrower windows keep both on the right.
- Franchise card: the title's watch order (seasons, films, specials) with posters and the list each one is in; a click opens it on the watch page (in a new tab while in a room).
- The next-episode badge also shows in the player's own full screen (Kodik and Alloha). The page can't draw over it, so a small content script (`content/player.mjs`) draws the badge inside the player's frame. It works only in frames embedded by Tsuzuki's watch page. New access: kodikplayer.com and alloha.yani.tv.

## 3.1.6 - 2026-12-25
- Alloha is fully supported next to Kodik: episodes are marked by themselves, the page keys (space/K, ←/→) work and rooms can use it. It now reports `timeupdate/play/pause/seek/duration` and takes `play/pause/seek` as JSON strings. A chosen episode starts without another click.
- One "skip opening" button: Kodik and Alloha show their own (it works in full screen too), so ours, which covered it, is only used with Aksor.
- The next episode no longer starts by itself: at the ending a badge in the player's bottom right corner offers it (Watch / Not now). It can't be shown over the player's own full screen; it is there after leaving it.
- Default dub: with equally many episodes Kodik comes first, then Alloha, then Aksor (it was Aksor by chance).
- Known: YummyAnime's CVH page now hides that player's own controls, and its video needs VK's servers. CVH stays in the list, unsupported.

## 3.1.5 - 2026-12-11
- Fix: watching in the player's full screen, the switch to the next episode threw you out of full screen and the new player's full-screen button then only toggled its icon. The player's frame was removed while it was in full screen; now the page leaves full screen first and replaces the frame after that.
- Removed Tsuzuki's own full screen from 3.1.4 (button under the player, F): in Chrome a full screen started by the page leaves the player's own full-screen button hanging (its request never completes until the next episode). Full screen is the player's own again; the focus handoff and the space/arrow keys stay.

## 3.1.4 - 2026-12-11
- Fix: after the next episode started by itself, full screen seemed broken. The new player is a new frame, so the focus stayed on the page and F/space reached nothing, and the player's own full screen always ended with the old frame. Now the new player gets the focus back if the viewer was in the old one.
- Tsuzuki's own full screen (button under the player or F): it wraps the player together with Skip opening, the next-episode card and room notes, so it stays on through auto-next.
- Keys on the watch page when the focus isn't in the player (Kodik/Aksor): space or K play/pause, ←/→ seek 10 s.
- Fix (English): the next-episode card said "Season:" and "Undo" instead of "Now" and "Cancel", and dialogs' Cancel read "Undo".

## 3.1.3 - 2026-12-09
- Find cards: the actions always stack the same way (▶ Watch, then the list slot) at a fixed size; a title in the lists shows "✓ <list>" as a button that opens its card in the drawer (it was a small tag that sometimes sat beside Watch, sometimes below); deleted titles count as not in the lists ("+ Plans" brings them back) instead of showing the raw status "deleted".
- Release notes for 3.1.3 sum up everything since 3.0.0 (the first big update for most installs).

## 3.1.2 - 2026-12-09
- Watch page: previous/next episode are centred SVG chevrons (the ‹ › glyphs sat off-centre), and the controls row under the player is a frosted bar that stays readable on any ambient colour (dark in theater mode).
- The season's falling particles (as on the dashboard) now fall behind the watch page too; theater mode stops them, and they follow the Animations setting.
- The update banner shows "Headline — details" notes with a bold headline.

## 3.1.1 - 2026-12-09
- An invite to watch together also shows a system notification (it stays until answered) with Join and Not now; Join opens the room, the bell note is cleared. Settings → Lists → "Invite notifications" turns it off (`settings.notifyRooms`, on by default). This is the second system notification besides "added to Watching" (owner's decision).

## 3.1.0 - 2026-12-09
- **Watch together.** "👥 Together" on the watch page creates a room (a 6-character code) or joins one by code. Everyone in the room controls play, pause and seeking; switching the episode or dub moves everyone. Members, who is still loading the player and who left are shown in a "Watching together" card in the side panel; short notes over the player say who paused, skipped or joined.
- Invites: pick a friend in the room card and the invite arrives in their bell within a minute (new `rooms` alarm, `my_room_invites()`), with a Join button; or copy the invite text (code + link) for a messenger. The Friends page has a "Join by code" field.
- Sync: the room row is the source of truth (`room_set` stamps the server clock, `seq` orders changes); changes go out over Supabase Realtime broadcast on the room's secret channel (plain WebSocket, Phoenix protocol, no SDK) and the room is polled every 6 s, or every 2 s when the websocket is blocked ("slow mode"). Players closer than 2 s aren't touched; further apart they seek.
- Ready barrier after an episode switch: playback starts once everyone online has their player running (each sees its own pre-roll ad); after 25 s anyone can start without the slow ones.
- Rooms only use Kodik and Aksor dubs (the players that accept commands). Progress, auto-add and the episode log work for every member as when watching alone.
- New SQL: `supabase/upgrade-3.1-rooms.sql` (tables closed to clients, security-definer functions `room_create/join/poll/set/leave/invite`, `my_room_invites`; rooms untouched for a day are removed).

## 3.0.2 - 2026-12-09
- Watch page ambient light: the title's poster, blurred, glows behind the player and fills the page margins (fades in once the poster loads, breathes slowly, dimmer in dark mode and theater mode); the side panel's cards are slightly translucent.
- Motion, each kept to one moment: an entrance sequence (the player settles in, the panel's cards follow one by one); the new player fades in when switching episode or dub and the episode label slides; the progress bar fills smoothly and a newly watched episode pops; the "Watched" check draws itself; changing the list rings its card; "Skip opening" and the next-episode card slide in. All of it respects the Animations setting and reduced motion.
- Fix: the watch page crashed when a non-YummyAnime title was found on YummyAnime (it wrote to a missing element).

## 3.0.1 - 2026-12-09
- Watch page redesign: the player with a side panel — poster and title, the list it's in (a status picker; picking one adds a title that isn't in a list yet), progress and the next episode's air date, an episode grid and the dubs as a list (Kodik/Aksor first, the rest under "No automatic episode marks"). Under the player: episode, dub, player and length, then the title's year, type, rating, genres and description. Theater mode puts the panel below the player.
- The popup recognises the watch page as the title's tab (the "now watching" card and Save/Park work there too); `addFromTab` maps it as well.
- One search for everything: the list search box also searches YummyAnime and shows the titles that aren't in your lists below your matches, with ▶ Watch and + Plans. "/" opens Find on pages without the search box.
- Find: collections (ongoing, best of this year, best of all time) with genre and type filters and "Show more" (`catalog` and `catalog-filters` messages; `/api/anime` and `/api/anime/catalog`, filters cached for a day).

## 3.0.0 - 2026-12-09
- **Watch in Tsuzuki** (`watch/watch.html?u=<title url>&ep=N`): plays YummyAnime titles with the players YummyAnime publishes (`/api/anime/{id}/videos`), with an episode strip, previous/next, a dub picker, "Skip opening" (from the API's `skips`), the next episode after a 5-second countdown when the ending starts, theater mode (T) and "✓ Watched".
- The watch page counts as the title's tab: `tabTitleUrl()` maps it to the title URL in the tab cache, `reconcile`, last-session restore and `openTabId`; it sends the same `hello`/`progress` messages as `content.mjs`. Auto-add to Watching (rule 1), closing the tab, the bell, the episode log and "To the tab" behave exactly as on YummyAnime.
- Players: Kodik and Aksor report time and duration and accept play/pause/seek, so episodes are marked at 85 % or at the ending; CVH and Alloha only play — the dub picker marks them "no auto-marking" and episodes are marked by hand.
- Dub memory: `item.dub = {player, dubbing}`; the next episode opens with the same dub.
- "▶ Episode N" (dashboard, popup) opens the watch page for YummyAnime titles; Settings → Appearance → *Where to watch episodes* switches back to the site (`settings.watchIn`). Titles from other sites open as before; on the watch page they're looked up on YummyAnime by exact name, else the tab goes to their own site.
- **Find** page in the dashboard: search the YummyAnime catalogue (up to 24 results, posters, year, type, episodes, rating) with ▶ Watch and + Plans; popup search results get a ▶ button too.

## 2.12.2 - 2026-12-09
- Season icons change the whole ticket too, like the holidays: winter — blue with a snowflake, spring — pink with a sakura flower, summer — sunny orange with a sun, autumn — rust with a leaf (the emblem shows from 32 px; at 16 px the colour carries it). The old corner marks (snow cap, petal, sun, leaf) are gone.

## 2.12.1 - 2026-12-08
- Holiday icons change the whole ticket (toolbar, logo, tab icon): New Year — green with a Santa hat, Valentine's — pink with a heart, Halloween — a dark-purple tile with an orange jack-o'-lantern ticket, birthday — purple with a party hat. Seasons keep their small marks.
- Year recap: the close button's cross is an SVG centred in its circle; the focus ring shows only for keyboard focus.

## 2.12.0 - 2026-12-08
- All scripts are `.mjs` now (were `.js`). Yandex Browser on Windows (and possibly other Chromium builds) refuses to let the File System Access API create or open any `.js` file ("getFileHandle: Name is not allowed", Windows Script Host extension), so the one-click Update couldn't write the code. `.mjs` is allowed there and served as JavaScript.
- Moving from 2.11 to this version works with the old Update button: the package has no `.js` files; leftover `.js` files in the folder are unused.
- The updater recognises the extension folder by its manifest key, or by the service worker path with either extension.

## 2.11.1 - 2026-12-08
- Updater: when Chrome refuses to write a file into the extension folder, the error names the file; documentation files (`*.md`, `*.txt`) that can't be written are skipped instead of stopping the update. (A friend's install stopped on "getFileHandle: Name is not allowed" without saying which file.)

## 2.11.0 - 2026-12-08
- Own theme ("Custom" in Settings → Appearance → Theme): pick the accent (8 presets or any colour), a neutral or accent-tinted background, a light or dark side bar. Neutral grey base for light and dark modes; text on the accent switches to dark for light colours. Seasonal and holiday tints leave a custom accent alone.
- The same theme on YummyAnime (switch "Theme on YummyAnime", on by default): `content.js` overrides the site's CSS variables (`--main-red`, and the backgrounds and borders when tinted) with an `!important` rule; the site's own light/dark mode stays.
- Holidays dress up the name and logo: a gradient "Tsuzuki" (New Year, Valentine's, Halloween, birthday), chasing lights under it for New Year, snow over the ticket in winter and at New Year, a heartbeat, a pumpkin glow and a bounce. The dashboard's tab icon gets the seasonal or holiday mark too. Animations stop when Animations are off or the system asks for reduced motion.

## 2.10.1 - 2026-12-08
- Year recap lives only in the sidebar: the Overview banner is gone. Settings → Appearance → *Year recap* hides the sidebar item too (`settings.recap`).

## 2.10.0 - 2026-12-08
- Weekly schedule (`dashboard/schedule-view.js`): the "Watching" ongoings on the weekday and time of their next episode (YummyAnime's `next_date`, repeated weekly), today highlighted, episodes already out this week dimmed, new unwatched ones marked. A compact week strip replaces the old ongoing list on the Overview; the full calendar is the new *Schedule* page (shown in the sidebar when there are ongoings in Watching).
- Year recap (`dashboard/recap-view.js`): full-screen story slides (episodes and hours, titles, favourite genres, top titles, the biggest marathon or the longest title) with a shareable 1080×1350 PNG card at the end. Available from December 1 to January 31 (sidebar item and a banner on the Overview). 2026 counts everything in the lists.
- Episode log: newly watched episodes are counted per day in `item.epDays` (synced with the item), so later recaps are exact. Imports and manual catch-up marks of more than 3 episodes at once aren't logged.

## 2.9.3 - 2026-12-08
- Updater safety: the Update button only installs packages from the project's own Supabase `releases` bucket, and only when the package's manifest `key` matches the installed extension (so a package that isn't Tsuzuki can't be written into the folder).
- Release workflow hardening before the repository goes public: runs only on `main` of `PaJuloyDedys/anime-queue`, `actions/checkout` pinned to a commit, credentials not persisted, one run at a time; new `rebuild` input recreates all releases and tags after a history rewrite. Checklist in `docs/PUBLISHING.md`.

## 2.9.2 - 2026-12-08
- Title card: the action row is one line of equal-height buttons: a compact primary button (▶ Episode N / Open / To the tab), then icon buttons for Recommend, Share, ♥ and 18+, with tooltips. The primary button lost its stray top margin that pushed the row out of line.
- Mark any title as 18+ by hand (the 18+ button in the card; `item.adultMark` true/false overrides the site rule in `mutate`, synced, so friends stop seeing it too). Titles whose YummyAnime genres include Эротика/Хентай show "Looks like 18+ — Mark as 18+ / No" in the card; "No" is remembered (`adultHintDismissed`).

## 2.9.1 - 2026-12-08
- Fix: one failed update check hid the update banner for good. `update-status` returned a field named `error`, and `send()` in the pages treats that as a failed request, so the banner (and the page's own re-check, and the admin panel) gave up. The field is now `checkError`. Found on a friend's install updated 2.3 → 2.7.1 whose last check had failed on a blocked network.
- Start-up is fault-tolerant: alarms are created and the update check runs first; every other install/startup step runs on its own (`step()`), and a failure is logged to `bootErrors` (shown in diagnostics) instead of stopping the rest. Every service-worker wake re-creates missing alarms and re-checks for updates if the last check is older than 35 minutes.
- Update check and the Update download retry twice with timeouts (`Sync.fetchRetry`); a blocked network gives a clear message with "turn on a VPN or download the zip".
- Settings → Data shows the version, the last check time, the last check error and a *Check for updates* button for every user.

## 2.9.0 - 2026-12-08
- Remembered accounts: "Remember this account" on sign-in/sign-up keeps its refresh token in `savedAccounts` (max 6; `background/account.js`). Settings → Account and the popup list the other accounts with one-click Switch (syncs and wipes the current local copy, resumes the other session, pulls its list) and Forget. "Sign in to another account" parks the current one without forgetting it. Sign-out forgets the account.
- Admin panel → Test events: "Switch to QA account" / "Back to admin account" when both are remembered (the saved role follows `admin-set-role`).
- Seasons now change the UI, not only the background: the theme accent is blended with the season's colour (`data-season` on `<html>`, `--accent-base` + `color-mix`), poster placeholders and soft fills follow; the Yummy sidebar highlight too.
- Seasonal ticket: a snow cap, sakura petal, sun or maple leaf on the toolbar icon and the sidebar/popup logo (`drawIcon({deco})`; `settings.seasonIcon`).
- Holidays (`settings.holidays`, on by default): New Year (Dec 20 – Jan 7: blinking garland, snow, cranberry accent), Valentine's Day (Feb 12–15: hearts), Halloween (Oct 25 – Nov 1: orange/purple confetti, pumpkin icon), and the user's birthday (`settings.birthday`, day + month in Settings → Appearance: confetti). Each has its own accent, icon mark and greeting on the Overview.

## 2.8.0 - 2026-12-08
- Performance metrics (`background/perf.js`): rolling samples of `mutate`, sync, metadata refresh, every message type, dashboard open/redraw and popup open, plus list/storage size and dashboard heap. Shown in a new *Performance* card in the admin panel (admin + QA).
- Daily report per signed-in user to `perf_reports` (numbers only; `settings.shareStats`, Settings → Data). The admin sees everyone's latest numbers via `perf_overview()`. Run `supabase/upgrade-2.8-perf.sql`.
- QA tools: "Stress test: 1000 titles" (times adding, saving one change, reading and drawing) and "Remove stress titles".
- Speed: `items` stored as a JSON string (5× faster writes); the list is cached in the service worker between saves with reused fingerprints; no rewrite when nothing changed; memoized 18+ check. Dashboard tiles render in chunks of 120 on scroll; popup shows 40 rows + "Show more". At 3000 titles: save p95 611 → 119 ms, dashboard open 760 → 208 ms, popup 4.5 s → 0.3 s. Details in `docs/PERFORMANCE.md`.

## 2.7.1 - 2026-12-08
- Update checks every 30 minutes instead of 6 hours, plus on every popup/dashboard open when the last check is older than 5 minutes (in the background: the banner renders from the cached answer and repaints if a new version appears).

## 2.7.0 - 2026-12-08
- One-click self-update for unpacked installs (`dashboard/updater.js`): the user connects the extension folder once (File System Access API, handle kept in IndexedDB; Settings → Data → Connect folder, or on the first Update). "Update" in the banner downloads the published zip, unpacks it (`shared/unzip.js`, stored + deflate), writes the files (manifest last), removes files dropped from `files.json`, backs up the list, and calls `chrome.runtime.reload()`; the dashboard reopens and shows "What's new". The folder is checked to be ours (same manifest key) and the package version must match the release.
- The popup's update banner has an Update button that opens the dashboard's banner (the folder prompt needs a page).
- The zip link stays as a manual fallback.

## 2.6.0 - 2026-12-08
- Tiles: on hover, a row of icon buttons moves the title to another list (the current one is left out), with an Undo toast. Hidden on touch screens.
- Titles added because their tab was closed (or found open after a browser exit) raise a quiet system notification (`notifications` permission); a click opens the title card. `settings.notifyAdds`, switch in Settings → Lists.
- Finishing a title (manually or by watching the last episode) adds a bell note with the next entry of its franchise watch order that isn't in any list yet, with "Add to plans".
- `loaderHtml()`: an animated Tsuzuki ticket for network-backed views (friends, admin panel, users).
- Popup: ♥ before favourite titles.

## 2.5.0 - 2026-12-08
- 18+ content: `settings.adult` switch (Settings → Lists). Titles from adult sites carry `adult: true` (recomputed in `mutate()` from the site, so marking a site re-marks its titles). When on, they leave every regular list, counters and stats and live in a separate "18+" nav section with a status filter; the popup gets an "18+" tab. When off, they stay in the regular lists.
- Built-in sites HentaiHub (`*.hentai-hub.*`, title pages `/hentai/<id>-slug`; `normUrl` drops the `vN.` mirror prefix) and HentaiLib (`hentailib.me|org|net`, `/ru/manga|anime/<id>--slug` and old `/<slug>`).
- Custom sites can be marked 18+ (`settings.adultSites`): checkbox when adding, "18+" toggle on each chip; the site checker shows the 18+ mark.
- Friends never see 18+ titles: `friend_items()` and `list_friends()` skip `data.adult`. Run `supabase/upgrade-2.5-adult.sql` once.

## 2.4.0 - 2026-12-08
- Auto-add rule B (owner's choice, with Watching for both paths): a title that isn't known yet is added to Watching as soon as its first episode counts as watched (85 % played, the player's "ended" event, or the chip's manual mark), while the tab is still open. The page shows a small green "Added to Watching" toast in the top-right corner and the toolbar icon flashes +1. Closing a title tab still adds it to Watching as before.
- Tabs open when the browser quits are no longer lost: the open-tab cache is mirrored to `storage.local`, and on the next start (or extension reload) titles whose tabs are gone are added. A closed tab is forgotten only after the list is saved.

## 2.3.0 - 2026-12-08
- Sites are back in *Settings* for everyone (they had moved to the admin panel). A checker takes a link or domain and says whether the site is fully supported (YummyAnime), built in, one of yours, or not supported, and what the extension does there.
- An unsupported domain is added with one button; your sites are chips with a remove ×. The built-in pool is listed in a collapsible section.
- `checkSite()` and `normalizeHost()` in `shared/sites.js` (strips protocol, `www.`, path and port).

## 2.2.2 - 2026-12-08
- Supabase reads and upserts are retried twice on a dropped connection; network failures show "can't reach the account server (supabase.co)" with a VPN hint instead of "Failed to fetch".
- A network failure while refreshing the token no longer signs you out.
- Friends page: a loading state, a "Try again" button, and the "run upgrade-2.2-friends.sql" hint only when the server actually lacks the functions.

## 2.2.1 - 2026-12-08
- Fix: the dashboard waited for Supabase (re-reading the account role) before drawing anything, so after a language switch or on a slow or unreachable connection it stayed blank. It now draws from local data at once and refreshes the role in the background.
- Supabase requests time out after 20 seconds instead of hanging.

## 2.2.0 - 2026-12-07
- Friends: every account has a friend code (*Friends* page in the dashboard). Enter a friend's code to send a request; once accepted, you are friends. Your display name can be changed there.
- Shared lists: create a list with one or more friends; a title added by any member appears for everyone, with each member's progress side by side (from their own lists). Add titles from your lists, YummyAnime search or a link; "Add to plans" for titles you don't have yet.
- Recommendations: *Recommend* in the title card sends a title with an optional note to one or more friends. It arrives in their bell and on the Friends page with "Add to plans" / "Not interested"; you see whether they took it.
- Friend's lists: read-only view of a friend's lists and favourites, with their progress and scores; notes and reviews stay private (served by a database function that leaves them out).
- New titles in shared lists and new recommendations are checked with every sync and show up in the bell.
- Fix: sync pulled rows by row-level security only, so an admin account would also have pulled other users' titles. Pulls now always filter by the signed-in user.
- Database: run `supabase/upgrade-2.2-friends.sql` once (friend codes, friendships, shared lists, recommendations, with RLS and security-definer functions).

## 2.1.0 - 2026-12-07
- Import from YummyAnime: pick the list export (JSON) in *Settings → Data*. Completed and Planned carry over as they are; for "Watching" you tick what you really watch now, the rest goes to Planned. Favourites and scores come along; titles already in Tsuzuki keep their list. Titles are looked up by their YummyAnime id, with posters and episode counts.
- Favourites ♥: heart on posters, a toggle in the title card, and a "favourites only" filter in lists.
- Distribution without the Chrome Web Store: the admin panel has a *Releases* card. "Publish" packs the installed extension into a zip, uploads it to a public Supabase Storage bucket and records the version with its notes. Every install checks for a newer version every 6 hours and shows a banner with what changed, a download link and update steps; "Later" hides it until the next version. After an update, "What's new" is shown once.
- Fixed extension ID (`key` in the manifest), so reinstalling from any folder keeps the same ID.
- New repository layout: the extension lives in `extension/` (background, content, popup, dashboard, shared, assets), tools in `tools/`, database in `supabase/`.
- GitHub releases: a workflow creates the tag and release with notes and the zip whenever the version changes; run it by hand with *backfill* to release older versions.
- Admin panel: the QA explanation is now one line.
- Database: run `supabase/upgrade-2.1-releases.sql` once.

## 2.0.1 - 2026-12-07
- Toolbar icon: the watching count moved off the red ticket into a small white pill in the bottom-right corner (green "+1" right after an add); notifications are an orange dot in the top-right corner instead of a bell.
- The ticket icon now also sits next to the Tsuzuki wordmark in the dashboard and popup.
- Settings and admin panel are laid out in two independent columns, so cards no longer leave gaps under shorter neighbours; single column under 1100 px.
- "Open the admin panel" and similar links look like links.

## 2.0.0 - 2026-12-07
- New name: **Tsuzuki** (続き, “continuation”). Same name in every language.
- New icon: a white ticket on the coral square. The number of titles you are watching is printed on the ticket instead of the dark badge; a new title flashes a green +1 there, and notifications add a small bell (a yellow dot at 16 px).
- Signing in always adds the titles saved in this browser to the account; the checkbox is gone.
- Settings are split by role. Everyone gets account, appearance, lists and export. Import, backups, sites and data refresh moved to the new **admin panel**, visible only to the admin and the QA account.
- Admin panel: diagnostics (version, role, counts per list, notifications, open tabs, storage, last sync and data refresh), sync and refresh buttons, the user list with roles (you can't change your own), import, backups, sites.
- New role **QA** for a test account. Its admin panel has test events: fake auto-add, new episode, new season, finished series, rating prompt, a seed of 7 real YummyAnime titles, clear notifications, wipe the QA list. The admin can only preview the icon animations, so the real list stays clean.
- The service worker re-checks the role for import, backup restore, diagnostics, user management and test events.
- Database: `profiles.role` accepts `qa`; existing projects run `supabase/upgrade-2.0-qa-role.sql` once.

## 1.9.0 - 2026-12-07
- Three interface languages: English (default for new installs), Ukrainian and Russian; switch in *Settings → Appearance → Language*. Existing installs keep Ukrainian.
- Everything is translated: popup, dashboard, notifications, errors, toolbar tooltip, context menu, the on-page episode chip, and the extension name and description in `chrome://extensions` (`_locales`).
- How it works: the Ukrainian text in the code is the key, `t('…')` returns the current language; dictionaries live in `locales/en.js` and `locales/ru.js`. A new language is one more dictionary.
- Fix: the "add titles from this browser" checkbox in the account card no longer stretches.

## 1.8.0 - 2026-12-07
- Notifications, quiet and in-extension only: a new episode of a title you watch or paused, something new in its franchise (with "add to plans"), an ongoing that finished airing. A small bell appears on the toolbar icon and wiggles once when something arrives; the popup has a bell that opens the list.
- Episode notifications disappear by themselves once you watch up to the latest episode. "Remind tomorrow" hides a notification until 10:00 the next day; ✕ removes it (the "+N new" tag on the title stays).
- Search YummyAnime from the popup: type in the search field and results from the site appear under your own list, with "add to plans" / "watching" buttons; titles you already have show their list.
- Your own score (1-10) and a short review: the popup asks once a title is completed or dropped; the dashboard title card has a score section, posters show your score, and lists can be sorted by it.
- A green "+1" flashes on the toolbar badge for two seconds when a title is added.

## 1.7.1 - 2026-12-07
- Red toolbar icon in YummyAnime coral; the badge shows how many titles you are watching (dark badge, the tooltip also mentions new episodes).
- Episode strip redesign: gaps scale with the episode count, the current episode has an inner ring instead of an outer one, so cells no longer run into each other.

## 1.7.0 - 2026-12-07
- YummyAnime on any of its domains, including the new `yummy-ani.me`: episode tracking, API data and auto-add work there again. The same title on different YummyAnime domains counts as one item.
- Auto-add rules simplified: a title is added only when its tab is closed (the title that tab showed at that moment). Moving to another page in the same tab, including the site's "random anime" button, adds nothing.
- Titles already in the extension (any list, even *Deleted*) are never re-added or moved automatically. "Park all tabs" leaves them where they are too.
- Popup: for a title that is already saved, the add buttons are replaced by its list and an "open title card" button; for a new title it says it will be added when the tab is closed.

## 1.6.0 - 2026-12-07
- Account in the popup: sign in, create an account, sync and sign out without opening the dashboard.
- Signing out syncs pending changes and then clears this browser's copy; the titles stay in the account and come back on the next sign-in. If the server can't be reached, sign-out asks first and keeps a local backup.
- Signing in from a browser that has titles saved without an account offers a choice: add them to the account or start from the account's list.
- Popup header shows how many titles you are watching, the total, and the sync status.
- YummyAnime red is the default theme; the last used theme is applied before the first paint, so pages no longer flash blue.

## 1.5.0 - 2026-12-07
- Accounts and sync via Supabase: sign up / sign in with email and password in *Settings → Account*.
- The first sign-in uploads everything stored in the browser; after that sync runs every 30 minutes and 15 seconds after any change.
- Two devices on one account converge: the same title saved on both is folded into one record with the watched episodes combined.
- Roles: the first account is admin and sees a user list with title counts and can change roles; everyone else only sees their own data.
- A backup is taken before every sign-in. Signing out keeps the local list.
- `config.js` holds the project URL and publishable key; a schema policy that could recurse was removed.

## 1.4.0 - 2026-12-07
- Themes: Auto (picks the theme of the site most of your titles come from), Classic, YummyAnime (coral red with a dark side bar, colours taken from the site's own CSS) and Violet, each with light, dark and system modes. The popup follows the theme too.
- Seasonal backgrounds chosen by date: snow in winter, sakura petals in spring, fireflies in summer, falling leaves in autumn. Drawn behind the content, paused in hidden tabs, off with "reduce motion".
- New *Settings* page instead of collapsible panels: Appearance, Data and backups, Sites, Lists, Account.
- Automatic backups: daily and before import, purge, restore or an extension update; the last 10 are kept and can be downloaded or restored.
- "Add titles" button with a dialog for pasting links.
- Subtle animations: tiles rise in on first load, posters lift on hover, dialogs pop in. Everything can be switched off.
- Database schema: user profiles with admin/user roles; the first account becomes admin; admins can read all lists.

## 1.3.2 - 2026-12-07
- Code comments, README and docs translated to English.
- One-off cleanup on update: non-title pages saved by early versions (e.g. a user profile) move to *Deleted*.
- Finished shows where the API reports 0 aired episodes are treated as fully aired.
- Progress timestamps no longer leak into list items.

## 1.3.1 - 2026-12-07
- Auto-add now also triggers when you navigate from one title to another in the same tab, including SPA navigation. Previously only closing the tab counted.
- Accidental-click threshold lowered from 20 to 8 seconds.
- Planned or paused titles whose page you opened move back to *Watching* when you leave.
- Long titles are truncated with an ellipsis everywhere and no longer break the popup. Tab-title suffixes like "— смотреть аниме онлайн…" are stripped.
- Exact YummyAnime titles come from the API.

## 1.3.0 - 2026-12-07
- Title metadata from the YummyAnime API: episode count, aired episodes, next air date, ongoing status, rating, genres, year, description and franchise watch order. Refreshed every 3 hours.
- New-episode alerts: a tag on the title and a red counter on the toolbar icon when an episode airs after you last watched.
- Dashboard redesigned as a standalone page: *Overview* with continue watching, ongoing schedule, stale titles and a random pick from plans; full-width poster grids for every list.
- Title drawer: large numbered episode strip, list status, note, description, franchise with "add to plans" buttons.
- Genre filter, sort by rating, stats (episodes and hours watched), `/` to search.
- The episode strip also renders when the total episode count is unknown.
- After an update, the episode tracker is injected into already open YummyAnime tabs.
- Supabase sync foundation: `updatedAt`, tombstones, `supabase/schema.sql`, `sync.js`.
- Version shown in the popup and dashboard.

## 1.2.0
- Anime site pool: all other tabs are ignored.
- Closing a title tab (open for 20+ s) adds the title to *Watching* automatically.
- *Deleted* list: removed titles are kept and can be restored.

## 1.1.0
- No limit on *Watching*; *Paused* and *Planned* lists with move buttons.
- Episode tracking on YummyAnime (Kodik player), watched markers on the site, "continue from episode N".
- New design: episode strip, light and dark themes, Onest and Unbounded fonts.

## 1.0.0
- First version: tab queue, "park tab", items return to the list when their tab closes, dashboard, JSON export and import.
