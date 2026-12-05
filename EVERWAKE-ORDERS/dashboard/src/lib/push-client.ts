// The phone side of "ring my phone when it's ready" (the waiting page).
// A service worker plus a web-push subscription lets the phone show the alert
// with its own sound and vibration when the screen is off or the guest is in
// another app. Android Chrome does it from the browser tab. An iPhone does it
// only once the page has been added to the Home Screen (iOS 16.4 and later).

export type PushState =
  | 'on'           // this phone will ring
  | 'ready'        // it can: one tap asks for permission
  | 'ios-install'  // an iPhone in Safari: Add to Home Screen first
  | 'denied'       // notifications are blocked for this site
  | 'unsupported'; // this browser has no web push

const SW_URL = '/sw.js';
const SCOPE = '/q/';

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

function hasPush(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

const vapidKey = () => process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';

// what the card should offer right now (no prompts, nothing sent)
export async function pushState(): Promise<PushState> {
  if (!vapidKey()) return 'unsupported';
  if (!hasPush()) return isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'ready';
  try {
    const reg = await navigator.serviceWorker.getRegistration(SCOPE);
    const sub = await reg?.pushManager.getSubscription();
    return sub ? 'on' : 'ready';
  } catch { return 'ready'; }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// One tap: permission → service worker → subscription → saved against this order.
// It must run inside the tap's handler (browsers only ask on a user gesture).
export async function enablePush(token: string, lang: 'ar' | 'en'): Promise<PushState> {
  const state = await pushState();
  if (state === 'unsupported' || state === 'ios-install' || state === 'denied') return state;
  try {
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'ready';
    const reg = await navigator.serviceWorker.register(SW_URL, { scope: SCOPE });
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey()) });
    const r = await fetch(`/api/q/t/${token}/push`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), lang })
    }).then(x => x.json()).catch(() => null) as { ok?: boolean } | null;
    return r?.ok ? 'on' : 'ready';
  } catch {
    return 'ready';
  }
}

// the guest is looking at "ready" on the page: no reminder a minute later
export function markSeen(token: string) {
  fetch(`/api/q/t/${token}/push`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seen: true }), keepalive: true
  }).catch(() => { /* the reminder just goes */ });
}
