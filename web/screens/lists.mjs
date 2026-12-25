// Main screen: list chips, the "continue" card, what to watch next, posters of the other lists.
import { STATUSES, DELETED, esc, newEpisodes, touched } from '../ext/shared/store.mjs';
import { locale, t } from '../ext/shared/i18n.mjs';
import { app, sync, trouble } from '../app.mjs';
import { OUT, PLAY, barHtml, goAttrs, markBtn, nextOf, posterHtml, rowHtml, sheet, slugOf, stateLine, tileHtml, titleHref, watchHref } from '../items.mjs';
import { pref } from './profile.mjs';
import { recapName, recapReady } from './recap.mjs';

const ORDER = ['watching', 'planned', 'paused', 'done', 'dropped'];
const PAGE = 60;
let genre = '';
let limit = PAGE, top = 0;     // top: where the list was left, for the way back

const $ = id => document.getElementById(id);
// 18+ titles are out of every list; when allowed in Profile they get a list of their own.
const inList = (it, k) => k === 'adult' ? it.adult && it.status !== 'deleted'
  : k === 'deleted' ? it.status === 'deleted' && (!it.adult || pref('adult'))
  : !it.adult && (k === 'fav' ? it.fav && it.status !== 'deleted' : it.status === k);
const count = k => app.items.filter(i => inList(i, k)).length;
// Favourites and deleted titles have a chip only when there are any.
const lists = () => [...ORDER, 'fav', 'adult', 'deleted'].map(k => [k, count(k)]).filter(([k, n]) => ORDER.includes(k) || (k === 'adult' ? pref('adult') : n));

// The same orders as in the extension's lists; the choice stays on this phone.
const SORTS = {
  recent: [() => t('Нещодавні'), () => 0],
  added: [() => t('Нові додані'), (a, b) => b.addedAt - a.addedAt],
  title: [() => t('За назвою'), (a, b) => a.title.localeCompare(b.title, locale())],
  rating: [() => t('За рейтингом сайту'), (a, b) => (b.meta?.rating || 0) - (a.meta?.rating || 0)],
  mine: [() => t('За моєю оцінкою'), (a, b) => (b.myRating || 0) - (a.myRating || 0)]
};
const sortKind = () => Object.hasOwn(SORTS, pref('sort')) ? pref('sort') : 'recent';

