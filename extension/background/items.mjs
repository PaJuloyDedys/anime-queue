// Item helpers: creating items, carrying over progress, reading page info.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { uid } from './state.mjs';

export function titleFromUrl(u) {
  try {
    const seg = new URL(u).pathname.split('/').filter(Boolean).pop() || u;
    return decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\s\d+$/, '').trim();
  } catch { return u; }
}

export function newItem(fields) {
  return {
    id: uid(), title: '', url: '', lastUrl: '', poster: '', favicon: '', status: 'watching',
    watched: [], episode: 0, current: 0, total: 0, note: '',
    addedAt: Date.now(), lastOpenedAt: 0, lastClosedAt: 0, episodeAt: 0, openTabId: null,
    ...fields
  };
}

// Bring an item back from "deleted" when the title shows up again.
export function undelete(it) {
  if (it.status !== 'deleted') return;
  it.status = 'watching';
  it.deletedAt = 0;
}

// If the title was tracked before being added to the list, carry its progress over.
export function absorbProgress(it, progress) {
  const key = normUrl(it.url);
  const p = progress[key];
  if (!p) return;
  setWatched(it, [...it.watched, ...(p.watched || [])]);
  if (p.current) it.current = p.current;
  if (p.total && !it.total) it.total = p.total;
  if (p.poster && !it.poster) it.poster = p.poster;
  delete progress[key];
}

export async function pageInfo(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const q = s => document.querySelector(s);
        const abs = u => { try { return new URL(u, location.href).href; } catch { return ''; } };
        const og = q('meta[property="og:image"]')?.content;
        return {
          h1: q('h1')?.textContent?.trim() || '',
          ogTitle: q('meta[property="og:title"]')?.content || '',
          image: og ? abs(og) : ''
        };
      }
    });
    return r?.result || {};
  } catch {
    return {}; // no access to the page
  }
}
