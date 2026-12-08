// Toolbar icon, drawn in code: the ticket, a small white pill bottom-right with the number of
// titles you are watching (green "+1" right after one is added), and an orange dot top-right
// when there are notifications. Works in the service worker (OffscreenCanvas) and in pages.

const CORAL = '#e8484d';
const GREEN = '#1f9d55';
const ORANGE = '#ff8a1f';
const DARK_CORAL = '#b8262b';
const INK = '#2a1214';

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Notifications: an orange dot in the top-right corner (pulses while "angle" animates).
function drawDot(ctx, s, pulse) {
  const r = s * 0.19 * (1 + Math.abs(pulse) * 0.5), c = s * 0.2;
  ctx.fillStyle = ORANGE; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath(); ctx.arc(s - c, c, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

// Count / "+1": a compact pill in the bottom-right corner, white with dark digits (green for "+1").
function drawPill(ctx, s, label, color) {
  const small = s <= 16;
  const h = s * (small ? 0.66 : 0.5), font = Math.round(h * (small ? 0.92 : 0.8));
  ctx.font = `800 ${font}px system-ui, "Segoe UI", Arial, sans-serif`;
  const w = Math.min(s, Math.max(h, ctx.measureText(label).width + h * (small ? 0.25 : 0.45)));
  const x = s - w, y = s - h;
  ctx.fillStyle = color === GREEN ? GREEN : '#ffffff';
  ctx.strokeStyle = color === GREEN ? '#ffffff' : DARK_CORAL; ctx.lineWidth = Math.max(1, s * 0.045);
  if (small) { rr(ctx, x, y, w, h, h / 2); ctx.fill(); }           // no outline: it would eat the digits
  else { rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, (h - 1) / 2); ctx.fill(); ctx.stroke(); }
  ctx.fillStyle = color === GREEN ? '#ffffff' : INK;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + font * 0.06);
}

// Seasonal / holiday mark in the free top-left corner (outlined in white so it reads on coral).
function drawDeco(ctx, s, deco) {
  const lw = Math.max(1, s * 0.05), c = s * 0.2;
  ctx.save(); ctx.lineWidth = lw; ctx.strokeStyle = '#ffffff';
  if (deco === 'winter') {                       // snow cap along the top edge
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(s * 0.12, 0); ctx.lineTo(s * 0.88, 0);
    for (let k = 4; k >= 0; k--) ctx.arc(s * (0.16 + k * 0.17), s * 0.06, s * 0.09, 0, Math.PI);
    ctx.closePath(); ctx.fill();
  } else if (deco === 'newyear') {               // a garland of bulbs across the top
    ctx.strokeStyle = '#2f6b3a'; ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.beginPath(); ctx.moveTo(0, s * 0.06); ctx.quadraticCurveTo(s / 2, s * 0.26, s, s * 0.06); ctx.stroke();
    ['#ffd23f', '#3fa7ff', '#7ee06b', '#ffffff'].forEach((col, k) => {
      const x = s * (0.18 + k * 0.215), y = s * 0.06 + Math.sin(Math.PI * (0.18 + k * 0.215)) * s * 0.1;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y + s * 0.04, s * 0.075, 0, Math.PI * 2); ctx.fill();
    });
  } else if (deco === 'spring') {                // sakura petal
    ctx.fillStyle = '#ffb3d1';
    ctx.beginPath(); ctx.ellipse(c, c, s * 0.15, s * 0.1, -0.7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else if (deco === 'summer') {                // sun
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath(); ctx.arc(c, c, s * 0.13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else if (deco === 'autumn') {                // leaf
    ctx.fillStyle = '#ff9a2e';
    ctx.beginPath(); ctx.moveTo(c - s * 0.13, c + s * 0.13);
    ctx.quadraticCurveTo(c - s * 0.15, c - s * 0.15, c + s * 0.15, c - s * 0.15);
    ctx.quadraticCurveTo(c + s * 0.13, c + s * 0.13, c - s * 0.13, c + s * 0.13); ctx.fill(); ctx.stroke();
  } else if (deco === 'valentine') {             // heart
    const r = s * 0.13;
    ctx.fillStyle = '#ff7eb0';
    ctx.beginPath(); ctx.moveTo(c, c + r);
    ctx.bezierCurveTo(c - r * 1.7, c - r * 0.1, c - r * 0.6, c - r * 1.4, c, c - r * 0.4);
    ctx.bezierCurveTo(c + r * 0.6, c - r * 1.4, c + r * 1.7, c - r * 0.1, c, c + r); ctx.fill(); ctx.stroke();
  } else if (deco === 'halloween') {             // pumpkin
    ctx.fillStyle = '#ff8a1f';
    ctx.beginPath(); ctx.ellipse(c, c + s * 0.02, s * 0.15, s * 0.12, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#2f6b3a'; ctx.fillRect(c - s * 0.02, c - s * 0.16, s * 0.04, s * 0.07);
  } else if (deco === 'birthday') {              // confetti
    [['#ffd23f', .12, .1], ['#3fa7ff', .28, .06], ['#7ee06b', .2, .24], ['#ffffff', .06, .26]].forEach(([col, x, y]) => {
      ctx.fillStyle = col; ctx.fillRect(s * x, s * y, Math.max(1.5, s * 0.08), Math.max(1.5, s * 0.08));
    });
  }
  ctx.restore();
}

// label: null -> no pill; '9' / '12' / '+1' -> pill in the bottom-right corner
export function drawIcon(ctx, s, { label = null, labelColor = CORAL, bell = false, dot = false, angle = 0, deco = null } = {}) {
  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = CORAL;
  rr(ctx, 0, 0, s, s, s * 0.24); ctx.fill();
  // ticket body (a bit taller at 16 px so digits fit)
  const small = s <= 16;
  const x0 = s * 0.1, x1 = s * 0.9, y0 = s * (small ? 0.2 : 0.25), y1 = s * (small ? 0.8 : 0.75);
  ctx.fillStyle = '#ffffff';
  rr(ctx, x0, y0, x1 - x0, y1 - y0, s * 0.08); ctx.fill();
  ctx.fillStyle = CORAL;
  const nr = s * 0.07;
  for (const cx of [x0, x1]) { ctx.beginPath(); ctx.arc(cx, s / 2, nr, 0, Math.PI * 2); ctx.fill(); }
  if (!small) {
    ctx.fillStyle = 'rgba(232,72,77,.45)';
    for (let k = 0; k < 5; k++) ctx.fillRect(s * 0.3, y0 + s * 0.055 + k * s * 0.08, Math.max(1, s * 0.02), s * 0.045);
  }
  const cx = s * 0.58, cy = s / 2, r = s * 0.13;
  ctx.fillStyle = CORAL;
  ctx.beginPath(); ctx.moveTo(cx - r * 0.55, cy - r); ctx.lineTo(cx - r * 0.55, cy + r); ctx.lineTo(cx + r, cy); ctx.closePath(); ctx.fill();
  if (deco) drawDeco(ctx, s, deco);
  if (label) drawPill(ctx, s, label, labelColor);
  if (bell || dot) drawDot(ctx, s, angle);
}

// Service worker: render 16 and 32 px frames and set them as the toolbar icon.
export async function setToolbarIcon(opts) {
  const imageData = {};
  for (const s of [16, 32]) {
    const c = new OffscreenCanvas(s, s);
    const ctx = c.getContext('2d');
    drawIcon(ctx, s, opts);
    imageData[s] = ctx.getImageData(0, 0, s, s);
  }
  await chrome.action.setIcon({ imageData });
}
