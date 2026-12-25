// Title page: the extension's title card (extension/dashboard/dashboard.mjs) for a phone.
// Also shows a YummyAnime title that is not in the lists yet (#title/+<slug>).
import { STATUSES, esc, hoursText, newEpisodes, normUrl, progressText, resumeEpisode, send, untilText } from '../ext/shared/store.mjs';
import { plural, t } from '../ext/shared/i18n.mjs';
import { fetchMeta, yummyOrigin } from '../ext/background/meta.mjs';
import { app, back, paint, say } from '../app.mjs';
import { BACK, CHEV, OUT, PLAY, act, addTitle, change, find, goAttrs, nextOf, planBtn, posterHtml, setSeen, sheet, slugOf, titleHref } from '../items.mjs';
import { recommend, share } from './friends.mjs';

const MANY = 48, ROW = 6;
const HEART = '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20S3.500 15 3.500 8.800A4.600 4.600 0 0 1 12 6.500a4.600 4.600 0 0 1 8.500 2.300C20.500 15 12 20 12 20z"/></svg>';
const $ = id => document.getElementById(id);

let id = '', guest = null, failed = false, open = {}, visit = 0;   // open: parts shown in full
const item = () => find(id) || guest;

export function titleScreen(arg) {
  id = arg; guest = null; failed = false; open = {};
  load(++visit);
  return `<main id="title"></main>`;
}

async function load(my) {
  const it = find(id);
  // Before 3.3 descriptions were cut at 600 characters: get this one again, as the extension does.
  if (it) { if (slugOf(it) && (!it.meta || it.meta.description?.length === 600)) send({ type: 'refresh-meta', force: true, ids: [it.id] }).catch(() => {}); return; }
  try {
    const url = `${await yummyOrigin()}/catalog/item/${id.slice(1)}`, meta = await fetchMeta(url);
    if (my !== visit) return;
    guest = { url, title: meta.title, poster: meta.poster, total: meta.count || meta.aired, watched: [], status: '', meta };
  } catch { if (my !== visit) return; failed = true; }
  paint();
}

function epsHtml(it) {
  const seen = new Set(it.watched), next = resumeEpisode(it), aired = it.meta?.status === 'ongoing' ? it.meta.aired || 0 : 0;
  const last = it.total || Math.max(it.current || 0, ...seen, 0) + 3;
  let from = 1, to = last;
  if (last > MANY && !open.eps) {      // a long title: the rows around the next episode
    from = Math.max(1, Math.min(Math.floor((next - 2) / ROW) * ROW + 1, last - ROW * 4 + 1));
    to = Math.min(last, from + ROW * 4 - 1);
  }
  let out = '';
  for (let n = from; n <= to; n++) out += `<button data-upto="${n}" class="${seen.has(n) ? 'on' : aired && n > aired ? 'soon' : n === next ? 'upnext' : ''}" aria-label="${t('Серія')} ${n}${seen.has(n) ? t(', переглянуто') : ''}">${n}</button>`;
  return `<div class="eps">${out}</div>${last > MANY ? `<button class="link" data-open="eps">${open.eps ? t('Згорнути') : t('Показати всі ({n})', { n: last })}</button>` : ''}`;
}

function orderHtml(it) {
  const list = it.meta?.order || [];
  if (list.length < 2) return '';
  const origin = new URL(it.url).origin;
  return `<section><h2>${t('Порядок перегляду франшизи')}</h2><ol class="order">${list.map(o => {
    const url = `${origin}/catalog/item/${o.url}`, me = slugOf(it) === o.url, known = app.items.find(x => x.status !== 'deleted' && normUrl(x.url) === normUrl(url));
    const text = `<b>${esc(o.title || o.url)}</b><small>${[o.type, me ? t('ця сторінка') : known ? STATUSES[known.status] : ''].filter(Boolean).map(esc).join(', ')}</small>`;
    return `<li>${me ? `<span class="what">${text}</span>` : `<a class="what" href="${titleHref(known || { url })}">${text}</a>${known ? '' : planBtn(url, o.title)}`}</li>`;
  }).join('')}</ol></section>`;
}

