// Year recap (2.10): full-screen story slides (episodes and hours, titles, genres, top titles,
// the busiest day) and a final card that can be saved as a PNG to send to friends.
// Shown from December 1 to January 31. 2026, the first year, counts everything in the lists
// (there was no per-day log yet); from then on episodes count by item.epDays.
import { esc } from '../shared/store.mjs';
import { t, plural, locale } from '../shared/i18n.mjs';

export const FIRST_YEAR = 2026;
const DEFAULT_EP_SEC = 24 * 60;

// The recap year when it's recap season (December → this year, January → last year), else 0.
export function recapYear(now = new Date()) {
  const m = now.getMonth();
  return m === 11 ? now.getFullYear() : m === 0 ? now.getFullYear() - 1 : 0;
}

const inYear = (ts, y) => !!ts && new Date(ts).getFullYear() === y;

export function recapData(items, year) {
  const live = items.filter(i => i.status !== 'deleted');
  const all = year === FIRST_YEAR;
  const days = new Map();
  const per = live.map(it => {
    let eps = 0;
    for (const [d, n] of Object.entries(it.epDays || {})) {
      if (d.startsWith(`${year}-`)) { eps += n; days.set(d, (days.get(d) || 0) + n); }
    }
    if (all) eps = Math.max(eps, (it.watched || []).length);
    return { it, eps, sec: eps * (it.meta?.epDuration || DEFAULT_EP_SEC) };
  }).filter(p => p.eps > 0 || (p.it.status === 'done' && (all || inYear(p.it.statusAt, year))));

  const eps = per.reduce((s, p) => s + p.eps, 0);
  const sec = per.reduce((s, p) => s + p.sec, 0);
  const done = per.filter(p => p.it.status === 'done' && (all || inYear(p.it.statusAt, year))).length;
  const genres = new Map();
  for (const p of per) for (const g of p.it.meta?.genres || []) genres.set(g, (genres.get(g) || 0) + Math.max(1, p.eps));
  const topGenres = [...genres].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const top = [...per].sort((a, b) => (b.it.myRating || 0) - (a.it.myRating || 0) || (!!b.it.fav - !!a.it.fav) || b.eps - a.eps).slice(0, 3);
  const longest = [...per].sort((a, b) => b.eps - a.eps)[0] || null;
  const busiest = [...days].sort((a, b) => b[1] - a[1])[0] || null;
  return { year, eps, sec, hours: Math.round(sec / 3600), titles: per.length, done, favs: per.filter(p => p.it.fav).length,
    topGenres, top, longest, busiest: busiest ? { day: busiest[0], eps: busiest[1] } : null };
}

const thumb = (it, cls = '') => it.poster
  ? `<img class="${cls}" src="${esc(it.poster)}" alt="">`
  : `<div class="poster ${cls}">${esc((it.title || '?')[0].toUpperCase())}</div>`;
const num = n => n.toLocaleString(locale());

