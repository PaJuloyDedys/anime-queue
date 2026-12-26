// Supabase accounts and sync.
// Talks to Supabase REST directly, no SDK: Auth (/auth/v1) and PostgREST (/rest/v1).
//
// How sync works:
//  - every item has updatedAt (ms), set by background.js on any local change;
//  - push: send items changed since the last push, plus tombstones of purged ones;
//  - pull: fetch rows the server updated since the last pull (by server_updated_at);
//  - merge: newer updatedAt wins (last write wins); openTabId always stays local;
//  - the same title saved on two devices under different ids is folded into one.

import { SUPABASE } from '../shared/config.mjs';
import { normUrl } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';

const SES_KEY = 'syncSession';    // { access_token, refresh_token, expires_at, user: { id, email }, role }
const META_KEY = 'syncMeta';      // { lastPushAt, lastPullAt (ISO), lastSyncAt, lastError }

async function get(key) { return (await chrome.storage.local.get(key))[key]; }
async function set(key, value) { await chrome.storage.local.set({ [key]: value }); }

export const getSession = () => get(SES_KEY);
export const getSyncMeta = async () => (await get(META_KEY)) || { lastPushAt: 0, lastPullAt: '1970-01-01T00:00:00Z' };
export const setSyncMeta = async patch => set(META_KEY, { ...(await getSyncMeta()), ...patch });

