// Player: YummyAnime's episodes in Kodik and Aksor, as on the extension's watch page (extension/watch/watch.mjs).
// Both post their time to the page, so a watched episode is marked by itself. Alloha plays only on its own
// sites and CVH reports nothing: titles that have nothing else are opened on YummyAnime.
import { esc, send } from '../ext/shared/store.mjs';
import { plural, t } from '../ext/shared/i18n.mjs';
import { YUMMY_HOST } from '../ext/shared/sites.mjs';
import { absUrl, yummyOrigin } from '../ext/background/meta.mjs';
import { app, reload, say } from '../app.mjs';
import { addTitle } from './search.mjs';

const API = 'https://api.yani.tv/anime/';
const WATCHED = 0.85;                              // the same share as in the extension
const HOSTS = /(^|\.)(kodikplayer\.com|aksor\.tv)$/;    // also in the page's Content-Security-Policy
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

const $ = id => document.getElementById(id);
const num = v => parseFloat(v.number);
const keyOf = v => `${v.data.player}|${v.data.dubbing}`;
const short = s => s.replace(/^(Озвучка|Плеер) /, '');

export function slugOf(it) {
  try {
    const u = new URL(it.url), m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return YUMMY_HOST.test(u.hostname) && m ? m[1] : '';
  } catch { return ''; }
}

let id = '', visit = 0;            // visit: answers for a title that was left are dropped
let videos = [], list = [], dub = '', cur = null, frame = null, count = 0;
let guest = null;                  // a title opened from search that is not in the lists
let time = 0, duration = 0, marked = false, offered = false;

const item = () => id[0] === '+' ? app.items.find(i => i.status !== 'deleted' && slugOf(i) === id.slice(1)) || guest : app.items.find(i => i.id === id);
const seen = n => (item()?.watched || []).includes(n);

export function watchScreen(itemId) {
  id = itemId;
  guest = id[0] === '+' ? { title: '', url: '', watched: [] } : null;
  videos = []; list = []; dub = ''; cur = null; frame = null; count = 0;
  start(++visit);
  const it = item();
  return `<main id="watch">
    <div class="wtop"><button id="back" aria-label="${t('Назад')}">${svg('M15 5l-7 7 7 7')}</button><h1 id="wname">${esc(it?.title || '')}</h1></div>
    <div class="stage" id="stage"><p>${t('Завантажую плеєри…')}</p></div>
    <div class="wbody" id="wbody" hidden>
      <div class="next" id="next" hidden><span></span><button class="primary" id="nextGo">${t('Дивитися')}</button></div>
      <button id="skip" hidden>${t('Пропустити опенінг')}</button>
      <h2 id="epName"></h2>
      <div class="ctl"><button data-step="-1" aria-label="${t('Попередня серія')}">${svg('M15 5l-7 7 7 7')}</button>
        <button id="seen" aria-pressed="false">${svg('m5 12.500 4.500 4.500L19 7.500')}<span>${t('Переглянуто')}</span></button>
        <button data-step="1" aria-label="${t('Наступна серія')}">${svg('M9 5l7 7-7 7')}</button></div>
      <button id="plan" hidden>+ ${t('В плани')}</button>
      <label for="dub">${t('Озвучка')}</label><select id="dub"></select>
      <h2>${t('Серії')}</h2><div class="eps" id="eps"></div>
    </div>
    <a class="site" id="site" href="${esc(it?.url || '#')}" target="_blank" rel="noopener">${t('Відкрити на YummyAnime')}</a>
  </main>`;
}

const note = text => { if ($('stage')) $('stage').innerHTML = `<p>${esc(text)}</p>`; };

