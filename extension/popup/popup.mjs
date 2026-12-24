import { renderUpdate } from '../shared/update-ui.mjs';
import { getState, normUrl, cleanTitle, touched, isStale, ago, esc, send, progressText, resumeEpisode, newEpisodes, untilText, ICONS } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl } from '../shared/sites.mjs';
import { applyTheme } from '../shared/theme.mjs';
import { t, plural, setLang, getLang, translateDom } from '../shared/i18n.mjs';

translateDom();

const $ = id => document.getElementById(id);
const LISTS = [['watching', t('Дивлюсь')], ['paused', t('Відкладено')], ['planned', t('В планах')], ['deleted', t('Видалені')]];
const line = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PLAY = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.5 4l9 6-9 6z"/></svg>';
const DOTS = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4.5" cy="10" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="15.5" cy="10" r="1.7"/></svg>';
const PAUSE = line('M7 4.5v11M13 4.5v11'), PLAN = line('M5.5 3.5h9v13l-4.5-3-4.5 3z'), CROSS = line('M5.5 5.5l9 9M14.5 5.5l-9 9'), PLAY_LINE = line('M6.5 4l9 6-9 6z');
// What the ⋯ menu offers in each list
const MOVES = {
  watching: [['paused', PAUSE, t('Відкласти')], ['planned', PLAN, t('Перенести в «В планах»')]],
  paused: [['watching', PLAY_LINE, t('Повернути в «Дивлюсь»')], ['planned', PLAN, t('Перенести в «В планах»')]],
  planned: [['watching', PLAY_LINE, t('Перенести в «Дивлюсь»')], ['paused', PAUSE, t('Відкласти')]],
  deleted: [['watching', PLAY_LINE, t('Повернути в «Дивлюсь»')], ['planned', PLAN, t('Повернути в «В планах»')]]
};
const MOVED = { watching: t('Повернуто в «Дивлюсь»'), paused: t('Відкладено'), planned: t('Перенесено в «В планах»') };

let list = 'watching';
try { list = localStorage.getItem('list') || 'watching'; } catch {}
let activeTab = null;
// Tsuzuki's own watch page counts as the title's tab (3.0): show the title it plays.
const WATCH_PAGE = chrome.runtime.getURL('watch/watch.html');
const asTitleTab = tab => {
  if (!tab?.url?.startsWith(WATCH_PAGE)) return tab;
  try { return { ...tab, url: new URL(tab.url).searchParams.get('u') || tab.url, favIconUrl: '' }; } catch { return tab; }
};
let toastTimer = null;

$('dash').innerHTML = ICONS.grid;
const BACK = line('M12 4.5L6.5 10l5.5 5.5'), PLUS = line('M10 4.5v11M4.5 10h11'), CLOCK = line('M10 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM10 6.5V10l2.5 1.5');
const SLIDERS = line('M3 6h7M14 6h3M3 14h3M10 14h7M12 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM8 12a2 2 0 1 1 0 4 2 2 0 0 1 0-4z'), EXIT = line('M8 3.5H4.5v13H8M12.5 6.5L16 10l-3.5 3.5M16 10H8');

