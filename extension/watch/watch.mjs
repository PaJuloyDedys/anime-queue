// Watch page (3.0): plays a title inside Tsuzuki with the players YummyAnime publishes for it
// (/api/anime/{id}/videos → iframe_url per episode and dub).
//
// For the rest of the extension this tab is the title's tab (background/tabs.mjs maps
// watch.html?u=<title url> to the title URL): it says hello and reports progress exactly like
// content.mjs on YummyAnime, so auto-add (rule 1), episode marks, the bell and "To the tab" work
// the same whichever way the user watches.
//
// Kodik, Alloha and Aksor post their state and accept commands (WATCH-3.0.md); CVH only plays,
// so with it episodes are marked by hand.
import { getState, send, normUrl, esc, STATUSES } from '../shared/store.mjs';
import { applyTheme, startSeason, stopSeason, resolveSeason } from '../shared/theme.mjs';
import { t, setLang, getLang, translateDom, locale, plural } from '../shared/i18n.mjs';
import { YUMMY_HOST } from '../shared/sites.mjs';
import * as T from './together.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let titleUrl = params.get('u') || '';
const roomParam = params.get('room') || '';
const abs = u => (u || '').startsWith('//') ? 'https:' + u : u;
const WATCH_SHARE = 0.85;           // same rule as on YummyAnime

// Players that talk to us: how to recognise them and how to send them commands. In order of
// preference: with equally many episodes, the first one's dub is the default.
// ownSkip: the player shows its own "skip opening" button in the same corner, so ours stays hidden.
const PLAYERS = [
  { name: 'kodik', test: /kodik/i, ownSkip: true, cmd: (m, s) => ({ key: 'kodik_player_api', value: m === 'seek' ? { method: 'seek', seconds: s } : { method: m } }) },
  // Alloha talks in JSON strings, tells its duration only when asked.
  { name: 'alloha', test: /alloha/i, ownSkip: true, cmd: (m, s) => JSON.stringify(m === 'seek' ? { api: 'seek', value: s } : { api: m }) },
  { name: 'aksor', test: /aksor/i, cmd: (m, s) => m === 'seek' ? { key: 'player_seek', value: s } : { key: `player_${m}` } },
];
const playerOf = v => PLAYERS.find(p => p.test.test(v.data.player) || p.test.test(v.iframe_url)) || null;

let item = null;            // hello snapshot: { id, tracked, watched, dub, total }
let videos = [], list = [], dubKey = '', current = null, frame = null, anime = null, titleName = '';
let time = 0, duration = 0, markedEp = null, endingFired = false;
let shownSeen = null, shownEp = null;   // what renderEps drew last: newly seen/current buttons animate
let season = null;                      // falling particles, paused in theater mode
let playing = false, started = false, tick = null;   // local player state (watching together, keys)
let pauseTimer = 0, startTimer = 0, askedAt = 0, pausedAt = -1e4;   // Alloha: a pause not yet believed, auto-start, last duration request, our last pause

