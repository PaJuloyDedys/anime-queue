import { renderUpdate } from '../shared/update-ui.mjs';
import * as Updater from './updater.mjs';
import { ANIME_SITES, checkSite, customHosts, adultHosts } from '../shared/sites.mjs';
import { parseExport, openImport } from './import-yummy.mjs';
import { avatar, friendsBadge, loadBadge, renderFriends, recommendDialog, shareDialog } from './friends-view.mjs';
import {
  getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode,
  newEpisodes, untilText, hoursText, ICONS,
  loaderHtml
} from '../shared/store.mjs';
import { THEMES, MODES, SEASONS, SEASON_NAMES, holidayOf, applyTheme, resolveTheme, resolveSeason, seasonOf, startSeason, recolorSeason } from '../shared/theme.mjs';
import { t, plural, setLang, getLang, translateDom, locale, LANGS } from '../shared/i18n.mjs';

import { D } from './ctx.mjs';
import { renderSchedule, scheduleStripInto, scheduleCount } from './schedule-view.mjs';
import { renderFind, yummyCardsHtml, onYummyCardClick } from './find-view.mjs';
import { openRecap, recapYear } from './recap-view.mjs';
import { loadPerf, paintQaSwitch, renderAdmin } from './admin-view.mjs';
import { loadUsers, onAuthSubmit, paintAccounts, paintUpdFolder, paintUpdStatus, renderSettings } from './settings-view.mjs';
translateDom();

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let view = params.get('view') || params.get('list') || 'home';
let openId = null;        // item shown in the side drawer
let editing = false;      // skip re-renders while the user is typing
let pickSeed = Math.random();
let toastTimer = null;
let state = { items: [], settings: {} };

const VIEWS = [
  ['home', t('Огляд')],
  ['find', t('Знайти')],
  ['schedule', t('Розклад')],
  ['friends', t('Друзі')],
  ...Object.entries(STATUSES),
  ['all', t('Усі тайтли')],
  ['stale', t('Застигло')],
  ['recap', ''],
  ['adult', '18+'],
  ['deleted', t('Видалені')],
  ['settings', t('Налаштування')],
  ['admin', t('Адмін-панель')]
];
const SUBS = {
  home: '',
  watching: t('Що дивишся зараз. Клік по постеру відкриває картку тайтлу.'),
  paused: t('Відкладене на потім.'),
  planned: t('Що хочеш подивитись.'),
  done: t('Досмотрене до кінця.'),
  dropped: t('Кинуте.'),
  stale: t('Тайтли в «Дивлюсь», які давно не відкривав.'),
  schedule: t('Коли виходять нові серії того, що ти дивишся.'),
  find: t('Будь-яке аніме з YummyAnime: знайди й дивись тут.'),
  adult: t('Тайтли з 18+ сайтів. Їх немає в інших списках, і друзі їх не бачать.'),
  all: t('Усе, крім видаленого.'),
  deleted: t('Усе, що ти видаляв. Звідси можна повернути будь-який тайтл.'),
  settings: t('Зміни зберігаються одразу.'),
  admin: t('Діагностика, резервні копії, сайти й тестові події. Видно лише адміну та QA.')
};
let acct = { signedIn: false, role: '' };
const isStaff = () => acct.signedIn && (acct.role === 'admin' || acct.role === 'qa');

// Shared with settings-view.js / admin-view.js through D (see ctx.js). Wrappers, because some
// helpers below are `const` arrow functions that don't exist yet at this point.
Object.defineProperties(D, {
  state: { get: () => state },
  acct: { get: () => acct },
  view: { get: () => view }
});
Object.assign(D, {
  go: (...a) => go(...a),
  isStaff: (...a) => isStaff(...a),
  badge: () => renderNav(),
  live: (...a) => live(...a),
  render: (...a) => render(...a),
  splitAdult: (...a) => splitAdult(...a),
  tilesHtmlInto: (...a) => tilesHtmlInto(...a),
  toast: (...a) => toast(...a),
  openDrawer: (...a) => openDrawer(...a),
  upd: (...a) => upd(...a),
  reload: async () => { state = await getState(); splitAdult(); }
});

// ---------- helpers ----------

