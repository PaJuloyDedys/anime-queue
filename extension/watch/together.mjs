// Watching together (3.1) on the watch page.
//
// A room keeps one playback state { playing, t, at } for one episode + dub. Every member's page
// applies it to its own player (seeking when it drifts by more than DRIFT seconds) and publishes
// what its own viewer does (play, pause, seek, another episode or dub). The room row in Supabase
// is the source of truth (`seq` grows with each change, `at` is the server clock); changes are
// pushed to the others over a Realtime broadcast channel, and the row is polled as a fallback
// (every 2 s while the websocket is down, otherwise every 6 s for members and the ready check).
//
// Only players that take commands (Kodik, Alloha, Aksor) can be synced; watch.mjs keeps the room on them.
// Ready barrier: when someone switches the episode, everyone's player has to start first (each
// shows its own pre-roll ad of a different length); the one who switched starts playback once
// all online members are ready, or anyone can start without the slow ones after a while.
import { send, esc } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';
import { SUPABASE } from '../shared/config.mjs';

const DRIFT = 2;              // seconds of difference before we seek
const WAIT_ALL = 25000;       // ms to wait for everyone's player before offering "start without"
const POLL_UP = 6000, POLL_DOWN = 2000;

let api = null;               // hooks from watch.mjs
let room = null;              // last room view from the server
let state = null, seq = -1;   // playback state we follow
let offset = 0;               // server clock - local clock, ms
let ch = null, pollTimer = 0, waitSince = 0;
let prevMembers = null;

const $ = id => document.getElementById(id);
const me = () => room?.me;
const serverNow = () => Date.now() + offset;
const dubKeyOf = d => d ? `${d.player}|${d.dubbing}` : '';
const readyKey = () => api.started() && api.episode() ? `${api.episode()}|${api.dubKey()}` : '';
const roomKey = () => `${room?.episode}|${dubKeyOf(room?.dub)}`;
const nameOf = id => (room?.members || []).find(m => m.id === id)?.name || t('Друг');
const req = msg => send(msg);

export const inRoom = () => !!room;
export const code = () => room?.id || '';

export function init(hooks) { api = hooks; }

// ---------- Realtime broadcast (Phoenix protocol over a plain WebSocket, no SDK) ----------

class Channel {
  constructor(topic, onMessage, onStatus) {
    Object.assign(this, { topic: `realtime:${topic}`, onMessage, onStatus, ref: 0, up: false, closed: false, tries: 0 });
  }
  url() {
    const base = SUPABASE.realtime || SUPABASE.url.replace(/^http/, 'ws') + '/realtime/v1/websocket';
    return `${base}?apikey=${encodeURIComponent(SUPABASE.key)}&vsn=1.0.0`;
  }
  push(event, payload, topic = this.topic) {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify({ topic, event, payload, ref: String(++this.ref), join_ref: this.joinRef }));
    return true;
  }
  connect() {
    if (this.closed) return;
    let ws;
    try { ws = this.ws = new WebSocket(this.url()); } catch { return this.retry(); }
    ws.onopen = () => {
      this.joinRef = String(++this.ref);
      ws.send(JSON.stringify({ topic: this.topic, event: 'phx_join', ref: this.joinRef, join_ref: this.joinRef,
        payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } } }));
      this.beat = setInterval(() => this.push('heartbeat', {}, 'phoenix'), 25000);
    };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.event === 'phx_reply' && m.ref === this.joinRef) {
        const ok = m.payload?.status === 'ok';
        this.up = ok; this.tries = ok ? 0 : this.tries;
        this.onStatus(ok);
        if (!ok) ws.close();
      } else if (m.event === 'broadcast' && m.topic === this.topic) this.onMessage(m.payload?.event, m.payload?.payload || {});
    };
    ws.onclose = () => { clearInterval(this.beat); const was = this.up; this.up = false; if (was) this.onStatus(false); this.retry(); };
    ws.onerror = () => {};
  }
  retry() {
    if (this.closed) return;
    const wait = [2000, 5000, 10000, 30000][Math.min(this.tries++, 3)];
    setTimeout(() => this.connect(), wait);
  }
  send(event, payload) { return this.up && this.push('broadcast', { type: 'broadcast', event, payload }); }
  close() { this.closed = true; clearInterval(this.beat); try { this.ws?.close(); } catch {} }
}

// ---------- entering and leaving ----------

export async function create() {
  if (!api.canSync()) throw new Error(t('Спільний перегляд працює з озвучками Kodik, Alloha й Aksor: обери одну з них.'));
  const info = api.info();
  const r = await req({ type: 'room-create', room: { url: info.url, title: info.title, poster: info.poster, episode: api.episode(), dub: api.dub() } });
  enter(r.room, false);
  // the room starts where I am now
  await publish({ playing: api.playing(), t: api.time(), action: 'start' });
  copyInvite(true);
}

