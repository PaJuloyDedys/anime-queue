// Friends page of the dashboard: friend code and requests, friends' lists (read-only),
// shared lists with everyone's progress, and recommendations. Also the "recommend" and
// "add to a shared list" dialogs used from the title card.
import { esc, send, normUrl, STATUSES, loaderHtml } from '../shared/store.mjs';
import { t, locale } from '../shared/i18n.mjs';

let ctx = null;          // { toast, render, items: () => state.items }
let cache = null;        // last overview, for the dialogs
const params = () => new URLSearchParams(location.search);

export function initFriends(c) { ctx = c; }

function nav(q) {
  history.replaceState(null, '', `?view=friends${q ? '&' + q : ''}`);
  window.scrollTo(0, 0);
  ctx.render(true);
}

const mine = url => ctx.items().find(i => i.status !== 'deleted' && normUrl(i.url) === normUrl(url));
const date = iso => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const poster = (src, title) => src ? `<img class="fp" src="${esc(src)}" alt="" loading="lazy">` : `<div class="fp ph">${esc((title || '?')[0].toUpperCase())}</div>`;
const progress = p => !p ? `<span class="muted">${t('ще не почав')}</span>`
  : `${esc(STATUSES[p.status] || p.status)}, ${p.watched}${p.total ? ' / ' + p.total : ''}`;

export async function renderFriends(box, header) {
  const p = params();
  box.innerHTML = loaderHtml(t('Завантажую…'));   // network-backed: never a blank page
  try {
    if (p.get('friend')) return await friendPage(box, header, p.get('friend'));
    if (p.get('list')) return await listPage(box, header, p.get('list'));
    return await overviewPage(box, header);
  } catch (x) {
    const schema = /\b404\b|PGRST20|does not exist/.test(x.message);   // functions missing on the server
    box.innerHTML = `<div class="empty">${t('Не вдалося завантажити друзів:')} ${esc(x.message)}${schema ? `<br><br>${t('Якщо це перший запуск після оновлення, адміну треба виконати supabase/upgrade-2.2-friends.sql.')}` : ''}
      <br><br><button class="primary" data-retry>${t('Спробувати ще раз')}</button></div>`;
  }
}

// ---------- overview ----------

