import {
  getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode,
  newEpisodes, untilText, hoursText, ICONS
} from './store.js';
import { THEMES, MODES, SEASONS, SEASON_NAMES, applyTheme, resolveTheme, resolveSeason, seasonOf, startSeason, recolorSeason } from './theme.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let view = params.get('view') || params.get('list') || 'home';
let openId = null;        // item shown in the side drawer
let editing = false;      // skip re-renders while the user is typing
let pickSeed = Math.random();
let toastTimer = null;
let state = { items: [], settings: {} };

const VIEWS = [
  ['home', 'Огляд'],
  ...Object.entries(STATUSES),
  ['stale', 'Застигло'],
  ['all', 'Усі тайтли'],
  ['deleted', 'Видалені'],
  ['settings', 'Налаштування']
];
const SUBS = {
  home: '',
  watching: 'Що дивишся зараз. Клік по постеру відкриває картку тайтлу.',
  paused: 'Відкладене на потім.',
  planned: 'Що хочеш подивитись.',
  done: 'Досмотрене до кінця.',
  dropped: 'Кинуте.',
  stale: 'Тайтли в «Дивлюсь», які давно не відкривав.',
  all: 'Усе, крім видаленого.',
  deleted: 'Усе, що ти видаляв. Звідси можна повернути будь-який тайтл.',
  settings: 'Акаунт, вигляд, резервні копії й сайти.'
};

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
    b.textContent = 'Скасувати';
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
const byId = id => state.items.find(i => i.id === id);
const upd = (id, patch) => send({ type: 'update', id, patch });