function toast(text, undo) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(text)}</span>`;
  if (undo) {
    const b = document.createElement('button');
    b.textContent = t('Скасувати дію');
    b.onclick = async () => { await undo(); el.remove(); };
    el.append(b);
  }
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), 6000);
}

const poster = (it, cls = 'poster') => it.poster
  ? `<img src="${esc(it.poster)}" alt="" loading="lazy">`
  : `<div class="${cls}">${esc((it.title || '?')[0].toUpperCase())}</div>`;

const live = () => state.items.filter(i => i.status !== 'deleted');
const byId = id => (state.all || state.items).find(i => i.id === id);
let adultStatus = '';   // status filter inside the 18+ section ('' = all)

// With "18+ content" on, adult titles leave every normal list (state.items) and live in
// state.adult; with it off they stay in the normal lists. state.all always has everything.
function splitAdult() {
  state.all = state.items;
  state.adult = state.settings.adult ? state.all.filter(i => i.adult && i.status !== 'deleted') : [];
  if (state.settings.adult) state.items = state.all.filter(i => !i.adult);
}
const upd = (id, patch) => send({ type: 'update', id, patch });

function chipsHtml(it, { full = false } = {}) {
  const m = it.meta || {};
  const out = [];
  const fresh = it.status !== 'deleted' ? newEpisodes(it) : 0;
  if (fresh) out.push(`<span class="tag new">+${fresh} ${fresh === 1 ? t('нова серія') : t('нових')}</span>`);
  if (m.status === 'ongoing') out.push(`<span class="tag soft">${t('онгоінг')}</span>`);
  if (m.status === 'announcement') out.push(`<span class="tag plain">${t('анонс')}</span>`);
  if (full) {
    if (m.type) out.push(`<span class="tag plain">${esc(m.type)}</span>`);
    if (m.year) out.push(`<span class="tag plain">${m.year}</span>`);
    if (m.rating) out.push(`<span class="tag plain">★ ${m.rating.toFixed(2)}</span>`);
    for (const g of m.genres || []) out.push(`<span class="tag plain">${esc(g)}</span>`);
  }
  return out.join('');
}

// Ongoing title where everything aired so far is watched.
const caughtUp = it => it.meta?.status === 'ongoing' && it.meta.aired && (it.watched || []).length >= it.meta.aired;

// ---------- poster tile ----------

// Quick move buttons shown on tile hover (the current list is left out).
const QUICK = [['watching', 'play'], ['paused', 'pause'], ['planned', 'plan'], ['done', 'check'], ['dropped', 'stop']];

function tile(it) {
  const el = document.createElement('article');
  el.className = 'tile' + (it.openTabId ? ' is-open' : '');
  el.tabIndex = 0;
  el.dataset.id = it.id;
  const next = resumeEpisode(it);
  const info = [];
  if (it.status === 'deleted') info.push(`${t('видалено')} ${esc(ago(it.deletedAt))}`);
  else {
    info.push(esc(progressText(it)));
    if (it.openTabId) info.push(`<span class="live">${t('відкрито')}</span>`);
    else if (it.meta?.status === 'ongoing' && it.meta.nextDate && !newEpisodes(it)) info.push(`${t('нова')} ${esc(untilText(it.meta.nextDate))}`);
  }
  el.innerHTML = `
    <div class="cover">
      ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : `<div class="ph">${esc((it.title || '?')[0].toUpperCase())}</div>`}
      <div class="badges">${it.fav ? `<span class="tag fav" title="${t('Улюблене')}">♥</span>` : ''}${it.myRating ? `<span class="tag mine" title="${t('Моя оцінка')}">★ ${it.myRating}</span>` : ''}${chipsHtml(it)}${isStale(it, state.settings) ? `<span class="tag plain">${t('давно не відкривав')}</span>` : ''}</div>
      ${it.status === 'deleted' ? '' : `<button class="play" data-a="play" title="${it.openTabId ? t('Перейти до вкладки') : `${t('Продовжити з серії')} ${next}`}" aria-label="${t('Продовжити з серії')} ${next}">${ICONS.play}</button>`}
      ${it.status === 'deleted' ? '' : `<div class="qmove" role="group" aria-label="${t('Перенести в список')}">${QUICK.filter(([k]) => k !== it.status)
        .map(([k, icon]) => `<button data-move="${k}" title="${t('В «{list}»', { list: STATUSES[k] })}" aria-label="${t('В «{list}»', { list: STATUSES[k] })}">${ICONS[icon]}</button>`).join('')}</div>`}
      <div class="shade">${stripHtml(it, { max: 40 })}<span>${it.status === 'deleted' ? '' : caughtUp(it) ? t('усе, що вийшло, переглянуто') : `${t('далі серія')} ${next}`}</span></div>
    </div>
    <div class="name">${esc(it.title)}</div>
    <div class="info">${info.join('<span aria-hidden="true">/</span>')}</div>`;
  return el;
}

// Tiles are drawn in chunks: the first ones at once, the rest as you scroll near the end
// (a few thousand tiles in one go made every redraw slow).
const TILE_CHUNK = 120;
function tilesHtmlInto(container, list, big = false) {
  const g = document.createElement('div');
  g.className = 'tiles' + (big ? ' big' : '');
  let at = 0;
  const more = () => {
    const end = Math.min(list.length, at + TILE_CHUNK);
    for (; at < end; at++) { const el = tile(list[at]); el.style.setProperty('--i', Math.min(at, 24)); g.append(el); }
    return at < list.length;
  };
  more();
  container.append(g);
  if (at < list.length) {
    const s = document.createElement('div');
    s.className = 'tiles-sentinel';
    container.append(s);
    const io = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return;
      if (!more()) { io.disconnect(); s.remove(); }
    }, { rootMargin: '800px' });
    io.observe(s);
  }
}

// ---------- overview ----------

function renderHome(box) {
  const items = live();
  const watching = items.filter(i => i.status === 'watching')
    .sort((a, b) => (!!b.openTabId - !!a.openTabId) || (!!newEpisodes(b) - !!newEpisodes(a)) || touched(b) - touched(a));
  const fresh = watching.filter(i => newEpisodes(i) > 0);
  const stale = items.filter(i => isStale(i, state.settings));
  const planned = items.filter(i => i.status === 'planned');

  if (!items.length) {
    box.innerHTML = `<div class="empty">${t('Тут з\'являться твої тайтли.')}<br>${t('Відкрий сторінку аніме на YummyAnime: коли закриєш вкладку, тайтл сам потрапить у «Дивлюсь».')}</div>`;
    return;
  }

  const sec = (title, small, extra = '') => {
    const s = document.createElement('section');
    s.className = 'block';
    s.innerHTML = `<h2>${title}${small ? ` <small>${small}</small>` : ''}${extra}</h2>`;
    box.append(s);
    return s;
  };

  if (watching.length) {
    const s = sec(t('Продовжити перегляд'), fresh.length ? `${t('нові серії в')} ${fresh.length}` : `${watching.length} ${t('тайтл(ів)')}`);
    tilesHtmlInto(s, watching.slice(0, 18), true);
    if (watching.length > 18) {
      const more = document.createElement('button');
      more.className = 'quiet'; more.textContent = `${t('Усі')} ${watching.length} ${t('у «Дивлюсь»')}`; more.style.marginTop = '12px';
      more.onclick = () => go('watching');
      s.append(more);
    }
  }

  if (scheduleCount(items)) {
    const s = sec(t('Розклад на тиждень'), t('серії з «Дивлюсь»'), `<button class="quiet" id="toSchedule">${t('Увесь розклад')}</button>`);
    if (!scheduleStripInto(s, items)) s.remove();
    else s.querySelector('#toSchedule').onclick = () => go('schedule');
  }

  if (stale.length) {
    const s = sec(t('Давно не відкривав'), `${t('понад')} ${state.settings.staleDays} ${t('дн')}`, `<button id="pauseStale">${t('Відкласти всі')}</button>`);
    tilesHtmlInto(s, stale.slice(0, 12));
    s.querySelector('#pauseStale').onclick = async () => {
      for (const it of stale) await upd(it.id, { status: 'paused' });
      toast(`${t('Відкладено:')} ${stale.length}`);
    };
  }

  if (planned.length) {
    const it = planned[Math.floor(pickSeed * planned.length) % planned.length];
    const s = sec(t('Що подивитись з планів'), `${planned.length} ${t('у списку')}`);
    const d = document.createElement('div');
    d.className = 'pick';
    d.innerHTML = `${poster(it)}
      <div>
        <h3>${esc(it.title)}</h3>
        <div class="chips">${chipsHtml(it, { full: true })}</div>
        ${it.meta?.description ? `<p>${esc(it.meta.description.slice(0, 320))}${it.meta.description.length > 320 ? '…' : ''}</p>` : `<p>${t('Опису поки нема.')}</p>`}
        <div class="acts">
          <button class="primary" data-pick="start">${t('Почати дивитись')}</button>
          <button data-pick="other">${t('Інший варіант')}</button>
          <button class="quiet" data-pick="card">${t('Детальніше')}</button>
        </div>
      </div>`;
    d.onclick = async e => {
      const a = e.target.closest('button')?.dataset.pick;
      if (a === 'start') send({ type: 'open', id: it.id });
      if (a === 'other') { pickSeed = Math.random(); render(true); }
      if (a === 'card') openDrawer(it.id);
    };
    s.append(d);
  }
}

// ---------- lists ----------

function sorter(kind) {
  const pr = i => i.total ? (i.watched || []).length / i.total : 0;
  return {
    recent: (a, b) => (!!b.openTabId - !!a.openTabId) || (!!newEpisodes(b) - !!newEpisodes(a)) || touched(b) - touched(a),
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title, locale()),
    progress: (a, b) => pr(b) - pr(a),
    rating: (a, b) => (b.meta?.rating || 0) - (a.meta?.rating || 0),
    mine: (a, b) => (b.myRating || 0) - (a.myRating || 0) || touched(b) - touched(a)
  }[kind];
}

// One search for everything (3.0.1): below the matches in your lists, the same query on YummyAnime.
let ySearch = { q: '', results: null, timer: 0 };
function yummyResultsInto(box, q) {
  const sec = document.createElement('section');
  sec.className = 'block yummy-results';
  sec.innerHTML = `<h2>${t('На YummyAnime')} <small>${esc(q)}</small></h2><div class="find-grid"><p class="find-hint">${t('Шукаю на YummyAnime…')}</p></div>`;
  box.append(sec);
  const grid = sec.querySelector('.find-grid');
  const paint = () => {
    const list = (ySearch.results || []).filter(r => !r.known || r.known.status === 'deleted');
    grid.innerHTML = list.length ? yummyCardsHtml(list) : `<p class="find-hint">${t('На YummyAnime нічого нового за цим запитом.')}</p>`;
    grid.onclick = e => onYummyCardClick(e, list, paint);
  };
  if (ySearch.q === q && ySearch.results) return paint();
  clearTimeout(ySearch.timer);
  ySearch.timer = setTimeout(async () => {
    try { ySearch = { q, results: (await send({ type: 'search', q, limit: 12 })).results || [], timer: 0 }; }
    catch { grid.innerHTML = `<p class="find-hint">${t('Пошук не вдався:')} YummyAnime</p>`; return; }
    if ($('q').value.trim() === q && grid.isConnected) paint();
  }, 450);
}

function renderList(box) {
  const items = state.items;
  const stale = items.filter(i => isStale(i, state.settings));
  let list = view === 'all' ? live() : view === 'stale' ? stale
    : view === 'adult' ? state.adult.filter(i => !adultStatus || i.status === adultStatus)
    : items.filter(i => i.status === view);
  const q = $('q').value.trim().toLowerCase();
  const genre = $('genre').value;
  if (q) list = list.filter(i => i.title.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q));
  if (genre) list = list.filter(i => (i.meta?.genres || []).includes(genre));
  const favOnly = $('favOnly').getAttribute('aria-pressed') === 'true';
  if (favOnly) list = list.filter(i => i.fav);
  list = [...list].sort(view === 'deleted' ? (a, b) => (b.deletedAt || 0) - (a.deletedAt || 0) : sorter($('sort').value));

  let bar = null;
  if (view === 'adult') {
    const n = k => state.adult.filter(i => !k || i.status === k).length;
    bar = document.createElement('div');
    bar.className = 'segset adult-tabs';
    bar.innerHTML = [['', t('Усі')], ...Object.entries(STATUSES).filter(([k]) => k !== 'deleted')]
      .map(([k, v]) => `<button data-as="${k}" aria-checked="${k === adultStatus}">${esc(v)} <b>${n(k)}</b></button>`).join('');
    bar.onclick = e => { const b = e.target.closest('[data-as]'); if (b) { adultStatus = b.dataset.as; render(true); } };
  }
  if (!list.length) {
    box.innerHTML = `<div class="empty">${q || genre || favOnly ? t('У твоїх списках нічого не знайдено.') : view === 'deleted' ? t('Видалених немає.') : t('Тут поки порожньо.')}</div>`;
    if (bar) box.prepend(bar);
    if (q.length >= 2 && view !== 'deleted') yummyResultsInto(box, $('q').value.trim());
    return;
  }
  tilesHtmlInto(box, list);
  if (bar) box.prepend(bar);
  if (q.length >= 2 && view !== 'deleted') yummyResultsInto(box, $('q').value.trim());

  if (view === 'deleted' && !q && !genre) {
    const d = document.createElement('div');
    d.className = 'purge';
    d.innerHTML = `<button class="quiet" id="purge">${t('Очистити «Видалені» назавжди')}</button>`;
    box.append(d);
    $('purge').onclick = async e => {
      const b = e.currentTarget;
      if (!b.dataset.sure) {
        b.dataset.sure = '1';
        b.textContent = `${t('Точно?')} ${list.length} ${t('тайтл(ів) зникнуть без можливості повернути. Натисни ще раз')}`;
        b.classList.add('danger-text');
        return;
      }
      const r = await send({ type: 'purge-deleted' });
      toast(`${t('Остаточно видалено:')} ${r.removed}`);
    };
  }
}

// ---------- title drawer ----------

let card = {};            // what is unfolded in the open card: { menu, eps, desc, note }

function openDrawer(id) {
  openId = id;
  card = {};
  history.replaceState(null, '', `?view=${view}&id=${id}`);
  renderDrawer();
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('scrim').hidden = false;
  $('drawer').querySelector('.close')?.focus();
  $('drawer').scrollTop = 0;
  // Before 3.3 descriptions were cut at 600 characters: get this one again.
  const it = byId(id);
  if (it?.meta?.description?.length === 600) send({ type: 'refresh-meta', force: true, ids: [id] }).catch(() => {});
}

function closeDrawer() {
  openId = null;
  editing = false;
  history.replaceState(null, '', `?view=${view}`);
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  $('scrim').hidden = true;
  render(true);
}

// A title from a regular site whose YummyAnime genres look adult: offer to move it to 18+.
const ADULT_GENRES = /^(эротика|еротика|хентай|hentai|erotica|ecchi-18)$/i;
function adultHint(it) {
  if (it.adult || it.adultMark === false || it.adultHintDismissed) return '';
  const g = (it.meta?.genres || []).find(x => ADULT_GENRES.test(String(x).trim()));
  if (!g) return '';
  return `<div class="adult-hint">${t('Схоже на 18+ (жанр «{g}»).', { g: esc(g) })}
    <button class="link" data-a="adult-yes">${t('Позначити як 18+')}</button>
    <button class="link quiet" data-a="adult-no">${t('Ні')}</button></div>`;
}

const LINE = (d, w = 18) => `<svg viewBox="0 0 20 20" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CARD_ICONS = {
  send: LINE('M17 3L9 11M17 3l-5 14-3-6-6-3z'), people: LINE('M7.5 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 16.5c0-3 2.5-4.500 5.500-4.500s5.500 1.500 5.500 4.500M13 4a2.700 2.700 0 0 1 0 5.200M15 12.300c1.900.6 3 2 3 4.200'),
  out: LINE('M11 4h5v5M16 4l-7 7M14 12v4H4V6h4'), pen: LINE('M4 16l.8-3.500L13 4.300l2.700 2.700-8.200 8.200zM11.500 5.800l2.700 2.700'),
  lock: LINE('M5 9h10v7.500H5zM7 9V6.500a3 3 0 0 1 6 0V9'), bin: LINE('M4 6h12M8 6V4h4v2M6 6l.7 10.500h6.600L14 6'),
  dots: '<svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="4.5" cy="10" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="15.5" cy="10" r="1.7"/></svg>'
};

