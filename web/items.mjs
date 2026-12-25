// What a title looks like and what can be done with it: shared by all screens.
import { STATUSES, esc, newEpisodes, resumeEpisode, send, setWatched, untilText } from './ext/shared/store.mjs';
import { plural, t } from './ext/shared/i18n.mjs';
import { YUMMY_HOST } from './ext/shared/sites.mjs';
import { mutate } from './ext/background/state.mjs';
import { app, paint, reload, say } from './app.mjs';

const svg = (d, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
export const CHECK = svg('m5 12.500 4.500 4.500L19 7.500', 2.6), OUT = svg('M8 16 16 8M9 8h7v7'), BACK = svg('M15 5l-7 7 7 7'), CHEV = svg('M9 5l7 7-7 7');
export const PLAY = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.500 2.800v10.400a.6.6 0 0 0 .9.5l8.300-5.200a.6.6 0 0 0 0-1L5.400 2.300a.6.6 0 0 0-.9.5z"/></svg>';

// ---------- finding ----------

export function slugOf(it) {
  try {
    const u = new URL(it.url), m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return YUMMY_HOST.test(u.hostname) && m ? m[1] : '';
  } catch { return ''; }
}
// An address names a title by its id, or by "+<slug>" when it may not be in the lists.
export const find = id => id[0] === '+' ? app.items.find(i => i.status !== 'deleted' && slugOf(i) === id.slice(1)) : app.items.find(i => i.id === id);
export const titleHref = it => `#title/${esc(encodeURIComponent(it.id || '+' + slugOf(it)))}`;
export const watchHref = it => `#watch/${esc(encodeURIComponent(it.id || '+' + slugOf(it)))}`;
// Where "Watch" leads: the player here for YummyAnime, otherwise the title's own site.
export function goAttrs(it) {
  if (slugOf(it)) return `href="${watchHref(it)}"`;
  const u = it.lastUrl || it.url;
  return `href="${/^https?:/.test(u) ? esc(u) : '#'}" target="_blank" rel="noopener"`;
}

// ---------- what a title shows ----------

const airedOf = it => it.meta?.status === 'ongoing' || it.meta?.status === 'announcement' ? it.meta.aired || 0 : it.total || Infinity;
export function nextOf(it) {
  if (it.status === 'done' || it.status === 'deleted') return 0;
  const n = resumeEpisode(it);
  return (it.watched || []).includes(n) || n > airedOf(it) ? 0 : n;
}

export function stateLine(it) {
  const n = (it.watched || []).length, next = nextOf(it), all = it.total ? `${it.total} ${plural(it.total, 'episodes')}` : '';
  if (it.status === 'done') return [all || t('переглянуто')];
  if (it.status === 'deleted') return [n ? t('переглянуто серій: {n}', { n }) : all];
  if (newEpisodes(it) && next) return [t('Нова серія {n}', { n: next }), true];
  if (!next) {
    const wait = resumeEpisode(it);
    if (it.meta?.status === 'announcement') return [t('ще не вийшло')];
    if (it.total && n >= it.total) return [t('переглянуто')];
    return [it.meta?.nextDate > Date.now() ? t('Серія {n} {when}', { n: wait, when: untilText(it.meta.nextDate) }) : t('Чекаємо серію {n}', { n: wait })];
  }
  if (!n) return [all || t('ще не почато')];
  return [it.total ? t('{n} з {all}', { n, all: it.total }) : t('переглянуто серій: {n}', { n })];
}

export const posterHtml = it => it.poster && /^https?:|^data:image\//.test(it.poster) ? `<img class="ps" src="${esc(it.poster)}" alt="" loading="lazy">` : `<span class="ps">${esc(([...(it.title || '?')][0] || '?').toUpperCase())}</span>`;
export const barHtml = it => it.total && it.watched?.length ? `<span class="bar"><i style="width:${Math.min(100, it.watched.length / it.total * 100).toFixed(1)}%"></i></span>` : '';
export const markBtn = (it, n, text) => `<button data-mark="${esc(it.id)}" aria-label="${esc(t('Позначити серію {n} переглянутою', { n }))}">${CHECK}${text}</button>`;

// The poster plays, the text opens the title page, the button marks the next episode.
export function rowHtml(it, { list = false, lead = '', line = '', only = 0 } = {}) {      // only: the button is there just for this episode
  const n = nextOf(it), [text, fresh] = line ? [line] : stateLine(it), play = n && slugOf(it);
  return `<li data-id="${esc(it.id)}">${lead}${play ? `<a class="pb" ${goAttrs(it)} aria-label="${esc(`${t('Дивитися')}: ${it.title}`)}">${posterHtml(it)}<i>${PLAY}</i></a>` : ''}
    <a class="text" href="${titleHref(it)}">${play ? '' : posterHtml(it)}<span class="what"><b>${esc(it.title)}</b><small class="${fresh ? 'fresh' : ''}">${list ? `${esc(STATUSES[it.status])}, ` : ''}${esc(text)}</small>${barHtml(it)}</span></a>
    ${n && (!only || n === only) ? markBtn(it, n, n) : ''}</li>`;
}

// it: { title, poster, … }; badge: a corner mark, foot: what is under the title.
export const tileHtml = (it, { href, badge = '', foot = '' }) => `<li><a ${href}><span class="pic">${posterHtml(it)}${badge ? `<em>${badge}</em>` : ''}${barHtml(it)}</span><b>${esc(it.title)}</b></a>${foot}</li>`;

// ---------- changes ----------

// The screen changes at once, saving follows; quick taps are counted one after another.
export async function saving(work) {
  app.busy++;
  paint();
  try { await work(); } catch (e) { say(e.message); }
  app.busy--;
  if (!app.busy) await reload();
}

// local: what changes on the screen, msg: what the extension's router is told. Undo returns the whole
// title, with its "new episode" mark and the day's count.
export function act(id, local, msg, text) {
  const it = app.items.find(i => i.id === id);
  if (!it) return;
  const before = structuredClone(it), { watched, ...rest } = local;
  if (watched) setWatched(it, watched, { bulk: 3 });
  Object.assign(it, rest);
  const saved = saving(() => send({ id, ...msg }));
  if (text) say(text, async () => {
    await saved;
    const back = app.items.findIndex(i => i.id === id);
    if (back >= 0) app.items[back] = structuredClone(before);
    saving(() => mutate(items => {
      const i = items.findIndex(x => x.id === id);
      if (i >= 0) items[i] = { ...before, updatedAt: items[i].updatedAt };
    }));
  });
  return saved;
}
export const change = (id, patch, text) => act(id, patch, { type: 'update', patch }, text);

// Episodes watched; a started title moves to Watching, a finished one to Completed.
export function setSeen(id, watched, n) {
  const it = app.items.find(i => i.id === id), was = it.status, patch = { watched };
  const more = watched.length > it.watched.length, end = it.total && watched.length >= it.total;
  if (more && was !== 'done' && (end || was !== 'watching')) patch.status = end ? 'done' : 'watching';
  return change(id, patch, !more ? t('Серію {n} не переглянуто', { n }) : end ? t('Переглянуто повністю') : patch.status ? t('Серія {n}, тепер у «Дивлюсь»', { n }) : t('Серію {n} переглянуто', { n }));
}

export function mark(id) {
  const it = app.items.find(i => i.id === id), n = it && nextOf(it);
  if (n) setSeen(id, [...it.watched, n], n);
}

// Adds a title and gets its episode count and poster, which the extension does in its background page.
export async function addTitle(url, title, status) {
  const { item } = await send({ type: 'add-url', url, title, status });
  send({ type: 'refresh-meta', ids: [item.id] }).catch(() => {});
  await reload();
  return item.id;
}

// A "+ Plans" button anywhere: data-plan is the address, data-title the name.
export async function plan(b) {
  const { plan: url, title } = b.dataset;
  b.disabled = true;
  try {
    const id = await addTitle(url, title, 'planned');
    say(t('Додано в «В планах»: {t}', { t: title }), () => send({ type: 'delete', id }).then(reload).catch(e => say(e.message)));
  } catch (e) { b.disabled = false; say(e.message); }
}
export const planBtn = (url, title) => `<button data-plan="${esc(url)}" data-title="${esc(title)}">+ ${t('В плани')}</button>`;

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b?.dataset.mark) mark(b.dataset.mark);
  if (b?.dataset.plan) plan(b);
});

// ---------- a sheet with a question ----------

// Resolves to the open dialog (to read its fields) or null; the dialog is gone right after.
export function sheet(title, body, ok) {
  const d = document.createElement('dialog');
  d.innerHTML = `<h2>${esc(title)}</h2>${body}<div class="two"><button data-no>${t('Скасувати')}</button><button class="primary" data-ok>${esc(ok)}</button></div>`;
  document.body.append(d);
  return new Promise(done => {
    const end = v => { done(v); setTimeout(() => d.remove()); };
    d.onclose = () => end(null);
    d.onclick = e => { if (e.target.closest('[data-ok]')) end(d); else if (e.target === d || e.target.closest('[data-no]')) d.close(); };
    d.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('input')) end(d); };
    addEventListener('hashchange', () => d.close(), { once: true });
    d.showModal();
  });
}
