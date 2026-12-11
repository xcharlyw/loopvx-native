// Pack shop runtime (issue #186): catalogue + ownership from Supabase (RLS), checkout and file URLs through api/packs.ts.
// Ownership is only READ here. It is written by the server after Stripe confirms the payment; nothing in the app can unlock a pack.
import { Platform } from 'react-native';
import type { AudioBuffer } from 'react-native-audio-api';
import { engine } from '../audio/engine';
import { PACKS_ENDPOINT } from '../config';
import type { Sample } from '../types';
import { asPackCategory, packFromRow, packSampleOf, type PackItemMeta, type ShopPack } from './packs';
import { previewSource, storeSampleAudio } from './samples';
import { fileExtension } from './sharing';
import { getState, setSamples } from './store';
import { getSession, supabase } from './supabase';

export interface PackOrder {
  id: string;
  packId: string;
  status: 'pending' | 'paid' | 'expired' | 'refunded';
  amountCents: number;
  createdAt: string;
  paidAt: string | null;
}

export const shopPlatform = (): 'web' | 'ios' | 'android' => (Platform.OS === 'web' ? 'web' : Platform.OS === 'ios' ? 'ios' : 'android');

export async function loadCatalog(): Promise<ShopPack[]> {
  const { data, error } = await supabase().from('packs').select('*, pack_items(category)').eq('status', 'published').order('created_at', { ascending: false });
  if (error) throw new Error(`Shop nicht erreichbar (${error.message}). Ist supabase/packs.sql ausgeführt?`);
  return (data ?? []).map((r) => packFromRow(r as Record<string, unknown>, ((r as { pack_items?: { category: unknown }[] }).pack_items ?? []))).filter((p): p is ShopPack => !!p);
}

export async function loadItems(packId: string): Promise<PackItemMeta[]> {
  const { data, error } = await supabase().from('pack_items').select('id,name,category,folder,bpm,key,size_bytes').eq('pack_id', packId).order('sort').order('name');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ id: r.id as string, name: r.name as string, category: asPackCategory(r.category), folder: (r.folder as string | null) ?? null, bpm: (r.bpm as number | null) ?? null, key: (r.key as string | null) ?? null, size: (r.size_bytes as number | null) ?? null }));
}

/** The pack ids this account owns (RLS: own rows only). Empty when signed out. */
export async function loadOwned(): Promise<string[]> {
  if (!(await getSession())) return [];
  const { data, error } = await supabase().from('pack_entitlements').select('pack_id');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.pack_id as string);
}

export async function loadOrders(): Promise<PackOrder[]> {
  if (!(await getSession())) return [];
  const { data, error } = await supabase().from('pack_orders').select('id,pack_id,status,amount_cents,created_at,paid_at').order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ id: r.id as string, packId: r.pack_id as string, status: r.status as PackOrder['status'], amountCents: r.amount_cents as number, createdAt: r.created_at as string, paidAt: (r.paid_at as string | null) ?? null }));
}

/** Is Stripe set up on the server? null = unknown (offline). */
export async function stripeConfigured(): Promise<boolean | null> {
  try {
    const res = await fetch(`${PACKS_ENDPOINT}?action=config`);
    return res.ok ? Boolean(((await res.json()) as { stripe?: boolean }).stripe) : null;
  } catch {
    return null;
  }
}

async function call(body: object): Promise<Response> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden');
  return fetch(PACKS_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body) });
}

/** Opens Stripe's hosted checkout (web only). The page comes back with ?pack=<id>&checkout=success; ownership then shows up once the webhook arrived. */
export async function startCheckout(packId: string): Promise<void> {
  if (Platform.OS !== 'web') throw new Error('Der Kauf läuft im Web. Dieselbe Anmeldung schaltet das Pack hier frei.');
  const res = await call({ action: 'checkout', packId });
  if (!res.ok) throw new Error((await res.text()) || 'Kasse konnte nicht geöffnet werden');
  const { url } = (await res.json()) as { url?: string };
  if (!url) throw new Error('Kasse konnte nicht geöffnet werden');
  window.location.assign(url);
}

/**
 * Downloads an owned pack into the library (folder = pack title). The server re-checks ownership and only then signs the file URLs, so
 * a pack that is not owned answers 403 and nothing is stored. Files already in the library are skipped. Returns how many were added.
 */
export async function unlockPack(packId: string, onProgress?: (done: number, total: number) => void): Promise<number> {
  const res = await call({ action: 'files', packId });
  if (!res.ok) throw new Error((await res.text()) || 'Pack konnte nicht geladen werden');
  const { title, items } = (await res.json()) as { title: string; items: { id: string; name: string; category: string; folder: string | null; bpm: number | null; key: string | null; size: number | null; url: string | null }[] };
  let added = 0;
  let done = 0;
  for (const it of items) {
    onProgress?.(done++, items.length);
    if (getState().samples.some((s) => s.id === `pack:${it.id}`) || !it.url) continue;
    const file = await fetch(it.url);
    if (!file.ok) throw new Error(`Download von "${it.name}" fehlgeschlagen`);
    const sample = await storeSampleAudio(packSampleOf({ ...it, category: asPackCategory(it.category) }, title) as Sample, await file.arrayBuffer(), fileExtension(it.name) || 'wav');
    setSamples([...getState().samples.filter((x) => x.id !== sample.id), sample]);
    added++;
  }
  onProgress?.(items.length, items.length);
  return added;
}

// ---------------- preview (public bucket, no entitlement needed) ----------------

const previewBuffers = new Map<string, AudioBuffer>();
let playing: string | null = null;
export const previewingPack = (): string | null => playing;

/** Plays or stops a pack's preview. Returns the id now playing (null = stopped). */
export async function togglePackPreview(pack: ShopPack): Promise<string | null> {
  if (playing === pack.id) {
    engine.stopPreview();
    playing = null;
    return null;
  }
  if (!pack.previewUrl) throw new Error('Für dieses Pack gibt es noch keine Vorschau');
  let buffer = previewBuffers.get(pack.id);
  if (!buffer) {
    const res = await fetch(pack.previewUrl);
    if (!res.ok) throw new Error('Vorschau nicht erreichbar');
    buffer = await engine.decodePreview(await previewSource(`pack-${pack.id}`, await res.arrayBuffer(), fileExtension(pack.previewUrl.split('?')[0]) || 'mp3'));
    previewBuffers.set(pack.id, buffer);
  }
  playing = pack.id;
  await engine.startPreview(buffer, undefined, getState().project.bpm);
  return playing;
}

export function stopPackPreview(): void {
  if (playing) engine.stopPreview();
  playing = null;
}