// Episode numbers. A long title shows two rows around the next episode, all of them on demand.
const EPS_ROW = 12, EPS_MANY = 48;
function epsHtml(it) {
  const seen = new Set(it.watched || []), next = resumeEpisode(it), aired = it.meta?.status === 'ongoing' ? it.meta.aired || 0 : 0;
  const known = it.total || 0, last = known || Math.max(it.current || 0, ...seen, 0) + 3;
  let from = 1, to = last;
  if (last > EPS_MANY && !card.eps) {
    from = Math.max(1, Math.min(Math.floor((next - 2) / EPS_ROW) * EPS_ROW + 1, last - EPS_ROW * 2 + 1));
    to = Math.min(last, from + EPS_ROW * 2 - 1);
  }
  let out = '';
  for (let n = from; n <= to; n++) {
    const soon = aired && n > aired;
    out += `<button data-ep="${n}" class="${seen.has(n) ? 'on' : soon ? 'soon' : n === next ? 'next' : ''}" title="${soon ? t('ще не вийшла') : `${t('Серія')} ${n}`}" aria-label="${t('Серія')} ${n}${seen.has(n) ? t(', переглянуто') : ''}">${n}</button>`;
  }
  return `<div class="eps">${out}</div>${last > EPS_MANY ? `<button class="link" data-more="eps">${card.eps ? t('Згорнути') : t('Показати всі ({n})', { n: last })}</button>` : ''}`;
}