export function paintTitle() {
  const box = $('title'), it = item();
  if (box.contains(document.activeElement) && document.activeElement.matches('textarea, input')) return;      // being written in
  const top = `<div class="wtop"><button data-back aria-label="${t('Назад')}">${BACK}</button></div>`;
  let html;
  if (!it) html = top + (failed ? `<div class="empty"><p>${navigator.onLine ? t('YummyAnime не відповідає.') : t('Немає інтернету.')}</p><button data-reload>${t('Ще раз')}</button></div>` : '<div class="cover ghost"></div>');
  else {
    const m = it.meta || {}, del = it.status === 'deleted', n = nextOf(it), here = slugOf(it), listed = it !== guest && !del;
    const left = it.total ? Math.max(0, it.total - it.watched.length) : 0, fresh = del ? 0 : newEpisodes(it);
    const facts = [m.status === 'ongoing' ? t('онгоінг') : m.status === 'announcement' ? t('анонс') : '', m.type, m.year, !listed && it.total ? `${it.total} ${plural(it.total, 'episodes')}` : ''].filter(Boolean).join(', ');
    const more = [left ? t('лишилось {n}', { n: left }) + (m.epDuration ? `, ≈ ${hoursText(left * m.epDuration)}` : '') : '',
      m.status === 'ongoing' ? `${t('вийшло')} ${m.aired}${m.nextDate > Date.now() ? `${t(', наступна')} ${untilText(m.nextDate)}` : ''}` : ''].filter(Boolean).join('; ');
    const row = (what, text, cls = '') => `<button data-do="${what}" class="${cls}">${text}${CHEV}</button>`;
    html = `<div class="cover">${it.poster ? `<img class="bg" src="${esc(it.poster)}" alt="">` : ''}${top}
        <div class="about">${posterHtml(it)}<div><h1>${esc(it.title)}</h1><p>${esc(facts)}${m.rating ? ` <b>★ ${(+m.rating).toFixed(2)}</b>` : ''}</p>${m.genres?.length ? `<p>${m.genres.map(esc).join(', ')}</p>` : ''}</div></div>
        <div class="two">${del ? `<button class="go" data-do="restore">${t('Повернути зі «Видалених»')}</button>`
          : m.status === 'announcement' ? `<span class="soonest">${t('ще не вийшло')}</span>`
          : `<a class="go" ${goAttrs(it)}>${here ? PLAY : ''}${n && it.watched.length ? t('Серія {n}', { n }) : t('Дивитися')}${here ? '' : OUT}</a>`}
          ${listed ? `<button class="fav" data-do="fav" aria-pressed="${!!it.fav}" aria-label="${t('Улюблене')}">${HEART}</button>` : ''}</div></div>
      ${del ? '' : `<section><h2>${listed ? t('Список') : t('Додати в список')}</h2><div class="pick">${Object.entries(STATUSES).map(([k, v]) => `<button data-status="${k}" aria-pressed="${k === it.status}">${v}</button>`).join('')}</div></section>`}
      ${listed ? `<section><h2>${esc(progressText(it))}${fresh ? ` <em>+${fresh} ${fresh === 1 ? t('нова серія') : t('нових')}</em>` : ''}</h2>${more ? `<p>${esc(more)}</p>` : ''}
        ${epsHtml(it)}<p class="tip">${t('Дотик до номера позначає все до цієї серії.')}</p>
        ${m.count ? '' : `<label class="total">${t('усього серій')} <input data-f="total" type="number" inputmode="numeric" min="0" max="5000" value="${it.total || ''}" placeholder="?"></label>`}</section>` : ''}
      ${listed && (['done', 'dropped'].includes(it.status) || it.myRating) ? `<section><h2>${t('Моя оцінка')}${it.myRating ? ` <em>${+it.myRating}/10</em>` : ''}</h2>
        <div class="stars">${Array.from({ length: 10 }, (_, k) => `<button data-rate="${k + 1}" class="${k < it.myRating ? 'on' : ''}" aria-pressed="${it.myRating === k + 1}">${k + 1}</button>`).join('')}</div>
        <textarea data-f="review" rows="3" aria-label="${t('Моя оцінка')}" placeholder="${t('Що сподобалось чи ні, кому порадити')}">${esc(it.review || '')}</textarea></section>` : ''}
      ${m.description ? `<section><h2>${t('Опис')}</h2><p class="desc ${open.desc ? 'all' : ''}">${esc(m.description)}</p><button class="link" data-open="desc">${open.desc ? t('Згорнути') : t('Показати все')}</button></section>` : ''}
      ${orderHtml(it)}
      ${listed ? `<section><h2>${t('Нотатка')}</h2><textarea data-f="note" rows="2" aria-label="${t('Нотатка')}" placeholder="${t('На чому зупинився, хто порадив, яка озвучка')}">${esc(it.note || '')}</textarea></section>` : ''}
      <section class="acts-list">${del ? '' : row('recommend', t('Порадити другу')) + row('share', t('У спільний список'))}
        <a href="${/^https?:/.test(it.lastUrl || it.url) ? esc(it.lastUrl || it.url) : '#'}" target="_blank" rel="noopener">${t('Сторінка на сайті')}${OUT}</a>
        ${listed ? row('rename', t('Перейменувати')) + row('adult', it.adult ? t('Прибрати позначку 18+') : t('Позначити як 18+')) + row('delete', t('Видалити'), 'bad') : ''}</section>`;
  }
  if (box.dataset.now !== html) { const y = box.scrollTop; box.innerHTML = html; box.dataset.now = html; box.scrollTop = y; }
  const desc = box.querySelector('.desc');
  if (desc && !open.desc) box.querySelector('[data-open="desc"]').hidden = desc.scrollHeight <= desc.clientHeight + 1;
}

