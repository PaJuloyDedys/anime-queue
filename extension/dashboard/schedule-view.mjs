// Weekly release schedule (2.10): the "Watching" ongoings placed on the weekday and time of their
// next episode (YummyAnime gives only the next date; ongoings air weekly, so the slot repeats).
// A strip on the Overview and the full "Schedule" page.
import { esc, newEpisodes, dayKey } from '../shared/store.mjs';
import { t, locale } from '../shared/i18n.mjs';
import { D } from './ctx.mjs';

const WEEK_MS = 7 * 864e5;

// Monday 00:00 of the week that contains d.
function weekStart(d = new Date()) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
}

// [{ it, at (Date this week), ep, aired (already out this week) }] per weekday Mon..Sun, plus undated.
export function weekSlots(items, now = new Date()) {
  const start = weekStart(now).getTime();
  const days = Array.from({ length: 7 }, () => []);
  const undated = [];
  for (const it of items) {
    if (it.status !== 'watching' || it.meta?.status !== 'ongoing') continue;
    const next = it.meta.nextDate;
    if (!next) { undated.push(it); continue; }
    // Move the known date into this week (same weekday and time).
    let at = next;
    while (at >= start + WEEK_MS) at -= WEEK_MS;
    while (at < start) at += WEEK_MS;
    const d = new Date(at), idx = (d.getDay() + 6) % 7;
    const out = at <= now.getTime();
    // Episode in the slot: the upcoming one; once this week's slot has passed, the one that came out
    // (if the metadata already moved on to next week) or the one that just aired (not refreshed yet).
    const aired = it.meta.aired || 0;
    const ep = out && next > now.getTime() ? aired : aired + 1;
    days[idx].push({ it, at: d, ep, out });
  }
  for (const list of days) list.sort((a, b) => a.at - b.at);
  return { start: new Date(start), days, undated };
}

const thumb = it => it.poster
  ? `<img src="${esc(it.poster)}" alt="" loading="lazy">`
  : `<div class="poster">${esc((it.title || '?')[0].toUpperCase())}</div>`;
const hhmm = d => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const dayName = (d, style = 'short') => d.toLocaleDateString(locale(), { weekday: style });

function slotHtml({ it, at, ep, out }, big) {
  const fresh = newEpisodes(it) > 0;
  return `<div class="slot${out ? ' out' : ''}${fresh ? ' fresh' : ''}" data-id="${esc(it.id)}" tabindex="0" title="${esc(it.title)}">
    ${thumb(it)}
    <div class="si">${big ? `<b>${esc(it.title)}</b>` : ''}
      <span class="tm">${hhmm(at)}</span>
      <span class="ep">${fresh ? t('нова!') : t('сер. {n}', { n: ep })}</span></div></div>`;
}

function gridHtml(week, { big = false, max = 99 } = {}) {
  const today = dayKey();
  return `<div class="week${big ? ' big' : ''}">${week.days.map((list, i) => {
    const d = new Date(week.start); d.setDate(d.getDate() + i);
    const isToday = dayKey(d) === today;
    const shown = list.slice(0, max), more = list.length - shown.length;
    return `<div class="day${isToday ? ' today' : ''}${list.length ? '' : ' empty'}">
      <div class="dh"><b>${esc(dayName(d, big ? 'long' : 'short'))}</b><span>${d.getDate()}</span></div>
      ${shown.map(s => slotHtml(s, big)).join('')}
      ${more > 0 ? `<button class="quiet more" data-go="schedule">+${more}</button>` : ''}
    </div>`;
  }).join('')}</div>`;
}

// Overview strip: compact week; returns false when there is nothing to show.
export function scheduleStripInto(section, items) {
  const week = weekSlots(items);
  if (!week.days.some(d => d.length)) return false;
  const wrap = document.createElement('div');
  wrap.innerHTML = gridHtml(week, { max: 3 });
  section.append(wrap.firstElementChild);
  section.querySelectorAll('[data-go]').forEach(b => { b.onclick = e => { e.stopPropagation(); D.go('schedule'); }; });
  return true;
}

export function renderSchedule(box, items) {
  const week = weekSlots(items);
  const total = week.days.reduce((s, d) => s + d.length, 0);
  if (!total && !week.undated.length) {
    box.innerHTML = `<div class="empty">${t('Тут буде розклад онгоінгів із «Дивлюсь».')}<br>${t('Коли в «Дивлюсь» з’явиться тайтл, що ще виходить, його серії стануть у календар.')}</div>`;
    return;
  }
  const end = new Date(week.start); end.setDate(end.getDate() + 6);
  const range = `${week.start.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}`;
  box.innerHTML = `<section class="block"><h2>${t('Цей тиждень')} <small>${esc(range)}</small></h2>${gridHtml(week, { big: true })}</section>
    ${week.undated.length ? `<section class="block"><h2>${t('Дата наступної серії невідома')} <small>${week.undated.length}</small></h2>
      <div class="undated">${week.undated.map(it => `<div class="slot" data-id="${esc(it.id)}" tabindex="0">${thumb(it)}<div class="si"><b>${esc(it.title)}</b>
        <span class="ep">${t('вийшло')} ${it.meta.aired || 0}${it.meta.count ? ` ${t('з')} ${it.meta.count}` : ''}</span></div></div>`).join('')}</div></section>` : ''}
    <p class="lead muted">${t('Час — твій місцевий. YummyAnime знає тільки дату наступної серії, тому день і час повторюються щотижня; після виходу серії розклад оновиться сам.')}</p>`;
}

export const scheduleCount = items => items.filter(i => i.status === 'watching' && i.meta?.status === 'ongoing').length;
