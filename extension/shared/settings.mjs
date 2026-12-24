// Settings: validation, and which copy wins when they are synced with the account (3.3).
import { DEFAULT_SETTINGS } from './store.mjs';

// Stays on the device: a birthday is nobody's business but the user's.
const LOCAL_ONLY = ['birthday'];

export function normalizeSettings(next) {
  next = { ...next };
  next.staleDays = Math.max(1, Math.min(365, Number(next.staleDays) || 14));
  if (!Array.isArray(next.customSites)) next.customSites = [];
  if (!Array.isArray(next.adultSites)) next.adultSites = [];
  next.adultSites = next.adultSites.filter(h => next.customSites.includes(h));
  next.adult = !!next.adult;
  if (!['auto', 'classic', 'yummy', 'violet', 'custom'].includes(next.theme)) next.theme = 'auto';
  if (!['system', 'light', 'dark'].includes(next.mode)) next.mode = 'system';
  if (!['auto', 'winter', 'spring', 'summer', 'autumn', 'off'].includes(next.season)) next.season = 'auto';
  if (!['en', 'uk', 'ru'].includes(next.lang)) next.lang = 'en';
  next.motion = next.motion !== false;
  next.holidays = next.holidays !== false;
  next.recap = next.recap !== false;
  next.watchIn = next.watchIn === 'site' ? 'site' : 'tsuzuki';
  if (next.custom) {
    const c = next.custom;
    next.custom = {
      accent: /^#[0-9a-f]{6}$/i.test(c.accent || '') ? c.accent.toLowerCase() : '#d9363e',
      bg: c.bg === 'tinted' ? 'tinted' : 'plain', side: c.side === 'light' ? 'light' : 'dark', yummy: c.yummy !== false
    };
  }
  next.seasonIcon = next.seasonIcon !== false;
  next.notifyRooms = next.notifyRooms !== false;
  if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(next.birthday || '')) next.birthday = '';
  return next;
}

export function forAccount(settings) {
  const out = { ...settings };
  for (const k of LOCAL_ONLY) delete out[k];
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isDefault = (k, v) => v === undefined || same(v, DEFAULT_SETTINGS[k]);

// What to do on a sync. local: this browser's settings; meta: { owner, at } - whose they are and when
// they last changed here; remote: the account's row { data, updated_at } or null; me: the user's id.
// Returns { settings?, push?, meta }: settings to save here, settings to send, the new meta.
export function planSettings(local, meta, remote, me, now = Date.now()) {
  const keep = Object.fromEntries(LOCAL_ONLY.map(k => [k, local[k]]));
  const take = () => ({ settings: normalizeSettings({ ...DEFAULT_SETTINGS, ...remote.data, ...keep }), meta: { owner: me, at: remote.updated_at } });

  // First sync of this browser: nothing the user set up may be lost on either side,
  // so sites are joined and anything changed here from the default stays.
  if (!meta?.owner) {
    const r = remote?.data || {};
    const next = { ...DEFAULT_SETTINGS, ...r };
    for (const [k, v] of Object.entries(local)) if (!isDefault(k, v)) next[k] = v;
    const list = k => [...new Set([...(Array.isArray(r[k]) ? r[k] : []), ...(local[k] || [])])];
    next.customSites = list('customSites');
    next.adultSites = list('adultSites');
    const settings = normalizeSettings({ ...next, ...keep }), out = forAccount(settings);
    if (remote && same(out, forAccount(normalizeSettings({ ...DEFAULT_SETTINGS, ...r })))) return { settings, meta: { owner: me, at: remote.updated_at } };
    if (!remote && Object.entries(out).every(([k, v]) => isDefault(k, v))) return { meta: { owner: '', at: 0 } };
    return { settings, push: out, meta: { owner: me, at: Math.max(now, (remote?.updated_at || 0) + 1) } };
  }
  // Another account was here before: its settings are not this account's.
  if (meta.owner !== me) return remote ? take() : { meta: { owner: me, at: 0 } };
  if (remote && remote.updated_at > meta.at) return take();
  if (meta.at > (remote?.updated_at || 0)) return { push: forAccount(local), meta };
  return { meta };
}
