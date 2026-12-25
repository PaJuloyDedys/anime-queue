// Main screen: list chips, the "continue" card, rows, marking an episode.
import { STATUSES, esc, newEpisodes, resumeEpisode, send, setWatched, touched, untilText } from '../ext/shared/store.mjs';
import { plural, t } from '../ext/shared/i18n.mjs';
import { mutate } from '../ext/background/state.mjs';
import { app, paint, reload, say, sync, trouble } from '../app.mjs';
import { pref } from './profile.mjs';
import { slugOf } from './watch.mjs';

const ORDER = ['watching', 'planned', 'paused', 'done', 'dropped'];
const PAGE = 60;
const CHECK = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 9.500 3.500 3.500L14 5.500"/></svg>';
const OUT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11 11 5M6 5h5v5"/></svg>';
export const PLAY = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.500 2.800v10.400a.6.6 0 0 0 .9.5l8.300-5.200a.6.6 0 0 0 0-1L5.400 2.300a.6.6 0 0 0-.9.5z"/></svg>';
let limit = PAGE, top = 0;     // top: where the list was left, for the way back from the player

const $ = id => document.getElementById(id);
const chosen = () => { const k = pref('list'); return ORDER.includes(k) || (k === 'adult' && pref('adult')) ? k : 'watching'; };

// 18+ titles are out of every list; when allowed in Profile they get a list of their own.
const inList = (it, k) => k === 'adult' ? it.adult && it.status !== 'deleted' : it.status === k && !it.adult;

export function listsScreen() {
  return `<header><img src="ext/assets/icons/128.png" alt="" width="32" height="32"><h1 class="wordmark">Tsuzuki</h1><span class="spin" id="spin" hidden></span><a class="plus" href="#search" aria-label="${t('Знайти аніме')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></a></header>
    <div class="chips" id="chips" role="group" aria-label="${t('Списки')}"></div>
    <div class="trouble" id="trouble" hidden><span></span><button data-retry>${t('Ще раз')}</button></div>
    <main id="list"></main>`;
}

// ---------- what a title shows ----------

const airedOf = it => it.meta?.status === 'ongoing' || it.meta?.status === 'announcement' ? it.meta.aired || 0 : it.total || Infinity;
export function nextOf(it) {
  if (it.status === 'done' || it.status === 'deleted') return 0;
  const n = resumeEpisode(it);
  return (it.watched || []).includes(n) || n > airedOf(it) ? 0 : n;
}

function stateLine(it) {
  const n = (it.watched || []).length, next = nextOf(it), all = it.total ? `${it.total} ${plural(it.total, 'episodes')}` : '';
  if (it.status === 'done') return [all || t('переглянуто')];
  if (newEpisodes(it) && next) return [t('Нова серія {n}', { n: next }), true];
  if (!next) {
    const wait = resumeEpisode(it);
    if (it.meta?.status === 'announcement') return [t('ще не вийшло')];
    if (it.total && n >= it.total) return [t('переглянуто')];
    return [it.meta?.nextDate > Date.now() ? t('Серія {n} {when}', { n: wait, when: untilText(it.meta.nextDate) }) : t('Чекаємо серію {n}', { n: wait })];
  }
  if (!n) return [all || t('ще не почато')];
  return [it.total ? t('{n} з {all}', { n, all: it.total }) : t('переглянуто серій: {n}', { n })];
}

export const posterHtml = it => it.poster && /^https?:|^data:image\//.test(it.poster) ? `<img class="ps" src="${esc(it.poster)}" alt="" loading="lazy">` : `<span class="ps">${esc(([...(it.title || '?')][0] || '?').toUpperCase())}</span>`;
// YummyAnime titles open in the player here, the rest on their own site.
const link = it => {
  if (slugOf(it)) return `href="#watch/${esc(encodeURIComponent(it.id))}"`;
  const u = it.lastUrl || it.url;
  return `href="${/^https?:/.test(u) ? esc(u) : '#'}" target="_blank" rel="noopener"`;
};
const markLabel = n => esc(t('Позначити серію {n} переглянутою', { n }));

function heroHtml(it) {
  const n = nextOf(it), seen = it.watched.length, [line, fresh] = stateLine(it);
  return `<article class="hero" data-id="${esc(it.id)}">
    <div class="pic">${it.poster ? `<img class="bg" src="${esc(it.poster)}" alt="">` : ''}${posterHtml(it)}</div>
    <div class="body"><h2>${esc(it.title)}</h2>
      <p class="${fresh ? 'fresh' : ''}">${esc(fresh ? line : seen ? it.total ? t('Переглянуто {n} з {all}', { n: seen, all: it.total }) : line : line)}</p>
      ${it.total ? `<div class="bar"><i style="width:${Math.min(100, seen / it.total * 100).toFixed(1)}%"></i></div>` : ''}
      <div class="two"><a class="go" ${link(it)}>${slugOf(it) ? PLAY : ''}${t('Дивитися')}${slugOf(it) ? '' : OUT}</a>
        <button data-mark="${esc(it.id)}" aria-label="${markLabel(n)}">${CHECK}${t('Серія {n}', { n })}</button></div></div></article>`;
}

