export interface FolderItem {
  folder?: string;
}

// Sample packs (issues #181, #186). The catalogue lives in Supabase (supabase/packs.sql), the owner list too; this file is the pure part.

export type PackGenre = 'Hard Techno' | 'Hard Bounce' | 'Hard Groove' | 'Schranz';
export type PackCategory = 'kick' | 'synth' | 'top' | 'vocal' | 'other';

/** A catalogue row as the app uses it (prices in euro cents). */
export interface ShopPack {
  id: string;
  title: string;
  artist: string;
  label: string;
  genre: PackGenre;
  bpmMin: number | null;
  bpmMax: number | null;
  key: string | null;
  priceWeb: number;
  priceIos: number | null;
  coverUrl: string | null;
  previewUrl: string | null;
  description: string;
  licence: string;
  /** Number of files and per library category, from pack_items. */
  itemCount: number;
  categories: Partial<Record<PackCategory, number>>;
}

/** A row of `pack_items` (metadata only: the files are in a private bucket). */
export interface PackItemMeta {
  id: string;
  name: string;
  category: PackCategory;
  folder: string | null;
  bpm: number | null;
  key: string | null;
  size: number | null;
}

const CATEGORY_LABEL: Record<PackCategory, string> = { kick: 'Kicks', synth: 'Synths', top: 'Tops', vocal: 'Vocals', other: 'Sonstiges' };

const PACK_CATEGORIES = new Set<string>(['kick', 'synth', 'top', 'vocal', 'other']);
export const asPackCategory = (v: unknown): PackCategory => (typeof v === 'string' && PACK_CATEGORIES.has(v) ? (v as PackCategory) : 'other');

export const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

/** Web price text. 0 = "Gratis" (only a test pack should have it). */
export const packPriceText = (p: Pick<ShopPack, 'priceWeb'>): string => (p.priceWeb <= 0 ? 'Gratis' : euro(p.priceWeb));
export const packIosPriceText = (p: Pick<ShopPack, 'priceIos'>): string => (p.priceIos == null ? 'Preis folgt' : euro(p.priceIos));

export function packTempoText(p: Pick<ShopPack, 'bpmMin' | 'bpmMax'>): string {
  if (p.bpmMin == null && p.bpmMax == null) return '';
  if (p.bpmMin == null || p.bpmMax == null || p.bpmMin === p.bpmMax) return `${p.bpmMin ?? p.bpmMax} BPM`;
  return `${p.bpmMin}–${p.bpmMax} BPM`;
}

/** "12 Kicks · 4 Vocals", biggest group first. */
export function packContentsText(p: Pick<ShopPack, 'categories'>): string {
  return (Object.entries(p.categories) as [PackCategory, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `${n} ${CATEGORY_LABEL[c]}`)
    .join(' · ');
}

/** Builds the app's pack from a `packs` row (with its items) as PostgREST answers it. Returns null for a row that is not usable. */
export function packFromRow(row: Record<string, unknown>, items: { category: unknown }[] = []): ShopPack | null {
  const id = typeof row.id === 'string' ? row.id : '';
  const title = typeof row.title === 'string' ? row.title : '';
  if (!id || !title) return null;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const categories: Partial<Record<PackCategory, number>> = {};
  for (const it of items) {
    const c = asPackCategory(it.category);
    categories[c] = (categories[c] ?? 0) + 1;
  }
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  return {
    id,
    title,
    artist: str(row.artist) ?? '',
    label: str(row.label) ?? '',
    genre: (str(row.genre) as PackGenre) ?? 'Hard Techno',
    bpmMin: num(row.bpm_min),
    bpmMax: num(row.bpm_max),
    key: str(row.key),
    priceWeb: num(row.price_web) ?? 0,
    priceIos: num(row.price_ios),
    coverUrl: str(row.cover_url),
    previewUrl: str(row.preview_url),
    description: str(row.description) ?? '',
    licence: str(row.licence) ?? '',
    itemCount: items.length,
    categories,
  };
}

export const packSampleId = (itemId: string) => `pack:${itemId}`;
export const isPackSample = (s: { id: string }) => s.id.startsWith('pack:');

/** The library sample of a pack file. The folder is the pack's title, so "Meine Packs" and the folder browser show it. */
export function packSampleOf(item: { id: string; name: string; category: PackCategory; folder: string | null; bpm: number | null; key: string | null; size: number | null }, packTitle: string, now = Date.now()) {
  const folder = [packTitle.replace(/\//g, '-'), item.folder?.replace(/\//g, '-')].filter(Boolean).join('/');
  return {
    id: packSampleId(item.id),
    name: item.name,
    category: item.category,
    bpm: item.bpm ?? undefined,
    key: item.key ?? undefined,
    folder,
    size: item.size ?? undefined,
    addedAt: now,
  };
}

/** What the buy button can do right now. Money is only ever moved by Stripe on the server: no state here means "paid". */
export type BuyState = 'owned' | 'signin' | 'web' | 'setup' | 'ios';
export function buyState(o: { owned: boolean; signedIn: boolean; platform: 'web' | 'ios' | 'android'; stripe: boolean | null }): BuyState {
  if (o.owned) return 'owned';
  if (!o.signedIn) return 'signin';
  if (o.platform !== 'web') return 'ios'; // Apple IAP / the web are the only routes, see docs/PACKS.md
  return o.stripe ? 'web' : 'setup';
}

export interface MyPack {
  /** The top-level library folder. */
  folder: string;
  count: number;
}

/** "My packs" = the top-level folders of the library that hold samples (the Drive import and Splice name them after the pack), biggest first. */
export function myPacks(samples: FolderItem[]): MyPack[] {
  const counts = new Map<string, number>();
  for (const s of samples) {
    const top = (s.folder ?? '').split('/')[0].trim();
    if (!top) continue;
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  return [...counts.entries()].map(([folder, count]) => ({ folder, count })).sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder));
}
