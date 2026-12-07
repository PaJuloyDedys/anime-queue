// Anime site pool. The extension only reacts to tabs on these sites (plus domains added in dashboard settings).
// host: regex for the hostname; title: regex for the path of a single title page.
// Only title pages are auto-added to the list when their tab is closed.
export const YUMMY_HOST = /(^|\.)yummy-?ani(-?me)?\.[a-z]{2,}$/i;

export const ANIME_SITES = [
  // YummyAnime moves between domains (yummyani.me, yummy-ani.me, yummyanime.tv, …): match them all.
  { name: 'YummyAnime', host: YUMMY_HOST, title: /^\/catalog\/item\/[^/]+/ },
  { name: 'AnimeGO', host: /(^|\.)animego\.(org|me|online|club)$/i, title: /^\/anime\/[^/]+/ },
  { name: 'AniLibria', host: /(^|\.)(anilibria\.(tv|top)|aniliberty\.top)$/i, title: /\/release\/[^/]+/ },
  { name: 'Jut.su', host: /(^|\.)jut\.su$/i, title: /^\/(?!anime\/?$|news|user|forum|feedback)[a-z0-9-]+\/?/i },
  { name: 'AnimeVost', host: /(^|\.)animevost\.(org|am)$/i, title: /^\/tip\// },
  { name: 'Anime365', host: /(^|\.)(smotret-anime\.(com|online|app)|anime365\.ru)$/i, title: /^\/catalog\/[^/]+/ },
  { name: 'HiAnime', host: /(^|\.)hianime\.(to|nz|sx)$/i, title: /^\/(watch\/)?[a-z0-9-]+-\d+/i },
  { name: 'Crunchyroll', host: /(^|\.)crunchyroll\.com$/i, title: /\/(series|watch)\// },
  { name: 'Shikimori', host: /(^|\.)shikimori\.(one|me|io)$/i, title: /^\/animes\/[^/]+/ }
];

// The same sites as Chrome match patterns (used by the context menu).
export const ANIME_MATCHES = [
  '*://*.yummyani.me/*', '*://*.yummy-ani.me/*', '*://*.yummyanime.me/*', '*://*.yummy-anime.me/*',
  '*://*.yummyanime.tv/*', '*://*.yummyani.tv/*', '*://*.yummy-anime.ru/*', '*://*.yummyanime.ru/*',
  '*://*.animego.org/*', '*://*.animego.me/*', '*://*.animego.online/*', '*://*.animego.club/*',
  '*://*.anilibria.tv/*', '*://*.anilibria.top/*', '*://*.aniliberty.top/*',
  '*://*.jut.su/*', '*://*.animevost.org/*', '*://*.animevost.am/*',
  '*://*.smotret-anime.com/*', '*://*.smotret-anime.online/*', '*://*.smotret-anime.app/*', '*://*.anime365.ru/*',
  '*://*.hianime.to/*', '*://*.hianime.nz/*', '*://*.hianime.sx/*',
  '*://*.crunchyroll.com/*', '*://*.shikimori.one/*', '*://*.shikimori.me/*', '*://*.shikimori.io/*'
];

function parse(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch { return null; }
}

// Custom sites from settings: plain domains, one per line.
function customHosts(settings) {
  return (settings?.customSites || [])
    .map(s => String(s).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''))
    .filter(Boolean);
}

export function siteOf(url, settings) {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  const known = ANIME_SITES.find(s => s.host.test(host));
  if (known) return known;
  const custom = customHosts(settings).find(h => host === h || host.endsWith('.' + h));
  return custom ? { name: custom, custom: true } : null;
}

export const isAnimeUrl = (url, settings) => !!siteOf(url, settings);

// A single title page (not home, catalog or profile).
export function isTitleUrl(url, settings) {
  const s = siteOf(url, settings);
  if (!s) return false;
  const path = parse(url).pathname;
  if (s.custom) return path.replace(/\/+$/, '').length > 0;
  return s.title.test(path);
}
