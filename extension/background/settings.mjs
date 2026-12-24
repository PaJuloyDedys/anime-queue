// Settings in this browser and their copy in the account (anime_kv, key "settings"; 3.3).
// Before 3.3 they lived only in the browser: a reinstall lost the user's own sites.
import { DEFAULT_SETTINGS } from '../shared/store.mjs';
import { normalizeSettings, planSettings } from '../shared/settings.mjs';
import * as Sync from './sync.mjs';
import { mutate } from './state.mjs';
import { scheduleSync } from './account.mjs';
import { refreshIcon } from './toolbar.mjs';

const META = 'settingsMeta';   // { owner: user id, at: last change here, ms }

// One writer at a time, so two quick changes don't overwrite each other.
let queue = Promise.resolve();
const locked = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

async function read() {
  const { settings = {}, [META]: meta = null } = await chrome.storage.local.get(['settings', META]);
  return { settings: { ...DEFAULT_SETTINGS, ...settings }, meta };
}

async function write(prev, next, meta) {
  await chrome.storage.local.set({ settings: next, [META]: meta });
  refreshIcon();
  // re-mark 18+ titles after the site lists changed
  if (String(next.adultSites) !== String(prev.adultSites || []) || String(next.customSites) !== String(prev.customSites || [])) await mutate(() => {});
}

export const saveSettings = patch => locked(async () => {
  const { settings, meta } = await read();
  const next = normalizeSettings({ ...settings, ...patch });
  await write(settings, next, { owner: meta?.owner || '', at: Math.max(Date.now(), (meta?.at || 0) + 1) });
  if (await Sync.getSession()) scheduleSync();
  return { settings: next };
});

// The network stays outside the lock: a slow connection must not hold up a switch in Settings.
export async function syncSettings() {
  const me = (await Sync.getSession())?.user?.id;
  if (!me) return;
  const rows = await Sync.rest(`anime_kv?select=data,updated_at&key=eq.settings&user_id=eq.${me}`);
  const plan = await locked(async () => {
    const { settings, meta } = await read();
    const p = planSettings(settings, meta, rows?.[0] || null, me);
    if (p.settings) await write(settings, p.settings, p.meta);
    else await chrome.storage.local.set({ [META]: p.meta });
    return p;
  });
  // A failed push is repeated by the next sync: what is here stays newer than the account's copy.
  if (plan.push) {
    await Sync.rest('anime_kv?on_conflict=user_id,key', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { user_id: me, key: 'settings', data: plan.push, updated_at: plan.meta.at }
    });
  }
}
