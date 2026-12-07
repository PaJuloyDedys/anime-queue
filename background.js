import { getState, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate } from './store.js';
import { isAnimeUrl, isTitleUrl, ANIME_MATCHES } from './sites.js';

// Скільки секунд вкладка з тайтлом має бути відкрита, щоб після закриття потрапити в список.
// Захищає від випадкових кліків.
const AUTO_ADD_MIN_MS = 20 * 1000;

// Усі зміни даних ідуть через одну чергу, щоб popup, дашборд, сайт і події вкладок не перезаписували одне одного.
let queue = Promise.resolve();
function mutate(fn) {
  const p = queue.then(async () => {
    const s = await getState();
    const out = await fn(s.items, s.settings, s.progress);
    await chrome.storage.local.set({ items: s.items, progress: s.progress });
    updateBadge(s.items);
    return out;
  });
  queue = p.catch(e => console.error(e));
  return p;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function updateBadge(items) {
  const n = items.filter(i => i.status === 'watching').length;
  chrome.action.setBadgeText({ text: n ? String(n) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#3442c4' });
}

function cleanTitle(s) {
  if (!s) return '';
  let t = s.replace(/\s+/g, ' ').trim();
  t = t.replace(/\s*(смотреть|дивитися|watch)(\s.*)?$/i, '');
  t = t.split(/\s[|—–-]\s/)[0];
  return t.trim();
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

// Повернути з «Видалених», якщо тайтл знову з'явився.
function undelete(it) {
  if (it.status !== 'deleted') return;
  it.status = 'watching';
  it.deletedAt = 0;
}

// Якщо сайт уже відстежувався до додавання в список — переносимо збережений прогрес.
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
    return {}; // немає доступу до сторінки
  }
}

// --- Кеш відкритих вкладок з тайтлами: після закриття вкладки Chrome уже не каже, що в ній було ---

async function getTabCache() {
  const { tabCache = {} } = await chrome.storage.session.get('tabCache');
  return tabCache;
}
let cacheQueue = Promise.resolve();
function editTabCache(fn) {
  cacheQueue = cacheQueue.then(async () => {
    const c = await getTabCache();
    const out = await fn(c);
    await chrome.storage.session.set({ tabCache: c });
    return out;
  }).catch(e => console.error(e));
  return cacheQueue;
}

async function rememberTab(tab, settings) {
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

// Додати/оновити запис із вкладки. close=true — одразу закрити вкладку.
async function addFromTab(tab, close) {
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
      undelete(it);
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
  return res;
}

// Закрити вкладки, не закриваючи вікно повністю.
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

// Ховає вкладки з тайтлами на аніме-сайтах (головні сторінки й каталоги не чіпає).
async function parkAll() {
  const { settings } = await getState();
  const tabs = await chrome.tabs.query({});
  const target = tabs.filter(t => isTitleUrl(t.url, settings));
  let n = 0;
  for (const t of target) {
    const r = await addFromTab(t, false);
    if (!r.skipped) n++;
  }
  await mutate(items => {
    const ids = new Set(target.map(t => t.id));
    for (const it of items) if (ids.has(it.openTabId)) { it.openTabId = null; it.lastClosedAt = Date.now(); }
  });
  await editTabCache(c => { for (const t of target) delete c[t.id]; });
  await safeCloseTabs(target.map(t => t.id));
  return { count: n };
}

// Вкладки, відкриті з розширення: на них сайт сам перемкне на потрібну серію.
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
    if (!it) throw new Error('Запис не знайдено');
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

// --- Прогрес серій із сайту (content.js) ---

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

async function onProgress(msg, tab) {
  return mutate((items, _s, progress) => {
    const it = findForTab(items, tab.id, msg.url);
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
    target.at = Date.now();
    if (it) {
      it.episodeAt = Date.now();
      it.lastUrl = msg.url;
      if (it.total && it.watched.length >= it.total && it.status === 'watching') it.status = 'done';
      return snapshot(it);
    }
    // Тримаємо прогрес максимум для 300 тайтлів поза списком.
    const keys = Object.keys(progress);
    if (keys.length > 300) {
      keys.sort((a, b) => (progress[a].at || 0) - (progress[b].at || 0)).slice(0, keys.length - 300).forEach(k => delete progress[k]);
    }
    return { tracked: false, watched: target.watched, current: target.current, total: target.total };
  });
}

// --- Події вкладок ---

chrome.tabs.onRemoved.addListener(async tabId => {
  let cached = null;
  await editTabCache(c => { cached = c[tabId]; delete c[tabId]; });
  mutate((items, settings, progress) => {
    const now = Date.now();
    const tracked = items.find(i => i.openTabId === tabId);
    if (tracked) {
      // тайтл уже в списку — просто «повертається на полицю»
      tracked.openTabId = null;
      tracked.lastClosedAt = now;
      return;
    }
    // Закрив вкладку з тайтлом, якого ще нема в списку, — додаємо в «Дивлюсь».
    if (!cached || !isTitleUrl(cached.url, settings) || now - cached.since < AUTO_ADD_MIN_MS) return;
    const key = normUrl(cached.url);
    const ex = items.find(i => normUrl(i.url) === key);
    if (ex) {
      undelete(ex);
      ex.lastClosedAt = now;
      ex.lastUrl = cached.url;
      if (!ex.poster && cached.poster) ex.poster = cached.poster;
      return;
    }
    const it = newItem({
      title: cached.title || titleFromUrl(cached.url), url: cached.url, lastUrl: cached.url,
      poster: cached.poster || '', favicon: cached.favicon || '', lastClosedAt: now, autoAdded: true
    });
    absorbProgress(it, progress);
    items.unshift(it);
  });
});

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (!change.url && change.status !== 'complete') return;
  const { settings } = await getState();
  const url = change.url || tab.url;
  if (change.status === 'complete' || (change.url && isTitleUrl(url, settings))) rememberTab({ ...tab, url }, settings);
  else if (change.url) editTabCache(c => { delete c[tabId]; });

  mutate(items => {
    const tracked = items.find(i => i.openTabId === tabId);
    if (tracked) {
      if (normUrl(url) === normUrl(tracked.url)) { tracked.lastUrl = url; return; }
      // гуляє тим самим сайтом без переходу на інший тайтл — вкладка ще «його»
      if (hostOf(url) === hostOf(tracked.url) && !isTitleUrl(url, settings)) return;
      tracked.openTabId = null;
      tracked.lastClosedAt = Date.now();
    }
    if (change.status === 'complete' && isAnimeUrl(url, settings)) {
      // відкрив тайтл зі списку вручну — теж відстежуємо
      const key = normUrl(url);
      const it = items.find(i => !i.openTabId && i.status !== 'deleted' && (normUrl(i.url) === key || normUrl(i.lastUrl) === key));
      if (it) { it.openTabId = tabId; it.lastOpenedAt = Date.now(); it.lastUrl = url; }
    }
  });
});

async function reconcile() {
  const { settings } = await getState();
  const tabs = await chrome.tabs.query({});
  await chrome.storage.session.set({ tabCache: {} });
  for (const t of tabs) if (isTitleUrl(t.url, settings)) await rememberTab(t, settings);
  await mutate(async items => {
    for (const it of items) {
      if (!it.openTabId) continue;
      const t = tabs.find(x => x.id === it.openTabId);
      if (!t || normUrl(t.url) !== normUrl(it.url)) it.openTabId = null;
    }
  });
}

// --- Меню, гарячі клавіші, повідомлення ---

function buildMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'park-page', title: 'Сховати вкладку в аніме-чергу', contexts: ['page'], documentUrlPatterns: ANIME_MATCHES });
    chrome.contextMenus.create({ id: 'add-page', title: 'Зберегти в аніме-чергу (не закривати)', contexts: ['page'], documentUrlPatterns: ANIME_MATCHES });
    chrome.contextMenus.create({ id: 'add-link', title: 'Додати в «В планах»', contexts: ['link'], targetUrlPatterns: ANIME_MATCHES });
  });
}