async function overviewPage(box, header) {
  const o = cache = await send({ type: 'friends' });
  header(t('Друзі'), t('Спільні списки, поради й прогрес друзів.'));
  const friends = o.friends.filter(f => f.status === 'friend');
  const incoming = o.friends.filter(f => f.status === 'incoming');
  const outgoing = o.friends.filter(f => f.status === 'outgoing');
  const newRecs = o.incoming.filter(r => r.status === 'new');
  box.innerHTML = `
  <div class="settings friends">
    <div class="col">
      <section class="card">
        <h2>${t('Твій код друга')}</h2>
        <div class="code-row"><span class="fcode">${esc(o.me.code || '')}</span><button id="copyCode">${t('Скопіювати')}</button></div>
        <p class="lead">${t('Дай цей код другу: він введе його у себе, і ви станете друзями після підтвердження.')}</p>
        <label class="field">${t('Як тебе бачать друзі')}
          <span class="inline"><input id="myName" maxlength="40" value="${esc(o.me.name)}"><button id="saveName">${t('Зберегти')}</button></span></label>
      </section>

      <section class="card">
        <h2>${t('Додати друга')}</h2>
        <form class="inline" id="addFriend"><input id="friendCode" placeholder="${t('Код друга, наприклад 3FA9C21B')}" maxlength="12" autocomplete="off" required><button class="primary">${t('Надіслати запит')}</button></form>
        ${incoming.length ? `<h3>${t('Запити до тебе')}</h3><ul class="frows">${incoming.map(f => `
          <li><b>${esc(f.name)}</b><span class="acts"><button class="primary" data-accept="${f.id}">${t('Прийняти')}</button><button class="quiet" data-decline="${f.id}">${t('Відхилити')}</button></span></li>`).join('')}</ul>` : ''}
        ${outgoing.length ? `<h3>${t('Чекають підтвердження')}</h3><ul class="frows">${outgoing.map(f => `
          <li><b>${esc(f.name)}</b><span class="acts"><button class="quiet" data-decline="${f.id}">${t('Скасувати')}</button></span></li>`).join('')}</ul>` : ''}
      </section>

      <section class="card">
        <h2>${t('Дивитися разом')}</h2>
        <p class="lead">${t('Кімнату створюють на сторінці перегляду кнопкою «👥 Разом»: пауза, запуск і перемотування спільні. Маєш код від друга? Введи його тут.')}</p>
        <form class="inline" id="joinRoom"><input id="roomCode" placeholder="${t('Код кімнати, наприклад K7Q2MX')}" maxlength="6" autocomplete="off" required><button class="primary">${t('Приєднатися')}</button></form>
      </section>

      <section class="card">
        <h2>${t('Друзі')}</h2>
        ${friends.length ? `<ul class="frows">${friends.map(f => `
          <li><div><b>${esc(f.name)}</b><p>${t('дивиться {w}, переглянуто {d}, усього {n}', { w: f.watching ?? 0, d: f.done ?? 0, n: f.total ?? 0 })}</p></div>
            <span class="acts"><button class="primary" data-friend="${f.id}">${t('Списки')}</button><button class="quiet" data-unfriend="${f.id}">${t('Прибрати')}</button></span></li>`).join('')}</ul>`
          : `<p class="lead">${t('Поки нікого. Обміняйтесь кодами, і тут з’являться друзі.')}</p>`}
      </section>
    </div>

    <div class="col">
      <section class="card">
        <h2>${t('Поради тобі')}</h2>
        ${o.incoming.length ? `<ul class="recs">${o.incoming.slice(0, 20).map(r => {
          const have = mine(r.url);
          return `<li class="${r.status === 'new' ? 'new' : ''}">${poster(r.poster, r.title)}
            <div><b>${esc(r.title)}</b>
              <p>${t('від {who}, {d}', { who: esc(r.fromName), d: date(r.created_at) })}</p>
              ${r.message ? `<q>${esc(r.message)}</q>` : ''}
              <div class="acts">${have ? `<span class="tag plain">${esc(STATUSES[have.status])}</span>`
                : r.status === 'new' ? `<button class="primary" data-plan="${r.id}">${t('В плани')}</button><button class="quiet" data-dismiss="${r.id}">${t('Не цікаво')}</button>`
                : `<span class="muted">${r.status === 'dismissed' ? t('відхилено') : t('у планах')}</span>`}</div></div></li>`;
        }).join('')}</ul>` : `<p class="lead">${t('Коли друг щось порадить, воно з’явиться тут і в дзвіночку.')}</p>`}
        ${o.sent.length ? `<details class="sent"><summary>${t('Ти порадив ({n})', { n: o.sent.length })}</summary><ul>${o.sent.slice(0, 20).map(r =>
          `<li>${esc(r.title)} → ${esc(r.toName)} <span class="muted">${r.status === 'planned' ? t('додав у плани') : r.status === 'dismissed' ? t('не цікаво') : t('ще не бачив')}</span></li>`).join('')}</ul></details>` : ''}
      </section>

      <section class="card">
        <h2>${t('Спільні списки')}</h2>
        ${o.lists.length ? `<ul class="frows">${o.lists.map(l => `
          <li><div><b>${esc(l.name)}</b><p>${(l.members || []).map(m => esc(m.id === o.me.id ? t('ти') : m.name)).join(', ')}, ${t('тайтлів: {n}', { n: l.items })}</p></div>
            <span class="acts"><button class="primary" data-list="${l.id}">${t('Відкрити')}</button></span></li>`).join('')}</ul>`
          : `<p class="lead">${t('Спільний список бачать усі його учасники: хтось додає тайтл, і він з’являється в усіх, разом із прогресом кожного.')}</p>`}
        ${friends.length ? `<form id="newList" class="newlist">
          <h3>${t('Новий спільний список')}</h3>
          <input id="listName" placeholder="${t('Назва, наприклад «Дивимось разом»')}" maxlength="60" required>
          <div class="checks">${friends.map(f => `<label><input type="checkbox" value="${f.id}"> ${esc(f.name)}</label>`).join('')}</div>
          <button class="primary">${t('Створити')}</button></form>` : ''}
      </section>
    </div>
  </div>`;
  if (newRecs.length) send({ type: 'friends-poll' });
}

