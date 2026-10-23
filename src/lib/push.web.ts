// Web Push in the browser / the Home Screen app: service worker public/sw.js, subscription stored through
// the save_push_subscription database function, pushes sent by api/push.ts.
import { PUSH_ENDPOINT } from '../config';
import { PUSH_HINT, base64UrlToBytes, isIosDevice, pushStatusOf, roomFromSearch, type PushStatus } from './pushMath';
import { supabase } from './supabase';

export { PUSH_HINT, type PushStatus };

function swSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!swSupported()) return null;
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

function envNow(subscribed: boolean) {
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    hasServiceWorker: swSupported(),
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    ios: isIosDevice(navigator.userAgent, navigator.maxTouchPoints ?? 0),
    standalone: window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true,
    permission: 'Notification' in window ? Notification.permission : ('default' as const),
    subscribed,
  };
}

export async function pushStatus(): Promise<PushStatus> {
  if (typeof window === 'undefined') return 'unsupported';
  const reg = swSupported() ? await navigator.serviceWorker.getRegistration('/') : undefined;
  const sub = reg && 'pushManager' in reg ? await reg.pushManager.getSubscription() : null;
  return pushStatusOf(envNow(!!sub));
}

/**
 * Must run inside a tap: the permission prompt is the first thing awaited, because iOS only shows it while
 * the tap's user activation lasts.
 */
export async function enablePush(): Promise<PushStatus> {
  if (typeof window === 'undefined') return 'unsupported';
  const quick = pushStatusOf(envNow(false));
  if (quick === 'unsupported' || quick === 'install' || quick === 'denied') return quick;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const keyRes = await fetch(PUSH_ENDPOINT);
  if (!keyRes.ok) throw new Error((await keyRes.text().catch(() => '')) || 'Benachrichtigungen sind auf dem Server noch nicht eingerichtet');
  const { publicKey } = (await keyRes.json()) as { publicKey: string };
  const reg = await registration();
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an older server key would be rejected by the push service: renew it.
  const key = base64UrlToBytes(publicKey);
  const current = sub?.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  const { error } = await supabase().rpc('save_push_subscription', {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
  });
  if (error) throw new Error(error.message);
  return 'on';
}

export async function disablePush(): Promise<void> {
  const reg = swSupported() ? await navigator.serviceWorker.getRegistration('/') : undefined;
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

/**
 * Calls `open` with the room of a tapped notification: once for the link the app was opened with
 * (`/?room=…`, then removed from the address bar) and again whenever the service worker focuses this window.
 */
export function watchNotificationTaps(open: (roomId: string) => void): void {
  if (typeof window === 'undefined') return;
  const fromUrl = roomFromSearch(window.location.search);
  if (fromUrl) {
    window.history.replaceState(null, '', window.location.pathname);
    open(fromUrl);
  }
  if (!swSupported()) return;
  // Keep the worker registered so a subscription made earlier keeps working after an update.
  void navigator.serviceWorker.getRegistration('/').then((reg) => reg?.update().catch(() => undefined));
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: string; url?: string } | undefined;
    if (data?.type !== 'loopvx-open' || !data.url) return;
    const room = roomFromSearch(new URL(data.url, window.location.origin).search);
    if (room) open(room);
  });
}
