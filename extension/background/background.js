// Service worker entry: wires Chrome events to the modules (state, tabs, meta, account, admin, router).
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.js';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.js';
import * as Sync from './sync.js';
import * as Notes from './notes.js';
import { t, setLang } from '../shared/i18n.js';
import { setToolbarIcon } from './icon.js';
import * as Release from './release.js';
import * as Friends from './friends.js';
import * as Perf from './perf.js';
import { dailyBackup, makeBackup, pollFriends, syncNow } from './account.js';
import { refreshMeta, yummySlug } from './meta.js';
import { mutate } from './state.js';
import { addFromLastSession, addFromTab, addUrl, injectIntoOpenTabs, openDashboard, reconcile } from './tabs.js';
import { refreshIcon, updateBadge } from './toolbar.js';
import './router.js';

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

getState().then(s => { setLang(s.settings.lang || 'en'); updateBadge(s.items); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.settings) return;
  const next = ch.settings.newValue?.lang || 'en';
  if (next !== (ch.settings.oldValue?.lang || 'en')) { setLang(next); buildMenus(); getState().then(s => updateBadge(s.items)); }
});
