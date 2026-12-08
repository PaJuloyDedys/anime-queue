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
  { name: 'Shikimori', host: /(^|\.)shikimori\.(one|me|io)$/i, title: /^\/animes\/[^/]+/ },
  // 18+ sites: titles from them are marked `adult` (own 18+ section when enabled in Settings).
  // HentaiHub moves between numbered subdomains (v2., v4., …): normUrl ignores the prefix.
  { name: 'HentaiHub', adult: true, host: /(^|\.)hentai-hub\.[a-z]{2,}$/i, title: /^\/hentai\/\d+-[^/]+/i },
  // HentaiLib (Lib family): /ru/manga/<id>--slug, /ru/anime/<id>--slug, old /<slug>.
  { name: 'HentaiLib', adult: true, host: /(^|\.)hentailib\.(me|org|net)$/i,
    title: /^\/(?:[a-z]{2}\/)?(?:manga|anime|book|hentai)\/[^/?#]+|^\/(?!ru\/?$|en\/?$|[a-z]{2}\/?$|manga-list|catalog|user|news|forum|faq|top|search)[a-z0-9][\w-]*\/?$/i }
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
  '*://*.crunchyroll.com/*', '*://*.shikimori.one/*', '*://*.shikimori.me/*', '*://*.shikimori.io/*',
  '*://*.hentai-hub.net/*', '*://*.hentailib.me/*', '*://*.hentailib.org/*'
];

function parse(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch { return null; }
}

// "https://www.Site.com/anime/1" -> "site.com"; '' when it isn't a plausible domain.
export function normalizeHost(input) {
  const h = String(input || '').trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
  return /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(h) ? h : '';
}

// Custom sites from settings: plain domains.
export function customHosts(settings) {
  return (settings?.customSites || []).map(normalizeHost).filter(Boolean);
}

// What the extension can do on a site, for the settings helper.
//  full    - YummyAnime: auto-add, episode tracking, posters and episode data, notifications
//  builtin - a known anime site: auto-add when a title page is closed, no episode tracking
//  custom  - added by the user: any page except the home page counts as a title
//  unknown - not handled yet (can be added)
export function checkSite(input, settings) {
  const host = normalizeHost(input);
  if (!host) return { status: 'invalid', host: '' };
  const known = ANIME_SITES.find(s => s.host.test(host));
  if (known) return { status: known.name === 'YummyAnime' ? 'full' : 'builtin', host, name: known.name, adult: !!known.adult };
  const custom = customHosts(settings).find(h => host === h || host.endsWith('.' + h));
  if (custom) return { status: 'custom', host: custom, name: custom, adult: adultHosts(settings).includes(custom) };
  return { status: 'unknown', host };
}

export function siteOf(url, settings) {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  const known = ANIME_SITES.find(s => s.host.test(host));
  if (known) return known;
  const custom = customHosts(settings).find(h => host === h || host.endsWith('.' + h));
  return custom ? { name: custom, custom: true, adult: adultHosts(settings).includes(custom) } : null;
}

// Custom domains the user marked as 18+.
export function adultHosts(settings) {
  return (settings?.adultSites || []).map(normalizeHost).filter(Boolean);
}

// Is this title 18+? (by its site: built-in adult sites or custom domains marked 18+)
export const isAdultUrl = (url, settings) => !!siteOf(url, settings)?.adult;

export const isAnimeUrl = (url, settings) => !!siteOf(url, settings);

// A single title page (not home, catalog or profile).
export function isTitleUrl(url, settings) {
  const s = siteOf(url, settings);
  if (!s) return false;
  const path = parse(url).pathname;
  if (s.custom) return path.replace(/\/+$/, '').length > 0;
  return s.title.test(path);
}
