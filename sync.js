// Supabase sync (foundation, not yet enabled in the UI).
// Talks to Supabase REST directly, no SDK: Auth (/auth/v1) and PostgREST (/rest/v1).
//
// How it works:
//  - every item has updatedAt (ms), set by background.js on any change;
//  - push: send items changed since the last push, plus tombstones of purged ones;
//  - pull: fetch rows the server updated since the last pull (by server_updated_at);
//  - merge: newer updatedAt wins (last write wins); openTabId always stays local.

const CFG_KEY = 'syncConfig';     // { url, anonKey }
const SES_KEY = 'syncSession';    // { access_token, refresh_token, expires_at, user: { id, email } }
const META_KEY = 'syncMeta';      // { lastPushAt, lastPullAt (ISO) }

async function get(key) { return (await chrome.storage.local.get(key))[key]; }
async function set(key, value) { await chrome.storage.local.set({ [key]: value }); }

export async function getConfig() { return get(CFG_KEY); }
export async function setConfig({ url, anonKey }) {
  await set(CFG_KEY, { url: String(url).replace(/\/+$/, ''), anonKey: String(anonKey).trim() });
}
export async function getSession() { return get(SES_KEY); }

function headers(cfg, token) {
  return {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${token || cfg.anonKey}`,
    'Content-Type': 'application/json'
  };
}

async function authCall(path, body) {
  const cfg = await getConfig();
  if (!cfg?.url) throw new Error('Синхронізацію не налаштовано');
  const r = await fetch(`${cfg.url}/auth/v1/${path}`, { method: 'POST', headers: headers(cfg), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Auth ${r.status}`);
  return j;
}

async function saveSession(j) {
  const s = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000,
    user: { id: j.user?.id, email: j.user?.email }
  };
  await set(SES_KEY, s);
  return s;
}

export async function signUp(email, password) {
  const j = await authCall('signup', { email, password });
  return j.access_token ? saveSession(j) : { needsConfirm: true };
}
export async function signIn(email, password) {
  return saveSession(await authCall('token?grant_type=password', { email, password }));
}
export async function signOut() {
  await chrome.storage.local.remove([SES_KEY, META_KEY]);
}

async function token() {
  let s = await getSession();
  if (!s) throw new Error('Потрібно увійти');
  if (Date.now() > s.expires_at - 60000) {
    s = await saveSession(await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
  }
  return s.access_token;
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const cfg = await getConfig();
  const h = headers(cfg, await token());
  if (prefer) h.Prefer = prefer;
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`REST ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}

// --- merge (pure function, easy to test) ---

export function mergeRemote(localItems, tombstones, rows) {
  const items = localItems.map(i => ({ ...i }));
  const byId = new Map(items.map(i => [i.id, i]));
  let changed = 0;
  for (const row of rows) {
    const local = byId.get(row.id);
    if (row.deleted) {
      if (local && (local.updatedAt || 0) <= row.updated_at) {
        items.splice(items.indexOf(local), 1);
        byId.delete(row.id);
        changed++;
      }
      continue;
    }
    if ((tombstones[row.id] || 0) >= row.updated_at) continue; // we purged it later
    if (!local) {
      const it = { ...row.data, id: row.id, updatedAt: row.updated_at, openTabId: null };
      items.push(it);
      byId.set(it.id, it);
      changed++;
    } else if (row.updated_at > (local.updatedAt || 0)) {
      Object.assign(local, row.data, { id: row.id, updatedAt: row.updated_at, openTabId: local.openTabId });
      changed++;
    }
  }
  return { items, changed };
}

// --- one sync cycle ---
// applyRemote(fn) must apply changes WITHOUT bumping updatedAt (otherwise devices would ping-pong the same data).

export async function syncOnce({ getLocal, applyRemote }) {
  const meta = (await get(META_KEY)) || { lastPushAt: 0, lastPullAt: '1970-01-01T00:00:00Z' };
  const { items, tombstones = {} } = await getLocal();

  // push
  const startedAt = Date.now();
  const dirty = items.filter(i => (i.updatedAt || 0) > meta.lastPushAt);
  const rows = dirty.map(({ openTabId, ...data }) => ({ id: data.id, data, updated_at: data.updatedAt || startedAt, deleted: false }));
  for (const [id, at] of Object.entries(tombstones)) if (at > meta.lastPushAt) rows.push({ id, data: {}, updated_at: at, deleted: true });
  for (let i = 0; i < rows.length; i += 200) {
    await rest('anime_items?on_conflict=user_id,id', { method: 'POST', body: rows.slice(i, i + 200), prefer: 'resolution=merge-duplicates,return=minimal' });
  }

  // pull
  let pulled = 0, lastPullAt = meta.lastPullAt;
  for (;;) {
    const page = await rest(`anime_items?select=id,data,updated_at,deleted,server_updated_at&server_updated_at=gt.${encodeURIComponent(lastPullAt)}&order=server_updated_at.asc&limit=500`);
    if (!page.length) break;
    await applyRemote((localItems, localTombstones) => mergeRemote(localItems, localTombstones, page));
    pulled += page.length;
    lastPullAt = page[page.length - 1].server_updated_at;
    if (page.length < 500) break;
  }

  await set(META_KEY, { lastPushAt: startedAt, lastPullAt });
  return { pushed: rows.length, pulled };
}
