// Theme, colour mode, seasonal decoration and motion preferences.
import { hostOf } from './store.js';
import { t } from './i18n.js';
import { drawIcon } from '../background/icon.js';

export const THEMES = {
  auto: t('Авто'),      // YummyAnime unless most titles come from other sites
  classic: t('Класична'),
  yummy: 'YummyAnime',
  violet: t('Фіолетова')
};
export const MODES = { system: t('Як у системі'), light: t('Світлий'), dark: t('Темний') };
export const SEASONS = { auto: t('Авто за датою'), winter: t('Зима'), spring: t('Весна'), summer: t('Літо'), autumn: t('Осінь'), off: t('Вимкнено') };
export const SEASON_NAMES = { winter: t('зима'), spring: t('весна'), summer: t('літо'), autumn: t('осінь') };

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// "Auto" picks the theme of the site most of your titles come from.
export function resolveTheme(settings, items = []) {
  if (settings.theme && settings.theme !== 'auto') return settings.theme;
  // YummyAnime unless most titles come from other sites
  const live = items.filter(i => i.status !== 'deleted');
  const yummy = live.filter(i => /yummy-?ani/i.test(hostOf(i.url))).length;
  return !live.length || yummy >= live.length / 2 ? 'yummy' : 'classic';
}

export function seasonOf(date = new Date()) {
  const m = date.getMonth();
  if (m === 11 || m <= 1) return 'winter';
  if (m <= 4) return 'spring';
  if (m <= 7) return 'summer';
  return 'autumn';
}

// Holidays (on by default, settings.holidays): New Year, Valentine's, Halloween, the user's birthday.
export function holidayOf(settings = {}, date = new Date()) {
  if (settings.holidays === false) return null;
  const mm = String(date.getMonth() + 1).padStart(2, '0'), dd = String(date.getDate()).padStart(2, '0');
  if (settings.birthday && settings.birthday === `${mm}-${dd}`) return 'birthday';
  const md = (date.getMonth() + 1) * 100 + date.getDate();
  if (md >= 1220 || md <= 107) return 'newyear';
  if (md >= 212 && md <= 215) return 'valentine';
  if (md >= 1025 && md <= 1101) return 'halloween';
  return null;
}
export const HOLIDAY_NAMES = { newyear: t('Новий рік'), valentine: t('День закоханих'), halloween: t('Гелловін'), birthday: t('День народження') };

// The season (or holiday) that tints accents and decorates the icon. Independent of motion.
export function tintOf(settings = {}) {
  const h = holidayOf(settings);
  if (h) return h;
  if (settings.season === 'off') return null;
  return !settings.season || settings.season === 'auto' ? seasonOf() : settings.season;
}

// The brand ticket in the sidebar / popup header: same drawing (and seasonal mark) as the toolbar icon.
let brandDeco;
export function paintBrand(deco) {
  if (deco === brandDeco || typeof document === 'undefined') return;
  const imgs = document.querySelectorAll('.wordmark img');
  if (!imgs.length) return;
  brandDeco = deco;
  const c = document.createElement('canvas'); c.width = c.height = 48;
  drawIcon(c.getContext('2d'), 48, { deco });
  const url = c.toDataURL();
  imgs.forEach(i => { i.src = url; });
}

// Falling particles: the season's, or a holiday's own (snow for New Year).
export function resolveSeason(settings) {
  if (settings.motion === false || reducedMotion()) return null;
  const h = holidayOf(settings);
  if (h) return { newyear: 'winter', valentine: 'hearts', halloween: 'spooky', birthday: 'confetti' }[h];
  if (settings.season === 'off') return null;
  return !settings.season || settings.season === 'auto' ? seasonOf() : settings.season;
}

export function applyTheme(settings, items) {
  const r = document.documentElement;
  r.dataset.theme = resolveTheme(settings, items);
  r.dataset.mode = settings.mode || 'system';
  r.dataset.motion = settings.motion === false ? 'off' : 'on';
  r.dataset.season = tintOf(settings) || '';
  r.dataset.holiday = holidayOf(settings) || '';
  paintBrand(settings.seasonIcon === false ? null : r.dataset.season);
  try { localStorage.setItem('aq-theme', JSON.stringify({ theme: r.dataset.theme, mode: r.dataset.mode, motion: r.dataset.motion, season: r.dataset.season, holiday: r.dataset.holiday })); } catch {}
}

// ---------- seasonal particles (drawn behind the content) ----------

let canvas = null, raf = 0, active = null, parts = [];

