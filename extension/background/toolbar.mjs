// Toolbar icon: count pill, +1 flash, notification dot.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import { tintOf } from '../shared/theme.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';

// Toolbar icon: the number of titles in "Watching" is printed on the ticket (no badge),
// a green "+1" shows for two seconds after a title is added, and a bell appears for notifications.
export const icon = { count: 0, flash: false, bell: false, dot: false };
export let iconKey = '';

export async function refreshIcon({ animate = false } = {}) {
  try {
    Object.assign(icon, await Notes.bellState());
    const label = icon.flash ? '+1' : icon.count ? String(icon.count) : null;
    const { settings } = await getState();
    const deco = settings.seasonIcon === false ? null : tintOf(settings);
    const opts = { label, labelColor: icon.flash ? '#1f9d55' : '#e8484d', bell: icon.bell, dot: icon.dot, deco };
    const key = JSON.stringify(opts);
    if (animate && icon.bell) {
      for (const a of [0.45, -0.45, 0.32, -0.32, 0.18, -0.18]) {
        await setToolbarIcon({ ...opts, angle: a });
        await new Promise(r => setTimeout(r, 110));
      }
    } else if (key === iconKey) return;
    iconKey = key; icon.deco = deco;
    await setToolbarIcon(opts);
    chrome.action.setBadgeText({ text: '' });
  } catch (e) { console.warn('icon', e); }
}

export function flashAdded() {
  icon.flash = true;
  refreshIcon();
  setTimeout(() => { icon.flash = false; refreshIcon(); }, 2000);
}

export function updateBadge(items) {
  const watching = items.filter(i => i.status === 'watching');
  const fresh = watching.filter(i => newEpisodes(i) > 0).length;
  icon.count = watching.length;
  chrome.action.setTitle({
    title: t('Tsuzuki: дивлюсь {n}', { n: watching.length }) + (fresh ? t(', нові серії в {n}', { n: fresh }) : '')
  });
  refreshIcon();
}



export async function previewBell() {
  const label = icon.count ? String(icon.count) : null;
  for (const a of [0.45, -0.45, 0.32, -0.32, 0.18, -0.18, 0]) {
    await setToolbarIcon({ label, bell: true, dot: true, angle: a, deco: icon.deco });
    await new Promise(r => setTimeout(r, 110));
  }
  await new Promise(r => setTimeout(r, 1200));
  iconKey = ''; refreshIcon();
}