// Restart a one-shot CSS animation class on an element.
function flash(el, cls) { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

const keyOf = v => `${v.data.player}|${v.data.dubbing}`;
const epNum = v => parseFloat(v.number);

function stage(html) { $('stage').innerHTML = `<div class="msg">${html}</div>`; frame = null; }
function call(msg) { return send({ ...msg, url: titleUrl }).catch(() => null); }

function yummyOf(url) {
  try {
    const u = new URL(url), m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return YUMMY_HOST.test(u.hostname) && m ? { origin: u.origin, slug: m[1] } : null;
  } catch { return null; }
}

// ---------- episodes and dubs ----------

function renderDubs() {
  const groups = new Map();
  for (const v of videos) groups.set(keyOf(v), (groups.get(keyOf(v)) || 0) + 1);
  const rank = k => { const i = PLAYERS.findIndex(p => p.test.test(k.split('|')[0])); return i < 0 ? PLAYERS.length : i; };
  const live = k => rank(k) < PLAYERS.length;
  const keys = [...groups.keys()].sort((a, b) => (live(b) - live(a)) || groups.get(b) - groups.get(a) || rank(a) - rank(b));
  if (!dubKey) {
    const saved = item?.dub && keys.find(k => k === `${item.dub.player}|${item.dub.dubbing}`);
    dubKey = saved || keys[0];
  }
  const btn = k => {
    const [p, d] = k.split('|');
    return `<button data-dub="${esc(k)}" aria-pressed="${k === dubKey}"><span>${esc(d.replace(/^Озвучка /, ''))}</span><small>${esc(p.replace(/^Плеер /, ''))} · ${groups.get(k)}</small></button>`;
  };
  const a = keys.filter(live), b = keys.filter(k => !live(k));
  $('dubs').innerHTML = a.map(btn).join('') + (b.length ? `<div class="sep">${t('Без автовідмітки серій')}</div>` + b.map(btn).join('') : '');
  const on = $('dubs').querySelector('[aria-pressed="true"]');      // the chosen dub may be far down the list
  if (on) $('dubs').scrollTop += on.getBoundingClientRect().top - $('dubs').getBoundingClientRect().top - 40;
}

function renderEps() {
  list = videos.filter(v => keyOf(v) === dubKey).sort((a, b) => epNum(a) - epNum(b));
  const seen = new Set(item?.watched || []);
  const cls = v => {
    const n = epNum(v), c = [];
    if (seen.has(n)) c.push('seen');
    if (seen.has(n) && shownSeen && !shownSeen.has(n)) c.push('pop');            // just marked
    if (current && v.number === current.number && shownEp !== null && shownEp !== current.number) c.push('now');
    return c.join(' ');
  };
  $('eps').innerHTML = list.map(v => `<button data-ep="${v.number}" class="${cls(v)}" aria-current="${!!current && v.number === current.number}">${v.number}</button>`).join('');
  if (current && shownEp !== current.number) flash(document.querySelector('.eplab'), 'swap');
  shownSeen = seen; shownEp = current ? current.number : shownEp;
  const n = current ? epNum(current) : 0;
  $('epLabel').textContent = current ? t('Серія {n}', { n: current.number }) + (list.length ? ` / ${list.at(-1).number}` : '') : '';
  $('epDub').textContent = current ? [current.data.dubbing.replace(/^Озвучка /, ''), current.data.player.replace(/^Плеер /, ''), current.duration ? `${Math.round(current.duration / 60)} ${t('хв')}` : ''].filter(Boolean).join(' · ') : '';
  renderSide();
  $('markEp').setAttribute('aria-pressed', String(seen.has(n)));
  const i = current ? list.findIndex(v => v.number === current.number) : -1;
  $('prevEp').disabled = i <= 0;
  $('nextEp').disabled = i < 0 || i >= list.length - 1;
  $('hint').hidden = !current || !!playerOf(current);
  $('hint').textContent = t('Цей плеєр не повідомляє, що серію переглянуто: відміть її кнопкою «✓ Переглянуто». Для автовідмітки обери озвучку з Kodik, Alloha або Aksor.');
}

function pickEpisode(want) {
  const seen = new Set(item?.watched || []);
  return list.find(v => String(v.number) === String(want))
    || list.find(v => !seen.has(epNum(v)))
    || list.at(-1);
}

// ---------- side panel and title info ----------

function renderSide() {
  const watched = item?.watched || [];
  const total = totalEpisodes();
  const st = item?.tracked ? item.status : '';
  $('status').innerHTML = (st ? '' : `<option value="" selected>${t('Ще не в списку')}</option>`) +
    Object.entries(STATUSES).filter(([k]) => k !== 'deleted').map(([k, v]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${esc(v)}</option>`).join('');
  $('progBar').style.width = total ? `${Math.min(100, watched.length / total * 100)}%` : '0';
  $('progText').textContent = total ? t('{a} з {b}', { a: watched.length, b: total }) : String(watched.length);
}

function renderAbout() {
  if (!anime) return;
  const year = anime.year || '', type = anime.type?.shortname || anime.type?.name || '';
  const rating = anime.rating?.average ? `★ ${(+anime.rating.average).toFixed(1)}` : '';
  const eps = anime.episodes?.count ? `${anime.episodes.count} ${t('сер.')}` : '';
  const poster = anime.poster?.medium || anime.poster?.big || anime.poster?.small || '';
  $('title').textContent = titleName;
  $('meta').textContent = [year, type, eps, rating, anime.anime_status?.title || ''].filter(Boolean).join(' · ');
  $('genres').innerHTML = (anime.genres || []).slice(0, 8).map(g => `<span>${esc(g.title)}</span>`).join('');
  const d = (anime.description || '').trim();
  $('desc').textContent = d;
  $('desc').classList.toggle('clamp', d.length > 260);
  $('descMore').hidden = d.length <= 260;
  $('about').hidden = false;
  if (poster) { $('poster').src = abs(poster); $('poster').hidden = false; ambient(abs(anime.poster?.big || poster)); }
  $('sideTitle').textContent = titleName;
  $('sideSub').textContent = [year, type, rating].filter(Boolean).join(' · ');
  const next = anime.episodes?.next_date;
  if (anime.anime_status?.alias === 'ongoing' && next) {
    const at = new Date(next * (next < 1e12 ? 1000 : 1));
    $('nextAir').textContent = t('Наступна серія: {d}', { d: at.toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) });
    $('nextAir').hidden = false;
  }
}
// The franchise in watch order: where each title is in my lists, a click opens it here.
function renderFranchise(items, origin) {
  const order = (anime?.viewing_order || []).filter(o => o.anime_url && o.title);
  if (order.length < 2) return;
  const mine = new Map(items.map(i => [normUrl(i.url), i]));
  $('fran').innerHTML = order.map(o => {
    const url = `${origin}/catalog/item/${o.anime_url}`, it = mine.get(normUrl(url)), here = o.anime_id === anime.anime_id;
    const poster = abs(o.poster?.small || o.poster?.medium || '');
    const st = it && it.status !== 'deleted' ? STATUSES[it.status] : '';
    const sub = [o.type?.shortname || o.type?.name, o.year || '', st && `${it.status === 'done' ? '✓ ' : ''}${st}`].filter(Boolean).join(' · ');
    const q = new URLSearchParams({ u: url, t: o.title, p: poster });
    return `<a href="watch.html?${esc(q.toString())}" ${here ? 'aria-current="true"' : ''} title="${esc(o.title)}">${poster ? `<img src="${esc(poster)}" alt="" loading="lazy">` : ''}<span>${esc(o.title)}<small>${esc(sub)}</small></span></a>`;
  }).join('');
  $('franCard').hidden = false;
  const on = $('fran').querySelector('[aria-current]');
  if (on) $('fran').scrollTop += on.getBoundingClientRect().top - $('fran').getBoundingClientRect().top - 60;
}
$('fran').onclick = e => {
  const a = e.target.closest('a');
  if (!a) return;
  if (a.hasAttribute('aria-current')) e.preventDefault();
  else if (T.inRoom()) { e.preventDefault(); window.open(a.href, '_blank'); }      // don't walk out of the room
};

// Ambient light: the poster, blurred, glows behind the player and fills the page margins.
function ambient(src) {
  const img = new Image();
  img.onload = () => {
    const url = `url("${src.replace(/"/g, '%22')}")`;
    for (const id of ['ambient', 'glow']) { $(id).style.backgroundImage = url; $(id).classList.add('on'); }
  };
  img.src = src;
}
$('descMore').onclick = () => { const c = $('desc').classList.toggle('clamp'); $('descMore').textContent = c ? t('Більше') : t('Менше'); };

$('status').onchange = async () => {
  const status = $('status').value;
  if (!status) return;
  if (item?.tracked && item.id) await send({ type: 'update', id: item.id, patch: { status } }).catch(() => {});
  else {
    await send({ type: 'add-url', url: titleUrl, title: titleName, status }).catch(() => {});
    item = { ...(item || {}), ...(await call({ type: 'hello', title: titleName })) };
  }
  if (item) { item.status = status; item.tracked = true; }
  renderSide();
  flash($('listCard'), 'saved');
};

const totalEpisodes = () => item?.total || (list.length ? epNum(list.at(-1)) : 0);

// The player's own full screen must end before its frame is removed: Chrome can leave the next
// player's full-screen request hanging forever (its button toggles, nothing happens).
function play(v, fromRoom = false) {
  if (!v) return;
  if (frame && document.fullscreenElement === frame) {
    let done = false;
    const go = () => { if (done) return; done = true; clearTimeout(t0); document.removeEventListener('fullscreenchange', go); play(v, fromRoom); };
    const t0 = setTimeout(go, 600);
    document.addEventListener('fullscreenchange', go);
    document.exitFullscreen().catch(go);
    return;
  }
  if (!fromRoom && T.inRoom() && current && (v.number !== current.number || keyOf(v) !== keyOf(current))) {
    if (!playerOf(v)) return toast(t('Спільний перегляд працює з озвучками Kodik, Alloha й Aksor: обери одну з них.'));
    const [player, dubbing] = keyOf(v).split('|');
    T.localEpisode(v.number, { player, dubbing });
  }
  current = v; time = 0; duration = 0; markedEp = null; endingFired = false;
  playing = false; started = false; tick = null;
  clearTimeout(pauseTimer); clearTimeout(startTimer); pauseTimer = 0; askedAt = 0;
  cancelNext(); $('skipOp').hidden = true;
  // If the viewer was in the player (clicked it, used its keys), give the new player the focus back:
  // otherwise F/space land on this page and seem to do nothing.
  const hadFocus = !!frame && document.activeElement === frame;
  const goOn = !!frame && playerOf(v)?.name === 'alloha';    // not the first player here: start by itself
  $('stage').innerHTML = `<iframe src="${abs(v.iframe_url)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="origin"></iframe>`;
  frame = $('stage').querySelector('iframe');
  $('screen').dataset.player = playerOf(v)?.name || '';
  frame.addEventListener('load', () => { frame?.classList.add('ready'); if (hadFocus) frame?.focus(); if (goOn) autoStart(); }, { once: true });
  history.replaceState(null, '', pageUrl(T.code()));
  renderEps();
  call({ type: 'progress', episode: epNum(v), total: totalEpisodes() });
}

// Alloha ignores commands until its video is set up: repeat "play" until it runs.
function autoStart(tries = 8) {
  clearTimeout(startTimer);
  if (started || !tries) return;
  command('play');
  startTimer = setTimeout(autoStart, 1000, tries - 1);
}

// ---------- progress (same messages as content.mjs) ----------

async function mark(ep, watched = true) {
  const r = await call({ type: 'progress', episode: ep, total: totalEpisodes(), [watched ? 'watched' : 'unwatched']: ep });
  if (!item) item = {};
  if (Array.isArray(r?.watched)) item.watched = r.watched;
  else item.watched = watched ? [...new Set([...(item.watched || []), ep])] : (item.watched || []).filter(n => n !== ep);
  if (r?.id) { item.id = r.id; item.tracked = r.tracked !== false; if (r.status) item.status = r.status; }
  renderEps();
}

function onTime() {
  if (!current) return;
  const ep = epNum(current), sk = current.skips || {};
  // Skip opening: shown while the opening plays (players that accept commands only).
  const op = sk.opening;
  $('skipOp').hidden = !(op && playerOf(current) && !playerOf(current).ownSkip && time >= op.time && time < op.time + op.length - 2);
  // Watched: 85 % played or the ending reached.
  const endAt = sk.ending?.time || 0;
  if (markedEp !== ep && duration > 0 && (time >= duration * WATCH_SHARE || (endAt && time >= endAt))) {
    markedEp = ep;
    if (!(item?.watched || []).includes(ep)) mark(ep, true);
  }
  // Offer the next episode when the ending starts (or near the very end if the ending isn't known).
  if (!endingFired && duration > 0 && ((endAt && time >= endAt) || (!endAt && time >= duration - 8))) {
    endingFired = true;
    offerNext();
  }
}

function command(method, seconds) {
  const p = current && playerOf(current);
  if (frame && p) frame.contentWindow.postMessage(p.cmd(method, seconds), '*');
}

addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow) return;
  const d = e.data;
  if (typeof d === 'string') { if (playerOf(current)?.name === 'alloha') onAlloha(d); return; }
  if (d?.tsuzuki === 'next' || d?.tsuzuki === 'later') { if (!$('nextCard').hidden) $(d.tsuzuki === 'next' ? 'nextNow' : 'nextCancel').click(); return; }
  if (!d || typeof d !== 'object' || typeof d.key !== 'string') return;
  if (d.key === 'kodik_player_time_update') playerTime(+d.value || 0);
  else if (d.key === 'kodik_player_duration_update') duration = +d.value || 0;
  else if (d.key === 'kodik_player_video_started' || d.key === 'player_video_started') playerStarted();
  else if (d.key === 'kodik_player_play' || d.key === 'player_play') playerPlaying(true);
  else if (d.key === 'kodik_player_pause' || d.key === 'player_pause') playerPlaying(false);
  else if (/(^|_)video_ended$|^player_ended$/.test(d.key)) playerEnded();
});

