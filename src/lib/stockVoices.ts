import type { StockVoice, Voice } from './voices';

/** Keep an ElevenLabs voice in the voice row. Same id replaces. */
export const withStockVoice = (voices: Voice[], v: StockVoice, now = Date.now()): Voice[] => [
  ...voices.filter((x) => x.id !== v.id),
  { id: v.id, name: v.name, addedAt: now, kind: 'stock' },
];

/** The ElevenLabs voices not yet in the voice row, ready-made ones first, then by name. */
export function stockChoices(offered: StockVoice[], have: Voice[]): StockVoice[] {
  const known = new Set(have.map((v) => v.id));
  const rank = (v: StockVoice) => (v.category === 'premade' ? 0 : 1);
  return offered.filter((v) => !known.has(v.id)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