async function start(my) {
  const get = async path => {
    const r = await fetch(API + path, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(r.status);
    return (await r.json()).response;
  };
  let all;
  try {
    if (item() === guest) {
      const url = `${await yummyOrigin()}/catalog/item/${id.slice(1)}`;
      if (my !== visit) return;
      guest.url = $('site').href = url;
    }
    const it = item(), anime = await get(encodeURIComponent(decodeURIComponent(slugOf(it))));
    if (my !== visit) return;
    if (it === guest) {
      guest.title = $('wname').textContent = anime.title || '';
      guest.poster = absUrl(anime.poster?.medium);
      const was = await send({ type: 'hello', url: guest.url });        // watched earlier without adding
      guest.watched = was?.watched || [];
      guest.current = was?.current || 0;
    }
    all = await get(`${anime.anime_id}/videos`) || [];
    if (my !== visit) return;
    count = it.total || anime.episodes?.count || 0;
  } catch {
    if (my === visit) note(navigator.onLine ? t('Не вдалося отримати плеєри з YummyAnime.') : t('Немає інтернету.'));
    return;
  }
  videos = all.map(v => ({ ...v, src: String(v.iframe_url || '').replace(/^\/\//, 'https://') }))
    .filter(v => { try { const u = new URL(v.src); return u.protocol === 'https:' && HOSTS.test(u.hostname); } catch { return false; } });
  if (!videos.length) return note(all.length ? t('Для цього тайтлу немає плеєра, який працює на телефоні. Відкрий його на YummyAnime.') : t('YummyAnime ще не має плеєрів для цього тайтлу.'));

  const n = new Map();
  for (const v of videos) n.set(keyOf(v), (n.get(keyOf(v)) || 0) + 1);
  const keys = [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || /kodik/i.test(b) - /kodik/i.test(a));
  // The dub chosen in the extension; if it is on another player, the same voice here.
  const want = item()?.dub;
  dub = (want && (keys.find(k => k === `${want.player}|${want.dubbing}`) || keys.find(k => k.endsWith('|' + want.dubbing)))) || keys[0];
  $('dub').innerHTML = keys.map(k => { const [p, d] = k.split('|'); return `<option value="${esc(k)}" ${k === dub ? 'selected' : ''}>${esc(`${short(d)} (${short(p)}, ${n.get(k)} ${plural(n.get(k), 'episodes')})`)}</option>`; }).join('');
  $('wbody').hidden = false;
  choose();
  play(pick(item()?.current));
}

const choose = () => { list = videos.filter(v => keyOf(v) === dub).sort((a, b) => num(a) - num(b)); };
const pick = n => list.find(v => num(v) === n && !seen(n)) || list.find(v => !seen(num(v))) || list.at(-1);

function play(v) {
  if (!v) return;
  cur = v; time = duration = 0; marked = offered = false;
  frame = Object.assign(document.createElement('iframe'), { src: v.src, allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media', allowFullscreen: true, referrerPolicy: 'origin', title: t('Серія {n}', { n: v.number }) });
  $('stage').replaceChildren(frame);
  $('next').hidden = $('skip').hidden = true;
  $('watch').scrollTop = 0;
  paintWatch();
  $('eps').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  $('watch').scrollTop = 0;
  tell({});       // "current episode", as the extension does
}

// The extension's own rules decide what a watched episode changes (finished title, day's count).
// As there, the first watched episode puts a title into Watching. Answers whether it moved.
async function tell(what) {
  const it = item(), from = guest, url = it.url, msg = { type: 'progress', url, episode: num(cur), total: count, ...what };
  let moved = false;
  try {
    if (what.watched && it === guest) {
      const added = await addTitle(url, it.title, 'watching');
      if (it.dub) await send({ type: 'update', id: added, patch: { dub: it.dub } });
      moved = true;
    } else if (what.watched && !['watching', 'done'].includes(it.status)) {
      await send({ type: 'update', id: it.id, patch: { status: 'watching' } });
      moved = true;
    }
    const r = await send(it === guest && !moved ? { ...msg, title: it.title, poster: it.poster } : msg);
    if (from && r?.watched) from.watched = r.watched;
    if (moved) await reload();
    paintWatch();
  } catch (e) { say(e.message); }
  return moved;
}
const seenText = (n, moved) => moved ? t('Серія {n}, тепер у «Дивлюсь»', { n }) : t('Серію {n} переглянуто', { n });

export function paintWatch() {
  if (!cur || !$('eps')) return;
  const n = num(cur), i = list.indexOf(cur);
  $('epName').textContent = t('Серія {n}', { n: cur.number }) + (count ? ` / ${count}` : '');
  $('plan').hidden = item() !== guest;
  $('seen').setAttribute('aria-pressed', seen(n));
  document.querySelector('[data-step="-1"]').disabled = i <= 0;
  document.querySelector('[data-step="1"]').disabled = i >= list.length - 1;
  const html = list.map(v => `<button data-ep="${esc(v.number)}" class="${seen(num(v)) ? 'on' : ''}" aria-current="${v === cur}">${esc(v.number)}</button>`).join('');
  if ($('eps').dataset.now !== html) { $('eps').innerHTML = html; $('eps').dataset.now = html; }
}

// ---------- what the player says ----------

addEventListener('message', e => {
  if (!frame?.isConnected || e.source !== frame.contentWindow || typeof e.data?.key !== 'string') return;
  const { key, value } = e.data;
  if (key === 'kodik_player_time_update') { time = +value || 0; onTime(); }
  else if (key === 'kodik_player_duration_update') duration = +value || 0;
  else if (/(^|_)video_ended$|^player_ended$/.test(key)) { if (duration) time = duration; onTime(); }
});

function onTime() {
  const n = num(cur), op = cur.skips?.opening, end = cur.skips?.ending?.time || 0;
  // Kodik shows its own "skip opening" button.
  $('skip').hidden = !(op && /aksor/i.test(cur.src) && time >= op.time && time < op.time + op.length - 2);
  if (!duration) return;
  if (!marked && (time >= duration * WATCHED || (end && time >= end))) {
    marked = true;
    if (!seen(n)) tell({ watched: n }).then(moved => say(seenText(n, moved)));
  }
  // Only an offer: the next episode never starts by itself.
  const next = list[list.indexOf(cur) + 1];
  if (!offered && next && time >= (end || duration - 8)) {
    offered = true;
    $('next').firstElementChild.textContent = t('Далі: серія {n}', { n: next.number });
    $('next').hidden = false;
  }
}

document.addEventListener('click', e => {
  const b = e.target.closest('#watch button');
  if (!b) return;
  if (b.id === 'back') return app.inside ? history.back() : location.replace('#lists');
  if (!cur) return;
  const n = num(cur);
  if (b.dataset.ep) play(list.find(v => v.number === b.dataset.ep));
  else if (b.dataset.step) play(list[list.indexOf(cur) + +b.dataset.step]);
  else if (b.id === 'nextGo') play(list[list.indexOf(cur) + 1]);
  else if (b.id === 'seen') { marked = true; tell(seen(n) ? { unwatched: n } : { watched: n }).then(moved => { if (moved) say(seenText(n, moved)); }); }
  else if (b.id === 'plan') addTitle(guest.url, guest.title, 'planned').then(() => say(t('Додано в «В планах»: {t}', { t: guest.title })), e => say(e.message));
  else if (b.id === 'skip') {
    const op = cur.skips.opening;
    frame.contentWindow.postMessage({ key: 'player_seek', value: op.time + op.length }, new URL(cur.src).origin);
    b.hidden = true;
  }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'dub') return;
  dub = e.target.value;
  const [player, dubbing] = dub.split('|'), was = num(cur);
  if (item() === guest) guest.dub = { player, dubbing };       // saved when the title is added
  else send({ type: 'update', id: item().id, patch: { dub: { player, dubbing } } }).catch(() => {});
  choose();
  play(list.find(v => num(v) === was) || pick());
});