function slides(r) {
  const out = [];
  out.push(`<div class="rc-hero"><span class="rc-kicker">Tsuzuki</span><div class="rc-year">${r.year}</div>
    <p>${t('Твій рік в аніме. Гортай далі.')}</p></div>`);
  const days = Math.round(r.hours / 24);
  out.push(`<p class="rc-lead">${t('Цього року ти переглянув')}</p><div class="rc-big">${num(r.eps)}</div><p class="rc-unit">${plural(r.eps, 'episodes')}</p>
    <p class="rc-sub">${t('Це ≈ {h} год перегляду', { h: num(r.hours) })}${days >= 1 ? ` — ${t('або {d} діб без перерви', { d: num(days) })}` : ''}.</p>`);
  out.push(`<p class="rc-lead">${t('Тайтлів у твоєму році')}</p><div class="rc-big">${num(r.titles)}</div>
    <div class="rc-pills"><span><b>${num(r.done)}</b> ${t('досмотрено')}</span>${r.favs ? `<span><b>${num(r.favs)}</b> ♥ ${t('в улюбленому')}</span>` : ''}</div>`);
  if (r.topGenres.length) {
    const max = r.topGenres[0][1];
    out.push(`<p class="rc-lead">${t('Твої жанри')}</p><div class="rc-bars">${r.topGenres.map(([g, n], i) =>
      `<div class="rc-bar" style="--w:${Math.max(12, Math.round(n / max * 100))}%;--i:${i}"><span>${esc(g)}</span></div>`).join('')}</div>`);
  }
  if (r.top.length) {
    out.push(`<p class="rc-lead">${t('Топ року')}</p><ol class="rc-top">${r.top.map(p => `<li>${thumb(p.it)}<div><b>${esc(p.it.title)}</b>
      <span>${p.it.myRating ? `★ ${p.it.myRating}` : ''}${p.it.fav ? ' ♥' : ''} · ${num(p.eps)} ${plural(p.eps, 'episodes')}</span></div></li>`).join('')}</ol>`);
  }
  if (r.busiest && r.busiest.eps >= 3) {
    const d = new Date(r.busiest.day + 'T12:00:00');
    out.push(`<p class="rc-lead">${t('Найбільший марафон')}</p><div class="rc-big">${num(r.busiest.eps)}</div><p class="rc-unit">${plural(r.busiest.eps, 'episodes')}</p>
      <p class="rc-sub">${t('за один день: {d}', { d: d.toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) })}</p>`);
  } else if (r.longest && r.longest.eps >= 12) {
    out.push(`<p class="rc-lead">${t('Найдовша історія року')}</p>${thumb(r.longest.it, 'rc-poster')}<h3>${esc(r.longest.it.title)}</h3>
      <p class="rc-sub">${num(r.longest.eps)} ${plural(r.longest.eps, 'episodes')}</p>`);
  }
  out.push(`<p class="rc-lead">${t('Твоя картка {y}', { y: r.year })}</p><div class="rc-card-wrap"><canvas class="rc-card" width="1080" height="1350"></canvas></div>
    <div class="rc-actions"><button class="primary" data-rc="save">${t('Зберегти картинку')}</button><button data-rc="again">${t('Ще раз')}</button></div>`);
  return out;
}

// ---------- the PNG card ----------

function cssColor(varName) {
  const el = document.createElement('i');
  el.style.color = `var(${varName})`;
  document.body.append(el);
  const c = getComputedStyle(el).color;
  el.remove();
  return c;
}

// Posters live on the anime sites; the extension's host permissions let us fetch them as blobs,
// so drawing them doesn't taint the canvas. Anything that fails falls back to a letter.
async function loadPoster(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob());
  } catch { return null; }
}

function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

