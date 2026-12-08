import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.js';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.js';
import * as Sync from './sync.js';
import * as Notes from './notes.js';
import { t, setLang } from '../shared/i18n.js';
import { setToolbarIcon } from './icon.js';
import * as Release from './release.js';
import * as Friends from './friends.js';
import * as Perf from './perf.js';

// Minimum time a title page must stay open to be auto-added when its tab is closed.
// Only guards against accidental clicks.
const AUTO_ADD_MIN_MS = 8 * 1000;

// All data changes go through one queue so popup, dashboard, content script and tab events never overwrite each other.
let queue = Promise.resolve();
// Item fingerprint without volatile fields: used to detect real changes for sync.
const fingerprint = it => { const { openTabId, updatedAt, ...rest } = it; return JSON.stringify(rest); };

// opts.remote = true: changes came from sync, so don't bump updatedAt or write tombstones.
//
// Speed (2.8): the service worker is the only writer of items/progress, so they stay cached in
// memory between mutations (no 1 MB read per change on big lists), and the fingerprints from the
// previous save are reused. Any error drops the cache, so the next call reloads from storage.
let memo = null;            // { items, progress, fps: Map<id, fingerprint> }
const adultMemo = { key: '', map: new Map() };

async function memoState() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  if (!memo) {
    const s = await getState();
    memo = { items: s.items, progress: s.progress, fps: null };
  }
  return { items: memo.items, progress: memo.progress, settings: { ...DEFAULT_SETTINGS, ...settings } };
}

function adultFor(url, settings) {
  const key = String(settings.customSites || []) + '|' + String(settings.adultSites || []);
  if (adultMemo.key !== key) { adultMemo.key = key; adultMemo.map.clear(); }
  let v = adultMemo.map.get(url);
  if (v === undefined) { v = isAdultUrl(url, settings); adultMemo.map.set(url, v); }
  return v;
}

