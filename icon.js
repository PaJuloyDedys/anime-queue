// Toolbar icon, drawn in code so the number of titles you are watching is printed on the ticket
// itself (no black badge). Also shows a green "+1" right after a title is added and a small bell
// when there are notifications. Works in the service worker (OffscreenCanvas) and in pages.

const CORAL = '#e8484d';
const GREEN = '#1f9d55';

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBell(ctx, s, angle, dot) {
  if (s <= 16) {
    // too small for a bell shape: a bright dot in the corner
    ctx.fillStyle = '#ffd43b'; ctx.strokeStyle = CORAL; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(s - 3.2, 3.2, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    return;
  }
  const r = s * 0.22, cx = s - r - s * 0.005, cy = r + s * 0.005;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = CORAL;
  ctx.lineWidth = Math.max(1, s * 0.04);
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.translate(cx, cy - r * 0.45);
  ctx.rotate(angle);
  ctx.fillStyle = '#2f2f2f';
  const w = r * 1.05, h = r * 1.0;
  ctx.beginPath();
  ctx.moveTo(-w / 2, h * 0.78);
  ctx.quadraticCurveTo(-w / 2, 0, 0, 0);
  ctx.quadraticCurveTo(w / 2, 0, w / 2, h * 0.78);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(0, h * 0.98, r * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (dot) {
    ctx.fillStyle = CORAL;
    ctx.beginPath(); ctx.arc(cx - r * 0.75, cy - r * 0.55, r * 0.32, 0, Math.PI * 2); ctx.fill();
  }
}

// label: null -> play triangle; '9' / '12' / '+1' -> printed on the ticket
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
  if (!label) {
    const cx = s * 0.58, cy = s / 2, r = s * 0.13;
    ctx.fillStyle = CORAL;
    ctx.beginPath(); ctx.moveTo(cx - r * 0.55, cy - r); ctx.lineTo(cx - r * 0.55, cy + r); ctx.lineTo(cx + r, cy); ctx.closePath(); ctx.fill();
  } else {
    // width available for the text; with a bell the number moves left to stay clear of it
    const area = (x1 - x0) * (small ? 0.86 : 0.62) * (bell ? 0.8 : 1);
    const cx = small ? s * (bell ? 0.45 : 0.5) : s * (bell ? 0.52 : 0.6);
    let size = (y1 - y0) * (small ? 0.98 : 0.82);
    ctx.fillStyle = labelColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    do {
      ctx.font = `800 ${size}px system-ui, "Segoe UI", Arial, sans-serif`;
      if (ctx.measureText(label).width <= area) break;
      size -= 0.5;
    } while (size > 5);
    ctx.fillText(label, cx, s / 2 + size * 0.04);
  }
  if (bell) drawBell(ctx, s, angle, dot);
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