function chipsHtml(it, { full = false } = {}) {
  const m = it.meta || {};
  const out = [];
  const fresh = it.status !== 'deleted' ? newEpisodes(it) : 0;
  if (fresh) out.push(`<span class="tag new">+${fresh} ${fresh === 1 ? 'нова серія' : 'нових'}</span>`);
  if (m.status === 'ongoing') out.push('<span class="tag soft">онгоінг</span>');
  if (m.status === 'announcement') out.push('<span class="tag plain">анонс</span>');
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

function tile(it) {
  const el = document.createElement('article');
  el.className = 'tile' + (it.openTabId ? ' is-open' : '');
  el.tabIndex = 0;
  el.dataset.id = it.id;
  const next = resumeEpisode(it);
  const info = [];
  if (it.status === 'deleted') info.push(`видалено ${esc(ago(it.deletedAt))}`);
  else {
    info.push(esc(progressText(it)));
    if (it.openTabId) info.push('<span class="live">відкрито</span>');
    else if (it.meta?.status === 'ongoing' && it.meta.nextDate && !newEpisodes(it)) info.push(`нова ${esc(untilText(it.meta.nextDate))}`);
  }
  el.innerHTML = `
    <div class="cover">
      ${it.poster ? `<img src="${esc(it.poster)}" alt="" loading="lazy">` : `<div class="ph">${esc((it.title || '?')[0].toUpperCase())}</div>`}
      <div class="badges">${it.myRating ? `<span class="tag mine" title="Моя оцінка">★ ${it.myRating}</span>` : ''}${chipsHtml(it)}${isStale(it, state.settings) ? '<span class="tag plain">давно не відкривав</span>' : ''}</div>
      ${it.status === 'deleted' ? '' : `<button class="play" data-a="play" title="${it.openTabId ? 'Перейти до вкладки' : `Продовжити з серії ${next}`}" aria-label="Продовжити з серії ${next}">${ICONS.play}</button>`}
      <div class="shade">${stripHtml(it, { max: 40 })}<span>${it.status === 'deleted' ? '' : caughtUp(it) ? 'усе, що вийшло, переглянуто' : `далі серія ${next}`}</span></div>
    </div>
    <div class="name">${esc(it.title)}</div>
    <div class="info">${info.join('<span aria-hidden="true">/</span>')}</div>`;
  return el;
}

function tilesHtmlInto(container, list, big = false) {
  const g = document.createElement('div');
  g.className = 'tiles' + (big ? ' big' : '');
  list.forEach((it, i) => { const t = tile(it); t.style.setProperty('--i', Math.min(i, 24)); g.append(t); });
  container.append(g);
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
    box.innerHTML = `<div class="empty">Тут з'являться твої тайтли.<br>Відкрий сторінку аніме на YummyAnime: коли закриєш вкладку, тайтл сам потрапить у «Дивлюсь».</div>`;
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
    const s = sec('Продовжити перегляд', fresh.length ? `нові серії в ${fresh.length}` : `${watching.length} тайтл(ів)`);
    tilesHtmlInto(s, watching.slice(0, 18), true);
    if (watching.length > 18) {
      const more = document.createElement('button');
      more.className = 'quiet'; more.textContent = `Усі ${watching.length} у «Дивлюсь»`; more.style.marginTop = '12px';
      more.onclick = () => go('watching');
      s.append(more);
    }
  }

  if (ongoing.length) {
    const s = sec('Розклад онгоінгів', 'коли вийде наступна серія');
    const g = document.createElement('div');
    g.className = 'schedule';
    for (const it of ongoing.slice(0, 12)) {
      const m = it.meta;
      const d = document.createElement('div');
      d.className = 'sched'; d.dataset.id = it.id; d.tabIndex = 0;
      const when = m.nextDate ? new Date(m.nextDate) : null;
      d.innerHTML = `${poster(it)}
        <div class="w"><b>${esc(it.title)}</b><span>вийшло ${m.aired}${m.count ? ` з ${m.count}` : ''}, переглянуто ${it.watched.length}</span></div>
        <div class="when">${when ? `<b>${when.toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'short' })}</b>${esc(untilText(m.nextDate))}` : 'дата невідома'}</div>`;
      g.append(d);
    }
    s.append(g);
  }

  if (stale.length) {
    const s = sec('Давно не відкривав', `понад ${state.settings.staleDays} дн`, '<button id="pauseStale">Відкласти всі</button>');
    tilesHtmlInto(s, stale.slice(0, 12));
    s.querySelector('#pauseStale').onclick = async () => {
      for (const it of stale) await upd(it.id, { status: 'paused' });
      toast(`Відкладено: ${stale.length}`);
    };
  }

  if (planned.length) {
    const it = planned[Math.floor(pickSeed * planned.length) % planned.length];
    const s = sec('Що подивитись з планів', `${planned.length} у списку`);
    const d = document.createElement('div');
    d.className = 'pick';
    d.innerHTML = `${poster(it)}
      <div>
        <h3>${esc(it.title)}</h3>
        <div class="chips">${chipsHtml(it, { full: true })}</div>
        ${it.meta?.description ? `<p>${esc(it.meta.description.slice(0, 320))}${it.meta.description.length > 320 ? '…' : ''}</p>` : '<p>Опису поки нема.</p>'}
        <div class="acts">
          <button class="primary" data-pick="start">Почати дивитись</button>
          <button data-pick="other">Інший варіант</button>
          <button class="quiet" data-pick="card">Детальніше</button>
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
    title: (a, b) => a.title.localeCompare(b.title, 'uk'),
    progress: (a, b) => pr(b) - pr(a),
    rating: (a, b) => (b.meta?.rating || 0) - (a.meta?.rating || 0),
    mine: (a, b) => (b.myRating || 0) - (a.myRating || 0) || touched(b) - touched(a)
  }[kind];
}

function renderList(box) {
  const items = state.items;
  const stale = items.filter(i => isStale(i, state.settings));
  let list = view === 'all' ? live() : view === 'stale' ? stale : items.filter(i => i.status === view);
  const q = $('q').value.trim().toLowerCase();
  const genre = $('genre').value;
  if (q) list = list.filter(i => i.title.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q));
  if (genre) list = list.filter(i => (i.meta?.genres || []).includes(genre));
  list = [...list].sort(view === 'deleted' ? (a, b) => (b.deletedAt || 0) - (a.deletedAt || 0) : sorter($('sort').value));

  if (!list.length) {
    box.innerHTML = `<div class="empty">${q || genre ? 'Нічого не знайдено.' : view === 'deleted' ? 'Видалених немає.' : 'Тут поки порожньо.'}</div>`;
    return;
  }
  tilesHtmlInto(box, list);

  if (view === 'deleted' && !q && !genre) {
    const d = document.createElement('div');
    d.className = 'purge';
    d.innerHTML = '<button class="quiet" id="purge">Очистити «Видалені» назавжди</button>';
    box.append(d);
    $('purge').onclick = async e => {
      const b = e.currentTarget;
      if (!b.dataset.sure) {
        b.dataset.sure = '1';
        b.textContent = `Точно? ${list.length} тайтл(ів) зникнуть без можливості повернути. Натисни ще раз`;
        b.classList.add('danger-text');
        return;
      }
      const r = await send({ type: 'purge-deleted' });
      toast(`Остаточно видалено: ${r.removed}`);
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
    <button class="icon-btn close" aria-label="Закрити">${ICONS.x}</button>
    <div class="hero">
      ${poster(it)}
      <div>
        <div class="t" contenteditable="plaintext-only" spellcheck="false" title="Клікни, щоб перейменувати">${esc(it.title)}</div>
        <div class="chips">${chipsHtml(it, { full: true })}</div>
        ${del ? '<button class="primary" data-a="restore">Повернути зі «Видалених»</button>'
          : `<button class="primary" data-a="open">${it.openTabId ? 'Перейти до вкладки' : caughtUp(it) ? 'Відкрити сторінку' : `Продовжити з серії ${next}`}</button>`}
      </div>
    </div>
    <div class="sec">
      <h4>Серії: клік по номеру ставить «переглянуто до цієї»</h4>
      ${stripHtml(it, { interactive: true, max: 400, numbers: true })}
      <div class="line">
        <span>${esc(progressText(it))}${left ? `, лишилось ${left}${remainH ? ` (≈ ${remainH})` : ''}` : ''}</span>
        ${m.status === 'ongoing' ? `<span>вийшло ${m.aired}${m.nextDate ? `, наступна ${esc(untilText(m.nextDate))}` : ''}</span>` : ''}
        ${m.count ? '' : `<label>усього серій <input data-f="total" type="number" min="0" value="${it.total || ''}" placeholder="?"></label>`}
      </div>
    </div>
    <div class="sec">
      <h4>Список</h4>
      <div class="statusbar">${Object.entries(STATUSES).map(([k, v]) => `<button data-status="${k}" aria-pressed="${k === it.status}">${v}</button>`).join('')}</div>
    </div>
    ${['done', 'dropped'].includes(it.status) || it.myRating ? `<div class="sec">
      <h4>Моя оцінка${it.status === 'dropped' ? ' (кинуто)' : ''}</h4>
      <div class="stars10">${Array.from({ length: 10 }, (_, k) => `<button data-my="${k + 1}" aria-pressed="${it.myRating === k + 1}">${k + 1}</button>`).join('')}</div>
      <textarea data-f="review" placeholder="Що сподобалось чи ні, кому порадити">${esc(it.review || '')}</textarea>
    </div>` : ''}
    <div class="sec">
      <h4>Нотатка</h4>
      <textarea data-f="note" placeholder="На чому зупинився, хто порадив, яка озвучка">${esc(it.note)}</textarea>
    </div>
    ${m.description ? `<div class="sec"><h4>Опис</h4><p class="desc">${esc(m.description)}</p></div>` : ''}
    ${m.order?.length > 1 ? `<div class="sec"><h4>Порядок перегляду франшизи</h4><div class="order">${m.order.map(o => {
      const url = `${new URL(it.url).origin}/catalog/item/${o.url}`;
      const mine = it.url.includes(`/catalog/item/${o.url}`);
      const known = state.items.find(x => x.url.includes(`/catalog/item/${o.url}`) && x.status !== 'deleted');
      return `<div class="${mine ? 'me' : ''}"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(o.title || o.url)}</a>${o.type ? `<span class="tag plain">${esc(o.type)}</span>` : ''}${
        mine ? '' : known ? `<span class="tag soft">${esc(STATUSES[known.status] || '')}</span>` : `<button data-plan="${esc(url)}" data-title="${esc(o.title)}">В плани</button>`}</div>`;
    }).join('')}</div></div>` : ''}
    <div class="foot">
      <a href="${esc(it.lastUrl || it.url)}" target="_blank" rel="noopener">Відкрити сторінку на сайті</a>
      ${del ? '' : '<button class="quiet danger-text" data-a="del">Видалити</button>'}
    </div>`;

  const t = d.querySelector('.t');
  t.addEventListener('focus', () => editing = true);
  t.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
  t.addEventListener('blur', () => {
    editing = false;
    const v = t.textContent.trim();
    if (v && v !== it.title) upd(it.id, { title: v }); else t.textContent = it.title;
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
    if (it.total && list.length >= it.total && it.status === 'watching') { patch.status = 'done'; toast(`${it.title}: переглянуто до кінця`); }
    return upd(it.id, patch);
  }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.my) {
    const v = +b.dataset.my === it.myRating ? 0 : +b.dataset.my; // clicking the same score clears it
    await upd(it.id, { myRating: v });
    return toast(v ? `Моя оцінка: ${v}/10` : 'Оцінку прибрано');
  }
  if (b.dataset.status) {
    const from = it.status;
    await upd(it.id, { status: b.dataset.status });
    toast(`${it.title}: ${STATUSES[b.dataset.status]}`, () => upd(it.id, { status: from }));
  }
  if (b.dataset.plan) {
    await send({ type: 'add-url', url: b.dataset.plan, title: b.dataset.title, status: 'planned' });
    toast(`Додано в «В планах»: ${b.dataset.title}`);
  }
  if (b.dataset.a === 'open') send({ type: 'open', id: it.id });
  if (b.dataset.a === 'restore') {
    const r = await send({ type: 'restore', id: it.id });
    toast(`Повернуто в «${STATUSES[r.item.status]}»`, () => send({ type: 'delete', id: it.id }));
  }
  if (b.dataset.a === 'del') {
    const r = await send({ type: 'delete', id: it.id });
    toast(`Перенесено у «Видалені»: ${it.title}`, () => send({ type: 'restore', id: it.id, status: r.prevStatus }));
    closeDrawer();
  }
});
$('scrim').addEventListener('click', closeDrawer);

