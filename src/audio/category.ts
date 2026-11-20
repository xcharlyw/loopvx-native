import type { SampleCategory, SampleType } from '../types';

// What a sample is, read from its file name and folder (Karl: "the library should be sorted like Kick, Bass, Rumble, Punch, Drums, Closed Hihat,
// Open Hihat, Tops, Claps, Snares, Rides, Fx, Percussions, Grooves, Leads, Pads, Vocal"). Pure, tested. Whole words count (camelCase and
// "_" - + . split them), not fragments: "Stops" is no top loop, "That" no hat, "Override" no ride. The file name decides first; the two nearest
// folders answer only for a name that says nothing (a pack folder "Hard Vocal Pack" does not make its kicks vocals).
// The fine type (`SampleType`) is what the library shows and what decides the track a sample is loaded onto; the coarse category
// (`SampleCategory`: kick / top / synth / vocal / other) is derived from it and is what the arranger works with.

export const SAMPLE_TYPES: SampleType[] = ['kick', 'bass', 'rumble', 'punch', 'drums', 'schranz', 'body', 'attack', 'gate', 'closedhat', 'openhat', 'top', 'clap', 'snare', 'ride', 'fx', 'perc', 'groove', 'lead', 'acid', 'melodic', 'seq', 'screech', 'pad', 'vocal', 'tune'];

/** Karl's names for the library and for the tracks a sample is loaded onto. */
export const TYPE_LABEL: Record<SampleType, string> = {
  kick: 'Kick',
  bass: 'Bass',
  rumble: 'Rumble',
  punch: 'Punch',
  drums: 'Drums',
  schranz: 'Schranz',
  body: 'Body',
  attack: 'Attack',
  gate: 'GateFx',
  closedhat: 'Closed Hihat',
  openhat: 'Open Hihat',
  top: 'Tops',
  clap: 'Claps',
  snare: 'Snares',
  ride: 'Rides',
  fx: 'Fx',
  perc: 'Percussions',
  groove: 'Grooves',
  lead: 'Leads',
  acid: 'Acid',
  melodic: 'Melodic',
  seq: 'Seq',
  screech: 'Screech',
  pad: 'Pads',
  vocal: 'Vocal',
  tune: 'Tunes',
};

/**
 * The coarse category of each type. A full drum loop is "other", not a top loop: it carries its own kick, and on the Top Loop track it would
 * play a second kick. A bass is "synth" like before (the arranger keeps low end out of the synth loops through `isLowEnd`).
 */
export const TYPE_CATEGORY: Record<SampleType, SampleCategory> = {
  kick: 'kick',
  punch: 'kick',
  rumble: 'kick',
  bass: 'synth',
  drums: 'other',
  body: 'other', // the parts of a kick builder are layers to build a kick from: no kick, no top loop
  attack: 'other',
  gate: 'other',
  schranz: 'other', // its own track: a schranz loop carries its own kick, so it is no top loop and no finished kick
  closedhat: 'top',
  openhat: 'top',
  top: 'top',
  clap: 'top',
  snare: 'top',
  ride: 'top',
  perc: 'top',
  groove: 'top',
  fx: 'other',
  lead: 'synth',
  acid: 'synth',
  melodic: 'synth',
  seq: 'synth',
  screech: 'synth',
  pad: 'synth',
  vocal: 'vocal',
  tune: 'other', // a finished tune is neither a loop to build with nor a part of one
};

const words = (text: string): string[] =>
  text
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // KickLoop -> Kick Loop
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const set = (list: string) => new Set(list.split(' '));
const VOCAL = set('vocal vocals vox acapella acappella accapella voice voices spoken speech rap chant chants shout shouts lyric lyrics phrase phrases');
const KICK = set('kick kicks kik bd bassdrum kickdrum');
const SCHRANZ = set('schranz');
const BUILDER = set('builder');
const DRIVE = set('drive');
const BODY = set('body');
const ATTACK = set('attack');
const GATE = set('gate gates gatefx');
const RUMBLE = set('rumble rumbles rumbling');
const PUNCH = set('punch punchy punches');
const HAT = set('hat hats hihat hihats hh');
const OPEN_HAT = set('openhat openhats oh');
const CLOSED_HAT = set('closedhat closedhats ch');
const CLAP = set('clap claps');
const SNARE = set('snare snares snr rim rimshot rimshots');
const RIDE = set('ride rides cymbal cymbals');
const TOP = set('top tops toploop toploops');
const GROOVE = set('groove grooves');
const PERC = set('perc percs percussion percussions shaker shakers tambourine tamb tom toms conga congas bongo bongos cowbell clave');
const DRUMS = set('drum drums drumloop drumloops beat beats');
const FX = set('impact impacts riser risers uplifter uplifters downlifter downlifters sweep sweeps whoosh fx sfx transition transitions crash crashes atmos atmosphere texture textures ambience foley noise');
const BASS = set('bass basses bassline basslines sub subs 808 reese');
const PAD = set('pad pads chord chords');
const SCREECH = set('screech screeches screeching');
const ACID = set('acid 303');
const SEQ = set('seq seqs sequence sequences sequenced');
const MELODIC = set('melodic melody melodies riff riffs');
const LEAD = set('synth synths lead leads pluck plucks arp arps arpeggio arpeggios stab stabs hoover hoovers music saw keys piano organ string strings mentasm siren sirens');

