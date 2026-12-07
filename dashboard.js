import {
  getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode,
  newEpisodes, untilText, hoursText, ICONS
} from './store.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let view = params.get('view') || params.get('list') || 'home';
let openId = null;        // який тайтл відкрито в боковій картці
let editing = false;      // не перемальовувати, поки людина друкує
let pickSeed = Math.random();
let toastTimer = null;
let state = { items: [], settings: {} };

const VIEWS = [
  ['home', 'Огляд'],
  ...Object.entries(STATUSES),
  ['stale', 'Застигло'],
  ['all', 'Усі тайтли'],
  ['deleted', 'Видалені']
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
  deleted: 'Усе, що ти видаляв. Звідси можна повернути будь-який тайтл.'
};

// ---------- дрібниці ----------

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

// Онгоінг, у якому переглянуто все, що вже вийшло.
const caughtUp = it => it.meta?.status === 'ongoing' && it.meta.aired && (it.watched || []).length >= it.meta.aired;

// ---------- плитка ----------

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
      <div class="badges">${chipsHtml(it)}${isStale(it, state.settings) ? '<span class="tag plain">давно не відкривав</span>' : ''}</div>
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
  for (const it of list) g.append(tile(it));
  container.append(g);
}

// ---------- огляд ----------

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

// ---------- списки ----------

function sorter(kind) {
  const pr = i => i.total ? (i.watched || []).length / i.total : 0;
  return {
    recent: (a, b) => (!!b.openTabId - !!a.openTabId) || (!!newEpisodes(b) - !!newEpisodes(a)) || touched(b) - touched(a),
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title, 'uk'),
    progress: (a, b) => pr(b) - pr(a),
    rating: (a, b) => (b.meta?.rating || 0) - (a.meta?.rating || 0)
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

// ---------- бокова картка тайтлу ----------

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

// Клік по плитці / рядку розкладу: кнопка ▶ продовжує, решта відкриває картку.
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

// ---------- навігація, статистика ----------

function renderNav() {
  const items = state.items;
  const stale = items.filter(i => isStale(i, state.settings));
  const count = k => k === 'home' ? '' : k === 'all' ? live().length : k === 'stale' ? stale.length : items.filter(i => i.status === k).length;
  const fresh = items.filter(i => i.status === 'watching' && newEpisodes(i) > 0).length;
  $('nav').innerHTML = VIEWS.map(([k, v]) => {
    if (k === 'stale' && !stale.length && view !== 'stale') return '';
    const sep = k === 'watching' || k === 'stale' || k === 'deleted' ? '<div class="sep"></div>' : '';
    const extra = k === 'watching' && fresh ? `<span class="new" title="Нові серії">+${fresh}</span>` : `<span>${count(k)}</span>`;
    return `${sep}<button data-k="${k}" class="${k === 'stale' ? 'stale-nav' : ''}" aria-current="${k === view}">${v}${extra}</button>`;
  }).join('');

  const all = live();
  const eps = all.reduce((s, i) => s + (i.watched || []).length, 0);
  const secs = all.reduce((s, i) => s + (i.watched || []).length * (i.meta?.epDuration || 24 * 60), 0);
  $('stats').innerHTML = `
    <div><b>${eps}</b><span>серій переглянуто</span></div>
    <div><b>${hoursText(secs).replace(' год', '')}</b><span>годин перегляду</span></div>
    <div><b>${items.filter(i => i.status === 'done').length}</b><span>досмотрено</span></div>
    <div><b>${all.length}</b><span>тайтлів у списках</span></div>`;

  // жанри з усіх тайтлів поточного списку
  const genres = new Map();
  for (const i of all) for (const g of i.meta?.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
  const cur = $('genre').value;
  $('genre').innerHTML = '<option value="">Усі жанри</option>' +
    [...genres].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<option value="${esc(g)}" ${g === cur ? 'selected' : ''}>${esc(g)} (${n})</option>`).join('');
  $('genre').hidden = !genres.size;
}

async function render(force) {
  state = await getState();
  if (openId) renderDrawer();
  if (editing && !force) return;
  renderNav();
  const label = Object.fromEntries(VIEWS)[view] || '';
  $('h1').textContent = label;
  $('sub').textContent = SUBS[view] || '';
  $('ctrl').hidden = view === 'home';
  const box = $('content');
  box.innerHTML = '';
  if (view === 'home') renderHome(box); else renderList(box);
  if (document.activeElement !== $('staleDays')) $('staleDays').value = state.settings.staleDays;
  if (document.activeElement !== $('customSites')) $('customSites').value = (state.settings.customSites || []).join('\n');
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

$('bulkAdd').addEventListener('click', async () => {
  const urls = $('bulk').value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
  if (!urls.length) return toast('Не бачу жодного посилання, що починається з http');
  let added = 0;
  for (const url of urls) {
    const r = await send({ type: 'add-url', url, status: $('bulkStatus').value });
    if (!r.existed) added++;
  }
  $('bulk').value = '';
  toast(`Додано: ${added}${urls.length - added ? `, вже були в списку: ${urls.length - added}` : ''}`);
});

$('customSites').addEventListener('change', () => send({ type: 'settings', settings: {
  customSites: $('customSites').value.split(/\s+/).map(s => s.trim()).filter(Boolean) } }).then(() => toast('Список сайтів збережено')));
$('staleDays').addEventListener('change', () => send({ type: 'settings', settings: { staleDays: $('staleDays').value } }));
$('refresh').addEventListener('click', async () => {
  toast('Оновлюю дані з YummyAnime…');
  const r = await send({ type: 'refresh-meta', force: true });
  toast(r.busy ? 'Оновлення вже йде, зачекай хвилинку' : `Оновлено тайтлів: ${r.updated}`);
});

$('export').addEventListener('click', async () => {
  const { items, settings, progress } = await getState();
  const data = JSON.stringify({ version: 3, app: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(), settings, progress,
    items: items.map(({ openTabId, ...rest }) => rest) }, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = `anime-queue-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const r = await send({ type: 'import', items: data.items || data });
    toast(`Імпортовано: ${r.added}`);
  } catch (err) { toast('Не вдалося прочитати файл: ' + err.message); }
  e.target.value = '';
});

$('ver').textContent = `Версія ${chrome.runtime.getManifest().version}`;
chrome.storage.onChanged.addListener((_c, area) => { if (area === 'local') render(); });
await render(true);
if (params.get('id') && byId(params.get('id'))) openDrawer(params.get('id'));
setInterval(() => render(), 60000);