// Publishable keys are not JWTs: send them only as `apikey`, and add Authorization only with a user token.
function headers(token) {
  const h = { apikey: SUPABASE.key, 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

const AUTH_ERRORS = {
  invalid_credentials: 'Невірна пошта або пароль',
  user_already_exists: 'Акаунт з такою поштою вже існує, спробуй увійти',
  email_exists: 'Акаунт з такою поштою вже існує, спробуй увійти',
  email_not_confirmed: 'Пошту не підтверджено. Перевір лист від Supabase',
  email_address_invalid: 'Перевір пошту й пароль',
  over_request_rate_limit: 'Забагато спроб. Зачекай кілька хвилин',
  weak_password: 'Пароль закороткий: щонайменше 6 символів',
  validation_failed: 'Перевір пошту й пароль',
  over_email_send_rate_limit: 'Забагато листів за годину, спробуй пізніше'
};

async function authCall(path, body) {
  let r;
  try { r = await fetch(`${SUPABASE.url}/auth/v1/${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw netError(e); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(AUTH_ERRORS[j.error_code] ? t(AUTH_ERRORS[j.error_code]) : (j.msg || j.error_description || j.message || t('Помилка входу ({n})', { n: r.status })));
  return j;
}

async function saveSession(j) {
  const prev = await getSession();
  const s = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000,
    user: { id: j.user?.id || prev?.user?.id, email: j.user?.email || prev?.user?.email },
    role: prev?.role || 'user'
  };
  await set(SES_KEY, s);
  return s;
}

export async function signUp(email, password) {
  const j = await authCall('signup', { email, password });
  if (!j.access_token) return { needsConfirm: true };
  await saveSession(j);
  await loadRole();
  return { ok: true };
}

export async function signIn(email, password) {
  await saveSession(await authCall('token?grant_type=password', { email, password }));
  await loadRole();
  return { ok: true };
}

// Continue a remembered account from its refresh token (account switching, no password).
export async function resumeSession(refresh_token) {
  await saveSession(await authCall('token?grant_type=refresh_token', { refresh_token }));
  await loadRole();
  return getSession();
}

// Drop the session on this device without revoking it on the server (the account stays
// remembered for switching back).
export async function detachSession() {
  await chrome.storage.local.remove([SES_KEY, META_KEY]);
}

export async function signOut() {
  const s = await getSession();
  if (s) fetch(`${SUPABASE.url}/auth/v1/logout`, { method: 'POST', headers: headers(s.access_token) }).catch(() => {});
  // Local data stays; the next sign-in uploads it again.
  await chrome.storage.local.remove([SES_KEY, META_KEY]);
}

async function token() {
  let s = await getSession();
  if (!s) throw new Error(t('Потрібно увійти'));
  if (Date.now() > s.expires_at - 60000) {
    try {
      s = await saveSession(await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
    } catch (e) {
      if (e.network) throw e;   // offline or blocked: keep the session, try again later
      await chrome.storage.local.remove(SES_KEY);
      throw new Error(t('Сесія завершилась, увійди ще раз'));
    }
  }
  return s.access_token;
}

// "Failed to fetch" / timeouts mean the network didn't let us reach Supabase at all.
export const NET_ERROR = 'Немає з’єднання з сервером акаунтів (supabase.co). Перевір інтернет; якщо провайдер блокує сайт, допоможе VPN.';
function netError(e) {
  const err = new Error(t(NET_ERROR) + ` (${e.name === 'TimeoutError' ? 'timeout' : e.message})`);
  err.network = true;
  return err;
}

export async function rest(path, { method = 'GET', body, prefer } = {}) {
  const h = headers(await token());
  if (prefer) h.Prefer = prefer;
  // Reads and upserts are safe to repeat: on a dropped connection try twice more before giving up.
  const retry = method === 'GET' || method === 'PATCH' || /merge-duplicates|ignore-duplicates/.test(prefer || '') || /^rpc\/(my_|list_|friend_)/.test(path);
  let r;
  for (let attempt = 0; ; attempt++) {
    try {
      r = await fetch(`${SUPABASE.url}/rest/v1/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
      break;
    } catch (e) {
      if (!retry || attempt >= 2) throw netError(e);
      await new Promise(res => setTimeout(res, 1200 * (attempt + 1)));
    }
  }
  if (!r.ok) throw new Error(t('Сервер відповів {n}:', { n: r.status }) + ' ' + (await r.text()).slice(0, 160));
  const txt = await r.text();
  return txt ? JSON.parse(txt) : null;
}

// Postgres functions (security definer, they check auth.uid() themselves).
const RPC_ERRORS = {
  friend_code_not_found: 'Користувача з таким кодом не знайдено',
  own_friend_code: 'Це твій власний код',
  'not a friend': 'Ця людина ще не у твоїх друзях',
  'not a member': 'Ти не в цьому списку'
};
export async function rpc(name, args = {}) {
  try { return await rest(`rpc/${name}`, { method: 'POST', body: args }); }
  catch (e) {
    const code = Object.keys(RPC_ERRORS).find(k => e.message.includes(k));
    throw code ? new Error(t(RPC_ERRORS[code])) : e;
  }
}

// --- releases (Supabase Storage + releases table) ---

// Public read: works signed out, so a friend's install can check for updates.
// GET with a timeout and two retries; network failures become err.network with a clear message.
export async function fetchRetry(url, { headers: h, timeout = 20000, tries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await fetch(url, { headers: h, cache: 'no-store', signal: AbortSignal.timeout(timeout) }); }
    catch (e) {
      if (attempt >= tries - 1) throw netError(e);
      await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
}

export async function latestRelease() {
  const r = await fetchRetry(`${SUPABASE.url}/rest/v1/releases?select=version,notes,file_path,published_at&order=published_at.desc&limit=1`, { headers: headers() });
  if (!r.ok) throw new Error(t('Сервер відповів {n}:', { n: r.status }) + ' ' + (await r.text()).slice(0, 120));
  return (await r.json())[0] || null;
}

export const publicFileUrl = path => `${SUPABASE.url}/storage/v1/object/public/releases/${path}`;

// Admin only: storage and table policies check is_admin() on the server.
export async function uploadRelease(path, bytes) {
  const h = headers(await token());
  h['Content-Type'] = 'application/zip';
  h['x-upsert'] = 'true';
  h['Cache-Control'] = 'max-age=60';
  const r = await fetch(`${SUPABASE.url}/storage/v1/object/releases/${path}`, { method: 'POST', headers: h, body: bytes });
  if (!r.ok) throw new Error(t('Не вдалося завантажити файл ({n}):', { n: r.status }) + ' ' + (await r.text()).slice(0, 160));
}

export async function saveRelease(row) {
  await rest('releases?on_conflict=version', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates,return=minimal' });
}

export async function loadRole() {
  const s = await getSession();
  if (!s?.user?.id) return null;
  const rows = await rest(`profiles?select=role&id=eq.${s.user.id}`);
  s.role = rows?.[0]?.role || 'user';
  await set(SES_KEY, s);
  return s.role;
}

// --- admin ---

export async function listUsers() {
  const users = await rest('profiles?select=id,email,display_name,role,created_at&order=created_at.asc');
  const rows = await rest('anime_items?select=user_id,deleted');
  const counts = {};
  for (const r of rows || []) if (!r.deleted) counts[r.user_id] = (counts[r.user_id] || 0) + 1;
  return users.map(u => ({ ...u, items: counts[u.id] || 0 }));
}

export async function setRole(id, role) {
  await rest(`profiles?id=eq.${id}`, { method: 'PATCH', body: { role }, prefer: 'return=minimal' });
}

// --- merge (pure function, easy to test) ---
// Returns the new item list, how many items changed, and ids that were folded into
// another id and should be tombstoned on the server.

export function mergeRemote(localItems, tombstones, rows) {
  const items = localItems.map(i => ({ ...i }));
  const byId = new Map(items.map(i => [i.id, i]));
  let changed = 0;
  const retired = [];
  const retiredSet = new Set();
  for (const row of rows) {
    if (retiredSet.has(row.id)) continue;                         // folded into another id in this pass
    const local = byId.get(row.id);
    if (row.deleted) {
      if (local && (local.updatedAt || 0) <= row.updated_at) {
        items.splice(items.indexOf(local), 1);
        byId.delete(row.id);
        changed++;
      }
      continue;
    }
    if ((tombstones[row.id] || 0) >= row.updated_at) continue;    // we purged it later
    if (!local && row.data?.url) {
      // The same title saved on two devices under different ids. Every device keeps the
      // alphabetically smaller id, so all of them converge on the same record.
      const twin = items.find(i => i.id !== row.id && normUrl(i.url) === normUrl(row.data.url));
      if (twin) {
        const keep = twin.id < row.id ? twin.id : row.id;
        const drop = keep === twin.id ? row.id : twin.id;
        const watched = [...new Set([...(twin.watched || []), ...(row.data.watched || [])])].sort((a, b) => a - b);
        const newer = (twin.updatedAt || 0) > row.updated_at ? { ...twin } : row.data;
        byId.delete(twin.id);
        Object.assign(twin, row.data, newer, {
          id: keep, watched, episode: watched.length ? watched[watched.length - 1] : 0,
          updatedAt: Date.now(), openTabId: twin.openTabId // fresh stamp: the merged record is pushed next sync
        });
        byId.set(keep, twin);
        retired.push(drop);
        retiredSet.add(drop);
        changed++;
        continue;
      }
    }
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
  return { items, changed, retired };
}

// --- one sync cycle ---
// applyRemote(fn) must apply changes WITHOUT bumping updatedAt (otherwise devices would ping-pong the same data).

export async function syncOnce({ getLocal, applyRemote }) {
  const meta = await getSyncMeta();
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
  // Always filter by our own id: RLS lets an admin read every user's rows, and those must
  // never be merged into the admin's own list.
  const me = (await getSession())?.user?.id;
  if (!me) throw new Error(t('Потрібно увійти'));
  let pulled = 0, lastPullAt = meta.lastPullAt;
  for (;;) {
    const page = await rest(`anime_items?select=id,data,updated_at,deleted,server_updated_at&user_id=eq.${me}&server_updated_at=gt.${encodeURIComponent(lastPullAt)}&order=server_updated_at.asc&limit=500`);
    if (!page.length) break;
    await applyRemote((localItems, localTombstones) => mergeRemote(localItems, localTombstones, page));
    pulled += page.length;
    lastPullAt = page[page.length - 1].server_updated_at;
    if (page.length < 500) break;
  }

  await setSyncMeta({ lastPushAt: startedAt, lastPullAt, lastSyncAt: Date.now(), lastError: '' });
  return { pushed: rows.length, pulled };
}
