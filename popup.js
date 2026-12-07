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

async function render() {
  const { items, settings } = await getState();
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
$('q').oninput = render;
chrome.storage.onChanged.addListener((ch) => {
  if (ch.syncMeta || ch.syncSession) refreshAcct(); else render();
});

[activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
refreshAcct();
