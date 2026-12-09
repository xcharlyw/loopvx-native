import { DRIVE_FILE_SCOPE } from '../config';

/** Sign-in only. Drive is a second step (`connectDrive`), so login does not grant Drive. */
export const LOGIN_SCOPES = 'openid email profile';

/**
 * Scopes an earlier version asked for. A refresh token keeps them until the user reconnects,
 * and Google does not drop them when the app stops requesting them (`include_granted_scopes` is not sent,
 * so the new consent is only the scopes in `driveConnectScopes`).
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
  'Dein Google-Konto ist noch mit dem alten Lesezugriff auf das ganze Drive verbunden. Tippe auf „Google Drive neu verbinden“, damit nur noch der Ordner LOOPVX freigegeben ist.';
