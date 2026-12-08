// One-click update for unpacked installs (no Chrome Web Store).
//
// The user connects the extension's folder once (File System Access API; the handle is kept in
// IndexedDB). "Update" then downloads the published zip, writes its files into that folder,
// removes files the new version no longer has (only ones listed in the old files.json), and
// reloads the extension. Chrome asks to confirm folder access again once per browser session.
import { t } from '../shared/i18n.mjs';
import { send } from '../shared/store.mjs';
import { unzip } from '../shared/unzip.mjs';
import { fetchRetry } from '../background/sync.mjs';
import { SUPABASE } from '../shared/config.mjs';

const DB = 'tsuzuki-updater', STORE = 'handles', KEY = 'extDir';

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = () => rej(tx.error);
  });
}
export const savedFolder = () => idb('readonly', s => s.get(KEY)).catch(() => null);
const saveFolder = h => idb('readwrite', s => s.put(h, KEY));
export const forgetFolder = () => idb('readwrite', s => s.delete(KEY));

export const supported = () => typeof window.showDirectoryPicker === 'function';

async function readJson(dir, name) {
  try { return JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text()); } catch { return null; }
}

// Is this folder our extension? Same manifest key (pinned ID) or, without a key, our layout.
async function looksLikeUs(dir) {
  const m = await readJson(dir, 'manifest.json');
  const files = await readJson(dir, 'files.json');
  if (!m || !Array.isArray(files)) return false;
  const mine = chrome.runtime.getManifest();
  if (mine.key && m.key) return m.key === mine.key;
  const sw = x => String(x?.background?.service_worker || '').replace(/\.m?js$/, '');   // .js until 2.11, .mjs since 2.12
  return !!sw(m) && sw(m) === sw(mine);
}

async function granted(dir, ask) {
  const opts = { mode: 'readwrite' };
  if ((await dir.queryPermission(opts)) === 'granted') return true;
  return ask && (await dir.requestPermission(opts)) === 'granted';
}

// Ask the user for the folder (needs a click). Returns the handle or throws a friendly error.
export async function connectFolder() {
  if (!supported()) throw new Error(t('Цей браузер не дає доступу до папок. Онови Chrome.'));
  const dir = await window.showDirectoryPicker({ id: 'tsuzuki', mode: 'readwrite' });
  if (!(await looksLikeUs(dir))) throw new Error(t('У цій папці немає Tsuzuki. Обери папку, у якій лежить manifest.json розширення.'));
  await saveFolder(dir);
  return dir;
}

async function writeFile(root, path, data) {
  const parts = path.split('/');
  let dir = root;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
  await w.write(data);
  await w.close();
}
async function removeFile(root, path) {
  const parts = path.split('/');
  let dir = root;
  try {
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    await dir.removeEntry(parts.at(-1));
  } catch {}
}

// The whole update. onStep(text) reports progress. Must be called from a click.
export async function updateNow(url, version, onStep = () => {}) {
  let dir = await savedFolder();
  if (dir && !(await granted(dir, true))) throw new Error(t('Без доступу до папки оновити не вийде.'));
  if (!dir) dir = await connectFolder();
  if (!(await looksLikeUs(dir))) { await forgetFolder(); throw new Error(t('Папка змінилась. Підключи папку Tsuzuki ще раз.')); }

  // Only packages from our own releases bucket (written by the admin role only).
  if (!String(url).startsWith(`${SUPABASE.url}/storage/v1/object/public/releases/`)) throw new Error(t('Оновлення з чужого джерела відхилено.'));
  onStep(t('Завантажую {v}…', { v: version }));
  let r;
  try { r = await fetchRetry(url, { timeout: 90000 }); }
  catch (e) {
    throw new Error(t('Не вдалося завантажити оновлення: немає з’єднання з supabase.co. Увімкни VPN і натисни «Оновити» ще раз або завантаж zip вручну.'));
  }
  if (!r.ok) throw new Error(t('Не вдалося завантажити оновлення ({n})', { n: r.status }));
  const entries = (await unzip(await r.arrayBuffer()))
    .map(e => ({ ...e, name: e.name.replace(/^Tsuzuki\//, '') }))
    .filter(e => e.name && !e.name.startsWith('..') && !e.name.includes('/../'));
  const manifest = entries.find(e => e.name === 'manifest.json');
  if (!manifest) throw new Error(t('У пакеті немає manifest.json'));
  const newVersion = JSON.parse(new TextDecoder().decode(manifest.data)).version;
  const pkgKey = JSON.parse(new TextDecoder().decode(manifest.data)).key, myKey = chrome.runtime.getManifest().key;
  if (myKey && pkgKey !== myKey) throw new Error(t('Пакет не від Tsuzuki (інший ключ розширення). Оновлення відхилено.'));
  if (version && newVersion !== version) throw new Error(t('У пакеті версія {a}, а очікувалась {b}', { a: newVersion, b: version }));

  const oldFiles = (await readJson(dir, 'files.json')) || [];
  onStep(t('Записую файли…'));
  await send({ type: 'backup-now', reason: 'before-update' }).catch(() => {});
  // manifest last: if something fails midway, Chrome still loads a consistent old version
  const skipped = [];
  for (const e of entries.filter(e => e.name !== 'manifest.json')) {
    try { await writeFile(dir, e.name, e.data); }
    catch (err) {
      // Docs (CHANGELOG.md, OFL.txt) aren't needed to run: skip one Chrome refuses to write.
      if (/\.(md|txt)$/i.test(e.name)) { skipped.push(e.name); continue; }
      throw new Error(t('Не вдалося записати файл {f}: {m}', { f: e.name, m: err.message }));
    }
  }
  if (skipped.length) console.warn('update: skipped', skipped);
  const keep = new Set(entries.map(e => e.name));
  for (const f of oldFiles) if (!keep.has(f) && f !== 'manifest.json') await removeFile(dir, f);
  await writeFile(dir, 'manifest.json', manifest.data);

  onStep(t('Перезапускаю розширення…'));
  await chrome.storage.local.set({ reopenAfterUpdate: Date.now() });
  setTimeout(() => chrome.runtime.reload(), 400);
}