// Tile / schedule click: the play button resumes, anything else opens the drawer.
$('content').addEventListener('click', e => {
  const host = e.target.closest('[data-id]');
  if (!host) return;
  if (e.target.closest('[data-a="play"]')) { e.stopPropagation(); send({ type: 'open', id: host.dataset.id }); return; }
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
  const count = k => ['home', 'settings'].includes(k) ? '' : k === 'all' ? live().length : k === 'stale' ? stale.length : items.filter(i => i.status === k).length;
  const fresh = items.filter(i => i.status === 'watching' && newEpisodes(i) > 0).length;
  $('nav').innerHTML = VIEWS.map(([k, v]) => {
    if (k === 'stale' && !stale.length && view !== 'stale') return '';
    const sep = ['watching', 'stale', 'deleted'].includes(k) ? '<div class="sep"></div>' : '';
    const extra = k === 'watching' && fresh ? `<span class="new" title="Нові серії">+${fresh}</span>`
      : k === 'settings' ? `<span class="gear" aria-hidden="true">${GEAR}</span>` : `<span>${count(k)}</span>`;
    return `${sep}<button data-k="${k}" class="${k === 'stale' ? 'stale-nav' : ''}${k === 'settings' ? ' settings-nav' : ''}" aria-current="${k === view}">${v}${extra}</button>`;
  }).join('');

  const all = live();
  const eps = all.reduce((s, i) => s + (i.watched || []).length, 0);
  const secs = all.reduce((s, i) => s + (i.watched || []).length * (i.meta?.epDuration || 24 * 60), 0);
  $('stats').innerHTML = `
    <div><b>${eps}</b><span>серій переглянуто</span></div>
    <div><b>${hoursText(secs).replace(' год', '')}</b><span>годин перегляду</span></div>
    <div><b>${items.filter(i => i.status === 'done').length}</b><span>досмотрено</span></div>
    <div><b>${all.length}</b><span>тайтлів у списках</span></div>`;

  // genres across all listed titles
  const genres = new Map();
  for (const i of all) for (const g of i.meta?.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
  const cur = $('genre').value;
  $('genre').innerHTML = '<option value="">Усі жанри</option>' +
    [...genres].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<option value="${esc(g)}" ${g === cur ? 'selected' : ''}>${esc(g)} (${n})</option>`).join('');
  $('genre').hidden = !genres.size;
}

const GEAR = '<svg viewBox="0 0 20 20" width="15" height="15"><path fill="currentColor" d="M11.3 2l.4 2.1c.5.2 1 .5 1.4.8l2-.8 1.3 2.3-1.6 1.4c.1.5.1 1.1 0 1.6l1.6 1.4-1.3 2.3-2-.8c-.4.3-.9.6-1.4.8L11.3 18H8.7l-.4-2.1c-.5-.2-1-.5-1.4-.8l-2 .8-1.3-2.3 1.6-1.4a5 5 0 0 1 0-1.6L3.6 6.2l1.3-2.3 2 .8c.4-.3.9-.6 1.4-.8L8.7 2h2.6zM10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>';

// ---------- settings page ----------

function seg(name, options, current) {
  return `<div class="segset" role="radiogroup" data-set="${name}">${Object.entries(options).map(([k, v]) =>
    `<button role="radio" data-v="${k}" aria-checked="${k === current}">${v}</button>`).join('')}</div>`;
}

const REASONS = { 'before-sign-in': 'перед входом', auto: 'щоденна', manual: 'вручну', update: 'перед оновленням', 'before-import': 'перед імпортом', 'before-purge': 'перед очищенням', 'before-restore': 'перед відновленням' };

async function renderSettings(box) {
  const s = state.settings;
  const resolved = resolveTheme(s, state.items);
  const all = live();
  const eps = all.reduce((n, i) => n + (i.watched || []).length, 0);
  const { backups = [] } = await send({ type: 'backups-list' });
  const acct = await send({ type: 'account-status' });
  box.innerHTML = `
  <div class="settings">
    <section class="card account" id="account">${accountHtml(acct, all.length, eps)}</section>
    <section class="card">
      <h2>Вигляд</h2>
      <div class="row"><div><b>Тема</b><p>«Авто» бере тему сайту, з якого більшість твоїх тайтлів. Зараз: ${esc(THEMES[resolved])}.</p></div>
        <div class="swatches" data-set="theme">${Object.entries(THEMES).map(([k, v]) =>
          `<button class="swatch sw-${k}" data-v="${k}" aria-pressed="${k === (s.theme || 'auto')}"><i></i>${v}</button>`).join('')}</div></div>
      <div class="row"><div><b>Режим</b><p>Світлий, темний або як у системі.</p></div>${seg('mode', MODES, s.mode || 'system')}</div>
      <div class="row"><div><b>Сезонне оформлення</b><p>Сніг, сакура, світлячки чи листя на фоні. «Авто» змінює сезон за датою, зараз ${SEASON_NAMES[seasonOf()]}.</p></div>${seg('season', SEASONS, s.season || 'auto')}</div>
      <div class="row"><div><b>Анімації</b><p>Вимикає рух в інтерфейсі й сезонні частинки.</p></div>
        <label class="switch"><input type="checkbox" id="motion" ${s.motion !== false ? 'checked' : ''}><span></span></label></div>
    </section>

    <section class="card">
      <h2>Дані й резервні копії</h2>
      <div class="row"><div><b>Експорт та імпорт</b><p>Увесь список з прогресом, нотатками й даними про тайтли в одному файлі JSON. Імпорт додає записи й пропускає дублікати.</p></div>
        <div class="btns"><button class="primary" id="export">Експортувати</button><button id="import">Імпортувати</button></div></div>
      <input type="file" id="file" accept="application/json,.json" hidden>
      <div class="row"><div><b>Автоматичні копії</b><p>Щодня та перед імпортом, очищенням чи оновленням розширення. Зберігаються останні 10.</p></div>
        <div class="btns"><button id="backupNow">Зробити копію зараз</button></div></div>
      <ul class="backups">${backups.length ? backups.map(b => `
        <li><span><b>${new Date(b.at).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> ${esc(REASONS[b.reason] || b.reason)}, ${b.count} тайтл(ів)</span>
          <span><button class="quiet" data-dl="${b.at}">Завантажити</button><button class="quiet" data-restore="${b.at}">Відновити</button></span></li>`).join('')
        : '<li class="muted">Копій ще немає.</li>'}</ul>
      <div class="row"><div><b>Дані з YummyAnime</b><p>Кількість серій, дати виходу, рейтинги й описи оновлюються самі раз на 3 години.</p></div>
        <div class="btns"><button id="refresh">Оновити зараз</button></div></div>
    </section>

    <section class="card">
      <h2>Сайти</h2>
      <p class="lead">Розширення реагує лише на ці сайти. Повна підтримка (серії, дані про тайтл) поки тільки для YummyAnime.</p>
      <div class="chips">${['YummyAnime', 'AnimeGO', 'AniLibria', 'Jut.su', 'AnimeVost', 'Anime365', 'HiAnime', 'Crunchyroll', 'Shikimori'].map(n => `<span class="tag plain">${n}</span>`).join('')}</div>
      <label class="field">Свої сайти, домен на рядок
        <textarea id="customSites" rows="3" placeholder="наприклад: anitube.in.ua">${esc((s.customSites || []).join('\n'))}</textarea></label>
    </section>

    <section class="card">
      <h2>Списки</h2>
      <div class="row"><div><b>«Давно не відкривав»</b><p>Через скільки днів тайтл у «Дивлюсь» вважається застиглим.</p></div>
        <label class="num"><input id="staleDays" type="number" min="1" max="365" value="${s.staleDays}"> дн</label></div>
    </section>

  </div>`;
}

// ---------- account ----------

const ROLE = { admin: 'Адмін', user: 'Користувач' };

function accountHtml(a, count, eps) {
  if (!a.signedIn) return `
    <h2>Акаунт і синхронізація</h2>
    <p class="lead">Без акаунта список живе лише в цьому браузері. Увійди, щоб тайтли зберігались у базі, підтягувались на будь-якому пристрої й синхронізувались. Перший акаунт стає адміном.</p>
    <form class="auth" id="authForm" autocomplete="on">
      <label class="field">Пошта <input type="email" id="authEmail" autocomplete="email" required></label>
      <label class="field">Пароль <input type="password" id="authPass" autocomplete="current-password" minlength="6" required></label>
      ${a.localCount ? `<label class="check"><input type="checkbox" id="authKeep" checked> Додати в акаунт ${a.localCount} тайтл(ів), збережені в цьому браузері без акаунта</label>` : ''}
      <p class="auth-error" id="authError" role="alert"></p>
      <div class="btns">
        <button class="primary" type="submit" data-auth="sign-in">Увійти</button>
        <button type="submit" data-auth="sign-up">Створити акаунт</button>
      </div>
    </form>`;
  const when = a.lastSyncAt ? new Date(a.lastSyncAt).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ще не було';
  return `
    <h2>Акаунт і синхронізація</h2>
    <div class="row"><div><b>${esc(a.email)}</b> <span class="tag ${a.role === 'admin' ? 'soft' : 'plain'}">${ROLE[a.role] || a.role}</span>
      <p>Остання синхронізація: ${esc(when)}. Далі сама кожні 30 хвилин і після змін. Після виходу список у цьому браузері очиститься, а тайтли залишаться в акаунті.</p>
      ${a.lastError ? `<p class="auth-error">Остання помилка: ${esc(a.lastError)}</p>` : ''}</div>
      <div class="btns"><button class="primary" id="syncNow">${a.busy ? 'Синхронізую…' : 'Синхронізувати'}</button><button id="signOut">Вийти</button></div></div>
    ${a.role === 'admin' ? '<div class="admin"><b>Користувачі</b><p>Як адмін ти бачиш усіх і можеш змінювати ролі. Списки інших користувачів доступні тобі лише для читання.</p><div id="users" class="users muted">Завантажую…</div></div>' : ''}`;
}

async function loadUsers() {
  const box = $('users');
  if (!box) return;
  try {
    const { users } = await send({ type: 'admin-users' });
    box.classList.remove('muted');
    box.innerHTML = `<table><thead><tr><th>Пошта</th><th>Тайтлів</th><th>Роль</th><th>З нами з</th></tr></thead><tbody>${users.map(u => `
      <tr><td>${esc(u.email || u.display_name || u.id)}</td><td>${u.items}</td>
      <td><select data-role="${u.id}" aria-label="Роль">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td>${new Date(u.created_at).toLocaleDateString('uk-UA')}</td></tr>`).join('')}</tbody></table>`;
  } catch (e) { box.textContent = 'Не вдалося завантажити: ' + e.message; }
}

async function onAuthSubmit(e) {
  e.preventDefault();
  const kind = e.submitter?.dataset.auth || 'sign-in';
  const err = $('authError');
  err.textContent = '';
  e.submitter.disabled = true;
  const label = e.submitter.textContent;
  e.submitter.textContent = kind === 'sign-up' ? 'Створюю…' : 'Входжу…';
  try {
    const r = await send({ type: kind, email: $('authEmail').value.trim(), password: $('authPass').value, keepLocal: $('authKeep') ? $('authKeep').checked : true });
    if (r.needsConfirm) err.textContent = 'Акаунт створено, але Supabase чекає підтвердження пошти. Вимкни «Confirm email» у налаштуваннях проєкту або підтверди лист.';
    else { toast(`Готово: відправлено ${r.pushed ?? 0}, отримано ${r.pulled ?? 0}`); render(true); }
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
    b.textContent = 'Синхронізую…';
    try { const r = await send({ type: 'sync-now' }); toast(`Синхронізовано: відправлено ${r.pushed ?? 0}, отримано ${r.pulled ?? 0}`); }
    catch (x) { toast('Не вдалося: ' + x.message); }
    return render(true);
  }
  if (b.id === 'signOut') {
    const force = b.dataset.force === '1';
    b.disabled = true; b.textContent = 'Виходжу…';
    const r = await send({ type: 'sign-out', force });
    if (r.needsForce) {
      b.disabled = false; b.dataset.force = '1'; b.classList.add('danger-text');
      b.textContent = 'Вийти все одно';
      return toast('Не вдалося синхронізувати. Якщо вийти зараз, останні зміни залишаться лише в резервній копії.');
    }
    toast('Ти вийшов. Тайтли залишились в акаунті.');
    return render(true);
  }
  if (b.id === 'export') return exportJson();
  if (b.id === 'import') return $('file').click();
  if (b.id === 'backupNow') { await send({ type: 'backup-now' }); toast('Копію зроблено'); return render(true); }
  if (b.id === 'refresh') {
    toast('Оновлюю дані з YummyAnime…');
    const r = await send({ type: 'refresh-meta', force: true });
    return toast(r.busy ? 'Оновлення вже йде, зачекай хвилинку' : `Оновлено тайтлів: ${r.updated}`);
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
      b.textContent = 'Точно? Натисни ще раз';
      b.classList.add('danger-text');
      return;
    }
    const r = await send({ type: 'backup-restore', at: +b.dataset.restore });
    toast(`Відновлено: ${r.restored} записів. Попередній стан теж збережено копією.`);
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
  toast('Файл збережено в «Завантаження»');
}

$('content').addEventListener('click', e => { if (view === 'settings') onSettingsClick(e); });
$('content').addEventListener('change', async e => {
  if (view !== 'settings') return;
  const t = e.target;
  if (t.dataset.role) {
    try { await send({ type: 'admin-set-role', id: t.dataset.role, role: t.value }); toast('Роль змінено'); }
    catch (x) { toast('Не вдалося: ' + x.message); }
    return;
  }
  if (t.id === 'motion') await send({ type: 'settings', settings: { motion: t.checked } });
  if (t.id === 'staleDays') await send({ type: 'settings', settings: { staleDays: t.value } });
  if (t.id === 'customSites') {
    await send({ type: 'settings', settings: { customSites: t.value.split(/\s+/).map(s => s.trim()).filter(Boolean) } });
    toast('Список сайтів збережено');
  }
  if (t.id === 'file') {
    const f = t.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const r = await send({ type: 'import', items: data.items || data });
      toast(`Імпортовано: ${r.added}`);
    } catch (err) { toast('Не вдалося прочитати файл: ' + err.message); }
    t.value = '';
  }
});

// ---------- render ----------

let firstPaint = true;

async function render(force) {
  state = await getState();
  applyTheme(state.settings, state.items);
  startSeason(resolveSeason(state.settings));
  recolorSeason();
  if (openId) renderDrawer();
  if (editing && !force) return;
  if (view === 'settings' && !force && document.activeElement?.closest?.('.settings')) return;
  renderNav();
  const label = Object.fromEntries(VIEWS)[view] || '';
  $('h1').textContent = label;
  $('sub').textContent = view === 'home'
    ? `Зараз ${SEASON_NAMES[seasonOf()]}.${live().filter(i => i.status === 'watching').length ? ` У «Дивлюсь» ${live().filter(i => i.status === 'watching').length} тайтл(ів).` : ''}`
    : SUBS[view] || '';
  $('ctrl').hidden = view === 'home' || view === 'settings';
  const box = $('content');
  box.innerHTML = '';
  box.classList.toggle('enter', firstPaint);
  firstPaint = false;
  if (view === 'home') renderHome(box);
  else if (view === 'settings') {
    await renderSettings(box);
    $('authForm')?.addEventListener('submit', onAuthSubmit);
    loadUsers();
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
$('sort').addEventListener('change', () => { try { localStorage.setItem('sort', $('sort').value); } catch {} render(true); });
try { const s = localStorage.getItem('sort'); if (s) $('sort').value = s; } catch {}

// ---------- add dialog ----------

$('openAdd').addEventListener('click', () => { $('addDialog').showModal(); $('bulk').focus(); });
$('addForm').addEventListener('submit', async e => {
  if (e.submitter?.value !== 'add') return;
  e.preventDefault();
  const urls = $('bulk').value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
  if (!urls.length) return toast('Не бачу жодного посилання, що починається з http');
  let added = 0;
  for (const url of urls) {
    const r = await send({ type: 'add-url', url, status: $('bulkStatus').value });
    if (!r.existed) added++;
  }
  $('bulk').value = '';
  $('addDialog').close();
  toast(`Додано: ${added}${urls.length - added ? `, вже були в списку: ${urls.length - added}` : ''}`);
});

$('ver').textContent = `Версія ${chrome.runtime.getManifest().version}`;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.settings) return render(true); // appearance changes apply immediately
  if (ch.items || ch.progress) render();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => recolorSeason());
await render(true);
if (params.get('id') && byId(params.get('id'))) openDrawer(params.get('id'));
setInterval(() => render(), 60000);