function mutate(fn, opts = {}) {
  const p = queue.then(async () => {
    const t0 = performance.now();
    try {
      const s = await memoState();
      const before = memo.fps || new Map(s.items.map(i => [i.id, fingerprint(i)]));
      const out = await fn(s.items, s.settings, s.progress);
      // 18+ flag follows the title's site (built-in adult sites, custom domains marked 18+);
      // stored so the server can hide these titles from friends.
      for (const it of s.items) {
        if (adultFor(it.url, s.settings)) it.adult = true;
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

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Toolbar icon: the number of titles in "Watching" is printed on the ticket (no badge),
// a green "+1" shows for two seconds after a title is added, and a bell appears for notifications.
const icon = { count: 0, flash: false, bell: false, dot: false };
let iconKey = '';

async function refreshIcon({ animate = false } = {}) {
  try {
    Object.assign(icon, await Notes.bellState());
    const label = icon.flash ? '+1' : icon.count ? String(icon.count) : null;
    const opts = { label, labelColor: icon.flash ? '#1f9d55' : '#e8484d', bell: icon.bell, dot: icon.dot };
    const key = JSON.stringify(opts);
    if (animate && icon.bell) {
      for (const a of [0.45, -0.45, 0.32, -0.32, 0.18, -0.18]) {
        await setToolbarIcon({ ...opts, angle: a });
        await new Promise(r => setTimeout(r, 110));
      }
    } else if (key === iconKey) return;
    iconKey = key;
    await setToolbarIcon(opts);
    chrome.action.setBadgeText({ text: '' });
  } catch (e) { console.warn('icon', e); }
}

function flashAdded() {
  icon.flash = true;
  refreshIcon();
  setTimeout(() => { icon.flash = false; refreshIcon(); }, 2000);
}

function updateBadge(items) {
  const watching = items.filter(i => i.status === 'watching');
  const fresh = watching.filter(i => newEpisodes(i) > 0).length;
  icon.count = watching.length;
  chrome.action.setTitle({
    title: t('Tsuzuki: дивлюсь {n}', { n: watching.length }) + (fresh ? t(', нові серії в {n}', { n: fresh }) : '')
  });
  refreshIcon();
}


function titleFromUrl(u) {
  try {
    const seg = new URL(u).pathname.split('/').filter(Boolean).pop() || u;
    return decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\s\d+$/, '').trim();
  } catch { return u; }
}

function newItem(fields) {
  return {
    id: uid(), title: '', url: '', lastUrl: '', poster: '', favicon: '', status: 'watching',
    watched: [], episode: 0, current: 0, total: 0, note: '',
    addedAt: Date.now(), lastOpenedAt: 0, lastClosedAt: 0, episodeAt: 0, openTabId: null,
    ...fields
  };
}

// Bring an item back from "deleted" when the title shows up again.
function undelete(it) {
  if (it.status !== 'deleted') return;
  it.status = 'watching';
  it.deletedAt = 0;
}

// If the title was tracked before being added to the list, carry its progress over.
function absorbProgress(it, progress) {
  const key = normUrl(it.url);
  const p = progress[key];
  if (!p) return;
  setWatched(it, [...it.watched, ...(p.watched || [])]);
  if (p.current) it.current = p.current;
  if (p.total && !it.total) it.total = p.total;
  if (p.poster && !it.poster) it.poster = p.poster;
  delete progress[key];
}

async function pageInfo(tabId) {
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


// --- Title metadata from the YummyAnime API: episode count, aired, next air date, rating, genres ---

const META_TTL = 6 * 3600 * 1000;

function yummySlug(url) {
  try {
    const u = new URL(url);
    if (!YUMMY_HOST.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return m ? { origin: u.origin, slug: m[1] } : null;
  } catch { return null; }
}

function absUrl(u) {
  if (!u) return '';
  return u.startsWith('//') ? 'https:' + u : u;
}

async function fetchMeta(url) {
  const s = yummySlug(url);
  if (!s) return null;
  const r = await fetch(`${s.origin}/api/anime/${encodeURIComponent(s.slug)}`, { credentials: 'omit' });
  if (!r.ok) throw new Error('API ' + r.status);
  const a = (await r.json()).response;
  return a ? parseMeta(a) : null;
}

function parseMeta(a) {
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
    description: (a.description || '').slice(0, 600),
    shikimoriId: a.remote_ids?.shikimori_id || 0,
    order: (a.viewing_order || []).map(o => ({ title: o.data?.title || o.title || '', url: o.data?.anime_url || o.anime_url || '', type: o.data?.type?.shortname || '' }))
      .filter(o => o.url).slice(0, 12),
    fetchedAt: Date.now()
  };
}

function applyMeta(it, meta) {
  if (it.airedAtWatch === undefined) it.airedAtWatch = meta.aired; // episodes aired before adding are not "new"
  it.meta = meta;
  const total = meta.count || meta.aired;
  if (total) it.total = total;
  if (meta.poster) it.poster = meta.poster;
  if (meta.title && (!it.title || it.autoTitle)) { it.title = meta.title; it.autoTitle = false; }
}

let metaRunning = false, metaPending = null;
async function refreshMeta(opts = {}) { return Perf.timed('meta', refreshMetaInner(opts)); }
async function refreshMetaInner({ force = false, ids = null } = {}) {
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

async function yummyOrigin() {
  const { yummyOrigin: o } = await chrome.storage.local.get('yummyOrigin');
  if (o) return o;
  const { items } = await getState();
  const y = items.find(i => yummySlug(i.url));
  return y ? new URL(y.url).origin : 'https://old.yummy-ani.me';
}

async function searchYummy(q) {
  const origin = await yummyOrigin();
  const r = await fetch(`${origin}/api/search?q=${encodeURIComponent(q)}&limit=8`, { credentials: 'omit' });
  if (!r.ok) throw new Error(t('Пошук не відповів ({n})', { n: r.status }));
  const list = (await r.json()).response || [];
  const { items } = await getState();
  return list.map(a => {
    const url = `${origin}/catalog/item/${a.anime_url}`;
    const known = items.find(i => normUrl(i.url) === normUrl(url));
    return {
      title: a.title, url, year: a.year || 0, type: a.type?.shortname || '',
      status: a.anime_status?.alias || '', poster: absUrl(a.poster?.small || a.poster?.medium),
      episodes: a.episodes?.count || a.episodes?.aired || 0,
      known: known ? { id: known.id, status: known.status } : null
    };
  });
}


// --- Admin panel and QA tools ---
// Roles come from the Supabase profile: admin (owner), qa (test account), user. RLS protects the
// server side; these checks keep test tools from touching a real list by accident.

async function role() { return (await Sync.getSession())?.role || ''; }
const canAdmin = r => r === 'admin' || r === 'qa';

async function diagnostics() {
  const { items, settings, progress } = await getState();
  const counts = {};
  for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
  const notes = await Notes.getNotes();
  const { tabCache = {} } = await chrome.storage.session.get('tabCache');
  const bytes = await chrome.storage.local.getBytesInUse(null);
  const meta = await Sync.getSyncMeta();
  const lastMeta = Math.max(0, ...items.map(i => i.meta?.fetchedAt || 0));
  return {
    version: chrome.runtime.getManifest().version, lang: settings.lang, role: await role(),
    counts, total: items.length, progress: Object.keys(progress).length,
    notes: notes.length, activeNotes: notes.filter(Notes.isActive).length,
    openTabs: Object.keys(tabCache).length, bytes,
    lastSyncAt: meta.lastSyncAt || 0, lastError: meta.lastError || '', lastMetaAt: lastMeta
  };
}

// Real YummyAnime titles used to seed a QA list.
const QA_SEED = [
  ['provozhayushchaya-posledniy-put-friren', 'watching'], ['klubnichnaya-trevoga', 'watching'],
  ['nozaki-avtor-syodzyo-mangi', 'watching'], ['lilii-na-vetru-1', 'paused'],
  ['chernyj-klever-tv', 'paused'], ['svadba-svetlyachkov-2026-11-30', 'planned'], ['ya-tiho-proshepchu', 'done']
];

async function previewBell() {
  const label = icon.count ? String(icon.count) : null;
  for (const a of [0.45, -0.45, 0.32, -0.32, 0.18, -0.18, 0]) {
    await setToolbarIcon({ label, bell: true, dot: true, angle: a });
    await new Promise(r => setTimeout(r, 110));
  }
  await new Promise(r => setTimeout(r, 1200));
  iconKey = ''; refreshIcon();
}

async function qaAction(kind, msg = {}) {
  const r = await role();
  const visualOnly = kind === 'flash' || kind === 'bell';
  if (visualOnly ? !canAdmin(r) : r !== 'qa') throw new Error(t('Лише для QA-акаунта'));
  if (kind === 'flash') { flashAdded(); return {}; }
  if (kind === 'bell') { previewBell(); return {}; }

  const origin = await yummyOrigin();
  const n = Math.floor(Math.random() * 900) + 100;
  if (kind === 'add') {
    await mutate(items => {
      items.unshift(newItem({ title: `QA Test ${n}`, url: `${origin}/catalog/item/qa-test-${n}`, lastUrl: `${origin}/catalog/item/qa-test-${n}`, autoAdded: true, lastClosedAt: Date.now() }));
    });
    flashAdded();
    return { title: `QA Test ${n}` };
  }
  if (kind === 'seed') {
    for (const [slug, status] of QA_SEED) await addUrl(`${origin}/catalog/item/${slug}`, '', status);
    return { added: QA_SEED.length };
  }
  if (kind === 'wipe') {
    await mutate(items => { items.length = 0; }); // tombstones go to the QA account on the next sync
    await chrome.storage.local.set({ notes: [] });
    refreshIcon();
    return {};
  }
  if (kind === 'stress') return stressTest(Math.max(10, Math.min(5000, Number(msg.n) || 1000)));
  if (kind === 'stress-clear') { await mutate(items => { for (let k = items.length - 1; k >= 0; k--) if (items[k].qaStress) items.splice(k, 1); }); return {}; }
  if (kind === 'clear-notes') { await chrome.storage.local.set({ notes: [] }); refreshIcon(); return {}; }

  const { items } = await getState();
  const pool = items.filter(i => i.status === 'watching' || i.status === 'paused');
  const it = pool[Math.floor(Math.random() * pool.length)];
  if (!it) throw new Error(t('Спершу додай тайтли в «Дивлюсь» (кнопка «Тестовий набір»)'));
  if (kind === 'episode') {
    // pretend the next episode just aired, so the note behaves exactly like a real one
    let note = null;
    await mutate(list => {
      const x = list.find(i => i.id === it.id);
      const seen = x.watched.length ? Math.max(...x.watched) : 0;
      if (!seen) setWatched(x, [1]);
      const s2 = Math.max(...x.watched);
      x.meta = { ...(x.meta || {}), aired: s2 + 1, status: x.meta?.status || 'ongoing' };
      x.airedAtWatch = s2;
      if (x.total && x.total < s2 + 1) x.total = s2 + 1;
      note = { kind: 'episode', itemId: x.id, ep: s2 + 1, from: s2 + 1, to: s2 + 1 };
    });
    await Notes.addNotes([note], (await getState()).items);
  }
  if (kind === 'season') {
    await Notes.addNotes([{ kind: 'season', itemId: it.id, url: `${origin}/catalog/item/qa-sequel-${n}`, newTitle: `${it.title} — QA ${n}` }], items);
  }
  if (kind === 'finished') {
    await Notes.addNotes([{ kind: 'finished', itemId: it.id, count: it.total || 12 }], items);
  }
  if (kind === 'rate') {
    await mutate(list => { const x = list.find(i => i.id === it.id); x.status = 'done'; x.statusAt = Date.now(); x.myRating = 0; x.ratePromptDismissed = false; });
    return { title: it.title };
  }
  refreshIcon({ animate: true });
  return { title: it.title };
}

// --- Account and sync (Supabase) ---

let syncing = null, syncTimer = 0;

async function syncNow(reason = 'manual') {
  if (!(await Sync.getSession())) return { signedOut: true };
  if (syncing) return syncing;
  const t0 = performance.now();
  syncing = (async () => {
    try {
      return await Sync.syncOnce({
        getLocal: async () => {
          const { items } = await getState();
          const { tombstones = {} } = await chrome.storage.local.get('tombstones');
          return { items, tombstones };
        },
        applyRemote: merge => mutate(async (items) => {
          const { tombstones = {} } = await chrome.storage.local.get('tombstones');
          const r = merge(items, tombstones);
          items.length = 0;
          items.push(...r.items);
          if (r.retired.length) {
            for (const id of r.retired) tombstones[id] = Date.now();
            await chrome.storage.local.set({ tombstones });
          }
          return r.changed;
        }, { remote: true })
      });
    } catch (e) {
      await Sync.setSyncMeta({ lastError: String(e.message || e), lastErrorAt: Date.now() });
      throw e;
    } finally { syncing = null; Perf.record('sync', performance.now() - t0); }
  })();
  return syncing;
}

// Local edits trigger a sync 15 s later (batched).
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow('change').catch(() => {}), 15000);
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sync') { syncNow('alarm').catch(() => {}); pollFriends(); reportPerf().catch(() => {}); } });

async function pollFriends() {
  try {
    const fresh = await Friends.poll();
    if (fresh.length && await Notes.addNotes(fresh, (await getState()).items)) refreshIcon({ animate: true });
  } catch {}
}


// Empties this browser's copy of the list WITHOUT creating tombstones,
// so nothing is deleted in the account on the next sync.
async function wipeLocal({ keepBackups = true } = {}) {
  await mutate((items, _s, progress) => {
    items.length = 0;
    for (const k of Object.keys(progress)) delete progress[k];
  }, { remote: true });
  await chrome.storage.local.set({ tombstones: {} });
  if (!keepBackups) await chrome.storage.local.remove('backups');
  await chrome.storage.session.set({ resumeTabs: {} });
  await saveTabCache({});
}

async function accountStatus() {
  const s = await Sync.getSession();
  const meta = await Sync.getSyncMeta();
  const { items } = await getState();
  return {
    signedIn: !!s, email: s?.user?.email || '', userId: s?.user?.id || '', role: s?.role || '', lastSyncAt: meta.lastSyncAt || 0,
    lastError: meta.lastError || '', busy: !!syncing, localCount: items.filter(i => i.status !== 'deleted').length
  };
}

// --- Automatic backups: a daily snapshot plus one before every risky operation; the last 10 are kept ---

const BACKUP_KEEP = 10;

async function makeBackup(reason = 'auto') {
  const { items, progress, settings } = await getState();
  if (!items.length) return null;
  const { backups = [] } = await chrome.storage.local.get('backups');
  const snap = {
    at: Date.now(), reason, count: items.filter(i => i.status !== 'deleted').length,
    data: { items: items.map(({ openTabId, ...rest }) => rest), progress, settings }
  };
  backups.unshift(snap);
  backups.length = Math.min(backups.length, BACKUP_KEEP);
  await chrome.storage.local.set({ backups });
  return { at: snap.at };
}

async function dailyBackup() {
  const { backups = [] } = await chrome.storage.local.get('backups');
  if (!backups.length || Date.now() - backups[0].at > 20 * 3600 * 1000) await makeBackup('auto');
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'backup') dailyBackup(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'update') Release.checkForUpdate().catch(() => {}); });

// Update banner data for popup and dashboard: a newer published version (not dismissed),
// and the "what's new" card shown once after this install was updated.
async function updateStatus() {
  const update = await Release.getUpdate();
  const { whatsNew } = await chrome.storage.local.get('whatsNew');
  const notes = await Release.bundledNotes();
  const available = update.available && Release.cmp(update.available.version, Release.version()) > 0 ? update.available : null;
  return {
    current: Release.version(), latest: update.latest || '', checkedAt: update.checkedAt || 0, error: update.error || '',
    available, dismissed: update.dismissed || '',
    whatsNew: whatsNew ? { ...whatsNew, notes: notes[whatsNew.to] || null } : null,
    localNotes: notes[Release.version()] || null
  };
}


// After install/update, inject the episode tracker into already open YummyAnime tabs.
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches });
  for (const t of tabs) {
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/content.js'] }).catch(() => {});
  }
}