// ---------- a friend's lists ----------

async function friendPage(box, header, id) {
  const o = cache || (cache = await send({ type: 'friends' }));
  const f = o.friends.find(x => x.id === id);
  const { items } = await send({ type: 'friend-items', id });
  const tab = params().get('s') || 'watching';
  header(t('Списки: {name}', { name: f?.name || '' }), t('Тільки перегляд. Нотатки й відгуки друга приватні.'));
  const counts = s => items.filter(i => i.status === s).length;
  const list = items.filter(i => tab === 'fav' ? i.fav : i.status === tab)
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  box.innerHTML = `
    <p><button class="link" data-back>← ${t('Друзі')}</button></p>
    <div class="segset ftabs">${[...Object.entries(STATUSES).filter(([k]) => k !== 'deleted'), ['fav', '♥ ' + t('Улюблене')]].map(([k, v]) =>
      `<button data-tab="${k}" aria-checked="${k === tab}">${esc(v)} <b>${k === 'fav' ? items.filter(i => i.fav).length : counts(k)}</b></button>`).join('')}</div>
    ${list.length ? `<div class="fgrid">${list.map(i => {
      const have = mine(i.url);
      return `<article class="ftile">${poster(i.poster, i.title)}
        <div class="ft-body"><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>
          <p>${i.fav ? '<span class="tag fav">♥</span> ' : ''}${i.my_rating ? `<span class="tag mine">★ ${i.my_rating}</span> ` : ''}${i.watched}${i.total ? ' / ' + i.total : ''} ${t('серій')}</p>
          <div class="acts">${have ? `<span class="tag plain">${t('у тебе: {s}', { s: STATUSES[have.status] })}</span>`
            : `<button data-planurl="${esc(i.url)}" data-title="${esc(i.title)}">${t('В плани')}</button>`}</div></div></article>`;
    }).join('')}</div>` : `<div class="empty">${t('Тут порожньо.')}</div>`}`;
  box.dataset.friend = id;
}

// ---------- a shared list ----------

async function listPage(box, header, id) {
  const d = await send({ type: 'list-detail', id });
  const me = (cache || (cache = await send({ type: 'friends' }))).me.id;
  const members = d.list.members || [];
  header(d.list.name, members.map(m => m.id === me ? t('ти') : m.name).join(', '));
  box.innerHTML = `
    <p><button class="link" data-back>← ${t('Друзі')}</button></p>
    <section class="card addbox">
      <h2>${t('Додати тайтл у список')}</h2>
      <input id="listQ" placeholder="${t('Пошук у твоїх списках або на YummyAnime, чи посилання')}" autocomplete="off">
      <ul id="listFound" class="found-list"></ul>
    </section>
    ${d.items.length ? `<div class="shared-grid">${d.items.map(i => {
      const have = mine(i.url);
      return `<article class="shared">${poster(i.poster, i.title)}
        <div class="sh-body"><a href="${esc(i.url)}" target="_blank" rel="noopener"><b>${esc(i.title)}</b></a>
          <ul class="who">${members.map(m => `<li><span>${esc(m.id === me ? t('Ти') : m.name)}</span><span>${progress(d.progress[m.id]?.[i.item_key])}</span></li>`).join('')}</ul>
          <div class="acts">${have ? '' : `<button class="primary" data-planurl="${esc(i.url)}" data-title="${esc(i.title)}">${t('В плани')}</button>`}
            <button class="quiet" data-rmkey="${esc(i.item_key)}">${t('Прибрати зі списку')}</button></div></div></article>`;
    }).join('')}</div>` : `<div class="empty">${t('Список порожній. Додай перший тайтл вище.')}</div>`}
    <p class="leave"><button class="quiet danger-text" data-leave="${id}">${t('Вийти зі списку')}</button></p>`;
  box.dataset.list = id;
  let timer;
  box.querySelector('#listQ').addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => findForList(e.target.value.trim(), box.querySelector('#listFound')), 300);
  });
}

