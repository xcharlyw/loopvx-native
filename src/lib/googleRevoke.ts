const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

/**
 * Revokes a Google refresh token. For one user and one OAuth client, revoking any token revokes the
 * whole grant, including a newer token from a later consent. Call this with the old token before the
 * new consent, never after. 400 means the token is already gone, which is the same outcome.
 */
export async function revokeGoogleToken(token: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn(REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    });
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}
