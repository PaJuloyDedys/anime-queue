// Sign in, or create an account (#join, so a link can lead straight to it). Both work in the extension too.
import { esc, send } from '../ext/shared/store.mjs';
import { t } from '../ext/shared/i18n.mjs';
import { app, freshen, reload, redraw, say } from '../app.mjs';

const LAST = 'webEmail';    // who used this phone last: their unsent marks may still be here
const last = async () => (await chrome.storage.local.get(LAST))[LAST] || '';

const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path class="off" d="M4 20 20 4"/></svg>';

export function signinScreen(mode) {
  const join = mode === 'join', typed = id => esc(document.getElementById(id)?.value || '');   // kept when changing between the two
  if (!join) last().then(v => { const e = document.getElementById('email'); if (v && e && !e.value) e.value = v; });
  return `<form id="signin" ${join ? 'data-join' : ''} novalidate>
    <img src="ext/assets/icons/128.png" alt="" width="72" height="72">
    <h1 class="wordmark">Tsuzuki</h1>
    <p>${join ? t('Один акаунт для телефону й розширення на комп’ютері') : t('Твій список аніме на телефоні')}</p>
    <label for="email">${t('Пошта')}</label>
    <input id="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" value="${typed('email')}">
    <label for="pass">${t('Пароль')}</label>
    <div class="pw"><input id="pass" type="password" autocomplete="${join ? 'new' : 'current'}-password" autocapitalize="none" spellcheck="false" ${join ? 'aria-describedby="rule"' : ''} value="${typed('pass')}">
      <button type="button" id="eye" aria-pressed="false" aria-label="${t('Показати пароль')}">${EYE}</button></div>
    ${join ? `<p class="rule" id="rule">${t('Щонайменше 6 символів. Запам’ятай пароль: відновити його поки не можна.')}</p>` : ''}
    <p class="err" id="err" role="alert"></p>
    <button class="primary">${join ? t('Створити акаунт') : t('Увійти')}</button>
    <p class="note">${join ? t('Вже є акаунт?') : t('Немає акаунта?')} <a href="${join ? '#signin' : '#join'}">${join ? t('Увійти') : t('Створити акаунт')}</a></p>
  </form>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest?.('#eye');
  if (!b) return;
  const show = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', show);
  document.getElementById('pass').type = show ? 'text' : 'password';
});

document.addEventListener('submit', async e => {
  if (e.target.id !== 'signin') return;
  e.preventDefault();
  const f = e.target, b = f.querySelector('.primary'), label = b.textContent, join = 'join' in f.dataset, err = f.querySelector('#err');
  const email = f.querySelector('#email').value.trim(), password = f.querySelector('#pass').value;
  err.textContent = '';
  if (!email || !password) { err.textContent = t('Введи пошту й пароль'); f.querySelector(email ? '#pass' : '#email').focus(); return; }
  // No letter is sent to check the address, so catch what can be caught here.
  if (join && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = t('Перевір пошту: адреса виглядає неповною'); f.querySelector('#email').focus(); return; }
  if (join && password.length < 6) { err.textContent = t('Пароль закороткий: щонайменше 6 символів'); f.querySelector('#pass').focus(); return; }
  const again = text => { err.textContent = text; b.disabled = f.inert = false; b.textContent = label; };
  b.disabled = f.inert = true;
  b.textContent = join ? t('Створюю…') : t('Входжу…');
  try {
    // Another person's list must not end up in this account.
    const prev = await last();
    const r = await send({ type: join ? 'sign-up' : 'sign-in', email, password, remember: false, keepLocal: !prev || prev === email.toLowerCase() });
    if (r.needsConfirm) { again(t('Акаунт створено, але потрібно підтвердити пошту: перевір лист.')); return; }
  } catch (x) {
    // Signed in, only the first sync failed: go on, the lists screen shows the reason.
    if (!(await send({ type: 'account-status' })).signedIn) { again(x.message); return; }
  }
  await chrome.storage.local.set({ [LAST]: email.toLowerCase() });
  navigator.storage?.persist?.().catch(() => {});
  app.busy = 0;
  if (join) history.replaceState(null, '', '#lists');
  await reload();
  redraw();
  if (join) say(t('Акаунт створено'));
  freshen();
});
