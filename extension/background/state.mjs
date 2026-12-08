// Data queue: every change to the list goes through mutate().
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { scheduleSync } from './account.mjs';
import { refreshIcon, updateBadge } from './toolbar.mjs';

// Minimum time a title page must stay open to be auto-added when its tab is closed.
// Only guards against accidental clicks.
export const AUTO_ADD_MIN_MS = 8 * 1000;

// All data changes go through one queue so popup, dashboard, content script and tab events never overwrite each other.
export let queue = Promise.resolve();
// Item fingerprint without volatile fields: used to detect real changes for sync.
export const fingerprint = it => { const { openTabId, updatedAt, ...rest } = it; return JSON.stringify(rest); };

// opts.remote = true: changes came from sync, so don't bump updatedAt or write tombstones.
//
// Speed (2.8): the service worker is the only writer of items/progress, so they stay cached in
// memory between mutations (no 1 MB read per change on big lists), and the fingerprints from the
// previous save are reused. Any error drops the cache, so the next call reloads from storage.
export let memo = null;            // { items, progress, fps: Map<id, fingerprint> }
export const adultMemo = { key: '', map: new Map() };

export async function memoState() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  if (!memo) {
    const s = await getState();
    memo = { items: s.items, progress: s.progress, fps: null };
  }
  return { items: memo.items, progress: memo.progress, settings: { ...DEFAULT_SETTINGS, ...settings } };
}

export function adultFor(url, settings) {
  const key = String(settings.customSites || []) + '|' + String(settings.adultSites || []);
  if (adultMemo.key !== key) { adultMemo.key = key; adultMemo.map.clear(); }
  let v = adultMemo.map.get(url);
  if (v === undefined) { v = isAdultUrl(url, settings); adultMemo.map.set(url, v); }
  return v;
}

export function mutate(fn, opts = {}) {
  const p = queue.then(async () => {
    const t0 = performance.now();
    try {
      const s = await memoState();
      const before = memo.fps || new Map(s.items.map(i => [i.id, fingerprint(i)]));
      const out = await fn(s.items, s.settings, s.progress);
      // 18+ flag follows the title's site (built-in adult sites, custom domains marked 18+),
      // unless the user marked the title by hand (adultMark true/false, 2.9.2);
      // stored so the server can hide these titles from friends.
      for (const it of s.items) {
        if (typeof it.adultMark === 'boolean' ? it.adultMark : adultFor(it.url, s.settings)) it.adult = true;
        else delete it.adult;
      }
      // updatedAt = last local change time; sync uses it to decide which version wins.
      const now = Date.now();
      const alive = new Set();
      const fps = new Map();
      let changed = false;
      for (const it of s.items) {
        alive.add(it.id);
        const fp = fingerprint(it);
        if (before.get(it.id) !== fp) { changed = true; if (!opts.remote) it.updatedAt = now; }
        if (!it.updatedAt) it.updatedAt = it.addedAt || now;
        fps.set(it.id, fp);
      }
      // Purged items leave a tombstone so other devices delete them too.
      const gone = [...before.keys()].filter(id => !alive.has(id));
      const { tombstones = {} } = await chrome.storage.local.get('tombstones');
      if (!opts.remote) for (const id of gone) tombstones[id] = now;
      // nothing changed (e.g. a progress-only ping): skip rewriting the whole list
      if (changed || gone.length || opts.remote) await chrome.storage.local.set({ items: JSON.stringify(s.items), progress: s.progress, tombstones });
      else await chrome.storage.local.set({ progress: s.progress });
      memo.fps = fps;
      updateBadge(s.items);
      Notes.resolveNotes(s.items).then(() => refreshIcon());
      if (!opts.remote && changed) scheduleSync();
      Perf.record('mutate', performance.now() - t0);
      return out;
    } catch (e) {
      memo = null;           // cache may be half-modified: reload from storage next time
      throw e;
    }
  });
  queue = p.catch(e => console.error(e));
  return p;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