function playerTime(now) {
  const at = performance.now();
  // a jump the clock can't explain is a seek (by the viewer, or ours when we sync)
  if (tick && Math.abs(now - (tick.t + (playing ? (at - tick.at) / 1000 : 0))) > 3) T.local('seek', now);
  if (tick && now > tick.t && !playing) playing = true;
  tick = { t: now, at };
  time = now;
  if (!started && now > 0) playerStarted();
  onTime();
}

function playerPlaying(on) {
  playing = on;
  tick = { t: time, at: performance.now() };
  T.local(on ? 'play' : 'pause', time);
}

function playerEnded() {
  if (duration) time = duration;
  onTime();
  if (!endingFired) { endingFired = true; offerNext(); }
}

// Alloha: '{"event":"timeupdate|play|pause|seek|duration","time":s}'.
function onAlloha(text) {
  let d; try { d = JSON.parse(text); } catch { return; }
  const at = +d?.time || 0;
  if (d?.event === 'timeupdate') {
    if (!duration && performance.now() - askedAt > 3000) {
      askedAt = performance.now();
      frame.contentWindow.postMessage(JSON.stringify({ api: 'duration' }), '*');
    }
    playerTime(at);
  }
  else if (d?.event === 'duration') duration = at;
  else if (d?.event === 'play') { clearTimeout(pauseTimer); pauseTimer = 0; playerPlaying(true); }
  // Dragging its seek bar sends pause, play, seek: wait a moment, so the room doesn't see a pause.
  else if (d?.event === 'pause' && performance.now() - pausedAt < 1000) playing = false;   // the answer to the room's pause
  else if (d?.event === 'pause') { clearTimeout(pauseTimer); pauseTimer = setTimeout(() => { pauseTimer = 0; playerPlaying(false); }, 400); }
  else if (/^(ended|end|finish)$/.test(d?.event)) playerEnded();
}

