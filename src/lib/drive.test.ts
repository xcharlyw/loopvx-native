import { DriveAuthError, copyFile, driveGrantedScope, forgetDriveToken, multipartBody } from './drive';
import { googleHasOldScopes } from './googleScopes';
import * as supabase from './supabase';

jest.mock('./supabase', () => ({ getGoogleRefreshToken: jest.fn(), getSession: jest.fn() }));

describe('DriveAuthError', () => {
  it('sets its name, so a custom server message is still a sign-in error', () => {
    const error = new DriveAuthError('token exchange failed');
    expect(error.name).toBe('DriveAuthError');
    expect(error.message).toBe('token exchange failed');
  });
});

describe('multipartBody', () => {
  it('frames metadata and content as multipart/related', () => {
    const { body, contentType } = multipartBody({ name: 'a.json', appProperties: { pid: '1' } }, new Uint8Array([104, 105]), 'application/json', 'B');
    expect(contentType).toBe('multipart/related; boundary=B');
    expect(new TextDecoder().decode(body)).toBe(
      '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"a.json","appProperties":{"pid":"1"}}\r\n' +
        '--B\r\nContent-Type: application/json\r\n\r\nhi\r\n--B--',
    );
  });

  it('keeps binary content byte for byte', () => {
    const data = new Uint8Array([0, 255, 13, 10, 45, 45]);
    const { body } = multipartBody({}, data, 'audio/wav', 'B');
    const head = new TextEncoder().encode('--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--B\r\nContent-Type: audio/wav\r\n\r\n').length;
    expect([...body.slice(head, head + data.length)]).toEqual([...data]);
  });
});

describe('granted scope and a missing original', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => forgetDriveToken());
  afterEach(() => {
    globalThis.fetch = realFetch;
    forgetDriveToken();
  });

  function drive(status: number, body: string) {
    (supabase.getGoogleRefreshToken as jest.Mock).mockResolvedValue('1//r');
    (supabase.getSession as jest.Mock).mockResolvedValue({ access_token: 'sb' });
    globalThis.fetch = jest.fn(async (url: string) => {
      if (String(url).includes('drive-token')) {
        return new Response(JSON.stringify({ accessToken: 'ya29', expiresIn: 3600, scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  }

  it('remembers the scope the token endpoint returned, including an old drive.readonly grant', async () => {
    drive(404, JSON.stringify({ error: { code: 404, message: 'File not found: x.', errors: [{ reason: 'notFound' }] } }));
    await expect(copyFile('gone', { name: 'a.wav' })).rejects.toMatchObject({ name: 'DriveRequestError', status: 404, missing: true });
    const scope = await driveGrantedScope();
    expect(scope).toMatch(/drive\.readonly/);
    expect(googleHasOldScopes(scope ?? undefined)).toBe(true);
  });

  it('has no scope when Drive is not connected', async () => {
    (supabase.getGoogleRefreshToken as jest.Mock).mockResolvedValue(null);
    (supabase.getSession as jest.Mock).mockResolvedValue(null);
    expect(await driveGrantedScope()).toBeNull();
  });
});