function toast(text, undo) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(text)}</span>`;
  if (undo) {
    const b = document.createElement('button');
    b.textContent = t('Скасувати дію');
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

// Under the title: what's next on the left, progress on the right.
function metaHtml(it, settings) {
  const left = [];
  const seen = (it.watched || []).length;
  const caughtUp = it.meta?.status === 'ongoing' && it.meta.aired && seen >= it.meta.aired;
  if (it.status === 'deleted') left.push(`<span>${t('видалено')} ${esc(ago(it.deletedAt))}</span>`);
  else {
    if (it.openTabId) left.push(`<span class="live">${t('відкрито')}</span>`);
    if (caughtUp) left.push(`<span>${t('усе переглянуто')}${it.meta.nextDate ? `${t(', нова')} ${esc(untilText(it.meta.nextDate))}` : ''}</span>`);
    else if (it.status === 'watching' || seen) left.push(`<span>${t('далі серія')} ${resumeEpisode(it)}</span>`);
    else left.push(`<span>${t('ще не почато')}</span>`);
    if (isStale(it, settings)) left.push(`<span class="stale">${t('не чіпав')} ${esc(ago(touched(it)).replace(t(' тому'), ''))}</span>`);
  }
  return `<span class="l">${left.join('')}</span><span class="r">${it.total || seen ? esc(progressText(it)) : ''}</span>`;
}

// One bar for any length; without a known total it fades out instead of looking finished.
function barHtml(it) {
  const seen = (it.watched || []).length;
  const pct = it.total ? Math.min(100, seen / it.total * 100) : seen ? 100 : 0;
  return `<div class="bar${it.total ? '' : ' open-ended'}"><i style="width:${pct.toFixed(1)}%"></i></div>`;
}

function row(it, settings) {
  const li = document.createElement('li');
  li.tabIndex = 0;
  const when = it.status === 'deleted' ? '' : ago(touched(it));
  li.title = `${it.title}${when ? ` (${when})` : ''}\n${t('Відкрити:')} ${it.lastUrl || it.url}`;
  const fresh = it.status !== 'deleted' ? newEpisodes(it) : 0;
  li.dataset.id = it.id;
  li.innerHTML = `
    <div class="pw">${posterHtml(it)}${it.status === 'deleted' ? '' : `<span class="play">${PLAY}</span>`}</div>
    <div class="info">
      <div class="top"><div class="title">${it.fav ? `<span class="fav" title="${t('Улюблене')}">♥</span> ` : ''}${esc(it.title)}</div>${fresh ? `<span class="tag new">+${fresh} ${plural(fresh, 'newEps')}</span>` : ''}<button class="icon-btn dots" aria-haspopup="menu" aria-expanded="false" title="${t('Ще дії')}" aria-label="${t('Ще дії')}">${DOTS}</button></div>
      ${barHtml(it)}
      <div class="meta">${metaHtml(it, settings)}</div>
    </div>`;

  const open = async () => { await send({ type: 'open', id: it.id }); window.close(); };
  li.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === li) open(); });
  li.addEventListener('click', e => {
    if (!e.target.closest('.dots')) return open();
    if (menu?.id === it.id) closeMenu();
    else openMenu(it, li, e.detail === 0);
  });
  return li;
}

// ---------- the row's ⋯ menu ----------

let menu = null;   // the title it is open for

function openMenu(it, li, byKey) {
  closeMenu();
  menu = it;
  const box = $('rowMenu');
  box.innerHTML = (MOVES[it.status] || MOVES.watching)
    .map(([to, icon, label]) => `<button role="menuitem" data-move="${to}">${icon}${label}</button>`).join('')
    + (it.status === 'deleted' ? '' : `<button role="menuitem" data-del title="${t('Видалити (піде у «Видалені»)')}">${CROSS}${t('Видалити')}</button>`);
  box.hidden = false;
  placeMenu(li);
  if (byKey) box.querySelector('button').focus();
}

// Under the button, or above it when there is no room below.
function placeMenu(li) {
  li.classList.add('menu-open');
  const dots = li.querySelector('.dots'), box = $('rowMenu');
  dots.setAttribute('aria-expanded', 'true');
  const at = dots.getBoundingClientRect(), h = box.offsetHeight;
  box.style.top = `${at.bottom + 4 + h <= innerHeight - 8 ? at.bottom + 4 : Math.max(8, at.top - 4 - h)}px`;
}

function closeMenu() {
  if (!menu) return null;
  menu = null;
  $('rowMenu').hidden = true;
  const li = document.querySelector('li.menu-open');
  li?.classList.remove('menu-open');
  li?.querySelector('.dots').setAttribute('aria-expanded', 'false');
  return li;
}

// The list was redrawn (a sync, a new episode): keep the menu on its row, or close it if the row is gone.
function keepMenu() {
  if (!menu) return;
  const li = [...$('list').children].find(x => x.dataset.id === menu.id);
  const now = lastItems.find(i => i.id === menu.id);
  if (!li || now?.status !== menu.status) return closeMenu();
  placeMenu(li);
}

$('rowMenu').addEventListener('click', async e => {
  const btn = e.target.closest('button'), it = menu;
  if (!btn || !it) return;
  closeMenu();
  const to = btn.dataset.move, from = it.status;
  if (!to) {
    const r = await send({ type: 'delete', id: it.id });
    toast(t('Перенесено у «Видалені»'), () => send({ type: 'restore', id: it.id, status: r.prevStatus }));
  } else if (from === 'deleted') {
    await send({ type: 'restore', id: it.id, status: to });
    toast(`${t('Повернуто:')} ${it.title}`, () => send({ type: 'delete', id: it.id }));
  } else {
    await send({ type: 'update', id: it.id, patch: { status: to } });
    toast(`${MOVED[to]}: ${it.title}`, () => send({ type: 'update', id: it.id, patch: { status: from } }));
  }
});

$('rowMenu').addEventListener('keydown', e => {
  const all = [...$('rowMenu').querySelectorAll('button')], k = all.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); }
  else if (e.key === 'Tab') { e.preventDefault(); closeMenu()?.querySelector('.dots').focus(); }
});

// A click outside closes the menu; inside the list it does nothing else, so a title is not opened by accident.
document.addEventListener('click', e => {
  if (!menu || $('rowMenu').contains(e.target) || e.target.closest('.dots')) return;
  closeMenu();
  if ($('scroll').contains(e.target)) { e.preventDefault(); e.stopPropagation(); }
}, true);
$('scroll').addEventListener('scroll', () => { closeMenu(); });

// ---------- account ----------

let acctOpen = false;
let acct = { signedIn: false };
let forceOut = false;

const roleName = r => r === 'admin' ? t('Адмін') : r === 'qa' ? 'QA' : t('Користувач');
const syncState = () => acct.lastError ? 'err' : acct.busy || !acct.lastSyncAt ? 'busy' : '';
const syncText = () => acct.lastError ? t('помилка синхронізації') : acct.busy ? t('синхронізую…') : acct.lastSyncAt ? t('синхронізовано ') + ago(acct.lastSyncAt) : t('ще не синхронізовано');

function renderMe() {
  const me = $('me');
  if (acct.signedIn) {
    me.className = 'icon-btn me';
    me.innerHTML = `<span class="av">${esc((acct.email || '?')[0])}</span><span class="dot ${syncState()}"></span>`;
    me.title = `${acct.email}, ${syncText()}`;
    me.setAttribute('aria-label', `${t('Акаунт')}: ${me.title}`);
  } else {
    me.className = 'icon-btn me out';
    me.textContent = t('Увійти');
    me.title = t('Увійти або створити акаунт');
    me.removeAttribute('aria-label');
  }
  me.setAttribute('aria-expanded', String(acctOpen));
}

function closeAcct() {
  acctOpen = false; forceOut = false;
  renderMe(); renderAcct();
}

function renderAcct() {
  const box = $('acct');
  box.hidden = $('veil').hidden = !acctOpen;
  if (!acctOpen) { box.innerHTML = ''; delete box.dataset.mode; return; }
  if (!acct.signedIn) {
    if (box.dataset.mode === 'form') return;   // a background refresh must not wipe what is being typed
    box.dataset.mode = 'form';
    box.className = 'acct form';
    box.innerHTML = `
      <h3>${t('Твої списки на всіх пристроях')}</h3>
      <small>${t('Увійди, і тайтли синхронізуватимуться самі.')}</small>
      <form id="authForm">
        <label class="f">${t('Пошта')}<input type="email" id="email" autocomplete="email" required></label>
        <label class="f">${t('Пароль')}<input type="password" id="pass" placeholder="${t('Щонайменше 6 символів')}" autocomplete="current-password" minlength="6" required></label>
        <label class="remember"><input type="checkbox" id="remember" checked> ${t('Запам’ятати на цьому пристрої')}</label>
        <div class="err" id="authErr" role="alert"></div>
        <button class="primary" type="submit" data-k="sign-in">${t('Увійти')}</button>
        <button class="link" type="submit" data-k="sign-up">${t('Створити акаунт')}</button>
      </form>
      <div id="otherAccts"></div>`;
    $('authForm').addEventListener('submit', onAuth);
    paintOtherAccounts();
    $('email').focus();
    return;
  }
  box.dataset.mode = 'menu';
  box.className = 'acct';
  box.innerHTML = `
    <div class="who"><span class="av">${esc((acct.email || '?')[0])}</span><div><b title="${esc(acct.email)}">${esc(acct.email)}</b>${['admin', 'qa'].includes(acct.role) ? `<small>${roleName(acct.role)}</small>` : ''}</div></div>
    <button class="item sync" id="syncBtn"><span class="dot ${syncState()}"></span><span class="lbl">${esc(syncText())}</span><span class="do">${acct.busy ? '' : t('Синхронізувати')}</span></button>
    <div class="err" id="syncErr" role="alert">${esc(acct.lastError || '')}</div>
    <div id="otherAccts"></div>
    <button class="item" id="addAcct">${PLUS}<span class="lbl">${t('Додати інший акаунт')}</span></button>
    <hr>
    <button class="item" id="openSettings">${SLIDERS}<span class="lbl">${t('Налаштування')}</span><small>v${chrome.runtime.getManifest().version}</small></button>
    <div class="err" id="outErr" role="alert">${forceOut ? t('Не вдалося синхронізувати. Якщо вийти зараз, останні зміни залишаться лише в резервній копії цього браузера.') : ''}</div>
    <button class="item" id="outBtn">${EXIT}<span class="lbl">${forceOut ? t('Вийти все одно') : t('Вийти')}<small>${t('Тайтли залишаться в акаунті')}</small></span></button>`;
  $('openSettings').onclick = async () => { await send({ type: 'open-dashboard', list: 'settings' }); window.close(); };
  $('addAcct').onclick = async () => {
    const r = await send({ type: 'park-account' }).catch(e => ({ error: e.message }));
    if (r.needsForce || r.error) return toast(t('Не вдалося синхронізувати:') + ' ' + (r.syncError || r.error));
    refreshAcct();
  };
  paintOtherAccounts();
  $('syncBtn').onclick = async () => {
    $('syncBtn').disabled = true;
    $('syncBtn').querySelector('.lbl').textContent = t('Синхронізую…');
    try { const r = await send({ type: 'sync-now' }); toast(`${t('Синхронізовано: відправлено')} ${r.pushed ?? 0}${t(', отримано')} ${r.pulled ?? 0}`); }
    catch (e) { toast(t('Не вдалося:') + ' ' + e.message); }
    refreshAcct();
  };
  $('outBtn').onclick = async () => {
    $('outBtn').disabled = true;
    $('outBtn').querySelector('.lbl').textContent = t('Виходжу…');
    try {
      const r = await send({ type: 'sign-out', force: forceOut });
      if (r.needsForce) { forceOut = true; return refreshAcct(); }
      forceOut = false; acctOpen = false;
      toast(t('Ти вийшов. Тайтли залишились в акаунті.'));
    } catch (e) { toast(t('Не вдалося:') + ' ' + e.message); }
    refreshAcct();
  };
}

// Remembered accounts: switch in one click.
async function paintOtherAccounts() {
  const box = $('otherAccts');
  if (!box) return;
  const { accounts = [] } = await send({ type: 'accounts' }).catch(() => ({}));
  const others = accounts.filter(a => !a.current);
  if (!others.length) return;
  box.innerHTML = `<h4>${t('Перемкнутися на')}</h4>${others.map(a => `<button class="item" data-id="${esc(a.id)}"><span class="av">${esc((a.email || '?')[0])}</span><b class="lbl">${esc(a.email)}</b>${['admin', 'qa'].includes(a.role) ? `<small>${roleName(a.role)}</small>` : ''}</button>`).join('')}`;
  box.onclick = async e => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    b.disabled = true;
    b.querySelector('b').textContent = t('Перемикаю…');
    try {
      const r = await send({ type: 'switch-account', id: b.dataset.id, force: b.dataset.force === '1' });
      if (r.needsForce) { b.dataset.force = '1'; b.disabled = false; b.querySelector('b').textContent = t('Не синхронізувалось. Все одно перемкнути?'); return; }
      toast(t('Тепер ти в {email}', { email: r.email }));
    } catch (x) { toast(t('Не вдалося:') + ' ' + x.message); }
    refreshAcct();
  };
}

async function onAuth(e) {
  e.preventDefault();
  const btn = e.submitter;
  const kind = btn?.dataset.k || 'sign-in';
  $('authErr').textContent = '';
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = kind === 'sign-up' ? t('Створюю…') : t('Входжу…');
  try {
    const r = await send({ type: kind, email: $('email').value.trim(), password: $('pass').value, remember: $('remember')?.checked !== false });
    if (r.needsConfirm) { $('authErr').textContent = t('Акаунт створено, але потрібно підтвердити пошту: перевір лист.'); return; }
    acctOpen = false;
    toast(kind === 'sign-up' ? t('Акаунт створено') : `${t('Ти увійшов: отримано')} ${r.pulled ?? 0} ${t('записів')}`);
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
  if (!acctOpen && !$('notesView').hidden) showNotes(false);
  acctOpen = !acctOpen;
  forceOut = false;
  if (acctOpen) { try { acct = await send({ type: 'account-status' }); } catch {} } // fresh local count
  renderMe();
  renderAcct();
});

$('veil').addEventListener('click', closeAcct);
// Escape closes what is open on top; only then the popup itself.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || (!menu && !acctOpen && $('notesView').hidden)) return;
  e.preventDefault();
  if (menu) return closeMenu()?.querySelector('.dots').focus();
  if (acctOpen) { closeAcct(); $('me').focus(); } else { showNotes(false); $('bell').focus(); }
});

const LIST_NAMES = { watching: t('Дивлюсь'), paused: t('Відкладено'), planned: t('В планах'), done: t('Переглянуто'), dropped: t('Кинув'), deleted: t('Видалені') };


// ---------- notifications ----------

const BELL = line('M5 8.5a5 5 0 0 1 10 0c0 4 1.5 5 1.5 5h-13S5 12.5 5 8.5zM8.5 16.5h3');
let notes = [];
let rang = false;
const KIND_ICON = { episode: t('Нова серія'), season: t('Нове у франшизі'), finished: t('Вийшов повністю'), recommend: t('Порада друга'), shared: t('Спільний список'), room: t('Спільний перегляд') };

async function loadNotes() {
  try { ({ notes } = await send({ type: 'notes-list' })); } catch { notes = []; }
  const bell = $('bell');
  const unseen = notes.filter(n => !n.seen).length;
  bell.innerHTML = BELL + (unseen ? `<span class="count">${unseen}</span>` : '');
  bell.title = notes.length ? `${t('Сповіщення:')} ${notes.length}` : t('Сповіщень немає');
  if (unseen && !rang) { rang = true; bell.classList.add('ring'); }
  if (!$('notesView').hidden) renderNotes();
}

// Text is built at display time, so it follows the current language.
function noteText(n) {
  if (n.kind === 'episode') {
    const to = n.to || n.ep, from = n.from || to;
    return from === to ? t('Вийшла {n} серія', { n: to }) : t('Вийшли серії {a}–{b}', { a: from, b: to });
  }
  if (n.kind === 'season' && n.next) return t('Досмотрено! Далі у франшизі: {title}', { title: n.newTitle || '' });
  if (n.kind === 'season') return t('У франшизі з\u2019явилось: {title}', { title: n.newTitle || '' });
  if (n.kind === 'recommend') return n.message ? t('{who} радить: «{m}»', { who: n.who, m: n.message }) : t('{who} радить подивитись', { who: n.who });
  if (n.kind === 'room') return n.ep ? t('{who} кличе дивитися разом, серія {n}', { who: n.who, n: n.ep }) : t('{who} кличе дивитися разом', { who: n.who });
  if (n.kind === 'shared') return t('{who} додав у «{list}»', { who: n.who, list: n.listName });
  if (n.kind === 'finished') return `${t('Вийшов повністю:')} ${n.count || ''} ${plural(n.count || 0, 'episodes')}`.trim();
  return n.text || '';
}

function renderNotes() {
  const v = $('notesView');
  const items = new Map((lastItems || []).map(i => [i.id, i]));
  v.innerHTML = `<div class="head"><button class="icon-btn" id="notesBack" aria-label="${t('Назад')}">${BACK}</button><b>${t('Сповіщення')}</b></div><div class="scroll">` +
    (notes.length ? notes.map(n => {
      const it = items.get(n.itemId) || {};
      const poster = it.poster || n.poster;
      const main = n.kind === 'room' ? `<button class="primary" data-na="room" data-id="${n.id}">${t('Приєднатися')}</button>`
        : ['season', 'recommend', 'shared'].includes(n.kind) ? `<button data-na="plan" data-id="${n.id}">${t('В плани')}</button>`
        : `<button data-na="open" data-item="${esc(n.itemId)}">${n.kind === 'episode' ? `${esc(t('Дивитись {n} серію', { n: resumeEpisode(it) || n.ep }))}` : t('Відкрити')}</button>`;
      return `<div class="note ${n.seen ? '' : 'unseen'}">
        ${poster ? `<img class="poster" src="${esc(poster)}" alt="">` : `<div class="poster">${esc((n.title || '?')[0])}</div>`}
        <div class="body">
          <div class="top"><span class="t" title="${esc(it.title || n.title)}">${esc(it.title || n.title)}</span><span class="when" title="${esc(KIND_ICON[n.kind] || '')}">${esc(ago(n.at))}</span></div>
          <span class="x">${esc(noteText(n))}</span>
          <div class="acts">${main}<span class="grow"></span>${n.kind === 'room' ? '' : `<button class="icon-btn" data-na="snooze" data-id="${n.id}" title="${t('Нагадати завтра')}" aria-label="${t('Нагадати завтра')}">${CLOCK}</button>`}
          <button class="icon-btn" data-na="dismiss" data-id="${n.id}" title="${t('Прибрати сповіщення')}" aria-label="${t('Прибрати сповіщення')}">${ICONS.x}</button></div>
        </div></div>`;
    }).join('') : `<div class="notes-empty">${BELL}<b>${t('Нових сповіщень немає.')}</b>${t('Тут з’являться нові серії, нові сезони й завершені онгоінги.')}</div>`) + '</div>';
  $('notesBack').onclick = () => showNotes(false);
}

function showNotes(on) {
  $('notesView').hidden = !on;
  $('mainView').hidden = on;
  $('bell').setAttribute('aria-expanded', String(on));
  if (on && acctOpen) closeAcct();
  if (on) { renderNotes(); send({ type: 'notes-seen' }).then(loadNotes); }
}

$('bell').addEventListener('click', () => showNotes($('notesView').hidden));
$('notesView').addEventListener('click', async e => {
  const b = e.target.closest('button[data-na]');
  if (!b) return;
  const a = b.dataset.na;
  if (a === 'open') { await send({ type: 'open', id: b.dataset.item }); return window.close(); }
  await send({ type: 'note-action', id: b.dataset.id, action: a });
  if (a === 'room') return window.close();
  if (a === 'snooze') toast(t('Нагадаю завтра'));
  if (a === 'plan') toast(t('Додано в «В планах»'));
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
    <p>${it.status === 'done' ? t('Ти досмотрів') : t('Ти кинув')} <b>${esc(it.title)}</b>${t('. Твоя оцінка?')}</p>
    <div class="stars10">${Array.from({ length: 10 }, (_, k) => `<button data-r="${k + 1}" aria-pressed="${v === k + 1}">${k + 1}</button>`).join('')}</div>
    ${v ? `<textarea id="review" placeholder="${t('Пара слів для себе (необов’язково)')}"></textarea>` : ''}
    <div class="row"><button class="quiet" id="rateLater">${t('Не зараз')}</button>${v ? `<button class="primary" id="rateSave">${t('Зберегти')}</button>` : ''}</div>`;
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
    if (b.id === 'rateSave') toast(`${t('Оцінку')} ${rateState.value}${t('/10 збережено')}`);
    rateState = { id: null, value: 0 };
    render();
  }
});

