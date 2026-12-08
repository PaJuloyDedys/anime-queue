import { renderUpdate } from '../shared/update-ui.js';
import * as Updater from './updater.js';
import { ANIME_SITES, checkSite, customHosts, adultHosts } from '../shared/sites.js';
import { parseExport, openImport } from './import-yummy.js';
import { initFriends, renderFriends, onFriendsClick, onFriendsSubmit, recommendDialog, shareDialog } from './friends-view.js';
import {
  getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode,
  newEpisodes, untilText, hoursText, ICONS,
  loaderHtml
} from '../shared/store.js';
import { THEMES, MODES, SEASONS, SEASON_NAMES, applyTheme, resolveTheme, resolveSeason, seasonOf, startSeason, recolorSeason } from '../shared/theme.js';
import { t, plural, setLang, getLang, translateDom, locale, LANGS } from '../shared/i18n.js';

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
  ...Object.entries(STATUSES),
  ['stale', t('Застигло')],
  ['all', t('Усі тайтли')],
  ['adult', '18+'],
  ['deleted', t('Видалені')],
  ['friends', t('Друзі')],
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
  adult: t('Тайтли з 18+ сайтів. Їх немає в інших списках, і друзі їх не бачать.'),
  all: t('Усе, крім видаленого.'),
  deleted: t('Усе, що ти видаляв. Звідси можна повернути будь-який тайтл.'),
  settings: t('Акаунт, вигляд і списки.'),
  admin: t('Діагностика, резервні копії, сайти й тестові події. Видно лише адміну та QA.')
};
let acct = { signedIn: false, role: '' };
const isStaff = () => acct.signedIn && (acct.role === 'admin' || acct.role === 'qa');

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
    b.textContent = t('Скасувати');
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
  const ongoing = items.filter(i => ['watching', 'paused', 'planned'].includes(i.status) && i.meta?.status === 'ongoing')
    .sort((a, b) => (a.meta.nextDate || Infinity) - (b.meta.nextDate || Infinity));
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

  if (ongoing.length) {
    const s = sec(t('Розклад онгоінгів'), t('коли вийде наступна серія'));
    const g = document.createElement('div');
    g.className = 'schedule';
    for (const it of ongoing.slice(0, 12)) {
      const m = it.meta;
      const d = document.createElement('div');
      d.className = 'sched'; d.dataset.id = it.id; d.tabIndex = 0;
      const when = m.nextDate ? new Date(m.nextDate) : null;
      d.innerHTML = `${poster(it)}
        <div class="w"><b>${esc(it.title)}</b><span>${t('вийшло')} ${m.aired}${m.count ? ` ${t('з')} ${m.count}` : ''}${t(', переглянуто')} ${it.watched.length}</span></div>
        <div class="when">${when ? `<b>${when.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}</b>${esc(untilText(m.nextDate))}` : t('дата невідома')}</div>`;
      g.append(d);
    }
    s.append(g);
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
    box.innerHTML = `<div class="empty">${q || genre || favOnly ? t('Нічого не знайдено.') : view === 'deleted' ? t('Видалених немає.') : t('Тут поки порожньо.')}</div>`;
    if (bar) box.prepend(bar);
    return;
  }
  tilesHtmlInto(box, list);
  if (bar) box.prepend(bar);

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

function openDrawer(id) {
  openId = id;
  history.replaceState(null, '', `?view=${view}&id=${id}`);
  renderDrawer();
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('scrim').hidden = false;
  $('drawer').querySelector('.close')?.focus();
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

function renderDrawer() {
  const it = byId(openId);
  const d = $('drawer');
  if (!it) { if (openId) closeDrawer(); return; }
  const del = it.status === 'deleted';
  const next = resumeEpisode(it);
  const m = it.meta || {};
  const left = it.total ? Math.max(0, it.total - it.watched.length) : 0;
  const remainH = left && m.epDuration ? hoursText(left * m.epDuration) : '';
  d.innerHTML = `
    <button class="icon-btn close" aria-label="${t('Закрити')}">${ICONS.x}</button>
    <div class="hero">
      ${poster(it)}
      <div>
        <div class="t" contenteditable="plaintext-only" spellcheck="false" title="${t('Клікни, щоб перейменувати')}">${esc(it.title)}</div>
        <div class="chips">${chipsHtml(it, { full: true })}</div>
        ${del ? `<button class="primary" data-a="restore">${t('Повернути зі «Видалених»')}</button>`
          : `<div class="hero-acts"><button class="primary" data-a="open">${it.openTabId ? t('Перейти до вкладки') : caughtUp(it) ? t('Відкрити сторінку') : `${t('Продовжити з серії')} ${next}`}</button>
             ${acct.signedIn ? `<button data-a="recommend" title="${t('Порадити другу')}">${t('Порадити')}</button><button data-a="share" title="${t('У спільний список')}">${t('У спільний')}</button>` : ''}
             <button class="fav-btn" data-a="fav" aria-pressed="${!!it.fav}" title="${it.fav ? t('Прибрати з улюбленого') : t('В улюблене')}" aria-label="${t('Улюблене')}">♥</button></div>`}
      </div>
    </div>
    <div class="sec">
      <h4>${t('Серії: клік по номеру ставить «переглянуто до цієї»')}</h4>
      ${stripHtml(it, { interactive: true, max: 400, numbers: true })}
      <div class="line">
        <span>${esc(progressText(it))}${left ? `${t(', лишилось')} ${left}${remainH ? ` (≈ ${remainH})` : ''}` : ''}</span>
        ${m.status === 'ongoing' ? `<span>${t('вийшло')} ${m.aired}${m.nextDate ? `${t(', наступна')} ${esc(untilText(m.nextDate))}` : ''}</span>` : ''}
        ${m.count ? '' : `<label>${t('усього серій')} <input data-f="total" type="number" min="0" value="${it.total || ''}" placeholder="?"></label>`}
      </div>
    </div>
    <div class="sec">
      <h4>${t('Список')}</h4>
      <div class="statusbar">${Object.entries(STATUSES).map(([k, v]) => `<button data-status="${k}" aria-pressed="${k === it.status}">${v}</button>`).join('')}</div>
    </div>
    ${['done', 'dropped'].includes(it.status) || it.myRating ? `<div class="sec">
      <h4>${t('Моя оцінка')}${it.status === 'dropped' ? t(' (кинуто)') : ''}</h4>
      <div class="stars10">${Array.from({ length: 10 }, (_, k) => `<button data-my="${k + 1}" aria-pressed="${it.myRating === k + 1}">${k + 1}</button>`).join('')}</div>
      <textarea data-f="review" placeholder="${t('Що сподобалось чи ні, кому порадити')}">${esc(it.review || '')}</textarea>
    </div>` : ''}
    <div class="sec">
      <h4>${t('Нотатка')}</h4>
      <textarea data-f="note" placeholder="${t('На чому зупинився, хто порадив, яка озвучка')}">${esc(it.note)}</textarea>
    </div>
    ${m.description ? `<div class="sec"><h4>${t('Опис')}</h4><p class="desc">${esc(m.description)}</p></div>` : ''}
    ${m.order?.length > 1 ? `<div class="sec"><h4>${t('Порядок перегляду франшизи')}</h4><div class="order">${m.order.map(o => {
      const url = `${new URL(it.url).origin}/catalog/item/${o.url}`;
      const mine = it.url.includes(`/catalog/item/${o.url}`);
      const known = state.items.find(x => x.url.includes(`/catalog/item/${o.url}`) && x.status !== 'deleted');
      return `<div class="${mine ? 'me' : ''}"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(o.title || o.url)}</a>${o.type ? `<span class="tag plain">${esc(o.type)}</span>` : ''}${
        mine ? '' : known ? `<span class="tag soft">${esc(STATUSES[known.status] || '')}</span>` : `<button data-plan="${esc(url)}" data-title="${esc(o.title)}">${t('В плани')}</button>`}</div>`;
    }).join('')}</div></div>` : ''}
    <div class="foot">
      <a href="${esc(it.lastUrl || it.url)}" target="_blank" rel="noopener">${t('Відкрити сторінку на сайті')}</a>
      ${del ? '' : `<button class="quiet danger-text" data-a="del">${t('Видалити')}</button>`}
    </div>`;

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
  note.addEventListener('focus', () => editing = true);
  note.addEventListener('blur', () => { editing = false; if (note.value !== it.note) upd(it.id, { note: note.value }); });
  d.querySelector('[data-f=total]')?.addEventListener('change', e => upd(it.id, { total: e.target.value }));
}

$('drawer').addEventListener('click', async e => {
  const it = byId(openId);
  if (!it) return;
  if (e.target.closest('.close')) return closeDrawer();
  const pip = e.target.closest('.pip');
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
  if (e.key === 'Escape' && openId) closeDrawer();
  if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) {
    e.preventDefault(); $('q').focus();
  }
});