// --- Cache of open title tabs: once a tab is closed Chrome no longer tells us what was in it ---

async function getTabCache() {
  const { tabCache = {} } = await chrome.storage.session.get('tabCache');
  return tabCache;
}
// The session copy is fast but dies with the browser; the local mirror survives a browser exit,
// so titles whose tabs were open when Chrome quit are still added on the next start.
function saveTabCache(c) {
  return Promise.all([chrome.storage.session.set({ tabCache: c }), chrome.storage.local.set({ tabCacheMirror: c })]);
}
let cacheQueue = Promise.resolve();
function editTabCache(fn) {
  cacheQueue = cacheQueue.then(async () => {
    const c = await getTabCache();
    const out = await fn(c);
    await saveTabCache(c);
    return out;
  }).catch(e => console.error(e));
  return cacheQueue;
}

async function rememberTab(tab, settings) {
  if (yummySlug(tab.url)) chrome.storage.local.set({ yummyOrigin: new URL(tab.url).origin });
  if (!isTitleUrl(tab.url, settings)) {
    await editTabCache(c => { delete c[tab.id]; });
    return;
  }
  const info = await pageInfo(tab.id);
  await editTabCache(c => {
    const prev = c[tab.id];
    const same = prev && normUrl(prev.url) === normUrl(tab.url);
    c[tab.id] = {
      url: tab.url,
      title: cleanTitle(info.h1) || cleanTitle(info.ogTitle) || cleanTitle(tab.title) || (same ? prev.title : ''),
      poster: info.image || (same ? prev.poster : ''),
      favicon: tab.favIconUrl || '',
      since: same ? prev.since : Date.now()
    };
  });
}

// Add or update an item from a tab. close=true also closes the tab.
async function addFromTab(tab, close, { bulk = false } = {}) {
  const { settings } = await getState();
  if (!isAnimeUrl(tab.url, settings)) return { skipped: true };
  const info = await pageInfo(tab.id);
  const res = await mutate((items, _settings, progress) => {
    const key = normUrl(tab.url);
    let it = items.find(i => normUrl(i.url) === key || (i.openTabId === tab.id && i.status !== 'deleted'));
    const existed = !!it && it.status !== 'deleted';
    if (!it) {
      it = newItem({
        title: cleanTitle(info.h1) || cleanTitle(info.ogTitle) || cleanTitle(tab.title) || titleFromUrl(tab.url),
        url: tab.url, lastUrl: tab.url, poster: info.image || '', favicon: tab.favIconUrl || ''
      });
      absorbProgress(it, progress);
      items.unshift(it);
    } else {
      if (!bulk) undelete(it); // explicit "save" brings a deleted title back; "park all" leaves it deleted
      it.lastUrl = tab.url;
      if (!it.poster && info.image) it.poster = info.image;
    }
    if (close) { it.openTabId = null; it.lastClosedAt = Date.now(); }
    else it.openTabId = tab.id;
    return { item: it, existed };
  });
  if (close) {
    await editTabCache(c => { delete c[tab.id]; });
    await safeCloseTabs([tab.id]);
  }
  if (res.item && !res.existed && !bulk) flashAdded();
  return res;
}

// Close tabs without closing their window entirely.
async function safeCloseTabs(ids) {
  if (!ids.length) return;
  const set = new Set(ids);
  const all = await chrome.tabs.query({});
  const byWin = {};
  for (const t of all) (byWin[t.windowId] ||= []).push(t);
  for (const [win, tabs] of Object.entries(byWin)) {
    if (tabs.length && tabs.every(t => set.has(t.id))) {
      await chrome.tabs.create({ windowId: Number(win), url: 'chrome://newtab' });
    }
  }
  await chrome.tabs.remove(ids).catch(() => {});
}

