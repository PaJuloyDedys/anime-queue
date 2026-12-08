// Settings page, account card, sites, one-click update folder and the page-wide settings/admin event handlers.
import { renderUpdate } from '../shared/update-ui.mjs';
import * as Updater from './updater.mjs';
import { ANIME_SITES, checkSite, customHosts, adultHosts } from '../shared/sites.mjs';
import { parseExport, openImport } from './import-yummy.mjs';
import { initFriends, renderFriends, onFriendsClick, onFriendsSubmit, recommendDialog, shareDialog } from './friends-view.mjs';
import {
  getState, touched, isStale, ago, esc, send, STATUSES, stripHtml, progressText, resumeEpisode,
  newEpisodes, untilText, hoursText, ICONS,
  loaderHtml
} from '../shared/store.mjs';
import { CUSTOM_DEFAULT, ACCENT_PRESETS, customOf, THEMES, MODES, SEASONS, SEASON_NAMES, HOLIDAY_NAMES, holidayOf, applyTheme, resolveTheme, resolveSeason, seasonOf, startSeason, recolorSeason } from '../shared/theme.mjs';
import { t, plural, setLang, getLang, translateDom, locale, LANGS } from '../shared/i18n.mjs';
import { D } from './ctx.mjs';
import { loadPerf, qaClick } from './admin-view.mjs';

const $ = id => document.getElementById(id);

// ---------- settings page ----------

export function seg(name, options, current) {
  return `<div class="segset" role="radiogroup" data-set="${name}">${Object.entries(options).map(([k, v]) =>
    `<button role="radio" data-v="${k}" aria-checked="${k === current}">${v}</button>`).join('')}</div>`;
}

export const REASONS = { 'before-sign-in': t('перед входом'), auto: t('щоденна'), manual: t('вручну'), update: t('перед оновленням'), 'before-import': t('перед імпортом'), 'before-purge': t('перед очищенням'), 'before-restore': t('перед відновленням') };

