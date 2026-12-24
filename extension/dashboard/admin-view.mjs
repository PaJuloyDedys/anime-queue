// Admin panel: diagnostics, releases, test events (QA), users, backups, performance.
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
import { THEMES, MODES, SEASONS, SEASON_NAMES, applyTheme, resolveTheme, resolveSeason, seasonOf, startSeason, recolorSeason } from '../shared/theme.mjs';
import { t, plural, setLang, getLang, translateDom, locale, LANGS } from '../shared/i18n.mjs';
import { D } from './ctx.mjs';
import { REASONS, ROLE, switchTo, tabs } from './settings-view.mjs';

const $ = id => document.getElementById(id);

// ---------- admin panel ----------
// Visible only to admin and QA. The role comes from the Supabase profile (re-read on load),
// and the background re-checks it for every risky action, so hiding the UI is not the only guard.

export const QA_TOOLS = [
  ['add', t('Фейкове автододавання'), t('Новий тайтл «QA Test N», ніби закрили вкладку.')],
  ['episode', t('Нова серія'), t('Сповіщення про нову серію для випадкового тайтлу з «Дивлюсь».')],
  ['season', t('Новий сезон'), t('Сповіщення про продовження з фейковим посиланням.')],
  ['finished', t('Серіал завершено'), t('Сповіщення, що тайтл вийшов повністю.')],
  ['rate', t('Запит оцінки'), t('Переводить тайтл у «Досмотрено», щоб з’явилась картка оцінки.')],
  ['seed', t('Тестовий набір'), t('Додає 7 справжніх тайтлів з YummyAnime у різні списки.')],
  ['stress', t('Стрес-тест: 1000 тайтлів'), t('Додає 1000 тестових тайтлів і заміряє, скільки триває збереження й читання списку.')],
  ['stress-clear', t('Прибрати стрес-тайтли'), t('Видаляє лише тайтли, додані стрес-тестом.')],
  ['clear-notes', t('Очистити сповіщення'), t('Прибирає всі сповіщення з дзвіночка.')],
  ['wipe', t('Очистити список QA'), t('Видаляє всі тайтли цього акаунта.')]
];

export function releaseCard(r) {
  const notes = r.localNotes ? (r.localNotes[getLang()] || r.localNotes.en || []) : [];
  const published = r.latest && r.latest === r.current;
  const newer = r.latest && !published && r.latest.localeCompare(r.current, undefined, { numeric: true }) > 0;
  return `<section class="card">
      <h2>${published ? t('{v} опубліковано', { v: esc(r.current) }) : t('{v} ще не опубліковано', { v: esc(r.current) })}</h2>
      <p class="lead">${t('Публікація пакує цю версію розширення в zip, кладе в сховище Supabase і показує всім користувачам плашку оновлення з описом змін.')}</p>
      ${published ? '' : `<p class="lead">${t('Зараз у друзів {v}.', { v: esc(r.latest || '—') })}</p>`}
      ${notes.length ? `<details class="relnotes" open><summary>${t('Опис змін для {v}', { v: esc(r.current) })}</summary><ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>`
        : `<p class="auth-error">${t('Немає опису змін для {v} у release-notes.json', { v: esc(r.current) })}</p>`}
      ${newer ? `<p class="auth-error">${t('Опублікована версія новіша за цю. Онови своє розширення перед публікацією.')}</p>` : ''}
      <div class="btns">
        <button class="primary" id="publish" ${!notes.length || newer ? 'disabled' : ''} data-again="${published ? 1 : ''}">${published ? t('Опублікувати {v} ще раз', { v: esc(r.current) }) : t('Опублікувати {v}', { v: esc(r.current) })}</button>
        <button id="copyLink" ${r.latest ? '' : 'disabled'}>${t('Скопіювати посилання для друга')}</button>
        <button id="checkUpd">${t('Перевірити оновлення')}</button>
      </div>
    </section>`;
}

export function kv(label, value) { return `<div><span>${label}</span><b>${value}</b></div>`; }

