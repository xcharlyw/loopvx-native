import type { Sample } from '../types';
import { isStemSample } from './folders';
import { sampleTypeOf } from './sampleType';
import { matchesAll, searchWords } from './browser';

// Which library samples the Stems place offers to split (Karl: on the iPhone the file chooser showed his Drive tunes greyed out, so the
// tunes already in the Library are offered directly). Pure, tested.

/** Longer than this is a song, not a loop (about 48 bars at 155 BPM). */
const SONG_SECONDS = 75;

/** Finished tunes in the library (type Tunes, or longer than a loop), never stems or their parts; filtered by the search words, by name. */
export function tunesToSplit(samples: Sample[], query = '', limit = 40): Sample[] {
  const words = searchWords(query);
  return samples
    .filter((s) => !isStemSample(s) && (sampleTypeOf(s) === 'tune' || (s.duration ?? 0) > SONG_SECONDS))
    .filter((s) => !words.length || matchesAll([s.name, s.folder], words))
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }))
    .slice(0, limit);
}
