import { getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode, ICONS } from './store.js';

const $ = id => document.getElementById(id);
let view = new URLSearchParams(location.search).get('list') || 'watching';
let toastTimer = null;
let editing = false; // не перемальовувати, поки людина друкує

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

const VIEWS = [...Object.entries(STATUSES), ['stale', 'Застигло'], ['all', 'Усі тайтли'], ['deleted', 'Видалені']];
const SUBS = {
  watching: 'Що дивишся зараз. Клік по клітинці серії ставить прогрес.',
  paused: 'Відкладене на потім. Звідси можна повернути в «Дивлюсь».',
  planned: 'Що хочеш подивитись.',
  done: 'Досмотрене до кінця.',
  dropped: 'Кинуте.',
  stale: 'Тайтли в «Дивлюсь», які давно не відкривав.',
  all: 'Усе, крім видаленого.',
  deleted: 'Усе, що ти видаляв. Звідси можна повернути будь-який тайтл.'
};

function sorter(kind) {
  const pr = i => i.total ? (i.watched || []).length / i.total : 0;
  return {
    recent: (a, b) => (!!b.openTabId - !!a.openTabId) || touched(b) - touched(a),
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title, 'uk'),
    progress: (a, b) => pr(b) - pr(a)
  }[kind];
}

function itemEl(it, settings) {
  const el = document.createElement('article');
  el.className = 'item' + (it.openTabId ? ' open' : '');
  const stale = isStale(it, settings);
  const del = it.status === 'deleted';
  const opts = (del ? '<option value="" selected disabled>Видалено</option>' : '') +
    Object.entries(STATUSES).map(([k, v]) => `<option value="${k}" ${k === it.status ? 'selected' : ''}>${del ? 'Повернути в ' : ''}${v}</option>`).join('');
  const next = resumeEpisode(it);
  const state = del ? `<span>видалено ${esc(ago(it.deletedAt))}</span>`
    : it.openTabId ? '<span class="live">відкрито зараз</span>'
    : stale ? `<span class="stale">не відкривав ${esc(ago(touched(it)).replace(' тому', ''))}</span>`
    : `<span>${esc(ago(touched(it)))}</span>`;
  el.innerHTML = `
    ${it.poster ? `<img class="poster" src="${esc(it.poster)}" alt="">` : `<div class="poster">${esc((it.title || '?')[0].toUpperCase())}</div>`}
    <div class="body">
      <div class="t" contenteditable="plaintext-only" spellcheck="false" title="Клікни, щоб перейменувати">${esc(it.title)}</div>
      ${stripHtml(it, { interactive: true, max: 100 })}
      <div class="line">
        <span>${esc(progressText(it))}</span>
        <label class="total">усього серій <input data-f="total" type="number" min="0" value="${it.total || ''}" placeholder="?"></label>
        ${state}
      </div>
      <textarea class="note" data-f="note" placeholder="Нотатка: на чому зупинився, хто порадив">${esc(it.note)}</textarea>
    </div>
    <div class="side">
      ${del ? '<button class="primary" data-a="restore">Повернути</button>'
        : `<button class="primary" data-a="open">${it.openTabId ? 'Перейти до вкладки' : `Продовжити з ${next}`}</button>`}
      <select data-f="status" aria-label="Список">${opts}</select>
      <div class="acts">
 ${del ? '' : `<button class="icon-btn" data-a="plus" title="Позначити серію ${next} переглянутою" aria-label="Позначити наступну серію переглянутою">${ICONS.check}</button>`}
        ${del ? '' : `<button class="icon-btn danger" data-a="del" title="Видалити (піде у «Видалені»)" aria-label="Видалити">${ICONS.x}</button>`}
      </div>
    </div>`;

  const upd = patch => send({ type: 'update', id: it.id, patch });
  const t = el.querySelector('.t');
  t.addEventListener('focus', () => editing = true);
  t.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
  t.addEventListener('blur', () => {
    editing = false;
    const v = t.textContent.trim();
    if (v && v !== it.title) upd({ title: v }); else t.textContent = it.title;
  });
  const note = el.querySelector('[data-f=note]');
  note.addEventListener('focus', () => editing = true);
  note.addEventListener('blur', () => { editing = false; if (note.value !== it.note) upd({ note: note.value }); });
  el.querySelector('[data-f=status]').addEventListener('change', e => {
    if (del) {
      send({ type: 'restore', id: it.id, status: e.target.value });
      return toast(`Повернуто в «${STATUSES[e.target.value]}»: ${it.title}`, () => send({ type: 'delete', id: it.id }));
    }
    const from = it.status;
    upd({ status: e.target.value });
    toast(`${it.title}: ${STATUSES[e.target.value]}`, () => upd({ status: from }));
  });
  el.querySelector('[data-f=total]').addEventListener('change', e => upd({ total: e.target.value }));

  el.addEventListener('click', async e => {
    const pip = e.target.closest('.pip');
    if (pip) {
      // Клік по серії N: переглянуто 1…N. Повторний клік по останній переглянутій знімає її.
      const n = +pip.dataset.ep;
      const max = it.watched.length ? Math.max(...it.watched) : 0;
      const list = n === max ? it.watched.filter(x => x !== n) : Array.from({ length: n }, (_, i) => i + 1);
      return upd({ watched: list });
    }
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'open') send({ type: 'open', id: it.id });
    if (a === 'restore') {
      const r = await send({ type: 'restore', id: it.id });
      toast(`Повернуто в «${STATUSES[r.item.status]}»: ${it.title}`, () => send({ type: 'delete', id: it.id }));
    }
    if (a === 'plus') {
      const patch = { watched: [...it.watched, next] };
      if (it.total && patch.watched.length >= it.total && it.status === 'watching') {
        patch.status = 'done';
        toast(`${it.title}: переглянуто до кінця`);
      }
      upd(patch);
    }
    if (a === 'del') {
      const r = await send({ type: 'delete', id: it.id });
      toast(`Перенесено у «Видалені»: ${it.title}`, () => send({ type: 'restore', id: it.id, status: r.prevStatus }));
    }
  });
  return el;
}