// Parks all title tabs on anime sites (home and catalog pages are left alone).
async function parkAll() {
  const { settings } = await getState();
  const tabs = await chrome.tabs.query({});
  const target = tabs.filter(t => isTitleUrl(t.url, settings));
  let n = 0, added = 0;
  for (const t of target) {
    const r = await addFromTab(t, false, { bulk: true });
    if (!r.skipped) n++;
    if (r.item && !r.existed) added++;
  }
  await mutate(items => {
    const ids = new Set(target.map(t => t.id));
    for (const it of items) if (ids.has(it.openTabId)) { it.openTabId = null; it.lastClosedAt = Date.now(); }
  });
  await editTabCache(c => { for (const t of target) delete c[t.id]; });
  await safeCloseTabs(target.map(t => t.id));
  return { count: n, added };
}

// Tabs opened from the extension: the content script jumps to the resume episode there.
async function markResume(tabId) {
  const { resumeTabs = {} } = await chrome.storage.session.get('resumeTabs');
  resumeTabs[tabId] = Date.now();
  await chrome.storage.session.set({ resumeTabs });
}
async function takeResume(tabId) {
  const { resumeTabs = {} } = await chrome.storage.session.get('resumeTabs');
  const at = resumeTabs[tabId];
  if (!at) return false;
  delete resumeTabs[tabId];
  await chrome.storage.session.set({ resumeTabs });
  return Date.now() - at < 120000;
}

async function openItem(id) {
  let created = null;
  const r = await mutate(async items => {
    const it = items.find(i => i.id === id);
    if (!it) throw new Error(t('Запис не знайдено'));
    if (it.openTabId) {
      try {
        const t = await chrome.tabs.get(it.openTabId);
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(t.windowId, { focused: true });
        return { focused: true };
      } catch { it.openTabId = null; }
    }
    const t = await chrome.tabs.create({ url: it.lastUrl || it.url, active: true });
    created = t.id;
    it.openTabId = t.id;
    it.lastOpenedAt = Date.now();
    if (it.status !== 'watching' && it.status !== 'done') it.status = 'watching';
    it.deletedAt = 0;
    return { opened: true };
  });
  if (created) await markResume(created);
  return r;
}

// --- Episode progress reported by content.js ---

function findForTab(items, tabId, url) {
  const key = normUrl(url);
  const byTab = items.find(i => i.openTabId === tabId);
  if (byTab && normUrl(byTab.url) === key) return byTab;
  return items.find(i => normUrl(i.url) === key);
}

function snapshot(it) {
  return { tracked: it.status !== 'deleted', title: it.title, watched: it.watched, current: it.current, total: it.total, status: it.status };
}

async function onHello(msg, tab) {
  const resume = await takeResume(tab.id);
  if (msg.title || msg.poster) {
    await editTabCache(c => {
      if (c[tab.id] && normUrl(c[tab.id].url) === normUrl(msg.url)) {
        if (msg.title) c[tab.id].title = cleanTitle(msg.title);
        if (msg.poster) c[tab.id].poster = msg.poster;
      }
    });
  }
  return mutate((items, _s, progress) => {
    const it = findForTab(items, tab.id, msg.url);
    if (it) {
      if (!it.poster && msg.poster) it.poster = msg.poster;
      if (msg.total > 0) it.total = msg.total;
      return { ...snapshot(it), resume: resume ? resumeEpisode(it) : null };
    }
    const p = progress[normUrl(msg.url)];
    return { tracked: false, watched: p?.watched || [], current: p?.current || 0, total: p?.total || msg.total || 0 };
  });
}

// Rule: a new title goes to "Watching" as soon as its first episode counts as watched
// (85 % played or manually marked), without waiting for the tab to close. Closing the tab
// still adds it too (autoAdd). Titles already known in any list are never touched.
async function onProgress(msg, tab) {
  const cached = (await getTabCache())[tab.id];
  const r = await mutate((items, settings, progress) => {
    let it = findForTab(items, tab.id, msg.url);
    if (!it && msg.watched > 0 && isTitleUrl(msg.url, settings)) {
      const same = cached && normUrl(cached.url) === normUrl(msg.url);
      it = newItem({
        title: (same && cached.title) || progress[normUrl(msg.url)]?.title || titleFromUrl(msg.url),
        autoTitle: !(same && cached.title) || !!yummySlug(msg.url),
        url: same ? cached.url : msg.url, lastUrl: msg.url,
        poster: (same && cached.poster) || msg.poster || '', favicon: (same && cached.favicon) || '',
        autoAdded: true, addedBy: 'episode', openTabId: tab.id, lastOpenedAt: Date.now()
      });
      absorbProgress(it, progress);
      items.unshift(it);
      it.justAdded = true;
    }
    const target = it || (progress[normUrl(msg.url)] ||= { watched: [], current: 0, total: 0, title: msg.title || '' });
    if (msg.total > 0) target.total = msg.total;
    if (msg.episode > 0) target.current = msg.episode;
    if (msg.poster && !target.poster) target.poster = msg.poster;
    if (msg.watched > 0) {
      if (it) setWatched(it, [...it.watched, msg.watched]);
      else target.watched = [...new Set([...target.watched, msg.watched])].sort((a, b) => a - b);
    }
    if (msg.unwatched > 0) {
      if (it) setWatched(it, it.watched.filter(n => n !== msg.unwatched));
      else target.watched = target.watched.filter(n => n !== msg.unwatched);
    }
    if (!it) target.at = Date.now();
    if (it) {
      it.episodeAt = Date.now();
      it.lastUrl = msg.url;
      if (it.total && it.watched.length >= it.total && it.status === 'watching') { it.status = 'done'; it.statusAt = Date.now(); it.justFinished = true; }
      const added = !!it.justAdded;
      const finished = !!it.justFinished;
      delete it.justFinished;
      delete it.justAdded;
      return { ...snapshot(it), added, finished, id: it.id };
    }
    // Keep progress for at most 300 titles that are not in the list.
    const keys = Object.keys(progress);
    if (keys.length > 300) {
      keys.sort((a, b) => (progress[a].at || 0) - (progress[b].at || 0)).slice(0, keys.length - 300).forEach(k => delete progress[k]);
    }
    return { tracked: false, watched: target.watched, current: target.current, total: target.total };
  });
  if (r?.added) flashAdded();
  if (r?.finished) offerNext(r.id);
  return r;
}

// --- Performance (admin panel "Performance" card; daily report per user) ---

const NO_TIMING = new Set(['perf', 'perf-page', 'perf-users', 'update-status', 'progress', 'hello']);

