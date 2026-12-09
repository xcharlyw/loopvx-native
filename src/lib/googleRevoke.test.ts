import { revokeGoogleToken } from './googleRevoke';

describe('revokeGoogleToken', () => {
  it('posts the old refresh token to the revoke endpoint', async () => {
    const fetchFn = jest.fn(async () => new Response(null, { status: 200 }));
    expect(await revokeGoogleToken('1//old', fetchFn as unknown as typeof fetch)).toBe(true);
    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://oauth2.googleapis.com/revoke');
    expect(call[1].method).toBe('POST');
    expect(String(call[1].body)).toBe('token=1%2F%2Fold');
  });

  it('treats an already-revoked token as done, and a dropped connection as not done', async () => {
    const gone = jest.fn(async () => new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400 }));
    expect(await revokeGoogleToken('1//old', gone as unknown as typeof fetch)).toBe(true);
    const dropped = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await revokeGoogleToken('1//old', dropped as unknown as typeof fetch)).toBe(false);
  });
});