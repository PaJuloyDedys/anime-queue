// Search: the YummyAnime catalogue, as on the extension's Find page (extension/dashboard/find-view.mjs).
// An empty field shows collections; a query shows matches in the user's lists first, then the catalogue.
import { STATUSES, esc, normUrl, send } from '../ext/shared/store.mjs';
import { plural, t } from '../ext/shared/i18n.mjs';
import { app, reload, say } from '../app.mjs';
import { pref } from './profile.mjs';
import { PLAY, posterHtml, rowHtml } from './lists.mjs';
import { slugOf } from './watch.mjs';

const PAGE = 24, OWN = 5;
const LENS = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="8.500" cy="8.500" r="5.500"/><path d="m13 13 4.500 4.500"/></svg>';
const COLLS = { ongoing: () => t('Онгоінги'), year: () => t('Найкраще {y}', { y: new Date().getFullYear() }), best: () => t('Найкраще за весь час') };

const $ = id => document.getElementById(id);
// Kept while the site is open: the way back from the player leads to the same place.
let q = '', coll = 'ongoing', genre = 0, kind = 0, filters = null;
let list = [], offset = 0, more = false, loading = false, failed = false, seq = 0, timer = 0, top = 0;
const searching = () => q.length >= 2;

export function searchScreen() {
  return `<header><label class="q">${LENS}<input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${t('Назва аніме')}" aria-label="${t('Пошук на YummyAnime')}" value="${esc(q)}"></label></header>
    <div class="chips" id="colls" role="group">${Object.entries(COLLS).map(([k, f]) => `<button data-coll="${k}">${f()}</button>`).join('')}</div>
    <main id="found"><div class="filters" id="filters"></div><div id="hits"></div></main>`;
}

// ---------- data ----------

const inTime = p => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 20000))]);

async function load(fresh) {
  const my = ++seq;
  if (fresh) { list = []; offset = top = 0; more = false; if ($('found')) $('found').scrollTop = 0; }
  loading = true; failed = false;
  paintSearch();
  try {
    const { results } = await inTime(send(searching() ? { type: 'search', q, limit: PAGE }
      : { type: 'catalog', status: coll === 'ongoing' ? 'ongoing' : '', year: coll === 'year' ? new Date().getFullYear() : 0, genre, kind, offset, limit: PAGE }));
    if (my !== seq) return;
    offset += results.length;
    more = !searching() && results.length === PAGE;
    const have = new Set(list.map(r => r.url));
    list = list.concat(results.filter(r => !have.has(r.url)));
  } catch { if (my !== seq) return; failed = true; }
  loading = false;
  paintSearch();
}

async function loadFilters() {
  if (filters) return;
  filters = { genres: [], types: [] };
  try { filters = await inTime(send({ type: 'catalog-filters' })); } catch { filters = null; return; }
  paintSearch();
}

// Adds a title and gets its episode count and poster, which the extension does in its background page.
export async function addTitle(url, title, status) {
  const { item } = await send({ type: 'add-url', url, title, status });
  send({ type: 'refresh-meta', ids: [item.id] }).catch(() => {});
  await reload();
  return item.id;
}

// ---------- drawing ----------

const select = (id, name, all, items, cur) => `<select id="${id}" aria-label="${name}"><option value="0">${all}</option>${items.map(x => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>`;

function hitHtml(r, known) {
  const href = `href="#watch/${esc(encodeURIComponent('+' + slugOf(r)))}"`;
  const facts = [r.year, r.type, r.episodes ? `${r.episodes} ${plural(r.episodes, 'episodes')}` : '', r.rating ? `★\u00a0${(+r.rating).toFixed(1)}` : '',
    r.status === 'ongoing' ? t('онгоінг') : r.status === 'announcement' ? t('анонс') : ''].filter(Boolean).join(', ');
  return `<li class="hit"><a ${href} tabindex="-1" aria-hidden="true">${posterHtml({ poster: r.big || r.poster, title: r.title })}</a>
    <div><a class="what" ${href}><b>${esc(r.title)}</b><small>${known ? `<span class="in">✓ ${esc(STATUSES[known.status])}</span>, ` : ''}${esc(facts)}</small></a>
      <div class="acts">${r.status === 'announcement' ? '' : `<a class="go" ${href}>${PLAY}${t('Дивитися')}</a>`}
        ${known ? '' : `<button data-plan="${esc(r.url)}">+ ${t('В плани')}</button>`}</div></div></li>`;
}

