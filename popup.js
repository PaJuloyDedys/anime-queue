import { getState, normUrl, cleanTitle, touched, isStale, ago, esc, send, stripHtml, progressText, resumeEpisode, newEpisodes, untilText, ICONS } from './store.js';
import { isAnimeUrl, isTitleUrl } from './sites.js';
import { applyTheme } from './theme.js';

const $ = id => document.getElementById(id);
const LISTS = [['watching', 'Дивлюсь'], ['paused', 'Відкладено'], ['planned', 'В планах'], ['deleted', 'Видалені']];
// Move buttons shown for each list
const MOVES = {
  watching: [['paused', 'pause', 'Відкласти'], ['planned', 'plan', 'В плани']],
  paused: [['watching', 'play', 'Повернути в «Дивлюсь»'], ['planned', 'plan', 'В плани']],
  planned: [['watching', 'play', 'Почати дивитись'], ['paused', 'pause', 'Відкласти']],
  deleted: [['watching', 'play', 'Повернути в «Дивлюсь»'], ['planned', 'plan', 'Повернути в «В планах»']]
};
const MOVED = { watching: 'Повернуто в «Дивлюсь»', paused: 'Відкладено', planned: 'Перенесено в «В планах»' };

let list = 'watching';
try { list = localStorage.getItem('list') || 'watching'; } catch {}
let activeTab = null;
let toastTimer = null;

$('dash').innerHTML = ICONS.grid;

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
  toastTimer = setTimeout(() => el.remove(), 5000);
}

function posterHtml(it) {
  return it.poster
    ? `<img class="poster" src="${esc(it.poster)}" alt="">`
    : `<div class="poster">${esc((it.title || '?')[0].toUpperCase())}</div>`;
}

function metaHtml(it, settings) {
  const parts = [];
  const fresh = it.status !== 'deleted' ? newEpisodes(it) : 0;
  if (fresh) parts.push(`<span class="tag new">+${fresh} ${fresh === 1 ? 'нова серія' : 'нових'}</span>`);
  if (it.openTabId) parts.push('<span class="live">відкрито</span>');
  const seen = (it.watched || []).length;
  const caughtUp = it.meta?.status === 'ongoing' && it.meta.aired && seen >= it.meta.aired;
  if (caughtUp) parts.push(`<span>усе переглянуто${it.meta.nextDate ? `, нова ${esc(untilText(it.meta.nextDate))}` : ''}</span>`);
  else if (it.status === 'watching' || seen) parts.push(`<span>далі серія ${resumeEpisode(it)}</span>`);
  if (!caughtUp) parts.push(`<span>${esc(progressText(it))}</span>`);
  if (it.status === 'deleted') {
    parts.push(`<span>видалено ${esc(ago(it.deletedAt))}</span>`);
  } else if (!it.openTabId) {
    if (isStale(it, settings)) parts.push(`<span class="stale">не чіпав ${esc(ago(touched(it)).replace(' тому', ''))}</span>`);
    else parts.push(`<span>${esc(ago(touched(it)))}</span>`);
  }
  return parts.join('');
}

function row(it, settings) {
  const li = document.createElement('li');
  li.tabIndex = 0;
  li.title = `Відкрити: ${it.lastUrl || it.url}`;
  const moves = (MOVES[it.status] || MOVES.watching)
    .map(([to, icon, label]) => `<button class="icon-btn" data-move="${to}" title="${label}" aria-label="${label}">${ICONS[icon]}</button>`).join('');
  li.innerHTML = `
    ${posterHtml(it)}
    <div class="info">
      <div class="title">${esc(it.title)}</div>
      ${stripHtml(it)}
      <div class="meta">${metaHtml(it, settings)}</div>
    </div>
    <div class="acts">${moves}${it.status === 'deleted' ? '' : `<button class="icon-btn danger" data-del title="Видалити (піде у «Видалені»)" aria-label="Видалити">${ICONS.x}</button>`}</div>`;

  const open = async () => { await send({ type: 'open', id: it.id }); window.close(); };
  li.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === li) open(); });
  li.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn) return open();
    e.stopPropagation();
    if (btn.dataset.move) {
      const from = it.status;
      if (from === 'deleted') {
        await send({ type: 'restore', id: it.id, status: btn.dataset.move });
        toast(`Повернуто: ${it.title}`, () => send({ type: 'delete', id: it.id }));
      } else {
        await send({ type: 'update', id: it.id, patch: { status: btn.dataset.move } });
        toast(`${MOVED[btn.dataset.move]}: ${it.title}`, () => send({ type: 'update', id: it.id, patch: { status: from } }));
      }
    } else if ('del' in btn.dataset) {
      const r = await send({ type: 'delete', id: it.id });
      toast('Перенесено у «Видалені»', () => send({ type: 'restore', id: it.id, status: r.prevStatus }));
    }
  });
  return li;
}


