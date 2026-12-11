/** Pure helpers for the e-mail / password login (no Supabase import, so jest can load it). */

/** German text for a failed e-mail sign-in. Supabase answers "Invalid login credentials" for a wrong password and an unknown user alike. */
export function emailSignInError(message: string | undefined | null): string {
  const m = (message ?? '').toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid credentials')) return 'E-Mail oder Passwort stimmt nicht.';
  if (m.includes('email not confirmed')) return 'Die E-Mail-Adresse ist noch nicht bestätigt.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Keine Verbindung. Prüfe dein Netz und versuche es erneut.';
  return 'Anmeldung fehlgeschlagen. Bitte versuche es erneut.';
}

/** Validation before any request is made; returns the German problem or null. */
export function emailFormProblem(email: string, password: string): string | null {
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Bitte gib eine gültige E-Mail-Adresse ein.';
  if (!password) return 'Bitte gib dein Passwort ein.';
  return null;
}

/** True when the account has no Google identity: Drive sync cannot be connected for it. */
export function isEmailOnlyUser(user: { app_metadata?: { provider?: string; providers?: string[] } } | null | undefined): boolean {
  if (!user) return false;
  const providers = user.app_metadata?.providers ?? (user.app_metadata?.provider ? [user.app_metadata.provider] : []);
  return providers.length > 0 && !providers.includes('google');
}