export async function renderSettings(box) {
  const s = D.state.settings;
  const resolved = resolveTheme(s, D.state.items);
  const all = D.live();
  const eps = all.reduce((n, i) => n + (i.watched || []).length, 0);
  box.innerHTML = `
  <div class="settings">
    <div class="col">
    <section class="card account" id="account">${accountHtml(D.acct, all.length, eps)}</section>
    <section class="card">
      <h2>${t('Дані')}</h2>
      <div class="row"><div><b>${t('Експорт')}</b><p>${t('Увесь список з прогресом, нотатками й даними про тайтли в одному файлі JSON.')}</p></div>
        <div class="btns"><button class="primary" id="export">${t('Експортувати')}</button></div></div>
      <div class="row"><div><b>${t('Версія {v}', { v: chrome.runtime.getManifest().version })}</b><p id="updStatusText">${t('Перевіряю…')}</p></div>
        <div class="btns"><button id="checkUpd">${t('Перевірити оновлення')}</button></div></div>
      <div class="row"><div><b>${t('Оновлення в один клік')}</b><p id="updFolderText">${t('Підключи папку, у якій лежить розширення, і нові версії встановлюватимуться кнопкою «Оновити».')}</p></div>
        <div class="btns"><button id="updFolder">${t('Підключити папку')}</button></div></div>
      <div class="row"><div><b>${t('Статистика продуктивності')}</b><p>${t('Раз на добу надсилати адміну цифри про швидкість розширення: час відкриття сторінок, збереження, розмір списку. Без назв тайтлів і посилань.')}</p></div>
        <label class="switch"><input type="checkbox" id="shareStats" ${D.state.settings.shareStats !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Імпорт з YummyAnime')}</b><p>${t('Перенеси свої списки з профілю YummyAnime: файл JSON з експорту списку. Перед імпортом обереш, що дивишся зараз.')}</p></div>
        <div class="btns"><button id="ymImport">${t('Обрати файл')}</button></div></div>
      <input type="file" id="ymFile" accept="application/json,.json" hidden>
      ${D.isStaff() ? `<p class="lead"><button class="link" id="toAdmin">${t('Імпорт JSON і резервні копії — в адмін-панелі')}</button></p>` : ''}
    </section>

    <section class="card">
      <h2>${t('Списки')}</h2>
      <div class="row"><div><b>${t('«Давно не відкривав»')}</b><p>${t('Через скільки днів тайтл у «Дивлюсь» вважається застиглим.')}</p></div>
        <label class="num"><input id="staleDays" type="number" min="1" max="365" value="${s.staleDays}"> ${t('дн')}</label></div>
      <div class="row"><div><b>${t('Сповіщення про додані тайтли')}</b><p>${t('Коли тайтл додається після закриття вкладки, Windows коротко показує сповіщення. Клік відкриває картку тайтлу.')}</p></div>
        <label class="switch"><input type="checkbox" id="notifyAdds" ${s.notifyAdds !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Сповіщення про запрошення')}</b><p>${t('Коли друг кличе дивитися разом, Windows показує сповіщення з кнопкою «Приєднатися». Запрошення також лишається в дзвіночку.')}</p></div>
        <label class="switch"><input type="checkbox" id="notifyRooms" ${s.notifyRooms !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Контент 18+')}</b><p>${t('Окрема вкладка «18+» для тайтлів з 18+ сайтів (HentaiHub, HentaiLib і твої сайти з позначкою 18+). Поки вимкнено, такі тайтли лежать у звичайних списках. Друзі їх не бачать у будь-якому разі.')}</p></div>
        <label class="switch"><input type="checkbox" id="adultOn" ${s.adult ? 'checked' : ''}><span></span></label></div>
    </section>

    <section class="card" id="sitesCard">${sitesHtml(s)}</section>

    </div>
    <div class="col">
    <section class="card">
      <h2>${t('Вигляд')}</h2>
      <div class="row"><div><b>${t('Мова')}</b><p>Language / Мова / Язык</p></div>${seg('lang', LANGS, s.lang || 'en')}</div>
      <div class="row"><div><b>${t('Де дивитися серії')}</b><p>${t('«▶ Серія N» відкриває плеєр у Tsuzuki (озвучка запам’ятовується, опенінг пропускається, наступна серія вмикається сама) або сторінку на YummyAnime.')}</p></div>${seg('watchIn', { tsuzuki: 'Tsuzuki', site: 'YummyAnime' }, s.watchIn || 'tsuzuki')}</div>
      <div class="row"><div><b>${t('Тема')}</b><p>${t('«Авто» бере тему сайту, з якого більшість твоїх тайтлів. Зараз:')} ${esc(THEMES[resolved])}.</p></div>
        <div class="swatches" data-set="theme">${Object.entries(THEMES).map(([k, v]) =>
          `<button class="swatch sw-${k}" data-v="${k}" aria-pressed="${k === (s.theme || 'auto')}"><i${k === 'custom' ? ` style="--cc:${customOf(s).accent}"` : ''}></i>${v}</button>`).join('')}</div></div>
      ${s.theme === 'custom' ? customRows(customOf(s)) : ''}
      <div class="row"><div><b>${t('Режим')}</b><p>${t('Світлий, темний або як у системі.')}</p></div>${seg('mode', MODES, s.mode || 'system')}</div>
      <div class="row"><div><b>${t('Сезонне оформлення')}</b><p>${t('Сніг, сакура, світлячки чи листя на фоні. «Авто» змінює сезон за датою, зараз')} ${SEASON_NAMES[seasonOf()]}.</p></div>${seg('season', SEASONS, s.season || 'auto')}</div>
      <div class="row"><div><b>${t('Сезонна іконка')}</b><p>${t('Сніжна шапка, пелюстка, сонце чи листок на квитку в панелі браузера.')}</p></div>
        <label class="switch"><input type="checkbox" id="seasonIcon" ${s.seasonIcon !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Свята')}</b><p>${t('Новий рік, День закоханих, Гелловін і твій день народження: свої кольори, гірлянда й частинки.')}${holidayOf(s) ? ' ' + t('Зараз: {h}.', { h: HOLIDAY_NAMES[holidayOf(s)] }) : ''}</p></div>
        <label class="switch"><input type="checkbox" id="holidays" ${s.holidays !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('Підсумки року')}</b><p>${t('Пункт «Підсумки» в меню зліва з грудня по січень.')}</p></div>
        <label class="switch"><input type="checkbox" id="recapNav" ${s.recap !== false ? 'checked' : ''}><span></span></label></div>
      <div class="row"><div><b>${t('День народження')}</b><p>${t('Того дня дашборд привітає тебе конфеті.')}</p></div>${birthdayPicker(s.birthday)}</div>
      <div class="row"><div><b>${t('Анімації')}</b><p>${t('Вимикає рух в інтерфейсі й сезонні частинки.')}</p></div>
        <label class="switch"><input type="checkbox" id="motion" ${s.motion !== false ? 'checked' : ''}><span></span></label></div>
    </section>

    </div>
  </div>`;
}

