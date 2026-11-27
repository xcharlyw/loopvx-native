import { Platform } from 'react-native';
import { getSession, supabase } from './supabase';

// Keys for the Ableton devices (Max for Live: AI Vocals, AI Arranger). Made in the database (supabase/plugin.sql), shown once,
// pasted into a device; the server functions accept them in place of a session (api/_lib/auth.ts). Only the hash is stored.

export interface PluginKey {
  id: string;
  label: string;
  created_at: string;
  last_used: string | null;
}

/** Where the web build serves the devices (built by scripts/build-ableton.js). */
export const ABLETON_ZIP = '/ableton/LOOPVX-Ableton.zip';

export const PLUGIN_KEY_RE = /^lvx_[0-9a-f]{48}$/;

async function signedIn() {
  if (!(await getSession())) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
}

export async function createPluginKey(label = 'Ableton'): Promise<string> {
  await signedIn();
  const { data, error } = await supabase().rpc('create_plugin_token', { p_label: label });
  if (error) throw new Error(/too many/.test(error.message) ? 'Höchstens 10 Schlüssel: lösche zuerst einen alten.' : `Schlüssel nicht erstellt: ${error.message}`);
  if (typeof data !== 'string' || !PLUGIN_KEY_RE.test(data)) throw new Error('Der Server hat keinen gültigen Schlüssel geliefert.');
  return data;
}

export async function listPluginKeys(): Promise<PluginKey[]> {
  await signedIn();
  const { data, error } = await supabase().from('plugin_tokens').select('id,label,created_at,last_used').order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as PluginKey[];
}

export async function deletePluginKey(id: string): Promise<void> {
  await signedIn();
  const { error } = await supabase().from('plugin_tokens').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/** Copies text where the platform lets a page do it (web); false when it could not. */
export async function copyText(text: string): Promise<boolean> {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** "27.11.2026" for a key's dates (German, short). */
export function shortDate(iso: string | null): string {
  if (!iso) return 'nie';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}
