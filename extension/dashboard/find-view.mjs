// "Find" page (3.0, collections 3.0.1): search the YummyAnime catalogue or browse collections
// (ongoing, best of this year, best of all time) with genre / year / type filters, and start
// watching right away. ▶ opens the watch page; a title not in a list yet is added by the usual
// rules (first episode watched → Watching, or the tab closed after 8 s).
// yummyCardsHtml / onYummyCardClick are shared with the list views' search (dashboard.mjs).
import { esc, send, STATUSES } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';
import { D } from './ctx.mjs';

const PAGE = 24;
const listName = s => STATUSES[s] || s;
// Deleted titles count as not in the lists here: "+ Plans" brings them back.
const inLists = r => r.known && r.known.status !== 'deleted';
const watchUrl = r => chrome.runtime.getURL(`watch/watch.html?u=${encodeURIComponent(r.url)}&t=${encodeURIComponent(r.title)}&p=${encodeURIComponent(r.poster || '')}`);

let lastQ = '', results = [], seq = 0, timer = 0, more = false;
let coll = 'ongoing', filters = { genre: 0, year: 0, kind: 0 }, offset = 0, filterLists = null;

const COLLECTIONS = () => [
  ['ongoing', t('Онгоінги')],
  ['year', t('Найкраще {y}', { y: new Date().getFullYear() })],
  ['best', t('Найкраще за весь час')],
];

// ---------- shared cards ----------

export function yummyCardsHtml(list, from = 0) {
  return list.map((r, k) => `
    <article class="fcard" data-k="${from + k}">
      <button class="fposter" data-act="watch" title="${t('Дивитися')}">${r.big || r.poster ? `<img src="${esc(r.big || r.poster)}" alt="" loading="lazy">` : `<span>${esc((r.title || '?')[0])}</span>`}<i>▶</i></button>
      <div class="fbody"><b title="${esc(r.title)}">${esc(r.title)}</b>
        <span class="fmeta">${[r.year || '', r.type, r.episodes ? `${r.episodes} ${t('сер.')}` : '', r.rating ? `★ ${(+r.rating).toFixed(1)}` : ''].filter(Boolean).map(esc).join(' · ')}</span>
        ${r.status === 'ongoing' ? `<span class="tag soft">${t('онгоінг')}</span>` : r.status === 'announcement' ? `<span class="tag plain">${t('анонс')}</span>` : ''}
        <div class="facts">
          <button class="primary" data-act="watch">▶ ${t('Дивитися')}</button>
          ${inLists(r) ? `<button class="fstate" data-act="card" title="${t('Відкрити картку')}">✓ ${esc(listName(r.known.status))}</button>` : `<button data-act="plan">+ ${t('В плани')}</button>`}
        </div></div>
    </article>`).join('');
}

export async function onYummyCardClick(e, list, repaint) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const r = list[+b.closest('[data-k]').dataset.k];
  if (!r) return;
  if (b.dataset.act === 'watch') {
    if (r.known?.id && r.known.status !== 'deleted') return send({ type: 'open', id: r.known.id });
    return chrome.tabs.create({ url: watchUrl(r) });
  }
  if (b.dataset.act === 'card') {
    if (r.known?.id) D.openDrawer(r.known.id);
    return;
  }
  if (b.dataset.act === 'plan') {
    const res = await send({ type: 'add-url', url: r.url, title: r.title, status: 'planned' }).catch(() => null);
    D.toast(t('Додано в «В планах»: {t}', { t: r.title }));
    r.known = { ...(r.known || {}), id: res?.item?.id || r.known?.id, status: res?.item?.status || 'planned' };
    if (D.reload) await D.reload();
    repaint();
  }
}

// ---------- the page ----------

