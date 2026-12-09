import { DRIVE_CONNECT_PARAMS, DRIVE_RECONNECT_HINT, LOGIN_SCOPES, driveConnectScopes, googleHasOldScopes } from './googleScopes';

describe('google scopes', () => {
  it('asks sign-in for identity only and Drive connect for drive.file, without the old read scope', () => {
    expect(LOGIN_SCOPES).toBe('openid email profile');
    expect(LOGIN_SCOPES).not.toMatch(/drive/);
    expect(driveConnectScopes()).toBe('openid email profile https://www.googleapis.com/auth/drive.file');
    expect(driveConnectScopes()).not.toMatch(/drive\.readonly|(^|\s)https:\/\/www\.googleapis\.com\/auth\/drive$/);
  });

  it('does not send include_granted_scopes, so a reconnect can drop scopes the app no longer asks for', () => {
    expect(DRIVE_CONNECT_PARAMS).toEqual({ access_type: 'offline', prompt: 'consent' });
    expect(Object.keys(DRIVE_CONNECT_PARAMS)).not.toContain('include_granted_scopes');
  });

  it('recognises a stored token that still carries drive.readonly or the full drive scope', () => {
    expect(googleHasOldScopes('openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly')).toBe(true);
    expect(googleHasOldScopes('https://www.googleapis.com/auth/drive')).toBe(true);
    expect(googleHasOldScopes('openid https://www.googleapis.com/auth/drive.file')).toBe(false);
    expect(googleHasOldScopes(undefined)).toBe(false);
    expect(googleHasOldScopes('')).toBe(false);
    expect(DRIVE_RECONNECT_HINT).toMatch(/Google Drive neu verbinden/);
    expect(DRIVE_RECONNECT_HINT).toMatch(/myaccount\.google\.com\/permissions/);
  });
});
