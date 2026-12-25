// Schedule: this week's episodes of the ongoing titles in Watching, by the extension's rules.
import { dayKey, newEpisodes } from '../ext/shared/store.mjs';
import { t, locale } from '../ext/shared/i18n.mjs';
import { weekSlots } from '../ext/dashboard/schedule-view.mjs';
import { app } from '../app.mjs';
import { rowHtml } from '../items.mjs';

export const scheduleScreen = () => `<header><h1>${t('Розклад')}</h1></header><main id="schedule"></main>`;

const time = d => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const slot = ({ it, at, ep, out }) => rowHtml(it, { lead: `<time>${time(at)}</time>`, only: ep, line: newEpisodes(it) ? '' : out ? t('Серія {n} вийшла', { n: ep }) : t('Серія {n}', { n: ep }) });

export function paintSchedule() {
  const box = document.getElementById('schedule');
  const { start, days, undated } = weekSlots(app.items.filter(i => !i.adult)), today = dayKey();
  // Today first, then the rest of the week, then the days that have passed.
  const list = days.map((slots, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return { d, key: dayKey(d), slots }; });
  const name = ({ d, key }) => {
    const day = d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
    return key === today ? `${t('Сьогодні')} <small>${day}</small>` : day[0].toUpperCase() + day.slice(1);
  };
  const part = x => `<section class="${x.key === today ? 'today' : ''}"><h2>${name(x)}</h2>${x.slots.length ? `<ul class="rows">${x.slots.map(slot).join('')}</ul>` : `<p class="none">${t('Сьогодні серій немає.')}</p>`}</section>`;
  const coming = list.filter(x => x.key === today || (x.key > today && x.slots.length)), past = list.filter(x => x.key < today && x.slots.length).reverse();
  const html = !days.some(d => d.length) && !undated.length
    ? `<div class="empty"><p>${t('Тут буде розклад онгоінгів із «Дивлюсь».')}</p><a class="go" href="#search">${t('Знайти аніме')}</a></div>`
    : coming.map(part).join('') + (past.length ? `<h2 class="big">${t('Раніше цього тижня')}</h2>${past.map(part).join('')}` : '')
      + (undated.length ? `<section><h2>${t('Дата наступної серії невідома')}</h2><ul class="rows">${undated.map(i => rowHtml(i)).join('')}</ul></section>` : '')
      + `<p class="tip">${t('Час місцевий. YummyAnime знає лише дату наступної серії, тому дні можуть зсуватися.')}</p>`;
  if (box.dataset.now !== html) { box.innerHTML = html; box.dataset.now = html; }
}