async function perfEnv() {
  const { items, settings } = await getState();
  const { backups = [] } = await chrome.storage.local.get('backups');
  const { perfPages = {} } = await chrome.storage.local.get('perfPages');
  const ua = navigator.userAgentData;
  return {
    version: chrome.runtime.getManifest().version,
    chrome: (ua?.brands || []).find(b => /Chrome|Chromium/.test(b.brand))?.version || (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '',
    platform: ua?.platform || navigator.platform || '',
    items: items.length,
    live: items.filter(i => i.status !== 'deleted').length,
    openTabs: Object.keys(await getTabCache()).length,
    storageKB: Math.round((await chrome.storage.local.getBytesInUse(null)) / 1024),
    itemsKB: Math.round((await chrome.storage.local.getBytesInUse('items')) / 1024),
    backupsKB: Math.round((await chrome.storage.local.getBytesInUse('backups')) / 1024),
    backups: backups.length,
    adult: !!settings.adult,
    heapMB: perfPages.heapMB || 0
  };
}

async function perfSnapshot() { return Perf.snapshot({ env: await perfEnv() }); }

// Once a day, signed in and allowed: upsert this install's numbers (no titles, no URLs).
async function reportPerf(force = false) {
  const { settings } = await getState();
  const session = await Sync.getSession();
  if (!session || settings.shareStats === false) return;
  const { perfReportedAt = 0 } = await chrome.storage.local.get('perfReportedAt');
  if (!force && Date.now() - perfReportedAt < 20 * 3600e3) return;
  const snap = await perfSnapshot();
  await Sync.rest('perf_reports?on_conflict=user_id', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { user_id: session.user.id, version: snap.env.version, data: snap, reported_at: new Date().toISOString() }
  });
  await chrome.storage.local.set({ perfReportedAt: Date.now() });
}

// QA stress test: add N fake titles in one go, then time typical operations on the bigger list.
async function stressTest(n) {
  const origin = await yummyOrigin();
  const timings = {};
  let t0 = performance.now();
  await mutate(items => {
    for (let k = 0; k < n; k++) {
      const it = newItem({ title: `Stress ${k + 1}`, url: `${origin}/catalog/item/qa-stress-${k + 1}`, status: ['watching', 'planned', 'done', 'paused'][k % 4], qaStress: true });
      it.watched = Array.from({ length: k % 24 }, (_, j) => j + 1);
      it.total = 24;
      items.push(it);
    }
  });
  timings.add = Math.round(performance.now() - t0);
  const { items } = await getState();
  const one = items.find(i => i.qaStress);
  const singles = [];
  for (let k = 0; k < 10; k++) {
    t0 = performance.now();
    await mutate(list => { const x = list.find(i => i.id === one.id); x.note = 'stress ' + k; });
    singles.push(performance.now() - t0);
  }
  timings.updateAvg = Math.round(singles.reduce((a, b) => a + b, 0) / singles.length);
  t0 = performance.now();
  await getState();
  timings.read = Math.round(performance.now() - t0);
  timings.items = items.length;
  timings.itemsKB = Math.round((await chrome.storage.local.getBytesInUse('items')) / 1024);
  await Perf.record('stress:add' + n, timings.add);
  return timings;
}

// Finished a title: suggest the next unwatched entry of its franchise watch order (bell note
// with "Add to plans"). Entries already in any list are skipped.
async function offerNext(id) {
  const { items } = await getState();
  const it = items.find(i => i.id === id);
  const order = it?.meta?.order || [];
  const slug = yummySlug(it?.url || '')?.slug;
  const at = order.findIndex(o => o.url === slug);
  if (!it || at < 0) return;
  const origin = new URL(it.url).origin;
  const next = order.slice(at + 1).map(o => ({ ...o, full: `${origin}/catalog/item/${o.url}` }))
    .find(o => !items.some(i => normUrl(i.url) === normUrl(o.full)));
  if (!next) return;
  if (await Notes.addNotes([{ kind: 'season', next: true, itemId: it.id, url: next.full, newTitle: next.title || next.url }], items)) refreshIcon({ animate: true });
}

// --- Tab events ---

// Rules for automatic adding (no clicks needed):
//  - a title is added only when its TAB IS CLOSED, and only the title that tab showed at that moment;
//  - moving to another page in the same tab (including the site's "random anime" button) adds nothing;
//  - a title that is already in the extension (any list, even "deleted") is never re-added or moved.

function autoAdd(items, settings, progress, cached) {
  const now = Date.now();
  if (!cached || !isTitleUrl(cached.url, settings) || now - cached.since < AUTO_ADD_MIN_MS) return;
  const ex = items.find(i => normUrl(i.url) === normUrl(cached.url));
  if (ex) {
    // already known: just remember where it was left off, keep its list as is
    ex.lastClosedAt = now;
    ex.lastUrl = cached.url;
    if (!ex.poster && cached.poster) ex.poster = cached.poster;
    return;
  }
  const it = newItem({
    title: cached.title || titleFromUrl(cached.url),
    autoTitle: !cached.title || !!yummySlug(cached.url), // for YummyAnime the API provides the exact title
    url: cached.url, lastUrl: cached.url,
    poster: cached.poster || '', favicon: cached.favicon || '', lastClosedAt: now, autoAdded: true
  });
  absorbProgress(it, progress);
  items.unshift(it);
  return { id: it.id, title: it.title };
}

chrome.tabs.onRemoved.addListener(async tabId => {
  // Read first, forget only after the list is saved: if the browser quits midway,
  // the entry stays in the mirror and addFromLastSession() handles it on the next start.
  const cached = (await getTabCache())[tabId] || null;
  mutate((items, settings, progress) => {
    const tracked = items.find(i => i.openTabId === tabId);
    if (tracked) {
      // already in the list: back on the shelf, list unchanged
      tracked.openTabId = null;
      tracked.lastClosedAt = Date.now();
      return;
    }
    return autoAdd(items, settings, progress, cached);
  }).then(added => {
    editTabCache(c => { delete c[tabId]; });
    if (added) { flashAdded(); notifyAdded([added]); }
  });
});

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (!change.url && change.status !== 'complete') return;
  const { settings } = await getState();
  const url = change.url || tab.url;

  // Remember which title this tab shows now; leaving a title page adds nothing.
  if (isTitleUrl(url, settings)) {
    rememberTab({ ...tab, url }, settings);
    // SPA pages render late: re-read title and poster a bit later
    setTimeout(() => chrome.tabs.get(tabId).then(t => { if (normUrl(t.url) === normUrl(url)) rememberTab(t, settings); }).catch(() => {}), 2500);
  } else if (change.url) editTabCache(c => { delete c[tabId]; });

  mutate(items => {
    const tracked = items.find(i => i.openTabId === tabId);
    if (tracked) {
      if (normUrl(url) === normUrl(tracked.url)) { tracked.lastUrl = url; return; }
      // browsing the same site without opening another title: the tab still belongs to this item
      if (isAnimeUrl(url, settings) && !isTitleUrl(url, settings)) return;
      tracked.openTabId = null;
      tracked.lastClosedAt = Date.now();
    }
    if (change.status === 'complete' && isAnimeUrl(url, settings)) {
      // a listed title was opened manually: track it too
      const key = normUrl(url);
      const it = items.find(i => !i.openTabId && i.status !== 'deleted' && (normUrl(i.url) === key || normUrl(i.lastUrl) === key));
      if (it) { it.openTabId = tabId; it.lastOpenedAt = Date.now(); it.lastUrl = url; }
    }
  });
});

async function reconcile() {
  const { settings } = await getState();
  const tabs = await chrome.tabs.query({});
  await saveTabCache({});
  for (const t of tabs) if (isTitleUrl(t.url, settings)) await rememberTab(t, settings);
  await mutate(async items => {
    for (const it of items) {
      if (!it.openTabId) continue;
      const t = tabs.find(x => x.id === it.openTabId);
      if (!t || normUrl(t.url) !== normUrl(it.url)) it.openTabId = null;
    }
  });
}