// ---------- navigation, stats ----------

function renderNav() {
  const items = state.items;
  const stale = items.filter(i => isStale(i, state.settings));
  const count = k => ['home', 'settings', 'admin', 'friends'].includes(k) ? '' : k === 'all' ? live().length : k === 'stale' ? stale.length
    : k === 'adult' ? state.adult.length : items.filter(i => i.status === k).length;
  const fresh = items.filter(i => i.status === 'watching' && newEpisodes(i) > 0).length;
  $('nav').innerHTML = VIEWS.map(([k, v]) => {
    if (k === 'stale' && !stale.length && view !== 'stale') return '';
    if (k === 'admin' && !isStaff()) return '';
    if (k === 'friends' && !acct.signedIn) return '';
    if (k === 'adult' && !state.settings.adult) return '';
    const sep = ['watching', 'stale', 'deleted'].includes(k) ? '<div class="sep"></div>' : '';
    const extra = k === 'watching' && fresh ? `<span class="new" title="${t('Нові серії')}">+${fresh}</span>`
      : k === 'settings' ? `<span class="gear" aria-hidden="true">${GEAR}</span>`
      : k === 'admin' ? `<span class="gear" aria-hidden="true">${SHIELD}</span>`
      : k === 'friends' ? `<span class="gear" aria-hidden="true">${PEOPLE}</span>` : `<span>${count(k)}</span>`;
    return `${sep}<button data-k="${k}" class="${k === 'stale' ? 'stale-nav' : ''}${['settings', 'admin', 'friends'].includes(k) ? ' settings-nav' : ''}" aria-current="${k === view}">${v}${extra}</button>`;
  }).join('');

  const all = live();
  const eps = all.reduce((s, i) => s + (i.watched || []).length, 0);
  const secs = all.reduce((s, i) => s + (i.watched || []).length * (i.meta?.epDuration || 24 * 60), 0);
  $('stats').innerHTML = `
    <div><b>${eps}</b><span>${t('серій переглянуто')}</span></div>
    <div><b>${hoursText(secs).replace(t(' год'), '')}</b><span>${t('годин перегляду')}</span></div>
    <div><b>${items.filter(i => i.status === 'done').length}</b><span>${t('досмотрено')}</span></div>
    <div><b>${all.length}</b><span>${t('тайтлів у списках')}</span></div>`;

  // genres across all listed titles
  const genres = new Map();
  for (const i of all) for (const g of i.meta?.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
  const cur = $('genre').value;
  $('genre').innerHTML = `<option value="">${t('Усі жанри')}</option>` +
    [...genres].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<option value="${esc(g)}" ${g === cur ? 'selected' : ''}>${esc(g)} (${n})</option>`).join('');
  $('genre').hidden = !genres.size;
}

const PEOPLE = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm6.5 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1 16c0-2.8 2.7-5 6-5s6 2.2 6 5v1H1v-1zm13 1v-1c0-1.6-.6-3-1.7-4 .4-.1.8-.1 1.2-.1 2.5 0 4.5 1.8 4.5 4.1v1H14z"/></svg>';
const SHIELD = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M10 2l6.5 2.5v5c0 4-2.8 7.2-6.5 8.5C6.3 16.7 3.5 13.5 3.5 9.5v-5L10 2zm-1 10.6l4.6-4.6-1.1-1.1L9 10.4 7.5 8.9 6.4 10l2.6 2.6z"/></svg>';
const GEAR = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M11.3 2l.4 2.1c.5.2 1 .5 1.4.8l2-.8 1.3 2.3-1.6 1.4c.1.5.1 1.1 0 1.6l1.6 1.4-1.3 2.3-2-.8c-.4.3-.9.6-1.4.8L11.3 18H8.7l-.4-2.1c-.5-.2-1-.5-1.4-.8l-2 .8-1.3-2.3 1.6-1.4a5 5 0 0 1 0-1.6L3.6 6.2l1.3-2.3 2 .8c.4-.3.9-.6 1.4-.8L8.7 2h2.6zM10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>';

// ---------- settings page ----------

function seg(name, options, current) {
  return `<div class="segset" role="radiogroup" data-set="${name}">${Object.entries(options).map(([k, v]) =>
    `<button role="radio" data-v="${k}" aria-checked="${k === current}">${v}</button>`).join('')}</div>`;
}

const REASONS = { 'before-sign-in': t('перед входом'), auto: t('щоденна'), manual: t('вручну'), update: t('перед оновленням'), 'before-import': t('перед імпортом'), 'before-purge': t('перед очищенням'), 'before-restore': t('перед відновленням') };

async function renderSettings(box) {
  const s = state.settings;
  const resolved = resolveTheme(s, state.items);
  const all = live();
  const eps = all.reduce((n, i) => n + (i.watched || []).length, 0);
  box.innerHTML = `
  <div class="settings">
    <div class="col">
    <section class="card account" id="account">${accountHtml(acct, all.length, eps)}</section>
    <section class="card">
      <h2>${t('Дані')}</h2>
      <div class="row"><div><b>${t('Експорт')}</b><p>${t('Увесь список з прогресом, нотатками й даними про тайтли в одному файлі JSON.')}</p></div>
        <div class="btns"><button class="primary" id="export">${t('Експортувати')}</button></div></div>
      <div class="row"><div><b>${t('Оновлення в один клік')}</b><p id="updFolderText">${t('Підключи папку, у якій лежить розширення, і нові версії встановлюватимуться кнопкою «Оновити».')}</p></div>
        <div class="btns"><button id="updFolder">${t('Підключити папку')}</button></div></div>
      <div class="row"><div><b>${t('Статистика продуктивності')}</b><p>${t('Раз на добу надсилати адміну цифри про швидкість розширення: час відкриття сторінок, збереження, розмір списку. Без назв тайтлів і посилань.')}</p></div>
        <label class="switch"><input type="checkbox" id="shareStats" ${state.settings.shareStats !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Імпорт з YummyAnime')}</b><p>${t('Перенеси свої списки з профілю YummyAnime: файл JSON з експорту списку. Перед імпортом обереш, що дивишся зараз.')}</p></div>
        <div class="btns"><button id="ymImport">${t('Обрати файл')}</button></div></div>
      <input type="file" id="ymFile" accept="application/json,.json" hidden>
      ${isStaff() ? `<p class="lead"><button class="link" id="toAdmin">${t('Імпорт JSON і резервні копії — в адмін-панелі')}</button></p>` : ''}
    </section>

    <section class="card">
      <h2>${t('Списки')}</h2>
      <div class="row"><div><b>${t('«Давно не відкривав»')}</b><p>${t('Через скільки днів тайтл у «Дивлюсь» вважається застиглим.')}</p></div>
        <label class="num"><input id="staleDays" type="number" min="1" max="365" value="${s.staleDays}"> ${t('дн')}</label></div>
      <div class="row"><div><b>${t('Сповіщення про додані тайтли')}</b><p>${t('Коли тайтл додається після закриття вкладки, Windows коротко показує сповіщення. Клік відкриває картку тайтлу.')}</p></div>
        <label class="switch"><input type="checkbox" id="notifyAdds" ${s.notifyAdds !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Контент 18+')}</b><p>${t('Окрема вкладка «18+» для тайтлів з 18+ сайтів (HentaiHub, HentaiLib і твої сайти з позначкою 18+). Поки вимкнено, такі тайтли лежать у звичайних списках. Друзі їх не бачать у будь-якому разі.')}</p></div>
        <label class="switch"><input type="checkbox" id="adultOn" ${s.adult ? 'checked' : ''}><span></span></label></div>
    </section>

    <section class="card" id="sitesCard">${sitesHtml(s)}</section>

    </div>
    <div class="col">
    <section class="card">
      <h2>${t('Вигляд')}</h2>
      <div class="row"><div><b>${t('Мова')}</b><p>Language / Мова / Язык</p></div>${seg('lang', LANGS, s.lang || 'en')}</div>
      <div class="row"><div><b>${t('Тема')}</b><p>${t('«Авто» бере тему сайту, з якого більшість твоїх тайтлів. Зараз:')} ${esc(THEMES[resolved])}.</p></div>
        <div class="swatches" data-set="theme">${Object.entries(THEMES).map(([k, v]) =>
          `<button class="swatch sw-${k}" data-v="${k}" aria-pressed="${k === (s.theme || 'auto')}"><i></i>${v}</button>`).join('')}</div></div>
      <div class="row"><div><b>${t('Режим')}</b><p>${t('Світлий, темний або як у системі.')}</p></div>${seg('mode', MODES, s.mode || 'system')}</div>
      <div class="row"><div><b>${t('Сезонне оформлення')}</b><p>${t('Сніг, сакура, світлячки чи листя на фоні. «Авто» змінює сезон за датою, зараз')} ${SEASON_NAMES[seasonOf()]}.</p></div>${seg('season', SEASONS, s.season || 'auto')}</div>
      <div class="row"><div><b>${t('Анімації')}</b><p>${t('Вимикає рух в інтерфейсі й сезонні частинки.')}</p></div>
        <label class="switch"><input type="checkbox" id="motion" ${s.motion !== false ? 'checked' : ''}><span></span></label></div>
    </section>

    </div>
  </div>`;
}

// ---------- admin panel ----------
// Visible only to admin and QA. The role comes from the Supabase profile (re-read on load),
// and the background re-checks it for every risky action, so hiding the UI is not the only guard.

const QA_TOOLS = [
  ['add', t('Фейкове автододавання'), t('Новий тайтл «QA Test N», ніби закрили вкладку.')],
  ['episode', t('Нова серія'), t('Сповіщення про нову серію для випадкового тайтлу з «Дивлюсь».')],
  ['season', t('Новий сезон'), t('Сповіщення про продовження з фейковим посиланням.')],
  ['finished', t('Серіал завершено'), t('Сповіщення, що тайтл вийшов повністю.')],
  ['rate', t('Запит оцінки'), t('Переводить тайтл у «Досмотрено», щоб з’явилась картка оцінки.')],
  ['seed', t('Тестовий набір'), t('Додає 7 справжніх тайтлів з YummyAnime у різні списки.')],
  ['stress', t('Стрес-тест: 1000 тайтлів'), t('Додає 1000 тестових тайтлів і заміряє, скільки триває збереження й читання списку.')],
  ['stress-clear', t('Прибрати стрес-тайтли'), t('Видаляє лише тайтли, додані стрес-тестом.')],
  ['clear-notes', t('Очистити сповіщення'), t('Прибирає всі сповіщення з дзвіночка.')],
  ['wipe', t('Очистити список QA'), t('Видаляє всі тайтли цього акаунта.')]
];

function releaseCard(r) {
  const notes = r.localNotes ? (r.localNotes[getLang()] || r.localNotes.en || []) : [];
  const published = r.latest && r.latest === r.current;
  const newer = r.latest && !published && r.latest.localeCompare(r.current, undefined, { numeric: true }) > 0;
  return `<section class="card">
      <h2>${t('Релізи')}</h2>
      <p class="lead">${t('Публікація пакує цю версію розширення в zip, кладе в сховище Supabase і показує всім користувачам плашку оновлення з описом змін.')}</p>
      <div class="diag">${kv(t('Ця версія'), esc(r.current))}${kv(t('Опублікована'), esc(r.latest || '—'))}</div>
      ${notes.length ? `<details class="relnotes" open><summary>${t('Опис змін для {v}', { v: esc(r.current) })}</summary><ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>`
        : `<p class="auth-error">${t('Немає опису змін для {v} у release-notes.json', { v: esc(r.current) })}</p>`}
      ${newer ? `<p class="auth-error">${t('Опублікована версія новіша за цю. Онови своє розширення перед публікацією.')}</p>` : ''}
      <div class="btns">
        <button class="primary" id="publish" ${!notes.length || newer ? 'disabled' : ''} data-again="${published ? 1 : ''}">${published ? t('Опублікувати {v} ще раз', { v: esc(r.current) }) : t('Опублікувати {v}', { v: esc(r.current) })}</button>
        <button id="copyLink" ${r.latest ? '' : 'disabled'}>${t('Скопіювати посилання для друга')}</button>
        <button id="checkUpd">${t('Перевірити оновлення')}</button>
      </div>
    </section>`;
}

function kv(label, value) { return `<div><span>${label}</span><b>${value}</b></div>`; }

async function renderAdmin(box) {
  if (!isStaff()) { box.innerHTML = `<div class="empty">${t('Немає доступу. Адмін-панель доступна лише адміну та QA-акаунту.')}</div>`; return; }
  box.innerHTML = loaderHtml(t('Завантажую…'));
  let diag, backups = [], rel = {};
  try { [diag, { backups = [] }, rel] = await Promise.all([send({ type: 'diag' }), send({ type: 'backups-list' }), send({ type: 'update-status' })]); }
  catch (x) { box.innerHTML = `<div class="empty">${esc(x.message)}</div>`; return; }
  const s = state.settings;
  const qa = acct.role === 'qa';
  const when = ts => ts ? new Date(ts).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  box.innerHTML = `
  <div class="settings">
    <div class="col">
    <section class="card">
      <h2>${t('Діагностика')}</h2>
      <div class="diag">
        ${kv(t('Версія'), esc(diag.version))}${kv(t('Роль'), ROLE[diag.role] || '—')}${kv(t('Мова'), esc(diag.lang || 'en'))}
        ${kv(t('Тайтлів'), diag.total)}${Object.entries(STATUSES).map(([k, v]) => kv(v, diag.counts[k] || 0)).join('')}
        ${kv(t('Сповіщень'), `${diag.activeNotes} / ${diag.notes}`)}${kv(t('Відкритих вкладок'), diag.openTabs)}
        ${kv(t('Сховище'), `${(diag.bytes / 1024).toFixed(1)} KB`)}${kv(t('Синхронізація'), when(diag.lastSyncAt))}${kv(t('Дані з YummyAnime'), when(diag.lastMetaAt))}
      </div>
      ${diag.lastError ? `<p class="auth-error">${t('Остання помилка:')} ${esc(diag.lastError)}</p>` : ''}
      <div class="btns"><button id="syncNow">${t('Синхронізувати')}</button><button id="refresh">${t('Оновити дані з YummyAnime')}</button></div>
    </section>

    <section class="card" id="perfCard">${loaderHtml(t('Завантажую…'))}</section>

    ${acct.role === 'admin' ? `<section class="card"><h2>${t('Користувачі')}</h2><p class="lead">${t('Адмін керує всім, QA тестує на власному списку, користувач бачить лише базові налаштування. Свою роль змінити не можна.')}</p><div id="users" class="users muted">${loaderHtml(t('Завантажую…'))}</div></section>` : ''}



    </div>
    <div class="col">
    ${acct.role === 'admin' ? releaseCard(rel) : ''}
    <section class="card">
      <h2>${t('Тестові події')}</h2>
      ${qa ? `<p class="lead">${t('Це QA-акаунт: події створюються в його власному списку й синхронізуються лише в нього.')}</p>`
        : `<p class="lead">${t('Події з даними доступні лише в QA-акаунті.')}</p>`}
      <div class="tools">
        <button data-qa="flash"><b>${t('«+1» на іконці')}</b><span>${t('Зелений спалах, як після автододавання.')}</span></button>
        <button data-qa="bell"><b>${t('Сповіщення на іконці')}</b><span>${t('Помаранчева крапка в правому верхньому куті.')}</span></button>
        ${QA_TOOLS.map(([k, label, hint]) => `<button data-qa="${k}" ${qa ? '' : 'disabled'} class="${k === 'wipe' ? 'danger-text' : ''}"><b>${label}</b><span>${hint}</span></button>`).join('')}
      </div>
    </section>

    <section class="card">
      <h2>${t('Дані й резервні копії')}</h2>
      <div class="row"><div><b>${t('Імпорт')}</b><p>${t('Додає записи з файлу JSON і пропускає дублікати. Перед імпортом робиться копія.')}</p></div>
        <div class="btns"><button id="import">${t('Імпортувати')}</button></div></div>
      <input type="file" id="file" accept="application/json,.json" hidden>
      <div class="row"><div><b>${t('Автоматичні копії')}</b><p>${t('Щодня та перед імпортом, очищенням чи оновленням розширення. Зберігаються останні 10.')}</p></div>
        <div class="btns"><button id="backupNow">${t('Зробити копію зараз')}</button></div></div>
      <ul class="backups">${backups.length ? backups.map(b => `
        <li><span><b>${new Date(b.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> ${esc(REASONS[b.reason] || b.reason)}, ${b.count} ${t('тайтл(ів)')}</span>
          <span><button class="quiet" data-dl="${b.at}">${t('Завантажити')}</button><button class="quiet" data-restore="${b.at}">${t('Відновити')}</button></span></li>`).join('')
        : `<li class="muted">${t('Копій ще немає.')}</li>`}</ul>
    </section>

    </div>
  </div>`;
}

// ---------- performance (admin panel) ----------

const PERF_ROWS = [
  ['page:dashboard', () => t('Відкриття дашборду')], ['page:dashboard-render', () => t('Перемальовка дашборду')],
  ['page:popup', () => t('Відкриття попапа')], ['mutate', () => t('Збереження списку')],
  ['sync', () => t('Синхронізація')], ['meta', () => t('Оновлення даних з YummyAnime')]
];
// p95 above these (ms) is highlighted
const SLOW = { 'page:dashboard': 1500, 'page:dashboard-render': 800, 'page:popup': 800, mutate: 300 };
const ms = v => v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;

function perfTable(metrics) {
  // network or bulk actions are slow by nature: leave them out of "slowest actions"
  const LONG = /^msg:(sync-now|qa|publish|import|import-yummy|sign-|perf-|refresh-meta|friend|list-|recommend|rec-|admin-|update-check|search|backup-)/;
  const msgs = Object.entries(metrics).filter(([k]) => k.startsWith('msg:') && !LONG.test(k)).sort((a, b) => b[1].p95 - a[1].p95).slice(0, 5)
    .map(([k]) => [k, () => t('Дія «{a}»', { a: k.slice(4) })]);
  const rows = [...PERF_ROWS, ...msgs].filter(([k]) => metrics[k]);
  if (!rows.length) return `<p class="lead">${t('Ще немає замірів. Попрацюй з розширенням кілька хвилин.')}</p>`;
  return `<table class="perf"><thead><tr><th>${t('Що')}</th><th>${t('разів')}</th><th>${t('типово')}</th><th>95%</th><th>${t('макс.')}</th></tr></thead><tbody>
    ${rows.map(([k, label]) => { const m = metrics[k]; return `<tr><td>${esc(label())}</td><td>${m.n}</td><td>${ms(m.p50)}</td><td class="${SLOW[k] && m.p95 > SLOW[k] ? 'slow' : ''}">${ms(m.p95)}</td><td>${ms(m.max)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

async function loadPerf() {
  const card = $('perfCard');
  if (!card) return;
  let snap, users = null;
  try {
    snap = await send({ type: 'perf' });
    if (acct.role === 'admin') users = (await send({ type: 'perf-users' }).catch(() => null))?.users || null;
  } catch (x) { card.innerHTML = `<h2>${t('Продуктивність')}</h2><p class="auth-error">${esc(x.message)}</p>`; return; }
  const e = snap.env || {};
  const when = ts => ts ? ago(new Date(ts).getTime()) : '—';
  card.innerHTML = `
      <h2>${t('Продуктивність')}</h2>
      <p class="lead">${t('Заміри цього браузера. Розширення не тримає вкладки відкритими: тайтл у списку — це кілька кілобайт, а одна відкрита вкладка YummyAnime з плеєром займає десятки–сотні мегабайт (точно видно в диспетчері завдань Chrome, Shift+Esc).')}</p>
      <div class="diag">
        ${kv(t('Тайтлів'), e.items ?? '—')}${kv(t('Список у пам’яті'), `${e.itemsKB ?? '—'} KB`)}${kv(t('Усе сховище'), `${e.storageKB ?? '—'} KB`)}
        ${kv(t('Резервні копії'), `${e.backups ?? 0} / ${e.backupsKB ?? 0} KB`)}${kv(t('Пам’ять дашборду'), e.heapMB ? `${e.heapMB} MB` : '—')}${kv('Chrome', esc(e.chrome || '—'))}
      </div>
      ${perfTable(snap.metrics || {})}
      <div class="btns"><button id="perfReport">${t('Надіслати звіт зараз')}</button><button class="quiet" id="perfReset">${t('Скинути заміри')}</button></div>
      ${users ? `<h3>${t('У користувачів')}</h3>${users.length ? `<div class="users"><table class="perf"><thead><tr>
          <th>${t('Хто')}</th><th>${t('Версія')}</th><th>${t('Тайтлів')}</th><th>${t('Сховище')}</th><th>${t('Дашборд')}</th><th>${t('Попап')}</th><th>${t('Збереження 95%')}</th><th>${t('Звіт')}</th></tr></thead><tbody>
          ${users.map(u => { const m = u.data?.metrics || {}, v = u.data?.env || {}; return `<tr><td>${esc(u.name || u.email || '')}</td><td>${esc(u.version || '')}</td><td>${v.items ?? '—'}</td><td>${v.storageKB ?? '—'} KB</td>
            <td class="${m['page:dashboard']?.p50 > 1500 ? 'slow' : ''}">${ms(m['page:dashboard']?.p50)}</td><td class="${m['page:popup']?.p50 > 800 ? 'slow' : ''}">${ms(m['page:popup']?.p50)}</td>
            <td class="${m.mutate?.p95 > 300 ? 'slow' : ''}">${ms(m.mutate?.p95)}</td><td>${esc(when(u.reported_at))}</td></tr>`; }).join('')}
        </tbody></table></div>` : `<p class="lead">${t('Ще ніхто не надіслав звіт. Звіти приходять раз на добу від тих, хто ввійшов в акаунт.')}</p>`}` : ''}`;
}

// ---------- one-click update folder ----------

async function paintUpdFolder() {
  const b = $('updFolder'), p = $('updFolderText');
  if (!b) return;
  if (!Updater.supported()) { b.disabled = true; return; }
  const dir = await Updater.savedFolder();
  if (dir) {
    b.textContent = t('Змінити папку');
    p.textContent = t('Папку «{name}» підключено: нові версії ставляться кнопкою «Оновити» в плашці оновлення.', { name: dir.name });
  }
}

// ---------- sites ----------

const SUPPORT = {
  full: () => t('Повна підтримка: автододавання при закритті вкладки, відстеження серій, постери, кількість серій і сповіщення.'),
  builtin: () => t('Підтримується: тайтл додається, коли закриваєш вкладку зі сторінкою тайтлу. Серії не відстежуються, постер і кількість серій можна вписати в картці тайтлу.'),
  custom: () => t('Твій сайт: будь-яка сторінка, крім головної, вважається тайтлом і додається при закритті вкладки. Серії не відстежуються.'),
  unknown: () => t('Поки не підтримується: вкладки з цього сайту розширення ігнорує. Додай його до своїх сайтів, щоб тайтли звідти потрапляли в чергу.'),
  invalid: () => t('Це не схоже на адресу сайту. Встав посилання або домен, наприклад anitube.in.ua.')
};
const SUPPORT_TAG = { full: () => t('повна підтримка'), builtin: () => t('вбудований'), custom: () => t('твій сайт'), unknown: () => t('не підтримується'), invalid: () => '' };

function sitesHtml(s) {
  const mine = customHosts(s);
  return `
      <h2>${t('Сайти')}</h2>
      <p class="lead">${t('Розширення реагує лише на аніме-сайти зі списку. Встав посилання чи домен, щоб перевірити, чи сайт підтримується, і за потреби додай його.')}</p>
      <form class="inline" id="siteForm" autocomplete="off">
        <input id="siteInput" placeholder="${t('Посилання або домен, наприклад anitube.in.ua')}">
        <label class="check a18check"><input type="checkbox" id="siteAdult"> 18+</label>
        <button class="primary" id="siteAdd" disabled>${t('Додати')}</button>
      </form>
      <p class="site-check" id="siteCheck" hidden></p>
      <h3>${t('Твої сайти')}</h3>
      ${mine.length ? `<div class="chips">${mine.map(h => { const a = adultHosts(s).includes(h); return `<span class="tag plain site-chip">${esc(h)}<button type="button" class="adult-toggle" data-adultsite="${esc(h)}" aria-pressed="${a}" title="${a ? t('Зняти позначку 18+') : t('Позначити як 18+ сайт')}">18+</button><button type="button" class="x" data-rmsite="${esc(h)}" title="${t('Прибрати')}" aria-label="${t('Прибрати')} ${esc(h)}">×</button></span>`; }).join('')}</div>`
        : `<p class="muted small">${t('Поки немає. Додані сайти працюють у режимі черги: без відстеження серій.')}</p>`}
      <details class="builtin"><summary>${t('Вбудовані сайти')} (${ANIME_SITES.length})</summary>
        <div class="chips">${ANIME_SITES.map(x => `<span class="tag ${x.name === 'YummyAnime' ? 'soft' : 'plain'}" title="${x.name === 'YummyAnime' ? t('повна підтримка') : t('черга без відстеження серій')}">${esc(x.name)}${x.name === 'YummyAnime' ? ' ★' : ''}${x.adult ? ' <i class="a18">18+</i>' : ''}</span>`).join('')}</div>
        <p class="muted small">${t('★ YummyAnime підтримується повністю, інші сайти: черга без відстеження серій.')}</p>
      </details>`;
}

function onSiteInput() {
  const v = $('siteInput').value.trim();
  const box = $('siteCheck');
  if (!v) { box.hidden = true; $('siteAdd').disabled = true; return; }
  const r = checkSite(v, state.settings);
  box.hidden = false;
  box.className = 'site-check ' + r.status;
  box.innerHTML = `${r.host ? `<b>${esc(r.host)}</b>${r.name && r.name !== r.host ? ` (${esc(r.name)})` : ''} <span class="tag ${r.status === 'unknown' ? 'plain' : 'soft'}">${SUPPORT_TAG[r.status]()}</span>${r.adult ? ' <span class="tag a18">18+</span>' : ''}<br>` : ''}${SUPPORT[r.status]()}${r.adult ? ' ' + t('Тайтли з цього сайту позначаються як 18+.') : ''}`;
  $('siteAdd').disabled = r.status !== 'unknown';
}

async function saveSites(list, adult = adultHosts(state.settings)) {
  await send({ type: 'settings', settings: { customSites: [...new Set(list)], adultSites: [...new Set(adult)] } });
}

// ---------- account ----------

const ROLE = { admin: t('Адмін'), qa: 'QA', user: t('Користувач') };

function accountHtml(a, count, eps) {
  if (!a.signedIn) return `
    <h2>${t('Акаунт і синхронізація')}</h2>
    <p class="lead">${t('Без акаунта список живе лише в цьому браузері. Увійди, щоб тайтли зберігались у базі, підтягувались на будь-якому пристрої й синхронізувались. Перший акаунт стає адміном.')}</p>
    <form class="auth" id="authForm" autocomplete="on">
      <label class="field">${t('Пошта')} <input type="email" id="authEmail" autocomplete="email" required></label>
      <label class="field">${t('Пароль')} <input type="password" id="authPass" autocomplete="current-password" minlength="6" required></label>
      <p class="auth-error" id="authError" role="alert"></p>
      <div class="btns">
        <button class="primary" type="submit" data-auth="sign-in">${t('Увійти')}</button>
        <button type="submit" data-auth="sign-up">${t('Створити акаунт')}</button>
      </div>
    </form>`;
  const when = a.lastSyncAt ? new Date(a.lastSyncAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : t('ще не було');
  return `
    <h2>${t('Акаунт і синхронізація')}</h2>
    <div class="row"><div><b>${esc(a.email)}</b> <span class="tag ${a.role === 'user' ? 'plain' : 'soft'}">${ROLE[a.role] || a.role}</span>
      <p>${t('Остання синхронізація:')} ${esc(when)}${t('. Далі сама кожні 30 хвилин і після змін. Після виходу список у цьому браузері очиститься, а тайтли залишаться в акаунті.')}</p>
      ${a.lastError ? `<p class="auth-error">${t('Остання помилка:')} ${esc(a.lastError)}</p>` : ''}</div>
      <div class="btns"><button class="primary" id="syncNow">${a.busy ? t('Синхронізую…') : t('Синхронізувати')}</button><button id="signOut">${t('Вийти')}</button></div></div>
    ${isStaff() ? `<p class="lead"><button class="link" id="toAdmin">${t('Відкрити адмін-панель')}</button></p>` : ''}`;
}

async function loadUsers() {
  const box = $('users');
  if (!box) return;
  try {
    const { users } = await send({ type: 'admin-users' });
    box.classList.remove('muted');
    box.innerHTML = `<table><thead><tr><th>${t('Пошта')}</th><th>${t('Тайтлів')}</th><th>${t('Роль')}</th><th>${t('З нами з')}</th></tr></thead><tbody>${users.map(u => `
      <tr><td>${esc(u.email || u.display_name || u.id)}${u.id === acct.userId ? ` <span class="muted">(${t('ти')})</span>` : ''}</td><td>${u.items}</td>
      <td><select data-role="${u.id}" aria-label="${t('Роль')}" ${u.id === acct.userId ? `disabled title="${t('Свою роль змінити не можна')}"` : ''}>${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td>${new Date(u.created_at).toLocaleDateString(locale())}</td></tr>`).join('')}</tbody></table>`;
  } catch (e) { box.textContent = t('Не вдалося завантажити: ') + e.message; }
}

async function onAuthSubmit(e) {
  e.preventDefault();
  const kind = e.submitter?.dataset.auth || 'sign-in';
  const err = $('authError');
  err.textContent = '';
  e.submitter.disabled = true;
  const label = e.submitter.textContent;
  e.submitter.textContent = kind === 'sign-up' ? t('Створюю…') : t('Входжу…');
  try {
    const r = await send({ type: kind, email: $('authEmail').value.trim(), password: $('authPass').value });
    if (r.needsConfirm) err.textContent = t('Акаунт створено, але Supabase чекає підтвердження пошти. Вимкни «Confirm email» у налаштуваннях проєкту або підтверди лист.');
    else { toast(`${t('Готово: відправлено')} ${r.pushed ?? 0}${t(', отримано')} ${r.pulled ?? 0}`); render(true); }
  } catch (x) { err.textContent = x.message; }
  finally { e.submitter.disabled = false; e.submitter.textContent = label; }
}

async function onSettingsClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const set = b.closest('[data-set]')?.dataset.set;
  if (set && b.dataset.v) {
    await send({ type: 'settings', settings: { [set]: b.dataset.v } });
    return;
  }
  if (b.id === 'syncNow') {
    b.textContent = t('Синхронізую…');
    try { const r = await send({ type: 'sync-now' }); toast(`${t('Синхронізовано: відправлено')} ${r.pushed ?? 0}${t(', отримано')} ${r.pulled ?? 0}`); }
    catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
    return render(true);
  }
  if (b.id === 'signOut') {
    const force = b.dataset.force === '1';
    b.disabled = true; b.textContent = t('Виходжу…');
    const r = await send({ type: 'sign-out', force });
    if (r.needsForce) {
      b.disabled = false; b.dataset.force = '1'; b.classList.add('danger-text');
      b.textContent = t('Вийти все одно');
      return toast(t('Не вдалося синхронізувати. Якщо вийти зараз, останні зміни залишаться лише в резервній копії.'));
    }
    toast(t('Ти вийшов. Тайтли залишились в акаунті.'));
    return render(true);
  }
  if (b.id === 'toAdmin') return go('admin');
  if (b.dataset.adultsite) {
    const h = b.dataset.adultsite, cur = adultHosts(state.settings);
    await saveSites(customHosts(state.settings), cur.includes(h) ? cur.filter(x => x !== h) : [...cur, h]);
    return toast(cur.includes(h) ? t('Позначку 18+ знято: {h}', { h }) : t('Позначено як 18+: {h}', { h }));
  }
  if (b.dataset.rmsite) {
    await saveSites(customHosts(state.settings).filter(h => h !== b.dataset.rmsite));
    return toast(t('Сайт прибрано: {h}', { h: b.dataset.rmsite }));
  }
  if (b.id === 'publish') {
    if (b.dataset.again && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('Точно? Натисни ще раз'); return; }
    b.disabled = true; b.textContent = t('Публікую…');
    try {
      const r = await send({ type: 'publish' });
      toast(t('Опубліковано {v}, {kb} KB', { v: r.version, kb: Math.round(r.size / 1024) }));
    } catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
    return render(true);
  }
  if (b.id === 'copyLink') {
    const { latestUrl } = await send({ type: 'release-links' });
    await navigator.clipboard.writeText(latestUrl);
    return toast(t('Посилання скопійовано. Воно завжди веде на найновішу версію.'));
  }
  if (b.id === 'checkUpd') {
    const r = await send({ type: 'update-check' });
    toast(r.error ? t('Не вдалося:') + ' ' + r.error : r.available ? t('Є новіша версія {v}', { v: r.available.version }) : t('Це найновіша версія'));
    renderUpdate($('upd'), { updater: { run: Updater.updateNow } });
    return render(true);
  }
  if (b.dataset.qa) return qaClick(b);
  if (b.id === 'perfReport') {
    try { await send({ type: 'perf-report' }); toast(t('Звіт надіслано')); } catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
    return loadPerf();
  }
  if (b.id === 'perfReset') { await send({ type: 'perf-reset' }); toast(t('Заміри скинуто')); return loadPerf(); }
  if (b.id === 'updFolder') {
    try { await Updater.connectFolder(); toast(t('Папку підключено. Тепер оновлення ставляться кнопкою «Оновити».')); }
    catch (x) { if (x.name !== 'AbortError') toast(t('Не вдалося:') + ' ' + x.message); }
    return paintUpdFolder();
  }
  if (b.id === 'export') return exportJson();
  if (b.id === 'ymImport') return $('ymFile').click();
  if (b.id === 'import') return $('file').click();
  if (b.id === 'backupNow') { await send({ type: 'backup-now' }); toast(t('Копію зроблено')); return render(true); }
  if (b.id === 'refresh') {
    toast(t('Оновлюю дані з YummyAnime…'));
    const r = await send({ type: 'refresh-meta', force: true });
    return toast(r.busy ? t('Оновлення вже йде, зачекай хвилинку') : `${t('Оновлено тайтлів:')} ${r.updated}`);
  }
  if (b.dataset.dl) {
    const { backup } = await send({ type: 'backup-get', at: +b.dataset.dl });
    if (backup) download(`anime-queue-backup-${new Date(backup.at).toISOString().slice(0, 16).replace(':', '-')}.json`,
      { version: 3, app: chrome.runtime.getManifest().version, exportedAt: new Date(backup.at).toISOString(), ...backup.data });
    return;
  }
  if (b.dataset.restore) {
    if (!b.dataset.sure) {
      b.dataset.sure = '1';
      b.textContent = t('Точно? Натисни ще раз');
      b.classList.add('danger-text');
      return;
    }
    const r = await send({ type: 'backup-restore', at: +b.dataset.restore });
    toast(`${t('Відновлено:')} ${r.restored} ${t('записів. Попередній стан теж збережено копією.')}`);
    return render(true);
  }
}

function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function exportJson() {
  const { items, settings, progress } = await getState();
  download(`anime-queue-${new Date().toISOString().slice(0, 10)}.json`, {
    version: 3, app: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(), settings, progress,
    items: items.map(({ openTabId, ...rest }) => rest)
  });
  toast(t('Файл збережено в «Завантаження»'));
}

async function qaClick(b) {
  const kind = b.dataset.qa;
  if (kind === 'wipe' && !b.dataset.sure) {
    b.dataset.sure = '1';
    b.querySelector('b').textContent = t('Точно? Натисни ще раз');
    return;
  }
  b.disabled = true;
  try {
    if (kind === 'stress') b.querySelector('b').textContent = t('Заміряю…');
    const r = await send({ type: 'qa', kind, n: 1000 });
    if (kind === 'stress') {
      // also time a full dashboard render with the bigger list
      const t0 = performance.now();
      state = await getState(); splitAdult();
      const tmp = document.createElement('div');
      tilesHtmlInto(tmp, live().slice(0, 2000));
      const renderMs = Math.round(performance.now() - t0);
      toast(t('Стрес-тест: {n} тайтлів, {kb} KB. Додати 1000: {add} ms, зберегти одну зміну: {upd} ms, прочитати: {read} ms, намалювати плитки: {render} ms',
        { n: r.items, kb: r.itemsKB, add: r.add, upd: r.updateAvg, read: r.read, render: renderMs }));
      send({ type: 'perf-page', name: 'stress-render', ms: renderMs }).catch(() => {});
      b.disabled = false;
      return render(true);
    }
    const done = {
      flash: t('Дивись на іконку розширення'), bell: t('Дивись на іконку розширення'), add: t('Додано:'),
      seed: t('Додано тестовий набір'), wipe: t('Список QA очищено'), 'clear-notes': t('Сповіщення очищено'),
      rate: t('Картка оцінки чекає в попапі:'), 'stress-clear': t('Стрес-тайтли прибрано')
    };
    toast(`${done[kind] || t('Сповіщення створено:')}${r.title ? ' ' + r.title : ''}`);
  } catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
  b.disabled = false;
  if (!['flash', 'bell'].includes(kind)) render(true);
}

$('content').addEventListener('click', e => {
  if (view === 'settings' || view === 'admin') onSettingsClick(e);
  if (view === 'friends') onFriendsClick(e);
});
$('content').addEventListener('submit', async e => {
  if (view === 'friends') return onFriendsSubmit(e);
  if (e.target.id === 'siteForm') {
    e.preventDefault();
    const r = checkSite($('siteInput').value, state.settings);
    if (r.status !== 'unknown') return onSiteInput();
    const adult = $('siteAdult').checked ? [...adultHosts(state.settings), r.host] : adultHosts(state.settings);
    await saveSites([...customHosts(state.settings), r.host], adult);
    toast(t('Сайт додано: {h}', { h: r.host }));
  }
});
$('content').addEventListener('input', e => { if (e.target.id === 'siteInput') onSiteInput(); });
initFriends({ toast, render, items: () => state.all || state.items });
$('content').addEventListener('change', async e => {
  if (view !== 'settings' && view !== 'admin') return;
  const el = e.target;
  if (el.dataset.role) {
    try { await send({ type: 'admin-set-role', id: el.dataset.role, role: el.value }); toast(t('Роль змінено')); }
    catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
    return;
  }
  if (el.id === 'motion') await send({ type: 'settings', settings: { motion: el.checked } });
  if (el.id === 'shareStats') await send({ type: 'settings', settings: { shareStats: el.checked } });
  if (el.id === 'notifyAdds') await send({ type: 'settings', settings: { notifyAdds: el.checked } });
  if (el.id === 'adultOn') {
    await send({ type: 'settings', settings: { adult: el.checked } });
    toast(el.checked ? t('Вкладка «18+» увімкнена') : t('Вкладка «18+» вимкнена, тайтли повернулись у звичайні списки'));
  }
  if (el.id === 'staleDays') await send({ type: 'settings', settings: { staleDays: el.value } });

  if (el.id === 'ymFile') {
    const f = el.files[0];
    el.value = '';
    if (!f) return;
    try { openImport(parseExport(JSON.parse(await f.text())), { toast, onDone: () => render(true) }); }
    catch (err) { toast(t('Не вдалося прочитати файл:') + ' ' + err.message); }
    return;
  }
  if (el.id === 'file') {
    const f = el.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const r = await send({ type: 'import', items: data.items || data });
      toast(`${t('Імпортовано:')} ${r.added}`);
    } catch (err) { toast(t('Не вдалося прочитати файл:') + ' ' + err.message); }
    el.value = '';
  }
});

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

async function renderInner(force) {
  state = await getState();
  splitAdult();
  if (view === 'adult' && !state.settings.adult) view = 'all';
  if ((state.settings.lang || 'en') !== getLang()) { setLang(state.settings.lang || 'en'); return location.reload(); }
  applyTheme(state.settings, state.items);
  startSeason(resolveSeason(state.settings));
  recolorSeason();
  if (openId) renderDrawer();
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
    ? `${t('Зараз')} ${SEASON_NAMES[seasonOf()]}.${live().filter(i => i.status === 'watching').length ? ` ${t('У «Дивлюсь»')} ${live().filter(i => i.status === 'watching').length} ${t('тайтл(ів).')}` : ''}`
    : SUBS[view] || '';
  $('ctrl').hidden = ['home', 'settings', 'admin', 'friends'].includes(view);
  const box = $('content');
  box.innerHTML = '';
  box.classList.toggle('enter', firstPaint);
  firstPaint = false;
  if (view === 'home') renderHome(box);
  else if (view === 'settings') {
    await renderSettings(box);
    $('authForm')?.addEventListener('submit', onAuthSubmit);
    paintUpdFolder();
  }
  else if (view === 'admin') { await renderAdmin(box); loadUsers(); loadPerf(); }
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

$('nav').addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k;
  if (k) go(k);
});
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

$('ver').textContent = `${t('Версія')} ${chrome.runtime.getManifest().version}`;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.settings) return render(true); // appearance changes apply immediately
  if (ch.items || ch.progress) render();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => recolorSeason());
await render(true);
if (params.get('id') && byId(params.get('id'))) openDrawer(params.get('id'));
setInterval(() => render(), 60000);

renderUpdate($('upd'), { updater: { run: Updater.updateNow } });
if (params.get('update')) $('upd').scrollIntoView({ block: 'center' });