// ---------- actions ----------

const DO = {
  fav: it => change(it.id, { fav: !it.fav }, it.fav ? t('Прибрано з улюбленого') : t('Додано в улюблене')),
  restore: it => act(it.id, { status: it.prevStatus && it.prevStatus !== 'deleted' ? it.prevStatus : 'watching' }, { type: 'restore' }, t('Повернуто зі «Видалених»')),
  recommend, share,
  async rename(it) {
    const d = await sheet(t('Перейменувати'), `<input id="newName" maxlength="200" aria-label="${t('Назва')}" value="${esc(it.title)}">`, t('Зберегти'));
    const v = d?.querySelector('input').value.trim();
    if (v && v !== it.title) change(it.id, { title: v }, t('Перейменовано'));
  },
  adult(it) {
    const on = !it.adult;
    act(it.id, { adultMark: on, adult: on }, { type: 'update', patch: { adultMark: on } }, on ? t('Позначено 18+. Такі тайтли показує перемикач у профілі.') : t('Позначку 18+ прибрано'));
  },
  delete(it) { act(it.id, { status: 'deleted' }, { type: 'delete' }, t('Перенесено у «Видалені»')); back(true); }
};

document.addEventListener('click', async e => {
  const b = e.target.closest('#title button');
  if (!b) return;
  const d = b.dataset, it = item();
  if ('back' in d) return back();
  if ('reload' in d) { failed = false; paint(); return load(++visit); }
  if (!it) return;
  if (d.do) DO[d.do](it);
  else if (d.open) { open[d.open] = !open[d.open]; paintTitle(); }
  else if (d.rate) { const v = +d.rate === it.myRating ? 0 : +d.rate; change(it.id, { myRating: v }, v ? `${t('Моя оцінка:')} ${v}/10` : t('Оцінку прибрано')); }
  else if (d.status && it === guest) {
    b.disabled = true;
    try { await addTitle(it.url, it.title, d.status); say(t('Додано: {list}', { list: STATUSES[d.status] })); } catch (x) { b.disabled = false; say(x.message); }
  } else if (d.status) { if (d.status !== it.status) change(it.id, { status: d.status }, `${it.title}: ${STATUSES[d.status]}`); }
  else if (d.upto) {
    const n = +d.upto, max = Math.max(0, ...it.watched);
    setSeen(it.id, n === max ? it.watched.filter(x => x !== n) : Array.from({ length: n }, (_, i) => i + 1), n);
  }
});
document.addEventListener('change', e => {
  const f = e.target.closest('#title [data-f]'), it = f && item();
  if (!it || it === guest) return;
  change(it.id, { [f.dataset.f]: f.dataset.f === 'total' ? Math.max(0, +f.value || 0) : f.value });
});