/** Phrases across word borders: "no kick", "without kick" and "top loop" are tops, not kicks. */
function noKickPhrase(w: string[]): boolean {
  const joined = ` ${w.join(' ')} `;
  return / (no|without|minus|sans) kick /.test(joined) || / nokick /.test(joined) || / top (loop|loops) /.test(joined);
}

/**
 * The type the words name, or undefined when they name none. Order: vocal, "no kick / top loop", kick (a kick with rumble or bass in its name is
 * a finished kick, with "punch" a punch), rumble, the hats (open before closed, a plain hat is closed), claps, snares, rides, tops, grooves,
 * percussion, a drum loop, effects, bass, pads, leads, a lone "hook" (vocal), a lone "punch".
 */
function typeOfWords(w: string[]): SampleType | undefined {
  if (!w.length) return undefined;
  const has = (list: Set<string>) => w.some((x) => list.has(x));
  if (has(VOCAL)) return 'vocal';
  if (noKickPhrase(w)) return 'top';
  // The layers of a kick builder pack ("KICK_BUILDER_INDUSTRIAL_ATTACK / BODY / GATE / RUMBLE") are no finished kicks.
  if (has(KICK) || has(BUILDER) || has(SCHRANZ)) {
    if (has(ATTACK)) return 'attack';
    if (has(BODY)) return 'body';
    if (has(GATE)) return 'gate';
    if ((has(BUILDER) || has(SCHRANZ)) && has(RUMBLE)) return 'rumble';
  }
  // A Schranz kick loop or shot ("RY_INFERNO_SCHRANZ_KICK_LOOP_155") is a kick like any other (Karl's Schranz tunes had no kick: these
  // names came in as type Schranz, category Other). A kick builder's "Schranz Drive" layer stays its own type.
  if (has(SCHRANZ) && has(KICK) && !has(BUILDER) && !has(DRIVE)) return has(PUNCH) ? 'punch' : 'kick';
  // Any other schranz sound (loops, "Schranz Drive") has its own type; "Schranz Attack" and "Schranz Body" were caught above as Attack and Body.
  if (has(SCHRANZ)) return 'schranz';
  if (has(KICK)) return has(PUNCH) ? 'punch' : 'kick';
  if (has(RUMBLE)) return 'rumble';
  if (has(OPEN_HAT) || (w.includes('open') && has(HAT))) return 'openhat';
  if (has(CLOSED_HAT) || has(HAT)) return 'closedhat';
  if (has(CLAP)) return 'clap';
  if (has(SNARE)) return 'snare';
  if (has(RIDE)) return 'ride';
  if (has(TOP)) return 'top';
  if (has(GROOVE)) return 'groove';
  if (has(PERC)) return 'perc';
  if (has(DRUMS)) return 'drums';
  if (has(FX)) return 'fx';
  if (has(BASS)) return has(PUNCH) ? 'punch' : 'bass'; // "REVERSE_BASS_PUNCH" is a punch
  if (has(PAD)) return 'pad';
  // The synth sub-kinds (Karl: "category synths also into acid, melodic, seq, screech"): a plain synth loop stays a Lead.
  if (has(SCREECH)) return 'screech';
  if (has(ACID)) return 'acid';
  if (has(SEQ)) return 'seq';
  if (has(MELODIC) && !has(LEAD)) return 'melodic'; // "MELODIC_SYNTH_LOOP" (PYREZ) is just a synth loop
  if (has(LEAD)) return 'lead';
  // "Hook" alone is a vocal hook in most packs; next to a synth word it was a synth riff and has been caught above.
  if (w.includes('hook') || w.includes('hooks')) return 'vocal';
  if (has(PUNCH)) return 'punch';
  return undefined;
}

/** How many folders above the file are read when the name says nothing (the pack folder up top is usually a brand, not a sound). */
const FOLDER_DEPTH = 2;

/** Finished tunes: a "Soundeo" / "Tunes" folder anywhere above the file, or a mix name ("… (Original Mix)", "Extended Mix", "Radio Edit", "Remix"). */
const TUNE_FOLDER = /(^|\/)([^/]*soundeo[^/]*|tunes?)(\/|$)/i;
const TUNE_NAME = /\b(original mix|extended mix|radio edit|club mix|remix|vip mix|dub mix)\b/i;
export const isTune = (name: string, folder = ''): boolean => TUNE_FOLDER.test(folder) || TUNE_NAME.test(name.replace(/[_.]+/g, ' '));

/** The type the name (else the nearest folders) names, or undefined when they say nothing at all. */
export function typeHint(name: string, folder = ''): SampleType | undefined {
  if (isTune(name, folder)) return 'tune';
  const byName = typeOfWords(words(name));
  if (byName) return byName;
  const parts = folder.split('/').filter(Boolean).reverse().slice(0, FOLDER_DEPTH);
  for (const part of parts) {
    const byFolder = typeOfWords(words(part));
    if (byFolder) return byFolder;
  }
  return undefined;
}

/** The coarse category the name (else the nearest folders) names, or undefined when they say nothing (an effect is a real answer: 'other'). */
export function categoryHint(name: string, folder = ''): SampleCategory | undefined {
  const type = typeHint(name, folder);
  return type ? TYPE_CATEGORY[type] : undefined;
}

export const parseCategory = (name: string, folder = ''): SampleCategory => categoryHint(name, folder) ?? 'other';
