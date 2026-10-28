import type { Sample } from '../types';
import { tunesToSplit } from './stemTunes';

const s = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: name, name, category: 'other', addedAt: 1, ...extra });

describe('tunesToSplit', () => {
  const lib = [
    s('Aphøtic - This Is Schranz (Original Mix).mp3', { folder: 'NEW MUSIC SOUNDEO' }),
    s('Sant, KlangKuenstler - Toter Schmetterling (Extended Mix).mp3', { folder: 'Schranz' }),
    s('Kick Loop 155.wav', { duration: 6 }),
    s('Live Set Recording.wav', { duration: 600 }),
    s('Toter Schmetterling - Drums.mp3', { folder: 'Stems Export/Toter Schmetterling', duration: 300 }),
  ];
  it('lists finished tunes and long files, never loops or stems', () => {
    expect(tunesToSplit(lib).map((x) => x.name)).toEqual([
      'Aphøtic - This Is Schranz (Original Mix).mp3',
      'Live Set Recording.wav',
      'Sant, KlangKuenstler - Toter Schmetterling (Extended Mix).mp3',
    ]);
  });
  it('filters by every search word', () => {
    expect(tunesToSplit(lib, 'schmetterling klang').map((x) => x.name)).toEqual(['Sant, KlangKuenstler - Toter Schmetterling (Extended Mix).mp3']);
  });
});