export async function join(roomCode) {
  const r = await req({ type: 'room-join', code: roomCode });
  return r.room;
}

export function enter(view, follow = true) {
  room = view;
  offset = view.now - Date.now();
  history.replaceState(null, '', api.urlWithRoom(view.id));
  ch?.close();
  ch = new Channel(view.channel, onBroadcast, up => { renderNet(up); schedulePoll(); });
  ch.connect();
  if (follow) adopt(view, false);
  else { seq = view.seq; state = { playing: api.playing(), t: api.time(), at: serverNow(), by: view.me }; }
  schedulePoll();
  render();
  setTimeout(() => ch?.send('hello', { by: me() }), 1500);
}

export async function leave() {
  if (!room) return;
  const id = room.id;
  ch?.send('bye', { by: me() });
  ch?.close(); ch = null;
  clearTimeout(pollTimer);
  room = null; state = null; seq = -1; prevMembers = null;
  history.replaceState(null, '', api.urlWithRoom(''));
  render();
  await req({ type: 'room-leave', room: id }).catch(() => {});
}

// ---------- following the room ----------

function onBroadcast(event, p) {
  if (event === 'state') adopt({ ...room, state: p.state, seq: p.seq, episode: p.episode, dub: p.dub }, true);
  else if (event === 'hello' || event === 'bye' || event === 'ready') poll();
}

// A room view (from a poll, an RPC answer or a broadcast): follow it if it's newer.
function adopt(view, live) {
  if (view.members) { noteMembers(view.members); room = { ...room, ...view }; }
  else room = { ...room, ...view };
  if (view.seq <= seq) { renderMembers(); return; }
  const prev = state;
  seq = view.seq; state = view.state;
  if (live || prev) announce(state, prev);
  if (room.episode && (String(room.episode) !== String(api.episode()) || dubKeyOf(room.dub) !== api.dubKey())) {
    waitSince = Date.now();
    api.load(room.episode, dubKeyOf(room.dub));        // sync() runs again once the new player starts
  }
  sync();
  renderMembers();
}

function expected(s) { return Math.max(0, (+s.t || 0) + (s.playing ? Math.max(0, serverNow() - (+s.at || serverNow())) / 1000 : 0)); }

// Bring my player to the room's state.
export function sync() {
  if (!room || !state || !api.started() || readyKey() !== roomKey()) return;
  const want = expected(state);
  if (Math.abs(api.time() - want) > DRIFT) api.command('seek', want);
  if (!!state.playing !== api.playing()) api.command(state.playing ? 'play' : 'pause');
}

// What my viewer did in the player. Echoes of the commands sync() sent match the state and are ignored.
export function local(kind, time) {
  if (!room || !state || !api.started() || readyKey() !== roomKey()) return;
  if (kind === 'play' && state.playing) return;
  if (kind === 'pause' && !state.playing) return;
  if (kind === 'seek' && Math.abs(time - expected(state)) < DRIFT) return;
  publish({ playing: kind === 'seek' ? !!state.playing : kind === 'play', t: time, action: kind });
}

// My viewer picked another episode or dub: everyone follows, then waits for all players.
export function localEpisode(episode, dub) {
  if (!room) return;
  room.episode = String(episode); room.dub = dub;
  waitSince = Date.now();
  publish({ playing: false, t: 0, action: 'load' }, String(episode), dub);
}

async function publish(s, episode, dub) {
  if (!room) return;
  state = { ...s, at: serverNow(), by: me() };       // act right away, the server confirms
  try {
    const r = await req({ type: 'room-set', room: room.id, state: s, episode, dub });
    const v = r.room;
    offset = v.now - Date.now();
    if (v.seq > seq) { seq = v.seq; state = v.state; room = { ...room, ...v }; }
    ch?.send('state', { state: v.state, seq: v.seq, episode: v.episode, dub: v.dub });
    renderMembers();
  } catch (e) { api.toast(e.message || String(e)); }
}

// My player started (after its ad): tell the room right away.
export function ready() {
  if (!room) return;
  sync();
  poll().then(() => ch?.send('ready', { by: me() }));
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!room) return;
  pollTimer = setTimeout(() => poll(), ch?.up ? POLL_UP : POLL_DOWN);
}

let polling = false;
async function poll() {
  if (!room || polling) return schedulePoll();
  polling = true;
  try {
    const r = await req({ type: 'room-poll', room: room.id, ready: readyKey() });
    if (r.gone) { api.toast(r.message); polling = false; return leave(); }
    offset = r.room.now - Date.now();
    adopt(r.room, true);
    sync();
    barrier();
  } catch {
    // network trouble: keep the room, try again on the next poll
  } finally { polling = false; schedulePoll(); }
}