function renderDrawer() {
  const it = byId(openId);
  const d = $('drawer');
  if (!it) { if (openId) closeDrawer(); return; }
  const del = it.status === 'deleted';
  const next = resumeEpisode(it);
  const m = it.meta || {};
  const left = it.total ? Math.max(0, it.total - it.watched.length) : 0;
  const remainH = left && m.epDuration ? hoursText(left * m.epDuration) : '';
  const fresh = del ? 0 : newEpisodes(it);
  const kind = [m.status === 'ongoing' ? t('онгоінг') : m.status === 'announcement' ? t('анонс') : '', m.type, m.year].filter(Boolean).map(esc).join(', ');
  const item = (a, icon, label, cls = '') => `<button data-a="${a}" class="${cls}">${icon}${label}</button>`;
  d.innerHTML = `
    <div class="hero">
      <div class="hero-bg" aria-hidden="true">${it.poster ? `<img src="${esc(it.poster)}" alt="">` : ''}</div>
      <div class="cover">${poster(it)}</div>
      <div class="about">
        <div class="t" contenteditable="plaintext-only" spellcheck="false" title="${t('Клікни, щоб перейменувати')}">${esc(it.title)}</div>
        ${kind || m.rating ? `<p class="meta">${kind}${m.rating ? ` <b>★ ${m.rating.toFixed(2)}</b>` : ''}</p>` : ''}
        ${m.genres?.length ? `<p class="meta">${m.genres.map(esc).join(', ')}</p>` : ''}
        <div class="go-row">${del ? `<button class="primary go" data-a="restore">${t('Повернути зі «Видалених»')}</button>`
          : `<button class="primary go" data-a="open" title="${it.openTabId ? t('Перейти до вкладки') : caughtUp(it) ? t('Відкрити сторінку') : `${t('Продовжити з серії')} ${next}`}">${ICONS.play}<span>${it.openTabId ? t('До вкладки') : caughtUp(it) ? t('Відкрити') : t('Серія {n}', { n: next })}</span></button>
             <button class="fav" data-a="fav" aria-pressed="${!!it.fav}" title="${it.fav ? t('Прибрати з улюбленого') : t('В улюблене')}" aria-label="${t('Улюблене')}">${ICONS.heart}</button>`}</div>
      </div>
      <div class="corner"><button class="icon-btn" data-a="menu" aria-haspopup="true" aria-expanded="${!!card.menu}" title="${t('Ще дії')}" aria-label="${t('Ще дії')}">${CARD_ICONS.dots}</button><button class="icon-btn close" title="${t('Закрити')}" aria-label="${t('Закрити')}">${ICONS.x}</button></div>
      <div class="cmenu" ${card.menu ? '' : 'hidden'}>
        ${acct.signedIn && !del ? item('recommend', CARD_ICONS.send, t('Порадити другу')) + item('share', CARD_ICONS.people, t('У спільний список')) + '<hr>' : ''}
        <a href="${esc(it.lastUrl || it.url)}" target="_blank" rel="noopener">${CARD_ICONS.out}${t('Сторінка на сайті')}</a>
        ${item('rename', CARD_ICONS.pen, t('Перейменувати'))}
        ${del ? '' : item('adult', CARD_ICONS.lock, it.adult ? t('Прибрати позначку 18+') : t('Позначити як 18+')) + '<hr>' + item('del', CARD_ICONS.bin, t('Видалити'), 'danger-text')}
      </div>
    </div>
    <div class="parts">
    ${del ? '' : adultHint(it)}
    <div class="statusbar" role="group" aria-label="${t('Список')}">${Object.entries(STATUSES).map(([k, v]) => `<button data-status="${k}" aria-pressed="${k === it.status}">${v}</button>`).join('')}</div>
    ${['done', 'dropped'].includes(it.status) || it.myRating ? `<section>
      <div class="ph"><h4>${t('Моя оцінка')}${it.status === 'dropped' ? t(' (кинуто)') : ''}</h4>${it.myRating ? `<span class="r">${it.myRating}/10</span>` : ''}</div>
      <div class="stars10">${Array.from({ length: 10 }, (_, k) => `<button data-my="${k + 1}" class="${k + 1 < it.myRating ? 'on' : ''}" aria-pressed="${it.myRating === k + 1}">${k + 1}</button>`).join('')}</div>
      <textarea data-f="review" aria-label="${t('Моя оцінка')}" placeholder="${t('Що сподобалось чи ні, кому порадити')}">${esc(it.review || '')}</textarea>
    </section>` : ''}
    <section>
      <div class="ph"><h4>${esc(progressText(it))}</h4>
        ${left ? `<span>${t('лишилось {n}', { n: left })}${remainH ? `, ≈ ${remainH}` : ''}</span>` : ''}
        ${fresh ? `<span class="r tag new">+${fresh} ${fresh === 1 ? t('нова серія') : t('нових')}</span>` : ''}
        ${m.status === 'ongoing' ? `<span class="${fresh ? '' : 'r'}">${t('вийшло')} ${m.aired}${m.nextDate ? `${t(', наступна')} ${esc(untilText(m.nextDate))}` : ''}</span>` : ''}</div>
      ${epsHtml(it)}
      <p class="tip">${t('Клік по номеру позначає все до цієї серії.')}</p>
      ${m.count ? '' : `<label class="total">${t('усього серій')} <input data-f="total" type="number" min="0" value="${it.total || ''}" placeholder="?"></label>`}
    </section>
    ${it.note || card.note ? `<section>
      <div class="ph"><h4>${t('Нотатка')}</h4></div>
      <textarea data-f="note" aria-label="${t('Нотатка')}" placeholder="${t('На чому зупинився, хто порадив, яка озвучка')}">${esc(it.note)}</textarea>
    </section>` : `<button class="add-note" data-more="note">+ ${t('Додати нотатку')}</button>`}
    ${m.description ? `<section><div class="ph"><h4>${t('Опис')}</h4></div><p class="desc ${card.desc ? 'all' : ''}">${esc(m.description)}</p>
      <button class="link" data-more="desc" hidden>${card.desc ? t('Згорнути') : t('Показати все')}</button></section>` : ''}
    ${m.order?.length > 1 ? `<section><div class="ph"><h4>${t('Порядок перегляду франшизи')}</h4></div><ol class="order">${m.order.map((o, n) => {
      const url = `${new URL(it.url).origin}/catalog/item/${o.url}`;
      const mine = it.url.includes(`/catalog/item/${o.url}`);
      const known = state.items.find(x => x.url.includes(`/catalog/item/${o.url}`) && x.status !== 'deleted');
      return `<li class="${mine ? 'me' : ''}"><i>${n + 1}</i><a href="${esc(url)}" target="_blank" rel="noopener">${esc(o.title || o.url)}</a><small>${esc(o.type || '')}</small>${
        mine ? '' : known ? `<span class="tag soft">${esc(STATUSES[known.status] || '')}</span>` : `<button data-plan="${esc(url)}" data-title="${esc(o.title)}">${t('В плани')}</button>`}</li>`;
    }).join('')}</ol></section>` : ''}
    </div>`;

  const desc = d.querySelector('.desc');
  if (desc) d.querySelector('[data-more=desc]').hidden = !card.desc && desc.scrollHeight <= desc.clientHeight + 1;
  const titleEl = d.querySelector('.t');
  titleEl.addEventListener('focus', () => editing = true);
  titleEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); } });
  titleEl.addEventListener('blur', () => {
    editing = false;
    const v = titleEl.textContent.trim();
    if (v && v !== it.title) upd(it.id, { title: v }); else titleEl.textContent = it.title;
  });
  const review = d.querySelector('[data-f=review]');
  review?.addEventListener('focus', () => editing = true);
  review?.addEventListener('blur', () => { editing = false; if (review.value !== (it.review || '')) upd(it.id, { review: review.value }); });
  const note = d.querySelector('[data-f=note]');
  note?.addEventListener('focus', () => editing = true);
  note?.addEventListener('blur', () => { editing = false; if (note.value !== it.note) upd(it.id, { note: note.value }); });
  d.querySelector('[data-f=total]')?.addEventListener('change', e => upd(it.id, { total: e.target.value }));
}

