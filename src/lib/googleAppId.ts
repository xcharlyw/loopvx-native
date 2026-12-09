/**
 * The Cloud project number Google's Picker needs as `setAppId` for `drive.file`.
 * A web client id looks like `1234567890-abc.apps.googleusercontent.com`: the number is the part before the first `-`.
 * A value that is already just the number is accepted too.
 */
export function googleProjectNumber(clientId: string | null | undefined): string | null {
  const prefix = (clientId ?? '').trim().split('-')[0];
  return /^\d+$/.test(prefix) ? prefix : null;
}

/**
 * Which project number the Picker should send. A numeric override (EXPO_PUBLIC_GOOGLE_APP_ID) wins.
 * Otherwise the number is derived from the OAuth client id, or from the project number the server derived from it.
 */
export function pickerAppId(override: string | null | undefined, clientId: string | null | undefined): string | null {
  const custom = (override ?? '').trim();
  if (/^\d+$/.test(custom)) return custom;
  return googleProjectNumber(clientId);
}