const SHAPES = {
  winter: () => ({ r: 1.2 + Math.random() * 2.4, vy: .25 + Math.random() * .55, vx: 0, sway: Math.random() * 6.28, alpha: .35 + Math.random() * .45 }),
  spring: () => ({ r: 3 + Math.random() * 3, vy: .35 + Math.random() * .5, vx: .25 + Math.random() * .35, sway: Math.random() * 6.28, rot: Math.random() * 6.28, spin: (Math.random() - .5) * .03, alpha: .55 + Math.random() * .35 }),
  summer: () => ({ r: 1.4 + Math.random() * 1.8, vy: (Math.random() - .5) * .25, vx: (Math.random() - .5) * .25, sway: Math.random() * 6.28, pulse: Math.random() * 6.28, alpha: 0 }),
  hearts: () => ({ r: 4 + Math.random() * 4, vy: .3 + Math.random() * .45, vx: (Math.random() - .5) * .3, sway: Math.random() * 6.28, rot: (Math.random() - .5) * .6, spin: 0, alpha: .5 + Math.random() * .4 }),
  confetti: () => ({ r: 2.5 + Math.random() * 2.5, vy: .6 + Math.random() * .8, vx: (Math.random() - .5) * .6, sway: Math.random() * 6.28, rot: Math.random() * 6.28, spin: (Math.random() - .5) * .12, alpha: .85, hue: Math.floor(Math.random() * 360) }),
  spooky: () => ({ r: 2.5 + Math.random() * 2.5, vy: .35 + Math.random() * .5, vx: (Math.random() - .5) * .4, sway: Math.random() * 6.28, rot: Math.random() * 6.28, spin: (Math.random() - .5) * .08, alpha: .75, hue: Math.random() < .6 ? 28 : 275 }),
  autumn: () => ({ r: 4 + Math.random() * 3.5, vy: .4 + Math.random() * .6, vx: (Math.random() - .3) * .5, sway: Math.random() * 6.28, rot: Math.random() * 6.28, spin: (Math.random() - .5) * .04, alpha: .6 + Math.random() * .3, hue: [22, 32, 8, 42][Math.floor(Math.random() * 4)] })
};

function spawn(season, w, h, anywhere) {
  const p = SHAPES[season]();
  p.x = Math.random() * w;
  p.y = anywhere || season === 'summer' ? Math.random() * h : -12;
  return p;
}

function draw(ctx, season, p, rgb) {
  ctx.save();
  if (season === 'winter') {
    ctx.fillStyle = `rgba(${rgb}, ${p.alpha})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
  } else if (season === 'spring') {
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.fillStyle = `rgba(244, 163, 192, ${p.alpha})`;
    ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * .58, 0, 0, 6.283); ctx.fill();
  } else if (season === 'hearts') {
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    const r = p.r;
    ctx.fillStyle = `rgba(232, 69, 122, ${p.alpha})`;
    ctx.beginPath(); ctx.moveTo(0, r * .9);
    ctx.bezierCurveTo(-r * 1.6, -r * .2, -r * .6, -r * 1.3, 0, -r * .45);
    ctx.bezierCurveTo(r * .6, -r * 1.3, r * 1.6, -r * .2, 0, r * .9); ctx.fill();
  } else if (season === 'confetti' || season === 'spooky') {
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.fillStyle = `hsla(${p.hue}, 85%, 58%, ${p.alpha})`;
    ctx.fillRect(-p.r, -p.r * .45, p.r * 2, p.r * .9);
  } else if (season === 'summer') {
    const a = Math.max(0, Math.sin(p.pulse)) * .8;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 5);
    g.addColorStop(0, `rgba(255, 214, 90, ${a})`); g.addColorStop(1, 'rgba(255, 214, 90, 0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 5, 0, 6.283); ctx.fill();
  } else {
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.fillStyle = `hsla(${p.hue}, 75%, 50%, ${p.alpha})`;
    ctx.beginPath(); ctx.moveTo(0, -p.r); ctx.quadraticCurveTo(p.r * .9, 0, 0, p.r); ctx.quadraticCurveTo(-p.r * .9, 0, 0, -p.r); ctx.fill();
  }
  ctx.restore();
}

export function startSeason(season) {
  if (season === active) return;
  stopSeason();
  if (!season) return;
  active = season;
  canvas = document.createElement('canvas');
  canvas.className = 'season-layer';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let w = 0, h = 0;
  const resize = () => {
    w = innerWidth; h = innerHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(70, Math.round(w * h / (season === 'summer' ? 38000 : 26000)));
    parts = Array.from({ length: n }, () => spawn(season, w, h, true));
  };
  resize();
  canvas._resize = resize;
  addEventListener('resize', resize);
  const rgb = () => getComputedStyle(document.documentElement).getPropertyValue('--particle').trim() || '200, 210, 230';
  let color = rgb();
  canvas._recolor = () => { color = rgb(); };
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (document.hidden) return;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      p.sway += .012;
      p.x += p.vx + Math.sin(p.sway) * (season === 'summer' ? .2 : .35);
      p.y += p.vy;
      if (p.rot !== undefined) p.rot += p.spin;
      if (p.pulse !== undefined) p.pulse += .02;
      if (season === 'summer') {
        if (p.x < -20 || p.x > w + 20 || p.y < -20 || p.y > h + 20) parts[i] = spawn(season, w, h, true);
      } else if (p.y > h + 14 || p.x > w + 20 || p.x < -20) parts[i] = spawn(season, w, h, false);
      draw(ctx, season, parts[i], color);
    }
  };
  tick();
}

export function recolorSeason() { canvas?._recolor?.(); }

export function stopSeason() {
  cancelAnimationFrame(raf);
  if (canvas) { removeEventListener('resize', canvas._resize); canvas.remove(); }
  canvas = null; active = null; parts = [];
}