function cardMenu(open) {
  card.menu = open;
  $('drawer').querySelector('.cmenu').hidden = !open;
  $('drawer').querySelector('[data-a="menu"]').setAttribute('aria-expanded', String(open));
}

$('drawer').addEventListener('click', async e => {
  const it = byId(openId);
  if (!it) return;
  if (e.target.closest('.close')) return closeDrawer();
  if (e.target.closest('[data-a="menu"]')) return cardMenu(!card.menu);
  if (card.menu && !e.target.closest('.cmenu')) cardMenu(false);
  if (e.target.closest('.cmenu a, .cmenu button')) cardMenu(false);
  const pip = e.target.closest('[data-ep]');
  if (pip) {
    const n = +pip.dataset.ep;
    const max = it.watched.length ? Math.max(...it.watched) : 0;
    const list = n === max ? it.watched.filter(x => x !== n) : Array.from({ length: n }, (_, i) => i + 1);
    const patch = { watched: list };
    if (it.total && list.length >= it.total && it.status === 'watching') { patch.status = 'done'; toast(`${it.title}${t(': переглянуто до кінця')}`); }
    return upd(it.id, patch);
  }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.more) {
    const k = b.dataset.more;
    card[k] = !card[k];
    renderDrawer();
    return $('drawer').querySelector(k === 'note' ? '[data-f=note]' : `[data-more=${k}]`)?.focus();
  }
  if (b.dataset.a === 'rename') {
    const el = $('drawer').querySelector('.t');
    el.focus();
    return getSelection().selectAllChildren(el);
  }
  if (b.dataset.my) {
    const v = +b.dataset.my === it.myRating ? 0 : +b.dataset.my; // clicking the same score clears it
    await upd(it.id, { myRating: v });
    return toast(v ? `${t('Моя оцінка:')} ${v}/10` : t('Оцінку прибрано'));
  }
  if (b.dataset.status) {
    const from = it.status;
    await upd(it.id, { status: b.dataset.status });
    toast(`${it.title}: ${STATUSES[b.dataset.status]}`, () => upd(it.id, { status: from }));
  }
  if (b.dataset.plan) {
    await send({ type: 'add-url', url: b.dataset.plan, title: b.dataset.title, status: 'planned' });
    toast(`${t('Додано в «В планах»:')} ${b.dataset.title}`);
  }
  if (b.dataset.a === 'open') send({ type: 'open', id: it.id });
  if (b.dataset.a === 'recommend') return recommendDialog(it);
  if (b.dataset.a === 'share') return shareDialog(it);
  if (b.dataset.a === 'adult' || b.dataset.a === 'adult-yes') {
    const on = b.dataset.a === 'adult-yes' ? true : !it.adult;
    await upd(it.id, { adultMark: on });
    toast(on ? (state.settings.adult ? t('Позначено 18+: тайтл тепер у вкладці «18+»') : t('Позначено 18+. Друзі його не бачать; окрему вкладку можна ввімкнути в налаштуваннях (Контент 18+).'))
      : t('Позначку 18+ прибрано'));
    if (on && state.settings.adult) closeDrawer();
    return;
  }
  if (b.dataset.a === 'adult-no') { await upd(it.id, { adultHintDismissed: true }); return; }
  if (b.dataset.a === 'fav') { await upd(it.id, { fav: !it.fav }); toast(it.fav ? t('Прибрано з улюбленого') : t('Додано в улюблене')); }
  if (b.dataset.a === 'restore') {
    const r = await send({ type: 'restore', id: it.id });
    toast(`${t('Повернуто в «')}${STATUSES[r.item.status]}»`, () => send({ type: 'delete', id: it.id }));
  }
  if (b.dataset.a === 'del') {
    const r = await send({ type: 'delete', id: it.id });
    toast(`${t('Перенесено у «Видалені»:')} ${it.title}`, () => send({ type: 'restore', id: it.id, status: r.prevStatus }));
    closeDrawer();
  }
});
$('scrim').addEventListener('click', closeDrawer);