// --- Context menu, shortcuts, messages ---

function buildMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'park-page', title: t('Сховати вкладку в Tsuzuki'), contexts: ['page'], documentUrlPatterns: ANIME_MATCHES });
    chrome.contextMenus.create({ id: 'add-page', title: t('Зберегти в Tsuzuki (не закривати)'), contexts: ['page'], documentUrlPatterns: ANIME_MATCHES });
    chrome.contextMenus.create({ id: 'add-link', title: t('Додати в «В планах»'), contexts: ['link'], targetUrlPatterns: ANIME_MATCHES });
  });
}

// Early versions could save non-title pages (e.g. a user profile) and a stray `at` field.
// Non-title pages on known anime sites move to "deleted" so they can still be restored.
async function cleanupLegacy() {
  await mutate((items, settings) => {
    for (const it of items) {
      delete it.at;
      if (it.status === 'deleted' || !isAnimeUrl(it.url, settings) || isTitleUrl(it.url, settings)) continue;
      it.prevStatus = it.status;
      it.status = 'deleted';
      it.deletedAt = Date.now();
      it.openTabId = null;
    }
  });
}

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  if (reason === 'update' && previousVersion && Release.cmp(Release.version(), previousVersion) > 0) {
    await chrome.storage.local.set({ whatsNew: { from: previousVersion, to: Release.version() } });
  }
  // Updated from the dashboard's "Update" button: bring the dashboard back (reload closed it).
  const { reopenAfterUpdate } = await chrome.storage.local.get('reopenAfterUpdate');
  if (reopenAfterUpdate) {
    await chrome.storage.local.remove('reopenAfterUpdate');
    if (Date.now() - reopenAfterUpdate < 5 * 60e3) openDashboard();
  }
  if (reason === 'update') {
    const { settings } = await chrome.storage.local.get('settings');
    if (settings && !settings.lang) await chrome.storage.local.set({ settings: { ...settings, lang: 'uk' } });
  }
  const st = await getState();
  setLang(st.settings.lang || 'en');
  buildMenus();
  await makeBackup('update');   // snapshot before any migration runs
  await cleanupLegacy();
  await addFromLastSession();
  await reconcile();
  injectIntoOpenTabs();
  chrome.alarms.create('meta', { periodInMinutes: 180 });
  chrome.alarms.create('backup', { periodInMinutes: 360 });
  chrome.alarms.create('sync', { periodInMinutes: 30 });
  chrome.alarms.create('notes', { periodInMinutes: 30 });
  chrome.alarms.create('update', { periodInMinutes: 30 });
  refreshIcon();
  refreshMeta();
  syncNow('install').catch(() => {});
  Release.checkForUpdate().catch(() => {});
  pollFriends();
});
async function openDashboard(msg = {}) {
  const base = chrome.runtime.getURL('dashboard/dashboard.html');
  const url = msg.id ? `${base}?view=all&id=${msg.id}` : msg.list ? `${base}?view=${msg.list}${msg.update ? '&update=1' : ''}` : base;
  const [tab] = await chrome.tabs.query({ url: base + '*' });
  if (tab) { await chrome.tabs.update(tab.id, { active: true, url }); await chrome.windows.update(tab.windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
}

// System notification for titles added when their tab was closed (the page is gone, so the
// on-page toast can't show). Quiet, disappears by itself; a click opens the title card.
async function notifyAdded(added) {
  const { settings } = await getState();
  if (settings.notifyAdds === false || !added?.length) return;
  const one = added.length === 1;
  chrome.notifications.create(one ? 'added:' + added[0].id : 'added:', {
    type: 'basic', iconUrl: chrome.runtime.getURL('assets/icons/128.png'), silent: true, priority: 0,
    title: 'Tsuzuki',
    message: one ? t('Додано в «Дивлюсь»: {title}', { title: added[0].title }) : t('Додано в «Дивлюсь»: {n} тайтлів', { n: added.length })
  }).catch?.(() => {});
}
chrome.notifications?.onClicked.addListener(id => {
  if (!id.startsWith('added:')) return;
  const itemId = id.slice(6);
  openDashboard(itemId ? { id: itemId } : { list: 'watching' });
  chrome.notifications.clear(id);
});

// Title tabs that were still open when the browser quit (or closed while the service worker
// was down) count as closed then.
async function addFromLastSession() {
  const { tabCacheMirror = {} } = await chrome.storage.local.get('tabCacheMirror');
  // Skip tabs that are still open on the same page (extension reload/update, restored session).
  const open = new Map((await chrome.tabs.query({})).map(t => [String(t.id), normUrl(t.url || '')]));
  const entries = Object.entries(tabCacheMirror).filter(([id, c]) => open.get(id) !== normUrl(c.url)).map(([, c]) => c);
  if (!entries.length) return;
  const added = [];
  await mutate((items, settings, progress) => {
    for (const cached of entries) { const a = autoAdd(items, settings, progress, cached); if (a) added.push(a); }
  });
  await chrome.storage.local.set({ tabCacheMirror: {} });
  if (added.length) { flashAdded(); notifyAdded(added); }
}

chrome.runtime.onStartup.addListener(async () => {
  await addFromLastSession();
  await reconcile();
  chrome.alarms.create('meta', { periodInMinutes: 180 });
  chrome.alarms.create('backup', { periodInMinutes: 360 });
  chrome.alarms.create('sync', { periodInMinutes: 30 });
  chrome.alarms.create('notes', { periodInMinutes: 30 });
  chrome.alarms.create('update', { periodInMinutes: 30 });
  refreshIcon();
  dailyBackup();
  Release.checkForUpdate().catch(() => {});
  refreshMeta();
  syncNow('startup').catch(() => {});
});

// New titles fetch API metadata right away.
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.items) return;
  const fresh = decodeItems(ch.items.newValue).filter(i => !i.meta && !i.metaTried && yummySlug(i.url)).map(i => i.id);
  if (fresh.length) {
    mutate(list => { for (const i of list) if (fresh.includes(i.id)) i.metaTried = Date.now(); })
      .then(() => refreshMeta({ ids: fresh, force: true }));
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'park-page') addFromTab(tab, true);
  if (info.menuItemId === 'add-page') addFromTab(tab, false);
  if (info.menuItemId === 'add-link') addUrl(info.linkUrl, info.selectionText || '', 'planned');
});

chrome.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'park-tab') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) addFromTab(tab, true); // no-op on non-anime sites
});

async function addUrl(url, title, status = 'watching') {
  if (!/^https?:/i.test(url || '')) throw new Error(t('Потрібне посилання http(s)'));
  return mutate((items, _s, progress) => {
    const key = normUrl(url);
    const ex = items.find(i => normUrl(i.url) === key);
    if (ex && ex.status !== 'deleted') return { item: ex, existed: true };
    if (ex) { ex.status = STATUSES[status] ? status : 'watching'; ex.deletedAt = 0; return { item: ex }; }
    const it = newItem({ title: cleanTitle(title) || titleFromUrl(url), autoTitle: !cleanTitle(title), url, lastUrl: url, status: STATUSES[status] ? status : 'watching' });
    absorbProgress(it, progress);
    items.unshift(it);
    return { item: it };
  });
}

