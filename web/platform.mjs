// Stands in for chrome.* so the extension's own code (lists, merge, sync) runs on a plain page.
// Must be imported before any module from ext/.
//  storage.local   - IndexedDB, with a copy in memory;
//  storage.session - memory;
//  runtime.sendMessage - straight to the extension's message router;
//  tabs, alarms, badge, menus, notifications - do nothing.

const DB = 'tsuzuki', STORE = 'kv';
const mem = { local: {}, session: {} };
const listeners = new Set();
let db = null, frozen = false;

const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function load() {
  try {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    db = await done(open);
    const s = db.transaction(STORE).objectStore(STORE);
    const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
    keys.forEach((k, i) => { mem.local[k] = values[i]; });
  } catch (e) { db = null; console.warn('storage', e); }   // private mode: works until the page is closed
}

function save(change) {
  if (!db) return;
  return new Promise((ok, no) => {
    const tx = db.transaction(STORE, 'readwrite'), s = tx.objectStore(STORE);
    for (const [k, v] of Object.entries(change)) v === undefined ? s.delete(k) : s.put(v, k);
    tx.oncomplete = ok;
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}

function area(name) {
  const data = mem[name];
  const write = async change => {
    if (frozen) throw new Error('This page was replaced by a newer one');
    const diff = {};
    for (const [k, v] of Object.entries(change)) {
      diff[k] = { oldValue: data[k], newValue: v };
      if (v === undefined) delete data[k]; else data[k] = v;
    }
    if (name === 'local') await save(change);
    for (const f of listeners) f(diff, name);
  };
  return {
    async get(q) {
      if (q == null) return structuredClone(data);
      const def = typeof q === 'object' && !Array.isArray(q) ? q : {};
      const out = {};
      for (const k of typeof q === 'string' ? [q] : Array.isArray(q) ? q : Object.keys(q)) {
        if (k in data) out[k] = structuredClone(data[k]);
        else if (k in def) out[k] = def[k];
      }
      return out;
    },
    set: o => write(structuredClone(o)),
    remove: q => write(Object.fromEntries([].concat(q).map(k => [k, undefined])))
  };
}

// YummyAnime's own sites answer only their own pages; the same API at api.yani.tv answers any page.
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (u, o) => realFetch(typeof u === 'string' ? u.replace(/^https:\/\/[^/]*yummy-?ani[^/]*\/api\//i, 'https://api.yani.tv/') : u, o);

const nothing = () => new Proxy(function () {}, {
  get: (_, k) => k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : nothing(),
  apply: () => undefined
});
const real = {
  storage: { local: area('local'), session: area('session'), onChanged: { addListener: f => listeners.add(f), removeListener: f => listeners.delete(f) } },
  runtime: new Proxy({
    sendMessage: async msg => (await import('./ext/background/router.mjs')).handle(msg, { tab: { id: -1 } }),   // the player reports like a tab
    getManifest: () => ({ version: '0.0.0' }),
    getURL: p => new URL('./ext/' + p, import.meta.url).href
  }, { get: (o, k) => k in o ? o[k] : nothing() }),
  tabs: new Proxy({ query: async () => [], get: async () => { throw new Error('no tabs here'); } }, { get: (o, k) => k in o ? o[k] : nothing() })
};
Object.defineProperty(globalThis, 'chrome', { configurable: true, value: new Proxy(real, { get: (o, k) => k in o ? o[k] : nothing() }) });

// The list is cached in memory, so only one page of the site may write. The newest page takes over;
// the older one stops writing and starts afresh when the user returns to it.
function takeOver() {
  if (!navigator.locks) return Promise.resolve();
  return new Promise(ok => {
    navigator.locks.request('tsuzuki-page', { steal: true }, () => { ok(); return new Promise(() => {}); })
      .catch(() => {
        frozen = true;
        const again = () => { if (document.visibilityState === 'visible') location.reload(); };
        document.addEventListener('visibilitychange', again);
        addEventListener('focus', again);
        addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); location.reload(); }, true);
      });
  });
}

export const ready = takeOver().then(load);
