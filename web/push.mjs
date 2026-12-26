// Notifications about new episodes on this phone. The messages come from supabase/functions/push; sw.js shows them.
import { rpc } from './ext/background/sync.mjs';
import { SUPABASE } from './ext/shared/config.mjs';
import { getLang, t } from './ext/shared/i18n.mjs';
import { app } from './app.mjs';
import { pref } from './screens/profile.mjs';

const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iPhone = () => /iPhone|iPad/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export const pushOn = () => able() && Notification.permission === 'granted' && !!pref('push');

// Why it can't be turned on here: '' when it can, null when the switch should not be shown at all.
export function pushBlock() {
  if (!pref('pushkey')) return null;         // the server part is not set up
  if (!able()) return iPhone() ? t('На iPhone спершу додай застосунок на початковий екран і відкрий його звідти.') : null;
  return Notification.permission === 'denied' ? t('Сповіщення заборонено. Дозволь їх для Tsuzuki в налаштуваннях телефона або браузера.') : '';
}

// The server's public key; without it nothing is offered.
let asked = false;
export async function pushReady() {
  if (asked || !navigator.onLine) return;
  asked = true;
  try { pref('pushkey', await rpc('push_key') || ''); } catch { asked = false; }     // no such function yet, or no connection
}

async function subscribe(renew) {
  const { pushManager } = await navigator.serviceWorker.ready;
  let sub = await pushManager.getSubscription();
  if (sub && renew) { await sub.unsubscribe(); sub = null; }
  sub ||= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(pref('pushkey')) });
  const { endpoint, keys } = sub.toJSON();
  await rpc('push_on', { address: endpoint, phone_key: keys.p256dh, phone_secret: keys.auth, lang: getLang() });
  pref('pushed', [app.acct.email, getLang(), endpoint].join(' '));
  return endpoint;
}

// Must be called straight from a tap: phones allow the question about permission only then.
export async function turnOn() {
  if (await Notification.requestPermission() !== 'granted') throw new Error(t('Без дозволу телефона сповіщень не буде.'));
  try {
    const hello = await subscribe(true);
    const r = await fetch(`${SUPABASE.url}/functions/v1/push`, { method: 'POST', body: JSON.stringify({ hello }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(String(r.status));
    pref('push', '1');
  } catch (e) {
    console.warn('push', e);
    await turnOff();
    throw new Error(t('Не вдалося ввімкнути сповіщення. Спробуй пізніше.'));
  }
}

// The phone forgets its address, so nothing can come any more even when the server was not reached.
export async function turnOff({ tell = true } = {}) {
  pref('push', '');
  pref('pushed', '');
  if (!able()) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  if (tell) await rpc('push_off', { address: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// At the start: browsers may change the address by themselves; the language or the account may be another.
export async function keepPush() {
  if (!app.acct.signedIn || !navigator.onLine || !pushOn()) return;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!sub || pref('pushed') !== [app.acct.email, getLang(), sub.endpoint].join(' ')) await subscribe();
  } catch (e) { console.warn('push', e); }       // tried again at the next start
}
