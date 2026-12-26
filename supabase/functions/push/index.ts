// Tells phones about new episodes (mobile site, Web Push). Runs in Supabase, called every 20 minutes by the
// cron job from supabase/upgrade-mobile-push.sql, which also makes the tables. Deploy with "Verify JWT" off:
// a run needs the token kept in push_keys, and a trial message needs the phone's own secret address.
//
// One run: titles in "Watching" of people who turned this on -> how many episodes are out now ->
// where the number grew, a message to every such phone. A title seen for the first time only gets its number saved.

const URL_ = Deno.env.get('SUPABASE_URL');
const KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const SITE = 'https://pajuloydedys.github.io/anime-queue/';
const MAX_TITLES = 150;      // asked from YummyAnime in one run

// ---------- database ----------

async function db(path, method = 'GET', body = null, prefer = '') {
  const headers = { apikey: KEY, 'Content-Type': 'application/json' };
  if (!KEY.startsWith('sb_')) headers.Authorization = `Bearer ${KEY}`;      // the old kind of key
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
async function all(path) {
  const out = [];
  for (;;) {
    const part = await db(`${path}&limit=1000&offset=${out.length}`);
    out.push(...part);
    if (part.length < 1000) return out;
  }
}
const enc = encodeURIComponent;

// ---------- Web Push: RFC 8291 (encryption) and RFC 8292 (who is sending) ----------

const utf8 = s => new TextEncoder().encode(s);
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const CURVE = { name: 'ECDH', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

async function hkdf(salt, secret, info, size) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8));
}
async function seal(sub, text) {
  const phone = unb64(sub.p256dh), mine = await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', phone, CURVE, false, []) }, mine.privateKey, 256));
  const secret = await hkdf(unb64(sub.auth), shared, join(utf8('WebPush: info\0'), phone, pub), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(utf8(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, data);
}

// Our key pair is made on the first run and stays in the database: with another one all phones would have to subscribe again.
async function keys() {
  let [k] = await db('push_keys?select=token,pub,priv');
  if (!k) throw new Error('push_keys is empty: run upgrade-mobile-push.sql');
  if (!k.pub) {
    const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
    await db('push_keys?pub=is.null', 'PATCH', { pub: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), priv: await crypto.subtle.exportKey('jwk', pair.privateKey) });
    [k] = await db('push_keys?select=token,pub,priv');
  }
  return k;
}

// 'sent', 'gone' (the phone has turned it off) or 'failed'
async function push(k, sub, message) {
  try {
    const head = `${b64(utf8('{"typ":"JWT","alg":"ES256"}'))}.${b64(utf8(JSON.stringify({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE })))}`;
    const key = await crypto.subtle.importKey('jwk', k.priv, SIGN, false, ['sign']);
    const jwt = `${head}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(head)))}`;
    const r = await fetch(sub.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000), body: await seal(sub, JSON.stringify(message)),
      headers: { Authorization: `vapid t=${jwt}, k=${k.pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400' }
    });
    if (r.ok) return 'sent';
    if (r.status === 404 || r.status === 410) { await db(`push_subs?endpoint=eq.${enc(sub.endpoint)}`, 'DELETE'); return 'gone'; }
    console.warn('push', new URL(sub.endpoint).host, r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.warn('push', e.message); }
  return 'failed';
}

// ---------- what to say ----------

const TEXT = {
  uk: { one: n => `Вийшла серія ${n}`, many: (a, b) => `Вийшли серії ${a}–${b}`, hello: 'Сповіщення працюють. Напишемо, коли вийде нова серія.' },
  en: { one: n => `Episode ${n} is out`, many: (a, b) => `Episodes ${a}–${b} are out`, hello: 'Notifications work. You will hear from us when a new episode is out.' },
  ru: { one: n => `Вышла серия ${n}`, many: (a, b) => `Вышли серии ${a}–${b}`, hello: 'Уведомления работают. Напишем, когда выйдет новая серия.' }
};
const say = lang => TEXT[lang] || TEXT.uk;

function slugOf(url) {
  try {
    const u = new URL(url), m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return /(^|\.)yummy-?ani(-?me)?\.[a-z]{2,}$/i.test(u.hostname) && m ? decodeURIComponent(m[1]) : '';
  } catch { return ''; }
}

async function airedNow(slug) {
  const r = await fetch(`https://api.yani.tv/anime/${enc(slug)}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${slug}: ${r.status}`);
  const a = (await r.json()).response, released = a.anime_status?.alias === 'released';
  return { aired: Number(a.episodes?.aired) || (released ? Number(a.episodes?.count) || 0 : 0), released };
}

// ---------- one run ----------

async function run(k) {
  const out = { phones: 0, titles: 0, grew: 0, sent: 0, gone: 0, failed: 0, errors: 0 };
  const subs = await all('push_subs?select=endpoint,user_id,p256dh,auth,lang&order=endpoint');
  out.phones = subs.length;
  const users = [...new Set(subs.map(s => s.user_id))], items = [];
  for (let i = 0; i < users.length; i += 50) {
    items.push(...await all(`anime_items?select=user_id,id,title:data->>title,url:data->>url,watched:data->watched,adult:data->adult,mark:data->adultMark,state:data->meta->>status&deleted=is.false&data->>status=eq.watching&user_id=in.(${users.slice(i, i + 50).join(',')})&order=user_id,id`));
  }
  // The same rules as the bell in the extension: started titles only. 18+ never goes to a lock screen.
  const by = new Map();
  for (const it of items) {
    const slug = slugOf(it.url), seen = Array.isArray(it.watched) && it.watched.length ? Math.max(...it.watched) : 0;
    if (!slug || !seen || it.state === 'released' || it.adult === true || it.mark === true) continue;
    by.set(slug, [...(by.get(slug) || []), { ...it, seen }]);
  }
  const known = new Map((await all('push_aired?select=slug,aired,released&order=slug')).map(r => [r.slug, r]));
  const ask = [...by.keys()].filter(s => !known.get(s)?.released).map(s => [Math.random(), s]).sort((a, b) => a[0] - b[0]).slice(0, MAX_TITLES).map(x => x[1]);
  out.titles = ask.length;

  const one = async slug => {
    const now = await airedNow(slug), old = known.get(slug);
    if (!old) return db('push_aired', 'POST', { slug, ...now }, 'resolution=ignore-duplicates');
    if (now.aired === old.aired && now.released === old.released) return;
    // Saved before sending, and only by one run: a message may get lost, but never comes twice.
    const mine = await db(`push_aired?slug=eq.${enc(slug)}&aired=eq.${old.aired}`, 'PATCH', { ...now, changed_at: new Date().toISOString() }, 'return=representation');
    if (!mine?.length || now.aired <= old.aired) return;
    out.grew++;
    for (const it of by.get(slug)) {
      const from = Math.max(old.aired, it.seen) + 1;
      if (from > now.aired) continue;
      for (const s of subs.filter(x => x.user_id === it.user_id)) {
        const t = say(s.lang), body = from === now.aired ? t.one(now.aired) : t.many(from, now.aired);
        out[await push(k, s, { title: String(it.title || 'Tsuzuki').slice(0, 200), body, go: `#title/${enc('+' + slug)}`, tag: 'ep-' + slug })]++;
      }
    }
  };
  // Four at a time, to be gentle with YummyAnime.
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let slug; (slug = ask.pop());) try { await one(slug); } catch (e) { out.errors++; console.warn(e.message); }
  }));
  return out;
}

// ---------- requests ----------

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST' };
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return answer({ error: 'POST only' }, 405);
  try {
    const { hello } = await req.json().catch(() => ({}));
    if (hello) {          // a trial message to the phone that has just turned this on
      const [sub] = await db(`push_subs?select=endpoint,p256dh,auth,lang&endpoint=eq.${enc(String(hello))}`);
      if (!sub) return answer({ error: 'unknown phone' }, 404);
      const result = await push(await keys(), sub, { title: 'Tsuzuki', body: say(sub.lang).hello, go: '#lists', tag: 'hello' });
      return answer({ result }, result === 'sent' ? 200 : 502);
    }
    const k = await keys();
    if (req.headers.get('x-token') !== k.token) return answer({ error: 'no access' }, 401);
    const out = await run(k);
    console.log(JSON.stringify(out));
    return answer(out);
  } catch (e) {
    console.error(e.message);
    return answer({ error: 'failed, see the logs' }, 500);
  }
});