const EDITABLE = ['title', 'status', 'total', 'note', 'poster', 'url', 'myRating', 'review', 'ratePromptDismissed', 'fav'];

// --- Import from a YummyAnime list export ---
// entries: [{ yaId, title, status, fav, score }], status already mapped to ours by the dashboard.
// Titles are looked up by their YummyAnime id to get the page URL and metadata.
// Titles already in Tsuzuki keep their list; they only gain the heart and a missing score.

async function importYummy(entries) {
  await makeBackup('before-import');
  const origin = await yummyOrigin();
  const queue = entries.map((e, i) => ({ ...e, i }));
  const found = [];
  let done = 0;
  const progress = () => chrome.storage.session.set({ importProgress: { done, total: entries.length } });
  progress();
  async function worker() {
    while (queue.length) {
      const e = queue.shift();
      let a = null;
      try {
        const r = await fetch(`${origin}/api/anime/${encodeURIComponent(e.yaId)}`, { credentials: 'omit' });
        if (r.ok) a = (await r.json()).response || null;
      } catch {}
      found.push({ e, a });
      done++;
      if (done % 4 === 0 || done === entries.length) progress();
    }
  }
  await Promise.all([1, 2, 3, 4].map(worker));
  found.sort((x, y) => x.e.i - y.e.i);

  const res = { added: 0, updated: 0, failed: [] };
  await mutate(items => {
    const now = Date.now();
    for (const { e, a } of found) {
      if (!a?.anime_url) { res.failed.push(e.title); continue; }
      const url = `${origin}/catalog/item/${a.anime_url}`;
      const ex = items.find(i => normUrl(i.url) === normUrl(url));
      if (ex) {
        if (e.fav) ex.fav = true;
        if (e.score && !ex.myRating) ex.myRating = e.score;
        res.updated++;
        continue;
      }
      const meta = parseMeta(a);
      const it = newItem({
        title: meta.title || e.title, url, lastUrl: url, status: STATUSES[e.status] ? e.status : 'planned',
        fav: !!e.fav, myRating: e.score || 0, importedFrom: 'yummyanime', addedAt: now - e.i, statusAt: now,
        ratePromptDismissed: true   // don't ask to rate a hundred finished titles at once
      });
      applyMeta(it, meta);
      if (it.status === 'done' && it.total) setWatched(it, Array.from({ length: it.total }, (_, k) => k + 1));
      items.push(it);
      res.added++;
    }
  });
  await chrome.storage.session.remove('importProgress');
  return res;
}