function playerStarted() {
  if (started) return;
  started = true;
  T.ready();
}

// ---------- next episode ----------

// Only a badge: the episode never changes without the viewer's click.
function offerNext() {
  const i = list.findIndex(v => v.number === current?.number), next = list[i + 1];
  if (!next) return;
  $('nextText').textContent = t('Далі: серія {n}', { n: next.number });
  $('nextNow').onclick = () => { cancelNext(); play(next); };
  $('nextCard').hidden = false;
  offerInPlayer({ text: $('nextText').textContent, yes: t('Дивитися'), no: t('Не зараз') });
}
function cancelNext() { $('nextCard').hidden = true; offerInPlayer(null); }
// The same badge for the player's full screen: drawn inside its frame by content/player.mjs.
function offerInPlayer(offer) {
  if (frame && current && /^(kodik|alloha)$/.test(playerOf(current)?.name)) frame.contentWindow?.postMessage({ tsuzukiOffer: offer }, new URL(frame.src).origin);
}
$('nextCancel').onclick = cancelNext;

// ---------- controls ----------

const step = d => { const i = list.findIndex(v => v.number === current?.number); play(list[i + d]); };
$('skipOp').onclick = () => {
  const op = current?.skips?.opening;
  if (op) { command('seek', op.time + op.length); $('skipOp').hidden = true; }
};
$('prevEp').onclick = () => step(-1);
$('nextEp').onclick = () => step(1);
$('markEp').onclick = () => current && mark(epNum(current), $('markEp').getAttribute('aria-pressed') !== 'true');
$('eps').onclick = e => { const b = e.target.closest('[data-ep]'); if (b) play(list.find(v => v.number === b.dataset.ep)); };
$('dubs').onclick = e => {
  const b = e.target.closest('[data-dub]');
  if (!b || b.dataset.dub === dubKey) return;
  if (T.inRoom() && !PLAYERS.some(p => p.test.test(b.dataset.dub.split('|')[0]))) return toast(t('Спільний перегляд працює з озвучками Kodik, Alloha й Aksor: обери одну з них.'));
  dubKey = b.dataset.dub;
  $('dubs').querySelectorAll('[data-dub]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  const [player, dubbing] = dubKey.split('|');
  if (item?.id && item.tracked) send({ type: 'update', id: item.id, patch: { dub: { player, dubbing } } }).catch(() => {});
  if (item) item.dub = { player, dubbing };
  const want = current?.number;
  renderEps();
  play(pickEpisode(want));
};

function setTheater(on) {
  document.body.classList.toggle('theater', on);
  if (on) stopSeason(); else if (season) startSeason(season);
  $('theater').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('aq-theater', on ? '1' : ''); } catch {}
}
$('theater').onclick = () => setTheater(!document.body.classList.contains('theater'));
// Keys while the focus is on this page (inside the player its own keys work).
addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 't' || k === 'е') setTheater(!document.body.classList.contains('theater'));
  else if (!current || !playerOf(current)) return;
  else if ((k === ' ' && !e.target.closest('button')) || k === 'k' || k === 'л') { e.preventDefault(); command(playing ? 'pause' : 'play'); }
  else if (k === 'arrowleft' || k === 'arrowright') { e.preventDefault(); command('seek', Math.max(0, time + (k === 'arrowleft' ? -10 : 10))); }
});
try { if (localStorage.getItem('aq-theater')) setTheater(true); } catch {}