// After an episode switch: the one who switched starts playback when everyone online is ready.
function barrier() {
  const waiting = waitingFor();
  const box = $('roomWait');
  if (!state || state.playing || state.action !== 'load' || !waiting.length) { box.hidden = true; return start(); }
  box.hidden = false;
  $('roomWaitText').textContent = t('Чекаємо, поки завантажиться: {names}', { names: waiting.map(m => m.name || t('Друг')).join(', ') });
  $('roomStart').hidden = Date.now() - waitSince < WAIT_ALL;
}
function waitingFor() {
  return (room?.members || []).filter(m => m.online && m.id !== me() && m.ready !== roomKey());
}
function start() {
  if (state?.action === 'load' && !state.playing && state.by === me() && readyKey() === roomKey() && !waitingFor().length)
    publish({ playing: true, t: 0, action: 'play' });
}

// ---------- telling the viewer what happened ----------

function announce(s, prev) {
  if (!s || s.by === me() || !prev) return;
  const who = nameOf(s.by);
  const msg = { play: t('{who} запускає', { who }), pause: t('{who} ставить на паузу', { who }), seek: t('{who} перемотує', { who }),
    load: t('{who} вмикає серію {n}', { who, n: room.episode }), start: '' }[s.action];
  if (msg) api.toast(msg);
}

function noteMembers(list) {
  if (prevMembers) {
    const was = new Map(prevMembers.map(m => [m.id, m]));
    for (const m of list) if (m.id !== me() && (!was.has(m.id) || (!was.get(m.id).online && m.online))) api.toast(t('{who} приєднується', { who: m.name || t('Друг') }));
    for (const m of prevMembers) if (m.id !== me() && m.online && !list.find(x => x.id === m.id && x.online)) api.toast(t('{who} виходить', { who: m.name || t('Друг') }));
  }
  prevMembers = list;
}

// ---------- room card ----------

export function inviteText() {
  const link = chrome.runtime.getURL(`watch/watch.html?room=${room.id}`);
  return t('Дивимось разом у Tsuzuki: «{title}». Код кімнати {code}. Або встав у адресний рядок: {link}', { title: room.title || '', code: room.id, link });
}
async function copyInvite(quiet) {
  try { await navigator.clipboard.writeText(inviteText()); if (!quiet) api.toast(t('Запрошення скопійовано')); }
  catch { if (!quiet) api.toast(t('Не вдалося скопіювати')); }
}

function renderNet(up) {
  const el = $('roomNet');
  if (!el) return;
  el.hidden = !!up;
  el.textContent = t('Повільний режим: живе з’єднання недоступне, синхронізація раз на 2 с');
}

let friends = null;
async function loadFriends() {
  if (friends) return friends;
  try { friends = (await req({ type: 'friends' })).friends || []; } catch { friends = []; }
  return friends;
}

export function render() {
  const on = !!room;
  document.body.classList.toggle('in-room', on);
  $('roomCard').hidden = !on;
  $('together').setAttribute('aria-pressed', String(on));
  if (!on) { $('roomWait').hidden = true; return; }
  $('roomCode').textContent = room.id;
  renderMembers();
  loadFriends().then(list => {
    const sel = $('roomFriend');
    const inRoomIds = new Set((room?.members || []).map(m => m.id));
    const opts = list.filter(f => f.status === 'friend' && !inRoomIds.has(f.id));
    sel.innerHTML = `<option value="">${esc(t('Запросити друга…'))}</option>` + opts.map(f => `<option value="${esc(f.id)}">${esc(f.name || t('Друг'))}</option>`).join('');
    $('roomInviteRow').hidden = !opts.length;
  });
}

function renderMembers() {
  const box = $('roomMembers');
  if (!box || !room) return;
  box.innerHTML = (room.members || []).map(m => {
    const st = !m.online ? 'off' : m.ready === roomKey() ? 'ok' : 'wait';
    const tip = { off: t('Не на сторінці'), ok: t('Дивиться'), wait: t('Завантажує плеєр') }[st];
    return `<li class="m-${st}" title="${esc(tip)}"><i></i><span>${esc(m.name || t('Друг'))}${m.id === me() ? ` <small>${esc(t('ти'))}</small>` : ''}</span><small>${esc(tip)}</small></li>`;
  }).join('');
}

export function wireUi() {
  $('roomCopy').onclick = () => copyInvite(false);
  $('roomLeave').onclick = () => leave();
  $('roomStart').onclick = () => publish({ playing: true, t: 0, action: 'play' });
  $('roomFriend').onchange = async () => {
    const id = $('roomFriend').value;
    if (!id || !room) return;
    try { await req({ type: 'room-invite', room: room.id, friend: id }); api.toast(t('Запрошення надіслано')); }
    catch (e) { api.toast(e.message || String(e)); }
    $('roomFriend').value = '';
  };
}

// Drift check while playing, between polls.
setInterval(() => { if (room && state?.playing) sync(); }, 4000);