async function render(force) {
  if (editing && !force) return;
  const { items, settings } = await getState();
  const staleItems = items.filter(i => isStale(i, settings));
  const live = items.filter(i => i.status !== 'deleted');
  const count = k => k === 'all' ? live.length : k === 'stale' ? staleItems.length : items.filter(i => i.status === k).length;

  $('nav').innerHTML = VIEWS.map(([k, v], idx) => {
    if (k === 'stale' && !staleItems.length && view !== 'stale') return '<div class="sep"></div>';
    return `${idx === 5 || k === 'deleted' ? '<div class="sep"></div>' : ''}<button data-k="${k}" class="${k === 'stale' ? 'stale-nav' : ''}" aria-current="${k === view}">${v}<span>${count(k)}</span></button>`;
  }).join('');

  const label = Object.fromEntries(VIEWS)[view] || '';
  $('h1').textContent = label;
  $('sub').textContent = SUBS[view] || '';

  $('banner').innerHTML = staleItems.length && view === 'watching' ? `
    <div class="banner">${staleItems.length} з «Дивлюсь» не відкривав понад ${settings.staleDays} дн.
      <button id="seeStale">Показати</button><button id="pauseStale">Відкласти їх</button></div>` : '';
  $('seeStale')?.addEventListener('click', () => go('stale'));
  $('pauseStale')?.addEventListener('click', async () => {
    for (const it of staleItems) await send({ type: 'update', id: it.id, patch: { status: 'paused' } });
    toast(`Відкладено: ${staleItems.length}`);
  });

  const q = $('q').value.trim().toLowerCase();
  let list = view === 'all' ? live : view === 'stale' ? staleItems : items.filter(i => i.status === view);
  if (q) list = list.filter(i => i.title.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q));
  list = [...list].sort(view === 'deleted' ? (a, b) => (b.deletedAt || 0) - (a.deletedAt || 0) : sorter($('sort').value));

  const box = $('items');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = `<div class="empty">${q ? 'Нічого не знайдено за цим запитом.'
      : view === 'watching' ? 'Відкрий сторінку аніме й натисни «Сховати вкладку» в розширенні,<br>або встав посилання ліворуч.'
      : view === 'deleted' ? 'Видалених немає.' : 'Тут поки порожньо.'}</div>`;
  }
  for (const it of list) box.append(itemEl(it, settings));
  if (view === 'deleted' && list.length && !q) {
    const purge = document.createElement('div');
    purge.className = 'purge';
    purge.innerHTML = `<button class="quiet" id="purge">Очистити «Видалені» назавжди</button>`;
    box.append(purge);
    $('purge').onclick = async e => {
      const b = e.currentTarget;
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = `Точно? ${list.length} тайтл(ів) зникнуть без можливості повернути. Натисни ще раз`; b.classList.add('danger-text'); return; }
      const r = await send({ type: 'purge-deleted' });
      toast(`Остаточно видалено: ${r.removed}`);
    };
  }

  if (document.activeElement !== $('staleDays')) $('staleDays').value = settings.staleDays;
  if (document.activeElement !== $('customSites')) $('customSites').value = (settings.customSites || []).join('\n');
}

function go(k) {
  view = k;
  history.replaceState(null, '', `?list=${k}`);
  render(true);
}

$('nav').addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k;
  if (k) go(k);
});
$('q').addEventListener('input', () => render(true));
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

$('export').addEventListener('click', async () => {
  const { items, settings, progress } = await getState();
  const data = JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), settings, progress,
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

chrome.storage.onChanged.addListener(() => render());
render(true);
setInterval(() => render(), 60000);
