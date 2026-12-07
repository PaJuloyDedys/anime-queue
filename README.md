# Anime Queue

A Chrome extension that keeps your anime tabs in a queue, tracks which episodes you have watched, and tells you when new ones air. Built around [YummyAnime](https://yummyani.me), with basic support for other anime sites.

Current version: **1.9.0**. See [CHANGELOG.md](CHANGELOG.md) for the history.

> The interface is available in English, Ukrainian and Russian (Settings → Appearance → Language). Code, comments and docs are in English.

## Features

- **Auto-queue.** Close a title tab and the title lands in *Watching*. No clicks needed. Navigating inside the tab (e.g. the site's random button) adds nothing, and titles you already have are never re-added or moved.
- **Lists.** Watching, Paused, Planned, Completed, Dropped, plus a *Deleted* list that keeps everything you removed, so nothing is ever lost by accident.
- **Episode tracking on YummyAnime.** The extension reads the selected episode from the Kodik player URL and counts an episode as watched when the player reports 85%+ played or the end of the episode, when you move on to the next episode after 3+ minutes, after 20 minutes on the page, or when you mark it manually. Watched episodes get a dot right on the site's episode buttons.
- **Resume.** Opening a title from the extension jumps straight to the episode you stopped at.
- **New-episode alerts.** Episode counts, air dates, ratings, genres and descriptions come from the YummyAnime API. The toolbar badge shows how many titles got a new episode since you last watched.
- **Dashboard.** A full-width page with an *Overview* (continue watching, ongoing schedule, stale titles, a random pick from your plans), a poster grid per list, and a side drawer with the episode strip, notes, description and the franchise watch order.
- **Only anime sites.** Tabs outside the built-in site pool (or your own domains from settings) are ignored.
- **Notifications.** A quiet bell for new episodes, new franchise entries and finished ongoings; episode alerts clear themselves once you watch.
- **Search.** Find titles on YummyAnime right from the popup and add them to a list.
- **Your score.** Rate completed or dropped titles 1-10 with a short review.
- **Themes and seasons.** Auto, Classic, YummyAnime and Violet themes with light and dark modes, plus seasonal backgrounds that change by date.
- **Backups.** Daily automatic snapshots (last 10 kept), restore in one click, JSON export and import.

## Install (developer mode)

1. Download or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the repository folder.
4. Pin the extension. Shortcut `Alt+Shift+S` parks the current tab.

To update: pull the latest version, then press the reload button on the extension card. Open YummyAnime tabs are picked up automatically.

## Supported sites

YummyAnime on any of its domains (yummyani.me, yummy-ani.me, yummyanime.tv, …; full support: API metadata and episode tracking), AnimeGO, AniLibria, Jut.su, AnimeVost, Anime365, HiAnime, Crunchyroll, Shikimori (queueing only). More domains can be added in dashboard settings; the pool lives in [`sites.js`](sites.js).

## Where data is stored

Everything lives in `chrome.storage.local`, the extension's own storage inside your Chrome profile. It is not cookies or the site's localStorage: websites cannot see or wipe it, and clearing cookies does not touch it. It is only lost if you remove the extension or the profile, so export a backup now and then.

Without an account the list lives only in this browser. With an account (popup → Sign in, or Settings → Account) it lives in Supabase, syncs between devices, and signing out clears the local copy; see [docs/SUPABASE.md](docs/SUPABASE.md).

## Project structure

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest (MV3) |
| `background.js` | Service worker: data queue, tab tracking, auto-add, YummyAnime API |
| `content.js` | Episode tracking on YummyAnime title pages |
| `popup.html/js` | Toolbar popup |
| `dashboard.html/css/js` | Dashboard page |
| `store.js` | Shared data helpers and UI fragments |
| `notes.js` | Notifications and the toolbar bell |
| `i18n.js`, `locales/`, `_locales/` | Interface languages; the Ukrainian source text is the key, `locales/<lang>.js` holds translations |
| `theme.js`, `theme-boot.js` | Themes, colour modes, seasonal particles; theme applied before first paint |
| `sites.js` | Anime site pool and URL rules |
| `sync.js`, `config.js`, `supabase/schema.sql` | Supabase accounts, sync and database schema |
| `style.css`, `fonts/`, `icons/` | Shared styles, Onest and Unbounded fonts (SIL OFL), icons |

## Versioning

Versions follow `MAJOR.MINOR.PATCH`. Every release bumps `manifest.json`, gets a `CHANGELOG.md` entry and a git tag `vX.Y.Z`.

## Adding a language

1. Copy `locales/en.js` to `locales/<code>.js` and translate the values (keys stay Ukrainian).
2. Import it in `i18n.js`, add it to `DICTS` and to `LANGS`, and add plural forms to `FORMS`.
3. Add `_locales/<code>/messages.json` for the extension name and description, and the chip strings in `content.js`.