// ---------- account ----------

let acctOpen = false;
let acct = { signedIn: false };
let forceOut = false;

function titlesWord(n) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'тайтл';
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'тайтли';
  return 'тайтлів';
}

function renderSummary(items) {
  const live = items.filter(i => i.status !== 'deleted');
  const watching = live.filter(i => i.status === 'watching').length;
  let sync;
  if (!acct.signedIn) sync = '<span class="sync" title="Список зберігається лише в цьому браузері. Увійди, щоб він синхронізувався.">без акаунта</span>';
  else if (acct.lastError) sync = '<span class="sync err" title="' + esc(acct.lastError) + '">помилка синхронізації</span>';
  else sync = `<span class="sync ok">${acct.busy ? 'синхронізую…' : acct.lastSyncAt ? 'синхронізовано ' + esc(ago(acct.lastSyncAt)) : 'ще не синхронізовано'}</span>`;
  $('summary').innerHTML = `<span>Дивлюсь <b>${watching}</b> ${titlesWord(watching)}, усього <b>${live.length}</b></span>${sync}`;
}

function renderMe() {
  const me = $('me');
  if (acct.signedIn) {
    me.className = 'me';
    me.innerHTML = `<span class="av">${esc((acct.email || '?')[0])}</span><span>${esc(acct.email)}</span>`;
    me.title = 'Акаунт';
  } else {
    me.className = 'me out';
    me.textContent = 'Увійти';
    me.title = 'Увійти або створити акаунт';
  }
  me.setAttribute('aria-expanded', String(acctOpen));
}

function renderAcct() {
  const box = $('acct');
  box.hidden = !acctOpen;
  if (!acctOpen) return;
  if (!acct.signedIn) {
    const n = acct.localCount || 0;
    box.innerHTML = `
      <h3>Вхід в акаунт</h3>
      <p>Тайтли акаунта підтягнуться з бази й синхронізуватимуться між пристроями.</p>
      <form id="authForm" style="display:grid;gap:8px">
        <input type="email" id="email" placeholder="Пошта" autocomplete="email" required>
        <input type="password" id="pass" placeholder="Пароль, від 6 символів" autocomplete="current-password" minlength="6" required>
        ${n ? `<label class="check"><input type="checkbox" id="keep" checked> Додати в акаунт ${n} ${titlesWord(n)}, збережені в цьому браузері без акаунта</label>` : ''}
        <div class="err" id="authErr" role="alert"></div>
        <div class="row"><button class="primary" type="submit" data-k="sign-in">Увійти</button><button type="submit" data-k="sign-up">Створити акаунт</button></div>
      </form>`;
    $('authForm').addEventListener('submit', onAuth);
    $('email').focus();
  } else {
    box.innerHTML = `
      <div class="who"><b>${esc(acct.email)}</b><span class="tag ${acct.role === 'admin' ? 'soft' : 'plain'}">${acct.role === 'admin' ? 'Адмін' : 'Користувач'}</span></div>
      <p>${acct.lastSyncAt ? 'Остання синхронізація ' + esc(ago(acct.lastSyncAt)) + '.' : 'Ще не синхронізовано.'} Після виходу список у цьому браузері очиститься, а тайтли залишаться в акаунті.</p>
      <div class="err" id="outErr" role="alert">${forceOut ? 'Не вдалося синхронізувати. Якщо вийти зараз, останні зміни залишаться лише в резервній копії цього браузера.' : ''}</div>
      <div class="row"><button id="syncBtn">${acct.busy ? 'Синхронізую…' : 'Синхронізувати'}</button><button id="outBtn" class="${forceOut ? 'danger-text' : ''}">${forceOut ? 'Вийти все одно' : 'Вийти'}</button></div>`;
    $('syncBtn').onclick = async () => {
      $('syncBtn').textContent = 'Синхронізую…';
      try { const r = await send({ type: 'sync-now' }); toast(`Синхронізовано: відправлено ${r.pushed ?? 0}, отримано ${r.pulled ?? 0}`); }
      catch (e) { toast('Не вдалося: ' + e.message); }
      refreshAcct();
    };
    $('outBtn').onclick = async () => {
      $('outBtn').disabled = true;
      $('outBtn').textContent = 'Виходжу…';
      try {
        const r = await send({ type: 'sign-out', force: forceOut });
        if (r.needsForce) { forceOut = true; return refreshAcct(); }
        forceOut = false; acctOpen = false;
        toast('Ти вийшов. Тайтли залишились в акаунті.');
      } catch (e) { toast('Не вдалося: ' + e.message); }
      refreshAcct();
    };
  }
}

