// Performance metrics: timings of the extension's own work, kept as small rolling samples
// in storage (the service worker can stop at any time). Only numbers — never titles or URLs.
//
//   record(name, ms)        add a sample (e.g. 'mutate', 'msg:update', 'sync', 'page:dashboard')
//   timed(name, promise)    measure an async operation
//   snapshot(extra)         summary { metrics: {name: {n, avg, p50, p95, max}}, ... } for the
//                           admin panel and the daily report to the server

const KEY = 'perfStats';
const MAX_SAMPLES = 200;
let stats = null;          // { name: [ms, ...] }
let saveTimer = null;
let loading = null;

async function load() {
  if (stats) return stats;
  loading ||= chrome.storage.local.get(KEY).then(r => { stats = r[KEY] || {}; return stats; });
  return loading;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.local.set({ [KEY]: stats }).catch(() => {}), 5000);
}

export async function record(name, ms) {
  if (!Number.isFinite(ms) || ms < 0) return;
  await load();
  const a = (stats[name] ||= []);
  a.push(Math.round(ms * 10) / 10);
  if (a.length > MAX_SAMPLES) a.splice(0, a.length - MAX_SAMPLES);
  scheduleSave();
}

export async function timed(name, p) {
  const t0 = performance.now();
  try { return await p; } finally { record(name, performance.now() - t0); }
}

function summary(a) {
  const s = [...a].sort((x, y) => x - y);
  const q = f => s[Math.min(s.length - 1, Math.floor(f * s.length))];
  return { n: s.length, avg: Math.round(s.reduce((x, y) => x + y, 0) / s.length * 10) / 10, p50: q(0.5), p95: q(0.95), max: s.at(-1) };
}

export async function snapshot(extra = {}) {
  await load();
  const metrics = {};
  for (const [k, a] of Object.entries(stats)) if (a.length) metrics[k] = summary(a);
  return { at: Date.now(), metrics, ...extra };
}

export async function reset() {
  stats = {};
  await chrome.storage.local.set({ [KEY]: {} });
}