// ---------- search on YummyAnime ----------

let searchTimer = 0, searchSeq = 0;
const STATUS_NAME = { watching: t('Дивлюсь'), paused: t('Відкладено'), planned: t('В планах'), done: t('Переглянуто'), dropped: t('Кинув'), deleted: t('Видалені') };

function scheduleSearch() {
  clearTimeout(searchTimer);
  const q = $('q').value.trim();
  if (q.length < 2) { $('found').innerHTML = ''; return; }
  searchTimer = setTimeout(() => runSearch(q), 450);
}

async function runSearch(q) {
  const seq = ++searchSeq;
  $('found').innerHTML = `<div class="found-head"><span>${t('Шукаю на YummyAnime…')}</span></div>`;
  let results = [];
  try { ({ results } = await send({ type: 'search', q })); }
  catch (e) { if (seq === searchSeq) $('found').innerHTML = `<div class="found-head"><span>${t('Пошук не вдався:')} ${esc(e.message)}</span></div>`; return; }
  if (seq !== searchSeq) return;
  $('found').innerHTML = `<div class="found-head"><span>${t('На YummyAnime')}</span><span>${results.length ? '' : t('нічого не знайдено')}</span></div>` +
    `<ul class="found">${results.map((r, k) => `
      <li data-k="${k}">
        ${r.poster ? `<img class="poster" src="${esc(r.poster)}" alt="">` : '<div class="poster">?</div>'}
        <div class="info"><div class="title" title="${esc(r.title)}">${esc(r.title)}</div>
          <div class="meta"><span>${[r.year || '', r.type, r.episodes ? r.episodes + t(' сер.') : ''].filter(Boolean).join(', ')}</span>
          ${r.status === 'ongoing' ? `<span class="tag soft">${t('онгоінг')}</span>` : r.status === 'announcement' ? `<span class="tag plain">${t('анонс')}</span>` : ''}</div></div>
        <button class="watch-btn" data-watch title="${t('Дивитися')}" aria-label="${t('Дивитися')}">▶</button>
        ${r.known ? `<span class="tag plain">${esc(STATUS_NAME[r.known.status] || '')}</span>`
          : `<div class="add"><button data-add="planned">${t('В плани')}</button><button class="primary" data-add="watching">${t('Дивлюсь')}</button></div>`}
      </li>`).join('')}</ul>`;
  $('found').onclick = async e => {
    const w = e.target.closest('button[data-watch]');
    if (w) {
      const r = results[+w.closest('li').dataset.k];
      if (r.known?.id && r.known.status !== 'deleted') await send({ type: 'open', id: r.known.id });
      else await chrome.tabs.create({ url: chrome.runtime.getURL(`watch/watch.html?u=${encodeURIComponent(r.url)}&t=${encodeURIComponent(r.title)}&p=${encodeURIComponent(r.poster || '')}`) });
      return window.close();
    }
    const b = e.target.closest('button[data-add]');
    if (!b) return;
    const r = results[+b.closest('li').dataset.k];
    await send({ type: 'add-url', url: r.url, title: r.title, status: b.dataset.add });
    toast(`${t('Додано в «')}${STATUS_NAME[b.dataset.add]}»: ${r.title}`);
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
  const fav = activeTab.favIconUrl ? `<img class="ico" src="${esc(activeTab.favIconUrl)}" alt="">` : '';
  if (found) {
    // Already in the extension: no add buttons, just where it lives.
    $('what').innerHTML = `${posterHtml(found)}<div><span title="${esc(found.title)}">${esc(found.title)}</span>
      <small>${t('На цій вкладці')}, ${esc(progressText(found))}</small></div>`;
    $('what').title = `${t('Уже є: «')}${LIST_NAMES[found.status] || found.status}»`;
  } else {
    $('what').innerHTML = `${fav}<div><span title="${esc(activeTab.title || '')}">${esc(cleanTitle(activeTab.title) || activeTab.url)}</span>
      <small>${t('На цій вкладці')}, ${t('ще не у списках')}</small></div>`;
    $('what').title = isTitle ? t('Додасться в «Дивлюсь», коли закриєш вкладку') : '';
  }
  $('btns').hidden = !!found;
  $('openCard').hidden = !found;
  $('openCard').dataset.id = found?.id || '';

  const tabs = await chrome.tabs.query({});
  const n = tabs.filter(tb => isTitleUrl(tb.url, settings)).length;
  $('parkAll').hidden = n < 2;
  $('parkAll').textContent = `${t('Сховати всі вкладки з аніме (')}${n})`;
}

let lastItems = [];
let popupTimed = false;
let popupLimit = 40;
async function render() {
  await renderInner();
  if (!popupTimed) { popupTimed = true; send({ type: 'perf-page', name: 'popup', ms: performance.now() }).catch(() => {}); }
}

async function renderInner() {
  const { items, settings } = await getState();
  if ((settings.lang || 'en') !== getLang()) { setLang(settings.lang || 'en'); return location.reload(); }
  lastItems = items;
  renderRate(items);
  applyTheme(settings, items);
  // "18+ content" on: adult titles get their own tab and leave the others.
  const adultOn = !!settings.adult;
  const tabs = adultOn ? [...LISTS.slice(0, -1), ['adult', '18+'], LISTS[LISTS.length - 1]] : LISTS;
  if (!adultOn && list === 'adult') list = 'watching';
  const inTab = (i, k) => k === 'adult' ? i.adult && !['deleted', 'done', 'dropped'].includes(i.status)
    : i.status === k && !(adultOn && i.adult && k !== 'deleted');
  const counts = Object.fromEntries(tabs.map(([k]) => [k, items.filter(i => inTab(i, k)).length]));

  $('seg').innerHTML = tabs.map(([k, v]) => k === 'deleted'
    ? `<button role="tab" class="trash" data-k="${k}" aria-selected="${k === list}" title="${t('Видалені')}" aria-label="${t('Видалені')}: ${counts[k]}">${ICONS.trash}<span>${v}</span> <b>${counts[k]}</b></button>`
    : `<button role="tab" data-k="${k}" aria-selected="${k === list}">${v} <b>${counts[k]}</b></button>`).join('');
  // Long languages, big counts or the 18+ tab: smaller tabs, "Deleted" as an icon.
  fitTabs();

  const q = $('q').value.trim().toLowerCase();
  const shown = items
    .filter(i => inTab(i, list))
    .filter(i => !q || i.title.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q))
    .sort((a, b) => list === 'deleted' ? (b.deletedAt || 0) - (a.deletedAt || 0)
      : (!!b.openTabId - !!a.openTabId) || (!!newEpisodes(b) - !!newEpisodes(a)) || (touched(b) - touched(a)));

  const ul = $('list');
  ul.innerHTML = '';
  if (!shown.length) {
    const empty = {
      watching: `${t('Тут будуть тайтли, які ти дивишся зараз.')}<br>${t('Відкрий сторінку аніме й натисни')} <b>${t('Зберегти й закрити')}</b>.`,
      paused: `${t('Нічого не відкладено.')}<br>${t('Натисни ⋯ на тайтлі у «Дивлюсь» і вибери «Відкласти», щоб прибрати його сюди.')}`,
      planned: `${t('Список «В планах» порожній.')}<br>${t('Правий клік на посиланні аніме-сайту додає тайтл сюди.')}`,
      adult: t('Тут порожньо.'),
      deleted: `${t('Видалених немає.')}<br>${t('Усе, що видаляєш, збирається тут, і його можна повернути.')}`
    }[list];
    const hint = !q && !acct.signedIn && !items.length ? `<br><br>${t('Вже маєш акаунт? Натисни')} <b>${t('Увійти')}</b> ${t('вгорі, і тайтли підтягнуться.')}` : '';
    ul.innerHTML = `<div class="empty">${q ? t('Нічого не знайдено.') : empty + hint}</div>`;
  }
  // Long lists: draw the first rows, the rest on demand (thousands of rows made the popup slow).
  const limit = q ? 60 : popupLimit;
  for (const it of shown.slice(0, limit)) ul.append(row(it, settings));
  if (shown.length > limit) {
    const more = document.createElement('li');
    more.className = 'more';
    more.innerHTML = `<button class="quiet">${t('Показати ще ({n})', { n: shown.length - limit })}</button>`;
    more.querySelector('button').onclick = () => { popupLimit += 100; render(); };
    ul.append(more);
  }

  keepMenu();
  await renderNow(items, settings);
}