async function onAuth(e) {
  e.preventDefault();
  const btn = e.submitter;
  const kind = btn?.dataset.k || 'sign-in';
  $('authErr').textContent = '';
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = kind === 'sign-up' ? 'Створюю…' : 'Входжу…';
  try {
    const r = await send({ type: kind, email: $('email').value.trim(), password: $('pass').value, keepLocal: $('keep') ? $('keep').checked : true });
    if (r.needsConfirm) { $('authErr').textContent = 'Акаунт створено, але потрібно підтвердити пошту: перевір лист.'; return; }
    acctOpen = false;
    toast(kind === 'sign-up' ? 'Акаунт створено' : `Ти увійшов: отримано ${r.pulled ?? 0} записів`);
    refreshAcct();
  } catch (x) { $('authErr').textContent = x.message; }
  finally { btn.disabled = false; btn.textContent = label; }
}

async function refreshAcct() {
  try { acct = await send({ type: 'account-status' }); } catch { acct = { signedIn: false }; }
  renderMe();
  renderAcct();
  render();
}

$('me').addEventListener('click', async () => {
  acctOpen = !acctOpen;
  forceOut = false;
  if (acctOpen) { try { acct = await send({ type: 'account-status' }); } catch {} } // fresh local count
  renderMe();
  renderAcct();
});

const LIST_NAMES = { watching: 'Дивлюсь', paused: 'Відкладено', planned: 'В планах', done: 'Переглянуто', dropped: 'Кинув', deleted: 'Видалені' };


// ---------- notifications ----------

const BELL = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10 2.5a1 1 0 0 1 1 1v.6a5 5 0 0 1 4 4.9v3.2l1.3 2a.8.8 0 0 1-.7 1.3H4.4a.8.8 0 0 1-.7-1.3l1.3-2V9a5 5 0 0 1 4-4.9v-.6a1 1 0 0 1 1-1zM8 16.5h4a2 2 0 0 1-4 0z"/></svg>';
let notes = [];
let rang = false;
const KIND_ICON = { episode: 'Нова серія', season: 'Нове у франшизі', finished: 'Вийшов повністю' };

async function loadNotes() {
  try { ({ notes } = await send({ type: 'notes-list' })); } catch { notes = []; }
  const bell = $('bell');
  const unseen = notes.filter(n => !n.seen).length;
  bell.hidden = !notes.length;
  bell.innerHTML = BELL + (unseen ? `<span class="count">${unseen}</span>` : '');
  bell.title = notes.length ? `Сповіщення: ${notes.length}` : 'Сповіщень немає';
  if (unseen && !rang) { rang = true; bell.classList.add('ring'); }
  if (!$('notesView').hidden) renderNotes();
}

