export interface FolderItem {
  folder?: string;
}

// Sample packs (issue #181). The shop is a placeholder until payment exists: the catalog is local, "Kaufen" does not charge anything.

export interface ShopPack {
  id: string;
  name: string;
  artist: string;
  blurb: string;
  /** What is in it, shown as chips. */
  contents: string[];
  tempo: string;
  /** Price in cents; null = not set yet. */
  priceCents: number | null;
  /** The pack is announced, not downloadable yet. */
  soon: boolean;
}

export const SHOP_PACKS: ShopPack[] = [
  {
    id: 'drknss',
    name: 'DRKNSS Pack',
    artist: 'Carl Haze',
    blurb: 'Hard-Techno-Kicks, Rumble, Screeches und Vocal-Chops aus dem DRKNSS-Sound.',
    contents: ['Kicks', 'Rumble', 'Screeches', 'Vocals', 'Loops'],
    tempo: '150–160 BPM',
    priceCents: null,
    soon: true,
  },
];

export const packPriceText = (p: Pick<ShopPack, 'priceCents'>): string => (p.priceCents == null ? 'Preis folgt' : `${(p.priceCents / 100).toFixed(2).replace('.', ',')} €`);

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
