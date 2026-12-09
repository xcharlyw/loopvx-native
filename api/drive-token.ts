// Vercel Function: trades the user's Google refresh token for a short-lived Drive access token.
// Refreshing needs the OAuth client secret, which must never reach the app, so it lives here
// (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET: the same Google client the Supabase login uses).
import { googleProjectNumber } from '../src/lib/googleAppId';
import { authorize, deniedStatus, text } from './_lib/auth';

export async function POST(req: Request): Promise<Response> {
  // trim: a pasted secret often carries a trailing newline or space, which Google answers with invalid_client
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return text(500, 'Google Drive ist auf dem Server nicht eingerichtet (GOOGLE_CLIENT_ID/SECRET fehlen)');
  const denied = await authorize(req);
  if (denied) return text(deniedStatus(denied), denied);

  let refreshToken: string | undefined;
  try {
    refreshToken = ((await req.json()) as { refreshToken?: string }).refreshToken;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  if (!refreshToken) return text(400, 'Google Drive ist nicht verbunden');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; error?: string };
  // invalid_grant: revoked, expired (7 days while the consent screen is in "Testing"), or a different client.
  if (json.error === 'invalid_grant') return text(401, 'Google-Drive-Zugriff abgelaufen, bitte Google Drive neu verbinden');
  // The client ID is public; naming it shows which client the server used (secret never leaves the server).
  if (json.error === 'invalid_client') return text(502, `Google: invalid_client (Server-Client ${clientId}, Secret ${clientSecret.length} Zeichen)`);
  if (!res.ok || !json.access_token) return text(502, `Google: ${json.error ?? res.status}`);
  // scope: what the user granted. A token that still lists drive.readonly gets the reconnect hint.
  // appId: the Cloud project number (public), so the web Picker can call setAppId. drive.file only grants
  // the picked files to this app when that number matches the OAuth client.
  const appId = googleProjectNumber(clientId);
  return Response.json(
    { accessToken: json.access_token, expiresIn: json.expires_in ?? 3600, scope: json.scope, ...(appId ? { appId } : {}) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
