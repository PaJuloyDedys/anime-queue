# Tsuzuki

*Tsuzuki* (続き) means “continuation” in Japanese: the next episode, the next season, the title you will get back to.

A Chrome extension that keeps your anime tabs in a queue, tracks which episodes you have watched, and tells you when new ones air. Built around [YummyAnime](https://yummyani.me), with basic support for other anime sites.

Current version: **2.9.0**. See [CHANGELOG.md](extension/CHANGELOG.md) for the history.

> The interface is available in English, Ukrainian and Russian (Settings → Appearance → Language). Code, comments and docs are in English.

## Features

- **Auto-queue.** Close a title tab and the title lands in *Watching*. No clicks needed. Navigating inside the tab (e.g. the site's random button) adds nothing, and titles you already have are never re-added or moved.
- **Lists.** Watching, Paused, Planned, Completed, Dropped, plus a *Deleted* list that keeps everything you removed, so nothing is ever lost by accident.
- **Episode tracking on YummyAnime.** The extension reads the selected episode from the Kodik player URL and counts an episode as watched when the player reports 85%+ played or the end of the episode, when you move on to the next episode after 3+ minutes, after 20 minutes on the page, or when you mark it manually. Watched episodes get a dot right on the site's episode buttons.
- **Resume.** Opening a title from the extension jumps straight to the episode you stopped at.
- **New-episode alerts.** Episode counts, air dates, ratings, genres and descriptions come from the YummyAnime API. The toolbar icon (a ticket) has a small white pill in the bottom-right corner with how many titles you are watching (green +1 when a title is added) and an orange dot in the top-right corner for notifications.
- **Dashboard.** A full-width page with an *Overview* (continue watching, ongoing schedule, stale titles, a random pick from your plans), a poster grid per list, and a side drawer with the episode strip, notes, description and the franchise watch order.
- **Only anime sites.** Tabs outside the built-in site pool (or your own domains from settings) are ignored.
- **Notifications.** A quiet bell for new episodes, new franchise entries and finished ongoings; episode alerts clear themselves once you watch.
- **Search.** Find titles on YummyAnime right from the popup and add them to a list.
- **Your score.** Rate completed or dropped titles 1-10 with a short review.
- **Themes and seasons.** Auto, Classic, YummyAnime and Violet themes with light and dark modes, plus seasonal backgrounds that change by date.
- **Backups.** Daily automatic snapshots (last 10 kept), restore in one click, JSON export and import.
- **Friends.** Add friends by code, share lists where everyone's progress shows side by side, recommend titles with a note, and browse a friend's lists (their notes stay private).
- **Import from YummyAnime.** Bring over your YummyAnime lists and pick what you are actually watching now.
- **Roles and admin panel.** Regular users see only the safe settings (account, appearance, lists, export). The admin and the QA account get an admin panel with diagnostics, import, backups, sites, the user list and test tools.

## Install

**From a release link (friends).** Ask the admin for the link (Admin panel → Releases → *Copy link for a friend*; it always points to the newest zip).
1. Download the zip and unzip it somewhere permanent, e.g. `Documents/Tsuzuki`.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `Tsuzuki` folder.
3. Pin the extension. Shortcut `Alt+Shift+S` parks the current tab.

When a new version is published, the popup and dashboard show a banner with the changes and an **Update** button: it replaces the files in the extension folder and restarts the extension (the first time, pick the `Tsuzuki` folder and allow access). Manual fallback: download the zip, unzip it over the same folder and press ⟳ on the extension card. Your list stays: it is in your account, and the extension ID never changes.

**From the repository (development).** Clone it and load the `extension/` folder the same way. After `git pull`, press ⟳.

## Publishing a version

1. Bump `version` in `extension/manifest.json`, add a section to `extension/CHANGELOG.md` and the notes to `extension/release-notes.json` (en/uk/ru; this is what users see in the banner).
2. Run `python3 tools/build-files.py` if files were added or moved.
3. Commit and push. The *Release* workflow tags the commit and creates the GitHub release with the zip.
4. Reload the extension, open Admin panel → Releases → **Publish**. Every install sees the update within 30 minutes or on the next popup/dashboard open (or at once via *Check for updates*).

## Supported sites

YummyAnime on any of its domains (yummyani.me, yummy-ani.me, yummyanime.tv, …; full support: API metadata and episode tracking), AnimeGO, AniLibria, Jut.su, AnimeVost, Anime365, HiAnime, Crunchyroll, Shikimori (queueing only). More domains can be added in *Settings → Sites*, which also checks whether a site is supported; the pool lives in [`sites.js`](sites.js).

## Where data is stored

Everything lives in `chrome.storage.local`, the extension's own storage inside your Chrome profile. It is not cookies or the site's localStorage: websites cannot see or wipe it, and clearing cookies does not touch it. It is only lost if you remove the extension or the profile, so export a backup now and then.

Without an account the list lives only in this browser. With an account (popup → Sign in, or Settings → Account) it lives in Supabase, syncs between devices, and signing out clears the local copy; see [docs/SUPABASE.md](docs/SUPABASE.md).

## Roles and the QA account

| Role | Settings | Admin panel | Test events |
| --- | --- | --- | --- |
| `user` | account, appearance, lists, export | no | no |
| `qa` | same | yes | yes, on its own list |
| `admin` | same | yes, plus the user list and roles | icon previews only |

The first account to sign up becomes `admin`. To test without cluttering the admin's list, create a second account, then as admin set its role to **QA** in *Admin panel → Users*. Signed in as QA, the panel can fake an auto-add, new-episode / new-season / finished notifications, a rating prompt, seed 7 real titles, and wipe the QA list. The role is read from Supabase, and the service worker checks it again before every risky action. Projects created before 2.0 need [`supabase/upgrade-2.0-qa-role.sql`](supabase/upgrade-2.0-qa-role.sql) run once.

## Project structure

```
extension/                 the extension itself (load this folder)
  manifest.json            MV3 manifest; `key` pins the extension ID
  background/              service worker: data queue, tabs, auto-add, sync, notifications, toolbar icon, releases
  content/                 episode tracking on YummyAnime pages
  popup/                   toolbar popup
  dashboard/               dashboard page, settings, admin panel, YummyAnime import
  shared/                  helpers, site pool, themes, i18n, update banner, Supabase config, styles
    locales/               en and ru dictionaries (the Ukrainian source text is the key)
  assets/                  fonts (SIL OFL) and icons
  _locales/                extension name and description per language
  CHANGELOG.md, release-notes.json, files.json
supabase/                  schema.sql (full) and upgrade-*.sql for existing projects
tools/                     build-files.py, github-release.py, make-icons.py
docs/                 SUPABASE.md, BACKLOG.md, PERFORMANCE.md
.github/workflows/         release.yml
```

## Versioning

Versions follow `MAJOR.MINOR.PATCH`. Every release bumps `extension/manifest.json`, gets a `CHANGELOG.md` entry and release notes; the workflow adds the git tag `vX.Y.Z`.

## Adding a language

1. Copy `extension/shared/locales/en.js` to `extension/shared/locales/<code>.js` and translate the values (keys stay Ukrainian).
2. Import it in `i18n.js`, add it to `DICTS` and to `LANGS`, and add plural forms to `FORMS`.
3. Add `_locales/<code>/messages.json` for the extension name and description, and the chip strings in `content.js`.
