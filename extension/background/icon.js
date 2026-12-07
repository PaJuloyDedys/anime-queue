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

// label: null -> no pill; '9' / '12' / '+1' -> pill in the bottom-right corner
export function drawIcon(ctx, s, { label = null, labelColor = CORAL, bell = false, dot = false, angle = 0 } = {}) {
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
