// Notifications ("bell"): quiet, in-extension only, no system pop-ups.
//
// Kinds:
//   episode  - a new episode aired for a title you watch or paused; disappears by itself once you
//              have watched up to the latest aired episode (no "mark as read" that makes you forget)
//   season   - something new appeared in the franchise watch order (sequel, special, movie)
//   finished - an ongoing title finished airing
//   recommend - a friend recommended a title (with an optional message)
//   shared   - a friend added a title to a shared list
// Actions: open / add to plans, "remind tomorrow" (snooze), dismiss.
// The toolbar icon shows a small bell while there is anything active, and wiggles once when
// something new arrives.

import { newEpisodes, normUrl } from '../shared/store.mjs';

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
      kind: 'episode', itemId: item.id, ep: to, from, to
    });
  }

  if (prev.order?.length && next.order?.length && item.status !== 'planned') {
    const known = new Set(prev.order.map(o => o.url));
    const origin = (() => { try { return new URL(item.url).origin; } catch { return ''; } })();
    for (const o of next.order) {
      if (known.has(o.url)) continue;
      const url = `${origin}/catalog/item/${o.url}`;
      if (items.some(i => normUrl(i.url) === normUrl(url))) continue;
      out.push({ kind: 'season', itemId: item.id, url, newTitle: o.title });
    }
  }

  if (following && prev.status === 'ongoing' && next.status === 'released') {
    out.push({ kind: 'finished', itemId: item.id, count: next.count || next.aired });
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
    // room invites expire with the room (3 h) or once answered
    if (n.kind === 'room') return !n.dismissed && !n.handled && Date.now() - n.at < 3 * 3600e3;
    if (n.kind === 'recommend' || n.kind === 'shared') {
      if (n.dismissed && Date.now() - n.at > 30 * DAY) return false;
      // already in my lists: nothing left to do
      return !items.some(i => normUrl(i.url) === normUrl(n.url) && i.status !== 'deleted') || n.kind === 'recommend' && !n.dismissed && !n.handled;
    }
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

// ---------- bell state for the toolbar icon (drawn by icon.js) ----------

export async function bellState() {
  const active = (await getNotes()).filter(isActive);
  return { bell: active.length > 0, dot: active.some(x => !x.seen) };
}
