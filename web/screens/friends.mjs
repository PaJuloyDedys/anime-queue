// Friends: requests, friends' lists, recommendations, shared lists. The extension's Friends page
// (extension/dashboard/friends-view.mjs) without the rooms for watching together.
import { STATUSES, esc, normUrl, send } from '../ext/shared/store.mjs';
import { locale, plural, t } from '../ext/shared/i18n.mjs';
import { app, back, paint, say } from '../app.mjs';
import { BACK, CHEV, addTitle, planBtn, posterHtml, sheet, slugOf, tileHtml, titleHref } from '../items.mjs';

const $ = id => document.getElementById(id);
// Answers of the server by question, kept while the site is open and asked again on every visit.
let owner = '', data = new Map(), errors = new Map(), tab = 'watching', shown = 60, arg = '', found = [], finding = 0, timer = 0;

function ask(key, msg) {
  if (owner !== app.acct.userId) { owner = app.acct.userId; data = new Map(); errors = new Map(); }
  const me = owner;
  return send(msg).then(r => { if (me === owner) { data.set(key, r); errors.delete(key); } }, e => { if (me === owner) errors.set(key, e.message); }).then(paint);
}
export const loadFriends = () => ask('all', { type: 'friends' });
const all = () => owner === app.acct.userId ? data.get('all') : null;
export const friendsBadge = () => { const o = all(); return !o ? 0 : o.friends.filter(f => f.status === 'incoming').length + o.incoming.filter(r => r.status === 'new').length; };

