import type { SampleCategory } from '../types';

// Which library category a sample belongs to, read from its file name and folder (Karl: "adjust the library sorting so a sample is
// labelled correctly when I load it"). Pure, tested. The old check looked for fragments anywhere in the text, so "stops" was a top
// loop ("tops"), "that" a hat, "override" a ride, "sharp" an arp, and a pack called "Vocal Pack" made every file a vocal. Now whole
// words count (camelCase and "_" - + . split them), the file name decides first, and the folder only answers for a name that says
// nothing (nearest folder first).

const words = (text: string): string[] =>
  text
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // KickLoop -> Kick Loop
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const set = (list: string) => new Set(list.split(' '));
const VOCAL = set('vocal vocals vox acapella acappella accapella voice voices spoken speech rap chant chants shout shouts lyric lyrics phrase phrases');
const KICK = set('kick kicks kik bd bassdrum kickdrum rumble rumbles rumbling');
const TOP = set('hat hats hihat hihats hh openhat closedhat snare snares clap claps rim rimshot rimshots perc percs percussion shaker shakers tambourine ride cymbal cymbals tom toms conga congas bongo bongos tops toploop');
const FX = set('impact impacts riser risers uplifter uplifters downlifter downlifters sweep sweeps whoosh fx sfx transition transitions crash atmos atmosphere texture textures ambience foley noise');
const SYNTH = set('synth synths lead leads pluck plucks arp arps arpeggio arpeggios screech screeches acid stab stabs pad pads chord chords hoover hoovers reese bass basses bassline basslines sub subs melody melodies melodic music riff riffs saw keys piano organ string strings mentasm siren sirens');

/** Phrases across word borders: "no kick", "without kick", "top loop" and "drums loop no kick" are tops, not kicks. */
function noKickPhrase(w: string[]): boolean {
  const joined = ` ${w.join(' ')} `;
  return / (no|without|minus|sans) kick /.test(joined) || / nokick /.test(joined) || / top (loop|loops) /.test(joined) || / (hat|hats|perc|percussion) (loop|loops) /.test(joined);
}

/** The category the words name, or undefined when they name none. Order: top phrases, vocal, kick, top, effect, synth, a lone "hook". */
function categoryOfWords(w: string[]): SampleCategory | undefined {
  if (!w.length) return undefined;
  if (noKickPhrase(w)) return 'top';
  const has = (list: Set<string>) => w.some((x) => list.has(x));
  if (has(VOCAL)) return 'vocal';
  if (has(KICK)) return 'kick';
  if (has(TOP)) return 'top';
  if (has(FX)) return 'other';
  if (has(SYNTH)) return 'synth';
  // "Hook" alone is a vocal hook in most packs; next to a synth word it was a synth riff and has been caught above.
  if (w.includes('hook') || w.includes('hooks')) return 'vocal';
  return undefined;
}

/** How many folders above the file are read when the name says nothing (the pack folder up top is usually a brand, not a sound). */
const FOLDER_DEPTH = 2;

/** The category the name (else the nearest folders) names, or undefined when they say nothing at all (an effect word is a real answer: 'other'). */
export function categoryHint(name: string, folder = ''): SampleCategory | undefined {
  const byName = categoryOfWords(words(name));
  if (byName) return byName;
  const parts = folder.split('/').filter(Boolean).reverse().slice(0, FOLDER_DEPTH);
  for (const part of parts) {
    const byFolder = categoryOfWords(words(part));
    if (byFolder) return byFolder;
  }
  return undefined;
}

export const parseCategory = (name: string, folder = ''): SampleCategory => categoryHint(name, folder) ?? 'other';