function fitTabs() {
  const seg = $('seg');
  seg.classList.remove('tight');
  seg.classList.toggle('tight', seg.scrollWidth > seg.clientWidth);
}
document.fonts?.ready.then(fitTabs);   // the first draw may still use the fallback font

$('seg').addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k;
  if (!k) return;
  list = k;
  $('scroll').scrollTop = 0;
  try { localStorage.setItem('list', k); } catch {}
  render();
});

async function addCurrent(close) {
  if (!activeTab) return;
  try {
    const r = await send({ type: 'add-tab', tabId: activeTab.id, close });
    toast(r.existed ? t('Оновлено в списку') : close ? t('Вкладку сховано') : t('Збережено'));
    if (close) activeTab = asTitleTab((await chrome.tabs.query({ active: true, currentWindow: true }))[0]);
    render();
  } catch (e) { toast(t('Не вдалося:') + ' ' + e.message); }
}

$('park').onclick = () => addCurrent(true);
$('save').onclick = () => addCurrent(false);
$('parkAll').onclick = async () => {
  const r = await send({ type: 'park-all' });
  toast(r.added ? `${t('Сховано вкладок:')} ${r.count}${t(', нових тайтлів:')} ${r.added}` : `${t('Сховано вкладок:')} ${r.count}`);
  activeTab = asTitleTab((await chrome.tabs.query({ active: true, currentWindow: true }))[0]);
  render();
};
$('dash').onclick = async () => { await send({ type: 'open-dashboard' }); window.close(); };
$('openCard').onclick = async () => { await send({ type: 'open-dashboard', id: $('openCard').dataset.id }); window.close(); };
$('q').oninput = () => { render(); scheduleSearch(); };
chrome.storage.onChanged.addListener((ch) => {
  if (ch.notes) loadNotes();
  if (ch.syncMeta || ch.syncSession) refreshAcct(); else render();
});

activeTab = asTitleTab((await chrome.tabs.query({ active: true, currentWindow: true }))[0]);
refreshAcct();
loadNotes();

renderUpdate($('upd'), { compact: true, updater: { open: () => { send({ type: 'open-update' }); window.close(); } } });