// A letter on a colour that always stays the same for one person, the same as in the extension.
const HUES = ['#7a4fb5', '#1f7a8c', '#3d7a3a', '#b0562a', '#a83a6a', '#3f5fb0', '#7a6420', '#555555'];
function avatar(name, id, cls = '') {
  const n = [...String(id || name || '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return `<span class="ava ${cls}" aria-hidden="true" style="background:${HUES[n % HUES.length]}">${esc(([...(name || '?')][0] || '?').toUpperCase())}</span>`;
}
// The server's answer comes as JSON inside the text of the error.
const reason = text => String(text || '').match(/"message":\s*"([^"]+)"/)?.[1] || text;
const mine = url => app.items.find(i => i.status !== 'deleted' && normUrl(i.url) === normUrl(url));
const day = iso => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const hrefOf = x => { const have = mine(x.url); return have ? `href="${titleHref(have)}"` : slugOf(x) ? `href="${titleHref({ url: x.url })}"` : `href="${/^https?:/.test(x.url) ? esc(x.url) : '#'}" target="_blank" rel="noopener"`; };
const planOr = (x, text) => { const have = mine(x.url); return have ? `<small class="have">✓ ${esc(STATUSES[have.status])}</small>` : text || planBtn(x.url, x.title); };

// What stands in place of the answer while there is none.
const waiting = key => errors.has(key)
  ? `<div class="empty"><p>${navigator.onLine ? `${t('Не вдалося завантажити друзів:')} ${esc(reason(errors.get(key)))}` : t('Немає інтернету.')}</p><button data-f="again">${t('Ще раз')}</button></div>`
  : `<ul class="rows">${'<li class="ghost"></li>'.repeat(3)}</ul>`;
function put(box, html) { if (box.dataset.now !== html) { box.innerHTML = html; box.dataset.now = html; } }
const writing = box => box.contains(document.activeElement) && document.activeElement.matches('input') && document.activeElement.value;

// ---------- the page ----------

export function friendsScreen() { loadFriends(); return `<header><h1>${t('Друзі')}</h1></header><main id="friends"></main>`; }

export function paintFriends() {
  const box = $('friends'), o = all();
  if (!o) return put(box, waiting('all'));
  if (writing(box)) return;
  const by = s => o.friends.filter(f => f.status === s), friends = by('friend');
  const btn = (f, id, text, cls = '') => `<button class="${cls}" data-f="${f}" data-id="${esc(id)}">${text}</button>`;
  put(box, by('incoming').map(f => `<section class="ask">${avatar(f.name, f.id)}<div><b>${t('{name} хоче дружити', { name: esc(f.name) })}</b>
      <p>${t('Ви бачитимете списки одне одного. Нотатки й відгуки лишаються приватними.')}</p></div>
      <div class="two">${btn('decline', f.id, t('Відхилити'))}${btn('accept', f.id, t('Прийняти'), 'primary')}</div></section>`).join('')
    + `<section>${friends.length ? `<ul class="rows">${friends.map(f => `<li><a class="text" href="#friend/${esc(f.id)}">${avatar(f.name, f.id)}<span class="what"><b>${esc(f.name)}</b>
        <small>${t('дивиться {w}, переглянуто {d}, усього {n}', { w: f.watching ?? 0, d: f.done ?? 0, n: f.total ?? 0 })}</small></span>${CHEV}</a></li>`).join('')}</ul>`
      : `<p class="none">${t('Поки нікого. Обміняйтесь кодами, і тут з’являться друзі.')}</p>`}</section>`
    + (friends.length || o.incoming.length ? `<section><h2>${t('Поради тобі')}</h2>${o.incoming.length ? `<ul class="rows">${o.incoming.slice(0, 20).map(r => `<li class="rec"><a class="text" ${hrefOf(r)}>${posterHtml(r)}<span class="what"><b>${esc(r.title)}</b>
        <small>${t('від {who}, {d}', { who: esc(r.fromName), d: day(r.created_at) })}</small>${r.message ? `<q>${esc(r.message)}</q>` : ''}</span></a>
        <div class="acts">${planOr(r, r.status === 'new' ? btn('no', r.id, t('Не цікаво')) + btn('yes', r.id, `+ ${t('В плани')}`) : `<small>${r.status === 'dismissed' ? t('відхилено') : t('у планах')}</small>`)}</div></li>`).join('')}</ul>`
      : `<p class="none">${t('Порадити тайтл можна з його сторінки.')}</p>`}</section>` : '')
    + (o.sent.length ? `<section><h2>${t('Ти порадив ({n})', { n: o.sent.length })}</h2><ul class="sent">${o.sent.slice(0, 5).map(r => `<li><b>${esc(r.title)}</b> → ${esc(r.toName)} <small>${r.status === 'planned' ? t('додав у плани') : r.status === 'dismissed' ? t('не цікаво') : t('ще не бачив')}</small></li>`).join('')}</ul></section>` : '')
    + (friends.length || o.lists.length ? `<section><h2>${t('Спільні списки')}</h2><ul class="rows">${o.lists.map(l => `<li><a class="text" href="#shared/${esc(l.id)}"><span class="what"><b>${esc(l.name)}</b><small>${t('тайтлів: {n}', { n: l.items })}</small></span>
        <span class="avs">${(l.members || []).slice(0, 3).map(m => avatar(m.name, m.id, 's')).join('')}</span>${CHEV}</a></li>`).join('')}
        <li class="new"><button data-f="new">+ ${t('Новий список')}</button></li></ul></section>` : '')
    + `<section class="card"><h2>${t('Додати друга')}</h2><div class="code"><div><small>${t('Твій код друга')}</small><b>${esc(o.me.code || '')}</b></div><button data-f="copy">${t('Скопіювати')}</button></div>
        <div class="line"><input id="friendCode" maxlength="12" autocomplete="off" autocapitalize="characters" enterkeyhint="send" placeholder="${t('Код друга')}" aria-label="${t('Код друга')}"><button class="primary" data-f="invite">${t('Надіслати')}</button></div>
        ${by('outgoing').length ? `<h2>${t('Чекають підтвердження')}</h2>${by('outgoing').map(f => `<div class="line out">${avatar(f.name, f.id, 's')}<b>${esc(f.name)}</b>${btn('decline', f.id, t('Скасувати'))}</div>`).join('')}` : ''}
        <div class="line see"><span>${t('Друзі бачать тебе як')} <b>${esc(o.me.name || '?')}</b></span><button data-f="name">${t('Змінити')}</button></div></section>`);
}

// ---------- a friend's lists ----------

const bar = (name, sub) => `<div class="wtop"><button data-f="back" aria-label="${t('Назад')}">${BACK}</button><h1>${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</h1></div>`;

export function friendScreen(id) {
  arg = id; tab = 'watching'; shown = 60;
  if (!all()) loadFriends();
  ask('friend' + id, { type: 'friend-items', id });
  return `<div id="fhead"></div><div class="chips" id="ftabs" role="group"></div><main id="friend"></main>`;
}

export function paintFriend() {
  const r = data.get('friend' + arg), f = all()?.friends.find(x => x.id === arg);
  put($('fhead'), bar(f?.name || '', ''));
  if (!r) return put($('friend'), waiting('friend' + arg));
  const inTab = (i, k) => k === 'fav' ? i.fav : i.status === k;
  put($('ftabs'), [...Object.entries(STATUSES), ['fav', t('Улюблене')]].map(([k, v]) => `<button data-f="tab" data-id="${k}" aria-pressed="${k === tab}">${esc(v)} <span>${r.items.filter(i => inTab(i, k)).length}</span></button>`).join(''));
  const list = r.items.filter(i => inTab(i, tab)).sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  put($('friend'), (list.length ? `<ul class="grid">${list.slice(0, shown).map(i => tileHtml({ title: i.title, poster: i.poster }, { href: hrefOf(i), badge: i.my_rating ? `★ ${+i.my_rating}` : i.fav ? '♥' : '',
      foot: `<small>${+i.watched}${i.total ? ` / ${+i.total}` : ''} ${plural(+(i.total || i.watched), 'episodes')}</small>${planOr(i)}` })).join('')}</ul>${list.length > shown ? `<button class="wide" data-f="more">${t('Показати ще')}</button>` : ''}` : `<div class="empty"><p>${t('Тут порожньо.')}</p></div>`)
    + `<button class="wide bad" data-f="unfriend" data-id="${esc(arg)}">${t('Прибрати з друзів')}</button>`);
}

// ---------- a shared list ----------

export function sharedScreen(id) {
  arg = id; found = [];
  if (!all()) loadFriends();
  ask('list' + id, { type: 'list-detail', id });
  return `<div id="shead"></div><main id="shared"><div class="line"><input id="sharedQ" type="search" autocomplete="off" placeholder="${t('Додати тайтл: назва')}" aria-label="${t('Додати тайтл: назва')}"></div><ul class="rows" id="sfound" hidden></ul><div id="slist"></div></main>`;
}

export function paintShared() {
  const r = data.get('list' + arg), me = app.acct.userId, who = r?.list.members || [];
  put($('shead'), bar(r?.list.name || '', who.map(m => m.id === me ? t('ти') : m.name).join(', ')));
  $('sfound').hidden = !found.length;
  put($('sfound'), found.map((x, i) => `<li><span class="text">${posterHtml(x)}<span class="what"><b>${esc(x.title)}</b></span></span><button data-f="put" data-id="${i}" aria-label="${esc(`${t('Додати')}: ${x.title}`)}">+</button></li>`).join(''));
  if (!r) return put($('slist'), waiting('list' + arg));
  const state = p => !p ? t('ще не почав') : `${STATUSES[p.status] || p.status}, ${p.watched}${p.total ? ` / ${p.total}` : ''}`;
  put($('slist'), (r.items.length ? r.items.map(i => `<section class="card one"><a class="text" ${hrefOf(i)}>${posterHtml(i)}<span class="what"><b>${esc(i.title)}</b>
      ${who.map(m => `<small><b>${esc(m.id === me ? t('Ти') : m.name)}</b> ${esc(state(r.progress[m.id]?.[i.item_key]))}</small>`).join('')}</span></a>
      <div class="acts"><button data-f="drop" data-id="${esc(i.item_key)}">${t('Прибрати')}</button>${planOr(i)}</div></section>`).join('') : `<div class="empty"><p>${t('Список порожній. Додай перший тайтл вище.')}</p></div>`)
    + `<button class="wide bad" data-f="leave" data-id="${esc(arg)}">${t('Вийти зі списку')}</button>`);
}

async function findFor(q) {
  const my = ++finding, low = q.toLowerCase(), own = q ? app.items.filter(i => i.status !== 'deleted' && !i.adult && i.title.toLowerCase().includes(low)).slice(0, 4) : [];
  const site = q.length > 1 ? await send({ type: 'search', q }).then(r => r.results, () => []) : [];
  if (my !== finding) return;
  const have = new Set();
  found = [...own, ...site].filter(x => !have.has(normUrl(x.url)) && have.add(normUrl(x.url))).slice(0, 8).map(({ title, url, poster }) => ({ title, url, poster }));
  if ($('shared')) paint();
}

// ---------- from the title page ----------

const boxes = (type, list) => `<div class="checks">${list.map((x, i) => `<label><input type="${type}" name="who" value="${esc(x.id)}" ${i || (type === 'checkbox' && list.length > 1) ? '' : 'checked'}><span>${esc(x.name)}</span></label>`).join('')}</div>`;
const checked = d => [...d.querySelectorAll('.checks input:checked')].map(x => x.value);
const fail = e => say(`${t('Не вдалося:')} ${reason(e.message)}`);
const about = it => ({ url: it.url, title: it.title, poster: it.poster });

async function known() {
  if (!all()) await loadFriends();
  if (!all()) say(navigator.onLine ? `${t('Не вдалося:')} ${reason(errors.get('all')) || ''}` : t('Немає інтернету.'));
  return all();
}
export async function recommend(it) {
  const o = await known(), friends = o?.friends.filter(f => f.status === 'friend');
  if (!o) return;
  if (!friends.length) return say(t('Спершу додай друзів на сторінці «Друзі»'));
  const d = await sheet(t('Порадити «{title}»', { title: it.title }), `${boxes('checkbox', friends)}<textarea rows="3" maxlength="500" aria-label="${t('Кілька слів (необов’язково)')}" placeholder="${t('Кілька слів (необов’язково)')}"></textarea>`, t('Порадити'));
  const to = d && checked(d);
  if (to?.length) send({ type: 'recommend', to, item: about(it), message: d.querySelector('textarea').value.trim() }).then(() => say(t('Пораду надіслано')), fail);
}
export async function share(it) {
  const o = await known();
  if (!o) return;
  if (!o.lists.length) return say(t('Спершу створи спільний список на сторінці «Друзі»'));
  const d = await sheet(t('У спільний список'), boxes('radio', o.lists), t('Додати')), id = d && checked(d)[0];
  if (id) send({ type: 'list-add', id, item: about(it) }).then(() => say(t('Додано в список')), fail);
}

// ---------- actions ----------

const DO = {
  back: () => back(),
  again: () => { errors = new Map(); paint(); if (!all()) loadFriends(); if ($('friend')) ask('friend' + arg, { type: 'friend-items', id: arg }); if ($('shared')) ask('list' + arg, { type: 'list-detail', id: arg }); },
  accept: async id => { await send({ type: 'friend-respond', id, accept: true }); say(t('Тепер ви друзі')); },
  decline: id => send({ type: 'friend-respond', id, accept: false }),
  yes: async id => { const r = all().incoming.find(x => x.id === id); await addTitle(r.url, r.title, 'planned'); await send({ type: 'rec-answer', id, status: 'planned', url: r.url, title: r.title }); say(t('Додано в «В планах»')); },
  no: id => send({ type: 'rec-answer', id, status: 'dismissed' }),
  copy: async () => { try { await navigator.clipboard.writeText(all().me.code); say(t('Код скопійовано')); } catch { say(all().me.code); } },
  async invite() {
    const f = $('friendCode'), code = f.value.trim();
    if (!code) return f.focus();
    const r = await send({ type: 'friend-add', code });
    f.value = '';
    say(r.status === 'friend' ? t('Тепер ви друзі з {name}', { name: r.name }) : t('Запит надіслано: {name}', { name: r.name }));
  },
  async name() {
    const d = await sheet(t('Як тебе бачать друзі'), `<input maxlength="40" aria-label="${t('Як тебе бачать друзі')}" value="${esc(all().me.name || '')}">`, t('Зберегти')), name = d?.querySelector('input').value.trim();
    if (name) { await send({ type: 'set-name', name }); say(t('Ім’я збережено')); }
  },
  async new() {
    const d = await sheet(t('Новий список'), `<input id="listName" maxlength="60" aria-label="${t('Назва')}" placeholder="${t('Назва')}">${boxes('checkbox', all().friends.filter(f => f.status === 'friend'))}`, t('Створити')), name = d?.querySelector('#listName').value.trim();
    if (name) { const { id } = await send({ type: 'list-create', name, members: checked(d) }); location.hash = 'shared/' + id; }
  },
  tab: k => { tab = k; shown = 60; $('friend').scrollTop = 0; },
  more: () => { shown += 60; },
  async unfriend(id) { await send({ type: 'friend-remove', id }); say(t('Прибрано з друзів')); back(true); },
  async put(i) { await send({ type: 'list-add', id: arg, item: found[i] }); found = []; $('sharedQ').value = ''; say(t('Додано в список')); },
  async drop(key) { await send({ type: 'list-remove', id: arg, key }); say(t('Прибрано зі списку')); },
  async leave(id) { await send({ type: 'list-leave', id }); say(t('Ти вийшов зі списку')); back(true); }
};
const SURE = ['unfriend', 'leave'], LOCAL = ['back', 'again', 'copy', 'tab', 'more'];

async function run(b) {
  const { f, id } = b.dataset;
  if (SURE.includes(f) && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = t('Точно? Натисни ще раз'); return; }
  if (LOCAL.includes(f)) { await DO[f](id); return f === 'back' || paint(); }
  b.disabled = true;
  const list = $('shared') && arg;
  try { await DO[f](id); } catch (e) { fail(e); }
  b.disabled = false;
  if (list) ask('list' + list, { type: 'list-detail', id: list });
  loadFriends();
}
document.addEventListener('click', e => { const b = e.target.closest('button[data-f]'); if (b) run(b); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'friendCode') { e.target.blur(); run(document.querySelector('[data-f="invite"]')); } });
document.addEventListener('input', e => { if (e.target.id === 'sharedQ') { clearTimeout(timer); timer = setTimeout(() => findFor(e.target.value.trim()), 400); } });