export function renderFind(box) {
  box.innerHTML = `<div class="find">
    <label class="find-q"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <input id="findQ" type="search" autocomplete="off" placeholder="${t('Назва аніме: Фрірен, Атака титанів…')}" value="${esc(lastQ)}" aria-label="${t('Пошук на YummyAnime')}"></label>
    <div class="find-browse" id="findBrowse">
      <div class="segset" role="radiogroup">${COLLECTIONS().map(([k, v]) => `<button role="radio" data-coll="${k}" aria-checked="${k === coll}">${v}</button>`).join('')}</div>
      <select id="fGenre" aria-label="${t('Жанр')}"><option value="0">${t('Усі жанри')}</option></select>
      <select id="fKind" aria-label="${t('Тип')}"><option value="0">${t('Усі типи')}</option></select>
    </div>
    <div id="findOut"></div>
    <div class="find-more"><button id="findMore" hidden>${t('Показати ще')}</button></div></div>`;
  const q = box.querySelector('#findQ');
  q.focus();
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => run(q.value.trim()), 400); };
  q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); run(q.value.trim()); } };
  box.querySelector('#findOut').onclick = e => onYummyCardClick(e, results, paint);
  box.querySelector('#findBrowse').onclick = e => {
    const c = e.target.closest('[data-coll]');
    if (!c) return;
    coll = c.dataset.coll;
    box.querySelectorAll('[data-coll]').forEach(b => b.setAttribute('aria-checked', String(b === c)));
    browse(true);
  };
  box.querySelector('#fGenre').onchange = e => { filters.genre = +e.target.value; browse(true); };
  box.querySelector('#fKind').onchange = e => { filters.kind = +e.target.value; browse(true); };
  box.querySelector('#findMore').onclick = () => browse(false);
  fillFilters(box);
  if (lastQ) run(lastQ); else browse(true);
}

async function fillFilters(box) {
  try { filterLists ||= await send({ type: 'catalog-filters' }); } catch { return; }
  const g = box.querySelector('#fGenre'), k = box.querySelector('#fKind');
  if (!g || !k) return;
  g.insertAdjacentHTML('beforeend', filterLists.genres.map(x => `<option value="${x.id}" ${x.id === filters.genre ? 'selected' : ''}>${esc(x.title)}</option>`).join(''));
  k.insertAdjacentHTML('beforeend', filterLists.types.map(x => `<option value="${x.id}" ${x.id === filters.kind ? 'selected' : ''}>${esc(x.title)}</option>`).join(''));
}

function setMode(searching) {
  const b = document.getElementById('findBrowse');
  if (b) b.hidden = searching;
}

async function browse(reset) {
  lastQ = '';
  setMode(false);
  if (reset) { offset = 0; results = []; }
  const my = ++seq, out = document.getElementById('findOut');
  if (reset && out) out.innerHTML = `<p class="find-hint">${t('Завантажую…')}</p>`;
  const year = coll === 'year' ? new Date().getFullYear() : 0;
  let page = [];
  try { page = (await send({ type: 'catalog', status: coll === 'ongoing' ? 'ongoing' : '', year, genre: filters.genre, kind: filters.kind, offset, limit: PAGE })).results || []; }
  catch (e) { if (my === seq && out) out.innerHTML = `<p class="find-hint">${t('Каталог не відповів:')} ${esc(e.message)}</p>`; return; }
  if (my !== seq) return;
  results = results.concat(page);
  offset += page.length;
  more = page.length === PAGE;
  paint();
}

async function run(q) {
  if (q.length < 2) { lastQ = ''; return browse(true); }
  lastQ = q;
  setMode(true);
  const my = ++seq, out = document.getElementById('findOut');
  if (out) out.innerHTML = `<p class="find-hint">${t('Шукаю на YummyAnime…')}</p>`;
  try { results = (await send({ type: 'search', q, limit: 24 })).results || []; }
  catch (e) { if (my === seq && out) out.innerHTML = `<p class="find-hint">${t('Пошук не вдався:')} ${esc(e.message)}</p>`; return; }
  more = false;
  if (my === seq) paint();
}

function paint() {
  const out = document.getElementById('findOut');
  if (!out) return;
  document.getElementById('findMore').hidden = !more;
  if (!results.length) {
    out.innerHTML = `<p class="find-hint">${lastQ ? t('Нічого не знайдено. Спробуй іншу назву чи японську назву латиницею.') : t('Тут нічого немає з такими фільтрами.')}</p>`;
    return;
  }
  out.innerHTML = `<div class="find-grid">${yummyCardsHtml(results)}</div>`;
}
