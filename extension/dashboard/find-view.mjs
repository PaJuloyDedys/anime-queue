// "Find" page (3.0): search the YummyAnime catalogue and start watching right away.
// ▶ Watch opens the watch page (watch/watch.html?u=…); a title that isn't in a list yet is added
// by the usual rules (first episode watched → Watching, or the tab closed after 8 s).
import { esc, send, STATUSES } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';
import { D } from './ctx.mjs';

let lastQ = '', results = [], seq = 0, timer = 0;
const watchUrl = r => chrome.runtime.getURL(`watch/watch.html?u=${encodeURIComponent(r.url)}&t=${encodeURIComponent(r.title)}&p=${encodeURIComponent(r.poster || '')}`);
const listName = s => STATUSES[s] || s;

export function renderFind(box) {
  box.innerHTML = `<div class="find">
    <label class="find-q"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <input id="findQ" type="search" autocomplete="off" placeholder="${t('Назва аніме: Фрірен, Атака титанів…')}" value="${esc(lastQ)}" aria-label="${t('Пошук на YummyAnime')}"></label>
    <div id="findOut"></div></div>`;
  const q = box.querySelector('#findQ');
  q.focus();
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => run(q.value.trim()), 400); };
  q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); run(q.value.trim()); } };
  box.querySelector('#findOut').onclick = onClick;
  if (lastQ) paint(); else hint();
}

function hint() {
  const out = document.getElementById('findOut');
  if (out) out.innerHTML = `<p class="find-hint">${t('Шукай будь-яке аніме з каталогу YummyAnime і дивись одразу тут: ▶ відкриє плеєр у Tsuzuki. Якщо подивишся першу серію, тайтл сам стане в «Дивлюсь».')}</p>`;
}

async function run(q) {
  lastQ = q;
  if (q.length < 2) { results = []; return hint(); }
  const my = ++seq, out = document.getElementById('findOut');
  if (out) out.innerHTML = `<p class="find-hint">${t('Шукаю на YummyAnime…')}</p>`;
  try { results = (await send({ type: 'search', q, limit: 24 })).results || []; }
  catch (e) { if (my === seq && out) out.innerHTML = `<p class="find-hint">${t('Пошук не вдався:')} ${esc(e.message)}</p>`; return; }
  if (my === seq) paint();
}

function paint() {
  const out = document.getElementById('findOut');
  if (!out) return;
  if (!results.length) { out.innerHTML = `<p class="find-hint">${t('Нічого не знайдено. Спробуй іншу назву чи японську назву латиницею.')}</p>`; return; }
  out.innerHTML = `<div class="find-grid">${results.map((r, k) => `
    <article class="fcard" data-k="${k}">
      <button class="fposter" data-act="watch" title="${t('Дивитися')}">${r.big || r.poster ? `<img src="${esc(r.big || r.poster)}" alt="" loading="lazy">` : `<span>${esc((r.title || '?')[0])}</span>`}<i>▶</i></button>
      <div class="fbody"><b title="${esc(r.title)}">${esc(r.title)}</b>
        <span class="fmeta">${[r.year || '', r.type, r.episodes ? `${r.episodes} ${t('сер.')}` : '', r.rating ? `★ ${(+r.rating).toFixed(1)}` : ''].filter(Boolean).map(esc).join(' · ')}</span>
        ${r.status === 'ongoing' ? `<span class="tag soft">${t('онгоінг')}</span>` : r.status === 'announcement' ? `<span class="tag plain">${t('анонс')}</span>` : ''}
        <div class="facts">
          <button class="primary" data-act="watch">▶ ${t('Дивитися')}</button>
          ${r.known ? `<span class="tag plain">${esc(listName(r.known.status))}</span>` : `<button data-act="plan">+ ${t('В плани')}</button>`}
        </div></div>
    </article>`).join('')}</div>`;
}

async function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const r = results[+b.closest('[data-k]').dataset.k];
  if (b.dataset.act === 'watch') {
    if (r.known?.id && r.known.status !== 'deleted') return send({ type: 'open', id: r.known.id });
    return chrome.tabs.create({ url: watchUrl(r) });
  }
  if (b.dataset.act === 'plan') {
    await send({ type: 'add-url', url: r.url, title: r.title, status: 'planned' });
    D.toast(t('Додано в «В планах»: {t}', { t: r.title }));
    r.known = { status: 'planned' };
    paint();
  }
}