function renderNotes() {
  const v = $('notesView');
  const items = new Map((lastItems || []).map(i => [i.id, i]));
  v.innerHTML = `<div class="head"><button class="icon-btn" id="notesBack" aria-label="Назад">${ICONS.play.replace('<svg', '<svg style="transform:scaleX(-1)"')}</button><b>Сповіщення</b></div>` +
    (notes.length ? notes.map(n => {
      const it = items.get(n.itemId) || {};
      const poster = it.poster || n.poster;
      const main = n.kind === 'season' ? `<button class="primary" data-na="plan" data-id="${n.id}">В плани</button>`
        : `<button class="primary" data-na="open" data-item="${esc(n.itemId)}">${n.kind === 'episode' ? `Дивитись ${esc(String(resumeEpisode(it) || n.ep))} серію` : 'Відкрити'}</button>`;
      return `<div class="note ${n.seen ? '' : 'unseen'}">
        ${poster ? `<img class="poster" src="${esc(poster)}" alt="">` : `<div class="poster">${esc((n.title || '?')[0])}</div>`}
        <div class="body">
          <span class="t">${esc(it.title || n.title)}</span>
          <span class="x">${esc(n.text)}</span>
          <span class="when">${esc(KIND_ICON[n.kind] || '')}, ${esc(ago(n.at))}</span>
          <div class="acts">${main}<button data-na="snooze" data-id="${n.id}">Нагадати завтра</button></div>
          <button class="icon-btn dismiss" data-na="dismiss" data-id="${n.id}" title="Прибрати сповіщення" aria-label="Прибрати сповіщення">${ICONS.x}</button>
        </div></div>`;
    }).join('') : '<div class="notes-empty">Нових сповіщень немає.<br>Тут з’являться нові серії, нові сезони й завершені онгоінги.</div>');
  $('notesBack').onclick = () => showNotes(false);
}

function showNotes(on) {
  $('notesView').hidden = !on;
  $('mainView').hidden = on;
  $('summary').hidden = on;
  if (on) { renderNotes(); send({ type: 'notes-seen' }).then(loadNotes); }
}

$('bell').addEventListener('click', () => showNotes($('notesView').hidden));
$('notesView').addEventListener('click', async e => {
  const b = e.target.closest('button[data-na]');
  if (!b) return;
  const a = b.dataset.na;
  if (a === 'open') { await send({ type: 'open', id: b.dataset.item }); return window.close(); }
  await send({ type: 'note-action', id: b.dataset.id, action: a });
  if (a === 'snooze') toast('Нагадаю завтра');
  if (a === 'plan') toast('Додано в «В планах»');
  loadNotes();
});

// ---------- rating after finishing or dropping ----------

let rateState = { id: null, value: 0 };

function renderRate(items) {
  const box = $('rate');
  if (box.contains(document.activeElement)) return; // the user is typing
  const monthAgo = Date.now() - 30 * 24 * 3600 * 1000;
  const it = items
    .filter(i => (i.status === 'done' || i.status === 'dropped') && !i.myRating && !i.ratePromptDismissed && (i.statusAt || i.episodeAt || 0) > monthAgo)
    .sort((a, b) => (b.statusAt || 0) - (a.statusAt || 0))[0];
  box.hidden = !it;
  if (!it) return;
  if (rateState.id !== it.id) rateState = { id: it.id, value: 0 };
  const v = rateState.value;
  box.innerHTML = `
    <p>${it.status === 'done' ? 'Ти досмотрів' : 'Ти кинув'} <b>${esc(it.title)}</b>. Твоя оцінка?</p>
    <div class="stars10">${Array.from({ length: 10 }, (_, k) => `<button data-r="${k + 1}" aria-pressed="${v === k + 1}">${k + 1}</button>`).join('')}</div>
    ${v ? '<textarea id="review" placeholder="Пара слів для себе (необов’язково)"></textarea>' : ''}
    <div class="row"><button class="quiet" id="rateLater">Не зараз</button>${v ? '<button class="primary" id="rateSave">Зберегти</button>' : ''}</div>`;
}

