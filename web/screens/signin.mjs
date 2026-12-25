// Sign in with an existing account. Accounts are created in the extension.
import { esc, send } from '../ext/shared/store.mjs';
import { t } from '../ext/shared/i18n.mjs';
import { app, freshen, reload, redraw } from '../app.mjs';

const LAST = 'webEmail';    // who used this phone last: their unsent marks may still be here
const last = async () => (await chrome.storage.local.get(LAST))[LAST] || '';

export function signinScreen() {
  last().then(v => { const e = document.getElementById('email'); if (v && e && !e.value) e.value = v; });
  return `<form id="signin" novalidate>
    <img src="ext/assets/icons/128.png" alt="" width="72" height="72">
    <h1 class="wordmark">Tsuzuki</h1>
    <p>${t('Твій список аніме на телефоні')}</p>
    <label for="email">${t('Пошта')}</label>
    <input id="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false">
    <label for="pass">${t('Пароль')}</label>
    <input id="pass" type="password" autocomplete="current-password">
    <p class="err" id="err" role="alert"></p>
    <button class="primary">${t('Увійти')}</button>
    <p class="note">${t('Немає акаунта? Створи його в розширенні Tsuzuki на комп’ютері.')}</p>
  </form>`;
}

document.addEventListener('submit', async e => {
  if (e.target.id !== 'signin') return;
  e.preventDefault();
  const f = e.target, b = f.querySelector('button'), err = f.querySelector('#err');
  const email = f.querySelector('#email').value.trim(), password = f.querySelector('#pass').value;
  err.textContent = '';
  if (!email || !password) { err.textContent = t('Введи пошту й пароль'); f.querySelector(email ? '#pass' : '#email').focus(); return; }
  b.disabled = true;
  b.textContent = t('Входжу…');
  try {
    // Another person's list must not end up in this account.
    const prev = await last();
    await send({ type: 'sign-in', email, password, remember: false, keepLocal: !prev || prev === email.toLowerCase() });
  } catch (x) {
    // Signed in, only the first sync failed: go on, the lists screen shows the reason.
    if (!(await send({ type: 'account-status' })).signedIn) {
      err.textContent = x.message;
      b.disabled = false;
      b.textContent = t('Увійти');
      return;
    }
  }
  await chrome.storage.local.set({ [LAST]: email.toLowerCase() });
  navigator.storage?.persist?.().catch(() => {});
  app.busy = 0;
  await reload();
  redraw();
  freshen();
});