// "Own" theme controls (2.11): accent, background, side bar, YummyAnime.
function customRows(c) {
  const opt = (key, v, label) => `<button role="radio" data-cset="${key}" data-v="${v}" aria-checked="${c[key] === v}">${label}</button>`;
  return `<div class="custom-theme">
    <div class="row"><div><b>${t('Колір')}</b><p>${t('Кнопки, позначки й акценти.')}</p></div>
      <div class="accents">${ACCENT_PRESETS.map(a => `<button class="acc" data-accent="${a}" style="--a:${a}" aria-pressed="${a.toLowerCase() === c.accent.toLowerCase()}" aria-label="${a}"></button>`).join('')}
        <label class="acc pick" title="${t('Свій колір')}"><input type="color" id="cAccent" value="${c.accent}"><span>+</span></label></div></div>
    <div class="row"><div><b>${t('Фон')}</b><p>${t('Нейтральний сірий або з відтінком твого кольору.')}</p></div>
      <div class="segset" role="radiogroup">${opt('bg', 'plain', t('Нейтральний'))}${opt('bg', 'tinted', t('З відтінком'))}</div></div>
    <div class="row"><div><b>${t('Бічна панель')}</b><p>${t('Світла, як сторінка, або темна, як на YummyAnime.')}</p></div>
      <div class="segset" role="radiogroup">${opt('side', 'light', t('Світла'))}${opt('side', 'dark', t('Темна'))}</div></div>
    <div class="row"><div><b>${t('Тема на YummyAnime')}</b><p>${t('Перефарбувати сам сайт у твій колір (і фон, якщо вибрано відтінок). Світлий чи темний режим лишається, як на сайті.')}</p></div>
      <label class="switch"><input type="checkbox" id="cYummy" ${c.yummy !== false ? 'checked' : ''}><span></span></label></div>
  </div>`;
}
const saveCustom = patch => send({ type: 'settings', settings: { custom: { ...customOf(D.state.settings), ...patch } } });

function birthdayPicker(v = '') {
  const [m, d] = (v || '-').split('-');
  const months = Array.from({ length: 12 }, (_, k) => new Date(2000, k, 1).toLocaleDateString(locale(), { month: 'long' }));
  return `<div class="bday"><select id="bdayDay" aria-label="${t('День')}"><option value="">—</option>${Array.from({ length: 31 }, (_, k) => {
    const x = String(k + 1).padStart(2, '0'); return `<option value="${x}" ${x === d ? 'selected' : ''}>${k + 1}</option>`; }).join('')}</select>
    <select id="bdayMonth" aria-label="${t('Місяць')}"><option value="">—</option>${months.map((n, k) => {
    const x = String(k + 1).padStart(2, '0'); return `<option value="${x}" ${x === m ? 'selected' : ''}>${esc(n)}</option>`; }).join('')}</select></div>`;
}

// ---------- update status (every user sees when the last check ran and why it failed) ----------