async function findForList(q, ul) {
  if (!q) { ul.innerHTML = ''; return; }
  if (/^https?:\/\//.test(q)) {
    ul.innerHTML = `<li><span>${esc(q)}</span><button class="primary" data-addurl="${esc(q)}" data-title="">${t('Додати')}</button></li>`;
    return;
  }
  const own = ctx.items().filter(i => i.status !== 'deleted' && i.title.toLowerCase().includes(q.toLowerCase())).slice(0, 5)
    .map(i => ({ title: i.title, url: i.url, poster: i.poster, note: STATUSES[i.status] }));
  let site = [];
  try { site = (await send({ type: 'search', q })).results.map(r => ({ title: r.title, url: r.url, poster: r.poster, note: 'YummyAnime' })); } catch {}
  const seen = new Set();
  const all = [...own, ...site].filter(r => !seen.has(normUrl(r.url)) && seen.add(normUrl(r.url))).slice(0, 10);
  ul.innerHTML = all.length ? all.map(r => `<li>${poster(r.poster, r.title)}<span>${esc(r.title)} <i class="muted">${esc(r.note)}</i></span>
    <button class="primary" data-addurl="${esc(r.url)}" data-title="${esc(r.title)}" data-poster="${esc(r.poster || '')}">${t('Додати')}</button></li>`).join('')
    : `<li class="muted">${t('Нічого не знайдено.')}</li>`;
}

// ---------- events ----------

export async function onFriendsClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  const run = async (fn, ok) => {
    b.disabled = true;
    try { await fn(); if (ok) ctx.toast(ok); } catch (x) { ctx.toast(t('Не вдалося:') + ' ' + x.message); }
    b.disabled = false;
    cache = null;
    ctx.render(true);
  };
  if (b.id === 'copyCode') { await navigator.clipboard.writeText(cache?.me.code || ''); return ctx.toast(t('Код скопійовано')); }
  if (b.id === 'saveName') return run(() => send({ type: 'set-name', name: document.getElementById('myName').value }), t('Ім’я збережено'));
  if ('back' in d) return nav('');
  if ('retry' in d) return ctx.render(true);
  if (d.friend) return nav('friend=' + d.friend);
  if (d.list) return nav('list=' + d.list);
  if (d.tab) { const p = params(); p.set('s', d.tab); history.replaceState(null, '', '?' + p); return ctx.render(true); }
  if (d.accept) return run(() => send({ type: 'friend-respond', id: d.accept, accept: true }), t('Тепер ви друзі'));
  if (d.decline) return run(() => send({ type: 'friend-respond', id: d.decline, accept: false }));
  if (d.unfriend) {
    if (!d.sure) { d.sure = '1'; b.textContent = t('Точно? Натисни ще раз'); return; }
    return run(() => send({ type: 'friend-remove', id: d.unfriend }), t('Прибрано з друзів'));
  }
  if (d.plan) {
    const r = cache.incoming.find(x => x.id === d.plan);
    return run(() => send({ type: 'rec-answer', id: r.id, status: 'planned', url: r.url, title: r.title }), t('Додано в «В планах»'));
  }
  if (d.dismiss) return run(() => send({ type: 'rec-answer', id: d.dismiss, status: 'dismissed' }));
  if (d.planurl) return run(() => send({ type: 'add-url', url: d.planurl, title: d.title, status: 'planned' }), t('Додано в «В планах»'));
  if (d.addurl) {
    const id = params().get('list');
    return run(() => send({ type: 'list-add', id, item: { url: d.addurl, title: d.title || d.addurl, poster: d.poster } }), t('Додано в список'));
  }
  if (d.rmkey) return run(() => send({ type: 'list-remove', id: params().get('list'), key: d.rmkey }), t('Прибрано зі списку'));
  if (d.leave) {
    if (!d.sure) { d.sure = '1'; b.textContent = t('Точно? Натисни ще раз'); return; }
    await run(() => send({ type: 'list-leave', id: d.leave }), t('Ти вийшов зі списку'));
    return nav('');
  }
}