$('rate').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.r) { rateState.value = +b.dataset.r; document.activeElement?.blur(); return renderRate(lastItems); }
  if (b.id === 'rateLater' || b.id === 'rateSave') {
    const patch = b.id === 'rateSave'
      ? { myRating: rateState.value, review: $('review')?.value.trim() || '' }
      : { ratePromptDismissed: true };
    b.blur(); // let the card re-render (it is skipped while focus is inside)
    await send({ type: 'update', id: rateState.id, patch });
    if (b.id === 'rateSave') toast(`Оцінку ${rateState.value}/10 збережено`);
    rateState = { id: null, value: 0 };
    render();
  }
});

// ---------- search on YummyAnime ----------

let searchTimer = 0, searchSeq = 0;
const STATUS_NAME = { watching: 'Дивлюсь', paused: 'Відкладено', planned: 'В планах', done: 'Переглянуто', dropped: 'Кинув', deleted: 'Видалені' };

function scheduleSearch() {
  clearTimeout(searchTimer);
  const q = $('q').value.trim();
  if (q.length < 2) { $('found').innerHTML = ''; return; }
  searchTimer = setTimeout(() => runSearch(q), 450);
}

async function runSearch(q) {
  const seq = ++searchSeq;
  $('found').innerHTML = '<div class="found-head"><span>Шукаю на YummyAnime…</span></div>';
  let results = [];
  try { ({ results } = await send({ type: 'search', q })); }
  catch (e) { if (seq === searchSeq) $('found').innerHTML = `<div class="found-head"><span>Пошук не вдався: ${esc(e.message)}</span></div>`; return; }
  if (seq !== searchSeq) return;
  $('found').innerHTML = `<div class="found-head"><span>На YummyAnime</span><span>${results.length ? '' : 'нічого не знайдено'}</span></div>` +
    `<ul class="found">${results.map((r, k) => `
      <li data-k="${k}">
        ${r.poster ? `<img class="poster" src="${esc(r.poster)}" alt="">` : '<div class="poster">?</div>'}
        <div class="info"><div class="title" title="${esc(r.title)}">${esc(r.title)}</div>
          <div class="meta"><span>${[r.year || '', r.type, r.episodes ? r.episodes + ' сер.' : ''].filter(Boolean).join(', ')}</span>
          ${r.status === 'ongoing' ? '<span class="tag soft">онгоінг</span>' : r.status === 'announcement' ? '<span class="tag plain">анонс</span>' : ''}</div></div>
        ${r.known ? `<span class="tag plain">${esc(STATUS_NAME[r.known.status] || '')}</span>`
          : '<div class="add"><button data-add="planned">В плани</button><button class="primary" data-add="watching">Дивлюсь</button></div>'}
      </li>`).join('')}</ul>`;
  $('found').onclick = async e => {
    const b = e.target.closest('button[data-add]');
    if (!b) return;
    const r = results[+b.closest('li').dataset.k];
    await send({ type: 'add-url', url: r.url, title: r.title, status: b.dataset.add });
    toast(`Додано в «${STATUS_NAME[b.dataset.add]}»: ${r.title}`);
    runSearch(q);
  };
}

async function renderNow(items, settings) {
  const box = $('now');
  // The current-tab card only appears on anime sites from the pool.
  if (!activeTab || !isAnimeUrl(activeTab.url, settings)) { box.hidden = true; return; }
  box.hidden = false;
  const key = normUrl(activeTab.url);
  const found = items.find(i => normUrl(i.url) === key || (i.openTabId === activeTab.id && i.status !== 'deleted'));
  const isTitle = isTitleUrl(activeTab.url, settings);
  const fav = activeTab.favIconUrl ? `<img src="${esc(activeTab.favIconUrl)}" alt="">` : '';
  if (found) {
    // Already in the extension: no add buttons, just where it lives.
    $('what').innerHTML = `${fav}<div style="min-width:0"><span title="${esc(found.title)}">${esc(found.title)}</span>
      <small>Уже є: «${esc(LIST_NAMES[found.status] || found.status)}», ${esc(progressText(found))}</small></div>`;
  } else {
    $('what').innerHTML = `${fav}<div style="min-width:0"><span title="${esc(activeTab.title || '')}">${esc(cleanTitle(activeTab.title) || activeTab.url)}</span>
      <small>${isTitle ? 'Додасться в «Дивлюсь», коли закриєш вкладку' : 'Поточна вкладка'}</small></div>`;
  }
  $('park').hidden = $('save').hidden = !!found;
  $('openCard').hidden = !found;
  $('openCard').dataset.id = found?.id || '';

  const tabs = await chrome.tabs.query({});
  const n = tabs.filter(t => isTitleUrl(t.url, settings)).length;
  $('parkAll').hidden = n < 2;
  $('parkAll').textContent = `Сховати всі вкладки з аніме (${n})`;
}