export function rowHtml(it, showList) {
  const n = nextOf(it), [line, fresh] = stateLine(it);
  return `<li data-id="${esc(it.id)}"><a ${link(it)}>${posterHtml(it)}
      <span class="what"><b>${esc(it.title)}</b><small class="${fresh ? 'fresh' : ''}">${showList ? `${esc(STATUSES[it.status])}, ` : ''}${esc(line)}</small></span></a>
    ${n ? `<button data-mark="${esc(it.id)}" aria-label="${markLabel(n)}">${CHECK}${n}</button>` : ''}</li>`;
}

const EMPTY = {
  watching: () => t('Тут будуть тайтли, які ти дивишся зараз.'),
  planned: () => t('Тут будуть тайтли на потім.'),
  paused: () => t('Тут будуть відкладені тайтли.'),
  done: () => t('Тут будуть переглянуті тайтли.'),
  dropped: () => t('Тут будуть покинуті тайтли.'),
  adult: () => t('Тайтлів 18+ немає.')
};

// ---------- drawing ----------

export function paintLists() {
  const box = $('list');
  if (!box) return;
  const cur = chosen(), why = trouble() && (navigator.onLine ? t('Не вдалося синхронізувати. Зміни збережено на телефоні.') : trouble());   // the full reason is in Profile
  $('spin').hidden = !app.syncing;
  $('trouble').hidden = !why;
  $('trouble').firstElementChild.textContent = why;
  const names = { ...STATUSES, adult: '18+' };
  const chips = [...ORDER, ...(pref('adult') ? ['adult'] : [])].map(k => [k, app.items.filter(i => inList(i, k)).length]);
  const chipsHtml = chips.map(([k, n]) => `<button data-list="${k}" aria-pressed="${k === cur}">${names[k]} <span>${n}</span></button>`).join('');
  if ($('chips').dataset.now !== chipsHtml) { $('chips').innerHTML = chipsHtml; $('chips').dataset.now = chipsHtml; }

  // First visit on this phone: the lists are still on their way.
  if (!app.items.length && (app.syncing || app.acct.busy) && !app.acct.lastSyncAt) {
    box.innerHTML = `<div class="hero ghost"></div><ul>${'<li class="ghost"></li>'.repeat(4)}</ul>`;
    return;
  }
  const items = app.items.filter(i => inList(i, cur))
    .sort((a, b) => (!!newEpisodes(b) - !!newEpisodes(a)) || (touched(b) - touched(a)));
  const hero = cur === 'watching' ? items.filter(nextOf).sort((a, b) => touched(b) - touched(a))[0] : null;
  const rows = items.filter(i => i !== hero);
  const focus = document.activeElement?.dataset?.mark;
  const html = !items.length ? `<div class="empty"><p>${EMPTY[cur]()}</p>${cur === 'watching' || cur === 'planned' ? `<a class="go" href="#search">${t('Знайти аніме')}</a>` : ''}</div>`
    : (hero ? heroHtml(hero) : '') + (rows.length ? `<ul>${rows.slice(0, limit).map(i => rowHtml(i, cur === 'adult')).join('')}</ul>` : '');
  if (box.dataset.now === html) return;      // nothing new: no flicker, no lost press
  box.innerHTML = html;
  box.dataset.now = html;
  box.dataset.total = rows.length;
  if (top && !box.scrollTop) box.scrollTop = top;
  if (focus) box.querySelector(`[data-mark="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

// ---------- marking ----------

// The screen changes at once, saving follows; quick taps are counted one after another.
async function saving(work) {
  app.busy++;
  paint();
  try { await work(); } catch (e) { say(e.message); }
  app.busy--;
  if (!app.busy) await reload();
}

function mark(id) {
  const it = app.items.find(i => i.id === id), n = it && nextOf(it);
  if (!n) return;
  const before = structuredClone(it), was = it.status;
  setWatched(it, [...it.watched, n]);
  const patch = { watched: it.watched };
  const end = it.total && it.watched.length >= it.total;
  if (end || was !== 'watching') patch.status = it.status = end ? 'done' : 'watching';
  const text = end ? t('Переглянуто повністю') : was !== 'watching' ? t('Серія {n}, тепер у «Дивлюсь»', { n }) : t('Серію {n} переглянуто', { n });
  const saved = saving(() => send({ type: 'update', id, patch }));
  say(text, async () => {
    await saved;
    const back = app.items.findIndex(i => i.id === id);
    if (back >= 0) app.items[back] = structuredClone(before);
    // The whole title goes back, with its "new episode" mark and the day's count.
    saving(() => mutate(items => {
      const i = items.findIndex(x => x.id === id);
      if (i >= 0) items[i] = { ...before, updatedAt: items[i].updatedAt };
    }));
  });
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.mark) mark(b.dataset.mark);
  if ('retry' in b.dataset) sync();
  if (b.dataset.list) {
    pref('list', b.dataset.list);
    limit = PAGE;
    top = 0;
    $('list').scrollTop = 0;
    paintLists();
    $('chips').querySelector('[aria-pressed="true"]').scrollIntoView({ inline: 'center', block: 'nearest' });
  }
});
document.addEventListener('scroll', e => {
  const b = e.target;
  if (b.id === 'list') top = b.scrollTop;
  if (b.id !== 'list' || limit >= +b.dataset.total || b.scrollTop + b.clientHeight < b.scrollHeight - 900) return;
  limit += PAGE;
  paintLists();
}, true);
