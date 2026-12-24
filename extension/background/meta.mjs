// YummyAnime API: title metadata and search.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { mutate } from './state.mjs';
import { refreshIcon } from './toolbar.mjs';

// --- Title metadata from the YummyAnime API: episode count, aired, next air date, rating, genres ---

export const META_TTL = 6 * 3600 * 1000;

export function yummySlug(url) {
  try {
    const u = new URL(url);
    if (!YUMMY_HOST.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return m ? { origin: u.origin, slug: m[1] } : null;
  } catch { return null; }
}

export function absUrl(u) {
  if (!u) return '';
  return u.startsWith('//') ? 'https:' + u : u;
}

export async function fetchMeta(url) {
  const s = yummySlug(url);
  if (!s) return null;
  const r = await fetch(`${s.origin}/api/anime/${encodeURIComponent(s.slug)}`, { credentials: 'omit' });
  if (!r.ok) throw new Error('API ' + r.status);
  const a = (await r.json()).response;
  return a ? parseMeta(a) : null;
}

export function parseMeta(a) {
  const ep = a.episodes || {};
  const count = Number(ep.count) || 0;
  let aired = Number(ep.aired) || 0;
  // The API sometimes reports aired=0 for finished shows: treat them as fully aired.
  if (!aired && a.anime_status?.alias === 'released') aired = count;
  return {
    title: a.title || '',
    poster: absUrl(a.poster?.big || a.poster?.medium || a.poster?.fullsize),
    status: a.anime_status?.alias || '',          // ongoing | released | announcement
    statusTitle: a.anime_status?.title || '',
    count, aired,
    nextDate: (Number(ep.next_date) || 0) * 1000,
    rating: Math.round((a.rating?.average || a.rating?.myanimelist_rating || 0) * 100) / 100,
    genres: (a.genres || []).map(g => g.title).slice(0, 6),
    year: a.year || 0,
    type: a.type?.shortname || a.type?.name || '',
    epDuration: count && a.duration ? Math.round(a.duration / count) : 0,
    description: (a.description || '').slice(0, 2000),
    shikimoriId: a.remote_ids?.shikimori_id || 0,
    order: (a.viewing_order || []).map(o => ({ title: o.data?.title || o.title || '', url: o.data?.anime_url || o.anime_url || '', type: o.data?.type?.shortname || '' }))
      .filter(o => o.url).slice(0, 12),
    fetchedAt: Date.now()
  };
}

export function applyMeta(it, meta) {
  if (it.airedAtWatch === undefined) it.airedAtWatch = meta.aired; // episodes aired before adding are not "new"
  it.meta = meta;
  const total = meta.count || meta.aired;
  if (total) it.total = total;
  if (meta.poster) it.poster = meta.poster;
  if (meta.title && (!it.title || it.autoTitle)) { it.title = meta.title; it.autoTitle = false; }
}

export let metaRunning = false, metaPending = null;
export async function refreshMeta(opts = {}) { return Perf.timed('meta', refreshMetaInner(opts)); }
export async function refreshMetaInner({ force = false, ids = null } = {}) {
  if (metaRunning) {
    // queue the request and run it after the current refresh
    metaPending = metaPending
      ? { force: metaPending.force || force, ids: metaPending.ids && ids ? [...new Set([...metaPending.ids, ...ids])] : null }
      : { force, ids };
    return { busy: true };
  }
  metaRunning = true;
  let updated = 0;
  try {
    const { items } = await getState();
    const due = items.filter(it => yummySlug(it.url) && it.status !== 'deleted' && (!ids || ids.includes(it.id)) &&
      (force || !it.meta || Date.now() - (it.meta.fetchedAt || 0) > (it.meta.status === 'released' ? 7 * 24 : 6) * 3600 * 1000));
    for (const it of due) {
      try {
        const meta = await fetchMeta(it.url);
        if (meta) {
          const fresh = await mutate(list => {
            const x = list.find(i => i.id === it.id);
            if (!x) return [];
            const prev = x.meta;
            applyMeta(x, meta);
            return Notes.diffMeta(x, prev, meta, list);
          });
          if (fresh?.length) {
            const { items: now } = await getState();
            if (await Notes.addNotes(fresh, now)) refreshIcon({ animate: true });
          }
          updated++;
        }
      } catch (e) { console.warn('meta', it.url, e.message); }
      await new Promise(r => setTimeout(r, 350)); // be gentle with the site
    }
  } finally { metaRunning = false; }
  if (metaPending) { const p = metaPending; metaPending = null; refreshMeta(p); } // requests that arrived during the refresh
  return { updated };
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'meta') refreshMeta(); if (a.name === 'notes') refreshIcon(); });



