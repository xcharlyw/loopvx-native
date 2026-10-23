import { base64UrlToBytes, isIosDevice, pushStatusOf, roomFromSearch, type PushEnv } from './pushMath';

const env = (patch: Partial<PushEnv> = {}): PushEnv => ({
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  ios: false,
  standalone: false,
  permission: 'default',
  subscribed: false,
  ...patch,
});

describe('push status', () => {
  it('asks iPhone users to add the app to the Home Screen first', () => {
    expect(pushStatusOf(env({ ios: true, hasPushManager: false }))).toBe('install');
    expect(pushStatusOf(env({ ios: true, standalone: true }))).toBe('off');
  });
  it('knows unsupported, blocked, off and on', () => {
    expect(pushStatusOf(env({ hasPushManager: false }))).toBe('unsupported');
    expect(pushStatusOf(env({ permission: 'denied' }))).toBe('denied');
    expect(pushStatusOf(env({ permission: 'granted' }))).toBe('off');
    expect(pushStatusOf(env({ permission: 'granted', subscribed: true }))).toBe('on');
  });
  it('recognises iPhones and iPads (also iPadOS as "Macintosh" with touch)', () => {
    expect(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false);
  });
});

describe('push helpers', () => {
  it('decodes a base64url VAPID key', () => {
    expect(Array.from(base64UrlToBytes('AQID_-8'))).toEqual([1, 2, 3, 255, 239]);
  });
  it('reads the room of a notification link', () => {
    expect(roomFromSearch('?room=5b0c6a4e-6d43-4d2c-9d0e-2f9a1c7b8e10')).toBe('5b0c6a4e-6d43-4d2c-9d0e-2f9a1c7b8e10');
    expect(roomFromSearch('?room=<script>')).toBeNull();
    expect(roomFromSearch('')).toBeNull();
  });
});
