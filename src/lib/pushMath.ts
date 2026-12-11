// Pure helpers for Web Push (tested). The browser parts are in push.web.ts.

export type PushStatus =
  /** No Web Push in this browser / the native app. */
  | 'unsupported'
  /** iPhone/iPad browser tab: Web Push only works in the app added to the Home Screen. */
  | 'install'
  | 'denied'
  | 'off'
  | 'on';

export interface PushEnv {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  /** iPhone / iPad (also iPadOS that says "Macintosh" but has touch). */
  ios: boolean;
  /** Opened from the Home Screen (display-mode standalone / navigator.standalone). */
  standalone: boolean;
  permission: 'default' | 'granted' | 'denied';
  subscribed: boolean;
}

export function pushStatusOf(env: PushEnv): PushStatus {
  if (env.ios && !env.standalone) return 'install';
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return 'unsupported';
  if (env.permission === 'denied') return 'denied';
  return env.permission === 'granted' && env.subscribed ? 'on' : 'off';
}

export function isIosDevice(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` wants. */
export function base64UrlToBytes(value: string): Uint8Array {
  const pad = '='.repeat((4 - (value.length % 4)) % 4);
  const b64 = (value + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The chat room a notification link points at (`/?room=<uuid>`), or null. */
export function roomFromSearch(search: string): string | null {
  const room = new URLSearchParams(search).get('room');
  return room && /^[0-9a-f-]{36}$/i.test(room) ? room : null;
}

export const PUSH_HINT: Record<Exclude<PushStatus, 'on' | 'off'>, string> = {
  unsupported: 'Dieser Browser kann keine Benachrichtigungen empfangen.',
  install: 'Am iPhone gehen Benachrichtigungen nur in der App am Home-Bildschirm: in Safari auf Teilen → „Zum Home-Bildschirm“, dann SAMPLEVX von dort öffnen.',
  denied: 'Benachrichtigungen sind für SAMPLEVX blockiert. Erlaube sie in den Einstellungen des Browsers bzw. des iPhones (Mitteilungen → SAMPLEVX).',
};
