// Start of the mobile site: which screen is open, when to sync, the message with "Undo".
import { ready } from './platform.mjs';
import { getState, send } from './ext/shared/store.mjs';
import { t } from './ext/shared/i18n.mjs';
import { signinScreen } from './screens/signin.mjs';
import { listsScreen, paintLists } from './screens/lists.mjs';
import { searchScreen, paintSearch } from './screens/search.mjs';
import { watchScreen, paintWatch } from './screens/watch.mjs';
import { scheduleScreen, paintSchedule } from './screens/schedule.mjs';
import { titleScreen, paintTitle } from './screens/title.mjs';
import { friendsBadge, friendsScreen, friendScreen, loadFriends, paintFriend, paintFriends, paintShared, sharedScreen } from './screens/friends.mjs';
import { paintRecap, recapReady, recapScreen } from './screens/recap.mjs';
import { find, slugOf } from './items.mjs';
import { keepPush } from './push.mjs';
import { profileScreen, paintProfile } from './screens/profile.mjs';

const root = document.getElementById('app'), msg = document.getElementById('msg');
const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const TABS = [
  ['lists', () => t('Списки'), icon('M4 6h16M4 12h16M4 18h10')],
  ['schedule', () => t('Розклад'), icon('M5 6h14v14H5zM5 10.500h14M9 3.500V7M15 3.500V7')],
  ['search', () => t('Пошук'), icon('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500')],
  ['friends', () => t('Друзі'), icon('M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 19.500c.5-3.300 3.200-5 6.500-5s6 1.700 6.500 5M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.900c2 .7 3.200 2.300 3.500 4.600')],
  ['profile', () => t('Профіль'), icon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.6-3.7 3.7-6 7.5-6s6.9 2.3 7.5 6')]
];

let checked = 0;
export const app = { items: null, settings: {}, acct: {}, busy: 0, syncing: false, inside: false };
let shown = '';

// ---------- data ----------

export async function reload() {
  const [state, acct] = await Promise.all([getState(), send({ type: 'account-status' })]);
  if (app.busy) return;            // a tap is being saved: its own reload follows
  app.items = state.items;
  app.settings = state.settings;
  app.acct = acct;
  paint();
}

export async function sync() {
  if (!app.acct.signedIn || app.syncing) return;
  app.syncing = true;
  paint();
  try { await send({ type: 'sync-now' }); } catch { /* the reason is in account-status.lastError */ }
  app.syncing = false;
  await reload();
  freshen();
}

// New episodes and dates for titles that still come out: the extension asks for them in its background page.
// After a sync, so a change made elsewhere is not overwritten; at most once an hour, the rest is up to refresh-meta.
export function freshen() {
  if (!app.acct.signedIn || trouble() || Date.now() - checked < 36e5) return;
  checked = Date.now();
  const ids = app.items.filter(i => slugOf(i) && ['watching', 'planned', 'paused'].includes(i.status) && i.meta?.status !== 'released').slice(0, 60).map(i => i.id);
  if (ids.length) send({ type: 'refresh-meta', ids }).catch(() => {});
  loadFriends();
}

// Why the list may be out of date, or '' when all is well.
export const trouble = () => !navigator.onLine ? t('Немає інтернету. Зміни збережено на телефоні.')
  : app.acct.lastError ? `${t('Не вдалося синхронізувати:')} ${app.acct.lastError}` : '';

// ---------- screens ----------

const uuid = id => /^[0-9a-f-]{36}$/i.test(id), slug = id => /^\+[\w-]+$/.test(id);
// name: [html, paint, is this argument possible, tab it belongs to (none: no menu)]
const SCREENS = {
  lists: [listsScreen, paintLists, null, 'lists'],
  schedule: [scheduleScreen, paintSchedule, null, 'schedule'],
  search: [searchScreen, paintSearch, null, 'search'],
  friends: [friendsScreen, paintFriends, null, 'friends'],
  profile: [profileScreen, paintProfile, null, 'profile'],
  friend: [friendScreen, paintFriend, uuid, 'friends'],
  shared: [sharedScreen, paintShared, uuid, 'friends'],
  year: [recapScreen, paintRecap, null, ''],
  title: [titleScreen, paintTitle, id => slug(id) || find(id), ''],       // by id, or by +<slug> when it may not be in the lists
  watch: [watchScreen, paintWatch, id => slug(id) || (find(id) && find(id).status !== 'deleted' && slugOf(find(id))), '']   // only titles YummyAnime has
};
function wanted() {
  try {
    const [, name, arg = ''] = location.hash.match(/^#(\w+)(?:\/(.+))?$/) || [], id = decodeURIComponent(arg), s = Object.hasOwn(SCREENS, name || '') && SCREENS[name];
    if (name === 'year' && !recapReady()) return ['lists', ''];
    if (s && (s[2] ? id && s[2](id) : !id)) return [name, id];
  } catch { /* a broken address */ }
  return ['lists', ''];
}

const places = new Map();      // how far a screen was scrolled, for the way back
let keepMsg = false;

export function paint() {
  const [name, id] = app.acct.signedIn ? wanted() : ['signin', location.hash === '#join' ? 'join' : ''], next = name + '/' + id;
  if (next !== shown) {
    if (root.contains(document.activeElement)) document.activeElement.blur();       // what was being written is saved
    if (!keepMsg) hideMsg();
    keepMsg = false;
    shown = next;
    root.className = name;
    if (name === 'signin') { places.clear(); checked = 0; root.innerHTML = signinScreen(id); return; }
    const [html, , , tab] = SCREENS[name];
    root.innerHTML = html(id) + (tab ? `<nav aria-label="${t('Розділи')}">${TABS.map(([k, text, svg]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}>${svg}${text()}${k === 'friends' ? '<i id="waits" hidden></i>' : ''}</a>`).join('')}</nav>` : '');
    SCREENS[name][1]();
    if (places.has(next) && root.querySelector('main')) root.querySelector('main').scrollTop = places.get(next);
  } else if (name !== 'signin') SCREENS[name][1]();
  const waits = document.getElementById('waits');
  if (waits) { waits.textContent = friendsBadge() || ''; waits.hidden = !friendsBadge(); }
}
document.addEventListener('scroll', e => { if (e.target.matches?.('#friends, #friend, #shared, #schedule')) places.set(shown, e.target.scrollTop); }, true);

// keep: the message on the screen (with its Undo) goes along.
export function back(keep) {
  keepMsg = !!keep;
  if (app.inside) history.back(); else location.replace('#lists');
}

export function redraw() { shown = ''; paint(); }

// ---------- message ----------

let timer = 0;
export function say(text, undo) {
  clearTimeout(timer);
  msg.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }));
  if (undo) msg.append(Object.assign(document.createElement('button'), { textContent: t('Скасувати'), onclick: () => { hideMsg(); undo(); } }));
  msg.className = 'on';
  timer = setTimeout(hideMsg, 6000);
}
export function hideMsg() { clearTimeout(timer); msg.className = ''; msg.replaceChildren(); }

// ---------- start ----------

let soon = 0;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !(ch.items || ch.syncMeta || ch.syncSession)) return;
  clearTimeout(soon);
  soon = setTimeout(reload, 60);
});
addEventListener('hashchange', () => { app.inside = true; paint(); });
addEventListener('online', () => { paint(); sync(); });
addEventListener('offline', paint);
// On return get what changed elsewhere; on leaving send at once, since a phone stops timers in the background.
document.addEventListener('visibilitychange', () => { if (document.hidden && document.activeElement?.matches('textarea')) document.activeElement.blur(); if (app.acct.signedIn && !renew()) sync(); });

// ---------- working with no connection, new versions ----------

// sw.js keeps the whole site on the phone. A new version waits there until the site is opened anew; a page that
// stays open for days takes it when the user returns, unless something is playing or being written.
let sw = null, asked = 0, renewing = false;
navigator.serviceWorker?.register('sw.js').then(r => { sw = r; asked = Date.now(); }, e => console.warn('sw', e));
navigator.serviceWorker?.addEventListener('message', e => { if (/^#\w/.test(e.data?.go || '')) location.hash = e.data.go; });     // a tapped notification
navigator.serviceWorker?.addEventListener('controllerchange', () => { if (renewing) location.reload(); });
function renew() {
  if (document.hidden || !sw) return false;
  if (sw.waiting && !app.busy && !root.matches('.watch, .year') && !document.querySelector('dialog') && ![...root.querySelectorAll('textarea, input:not([type="checkbox"])')].some(i => i.value !== i.defaultValue)) {
    renewing = true;
    sw.waiting.postMessage('go');
    setTimeout(() => { renewing = false; sync(); }, 3000);      // it did not come: go on as before
    return true;
  }
  if (Date.now() - asked > 36e5 && navigator.onLine) { asked = Date.now(); sw.update().catch(() => {}); }
  return false;
}

await ready;
await reload();
sync();
keepPush();