export async function renderAdmin(box) {
  if (!D.isStaff()) { box.innerHTML = `<div class="empty">${t('Немає доступу. Адмін-панель доступна лише адміну та QA-акаунту.')}</div>`; return; }
  box.innerHTML = loaderHtml(t('Завантажую…'));
  let diag, backups = [], rel = {};
  try { [diag, { backups = [] }, rel] = await Promise.all([send({ type: 'diag' }), send({ type: 'backups-list' }), send({ type: 'update-status' })]); }
  catch (x) { box.innerHTML = `<div class="empty">${esc(x.message)}</div>`; return; }
  const s = D.state.settings;
  const qa = D.acct.role === 'qa';
  const when = ts => ts ? new Date(ts).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const admin = D.acct.role === 'admin';
  const tools = QA_TOOLS.map(([k, label, hint]) => `<button data-qa="${k}" class="${k === 'wipe' ? 'danger-text' : ''}"><b>${label}</b><span>${hint}</span></button>`).join('');
  const T = tabs([['over', t('Огляд')], ...(admin ? [['users', t('Користувачі')]] : []), ['perf', t('Продуктивність')], ['tools', t('Тести й копії')]], 'over');
  box.innerHTML = `${T.bar}
  <div class="settings" ${T.panel('over')}>
    ${admin ? `<div class="col">${releaseCard(rel)}</div>` : ''}
    <div class="col"><section class="card">
      <div class="ch"><h2>${t('Цей браузер')}</h2>${diag.lastError ? '' : `<span class="live">${t('Помилок немає')}</span>`}</div>
      <div class="diag">
        ${kv(t('Синхронізація'), when(diag.lastSyncAt))}${kv(t('Дані з YummyAnime'), when(diag.lastMetaAt))}${kv(t('Сховище'), `${(diag.bytes / 1024).toFixed(1)} KB`)}
        ${kv(t('Відкритих вкладок'), diag.openTabs)}${kv(t('Сповіщень'), `${diag.activeNotes} / ${diag.notes}`)}${kv(t('Тайтлів'), diag.total)}
        ${kv(t('Версія'), esc(diag.version))}${kv(t('Роль'), ROLE[diag.role] || '—')}${kv(t('Мова'), esc(diag.lang || 'en'))}
      </div>
      ${diag.lastError ? `<p class="auth-error">${t('Остання помилка:')} ${esc(diag.lastError)}</p>` : ''}
      <div class="btns"><button id="syncNow">${t('Синхронізувати')}</button><button id="refresh">${t('Оновити дані з YummyAnime')}</button></div>
    </section></div>
  </div>

  ${admin ? `<div class="settings one" ${T.panel('users')}><section class="card"><h2>${t('Користувачі')}</h2>
    <p class="lead">${t('Адмін керує всім, QA тестує на власному списку, користувач бачить лише базові налаштування. Свою роль змінити не можна.')}</p>
    <div id="users" class="users muted">${loaderHtml(t('Завантажую…'))}</div></section></div>` : ''}

  <div class="settings one" ${T.panel('perf')}><section class="card" id="perfCard">${loaderHtml(t('Завантажую…'))}</section></div>

  <div class="settings" ${T.panel('tools')}>
    <div class="col"><section class="card">
      <h2>${t('Тестові події')}</h2>
      <div class="tools">
        <button data-qa="flash"><b>${t('«+1» на іконці')}</b><span>${t('Зелений спалах, як після автододавання.')}</span></button>
        <button data-qa="bell"><b>${t('Сповіщення на іконці')}</b><span>${t('Помаранчева крапка в правому верхньому куті.')}</span></button>
        ${qa ? tools : ''}
      </div>
      <p class="lead qa-note">${qa ? `${t('Це QA-акаунт: події створюються в його власному списку й синхронізуються лише в нього.')}` : `${t('Події з даними доступні лише в QA-акаунті.')}`}</p>
      <div id="qaSwitch" class="qa-switch"></div>
      ${qa ? '' : `<p class="lead muted">${QA_TOOLS.map(([, label]) => label).join(', ')}.</p>`}
    </section></div>
    <div class="col">
    <section class="card">
      <div class="ch"><h2>${t('Резервні копії')}</h2><button id="backupNow">${t('Зробити копію зараз')}</button></div>
      <p class="lead">${t('Щодня та перед імпортом, очищенням чи оновленням розширення. Зберігаються останні 10.')}</p>
      <ul class="backups" id="backups">${backups.length ? backups.map((b, n) => `
        <li${n > 2 ? ' class="old"' : ''}><span><b>${new Date(b.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> ${esc(REASONS[b.reason] || b.reason)}, ${b.count} ${t('тайтл(ів)')}</span>
          <span><button class="quiet" data-dl="${b.at}">${t('Завантажити')}</button><button class="quiet" data-restore="${b.at}">${t('Відновити')}</button></span></li>`).join('')
        : `<li class="muted">${t('Копій ще немає.')}</li>`}</ul>
      ${backups.length > 3 ? `<button class="quiet" data-toggle="backups" aria-expanded="false">${t('Показати всі ({n})', { n: backups.length })}</button>` : ''}
    </section>
    <section class="card">
      <h2>${t('Імпорт')}</h2>
      <div class="row"><div><b>${t('Файл JSON')}</b><p>${t('Додає записи з файлу JSON і пропускає дублікати. Перед імпортом робиться копія.')}</p></div>
        <div class="btns"><button id="import">${t('Імпортувати')}</button></div></div>
      <input type="file" id="file" accept="application/json,.json" hidden>
      <input type="file" id="file" accept="application/json,.json" hidden>
    </section>
    </div>
  </div>`;
}

// ---------- performance (admin panel) ----------

export const PERF_ROWS = [
  ['page:dashboard', () => t('Відкриття дашборду')], ['page:dashboard-render', () => t('Перемальовка дашборду')],
  ['page:popup', () => t('Відкриття попапа')], ['mutate', () => t('Збереження списку')],
  ['sync', () => t('Синхронізація')], ['meta', () => t('Оновлення даних з YummyAnime')]
];
// p95 above these (ms) is highlighted
export const SLOW = { 'page:dashboard': 1500, 'page:dashboard-render': 800, 'page:popup': 800, mutate: 300 };
export const ms = v => v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;

export function perfTable(metrics) {
  // network or bulk actions are slow by nature: leave them out of "slowest actions"
  const LONG = /^msg:(sync-now|qa|publish|import|import-yummy|sign-|perf-|refresh-meta|friend|list-|recommend|rec-|admin-|update-check|search|backup-)/;
  const msgs = Object.entries(metrics).filter(([k]) => k.startsWith('msg:') && !LONG.test(k)).sort((a, b) => b[1].p95 - a[1].p95).slice(0, 5)
    .map(([k]) => [k, () => t('Дія «{a}»', { a: k.slice(4) })]);
  const rows = [...PERF_ROWS, ...msgs].filter(([k]) => metrics[k]);
  if (!rows.length) return `<p class="lead">${t('Ще немає замірів. Попрацюй з розширенням кілька хвилин.')}</p>`;
  return `<table class="perf"><thead><tr><th>${t('Що')}</th><th>${t('разів')}</th><th>${t('типово')}</th><th>95%</th><th>${t('макс.')}</th></tr></thead><tbody>
    ${rows.map(([k, label]) => { const m = metrics[k]; return `<tr><td>${esc(label())}</td><td>${m.n}</td><td>${ms(m.p50)}</td><td class="${SLOW[k] && m.p95 > SLOW[k] ? 'slow' : ''}">${ms(m.p95)}</td><td>${ms(m.max)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

export async function loadPerf() {
  const card = $('perfCard');
  if (!card) return;
  let snap;
  try {
    snap = await send({ type: 'perf' });
  } catch (x) { card.innerHTML = `<h2>${t('Продуктивність')}</h2><p class="auth-error">${esc(x.message)}</p>`; return; }
  const e = snap.env || {};
  card.innerHTML = `
      <h2>${t('Продуктивність')}</h2>
      <p class="lead">${t('Заміри цього браузера. Розширення не тримає вкладки відкритими: тайтл у списку — це кілька кілобайт, а одна відкрита вкладка YummyAnime з плеєром займає десятки–сотні мегабайт (точно видно в диспетчері завдань Chrome, Shift+Esc).')}</p>
      <div class="diag">
        ${kv(t('Тайтлів'), e.items ?? '—')}${kv(t('Список у пам’яті'), `${e.itemsKB ?? '—'} KB`)}${kv(t('Усе сховище'), `${e.storageKB ?? '—'} KB`)}
        ${kv(t('Резервні копії'), `${e.backups ?? 0} / ${e.backupsKB ?? 0} KB`)}${kv(t('Пам’ять дашборду'), e.heapMB ? `${e.heapMB} MB` : '—')}${kv('Chrome', esc(e.chrome || '—'))}
      </div>
      ${perfTable(snap.metrics || {})}
      <div class="btns"><button id="perfReport">${t('Надіслати звіт зараз')}</button><button class="quiet" id="perfReset">${t('Скинути заміри')}</button></div>`;
}


export async function qaClick(b) {
  const kind = b.dataset.qa;
  if (kind === 'wipe' && !b.dataset.sure) {
    b.dataset.sure = '1';
    b.querySelector('b').textContent = t('Точно? Натисни ще раз');
    return;
  }
  b.disabled = true;
  try {
    if (kind === 'stress') b.querySelector('b').textContent = t('Заміряю…');
    const r = await send({ type: 'qa', kind, n: 1000 });
    if (kind === 'stress') {
      // also time a full dashboard D.render with the bigger list
      const t0 = performance.now();
      await D.reload();
      const tmp = document.createElement('div');
      D.tilesHtmlInto(tmp, D.live().slice(0, 2000));
      const renderMs = Math.round(performance.now() - t0);
      D.toast(t('Стрес-тест: {n} тайтлів, {kb} KB. Додати 1000: {add} ms, зберегти одну зміну: {upd} ms, прочитати: {read} ms, намалювати плитки: {render} ms',
        { n: r.items, kb: r.itemsKB, add: r.add, upd: r.updateAvg, read: r.read, render: renderMs }));
      send({ type: 'perf-page', name: 'stress-render', ms: renderMs }).catch(() => {});
      b.disabled = false;
      return D.render(true);
    }
    const done = {
      flash: t('Дивись на іконку розширення'), bell: t('Дивись на іконку розширення'), add: t('Додано:'),
      seed: t('Додано тестовий набір'), wipe: t('Список QA очищено'), 'clear-notes': t('Сповіщення очищено'),
      rate: t('Картка оцінки чекає в попапі:'), 'stress-clear': t('Стрес-тайтли прибрано')
    };
    D.toast(`${done[kind] || t('Сповіщення створено:')}${r.title ? ' ' + r.title : ''}`);
  } catch (x) { D.toast(t('Не вдалося:') + ' ' + x.message); }
  b.disabled = false;
  if (!['flash', 'bell'].includes(kind)) D.render(true);
}

// "Switch to QA" / "Back to admin": one click via remembered accounts.
export async function paintQaSwitch() {
  const box = $('qaSwitch');
  if (!box) return;
  const { accounts = [] } = await send({ type: 'accounts' }).catch(() => ({}));
  const want = D.acct.role === 'qa' ? 'admin' : 'qa';
  const target = accounts.find(x => !x.current && x.role === want);
  box.innerHTML = target
    ? `<button class="primary" data-switch-to="${esc(target.id)}">${want === 'qa' ? t('Перейти в QA-акаунт') : t('Повернутися в адмін-акаунт')}</button> <span class="muted">${esc(target.email)}</span>`
    : `<p class="lead muted">${want === 'qa' ? t('Увійди в QA-акаунт один раз із позначкою «Запам’ятати», і тут з’явиться кнопка швидкого перемикання.')
        : t('Увійди в адмін-акаунт один раз із позначкою «Запам’ятати», і тут з’явиться кнопка повернення.')}</p>`;
  const b = box.querySelector('[data-switch-to]');
  if (b) b.onclick = () => switchTo(b.dataset.switchTo, b);
}
