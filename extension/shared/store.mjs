// Shared helpers for background, popup and dashboard.
import { t, plural } from './i18n.mjs';

export const DEFAULT_SETTINGS = {
  staleDays: 14,   // days without activity before a "watching" title counts as stale
  customSites: [], // extra anime site domains on top of the built-in pool
  adultSites: [],  // custom domains marked 18+
  holidays: true,  // holiday looks (New Year, Valentine's, Halloween, birthday)
  birthday: '',    // 'MM-DD'
  recap: true,     // year recap item in the sidebar (Dec–Jan)
  watchIn: 'tsuzuki', // where "▶ Episode N" opens YummyAnime titles: 'tsuzuki' (watch page) | 'site'
  seasonIcon: true, // seasonal / holiday mark on the toolbar ticket
  shareStats: true, // daily performance report to the admin (numbers only)
  notifyAdds: true, // system notification when a closed tab's title is added
  notifyRooms: true, // system notification for an invite to watch together (3.1.1)
  adult: false,    // 18+ section: adult titles leave the normal lists and get their own tab
  theme: 'auto',    // auto | classic | yummy | violet
  mode: 'system',   // system | light | dark
  season: 'auto',   // auto | winter | spring | summer | autumn | off
  motion: true,     // animations and seasonal particles
  lang: 'en'        // en | uk | ru
};

// Order matters: this is the tab order in the UI.
export const STATUSES = {
  watching: t('Дивлюсь'),
  paused: t('Відкладено'),
  planned: t('В планах'),
  done: t('Переглянуто'),
  dropped: t('Кинув')
};

export const DELETED = t('Видалені');

// `items` is stored as one JSON string (2.8): chrome.storage writes a string several times faster
// than the same data as an object array. Older installs still have an array; both are read.
export const decodeItems = v => typeof v === 'string' ? JSON.parse(v) : (Array.isArray(v) ? v : []);

export async function getState() {
  const { items: raw, settings = {}, progress = {} } = await chrome.storage.local.get(['items', 'settings', 'progress']);
  const items = decodeItems(raw);
  for (const it of items) migrate(it);
  return { items, progress, settings: { ...DEFAULT_SETTINGS, ...settings } };
}

// Old items only had an `episode` counter: convert it to a list of watched episodes.
export function migrate(it) {
  if (!Array.isArray(it.watched)) {
    it.watched = [];
    for (let i = 1; i <= (Number(it.episode) || 0); i++) it.watched.push(i);
  }
  if (typeof it.current !== 'number') it.current = 0;
  it.episode = it.watched.length ? Math.max(...it.watched) : 0;
  return it;
}

// Local calendar day, 'YYYY-MM-DD' (episode log and schedules use the user's own day).
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// log: newly watched episodes are counted in it.epDays['YYYY-MM-DD'] (year recap, 2.10).
// Imports pass { log: false } so old history doesn't land on today; bulk: a manual mark of more
// than `bulk` episodes at once is catching up on old history, not watching, so it isn't logged.
export function setWatched(it, list, { log = true, bulk = Infinity } = {}) {
  const before = new Set(it.watched || []);
  it.watched = [...new Set(list.map(Number).filter(n => n > 0))].sort((a, b) => a - b);
  const added = log ? it.watched.filter(n => !before.has(n)).length : 0;
  if (added && added <= bulk) {
    const k = dayKey();
    it.epDays = { ...(it.epDays || {}), [k]: ((it.epDays || {})[k] || 0) + added };
  }
  it.episode = it.watched.length ? it.watched[it.watched.length - 1] : 0;
  it.episodeAt = Date.now();
  // aired count at the time of the last watch, to tell genuinely new episodes apart
  if (it.meta) it.airedAtWatch = it.meta.aired || 0;
}

// First unwatched episode.
export function nextEpisode(it) {
  const w = new Set(it.watched || []);
  let n = 1;
  while (w.has(n)) n++;
  return it.total && n > it.total ? it.total : n;
}