// Tile / schedule click: the play button resumes, anything else opens the drawer.
$('content').addEventListener('click', e => {
  const host = e.target.closest('[data-id]');
  if (!host) return;
  if (e.target.closest('[data-a="play"]')) { e.stopPropagation(); send({ type: 'open', id: host.dataset.id }); return; }
  const mv = e.target.closest('[data-move]');
  if (mv) {
    e.stopPropagation();
    const it = byId(host.dataset.id), prev = it.status;
    upd(it.id, { status: mv.dataset.move });
    toast(t('«{title}» → {list}', { title: it.title, list: STATUSES[mv.dataset.move] }), () => upd(it.id, { status: prev }));
    return;
  }
  if (e.target.closest('button')) return;
  openDrawer(host.dataset.id);
});
$('content').addEventListener('keydown', e => {
  const host = e.target.closest('[data-id]');
  if (host && e.key === 'Enter' && e.target === host) openDrawer(host.dataset.id);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && openId) { if (card.menu) { cardMenu(false); $('drawer').querySelector('[data-a="menu"]').focus(); } else closeDrawer(); }
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) {
    e.preventDefault();
    if ($('ctrl').hidden) go('find'); else $('q').focus();
  }
});

// ---------- navigation, stats ----------

function renderNav() {
  const items = state.items;
  const stale = items.filter(i => isStale(i, state.settings));
  const count = k => ['home', 'find', 'settings', 'admin', 'friends'].includes(k) ? '' : k === 'schedule' ? scheduleCount(items) : k === 'all' ? live().length : k === 'stale' ? stale.length
    : k === 'adult' ? state.adult.length : items.filter(i => i.status === k).length;
  const fresh = items.filter(i => i.status === 'watching' && newEpisodes(i) > 0).length;
  $('nav').innerHTML = VIEWS.map(([k, v]) => {
    if (k === 'stale' && !stale.length && view !== 'stale') return '';
    if (k === 'admin' || k === 'settings') return '';   // in the account row below
    if (k === 'friends' && !acct.signedIn) return '';
    if (k === 'adult' && !state.settings.adult) return '';
    if (k === 'schedule' && !scheduleCount(items) && view !== 'schedule') return '';
    if (k === 'recap') return recapYear() && state.settings.recap !== false ? `<button data-k="recap" class="recap-nav">✦ ${t('Підсумки {y}', { y: recapYear() })}</button>` : '';
    const sep = ['watching', 'all'].includes(k) ? '<div class="sep"></div>' : '';
    const wait = k === 'friends' ? friendsBadge(acct.userId) : 0;
    const extra = k === 'friends' ? (wait ? `<span class="pill" title="${t('Запити й поради')}">${wait}</span>` : '')
      : `<span class="cnt">${k === 'watching' && fresh ? `<span class="pill" title="${t('Нові серії')}">+${fresh} ${plural(fresh, 'newEps')}</span>` : ''}${count(k)}</span>`;
    return `${sep}<button data-k="${k}" class="${k === 'stale' ? 'stale-nav' : ''}" aria-current="${k === view}">${v}${extra}</button>`;
  }).join('');

  const all = live();
  const eps = all.reduce((s, i) => s + (i.watched || []).length, 0);
  const secs = all.reduce((s, i) => s + (i.watched || []).length * (i.meta?.epDuration || 24 * 60), 0);
  const done = items.filter(i => i.status === 'done').length;
  $('stats').innerHTML = `
    <p><b>${esc(hoursText(secs))}</b> ${eps} ${plural(eps, 'episodes')}</p>
    <div class="bar"><i style="width:${all.length ? (done / all.length * 100).toFixed(1) : 0}%"></i></div>
    <p>${t('переглянуто {d} з {n}', { d: done, n: all.length })}</p>`;
  $('stats').hidden = !all.length;
  renderMe();

  // genres across all listed titles
  const genres = new Map();
  for (const i of all) for (const g of i.meta?.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
  const cur = $('genre').value;
  $('genre').innerHTML = `<option value="">${t('Усі жанри')}</option>` +
    [...genres].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<option value="${esc(g)}" ${g === cur ? 'selected' : ''}>${esc(g)} (${n})</option>`).join('');
  $('genre').hidden = !genres.size;
}

// Who is signed in, how the sync is doing, settings and the admin panel.
function renderMe() {
  const icon = (k, label, svg) => `<button class="icon-btn" data-k="${k}" aria-current="${k === view}" title="${label}" aria-label="${label}">${svg}</button>`;
  const sync = acct.lastError ? t('помилка синхронізації') : acct.busy ? t('синхронізую…') : acct.lastSyncAt ? ago(acct.lastSyncAt) : t('ще не синхронізовано');
  $('meRow').innerHTML = (acct.signedIn
    ? `<span class="me-ava">${avatar(acct.email, acct.userId, 34)}<span class="dot ${acct.lastError ? 'err' : ''}"></span></span>
      <span class="me-who" title="${esc(acct.email)}, ${esc(acct.lastError || (acct.lastSyncAt ? t('синхронізовано ') + sync : sync))}"><b>${esc((acct.email || '').split('@')[0])}</b><small>${esc(sync)}</small></span>`
    : `<button class="me-in" data-k="settings">${t('Увійти')}</button>`)
    + icon('settings', t('Налаштування'), GEAR) + (isStaff() ? icon('admin', t('Адмін-панель'), SHIELD) : '');
}

const SHIELD = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M10 2l6.5 2.5v5c0 4-2.8 7.2-6.5 8.5C6.3 16.7 3.5 13.5 3.5 9.5v-5L10 2zm-1 10.6l4.6-4.6-1.1-1.1L9 10.4 7.5 8.9 6.4 10l2.6 2.6z"/></svg>';
const GEAR = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M11.3 2l.4 2.1c.5.2 1 .5 1.4.8l2-.8 1.3 2.3-1.6 1.4c.1.5.1 1.1 0 1.6l1.6 1.4-1.3 2.3-2-.8c-.4.3-.9.6-1.4.8L11.3 18H8.7l-.4-2.1c-.5-.2-1-.5-1.4-.8l-2 .8-1.3-2.3 1.6-1.4a5 5 0 0 1 0-1.6L3.6 6.2l1.3-2.3 2 .8c.4-.3.9-.6 1.4-.8L8.7 2h2.6zM10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>';

// ---------- render ----------

let firstPaint = true;

async function render(force) {
  const t0 = performance.now(), first = firstPaint;
  try { await renderInner(force); }
  finally {
    // timings for the admin panel's Performance card (numbers only)
    if (first) send({ type: 'perf-page', name: 'dashboard', ms: performance.now(), heapMB: heapMB() }).catch(() => {});
    else send({ type: 'perf-page', name: 'dashboard-render', ms: performance.now() - t0 }).catch(() => {});
  }
}
const heapMB = () => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : 0;

const GREETINGS = {
  newyear: () => t('З Новим роком! 🎄'),
  valentine: () => t('З Днем закоханих! ♥'),
  halloween: () => t('Щасливого Гелловіну! 🎃'),
  birthday: () => t('З днем народження! 🎉'),
};
const greeting = h => GREETINGS[h]?.() || '';

// New Year: a string of blinking bulbs across the top of the page (drawn 1:1 in px, clipped).
function garland(on) {
  let g = document.querySelector('.garland');
  if (!on) { g?.remove(); return; }
  if (g) return;
  const cols = ['#ffd23f', '#e8484d', '#3fa7ff', '#7ee06b', '#ff8ad8'];
  const swags = Math.ceil(Math.max(screen.width, innerWidth) / 200), W = swags * 200;
  const wire = Array.from({ length: swags }, (_, k) => `Q${(k + .5) * 200} 20 ${(k + 1) * 200} 2`).join(' ');
  const bulbs = Array.from({ length: swags * 8 }, (_, k) => {
    const u = ((k % 8) + .5) / 8, x = (k + .5) * 25, y = 2 + 36 * u * (1 - u);   // follows the wire's swag
    return `<ellipse class="bulb" cx="${x}" cy="${y + 4}" rx="3.5" ry="5" fill="${cols[k % cols.length]}"/>`;
  }).join('');
  g = document.createElement('div');
  g.className = 'garland'; g.setAttribute('aria-hidden', 'true');
  g.innerHTML = `<svg width="${W}" height="22" viewBox="0 0 ${W} 22"><path d="M0 2 ${wire}" fill="none" stroke="#2f6b3a" stroke-width="1.5"/>${bulbs}</svg>`;
  document.body.append(g);
}

async function renderInner(force) {
  state = await getState();
  splitAdult();
  if (view === 'adult' && !state.settings.adult) view = 'all';
  if ((state.settings.lang || 'en') !== getLang()) { setLang(state.settings.lang || 'en'); return location.reload(); }
  applyTheme(state.settings, state.items);
  startSeason(resolveSeason(state.settings));
  recolorSeason();
  garland(holidayOf(state.settings) === 'newyear');
  if (openId && !(editing && $('drawer').contains(document.activeElement))) renderDrawer();   // never under the user's typing
  if (editing && !force) return;
  if (view === 'friends' && !force) return;   // network-backed page: refresh only on demand
  if ((view === 'settings' || view === 'admin' || view === 'friends') && !force && document.activeElement?.closest?.('.settings')) return;
  // Local, instant answer; the role is re-read from Supabase in the background (never block the page on the network).
  acct = await send({ type: 'account-status' }).catch(() => acct);
  if (firstPaint && acct.signedIn) {
    send({ type: 'account-status', fresh: true }).then(a => { if (a && a.role !== acct.role) { acct = a; render(true); } }).catch(() => {});
  }
  if (view === 'admin' && !isStaff()) { view = 'settings'; history.replaceState(null, '', '?view=settings'); }
  renderNav();
  const label = Object.fromEntries(VIEWS)[view] || '';
  $('h1').textContent = label;
  $('sub').textContent = view === 'home'
    ? `${greeting(holidayOf(state.settings)) || `${t('Зараз пора року:')} ${SEASON_NAMES[seasonOf()]}.`}${live().filter(i => i.status === 'watching').length ? ` ${t('У «Дивлюсь»')} ${live().filter(i => i.status === 'watching').length} ${t('тайтл(ів).')}` : ''}`
    : SUBS[view] || '';
  $('ctrl').hidden = ['home', 'find', 'schedule', 'settings', 'admin', 'friends'].includes(view);
  const box = $('content');
  box.innerHTML = '';
  box.classList.toggle('enter', firstPaint);
  firstPaint = false;
  if (view === 'home') renderHome(box);
  else if (view === 'schedule') renderSchedule(box, live());
  else if (view === 'find') renderFind(box);
  else if (view === 'settings') {
    await renderSettings(box);
    $('authForm')?.addEventListener('submit', onAuthSubmit);
    paintAccounts();
    paintUpdFolder();
    paintUpdStatus();
  }
  else if (view === 'admin') { await renderAdmin(box); loadUsers(); loadPerf(); paintQaSwitch(); }
  else if (view === 'friends') {
    if (!acct.signedIn) { box.innerHTML = `<div class="empty">${t('Друзі доступні після входу в акаунт.')}</div>`; return; }
    await renderFriends(box, (h, sub) => { $('h1').textContent = h; $('sub').textContent = sub; });
  }
  else renderList(box);
}

function go(k) {
  view = k;
  history.replaceState(null, '', `?view=${k}`);
  window.scrollTo(0, 0);
  render(true);
}

const showRecap = () => openRecap(state.all || state.items, recapYear(), { motion: state.settings.motion !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches });
$('nav').addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k;
  if (k === 'recap') return showRecap();
  if (k) go(k);
});
$('meRow').addEventListener('click', e => { const k = e.target.closest('button')?.dataset.k; if (k) go(k); });
$('q').addEventListener('input', () => render(true));
$('genre').addEventListener('change', () => render(true));
$('favOnly').addEventListener('click', e => {
  const b = e.currentTarget;
  b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  render(true);
});
$('sort').addEventListener('change', () => { try { localStorage.setItem('sort', $('sort').value); } catch {} render(true); });
try { const s = localStorage.getItem('sort'); if (s) $('sort').value = s; } catch {}

// ---------- add dialog ----------

$('openAdd').addEventListener('click', () => { $('addDialog').showModal(); $('bulk').focus(); });
$('addForm').addEventListener('submit', async e => {
  if (e.submitter?.value !== 'add') return;
  e.preventDefault();
  const urls = $('bulk').value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
  if (!urls.length) return toast(t('Не бачу жодного посилання, що починається з http'));
  let added = 0;
  for (const url of urls) {
    const r = await send({ type: 'add-url', url, status: $('bulkStatus').value });
    if (!r.existed) added++;
  }
  $('bulk').value = '';
  $('addDialog').close();
  toast(`${t('Додано:')} ${added}${urls.length - added ? `${t(', вже були в списку:')} ${urls.length - added}` : ''}`);
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.settings) return render(true); // appearance changes apply immediately
  if (ch.items || ch.progress) render();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => recolorSeason());
await render(true);
if (params.get('id') && byId(params.get('id'))) openDrawer(params.get('id'));
setInterval(() => render(), 60000);
if (acct.signedIn && view !== 'friends') setTimeout(loadBadge, 1500);

renderUpdate($('upd'), { updater: { run: Updater.updateNow } });
if (params.get('update')) $('upd').scrollIntoView({ block: 'center' });
