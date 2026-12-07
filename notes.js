// Notifications ("bell"): quiet, in-extension only, no system pop-ups.
//
// Kinds:
//   episode  - a new episode aired for a title you watch or paused; disappears by itself once you
//              have watched up to the latest aired episode (no "mark as read" that makes you forget)
//   season   - something new appeared in the franchise watch order (sequel, special, movie)
//   finished - an ongoing title finished airing
// Actions: open / add to plans, "remind tomorrow" (snooze), dismiss.
// The toolbar icon shows a small bell while there is anything active, and wiggles once when
// something new arrives.

import { newEpisodes, normUrl } from './store.js';

const KEY = 'notes';
const DAY = 24 * 3600 * 1000;

export async function getNotes() {
  return (await chrome.storage.local.get(KEY))[KEY] || [];
}
async function saveNotes(notes) {
  await chrome.storage.local.set({ [KEY]: notes });
}

export const isActive = n => !n.dismissed && (n.snoozeUntil || 0) <= Date.now();

const uid = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Compare old and new API metadata of one item and create notifications.
// Called by background.js right after fresh metadata is applied.
export function diffMeta(item, prev, next, items) {
  const out = [];
  if (!prev || !next || ['deleted', 'dropped'].includes(item.status)) return out;
  const following = ['watching', 'paused'].includes(item.status);

  if (following && next.aired > (prev.aired || 0) && newEpisodes(item) > 0) {
    const from = (prev.aired || 0) + 1, to = next.aired;
    out.push({
      kind: 'episode', itemId: item.id, ep: to,
      text: from === to ? `Вийшла ${to} серія` : `Вийшли серії ${from}–${to}`
    });
  }

  if (prev.order?.length && next.order?.length && item.status !== 'planned') {
    const known = new Set(prev.order.map(o => o.url));
    const origin = (() => { try { return new URL(item.url).origin; } catch { return ''; } })();
    for (const o of next.order) {
      if (known.has(o.url)) continue;
      const url = `${origin}/catalog/item/${o.url}`;
      if (items.some(i => normUrl(i.url) === normUrl(url))) continue;
      out.push({ kind: 'season', itemId: item.id, url, newTitle: o.title, text: `У франшизі з'явилось: ${o.title}` });
    }
  }

  if (following && prev.status === 'ongoing' && next.status === 'released') {
    out.push({ kind: 'finished', itemId: item.id, text: `Вийшов повністю: ${next.count || next.aired} серій` });
  }
  return out;
}

// Merge newly detected notifications; one "episode" note per title is updated in place.
export async function addNotes(fresh, items) {
  if (!fresh.length) return 0;
  const notes = await getNotes();
  let added = 0;
  for (const f of fresh) {
    const it = items.find(i => i.id === f.itemId);
    const base = { title: it?.title || '', poster: it?.poster || '', at: Date.now(), seen: false, dismissed: false, snoozeUntil: 0 };
    const same = notes.find(n => n.kind === f.kind && n.itemId === f.itemId && (f.kind !== 'season' || n.url === f.url));
    if (same) {
      if (f.kind === 'episode' && same.ep === f.ep && !same.dismissed) continue;
      Object.assign(same, base, f);
    } else {
      notes.unshift({ id: uid(), ...base, ...f });
    }
    added++;
  }
  notes.length = Math.min(notes.length, 60);
  await saveNotes(notes);
  return added;
}

// Drop notes that resolved themselves (episode watched, title gone, sequel added).
export async function resolveNotes(items) {
  const notes = await getNotes();
  const keep = notes.filter(n => {
    const it = items.find(i => i.id === n.itemId);
    if (!it || it.status === 'deleted') return false;
    if (n.kind === 'episode') return newEpisodes(it) > 0 && ['watching', 'paused'].includes(it.status);
    if (n.kind === 'season') return !items.some(i => normUrl(i.url) === normUrl(n.url) && i.status !== 'deleted');
    return !(n.dismissed && Date.now() - n.at > 30 * DAY);
  });
  if (keep.length !== notes.length) await saveNotes(keep);
  return keep;
}

export async function updateNote(id, patch) {
  const notes = await getNotes();
  const n = notes.find(x => x.id === id);
  if (n) Object.assign(n, patch);
  await saveNotes(notes);
  return n;
}

export async function markAllSeen() {
  const notes = await getNotes();
  let changed = false;
  for (const n of notes) if (isActive(n) && !n.seen) { n.seen = true; changed = true; }
  if (changed) await saveNotes(notes);
}

// Snooze until tomorrow 10:00 local time.
export function tomorrowMorning() {
  const d = new Date(Date.now() + DAY);
  d.setHours(10, 0, 0, 0);
  return d.getTime();
}

// ---------- toolbar icon with a bell ----------

let baseBitmaps = null;
async function bases() {
  if (baseBitmaps) return baseBitmaps;
  const load = async s => createImageBitmap(await (await fetch(chrome.runtime.getURL(`icons/${s}.png`))).blob());
  baseBitmaps = { 16: await load(16), 32: await load(32) };
  return baseBitmaps;
}

function drawBell(ctx, s, angle, dot) {
  // small white disc in the top-right corner with a bell inside
  const r = s * 0.3, cx = s - r - s * 0.02, cy = r + s * 0.02;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.translate(cx, cy - r * 0.45);
  ctx.rotate(angle);
  ctx.fillStyle = '#2f2f2f';
  const w = r * 1.05, h = r * 1.05;
  ctx.beginPath();
  ctx.moveTo(-w / 2, h * 0.75);
  ctx.quadraticCurveTo(-w / 2, 0, 0, 0);
  ctx.quadraticCurveTo(w / 2, 0, w / 2, h * 0.75);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(0, h * 0.95, r * 0.16, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (dot) {
    ctx.fillStyle = '#e8484d';
    ctx.beginPath(); ctx.arc(cx + r * 0.62, cy - r * 0.62, r * 0.34, 0, Math.PI * 2); ctx.fill();
  }
}

async function frame(angle, bell, dot) {
  const b = await bases();
  const imageData = {};
  for (const s of [16, 32]) {
    const c = new OffscreenCanvas(s, s);
    const ctx = c.getContext('2d');
    ctx.drawImage(b[s], 0, 0, s, s);
    if (bell) drawBell(ctx, s, angle, dot);
    imageData[s] = ctx.getImageData(0, 0, s, s);
  }
  return imageData;
}

let lastIconState = '';
export async function updateIcon({ animate = false } = {}) {
  try {
    const active = (await getNotes()).filter(isActive);
    const bell = active.length > 0;
    const dot = active.some(n => !n.seen);
    const state = `${bell}|${dot}`;
    if (!animate && state === lastIconState) return;
    lastIconState = state;
    if (!bell) { await chrome.action.setIcon({ path: { 16: 'icons/16.png', 32: 'icons/32.png' } }); return; }
    if (animate) {
      for (const a of [0.45, -0.45, 0.32, -0.32, 0.18, -0.18, 0]) {
        await chrome.action.setIcon({ imageData: await frame(a, true, dot) });
        await new Promise(r => setTimeout(r, 110));
      }
    }
    await chrome.action.setIcon({ imageData: await frame(0, true, dot) });
  } catch (e) { console.warn('icon', e); }
}