// Where to resume: the current episode if unwatched, otherwise the first unwatched one.
export function resumeEpisode(it) {
  if (it.current && !(it.watched || []).includes(it.current)) return it.current;
  return nextEpisode(it);
}

// Dedup key: host without www/old/m + path without trailing slash.
export function normUrl(u) {
  try {
    const x = new URL(u);
    let host = x.hostname.replace(/^(www|old|m)\./, '');
    if (/^yummy-?ani(-?me)?\.[a-z]{2,}$/i.test(host)) host = 'yummyanime'; // same title on any YummyAnime domain
    host = host.replace(/^v\d+\.(hentai-hub\.)/i, '$1');                    // v2./v4. mirrors of HentaiHub
    return host + x.pathname.replace(/\/+$/, '');
  } catch {
    return u;
  }
}

export function hostOf(u) {
  try { return new URL(u).hostname.replace(/^(www|old|m)\./, ''); } catch { return ''; }
}

export function touched(it) {
  return Math.max(it.addedAt || 0, it.lastOpenedAt || 0, it.lastClosedAt || 0, it.episodeAt || 0);
}

export function isStale(it, settings) {
  if (it.status !== 'watching' || it.openTabId) return false;
  return Date.now() - touched(it) > settings.staleDays * 86400000;
}

export function ago(ts) {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return t('щойно');
  const m = Math.round(s / 60);
  if (m < 60) return `${m} ${t('хв тому')}`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${t('год тому')}`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} ${t('дн тому')}`;
  return `${Math.round(d / 30)} ${t('міс тому')}`;
}

