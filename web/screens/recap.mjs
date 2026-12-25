// The year in review: the extension's own story (dashboard/recap-view.mjs) as a screen of the site, December and January.
import { FIRST_YEAR, openRecap, recapData, recapYear } from '../ext/dashboard/recap-view.mjs';
import { t } from '../ext/shared/i18n.mjs';
import { app, back } from '../app.mjs';
import { pref } from './profile.mjs';

const mine = () => app.items.filter(i => !i.adult || pref('adult'));
// The year to show, or 0: out of season, switched off in the extension's settings, or nothing watched.
export function recapReady() {
  const y = recapYear();
  return y >= FIRST_YEAR && app.settings?.recap !== false && recapData(mine(), y).eps ? y : 0;
}
export const recapName = y => t('Підсумки {y}', { y });

let fresh = false;       // opened once per visit: a repaint after a sync must not start it again
export function recapScreen() { fresh = true; return '<main></main>'; }
export function paintRecap() {
  if (!fresh) return;
  fresh = false;
  openRecap(mine(), recapYear(), { motion: !matchMedia('(prefers-reduced-motion: reduce)').matches });
}

addEventListener('hashchange', () => { if (location.hash !== '#year') document.querySelector('.recap .rc-close')?.onclick(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && location.hash === '#year') back(); });
document.addEventListener('click', e => { if (e.target.closest?.('.rc-close') && location.hash === '#year') back(); });
// A phone saves or sends a picture from its own "Share" window; without one the extension's download works.
document.addEventListener('click', e => {
  if (!e.target.closest?.('[data-rc="save"]') || !navigator.canShare) return;
  const name = `tsuzuki-${recapYear()}.png`;
  if (!navigator.canShare({ files: [new File([''], name, { type: 'image/png' })] })) return;
  e.stopPropagation();
  document.querySelector('.rc-card').toBlob(b => navigator.share({ files: [new File([b], name, { type: 'image/png' })] }).catch(() => {}));
}, true);
