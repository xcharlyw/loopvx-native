import { DRIVE_FILE_SCOPE } from '../config';

/** Sign-in only. Drive is a second step (`connectDrive`), so login does not grant Drive. */
export const LOGIN_SCOPES = 'openid email profile';

/**
 * Scopes an earlier version asked for. A new consent without `include_granted_scopes` issues a token
 * that lists only the new scopes, but the old grant stays on the Google account until it is revoked.
 * `connectDrive` revokes the stored refresh token first (revoking any token for this client revokes the
 * whole grant), then asks again.
 */
export const OLD_SCOPES = ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive'];

/** Identity scopes plus `drive.file`. No `drive.readonly`, no `include_granted_scopes`. */
export function driveConnectScopes(): string {
  return `${LOGIN_SCOPES} ${DRIVE_FILE_SCOPE}`;
}

/**
 * What makes Google return a refresh token. `include_granted_scopes` is intentionally absent:
 * with it, a reconnect would keep `drive.readonly` on the new token.
 */
export const DRIVE_CONNECT_PARAMS: { access_type: string; prompt: string } = { access_type: 'offline', prompt: 'consent' };

/** True when the scope string from `api/drive-token` still contains a scope this app no longer asks for. */
export function googleHasOldScopes(scopes: string | undefined): boolean {
  const granted = (scopes ?? '').split(/\s+/).filter(Boolean);
  return OLD_SCOPES.some((s) => granted.includes(s));
}

/** Shown in Einstellungen (and once as a toast) while the stored token still has an old scope. */
export const DRIVE_RECONNECT_HINT =
  'Dein Google-Konto ist noch mit dem alten Lesezugriff auf das ganze Drive verbunden. „Google Drive neu verbinden“ hebt diesen Zugriff auf und fragt danach nur noch den Ordner LOOPVX ab. Bleibt der alte Eintrag in den Google-Einstellungen stehen, entferne SAMPLEVX unter https://myaccount.google.com/permissions und verbinde danach noch einmal.';