export async function onFriendsSubmit(e) {
  e.preventDefault();
  const f = e.target;
  try {
    if (f.id === 'addFriend') {
      const r = await send({ type: 'friend-add', code: f.querySelector('#friendCode').value });
      ctx.toast(r.status === 'friend' ? t('Тепер ви друзі з {name}', { name: r.name }) : t('Запит надіслано: {name}', { name: r.name }));
    }
    if (f.id === 'joinRoom') {
      const code = f.querySelector('#roomCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code) location.href = `../watch/watch.html?room=${encodeURIComponent(code)}`;
      return;
    }
    if (f.id === 'newList') {
      const members = [...f.querySelectorAll('.checks input:checked')].map(x => x.value);
      const { id } = await send({ type: 'list-create', name: f.querySelector('#listName').value, members });
      cache = null;
      return nav('list=' + id);
    }
  } catch (x) { ctx.toast(t('Не вдалося:') + ' ' + x.message); }
  cache = null;
  ctx.render(true);
}

// ---------- dialogs from the title card ----------

export async function recommendDialog(item) {
  let o;
  try { o = cache || (cache = await send({ type: 'friends' })); } catch (x) { return ctx.toast(t('Не вдалося:') + ' ' + x.message); }
  const friends = o.friends.filter(f => f.status === 'friend');
  if (!friends.length) return ctx.toast(t('Спершу додай друзів на сторінці «Друзі»'));
  const dlg = modal(`
    <h2>${t('Порадити «{title}»', { title: esc(item.title) })}</h2>
    <div class="checks">${friends.map(f => `<label><input type="checkbox" value="${f.id}" ${friends.length === 1 ? 'checked' : ''}> ${esc(f.name)}</label>`).join('')}</div>
    <label class="field">${t('Кілька слів (необов’язково)')}<textarea id="recMsg" rows="3" maxlength="500" placeholder="${t('Чому варто подивитись')}"></textarea></label>
    <div class="dlg-acts"><button value="cancel" formnovalidate>${t('Скасувати')}</button><button class="primary" value="ok">${t('Порадити')}</button></div>`);
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'ok') return dlg.remove();
    const to = [...dlg.querySelectorAll('.checks input:checked')].map(x => x.value);
    const message = dlg.querySelector('#recMsg').value.trim();
    dlg.remove();
    if (!to.length) return;
    try { await send({ type: 'recommend', to, item: { url: item.url, title: item.title, poster: item.poster }, message }); ctx.toast(t('Пораду надіслано')); }
    catch (x) { ctx.toast(t('Не вдалося:') + ' ' + x.message); }
  });
}

export async function shareDialog(item) {
  let o;
  try { o = cache || (cache = await send({ type: 'friends' })); } catch (x) { return ctx.toast(t('Не вдалося:') + ' ' + x.message); }
  if (!o.lists.length) return ctx.toast(t('Спершу створи спільний список на сторінці «Друзі»'));
  const dlg = modal(`
    <h2>${t('У спільний список')}</h2>
    <div class="checks">${o.lists.map((l, i) => `<label><input type="radio" name="sl" value="${l.id}" ${i ? '' : 'checked'}> ${esc(l.name)}</label>`).join('')}</div>
    <div class="dlg-acts"><button value="cancel" formnovalidate>${t('Скасувати')}</button><button class="primary" value="ok">${t('Додати')}</button></div>`);
  dlg.addEventListener('close', async () => {
    const id = dlg.querySelector('input:checked')?.value;
    const ok = dlg.returnValue === 'ok';
    dlg.remove();
    if (!ok || !id) return;
    try { await send({ type: 'list-add', id, item: { url: item.url, title: item.title, poster: item.poster } }); ctx.toast(t('Додано в список')); }
    catch (x) { ctx.toast(t('Не вдалося:') + ' ' + x.message); }
  });
}

function modal(html) {
  const dlg = document.createElement('dialog');
  dlg.className = 'fdlg';
  dlg.innerHTML = `<form method="dialog">${html}</form>`;
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
