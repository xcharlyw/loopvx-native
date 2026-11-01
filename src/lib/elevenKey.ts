// The user's own ElevenLabs API key. It lives on this device only (kv `elevenKey`), is sent to the app's server functions in a header
// with every ElevenLabs request (voices, AI vocals, stems) and is never stored on the server. Without a key the server falls back to
// the owner's account, which only the owner's `ALLOWED_EMAILS` may use.
import { db } from '../storage/db';

export const ELEVEN_KEY_HEADER = 'x-elevenlabs-key';

let cached: string | null | undefined;
const listeners = new Set<() => void>();

/** Tidy what the user pasted (spaces, quotes, a leading "xi-api-key:"), or '' when it cannot be a key. */
export function cleanKey(raw: string): string {
  const key = raw.trim().replace(/^xi-api-key\s*[:=]\s*/i, '').replace(/^["'`]+|["'`]+$/g, '').trim();
  return /^[\x21-\x7e]{8,200}$/.test(key) ? key : '';
}

/** "sk_1234…cdef" for showing a stored key without revealing it. */
export function maskKey(key: string): string {
  return key.length <= 10 ? '••••' : `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export async function loadElevenKey(): Promise<string | null> {
  if (cached === undefined) cached = (await db.getKv<string>('elevenKey')) || null;
  return cached;
}

export async function saveElevenKey(raw: string): Promise<boolean> {
  const key = cleanKey(raw);
  if (!key) return false;
  cached = key;
  await db.setKv('elevenKey', key);
  listeners.forEach((l) => l());
  return true;
}

export async function clearElevenKey(): Promise<void> {
  cached = null;
  await db.setKv('elevenKey', '');
  listeners.forEach((l) => l());
}

/** Calls `fn` whenever the key is saved or removed. */
export function onElevenKeyChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Headers to add to a request to the ElevenLabs functions: the user's key, or nothing. */
export async function elevenHeaders(): Promise<Record<string, string>> {
  const key = await loadElevenKey();
  return key ? { [ELEVEN_KEY_HEADER]: key } : {};
}
