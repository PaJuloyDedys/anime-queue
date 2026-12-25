// Start of the mobile site: which screen is open, when to sync, the message with "Undo".
import { ready } from './platform.mjs';
import { getState, send } from './ext/shared/store.mjs';
import { t } from './ext/shared/i18n.mjs';
import { signinScreen } from './screens/signin.mjs';
import { listsScreen, paintLists } from './screens/lists.mjs';
import { searchScreen, paintSearch } from './screens/search.mjs';
import { slugOf, watchScreen, paintWatch } from './screens/watch.mjs';
import { profileScreen, paintProfile } from './screens/profile.mjs';

const root = document.getElementById('app'), msg = document.getElementById('msg');
const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const TABS = [
  ['lists', () => t('Списки'), icon('M4 6h16M4 12h16M4 18h10')],
  ['search', () => t('Пошук'), icon('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500')],
  ['profile', () => t('Профіль'), icon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.6-3.7 3.7-6 7.5-6s6.9 2.3 7.5 6')]
];

export const app = { items: null, acct: {}, busy: 0, syncing: false, inside: false };
let shown = '';

// ---------- data ----------

export async function reload() {
  const [state, acct] = await Promise.all([getState(), send({ type: 'account-status' })]);
  if (app.busy) return;            // a tap is being saved: its own reload follows
  app.items = state.items;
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
}

// Why the list may be out of date, or '' when all is well.
export const trouble = () => !navigator.onLine ? t('Немає інтернету. Зміни збережено на телефоні.')
  : app.acct.lastError ? `${t('Не вдалося синхронізувати:')} ${app.acct.lastError}` : '';

// ---------- screens ----------

// #watch/<id>: the player, only for titles YummyAnime has; #watch/+<slug>: found in search, maybe not in the lists
const watching = () => {
  const id = location.hash.startsWith('#watch/') ? decodeURIComponent(location.hash.slice(7)) : '';
  if (/^\+[\w-]+$/.test(id)) return id;
  return id && app.items.some(i => i.id === id && slugOf(i)) ? id : '';
};
const wanted = () => watching() ? 'watch/' + watching() : TABS.some(([k]) => '#' + k === location.hash) ? location.hash.slice(1) : 'lists';

export function paint() {
  const next = app.acct.signedIn ? wanted() : 'signin';
  if (next !== shown) {
    shown = next;
    hideMsg();
    if (next === 'signin') { root.className = 'signin'; root.innerHTML = signinScreen(); return; }
    if (next.startsWith('watch/')) { root.className = 'watch'; root.innerHTML = watchScreen(watching()); return; }
    root.className = next;
    root.innerHTML = `${{ lists: listsScreen, search: searchScreen, profile: profileScreen }[next]()}
      <nav aria-label="${t('Розділи')}">${TABS.map(([k, name, svg]) => `<a href="#${k}" ${k === next ? 'aria-current="page"' : ''}>${svg}${name()}</a>`).join('')}</nav>`;
  }
  if (next === 'lists') paintLists();
  if (next === 'search') paintSearch();
  if (next === 'profile') paintProfile();
  if (next.startsWith('watch/')) paintWatch();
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
document.addEventListener('visibilitychange', () => { if (app.acct.signedIn) sync(); });

await ready;
await reload();
sync();
