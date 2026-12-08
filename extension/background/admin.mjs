// Admin panel, QA tools and performance reports.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Perf from './perf.mjs';
import { newItem } from './items.mjs';
import { yummyOrigin } from './meta.mjs';
import { mutate } from './state.mjs';
import { addUrl, getTabCache } from './tabs.mjs';
import { flashAdded, previewBell, refreshIcon } from './toolbar.mjs';

// --- Admin panel and QA tools ---
// Roles come from the Supabase profile: admin (owner), qa (test account), user. RLS protects the
// server side; these checks keep test tools from touching a real list by accident.

export async function role() { return (await Sync.getSession())?.role || ''; }
export const canAdmin = r => r === 'admin' || r === 'qa';

export async function diagnostics() {
  const { items, settings, progress } = await getState();
  const counts = {};
  for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
  const notes = await Notes.getNotes();
  const { tabCache = {} } = await chrome.storage.session.get('tabCache');
  const bytes = await chrome.storage.local.getBytesInUse(null);
  const meta = await Sync.getSyncMeta();
  const lastMeta = Math.max(0, ...items.map(i => i.meta?.fetchedAt || 0));
  return {
    version: chrome.runtime.getManifest().version, lang: settings.lang, role: await role(),
    bootErrors: (await chrome.storage.local.get('bootErrors')).bootErrors || [],
    counts, total: items.length, progress: Object.keys(progress).length,
    notes: notes.length, activeNotes: notes.filter(Notes.isActive).length,
    openTabs: Object.keys(tabCache).length, bytes,
    lastSyncAt: meta.lastSyncAt || 0, lastError: meta.lastError || '', lastMetaAt: lastMeta
  };
}

// Real YummyAnime titles used to seed a QA list.
export const QA_SEED = [
  ['provozhayushchaya-posledniy-put-friren', 'watching'], ['klubnichnaya-trevoga', 'watching'],
  ['nozaki-avtor-syodzyo-mangi', 'watching'], ['lilii-na-vetru-1', 'paused'],
  ['chernyj-klever-tv', 'paused'], ['svadba-svetlyachkov-2026-11-30', 'planned'], ['ya-tiho-proshepchu', 'done']
];


export async function qaAction(kind, msg = {}) {
  const r = await role();
  const visualOnly = kind === 'flash' || kind === 'bell';
  if (visualOnly ? !canAdmin(r) : r !== 'qa') throw new Error(t('Лише для QA-акаунта'));
  if (kind === 'flash') { flashAdded(); return {}; }
  if (kind === 'bell') { previewBell(); return {}; }

  const origin = await yummyOrigin();
  const n = Math.floor(Math.random() * 900) + 100;
  if (kind === 'add') {
    await mutate(items => {
      items.unshift(newItem({ title: `QA Test ${n}`, url: `${origin}/catalog/item/qa-test-${n}`, lastUrl: `${origin}/catalog/item/qa-test-${n}`, autoAdded: true, lastClosedAt: Date.now() }));
    });
    flashAdded();
    return { title: `QA Test ${n}` };
  }
  if (kind === 'seed') {
    for (const [slug, status] of QA_SEED) await addUrl(`${origin}/catalog/item/${slug}`, '', status);
    return { added: QA_SEED.length };
  }
  if (kind === 'wipe') {
    await mutate(items => { items.length = 0; }); // tombstones go to the QA account on the next sync
    await chrome.storage.local.set({ notes: [] });
    refreshIcon();
    return {};
  }
  if (kind === 'stress') return stressTest(Math.max(10, Math.min(5000, Number(msg.n) || 1000)));
  if (kind === 'stress-clear') { await mutate(items => { for (let k = items.length - 1; k >= 0; k--) if (items[k].qaStress) items.splice(k, 1); }); return {}; }
  if (kind === 'clear-notes') { await chrome.storage.local.set({ notes: [] }); refreshIcon(); return {}; }

  const { items } = await getState();
  const pool = items.filter(i => i.status === 'watching' || i.status === 'paused');
  const it = pool[Math.floor(Math.random() * pool.length)];
  if (!it) throw new Error(t('Спершу додай тайтли в «Дивлюсь» (кнопка «Тестовий набір»)'));
  if (kind === 'episode') {
    // pretend the next episode just aired, so the note behaves exactly like a real one
    let note = null;
    await mutate(list => {
      const x = list.find(i => i.id === it.id);
      const seen = x.watched.length ? Math.max(...x.watched) : 0;
      if (!seen) setWatched(x, [1]);
      const s2 = Math.max(...x.watched);
      x.meta = { ...(x.meta || {}), aired: s2 + 1, status: x.meta?.status || 'ongoing' };
      x.airedAtWatch = s2;
      if (x.total && x.total < s2 + 1) x.total = s2 + 1;
      note = { kind: 'episode', itemId: x.id, ep: s2 + 1, from: s2 + 1, to: s2 + 1 };
    });
    await Notes.addNotes([note], (await getState()).items);
  }
  if (kind === 'season') {
    await Notes.addNotes([{ kind: 'season', itemId: it.id, url: `${origin}/catalog/item/qa-sequel-${n}`, newTitle: `${it.title} — QA ${n}` }], items);
  }
  if (kind === 'finished') {
    await Notes.addNotes([{ kind: 'finished', itemId: it.id, count: it.total || 12 }], items);
  }
  if (kind === 'rate') {
    await mutate(list => { const x = list.find(i => i.id === it.id); x.status = 'done'; x.statusAt = Date.now(); x.myRating = 0; x.ratePromptDismissed = false; });
    return { title: it.title };
  }
  refreshIcon({ animate: true });
  return { title: it.title };
}