chrome.runtime.onInstalled.addListener(() => { buildMenus(); reconcile(); });
chrome.runtime.onStartup.addListener(reconcile);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'park-page') addFromTab(tab, true);
  if (info.menuItemId === 'add-page') addFromTab(tab, false);
  if (info.menuItemId === 'add-link') addUrl(info.linkUrl, info.selectionText || '', 'planned');
});

chrome.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'park-tab') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) addFromTab(tab, true); // на не-аніме сайтах нічого не робить
});

async function addUrl(url, title, status = 'watching') {
  if (!/^https?:/i.test(url || '')) throw new Error('Потрібне посилання http(s)');
  return mutate((items, _s, progress) => {
    const key = normUrl(url);
    const ex = items.find(i => normUrl(i.url) === key);
    if (ex && ex.status !== 'deleted') return { item: ex, existed: true };
    if (ex) { ex.status = STATUSES[status] ? status : 'watching'; ex.deletedAt = 0; return { item: ex }; }
    const it = newItem({ title: cleanTitle(title) || titleFromUrl(url), url, lastUrl: url, status: STATUSES[status] ? status : 'watching' });
    absorbProgress(it, progress);
    items.unshift(it);
    return { item: it };
  });
}

const EDITABLE = ['title', 'status', 'total', 'note', 'poster', 'url'];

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
    case 'update': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      for (const k of EDITABLE) if (k in msg.patch) it[k] = msg.patch[k];
      if ('total' in msg.patch) it.total = Math.max(0, Number(it.total) || 0);
      if ('url' in msg.patch) it.lastUrl = it.url;
      if ('watched' in msg.patch) setWatched(it, msg.patch.watched);
      if ('status' in msg.patch) { it.statusAt = Date.now(); if (it.status !== 'deleted') it.deletedAt = 0; }
      return { item: it };
    });
    // «Видалити» = перенести у «Видалені». Звідти тайтл можна повернути.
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
    // Остаточне видалення — тільки з дашборду, з підтвердженням.
    case 'purge-deleted': return mutate(items => {
      const before = items.length;
      for (let i = items.length - 1; i >= 0; i--) if (items[i].status === 'deleted') items.splice(i, 1);
      return { removed: before - items.length };
    });
    case 'import': return mutate(items => {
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
          episodeAt: raw.episodeAt || 0, deletedAt: raw.deletedAt || 0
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
      await chrome.storage.local.set({ settings: next });
      return { settings: next };
    }
    case 'open-dashboard': {
      const base = chrome.runtime.getURL('dashboard.html');
      const url = msg.list ? `${base}?list=${msg.list}` : base;
      const [t] = await chrome.tabs.query({ url: base + '*' });
      if (t) { await chrome.tabs.update(t.id, { active: true, url }); await chrome.windows.update(t.windowId, { focused: true }); }
      else await chrome.tabs.create({ url });
      return {};
    }
    default: throw new Error('Невідома дія: ' + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(r => sendResponse(r || {}), e => sendResponse({ error: String(e.message || e) }));
  return true;
});

getState().then(s => updateBadge(s.items));