// Strips tab-title suffixes like "— смотреть аниме онлайн… | YummyAnime".
export function cleanTitle(s) {
  if (!s) return '';
  let out = String(s).replace(/\s+/g, ' ').trim();
  out = out.replace(/\s*[—–|-]?\s*(смотреть|дивитися|watch)(\s.*)?$/i, '');
  out = out.split(/\s[|—–-]\s/)[0];
  return out.trim();
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function send(msg) {
  return chrome.runtime.sendMessage(msg).then(r => {
    if (r && r.error) throw new Error(r.error);
    return r;
  });
}

// Episode strip: one cell per episode; very long shows get a plain progress bar.
export function stripHtml(it, { interactive = false, max = 60, numbers = false } = {}) {
  const total = it.total || 0;
  const w = new Set(it.watched || []);
  if (total && total <= max) {
    let cells = '';
    for (let n = 1; n <= total; n++) {
      const cls = w.has(n) ? 'on' : '';
      const cur = n === it.current ? ' cur' : '';
      cells += interactive
        ? `<button class="pip ${cls}${cur}" data-ep="${n}" title="${t('Серія')} ${n}" aria-label="${t('Серія')} ${n}${w.has(n) ? t(', переглянуто') : ''}">${numbers ? n : ''}</button>`
        : `<i class="pip ${cls}${cur}"></i>`;
    }
    return `<div class="strip" style="--n:${total}">${cells}</div>`;
  }
  if (total) {
    const pct = Math.min(100, Math.round(w.size / total * 100));
    return `<div class="bar"><i style="width:${pct}%"></i></div>`;
  }
  // Episode count unknown: show watched cells plus a few ghost cells.
  const upto = Math.max(it.current || 0, ...(it.watched || []), 0) + 3;
  let cells = '';
  for (let n = 1; n <= upto; n++) {
    const cls = w.has(n) ? 'on' : 'ghost';
    const cur = n === it.current ? ' cur' : '';
    cells += interactive
      ? `<button class="pip ${cls}${cur}" data-ep="${n}" title="${t('Серія')} ${n}" aria-label="${t('Серія')} ${n}">${numbers ? n : ''}</button>`
      : `<i class="pip ${cls}${cur}"></i>`;
  }
  return `<div class="strip open-ended" style="--n:${upto}">${cells}</div>`;
}

// Episodes aired since the user last watched (started titles only).
// Episodes that were already available back then are not "new".
export function newEpisodes(it) {
  const aired = it.meta?.aired || 0;
  const seen = it.watched?.length ? Math.max(...it.watched) : 0;
  if (!seen || !aired) return 0;
  const base = Math.max(seen, it.airedAtWatch ?? (it.meta?.status === 'ongoing' ? seen : aired));
  return aired > base ? aired - base : 0;
}

export function untilText(ts) {
  if (!ts) return '';
  const d = ts - Date.now();
  if (d <= 0) return t('має вийти сьогодні');
  const h = Math.round(d / 3600000);
  if (h < 24) return `${t('через')} ${h} ${t('год')}`;
  return `${t('через')} ${Math.round(h / 24)} ${t('дн')}`;
}

export function hoursText(sec) {
  const h = sec / 3600;
  return h >= 10 ? `${Math.round(h)} ${t('год')}` : `${Math.round(h * 10) / 10} ${t('год')}`;
}

export function progressText(it) {
  const seen = (it.watched || []).length;
  if (it.total) return seen ? `${seen} ${t('з')} ${it.total}` : `${t('0 з')} ${it.total}`;
  return seen ? `${seen} ${t('перегл.')}` : t('ще не почато');
}

export const ICONS = {
  pause: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="4" width="3.2" height="12" rx="1"/><rect x="11.8" y="4" width="3.2" height="12" rx="1"/></svg>',
  plan: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 3h9a1 1 0 0 1 1 1v13l-5.5-3.4L4.5 17V4a1 1 0 0 1 1-1z"/></svg>',
  play: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.2v11.6a.8.8 0 0 0 1.2.7l9.3-5.8a.8.8 0 0 0 0-1.4L7.2 3.5A.8.8 0 0 0 6 4.2z"/></svg>',
  x: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9m0-9l-9 9" stroke-width="2" stroke-linecap="round" fill="none" stroke="currentColor"/></svg>',
  check: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke="currentColor"/></svg>',
  trash: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 3.5h5l.6 1.5H16a.75.75 0 0 1 0 1.5h-.6l-.7 9.1A1.5 1.5 0 0 1 13.2 17H6.8a1.5 1.5 0 0 1-1.5-1.4l-.7-9.1H4a.75.75 0 0 1 0-1.5h2.9z"/></svg>',
  stop: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="2"/></svg>',
  send: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.2 9.3l12.6-5.6c.6-.3 1.2.3.9.9l-5.6 12.6c-.3.6-1.1.5-1.3-.1L8.6 12 3.4 10.6c-.6-.2-.7-1-.2-1.3z"/></svg>',
  people: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="7.5" cy="7" r="2.8"/><circle cx="13.6" cy="7.8" r="2.2"/><path d="M2.5 15.6c0-2.6 2.2-4.4 5-4.4s5 1.8 5 4.4c0 .4-.3.7-.7.7H3.2c-.4 0-.7-.3-.7-.7zM13.5 16.3h3.3c.4 0 .7-.3.7-.7 0-2.1-1.6-3.6-3.8-3.7.8.9 1.3 2 1.3 3.4 0 .4-.1.7-.3 1z"/></svg>',
  heart: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16.8l-1-.9C5.2 12.5 2.7 10.3 2.7 7.6 2.7 5.4 4.4 3.7 6.6 3.7c1.3 0 2.5.6 3.4 1.6.9-1 2.1-1.6 3.4-1.6 2.2 0 3.9 1.7 3.9 3.9 0 2.7-2.5 4.9-6.3 8.3l-1 .9z"/></svg>',
  grid: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/></svg>'
};

// Loading state for network-backed views: the Tsuzuki ticket bobbing and tilting.
export function loaderHtml(text) {
  return `<div class="loader" role="status"><svg viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" rx="15" fill="#e8484d"/>
    <path fill="#fff" d="M12 20a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3v6a6 6 0 0 0 0 12v6a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3v-6a6 6 0 0 0 0-12z"/>
    <path d="M23 18v28" stroke="#e8484d" stroke-width="2" stroke-dasharray="3 3"/>
    <path fill="#e8484d" d="M31 25.5v13l11-6.5z"/></svg><span>${esc(text)}</span></div>`;
}