export function paintSearch() {
  if (!$('hits')) return;
  if (!list.length && !loading && !failed && !offset && !seq) { load(true); return; }
  $('colls').hidden = $('filters').hidden = searching();
  for (const b of $('colls').children) b.setAttribute('aria-pressed', b.dataset.coll === coll);
  if (!filters) loadFilters();
  else if (filters.genres.length && !$('filters').children.length) $('filters').innerHTML =
    select('genre', t('Жанр'), t('Усі жанри'), filters.genres, genre) + select('kind', t('Тип'), t('Усі типи'), filters.types, kind);

  const mine = app.items.filter(i => i.status !== 'deleted'), byUrl = new Map(mine.map(i => [normUrl(i.url), i]));
  const hide = i => i?.adult && !pref('adult');       // 18+ titles stay out of sight here too
  const low = q.toLowerCase();
  const own = searching() ? mine.filter(i => !hide(i) && i.title.toLowerCase().includes(low)).slice(0, OWN) : [];
  const hits = list.map(r => [r, byUrl.get(normUrl(r.url))]).filter(([r, i]) => slugOf(r) && !hide(i) && !own.includes(i));
  const html = (own.length ? `<h2>${t('У твоїх списках')}</h2><ul>${own.map(i => rowHtml(i, true)).join('')}</ul>` : '')
    + (searching() && (own.length || hits.length) ? `<h2>${t('На YummyAnime')}</h2>` : '')
    + (hits.length ? `<ul>${hits.map(([r, i]) => hitHtml(r, i)).join('')}</ul>` : '')
    + (loading ? `<ul>${'<li class="ghost"></li>'.repeat(list.length ? 1 : 5)}</ul>`
      : failed ? `<div class="empty"><p>${navigator.onLine ? t('YummyAnime не відповідає.') : t('Немає інтернету.')}</p><button data-again>${t('Ще раз')}</button></div>`
      : !hits.length ? `<p class="empty">${!searching() ? t('Тут нічого немає з такими фільтрами.') : own.length ? t('Більше нічого не знайдено.') : t('Нічого не знайдено. Спробуй іншу назву чи японську назву латиницею.')}</p>` : '');
  const box = $('hits');
  if (box.dataset.now !== html) { box.innerHTML = html; box.dataset.now = html; }
  if (top && !$('found').scrollTop) $('found').scrollTop = top;
}

// ---------- actions ----------

function ask(now) {
  clearTimeout(timer);
  const next = $('q').value.trim(), was = searching();
  if (next === q) return;
  timer = setTimeout(() => { q = next; if (was || searching()) load(true); }, now ? 0 : 400);
}

async function plan(b) {
  const r = list.find(x => x.url === b.dataset.plan);
  b.disabled = true;
  try {
    const id = await addTitle(r.url, r.title, 'planned');
    say(t('Додано в «В планах»: {t}', { t: r.title }), () => send({ type: 'delete', id }).then(reload).catch(e => say(e.message)));
  } catch (e) { b.disabled = false; say(e.message); }
}

document.addEventListener('input', e => { if (e.target.id === 'q') ask(); });
document.addEventListener('keydown', e => { if (e.target.id === 'q' && e.key === 'Enter') { ask(true); e.target.blur(); } });
document.addEventListener('touchmove', e => { if (document.activeElement?.id === 'q' && e.target.closest?.('#found')) $('q').blur(); }, { passive: true });   // the keyboard covers the results
document.addEventListener('change', e => {
  if (e.target.id === 'genre') genre = +e.target.value;
  else if (e.target.id === 'kind') kind = +e.target.value;
  else return;
  load(true);
});
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.plan) plan(b);
  else if ('again' in b.dataset) load(!list.length);
  else if (b.dataset.coll && b.dataset.coll !== coll) { coll = b.dataset.coll; load(true); b.scrollIntoView({ inline: 'center', block: 'nearest' }); }
});
document.addEventListener('scroll', e => {
  const b = e.target;
  if (b.id !== 'found') return;
  top = b.scrollTop;
  if (more && !loading && !failed && b.scrollTop + b.clientHeight > b.scrollHeight - 900) load(false);
}, true);
addEventListener('online', () => { if (failed) load(!list.length); });