// --- Performance (admin panel "Performance" card; daily report per user) ---

export const NO_TIMING = new Set(['perf', 'perf-page', 'perf-users', 'update-status', 'progress', 'hello']);

export async function perfEnv() {
  const { items, settings } = await getState();
  const { backups = [] } = await chrome.storage.local.get('backups');
  const { perfPages = {} } = await chrome.storage.local.get('perfPages');
  const ua = navigator.userAgentData;
  return {
    version: chrome.runtime.getManifest().version,
    chrome: (ua?.brands || []).find(b => /Chrome|Chromium/.test(b.brand))?.version || (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '',
    platform: ua?.platform || navigator.platform || '',
    items: items.length,
    live: items.filter(i => i.status !== 'deleted').length,
    openTabs: Object.keys(await getTabCache()).length,
    storageKB: Math.round((await chrome.storage.local.getBytesInUse(null)) / 1024),
    itemsKB: Math.round((await chrome.storage.local.getBytesInUse('items')) / 1024),
    backupsKB: Math.round((await chrome.storage.local.getBytesInUse('backups')) / 1024),
    backups: backups.length,
    adult: !!settings.adult,
    heapMB: perfPages.heapMB || 0
  };
}

export async function perfSnapshot() { return Perf.snapshot({ env: await perfEnv() }); }

// Once a day, signed in and allowed: upsert this install's numbers (no titles, no URLs).
export async function reportPerf(force = false) {
  const { settings } = await getState();
  const session = await Sync.getSession();
  if (!session || settings.shareStats === false) return;
  const { perfReportedAt = 0 } = await chrome.storage.local.get('perfReportedAt');
  if (!force && Date.now() - perfReportedAt < 20 * 3600e3) return;
  const snap = await perfSnapshot();
  await Sync.rest('perf_reports?on_conflict=user_id', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { user_id: session.user.id, version: snap.env.version, data: snap, reported_at: new Date().toISOString() }
  });
  await chrome.storage.local.set({ perfReportedAt: Date.now() });
}

// QA stress test: add N fake titles in one go, then time typical operations on the bigger list.
export async function stressTest(n) {
  const origin = await yummyOrigin();
  const timings = {};
  let t0 = performance.now();
  await mutate(items => {
    for (let k = 0; k < n; k++) {
      const it = newItem({ title: `Stress ${k + 1}`, url: `${origin}/catalog/item/qa-stress-${k + 1}`, status: ['watching', 'planned', 'done', 'paused'][k % 4], qaStress: true });
      it.watched = Array.from({ length: k % 24 }, (_, j) => j + 1);
      it.total = 24;
      items.push(it);
    }
  });
  timings.add = Math.round(performance.now() - t0);
  const { items } = await getState();
  const one = items.find(i => i.qaStress);
  const singles = [];
  for (let k = 0; k < 10; k++) {
    t0 = performance.now();
    await mutate(list => { const x = list.find(i => i.id === one.id); x.note = 'stress ' + k; });
    singles.push(performance.now() - t0);
  }
  timings.updateAvg = Math.round(singles.reduce((a, b) => a + b, 0) / singles.length);
  t0 = performance.now();
  await getState();
  timings.read = Math.round(performance.now() - t0);
  timings.items = items.length;
  timings.itemsKB = Math.round((await chrome.storage.local.getBytesInUse('items')) / 1024);
  await Perf.record('stress:add' + n, timings.add);
  return timings;
}