export async function drawCard(canvas, r) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  await Promise.all(['800 64px Unbounded, sans-serif', '600 32px Onest, sans-serif', '400 32px Onest, sans-serif'].map(f => document.fonts.load(f, 'AaЯяЇїІіЄєҐґ 0123').catch(() => {})));
  const accent = cssColor('--accent');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#1b1020'); g.addColorStop(1, '#0f1424');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = .45; ctx.fillStyle = accent;
  ctx.beginPath(); ctx.arc(W * .92, H * .06, 360, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = .18; ctx.beginPath(); ctx.arc(W * .02, H * 1.02, 240, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;

  const L = 84;
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 34px Onest, sans-serif'; ctx.fillText(t('Мій {y} в аніме', { y: r.year }), L, 132);
  ctx.font = '800 150px Unbounded, sans-serif'; ctx.fillText(String(r.year), L - 6, 290);

  const stat = (x, y, big, small) => {
    ctx.fillStyle = '#ffffff'; ctx.font = '800 92px Unbounded, sans-serif'; ctx.fillText(big, x, y);
    ctx.fillStyle = 'rgba(255,255,255,.72)'; ctx.font = '400 32px Onest, sans-serif'; ctx.fillText(small, x, y + 48);
  };
  stat(L, 470, num(r.eps), plural(r.eps, 'episodes'));
  stat(W / 2 + 10, 470, num(r.hours), t('годин'));
  stat(L, 650, num(r.titles), plural(r.titles, 'titles'));
  stat(W / 2 + 10, 650, num(r.done), t('досмотрено'));

  if (r.topGenres.length) {
    ctx.fillStyle = 'rgba(255,255,255,.72)'; ctx.font = '600 30px Onest, sans-serif'; ctx.fillText(t('Жанри'), L, 790);
    let x = L, y = 812;
    ctx.font = '600 30px Onest, sans-serif';
    for (const [gname] of r.topGenres.slice(0, 4)) {
      const w = ctx.measureText(gname).width + 44;
      if (x + w > W - L) { x = L; y += 66; }
      ctx.fillStyle = 'rgba(255,255,255,.12)'; rr(ctx, x, y, w, 52, 26); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.fillText(gname, x + 22, y + 36);
      x += w + 14;
    }
  }

  if (r.top.length) {
    ctx.fillStyle = 'rgba(255,255,255,.72)'; ctx.font = '600 30px Onest, sans-serif'; ctx.fillText(t('Топ року'), L, 990);
    const pw = 170, ph = 240, gap = (W - 2 * L - 3 * pw) / 2;
    const imgs = await Promise.all(r.top.map(p => p.it.poster ? loadPoster(p.it.poster) : null));
    r.top.forEach((p, i) => {
      const x = L + i * (pw + gap), y = 1016;
      ctx.save(); rr(ctx, x, y, pw, ph, 18); ctx.clip();
      if (imgs[i]) {
        const s = Math.max(pw / imgs[i].width, ph / imgs[i].height);
        ctx.drawImage(imgs[i], x + (pw - imgs[i].width * s) / 2, y + (ph - imgs[i].height * s) / 2, imgs[i].width * s, imgs[i].height * s);
      } else {
        ctx.fillStyle = accent; ctx.fillRect(x, y, pw, ph);
        ctx.fillStyle = '#fff'; ctx.font = '800 80px Unbounded, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText((p.it.title || '?')[0].toUpperCase(), x + pw / 2, y + ph / 2 + 28); ctx.textAlign = 'left';
      }
      ctx.restore();
      ctx.fillStyle = '#ffffff'; ctx.font = '800 34px Unbounded, sans-serif'; ctx.fillText(String(i + 1), x + pw + 14, y + 40);
    });
  }
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = '400 26px Onest, sans-serif';
  ctx.fillText('Tsuzuki · ' + t('черга аніме для Chrome'), L, H - 50);
}

// ---------- the story player ----------

export function openRecap(items, year, { motion = true } = {}) {
  document.querySelector('.recap')?.remove();
  const r = recapData(items, year);
  const list = slides(r);
  const el = document.createElement('div');
  el.className = 'recap';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', t('Підсумки {y}', { y: year }));
  el.innerHTML = `<div class="rc-bar-top">${list.map(() => '<i><b></b></i>').join('')}</div>
    <button class="rc-close" aria-label="${t('Закрити')}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
    <div class="rc-stage">${list.map((h, i) => `<section class="rc-slide" data-i="${i}" hidden>${h}</section>`).join('')}</div>
    <button class="rc-nav prev" aria-label="${t('Назад')}"></button><button class="rc-nav next" aria-label="${t('Далі')}"></button>`;
  document.body.append(el);
  document.body.classList.add('no-scroll');

  let i = 0, timer = 0, cardDrawn = false;
  const DUR = 6500;
  const bars = el.querySelectorAll('.rc-bar-top b');
  const close = () => { clearTimeout(timer); el.remove(); document.body.classList.remove('no-scroll'); removeEventListener('keydown', onKey); };
  const show = n => {
    i = Math.max(0, Math.min(list.length - 1, n));
    el.querySelectorAll('.rc-slide').forEach(s => { s.hidden = +s.dataset.i !== i; });
    bars.forEach((b, k) => { b.style.transition = 'none'; b.style.width = k < i ? '100%' : '0%'; });
    clearTimeout(timer);
    const last = i === list.length - 1;
    if (last && !cardDrawn) { cardDrawn = true; drawCard(el.querySelector('.rc-card'), r); }
    if (last) { bars[i].style.width = '100%'; return; }
    if (!motion) { bars[i].style.width = '100%'; return; }
    requestAnimationFrame(() => requestAnimationFrame(() => { bars[i].style.transition = `width ${DUR}ms linear`; bars[i].style.width = '100%'; }));
    timer = setTimeout(() => show(i + 1), DUR);
  };
  const onKey = e => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); show(i + 1); }
    if (e.key === 'ArrowLeft') show(i - 1);
  };
  addEventListener('keydown', onKey);
  el.querySelector('.rc-close').onclick = close;
  el.querySelector('.prev').onclick = () => show(i - 1);
  el.querySelector('.next').onclick = () => show(i + 1);
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-rc]');
    if (!b) return;
    if (b.dataset.rc === 'again') show(0);
    if (b.dataset.rc === 'save') {
      const a = document.createElement('a');
      a.download = `tsuzuki-${year}.png`;
      a.href = el.querySelector('.rc-card').toDataURL('image/png');
      a.click();
    }
  });
  show(0);
  el.querySelector('.rc-close').focus();
  return r;
}