// Order and genre, above a list long enough to need them. Repainted only when changed: an open menu stays open.
function paintOrder(items, cur) {
  const names = new Map();
  if (cur !== 'watching' && cur !== 'deleted' && items.length > 6) for (const i of items) for (const g of i.meta?.genres || []) names.set(g, (names.get(g) || 0) + 1);
  if (!names.has(genre)) genre = '';
  const opt = (v, text, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(text)}</option>`;
  const html = cur === 'watching' || cur === 'deleted' || items.length < 7 ? '' : `<select id="sort" aria-label="${t('Сортування')}">${Object.entries(SORTS).map(([k, [name]]) => opt(k, name(), k === sortKind())).join('')}</select>`
    + (names.size > 1 ? `<select id="lgenre" aria-label="${t('Жанр')}">${opt('', t('Усі жанри'), !genre)}${[...names].sort((a, b) => b[1] - a[1]).map(([g, n]) => opt(g, `${g} (${n})`, g === genre)).join('')}</select>` : '');
  if ($('order').dataset.now !== html) { $('order').innerHTML = html; $('order').dataset.now = html; }
}

export function listsScreen() {
  return `<header><img src="ext/assets/icons/128.png" alt="" width="32" height="32"><h1 class="wordmark">Tsuzuki</h1><span class="spin" id="spin" hidden></span><a class="yr" id="yr" href="#year" hidden></a></header>
    <div class="chips" id="chips" role="group" aria-label="${t('Списки')}"></div>
    <div class="trouble" id="trouble" hidden><span></span><button data-retry>${t('Ще раз')}</button></div>
    <main id="list"><div class="filters" id="order"></div><div id="shelf"></div></main>`;
}

function heroHtml(it) {
  const n = nextOf(it), seen = it.watched.length, [line, fresh] = stateLine(it), here = slugOf(it);
  return `<article class="hero" data-id="${esc(it.id)}">${it.poster ? `<img class="bg" src="${esc(it.poster)}" alt="">` : ''}
    <a class="top" href="${titleHref(it)}">${posterHtml(it)}<span><small>${t('Продовжити')}</small><b>${esc(it.title)}</b>
      <span class="${fresh ? 'fresh' : ''}">${esc(fresh || !seen || !it.total ? line : t('Переглянуто {n} з {all}', { n: seen, all: it.total }))}</span>${barHtml(it)}</span></a>
    <div class="two"><a class="go" ${goAttrs(it)}>${here ? PLAY : ''}${t('Дивитися')}${here ? '' : OUT}</a>${markBtn(it, n, t('Серія {n}', { n }))}</div></article>`;
}

const EMPTY = {
  watching: () => t('Тут будуть тайтли, які ти дивишся зараз.'),
  planned: () => t('Тут будуть тайтли на потім.'),
  paused: () => t('Тут будуть відкладені тайтли.'),
  done: () => t('Тут будуть переглянуті тайтли.'),
  dropped: () => t('Тут будуть покинуті тайтли.'),
  adult: () => t('Тайтлів 18+ немає.')
};

// Watching: new episodes, then what can be watched, then what is waited for.
const GROUPS = [() => t('Нові серії'), () => t('Далі'), () => t('Чекають на серію')];
const groupOf = it => !nextOf(it) ? 2 : newEpisodes(it) ? 0 : 1;

function watchingHtml(items) {
  const hero = items.filter(nextOf)[0], rows = items.filter(i => i !== hero).sort((a, b) => groupOf(a) - groupOf(b));
  const shown = rows.slice(0, limit);
  return [rows.length, (hero ? heroHtml(hero) : '') + GROUPS.map((name, g) => {
    const part = shown.filter(i => groupOf(i) === g);
    return part.length ? `<section><h2>${name()} <small>${rows.filter(i => groupOf(i) === g).length}</small></h2><ul class="rows">${part.map(i => rowHtml(i)).join('')}</ul></section>` : '';
  }).join('')];
}

// Planned: a random title that can be watched now, of the chosen genre. All are offered once before any comes again.
let choices = [];
async function suggest() {
  const left = [...choices], done = sheet(t('Що подивитись з планів'), '<div id="pick"></div>', t('Дивитися'));
  let deck = [], it = null;
  const next = () => {
    if (!deck.length) deck = left.filter(i => i !== it).map(i => [Math.random(), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    it = deck.pop();
    const text = it.meta?.description || '', facts = [stateLine(it)[0], it.meta?.rating ? `★ ${(+it.meta.rating).toFixed(1)}` : '', ...(it.meta?.genres || []).slice(0, 3)].filter(Boolean);
    $('pick').innerHTML = `<a class="text" href="${titleHref(it)}">${posterHtml(it)}<span class="what"><b>${esc(it.title)}</b><small>${esc(facts.join(', '))}</small></span></a>
      ${text ? `<p>${esc(text)}</p>` : ''}<button class="wide" data-other>${t('Інший варіант')}</button>`;
  };
  next();
  $('pick').onclick = e => { if (e.target.closest('[data-other]')) { next(); $('pick').querySelector('[data-other]').focus(); } };
  if (await done) location.hash = slugOf(it) ? watchHref(it) : titleHref(it);     // other sites: from the title page
}

const gridHtml = (items, cur) => `<ul class="grid">${items.slice(0, limit).map(i => {
  const [line, fresh] = stateLine(i);
  return tileHtml(i, { href: `href="${titleHref(i)}" data-id="${esc(i.id)}"`, badge: i.myRating ? `★ ${+i.myRating}` : '',
    foot: `<small class="${fresh ? 'fresh' : ''}">${cur === 'fav' || cur === 'adult' ? esc(STATUSES[i.status]) : esc(line)}</small>` });
}).join('')}</ul>`;

export function paintLists() {
  const box = $('list'), shelf = $('shelf');
  if (!box) return;
  const all = lists(), cur = all.some(([k]) => k === pref('list')) ? pref('list') : 'watching';
  const why = trouble() && (navigator.onLine ? t('Не вдалося синхронізувати. Зміни збережено на телефоні.') : trouble());   // the full reason is in Profile
  const year = recapReady();
  $('yr').hidden = !year;
  $('yr').textContent = recapName(year);
  $('spin').hidden = !app.syncing;
  $('trouble').hidden = !why;
  $('trouble').firstElementChild.textContent = why;
  const names = { ...STATUSES, fav: t('Улюблене'), adult: '18+', deleted: DELETED };
  const chipsHtml = all.map(([k, n]) => `<button data-list="${k}" aria-pressed="${k === cur}">${names[k]} <span>${n}</span></button>`).join('');
  if ($('chips').dataset.now !== chipsHtml) { $('chips').innerHTML = chipsHtml; $('chips').dataset.now = chipsHtml; }

  // First visit on this phone: the lists are still on their way.
  if (!app.items.length && (app.syncing || app.acct.busy) && !app.acct.lastSyncAt) {
    shelf.innerHTML = `<div class="hero ghost"></div><ul class="rows">${'<li class="ghost"></li>'.repeat(4)}</ul>`;
    return;
  }
  let items = app.items.filter(i => inList(i, cur)).sort(cur === 'deleted' ? (a, b) => (b.deletedAt || 0) - (a.deletedAt || 0) : (a, b) => touched(b) - touched(a));
  paintOrder(items, cur);
  if ($('order').firstChild) items = items.filter(i => !genre || i.meta?.genres?.includes(genre)).sort(SORTS[sortKind()][1]);
  choices = cur === 'planned' ? items.filter(nextOf) : [];
  const [total, html] = !items.length ? [0, `<div class="empty"><p>${EMPTY[cur]()}</p>${cur === 'watching' || cur === 'planned' ? `<a class="go" href="#search">${t('Знайти аніме')}</a>` : ''}</div>`]
    : cur === 'watching' ? watchingHtml(items) : [items.length, (choices.length > 1 ? `<button class="wide" id="suggest">${t('Що подивитись з планів')}</button>` : '') + gridHtml(items, cur)];
  if (shelf.dataset.now === html) return;      // nothing new: no flicker, no lost press
  const focus = document.activeElement?.dataset?.mark;
  shelf.innerHTML = html;
  shelf.dataset.now = html;
  box.dataset.total = total;
  if (top && !box.scrollTop) box.scrollTop = top;
  if (focus) box.querySelector(`[data-mark="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'suggest') return suggest();
  if ('retry' in b.dataset) sync();
  if (b.dataset.list) {
    pref('list', b.dataset.list);
    genre = '';
    limit = PAGE;
    top = 0;
    $('list').scrollTop = 0;
    paintLists();
    $('chips').querySelector('[aria-pressed="true"]').scrollIntoView({ inline: 'center', block: 'nearest' });
  }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'sort' && e.target.id !== 'lgenre') return;
  if (e.target.id === 'sort') pref('sort', e.target.value); else genre = e.target.value;
  limit = PAGE;
  paintLists();
});
document.addEventListener('scroll', e => {
  const b = e.target;
  if (b.id !== 'list') return;
  top = b.scrollTop;
  if (limit >= +b.dataset.total || b.scrollTop + b.clientHeight < b.scrollHeight - 900) return;
  limit += PAGE;
  paintLists();
}, true);