// --- Search on YummyAnime (popup) ---

export async function yummyOrigin() {
  const { yummyOrigin: o } = await chrome.storage.local.get('yummyOrigin');
  if (o) return o;
  const { items } = await getState();
  const y = items.find(i => yummySlug(i.url));
  return y ? new URL(y.url).origin : 'https://old.yummy-ani.me';
}

// One YummyAnime catalogue entry → the shape pages use (search, Find collections).
function catalogEntry(a, origin, items) {
  const url = `${origin}/catalog/item/${a.anime_url}`;
  const known = items.find(i => normUrl(i.url) === normUrl(url));
  return {
    title: a.title, url, year: a.year || 0, type: a.type?.shortname || '',
    status: a.anime_status?.alias || '', poster: absUrl(a.poster?.small || a.poster?.medium),
    episodes: a.episodes?.count || a.episodes?.aired || 0, rating: a.rating?.average || 0, big: absUrl(a.poster?.medium || a.poster?.big || a.poster?.small),
    known: known ? { id: known.id, status: known.status } : null
  };
}

export async function searchYummy(q, limit = 8) {
  const origin = await yummyOrigin();
  const r = await fetch(`${origin}/api/search?q=${encodeURIComponent(q)}&limit=${Math.min(40, Math.max(1, limit | 0 || 8))}`, { credentials: 'omit' });
  if (!r.ok) throw new Error(t('Пошук не відповів ({n})', { n: r.status }));
  const list = (await r.json()).response || [];
  const { items } = await getState();
  return list.map(a => catalogEntry(a, origin, items));
}

// Find page collections (3.0.1): /api/anime is sorted by rating; filters: status, years, genre, type.
export async function catalogYummy({ status = '', year = 0, genre = 0, kind = 0, offset = 0, limit = 24 } = {}) {
  const origin = await yummyOrigin();
  const p = new URLSearchParams({ limit: String(Math.min(48, limit)), offset: String(Math.max(0, offset | 0)) });
  if (status) p.set('status', status);
  if (year) { p.set('from_year', String(year)); p.set('to_year', String(year)); }
  if (genre) p.set('genres', String(genre));
  if (kind) p.set('types', String(kind));
  const r = await fetch(`${origin}/api/anime?${p}`, { credentials: 'omit' });
  if (!r.ok) throw new Error(t('Каталог не відповів ({n})', { n: r.status }));
  const list = (await r.json()).response || [];
  const { items } = await getState();
  return list.map(a => catalogEntry(a, origin, items));
}

// Genres and types for the Find filters, cached for a day.
export async function catalogFilters() {
  const { yummyFilters: c } = await chrome.storage.local.get('yummyFilters');
  if (c && Date.now() - c.at < 864e5) return c;
  const origin = await yummyOrigin();
  const j = (await (await fetch(`${origin}/api/anime/catalog?limit=1`, { credentials: 'omit' })).json()).response || {};
  const out = {
    at: Date.now(),
    genres: (j.genres?.genres || []).map(g => ({ id: g.value, title: g.title })).sort((a, b) => a.title.localeCompare(b.title)),
    types: (j.types || []).map(x => ({ id: x.type?.value, title: x.type?.shortname || x.type?.name, count: x.count })).filter(x => x.id)
  };
  await chrome.storage.local.set({ yummyFilters: out });
  return out;
}