// ---------- watching together ----------

function pageUrl(room) {
  return `?u=${encodeURIComponent(titleUrl)}` + (current ? `&ep=${current.number}` : '') + (room ? `&room=${room}` : '');
}

// Short notes over the player ("Olha pauses"), stacked, each gone after a few seconds.
function toast(text) {
  if (!text) return;
  const el = document.createElement('div');
  el.className = 'rtoast';
  el.textContent = text;
  $('rtoasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 3600);
  while ($('rtoasts').children.length > 3) $('rtoasts').firstChild.remove();
}

T.init({
  info: () => ({ url: titleUrl, title: titleName, poster: anime?.poster?.medium || anime?.poster?.big || params.get('p') || '' }),
  episode: () => current?.number || '',
  dub: () => current ? { player: current.data.player, dubbing: current.data.dubbing } : null,
  dubKey: () => current ? keyOf(current) : '',
  canSync: () => !!(current && playerOf(current)),
  started: () => started,
  playing: () => playing,
  time: () => time,
  command: (m, sec) => {
    command(m, sec);
    if (m === 'play' || m === 'pause') playing = m === 'play';
    if (m === 'pause') pausedAt = performance.now();
    if (m === 'seek') time = sec;
    tick = { t: time, at: performance.now() };
  },
  load: (episode, key) => {
    if (key && key !== dubKey && videos.some(v => keyOf(v) === key)) { dubKey = key; renderDubs(); renderEps(); }
    const v = list.find(x => String(x.number) === String(episode));
    if (v) play(v, true);
    else toast(t('У цій озвучці немає серії {n}', { n: episode }));
  },
  urlWithRoom: room => pageUrl(room),
  toast,
});
T.wireUi();

$('together').onclick = e => {
  e.stopPropagation();
  if (T.inRoom()) { const c = $('roomCard'); c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); flash(c, 'saved'); return; }
  $('roomPop').hidden = !$('roomPop').hidden;
  if (!$('roomPop').hidden) $('roomCodeIn').focus();
};
$('roomPop').onclick = e => e.stopPropagation();
document.addEventListener('click', () => { $('roomPop').hidden = true; });
$('roomNew').onclick = async () => {
  $('roomNew').disabled = true;
  try { await T.create(); $('roomPop').hidden = true; toast(t('Кімнату створено, запрошення скопійовано')); }
  catch (e) { toast(e.message || String(e)); }
  $('roomNew').disabled = false;
};
$('roomJoinForm').onsubmit = async e => {
  e.preventDefault();
  const code = $('roomCodeIn').value.trim().toUpperCase();
  if (code.length < 6) return;
  location.href = `watch.html?room=${encodeURIComponent(code)}`;     // the room may be another title
};
$('roomCodeIn').oninput = () => { $('roomCodeIn').value = $('roomCodeIn').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };

// ---------- start ----------

async function findOnYummy(title) {
  const r = await send({ type: 'search', q: title }).catch(() => null);
  const norm = s => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return (r?.results || []).find(x => norm(x.title) === norm(title)) || null;
}

async function main() {
  const { items, settings } = await getState();
  if ((settings.lang || 'en') !== getLang()) setLang(settings.lang || 'en');
  translateDom();
  $('markText').textContent = t('✓ Переглянуто').replace(/^✓\s*/, '');
  applyTheme(settings);
  season = resolveSeason(settings);
  if (season && !document.body.classList.contains('theater')) startSeason(season);
  let joined = null;
  if (roomParam) {
    stage(t('Заходжу в кімнату {code}…', { code: esc(roomParam) }));
    try { joined = await T.join(roomParam); }
    catch (e) { if (!titleUrl) return stage(`${esc(e.message || String(e))}<br><a href="../dashboard/dashboard.html">${t('До Tsuzuki')}</a>`); toast(e.message || String(e)); }
    if (joined) {
      titleUrl = joined.title_url;
      if (!params.get('t') && joined.title) params.set('t', joined.title);
      if (!params.get('p') && joined.poster) params.set('p', joined.poster);
      params.set('ep', joined.episode || '');
      if (joined.dub) dubKey = `${joined.dub.player}|${joined.dub.dubbing}`;
    }
  }
  if (!titleUrl) return stage(t('Тайтл не вказано.'));
  const known = items.find(i => normUrl(i.url) === normUrl(titleUrl));
  const name = known?.title || params.get('t') || '';
  titleName = name;
  $('sideTitle').textContent = name;
  document.title = name || 'Tsuzuki';
  $('onSite').href = titleUrl;

  // Register as this title's tab (like content.mjs) and get its progress.
  item = await call({ type: 'hello', title: name, poster: known?.poster || params.get('p') || '' });
  if (item && !item.id && known) item.id = known.id;
  if (item && !item.dub && known?.dub) item.dub = known.dub;

  let y = yummyOf(titleUrl);
  if (!y) {
    stage(t('Шукаю «{t}» на YummyAnime…', { t: name || titleUrl }));
    const hit = name && await findOnYummy(name);
    if (!hit) { location.replace(titleUrl); return; }       // not on YummyAnime: watch on its own site
    y = yummyOf(hit.url);
    $('sideSub').textContent = t('Знайдено на YummyAnime: {t}', { t: hit.title });
  }
  stage(t('Завантажую плеєри…'));
  try {
    anime = (await (await fetch(`${y.origin}/api/anime/${y.slug}`)).json()).response;
    videos = (await (await fetch(`${y.origin}/api/anime/${anime.anime_id}/videos`)).json()).response || [];
  } catch {
    return stage(`${t('Не вдалося отримати плеєри з YummyAnime.')}<br><a href="${titleUrl}">${t('Відкрити на сайті')}</a>`);
  }
  if (!name && anime?.title) { titleName = anime.title; document.title = anime.title; call({ type: 'hello', title: anime.title }); }
  if (!titleName) titleName = anime?.title || '';
  renderAbout();
  renderSide();
  renderFranchise(items, y.origin);
  if (!videos.length) return stage(`${t('YummyAnime ще не має плеєрів для цього тайтлу.')}<br><a href="${titleUrl}">${t('Відкрити на сайті')}</a>`);
  if (!item?.total && anime?.episodes?.count && item) item.total = anime.episodes.count;
  if (dubKey && !videos.some(v => keyOf(v) === dubKey)) dubKey = '';
  renderDubs();
  renderEps();
  play(pickEpisode(params.get('ep')));
  if (joined) T.enter(joined);
}
main();
