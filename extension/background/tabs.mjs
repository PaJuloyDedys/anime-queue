// Tabs: open-tab cache, auto-add on close, episode progress, parking and opening titles.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { makeBackup } from './account.mjs';
import { absorbProgress, newItem, pageInfo, titleFromUrl, undelete } from './items.mjs';
import { applyMeta, parseMeta, yummyOrigin, yummySlug } from './meta.mjs';
import { AUTO_ADD_MIN_MS, mutate, queue } from './state.mjs';
import { flashAdded, refreshIcon } from './toolbar.mjs';

// After install/update, inject the episode tracker into already open YummyAnime tabs.
export async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches });
  for (const t of tabs) {
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/content.mjs'] }).catch(() => {});
  }
}

// --- Cache of open title tabs: once a tab is closed Chrome no longer tells us what was in it ---

export async function getTabCache() {
  const { tabCache = {} } = await chrome.storage.session.get('tabCache');
  return tabCache;
}
// The session copy is fast but dies with the browser; the local mirror survives a browser exit,
// so titles whose tabs were open when Chrome quit are still added on the next start.
export function saveTabCache(c) {
  return Promise.all([chrome.storage.session.set({ tabCache: c }), chrome.storage.local.set({ tabCacheMirror: c })]);
}
export let cacheQueue = Promise.resolve();
export function editTabCache(fn) {
  cacheQueue = cacheQueue.then(async () => {
    const c = await getTabCache();
    const out = await fn(c);
    await saveTabCache(c);
    return out;
  }).catch(e => console.error(e));
  return cacheQueue;
}

export async function rememberTab(tab, settings) {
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
export async function addFromTab(tab, close, { bulk = false } = {}) {
  tab = { ...tab, url: tabTitleUrl(tab.url) };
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
export async function safeCloseTabs(ids) {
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
export async function parkAll() {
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
export async function markResume(tabId) {
  const { resumeTabs = {} } = await chrome.storage.session.get('resumeTabs');
  resumeTabs[tabId] = Date.now();
  await chrome.storage.session.set({ resumeTabs });
}
export async function takeResume(tabId) {
  const { resumeTabs = {} } = await chrome.storage.session.get('resumeTabs');
  const at = resumeTabs[tabId];
  if (!at) return false;
  delete resumeTabs[tabId];
  await chrome.storage.session.set({ resumeTabs });
  return Date.now() - at < 120000;
}

export async function openItem(id) {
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
    const { settings } = await getState();
    const t = await chrome.tabs.create({ url: openUrlFor(it, settings), active: true });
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

export function findForTab(items, tabId, url) {
  const key = normUrl(url);
  const byTab = items.find(i => i.openTabId === tabId);
  if (byTab && normUrl(byTab.url) === key) return byTab;
  return items.find(i => normUrl(i.url) === key);
}

export function snapshot(it) {
  return { id: it.id, dub: it.dub || null, tracked: it.status !== 'deleted', title: it.title, watched: it.watched, current: it.current, total: it.total, status: it.status };
}

export async function onHello(msg, tab) {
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
export async function onProgress(msg, tab) {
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

// Finished a title: suggest the next unwatched entry of its franchise watch order (bell note
// with "Add to plans"). Entries already in any list are skipped.
export async function offerNext(id) {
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

// --- The watch page (3.0) ---
// Tsuzuki's own watch page (watch/watch.html?u=<title url>&ep=N) counts as a tab showing that
// title: same tab cache, auto-add on close, openTabId, resume and progress as a YummyAnime tab.
export const WATCH_PAGE = chrome.runtime.getURL('watch/watch.html');
export function tabTitleUrl(url) {
  if (url && url.startsWith(WATCH_PAGE)) {
    try { return new URL(url).searchParams.get('u') || url; } catch {}
  }
  return url;
}
export const watchUrl = (titleUrl, ep) => `${WATCH_PAGE}?u=${encodeURIComponent(titleUrl)}${ep ? `&ep=${ep}` : ''}`;
// Where "open" goes: the watch page for YummyAnime titles unless the user chose the site.
export function openUrlFor(it, settings) {
  if (settings.watchIn !== 'site' && yummySlug(it.url)) {
    const ep = resumeEpisode(it);
    return watchUrl(it.url, ep > 0 ? ep : 0);
  }
  return it.lastUrl || it.url;
}

// --- Tab events ---

// Rules for automatic adding (no clicks needed):
//  - a title is added only when its TAB IS CLOSED, and only the title that tab showed at that moment;
//  - moving to another page in the same tab (including the site's "random anime" button) adds nothing;
//  - a title that is already in the extension (any list, even "deleted") is never re-added or moved.

export function autoAdd(items, settings, progress, cached) {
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
  const url = tabTitleUrl(change.url || tab.url);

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

export async function reconcile() {
  const { settings } = await getState();
  const tabs = await chrome.tabs.query({});
  await saveTabCache({});
  for (const t of tabs) { const u = tabTitleUrl(t.url); if (isTitleUrl(u, settings)) await rememberTab({ ...t, url: u }, settings); }
  await mutate(async items => {
    for (const it of items) {
      if (!it.openTabId) continue;
      const t = tabs.find(x => x.id === it.openTabId);
      if (!t || normUrl(tabTitleUrl(t.url)) !== normUrl(it.url)) it.openTabId = null;
    }
  });
}

export async function openDashboard(msg = {}) {
  const base = chrome.runtime.getURL('dashboard/dashboard.html');
  const url = msg.id ? `${base}?view=all&id=${msg.id}` : msg.list ? `${base}?view=${msg.list}${msg.update ? '&update=1' : ''}` : base;
  const [tab] = await chrome.tabs.query({ url: base + '*' });
  if (tab) { await chrome.tabs.update(tab.id, { active: true, url }); await chrome.windows.update(tab.windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
}

// System notification for titles added when their tab was closed (the page is gone, so the
// on-page toast can't show). Quiet, disappears by itself; a click opens the title card.
export async function notifyAdded(added) {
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
export async function addFromLastSession() {
  const { tabCacheMirror = {} } = await chrome.storage.local.get('tabCacheMirror');
  // Skip tabs that are still open on the same page (extension reload/update, restored session).
  const open = new Map((await chrome.tabs.query({})).map(t => [String(t.id), normUrl(tabTitleUrl(t.url || ''))]));
  const entries = Object.entries(tabCacheMirror).filter(([id, c]) => open.get(id) !== normUrl(c.url)).map(([, c]) => c);
  if (!entries.length) return;
  const added = [];
  await mutate((items, settings, progress) => {
    for (const cached of entries) { const a = autoAdd(items, settings, progress, cached); if (a) added.push(a); }
  });
  await chrome.storage.local.set({ tabCacheMirror: {} });
  if (added.length) { flashAdded(); notifyAdded(added); }
}

export async function addUrl(url, title, status = 'watching') {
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

export const EDITABLE = ['title', 'status', 'total', 'note', 'poster', 'url', 'myRating', 'review', 'ratePromptDismissed', 'fav', 'adultMark', 'adultHintDismissed', 'dub'];

// --- Import from a YummyAnime list export ---
// entries: [{ yaId, title, status, fav, score }], status already mapped to ours by the dashboard.
// Titles are looked up by their YummyAnime id to get the page URL and metadata.
// Titles already in Tsuzuki keep their list; they only gain the heart and a missing score.

export async function importYummy(entries) {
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
      if (it.status === 'done' && it.total) setWatched(it, Array.from({ length: it.total }, (_, k) => k + 1), { log: false });
      items.push(it);
      res.added++;
    }
  });
  await chrome.storage.session.remove('importProgress');
  return res;
}
