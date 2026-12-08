// Releases without the Chrome Web Store.
//
// Publishing (admin only): the admin's own installed copy packs itself into a zip (file list in
// files.json), uploads it to the public "releases" bucket in Supabase Storage as
// tsuzuki-<version>.zip and tsuzuki-latest.zip, and writes a row to the releases table with the
// notes from release-notes.json. Every install checks that table and shows "new version + what
// changed" with a download link. After an update, the bundled notes are shown once.

import * as Sync from './sync.mjs';
import { t } from '../shared/i18n.mjs';

export const version = () => chrome.runtime.getManifest().version;

// Semver compare: 1 if a > b, -1 if a < b, 0 if equal.
export function cmp(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  return 0;
}

export async function bundledNotes() {
  try { return await (await fetch(chrome.runtime.getURL('release-notes.json'))).json(); } catch { return {}; }
}

// --- update check ---

export async function checkForUpdate() {
  let latest;
  try { latest = await Sync.latestRelease(); }
  catch (e) { await chrome.storage.local.set({ update: { ...(await getUpdate()), checkedAt: Date.now(), error: e.message } }); return getUpdate(); }
  const prev = await getUpdate();
  const update = { checkedAt: Date.now(), error: '', dismissed: prev.dismissed || '' };
  if (latest && cmp(latest.version, version()) > 0) {
    update.available = { version: latest.version, notes: latest.notes || {}, url: Sync.publicFileUrl(latest.file_path), at: latest.published_at };
  }
  if (latest) update.latest = latest.version;
  await chrome.storage.local.set({ update });
  return update;
}

export async function getUpdate() { return (await chrome.storage.local.get('update')).update || {}; }

export async function dismissUpdate(v) {
  await chrome.storage.local.set({ update: { ...(await getUpdate()), dismissed: v } });
}

// --- zip (store method, no compression: fonts and PNGs are already compressed) ---

const CRC = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tbl[n] = c >>> 0; }
  return tbl;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function zip(files) {               // files: [{ name, data: Uint8Array }]
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
    h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true); c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
    c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

export async function buildPackage() {
  const list = await (await fetch(chrome.runtime.getURL('files.json'))).json();
  const files = [];
  for (const path of list) {
    const r = await fetch(chrome.runtime.getURL(path));
    if (!r.ok) throw new Error(t('Файл не знайдено: {path}', { path }));
    files.push({ name: `Tsuzuki/${path}`, data: new Uint8Array(await r.arrayBuffer()) });
  }
  return zip(files);
}

export async function publish() {
  const v = version();
  const notes = (await bundledNotes())[v];
  if (!notes) throw new Error(t('Немає опису змін для {v} у release-notes.json', { v }));
  const bytes = await buildPackage();
  const path = `tsuzuki-${v}.zip`;
  await Sync.uploadRelease(path, bytes);
  await Sync.uploadRelease('tsuzuki-latest.zip', bytes);
  await Sync.saveRelease({ version: v, notes, file_path: path, size: bytes.length });
  await checkForUpdate();
  return { version: v, size: bytes.length, url: Sync.publicFileUrl(path), latestUrl: Sync.publicFileUrl('tsuzuki-latest.zip') };
}