async function handle(msg, sender) {
  switch (msg.type) {
    case 'hello': return onHello(msg, sender.tab);
    case 'progress': return onProgress(msg, sender.tab);
    case 'add-tab': {
      const tab = await chrome.tabs.get(msg.tabId);
      return addFromTab(tab, !!msg.close);
    }
    case 'park-all': return parkAll();
    case 'open': return openItem(msg.id);
    case 'add-url': return addUrl(msg.url, msg.title, msg.status);
    case 'import-yummy': return importYummy(msg.entries || []);
    case 'update': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      const wasDone = it.status === 'done';
      for (const k of EDITABLE) if (k in msg.patch) it[k] = msg.patch[k];
      if ('total' in msg.patch) it.total = Math.max(0, Number(it.total) || 0);
      if ('url' in msg.patch) it.lastUrl = it.url;
      if ('title' in msg.patch) it.autoTitle = false;
      if ('watched' in msg.patch) setWatched(it, msg.patch.watched);
      if ('status' in msg.patch) { it.statusAt = Date.now(); if (it.status !== 'deleted') it.deletedAt = 0; }
      if ('myRating' in msg.patch) { it.myRating = Math.max(0, Math.min(10, Number(it.myRating) || 0)); it.ratedAt = Date.now(); }
      return { item: it, finished: !wasDone && it.status === 'done' };
    }).then(r => { if (r?.finished) offerNext(r.item.id); return r; });
    // "Delete" moves the item to "deleted", from where it can be restored.
    case 'delete': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      const prevStatus = it.status;
      it.prevStatus = prevStatus;
      it.status = 'deleted';
      it.deletedAt = Date.now();
      it.openTabId = null;
      return { item: it, prevStatus };
    });
    case 'restore': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      it.status = msg.status || (it.prevStatus && it.prevStatus !== 'deleted' ? it.prevStatus : 'watching');
      it.deletedAt = 0;
      return { item: it };
    });
    // Permanent deletion: dashboard only, behind a confirmation.
    case 'purge-deleted': await makeBackup('before-purge'); return mutate(items => {
      const before = items.length;
      for (let i = items.length - 1; i >= 0; i--) if (items[i].status === 'deleted') items.splice(i, 1);
      return { removed: before - items.length };
    });
    case 'import': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await makeBackup('before-import'); return mutate(items => {
      const incoming = Array.isArray(msg.items) ? msg.items : [];
      const keys = new Set(items.map(i => normUrl(i.url)));
      let added = 0;
      for (const raw of incoming) {
        if (!raw || !raw.url || keys.has(normUrl(raw.url))) continue;
        const it = migrate(newItem({
          title: raw.title || titleFromUrl(raw.url), url: raw.url, lastUrl: raw.lastUrl || raw.url,
          poster: raw.poster || '', status: STATUSES[raw.status] || raw.status === 'deleted' ? raw.status : 'watching',
          watched: Array.isArray(raw.watched) ? raw.watched : undefined, episode: Number(raw.episode) || 0,
          current: Number(raw.current) || 0, total: Number(raw.total) || 0, note: raw.note || '',
          addedAt: raw.addedAt || Date.now(), lastOpenedAt: raw.lastOpenedAt || 0, lastClosedAt: raw.lastClosedAt || 0,
          episodeAt: raw.episodeAt || 0, deletedAt: raw.deletedAt || 0, meta: raw.meta || undefined
        }));
        items.push(it);
        keys.add(normUrl(raw.url));
        added++;
      }
      return { added };
    });
    case 'settings': {
      const { settings } = await getState();
      const next = { ...settings, ...msg.settings };
      next.staleDays = Math.max(1, Math.min(365, Number(next.staleDays) || 14));
      if (!Array.isArray(next.customSites)) next.customSites = [];
      if (!Array.isArray(next.adultSites)) next.adultSites = [];
      next.adultSites = next.adultSites.filter(h => next.customSites.includes(h));
      next.adult = !!next.adult;
      if (!['auto', 'classic', 'yummy', 'violet'].includes(next.theme)) next.theme = 'auto';
      if (!['system', 'light', 'dark'].includes(next.mode)) next.mode = 'system';
      if (!['auto', 'winter', 'spring', 'summer', 'autumn', 'off'].includes(next.season)) next.season = 'auto';
      next.motion = next.motion !== false;
      await chrome.storage.local.set({ settings: next });
      if (String(next.adultSites) !== String(settings.adultSites || []) || String(next.customSites) !== String(settings.customSites || [])) {
        await mutate(() => {});   // re-mark 18+ titles after the site lists changed
      }
      return { settings: next };
    }
    case 'search': return { results: await searchYummy(msg.q) };
    case 'notes-list': {
      const notes = await Notes.resolveNotes((await getState()).items);
      return { notes: notes.filter(Notes.isActive), snoozed: notes.filter(n => !n.dismissed && !Notes.isActive(n)).length };
    }
    case 'notes-seen': await Notes.markAllSeen(); refreshIcon(); return {};
    case 'note-action': {
      if (msg.action === 'dismiss') await Notes.updateNote(msg.id, { dismissed: true });
      if (msg.action === 'snooze') await Notes.updateNote(msg.id, { snoozeUntil: Notes.tomorrowMorning(), seen: false });
      if (msg.action === 'plan') {
        const n = await Notes.updateNote(msg.id, { dismissed: true, handled: true });
        if (n?.url) await addUrl(n.url, n.newTitle || n.title || '', 'planned');
        if (n?.recId) Friends.answer(n.recId, 'planned').catch(() => {});
      }
      if (msg.action === 'dismiss') {
        const n = (await Notes.getNotes()).find(x => x.id === msg.id);
        if (n?.recId) Friends.answer(n.recId, 'dismissed').catch(() => {});
      }
      refreshIcon();
      return {};
    }
    case 'account-status': {
      if (msg.fresh && (await Sync.getSession())) { try { await Sync.loadRole(); } catch {} }
      return accountStatus();
    }
    case 'diag': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); return diagnostics();
    case 'qa': return qaAction(msg.kind, msg);
    case 'perf': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); return perfSnapshot();
    case 'perf-page': {
      await Perf.record('page:' + msg.name, msg.ms);
      if (msg.heapMB) await chrome.storage.local.set({ perfPages: { heapMB: msg.heapMB, at: Date.now() } });
      return {};
    }
    case 'perf-users': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return { users: await Sync.rpc('perf_overview') };
    case 'perf-report': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await reportPerf(true); return {};
    case 'perf-reset': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await Perf.reset(); return {};
    // friends
    case 'friends': return Friends.overview();
    case 'friend-add': return Friends.addFriend(msg.code);
    case 'friend-respond': await Friends.respond(msg.id, msg.accept); return {};
    case 'friend-remove': await Friends.removeFriend(msg.id); return {};
    case 'set-name': await Friends.setName(msg.name); return {};
    case 'friend-items': return { items: await Friends.friendItems(msg.id) };
    case 'list-create': return { id: await Friends.createList(msg.name, msg.members || []) };
    case 'list-member': await Friends.addMember(msg.id, msg.member); return {};
    case 'list-leave': await Friends.leaveList(msg.id); return {};
    case 'list-detail': return Friends.listDetail(msg.id, (await getState()).items);
    case 'list-add': await Friends.addToList(msg.id, msg.item); return {};
    case 'list-remove': await Friends.removeFromList(msg.id, msg.key); return {};
    case 'recommend': await Friends.recommend(msg.to, msg.item, msg.message); return {};
    case 'rec-answer': {
      if (msg.status === 'planned') await addUrl(msg.url, msg.title || '', 'planned');
      await Friends.answer(msg.id, msg.status);
      const notes = await Notes.getNotes();
      for (const n of notes.filter(n => n.recId === msg.id)) await Notes.updateNote(n.id, { dismissed: true, handled: true });
      refreshIcon();
      return {};
    }
    case 'friends-poll': await pollFriends(); return {};
    case 'update-status': return updateStatus();
    case 'release-links': return { latestUrl: Sync.publicFileUrl('tsuzuki-latest.zip') };
    case 'update-check': await Release.checkForUpdate(); return updateStatus();
    case 'update-dismiss': await Release.dismissUpdate(msg.version); return {};
    case 'whats-new-seen': await chrome.storage.local.remove('whatsNew'); return {};
    case 'publish': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return Release.publish();
    case 'sign-up':
    case 'sign-in': {
      await makeBackup('before-sign-in');
      const r = msg.type === 'sign-up' ? await Sync.signUp(msg.email, msg.password) : await Sync.signIn(msg.email, msg.password);
      if (r.needsConfirm) return r;
      // Titles saved without an account: add them to the account, or start from what the account has.
      if (msg.keepLocal === false) await wipeLocal();
      await Sync.setSyncMeta({ lastPushAt: 0, lastPullAt: '1970-01-01T00:00:00Z' }); // first sync uploads/downloads everything
      chrome.alarms.create('sync', { periodInMinutes: 30 });
      const s = await syncNow('sign-in');
      return { ...r, ...s, ...(await accountStatus()) };
    }
    // Signing out pushes pending changes, then clears this browser: the titles live in the account.
    case 'sign-out': {
      let synced = true, error = '';
      try { await syncNow('sign-out'); } catch (e) { synced = false; error = String(e.message || e); }
      if (!synced && !msg.force) return { needsForce: true, syncError: error };
      if (!synced) await makeBackup('before-sign-out');   // keep unsynced changes recoverable
      await wipeLocal({ keepBackups: !synced });
      await Sync.signOut();
      return accountStatus();
    }
    case 'sync-now': { const r = await syncNow('manual'); return { ...r, ...(await accountStatus()) }; }
    case 'admin-users': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return { users: await Sync.listUsers() };
    case 'admin-set-role': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); await Sync.setRole(msg.id, msg.role); return { ok: true };
    case 'backup-now': return makeBackup(msg.reason === 'before-update' ? 'before-update' : 'manual');
    case 'backups-list': {
      const { backups = [] } = await chrome.storage.local.get('backups');
      return { backups: backups.map(({ at, reason, count }) => ({ at, reason, count })) };
    }
    case 'backup-get': {
      const { backups = [] } = await chrome.storage.local.get('backups');
      return { backup: backups.find(x => x.at === msg.at) || null };
    }
    case 'backup-restore': {
      if (!canAdmin(await role())) throw new Error(t('Лише для адміна'));
      const { backups = [] } = await chrome.storage.local.get('backups');
      const snap = backups.find(x => x.at === msg.at);
      if (!snap) throw new Error(t('Копію не знайдено'));
      await makeBackup('before-restore');
      return mutate((items, _s, progress) => {
        const open = new Map(items.map(i => [i.id, i.openTabId]));
        items.length = 0;
        for (const it of snap.data.items) items.push({ ...it, openTabId: open.get(it.id) || null });
        for (const k of Object.keys(progress)) delete progress[k];
        Object.assign(progress, snap.data.progress || {});
        return { restored: items.length };
      });
    }
    case 'refresh-meta': return refreshMeta({ force: !!msg.force, ids: msg.ids || null });
    case 'open-dashboard': await openDashboard(msg); return {};
    case 'open-update': await openDashboard({ list: 'home', update: true }); return {};
    default: throw new Error('Unknown action: ' + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const t0 = performance.now();
  handle(msg, sender).then(r => sendResponse(r || {}), e => sendResponse({ error: String(e.message || e) }))
    .finally(() => { if (msg?.type && !NO_TIMING.has(msg.type)) Perf.record('msg:' + msg.type, performance.now() - t0); });
  return true;
});

getState().then(s => { setLang(s.settings.lang || 'en'); updateBadge(s.items); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const next = ch.settings.newValue?.lang || 'en';
  if (next !== (ch.settings.oldValue?.lang || 'en')) { setLang(next); buildMenus(); getState().then(s => updateBadge(s.items)); }
});