export async function paintUpdStatus() {
  const p = $('updStatusText');
  if (!p) return;
  const s = await send({ type: 'update-status' }).catch(() => null);
  if (!s) { p.textContent = ''; return; }
  const when = s.checkedAt ? new Date(s.checkedAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const parts = [];
  if (s.available) parts.push(t('Доступна нова версія {v}.', { v: s.available.version }));
  else if (s.checkedAt && !s.checkError) parts.push(t('Це найновіша версія.'));
  if (when) parts.push(t('Остання перевірка: {when}.', { when }));
  p.textContent = parts.join(' ') || t('Ще не перевірялось.');
  p.classList.toggle('err', false);
  if (s.checkError) {
    const e = document.createElement('span');
    e.className = 'err'; e.textContent = ' ' + t('Помилка перевірки:') + ' ' + s.checkError;
    p.append(e);
  }
}

// ---------- one-click update folder ----------

export async function paintUpdFolder() {
  const b = $('updFolder'), p = $('updFolderText');
  if (!b) return;
  if (!Updater.supported()) { b.disabled = true; return; }
  const dir = await Updater.savedFolder();
  if (dir) {
    b.textContent = t('Змінити папку');
    p.textContent = t('Папку «{name}» підключено: нові версії ставляться кнопкою «Оновити» в плашці оновлення.', { name: dir.name });
  }
}

// ---------- sites ----------

export const SUPPORT = {
  full: () => t('Повна підтримка: автододавання при закритті вкладки, відстеження серій, постери, кількість серій і сповіщення.'),
  builtin: () => t('Підтримується: тайтл додається, коли закриваєш вкладку зі сторінкою тайтлу. Серії не відстежуються, постер і кількість серій можна вписати в картці тайтлу.'),
  custom: () => t('Твій сайт: будь-яка сторінка, крім головної, вважається тайтлом і додається при закритті вкладки. Серії не відстежуються.'),
  unknown: () => t('Поки не підтримується: вкладки з цього сайту розширення ігнорує. Додай його до своїх сайтів, щоб тайтли звідти потрапляли в чергу.'),
  invalid: () => t('Це не схоже на адресу сайту. Встав посилання або домен, наприклад anitube.in.ua.')
};
export const SUPPORT_TAG = { full: () => t('повна підтримка'), builtin: () => t('вбудований'), custom: () => t('твій сайт'), unknown: () => t('не підтримується'), invalid: () => '' };

export function sitesHtml(s) {
  const mine = customHosts(s);
  return `
      <h2>${t('Сайти')}</h2>
      <p class="lead">${t('Розширення реагує лише на аніме-сайти зі списку. Встав посилання чи домен, щоб перевірити, чи сайт підтримується, і за потреби додай його.')}</p>
      <form class="inline" id="siteForm" autocomplete="off">
        <input id="siteInput" placeholder="${t('Посилання або домен, наприклад anitube.in.ua')}">
        <label class="check a18check"><input type="checkbox" id="siteAdult"> 18+</label>
        <button class="primary" id="siteAdd" disabled>${t('Додати')}</button>
      </form>
      <p class="site-check" id="siteCheck" hidden></p>
      <h3>${t('Твої сайти')}</h3>
      ${mine.length ? `<div class="chips">${mine.map(h => { const a = adultHosts(s).includes(h); return `<span class="tag plain site-chip">${esc(h)}<button type="button" class="adult-toggle" data-adultsite="${esc(h)}" aria-pressed="${a}" title="${a ? t('Зняти позначку 18+') : t('Позначити як 18+ сайт')}">18+</button><button type="button" class="x" data-rmsite="${esc(h)}" title="${t('Прибрати')}" aria-label="${t('Прибрати')} ${esc(h)}">×</button></span>`; }).join('')}</div>`
        : `<p class="muted small">${t('Поки немає. Додані сайти працюють у режимі черги: без відстеження серій.')}</p>`}
      <details class="builtin"><summary>${t('Вбудовані сайти')} (${ANIME_SITES.length})</summary>
        <div class="chips">${ANIME_SITES.map(x => `<span class="tag ${x.name === 'YummyAnime' ? 'soft' : 'plain'}" title="${x.name === 'YummyAnime' ? t('повна підтримка') : t('черга без відстеження серій')}">${esc(x.name)}${x.name === 'YummyAnime' ? ' ★' : ''}${x.adult ? ' <i class="a18">18+</i>' : ''}</span>`).join('')}</div>
        <p class="muted small">${t('★ YummyAnime підтримується повністю, інші сайти: черга без відстеження серій.')}</p>
      </details>`;
}

export function onSiteInput() {
  const v = $('siteInput').value.trim();
  const box = $('siteCheck');
  if (!v) { box.hidden = true; $('siteAdd').disabled = true; return; }
  const r = checkSite(v, D.state.settings);
  box.hidden = false;
  box.className = 'site-check ' + r.status;
  box.innerHTML = `${r.host ? `<b>${esc(r.host)}</b>${r.name && r.name !== r.host ? ` (${esc(r.name)})` : ''} <span class="tag ${r.status === 'unknown' ? 'plain' : 'soft'}">${SUPPORT_TAG[r.status]()}</span>${r.adult ? ' <span class="tag a18">18+</span>' : ''}<br>` : ''}${SUPPORT[r.status]()}${r.adult ? ' ' + t('Тайтли з цього сайту позначаються як 18+.') : ''}`;
  $('siteAdd').disabled = r.status !== 'unknown';
}

export async function saveSites(list, adult = adultHosts(D.state.settings)) {
  await send({ type: 'settings', settings: { customSites: [...new Set(list)], adultSites: [...new Set(adult)] } });
}

// ---------- account ----------

export const ROLE = { admin: t('Адмін'), qa: 'QA', user: t('Користувач') };

export function accountHtml(a, count, eps) {
  if (!a.signedIn) return `
    <h2>${t('Акаунт і синхронізація')}</h2>
    <p class="lead">${t('Без акаунта список живе лише в цьому браузері. Увійди, щоб тайтли зберігались у базі, підтягувались на будь-якому пристрої й синхронізувались. Перший акаунт стає адміном.')}</p>
    <form class="auth" id="authForm" autocomplete="on">
      <label class="field">${t('Пошта')} <input type="email" id="authEmail" autocomplete="email" required></label>
      <label class="field">${t('Пароль')} <input type="password" id="authPass" autocomplete="current-password" minlength="6" required></label>
      <label class="check remember"><input type="checkbox" id="authRemember" checked> ${t('Запам’ятати на цьому пристрої, щоб перемикатися без пароля')}</label>
      <p class="auth-error" id="authError" role="alert"></p>
      <div class="btns">
        <button class="primary" type="submit" data-auth="sign-in">${t('Увійти')}</button>
        <button type="submit" data-auth="sign-up">${t('Створити акаунт')}</button>
      </div>
    </form>
    <div id="savedAccts"></div>`;
  const when = a.lastSyncAt ? new Date(a.lastSyncAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : t('ще не було');
  return `
    <h2>${t('Акаунт і синхронізація')}</h2>
    <div class="row"><div><b>${esc(a.email)}</b> <span class="tag ${a.role === 'user' ? 'plain' : 'soft'}">${ROLE[a.role] || a.role}</span>
      <p>${t('Остання синхронізація:')} ${esc(when)}${t('. Далі сама кожні 30 хвилин і після змін. Після виходу список у цьому браузері очиститься, а тайтли залишаться в акаунті.')}</p>
      ${a.lastError ? `<p class="auth-error">${t('Остання помилка:')} ${esc(a.lastError)}</p>` : ''}</div>
      <div class="btns"><button class="primary" id="syncNow">${a.busy ? t('Синхронізую…') : t('Синхронізувати')}</button><button id="signOut" title="${t('Вийти й забути акаунт на цьому пристрої')}">${t('Вийти')}</button></div></div>
    <p class="lead"><button class="link" id="addAccount">${t('Увійти в інший акаунт')}</button></p>
    <div id="savedAccts"></div>
    ${D.isStaff() ? `<p class="lead"><button class="link" id="toAdmin">${t('Відкрити адмін-панель')}</button></p>` : ''}`;
}

// Remembered accounts: one click switches (syncs, swaps the list, pulls the other account).
export async function paintAccounts() {
  const box = $('savedAccts');
  if (!box) return;
  const { accounts = [] } = await send({ type: 'accounts' }).catch(() => ({}));
  const others = accounts.filter(a => !a.current);
  if (!others.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>${t('Інші акаунти на цьому пристрої')}</h3><ul class="frows accts">${others.map(a => `
    <li><div><b>${esc(a.email)}</b> <span class="tag ${a.role === 'user' ? 'plain' : 'soft'}">${ROLE[a.role] || a.role}</span></div>
      <span class="acts"><button class="primary" data-switch="${esc(a.id)}">${t('Перемкнутися')}</button><button class="quiet" data-forget="${esc(a.id)}">${t('Забути')}</button></span></li>`).join('')}</ul>`;
}

export async function switchTo(id, b) {
  const force = b?.dataset.force === '1';
  if (b) { b.disabled = true; b.textContent = t('Перемикаю…'); }
  try {
    const r = await send({ type: 'switch-account', id, force });
    if (r.needsForce) {
      if (b) { b.disabled = false; b.dataset.force = '1'; b.classList.add('danger-text'); b.textContent = t('Не синхронізувалось. Все одно перемкнути?'); }
      D.toast(t('Не вдалося синхронізувати:') + ' ' + r.syncError);
      return;
    }
    D.toast(t('Тепер ти в {email}', { email: r.email }));
  } catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); if (b) { b.disabled = false; b.textContent = t('Перемкнутися'); } }
  D.render(true);
}

export async function loadUsers() {
  const box = $('users');
  if (!box) return;
  try {
    const { users } = await send({ type: 'admin-users' });
    box.classList.remove('muted');
    box.innerHTML = `<table><thead><tr><th>${t('Пошта')}</th><th>${t('Тайтлів')}</th><th>${t('Роль')}</th><th>${t('З нами з')}</th></tr></thead><tbody>${users.map(u => `
      <tr><td>${esc(u.email || u.display_name || u.id)}${u.id === D.acct.userId ? ` <span class="muted">(${t('ти')})</span>` : ''}</td><td>${u.items}</td>
      <td><select data-role="${u.id}" aria-label="${t('Роль')}" ${u.id === D.acct.userId ? `disabled title="${t('Свою роль змінити не можна')}"` : ''}>${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td>${new Date(u.created_at).toLocaleDateString(locale())}</td></tr>`).join('')}</tbody></table>`;
  } catch (e) { box.textContent = t('Не вдалося завантажити: ') + e.message; }
}

export async function onAuthSubmit(e) {
  e.preventDefault();
  const kind = e.submitter?.dataset.auth || 'sign-in';
  const err = $('authError');
  err.textContent = '';
  e.submitter.disabled = true;
  const label = e.submitter.textContent;
  e.submitter.textContent = kind === 'sign-up' ? t('Створюю…') : t('Входжу…');
  try {
    const r = await send({ type: kind, email: $('authEmail').value.trim(), password: $('authPass').value, remember: $('authRemember')?.checked !== false });
    if (r.needsConfirm) err.textContent = t('Акаунт створено, але Supabase чекає підтвердження пошти. Вимкни «Confirm email» у налаштуваннях проєкту або підтверди лист.');
    else { D.toast(`${t('Готово: відправлено')} ${r.pushed ?? 0}${t(', отримано')} ${r.pulled ?? 0}`); D.render(true); }
  } catch (x) { err.textContent = x.message; }
  finally { e.submitter.disabled = false; e.submitter.textContent = label; }
}

export async function onSettingsClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const set = b.closest('[data-set]')?.dataset.set;
  if (set && b.dataset.v) {
    await send({ type: 'settings', settings: { [set]: b.dataset.v } });
    return;
  }
  if (b.dataset.accent) return saveCustom({ accent: b.dataset.accent });
  if (b.dataset.cset) return saveCustom({ [b.dataset.cset]: b.dataset.v });
  if (b.dataset.switch) return switchTo(b.dataset.switch, b);
  if (b.id === 'addAccount') {
    const r = await send({ type: 'park-account', force: b.dataset.force === '1' });
    if (r.needsForce) { b.dataset.force = '1'; b.textContent = t('Не синхронізувалось. Все одно?'); return; }
    D.toast(t('Акаунт збережено. Увійди в інший — повернутися можна кнопкою «Перемкнутися».'));
    return D.render(true);
  }
  if (b.dataset.forget) { await send({ type: 'forget-account', id: b.dataset.forget }); D.toast(t('Акаунт забуто на цьому пристрої')); return paintAccounts(); }
  if (b.id === 'syncNow') {
    b.textContent = t('Синхронізую…');
    try { const r = await send({ type: 'sync-now' }); D.toast(`${t('Синхронізовано: відправлено')} ${r.pushed ?? 0}${t(', отримано')} ${r.pulled ?? 0}`); }
    catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); }
    return D.render(true);
  }
  if (b.id === 'signOut') {
    const force = b.dataset.force === '1';
    b.disabled = true; b.textContent = t('Виходжу…');
    const r = await send({ type: 'sign-out', force });
    if (r.needsForce) {
      b.disabled = false; b.dataset.force = '1'; b.classList.add('danger-text');
      b.textContent = t('Вийти все одно');
      return D.toast(t('Не вдалося синхронізувати. Якщо вийти зараз, останні зміни залишаться лише в резервній копії.'));
    }
    D.toast(t('Ти вийшов. Тайтли залишились в акаунті.'));
    return D.render(true);
  }
  if (b.id === 'toAdmin') return D.go('admin');
  if (b.dataset.adultsite) {
    const h = b.dataset.adultsite, cur = adultHosts(D.state.settings);
    await saveSites(customHosts(D.state.settings), cur.includes(h) ? cur.filter(x => x !== h) : [...cur, h]);
    return D.toast(cur.includes(h) ? t('Позначку 18+ знято: {h}', { h }) : t('Позначено як 18+: {h}', { h }));
  }
  if (b.dataset.rmsite) {
    await saveSites(customHosts(D.state.settings).filter(h => h !== b.dataset.rmsite));
    return D.toast(t('Сайт прибрано: {h}', { h: b.dataset.rmsite }));
  }
  if (b.id === 'publish') {
    if (b.dataset.again && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = t('Точно? Натисни ще раз'); return; }
    b.disabled = true; b.textContent = t('Публікую…');
    try {
      const r = await send({ type: 'publish' });
      D.toast(t('Опубліковано {v}, {kb} KB', { v: r.version, kb: Math.round(r.size / 1024) }));
    } catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); }
    return D.render(true);
  }
  if (b.id === 'copyLink') {
    const { latestUrl } = await send({ type: 'release-links' });
    await navigator.clipboard.writeText(latestUrl);
    return D.toast(t('Посилання скопійовано. Воно завжди веде на найновішу версію.'));
  }
  if (b.id === 'checkUpd') {
    b.disabled = true;
    const r = await send({ type: 'update-check' }).finally(() => { b.disabled = false; });
    D.toast(r.checkError ? t('Не вдалося:') + ' ' + r.checkError : r.available ? t('Є новіша версія {v}', { v: r.available.version }) : t('Це найновіша версія'));
    paintUpdStatus();
    renderUpdate($('upd'), { updater: { run: Updater.updateNow } });
    return D.render(true);
  }
  if (b.dataset.qa) return qaClick(b);
  if (b.id === 'perfReport') {
    try { await send({ type: 'perf-report' }); D.toast(t('Звіт надіслано')); } catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); }
    return loadPerf();
  }
  if (b.id === 'perfReset') { await send({ type: 'perf-reset' }); D.toast(t('Заміри скинуто')); return loadPerf(); }
  if (b.id === 'updFolder') {
    try { await Updater.connectFolder(); D.toast(t('Папку підключено. Тепер оновлення ставляться кнопкою «Оновити».')); }
    catch (x) { if (x.name !== 'AbortError') D.toast(t('Не вдалося:') + ' ' + x.message); }
    return paintUpdFolder();
  }
  if (b.id === 'export') return exportJson();
  if (b.id === 'ymImport') return $('ymFile').click();
  if (b.id === 'import') return $('file').click();
  if (b.id === 'backupNow') { await send({ type: 'backup-now' }); D.toast(t('Копію зроблено')); return D.render(true); }
  if (b.id === 'refresh') {
    D.toast(t('Оновлюю дані з YummyAnime…'));
    const r = await send({ type: 'refresh-meta', force: true });
    return D.toast(r.busy ? t('Оновлення вже йде, зачекай хвилинку') : `${t('Оновлено тайтлів:')} ${r.updated}`);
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
      b.textContent = t('Точно? Натисни ще раз');
      b.classList.add('danger-text');
      return;
    }
    const r = await send({ type: 'backup-restore', at: +b.dataset.restore });
    D.toast(`${t('Відновлено:')} ${r.restored} ${t('записів. Попередній стан теж збережено копією.')}`);
    return D.render(true);
  }
}

export function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function exportJson() {
  const { items, settings, progress } = await getState();
  download(`anime-queue-${new Date().toISOString().slice(0, 10)}.json`, {
    version: 3, app: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(), settings, progress,
    items: items.map(({ openTabId, ...rest }) => rest)
  });
  D.toast(t('Файл збережено в «Завантаження»'));
}


$('content').addEventListener('click', e => {
  if (D.view === 'settings' || D.view === 'admin') onSettingsClick(e);
  if (D.view === 'friends') onFriendsClick(e);
});
$('content').addEventListener('submit', async e => {
  if (D.view === 'friends') return onFriendsSubmit(e);
  if (e.target.id === 'siteForm') {
    e.preventDefault();
    const r = checkSite($('siteInput').value, D.state.settings);
    if (r.status !== 'unknown') return onSiteInput();
    const adult = $('siteAdult').checked ? [...adultHosts(D.state.settings), r.host] : adultHosts(D.state.settings);
    await saveSites([...customHosts(D.state.settings), r.host], adult);
    D.toast(t('Сайт додано: {h}', { h: r.host }));
  }
});
$('content').addEventListener('input', e => { if (e.target.id === 'siteInput') onSiteInput(); });
initFriends({ toast: (...a) => D.toast(...a), render: (...a) => D.render(...a), items: () => D.state.all || D.state.items });
$('content').addEventListener('change', async e => {
  if (D.view !== 'settings' && D.view !== 'admin') return;
  const el = e.target;
  if (el.dataset.role) {
    try { await send({ type: 'admin-set-role', id: el.dataset.role, role: el.value }); D.toast(t('Роль змінено')); }
    catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); }
    return;
  }
  if (el.id === 'motion') await send({ type: 'settings', settings: { motion: el.checked } });
  if (el.id === 'cAccent') return saveCustom({ accent: el.value });
  if (el.id === 'cYummy') return saveCustom({ yummy: el.checked });
  if (el.id === 'recapNav') await send({ type: 'settings', settings: { recap: el.checked } });
  if (el.id === 'holidays') await send({ type: 'settings', settings: { holidays: el.checked } });
  if (el.id === 'seasonIcon') await send({ type: 'settings', settings: { seasonIcon: el.checked } });
  if (el.id === 'bdayDay' || el.id === 'bdayMonth') {
    const d = $('bdayDay').value, m = $('bdayMonth').value;
    if (!d !== !m) return;                       // wait until both are picked (or both cleared)
    await send({ type: 'settings', settings: { birthday: d ? `${m}-${d}` : '' } });
    D.toast(d ? t('День народження збережено') : t('День народження прибрано'));
  }
  if (el.id === 'shareStats') await send({ type: 'settings', settings: { shareStats: el.checked } });
  if (el.id === 'notifyAdds') await send({ type: 'settings', settings: { notifyAdds: el.checked } });
  if (el.id === 'notifyRooms') await send({ type: 'settings', settings: { notifyRooms: el.checked } });
  if (el.id === 'adultOn') {
    await send({ type: 'settings', settings: { adult: el.checked } });
    D.toast(el.checked ? t('Вкладка «18+» увімкнена') : t('Вкладка «18+» вимкнена, тайтли повернулись у звичайні списки'));
  }
  if (el.id === 'staleDays') await send({ type: 'settings', settings: { staleDays: el.value } });

  if (el.id === 'ymFile') {
    const f = el.files[0];
    el.value = '';
    if (!f) return;
    try { openImport(parseExport(JSON.parse(await f.text())), { toast: D.toast, onDone: () => D.render(true) }); }
    catch (err) { D.toast(t('Не вдалося прочитати файл:') + ' ' + err.message); }
    return;
  }
  if (el.id === 'file') {
    const f = el.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const r = await send({ type: 'import', items: data.items || data });
      D.toast(`${t('Імпортовано:')} ${r.added}`);
    } catch (err) { D.toast(t('Не вдалося прочитати файл:') + ' ' + err.message); }
    el.value = '';
  }
});
