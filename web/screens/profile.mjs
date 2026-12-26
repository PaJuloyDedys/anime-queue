// Profile: account and sync, language, look, 18+, sign out. What is chosen here stays on this phone.
import { ago, esc, hoursText, send } from '../ext/shared/store.mjs';
import { LANGS, getLang, plural, setLang, t } from '../ext/shared/i18n.mjs';
import { recapName, recapReady } from './recap.mjs';
import { pushBlock, pushOn, pushReady, turnOff, turnOn } from '../push.mjs';
import { app, redraw, reload, say, sync, trouble } from '../app.mjs';

// Phone-only choices: list (open list), adult ('1' = show), mode.
export function pref(k, v) {
  try {
    if (v === undefined) return localStorage.getItem('tz-' + k) || '';
    if (v) localStorage.setItem('tz-' + k, v); else localStorage.removeItem('tz-' + k);
  } catch { /* storage closed: the choice lives until the page is closed */ }
  return v || '';
}

// Installing: Chrome on Android offers it itself, elsewhere it is done from the browser's menu.
let offer = null;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const howTo = () => /iPhone|iPad/.test(navigator.userAgent) ? t('У Safari натисни «Поділитися», потім «На початковий екран».') : t('У меню браузера обери «Встановити» або «Додати на головний екран».');
function installHtml() {
  return `<h2>${t('Застосунок на головному екрані')}</h2><p>${offer ? t('Своя іконка, без рядка адреси.') : howTo()}</p>${offer ? `<button class="primary" id="install">${t('Встановити')}</button>` : ''}`;
}
const paintInstall = () => { const s = document.getElementById('app-install'); if (s) { s.hidden = installed(); s.innerHTML = installHtml(); } };
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; paintInstall(); });
addEventListener('appinstalled', () => { offer = null; paintInstall(); });

const MODES = { system: () => t('Як у телефоні'), light: () => t('Світла'), dark: () => t('Темна') };
const seg = (name, list, cur) => `<div class="seg3" role="group" aria-label="${name}">${list.map(([k, v]) => `<button data-${name === t('Мова') ? 'lang' : 'mode'}="${k}" aria-pressed="${k === cur}">${v}</button>`).join('')}</div>`;

// The same count as in the extension's side panel: 24 minutes an episode when the length is unknown.
function statsHtml() {
  const all = app.items.filter(i => i.status !== 'deleted'), eps = all.reduce((s, i) => s + i.watched.length, 0);
  const secs = all.reduce((s, i) => s + i.watched.length * (i.meta?.epDuration || 1440), 0), done = all.filter(i => i.status === 'done').length;
  return [[hoursText(secs), t('за переглядом')], [eps, plural(eps, 'episodes')], [done, t('переглянуто')]].map(([n, text]) => `<div><b>${esc(n)}</b><small>${esc(text)}</small></div>`).join('');
}

// Shown only when the server part is there, see push.mjs.
function paintPush() {
  const s = document.getElementById('push-box'), why = pushBlock();
  if (!s) return;
  s.hidden = why === null;
  const text = why || t('Сповіщення, коли виходить серія тайтлу, який ти вже дивишся.');
  if (s.dataset.text !== text) {
    s.dataset.text = text;
    s.innerHTML = `<label class="sw"><span><b>${t('Нові серії')}</b><small>${esc(text)}</small></span>${why ? '' : '<input type="checkbox" id="push" role="switch">'}</label>`;
  }
  const box = s.querySelector('input');
  if (box && !box.disabled) box.checked = pushOn();
}

export function profileScreen() {
  pushReady().then(paintPush);
  const mail = app.acct.email || '', year = recapReady();
  return `<header><h1>${t('Профіль')}</h1></header>
    <main id="profile">
      <section class="me"><span class="av" aria-hidden="true">${esc((mail[0] || '?').toUpperCase())}</span>
        <div><b>${esc(mail)}</b><p id="syncLine"></p></div>
        <button id="syncNow"></button></section>
      <section class="stats">${statsHtml()}</section>
      ${year ? `<a class="yr" href="#year"><b>${recapName(year)}</b><span>${t('Твій рік в аніме')}</span></a>` : ''}
      <section id="app-install" ${installed() ? 'hidden' : ''}>${installHtml()}</section>
      <section><h2>${t('Мова')}</h2>${seg(t('Мова'), Object.entries(LANGS), getLang())}
        <h2>${t('Тема')}</h2>${seg(t('Тема'), Object.entries(MODES).map(([k, f]) => [k, f()]), pref('mode') || 'system')}
        <p>${t('Лише для цього телефона, на комп’ютері нічого не зміниться.')}</p></section>
      <section id="push-box" hidden></section>
      <section><label class="sw"><span><b>${t('Показувати 18+')}</b><small>${t('Окремий список «18+». Вимкнено: таких тайтлів на телефоні не видно.')}</small></span>
        <input type="checkbox" id="adult" role="switch" ${pref('adult') ? 'checked' : ''}></label></section>
      <button class="out" id="signOut">${t('Вийти')}</button>
    </main>`;
}

export function paintProfile() {
  paintPush();
  const line = document.getElementById('syncLine');
  if (!line) return;
  const why = trouble();
  line.textContent = app.syncing ? t('Синхронізую…') : why || (app.acct.lastSyncAt ? `${t('Синхронізовано')} ${ago(app.acct.lastSyncAt)}` : t('ще не синхронізовано'));
  line.className = why && !app.syncing ? 'err' : '';
  const b = document.getElementById('syncNow');
  b.textContent = t('Синхронізувати');
  b.disabled = app.syncing;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'syncNow') return sync();
  if (b.id === 'install') { const o = offer; offer = null; o.prompt(); await o.userChoice; return paintInstall(); }
  if (b.dataset.lang) { setLang(b.dataset.lang); return location.reload(); }   // names of the lists are made at load
  if (b.dataset.mode) {
    pref('mode', b.dataset.mode);
    document.documentElement.dataset.mode = b.dataset.mode;
    return redraw();
  }
  if (b.id === 'signOut') {
    b.disabled = true;
    try {
      const r = await send({ type: 'sign-out', force: b.dataset.force === '1' });
      if (r.needsForce) {      // unsent marks would be lost: ask once more
        b.dataset.force = '1';
        b.textContent = t('Вийти й втратити незбережені зміни');
        say(t('Не вдалося зберегти зміни в акаунт. Перевір інтернет.'));
        b.disabled = false;
        return;
      }
      pref('list', '');
      await turnOff({ tell: false }).catch(() => {});
      await globalThis.caches?.delete('tsuzuki-posters');
      await chrome.storage.local.remove('webEmail');
    } catch (x) { say(x.message); }
    await reload();
  }
});
document.addEventListener('change', async e => {
  const b = e.target;
  if (b.id === 'adult') pref('adult', b.checked ? '1' : '');
  if (b.id !== 'push') return;
  b.disabled = true;
  try {
    if (b.checked) { await turnOn(); say(t('Готово. Пробне сповіщення вже надіслано.')); } else await turnOff();
  } catch (x) { say(x.message); }
  b.disabled = false;
  paintPush();
});