let lastItems = [];
async function render() {
  const { items, settings } = await getState();
  lastItems = items;
  renderRate(items);
  applyTheme(settings, items);
  renderSummary(items);
  const counts = Object.fromEntries(LISTS.map(([k]) => [k, items.filter(i => i.status === k).length]));

  $('seg').innerHTML = LISTS.map(([k, v]) => k === 'deleted'
    ? `<button role="tab" class="trash" data-k="${k}" aria-selected="${k === list}" title="Видалені" aria-label="Видалені">${ICONS.trash}<b>${counts[k]}</b></button>`
    : `<button role="tab" data-k="${k}" aria-selected="${k === list}">${v}<b>${counts[k]}</b></button>`).join('');

  const q = $('q').value.trim().toLowerCase();
  const shown = items
    .filter(i => i.status === list)
    .filter(i => !q || i.title.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q))
    .sort((a, b) => list === 'deleted' ? (b.deletedAt || 0) - (a.deletedAt || 0)
      : (!!b.openTabId - !!a.openTabId) || (!!newEpisodes(b) - !!newEpisodes(a)) || (touched(b) - touched(a)));

  const ul = $('list');
  ul.innerHTML = '';
  if (!shown.length) {
    const empty = {
      watching: 'Тут будуть тайтли, які ти дивишся зараз.<br>Відкрий сторінку аніме й натисни <b>Сховати вкладку</b>.',
      paused: 'Нічого не відкладено.<br>Наведи на тайтл у «Дивлюсь» і натисни паузу, щоб прибрати його сюди.',
      planned: 'Список «В планах» порожній.<br>Правий клік на посиланні аніме-сайту додає тайтл сюди.',
      deleted: 'Видалених немає.<br>Усе, що видаляєш, збирається тут, і його можна повернути.'
    }[list];
    const hint = !q && !acct.signedIn && !items.length ? '<br><br>Вже маєш акаунт? Натисни <b>Увійти</b> вгорі, і тайтли підтягнуться.' : '';
    ul.innerHTML = `<div class="empty">${q ? 'Нічого не знайдено.' : empty + hint}</div>`;
  }
  for (const it of shown) ul.append(row(it, settings));

  $('total').textContent = `v${chrome.runtime.getManifest().version}`;
  await renderNow(items, settings);
}

$('seg').addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k;
  if (!k) return;
  list = k;
  try { localStorage.setItem('list', k); } catch {}
  render();
});

async function addCurrent(close) {
  if (!activeTab) return;
  try {
    const r = await send({ type: 'add-tab', tabId: activeTab.id, close });
    toast(r.existed ? 'Оновлено в списку' : close ? 'Вкладку сховано' : 'Збережено');
    if (close) [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    render();
  } catch (e) { toast('Не вдалося: ' + e.message); }
}

$('park').onclick = () => addCurrent(true);
$('save').onclick = () => addCurrent(false);
$('parkAll').onclick = async () => {
  const r = await send({ type: 'park-all' });
  toast(r.added ? `Сховано вкладок: ${r.count}, нових тайтлів: ${r.added}` : `Сховано вкладок: ${r.count}`);
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  render();
};
$('dash').onclick = async () => { await send({ type: 'open-dashboard' }); window.close(); };
$('openCard').onclick = async () => { await send({ type: 'open-dashboard', id: $('openCard').dataset.id }); window.close(); };
$('q').oninput = () => { render(); scheduleSearch(); };
chrome.storage.onChanged.addListener((ch) => {
  if (ch.notes) loadNotes();
  if (ch.syncMeta || ch.syncSession) refreshAcct(); else render();
});

[activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
refreshAcct();
loadNotes();
