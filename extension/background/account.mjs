// Account, sync, backups and the update banner status.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { reportPerf, role } from './admin.mjs';
import { syncSettings } from './settings.mjs';
import { mutate } from './state.mjs';
import { saveTabCache } from './tabs.mjs';
import { refreshIcon } from './toolbar.mjs';

// --- Account and sync (Supabase) ---

export let syncing = null, syncTimer = 0;

export async function syncNow(reason = 'manual') {
  if (!(await Sync.getSession())) return { signedOut: true };
  if (syncing) return syncing;
  const t0 = performance.now();
  syncing = (async () => {
    try {
      // Settings first: the sites decide which titles are 18+. If they fail, the list still syncs.
      const bad = await syncSettings().then(() => null, e => e);
      const r = await Sync.syncOnce({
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
      if (bad) throw bad;
      return r;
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
    // Never name a field `error` here: send() in the pages treats `error` as a failed request, which
    // hid the banner for good after one failed check (2.3 → 2.7.1 friend's install, fixed in 2.9.1).
    current: Release.version(), latest: update.latest || '', checkedAt: update.checkedAt || 0, checkError: update.error || '',
    available, dismissed: update.dismissed || '',
    whatsNew: whatsNew ? { ...whatsNew, notes: notes[whatsNew.to] || null } : null,
    localNotes: notes[Release.version()] || null
  };
}

// --- Remembered accounts: switch without typing the password ---
// savedAccounts: [{ id, email, role, refresh_token, savedAt }]. A refresh token rotates every time
// the session refreshes, so the active account's entry is refreshed from the live session right
// before switching away. Tokens live in chrome.storage.local, like the active session.

const ACC_KEY = 'savedAccounts';
export async function savedAccounts() { return (await chrome.storage.local.get(ACC_KEY))[ACC_KEY] || []; }
async function putAccounts(list) { await chrome.storage.local.set({ [ACC_KEY]: list }); }

export async function rememberCurrent() {
  const s = await Sync.getSession();
  if (!s?.refresh_token) return;
  const list = (await savedAccounts()).filter(a => a.id !== s.user.id);
  list.unshift({ id: s.user.id, email: s.user.email, role: s.role || 'user', refresh_token: s.refresh_token, savedAt: Date.now() });
  await putAccounts(list.slice(0, 6));
}

export async function forgetAccount(id) {
  await putAccounts((await savedAccounts()).filter(a => a.id !== id));
}

export async function listAccounts() {
  const s = await Sync.getSession();
  return (await savedAccounts()).map(({ refresh_token, ...a }) => ({ ...a, current: a.id === s?.user?.id }));
}

export async function switchAccount(id, { force = false } = {}) {
  const target = (await savedAccounts()).find(a => a.id === id);
  if (!target) throw new Error(t('Цей акаунт не збережено на пристрої'));
  const cur = await Sync.getSession();
  if (cur?.user?.id === id) return accountStatus();
  if (cur) {
    let synced = true, error = '';
    try { await syncNow('switch'); } catch (e) { synced = false; error = String(e.message || e); }
    if (!synced && !force) return { needsForce: true, syncError: error };
    await makeBackup('before-switch');
    await rememberCurrent();               // keep the newest refresh token to come back later
    await wipeLocal();
    await Sync.detachSession();
  }
  try {
    await Sync.resumeSession(target.refresh_token);
  } catch (e) {
    if (!e.network) await forgetAccount(id);
    throw new Error(e.network ? e.message : t('Не вдалося перемкнутися: увійди в {email} ще раз із паролем.', { email: target.email }));
  }
  await rememberCurrent();
  await Sync.setSyncMeta({ lastPushAt: 0, lastPullAt: '1970-01-01T00:00:00Z' });
  chrome.alarms.create('sync', { periodInMinutes: 30 });
  const r = await syncNow('switch');
  return { ...r, ...(await accountStatus()) };
}

// "Sign in to another account": park the current one (synced + remembered), show the sign-in form.
export async function parkAccount({ force = false } = {}) {
  const cur = await Sync.getSession();
  if (!cur) return accountStatus();
  let synced = true, error = '';
  try { await syncNow('park'); } catch (e) { synced = false; error = String(e.message || e); }
  if (!synced && !force) return { needsForce: true, syncError: error };
  await makeBackup('before-switch');
  await rememberCurrent();
  await wipeLocal();
  await Sync.detachSession();
  return accountStatus();
}

// Keep a remembered account's role label current after the admin changes it.
export async function setSavedRole(id, role) {
  const list = await savedAccounts();
  const x = list.find(a => a.id === id);
  if (x) { x.role = role; await putAccounts(list); }
}
