// Service worker entry: wires Chrome events to the modules (state, tabs, meta, account, admin, router).
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { dailyBackup, makeBackup, pollFriends, syncNow } from './account.mjs';
import { refreshMeta, yummySlug } from './meta.mjs';
import { mutate } from './state.mjs';
import { addFromLastSession, addFromTab, addUrl, injectIntoOpenTabs, openDashboard, reconcile } from './tabs.mjs';
import { refreshIcon, updateBadge } from './toolbar.mjs';
import './router.mjs';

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

// Periodic jobs. Created first on install/startup and re-checked on every service-worker wake,
// so a failing step (e.g. old data after a big version jump) can never leave them missing.
const ALARMS = { meta: 180, backup: 360, sync: 30, notes: 30, update: 30, rooms: 1 };   // rooms: invites to watch together
async function ensureAlarms(force = false) {
  for (const [name, periodInMinutes] of Object.entries(ALARMS)) {
    if (force || !(await chrome.alarms.get(name))) chrome.alarms.create(name, { periodInMinutes });
  }
}

// Runs one start-up step; a failure is logged and kept for diagnostics instead of stopping the rest.
async function step(name, fn) {
  try { await fn(); }
  catch (e) {
    console.warn('startup step failed:', name, e);
    const { bootErrors = [] } = await chrome.storage.local.get('bootErrors');
    await chrome.storage.local.set({ bootErrors: [...bootErrors, { step: name, error: String(e?.message || e), at: Date.now(), v: Release.version() }].slice(-10) });
  }
}

// Update check if the last one is stale (alarms can be lost; the check is cheap).
async function checkIfStale() {
  const u = await Release.getUpdate();
  if (Date.now() - (u.checkedAt || 0) > 35 * 60e3) Release.checkForUpdate().catch(() => {});
}

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  await step('whats-new', async () => {
    if (reason === 'update' && previousVersion && Release.cmp(Release.version(), previousVersion) > 0) {
      await chrome.storage.local.set({ whatsNew: { from: previousVersion, to: Release.version() } });
    }
  });
  await ensureAlarms(true);
  Release.checkForUpdate().catch(() => {});
  // Updated from the dashboard's "Update" button: bring the dashboard back (reload closed it).
  await step('reopen', async () => {
    const { reopenAfterUpdate } = await chrome.storage.local.get('reopenAfterUpdate');
    if (reopenAfterUpdate) {
      await chrome.storage.local.remove('reopenAfterUpdate');
      if (Date.now() - reopenAfterUpdate < 5 * 60e3) openDashboard();
    }
  });
  await step('lang', async () => {
    if (reason === 'update') {
      const { settings } = await chrome.storage.local.get('settings');
      if (settings && !settings.lang) await chrome.storage.local.set({ settings: { ...settings, lang: 'uk' } });
    }
    const st = await getState();
    setLang(st.settings.lang || 'en');
  });
  await step('menus', buildMenus);
  await step('backup', () => makeBackup('update'));   // snapshot before any migration runs
  await step('cleanup', cleanupLegacy);
  await step('last-session', addFromLastSession);
  await step('reconcile', reconcile);
  await step('inject', injectIntoOpenTabs);
  refreshIcon();
  refreshMeta();
  syncNow('install').catch(() => {});
  pollFriends();
});
chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarms(true);
  Release.checkForUpdate().catch(() => {});
  await step('last-session', addFromLastSession);
  await step('reconcile', reconcile);
  refreshIcon();
  dailyBackup();
  refreshMeta();
  syncNow('startup').catch(() => {});
});
ensureAlarms().catch(() => {});
checkIfStale().catch(() => {});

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

getState().then(s => { setLang(s.settings.lang || 'en'); updateBadge(s.items); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const next = ch.settings.newValue?.lang || 'en';
  if (next !== (ch.settings.oldValue?.lang || 'en')) { setLang(next); buildMenus(); getState().then(s => updateBadge(s.items)); }
});
