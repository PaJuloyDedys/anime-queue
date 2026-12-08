// Watching together (3.1): room calls for the watch page and room invites for the bell.
// The watch page owns the live part (Realtime websocket, player sync); the background only makes
// the authenticated Supabase calls, because the session and its token refresh live here.
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { getState } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';
import { refreshIcon } from './toolbar.mjs';

const ERRORS = {
  room_not_found: 'Кімнату не знайдено: перевір код або попроси нове запрошення',
  room_full: 'У кімнаті вже 8 людей',
  'not a room member': 'Ти вже не в цій кімнаті',
  'not signed in': 'Спільний перегляд працює з акаунтом: увійди в налаштуваннях'
};
async function call(name, args) {
  if (!(await Sync.getSession())) throw new Error(t(ERRORS['not signed in']));
  try { return await Sync.rpc(name, args); }
  catch (e) {
    const code = Object.keys(ERRORS).find(k => String(e.message).includes(k));
    if (!code) throw e;
    const err = new Error(t(ERRORS[code]));
    err.code = code;
    throw err;
  }
}

export const create = ({ url, title, poster, episode, dub }) =>
  call('room_create', { title_url: url, title: title || null, poster: poster || null, episode: episode ? String(episode) : null, dub: dub || null });
export const join = code => call('room_join', { room: String(code || '').trim().toUpperCase() });
export const poll = (room, ready) => call('room_poll', { room, ready: ready || null });
export const set = (room, state, episode, dub) => call('room_set', { room, state, episode: episode ? String(episode) : null, dub: dub || null });
export const leave = room => call('room_leave', { room });
export const invite = (room, friend) => call('room_invite', { room, friend });

// Invites → bell notes (checked every minute while signed in; one small request).
export async function pollInvites() {
  if (!(await Sync.getSession())) return;
  let rows;
  try { rows = await Sync.rpc('my_room_invites'); } catch { return; }
  const fresh = (rows || []).map(r => ({
    kind: 'room', itemId: 'room:' + r.id, roomId: r.room_id, who: r.from_name || '?',
    title: r.title || '', poster: r.poster || '', url: r.title_url, ep: r.episode || ''
  }));
  if (!fresh.length) return;
  const known = new Set((await Notes.getNotes()).filter(n => n.kind === 'room').map(n => n.itemId));
  const add = fresh.filter(f => !known.has(f.itemId));
  if (!add.length) return;
  const { items, settings } = await getState();
  if (await Notes.addNotes(add, items)) refreshIcon({ animate: true });
  // An invite is only useful right now, so (unlike the rest of the bell) it also gets a system
  // notification; a click joins the room. Settings → Lists can turn it off (`notifyRooms`).
  if (settings.notifyRooms === false) return;
  for (const f of add.slice(0, 3)) {
    chrome.notifications?.create('room:' + f.roomId, {
      type: 'basic', iconUrl: chrome.runtime.getURL('assets/icons/128.png'), priority: 2, requireInteraction: true,
      title: t('{who} кличе дивитися разом', { who: f.who }),
      message: f.ep ? `${f.title} · ${t('Серія {n}', { n: f.ep })}` : f.title,
      buttons: [{ title: t('Приєднатися') }, { title: t('Не зараз') }]
    }).catch?.(() => {});
  }
}

async function answerNote(roomId, join) {
  chrome.notifications.clear('room:' + roomId);
  const n = (await Notes.getNotes()).find(x => x.kind === 'room' && x.roomId === roomId && !x.handled);
  if (n) await Notes.updateNote(n.id, join ? { dismissed: true, handled: true } : { seen: true });
  if (join) chrome.tabs.create({ url: chrome.runtime.getURL(`watch/watch.html?room=${encodeURIComponent(roomId)}`) });
  refreshIcon();
}
chrome.notifications?.onClicked.addListener(id => { if (id.startsWith('room:')) answerNote(id.slice(5), true); });
chrome.notifications?.onButtonClicked.addListener((id, i) => { if (id.startsWith('room:')) answerNote(id.slice(5), i === 0); });

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'rooms') pollInvites(); });
