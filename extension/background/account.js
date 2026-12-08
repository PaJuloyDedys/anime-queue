// Account, sync, backups and the update banner status.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.js';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.js';
import * as Sync from './sync.js';
import * as Notes from './notes.js';
import { t, setLang } from '../shared/i18n.js';
import { setToolbarIcon } from './icon.js';
import * as Release from './release.js';
import * as Friends from './friends.js';
import * as Perf from './perf.js';
import { reportPerf, role } from './admin.js';
import { mutate } from './state.js';
import { saveTabCache } from './tabs.js';
import { refreshIcon } from './toolbar.js';

// --- Account and sync (Supabase) ---

export let syncing = null, syncTimer = 0;

export async function syncNow(reason = 'manual') {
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
export function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow('change').catch(() => {}), 15000);
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sync') { syncNow('alarm').catch(() => {}); pollFriends(); reportPerf().catch(() => {}); } });

export async function pollFriends() {
  try {
    const fresh = await Friends.poll();
    if (fresh.length && await Notes.addNotes(fresh, (await getState()).items)) refreshIcon({ animate: true });
  } catch {}
}


// Empties this browser's copy of the list WITHOUT creating tombstones,
// so nothing is deleted in the account on the next sync.
export async function wipeLocal({ keepBackups = true } = {}) {
  await mutate((items, _s, progress) => {
    items.length = 0;
    for (const k of Object.keys(progress)) delete progress[k];
  }, { remote: true });
  await chrome.storage.local.set({ tombstones: {} });
  if (!keepBackups) await chrome.storage.local.remove('backups');
  await chrome.storage.session.set({ resumeTabs: {} });
  await saveTabCache({});
}

export async function accountStatus() {
  const s = await Sync.getSession();
  const meta = await Sync.getSyncMeta();
  const { items } = await getState();
  return {
    signedIn: !!s, email: s?.user?.email || '', userId: s?.user?.id || '', role: s?.role || '', lastSyncAt: meta.lastSyncAt || 0,
    lastError: meta.lastError || '', busy: !!syncing, localCount: items.filter(i => i.status !== 'deleted').length
  };
}

// --- Automatic backups: a daily snapshot plus one before every risky operation; the last 10 are kept ---

export const BACKUP_KEEP = 10;

export async function makeBackup(reason = 'auto') {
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

export async function dailyBackup() {
  const { backups = [] } = await chrome.storage.local.get('backups');
  if (!backups.length || Date.now() - backups[0].at > 20 * 3600 * 1000) await makeBackup('auto');
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'backup') dailyBackup(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'update') Release.checkForUpdate().catch(() => {}); });

// Update banner data for popup and dashboard: a newer published version (not dismissed),
// and the "what's new" card shown once after this install was updated.
export async function updateStatus() {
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
