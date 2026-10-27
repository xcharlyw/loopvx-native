import { TYPE_CATEGORY, typeHint } from '../audio/category';
import type { Note, Sample, SampleCategory, SampleType } from '../types';

// The library's fine sorting of a sample (Karl: "Kick, Bass, Rumble, Punch, Drums, Closed Hihat … then a selection whether shot or loop; a loop is
// loaded straight as an audio file, a shot as a sample with a 4/4 MIDI pattern"). Pure, tested.

/** Kick … Vocal for a sample: what the user set, else its name or folder, else its coarse category. */
export function sampleTypeOf(s: Pick<Sample, 'name' | 'folder' | 'category' | 'type' | 'categorySet'>): SampleType | undefined {
  if (s.type) return s.type;
  const hint = typeHint(s.name, s.folder);
  // A category chosen by hand wins over a name that says something else.
  if (hint && !(s.categorySet && TYPE_CATEGORY[hint] !== s.category)) return hint;
  return CATEGORY_TYPE[s.category];
}

/** The type a coarse category stands for when nothing finer is known. */
const CATEGORY_TYPE: Record<SampleCategory, SampleType | undefined> = { kick: 'kick', top: 'top', synth: 'lead', vocal: 'vocal', other: undefined };

/** Drum types: without a tempo or "loop" in the name such a sample is a one-shot. */
const DRUM_TYPES = new Set<SampleType>(['kick', 'punch', 'rumble', 'bass', 'body', 'attack', 'gate', 'closedhat', 'openhat', 'clap', 'snare', 'ride', 'perc']);

/** Bytes per second of common audio files, to guess the length of a sample that was never decoded (Drive imports store only the file size). */
const BYTES_PER_SECOND: Record<string, number> = { wav: 230_000, wave: 230_000, aif: 230_000, aiff: 230_000, flac: 110_000, mp3: 32_000, m4a: 32_000, ogg: 32_000 };

/** The length in seconds: the measured one, else a guess from the file size, else undefined. */
export function lengthOf(s: Pick<Sample, 'name' | 'size' | 'duration'>): number | undefined {
  if (s.duration) return s.duration;
  const rate = BYTES_PER_SECOND[/\.([a-z0-9]{2,5})$/i.exec(s.name)?.[1]?.toLowerCase() ?? ''];
  return rate && s.size ? s.size / rate : undefined;
}

const words = (name: string) => name.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Loop or one-shot: what the user set; else the name ("loop" / "shot", "one shot", "hit", "single"); else its length (under 3/4 bar is a
 * shot); else a tempo means a loop; else a drum sound is a shot and anything else (a vocal, an effect, a synth) a loop.
 */
export function sampleFormOf(s: Pick<Sample, 'name' | 'folder' | 'category' | 'type' | 'categorySet' | 'form' | 'bpm' | 'duration' | 'size'>, projectBpm: number): 'loop' | 'shot' {
  if (s.form) return s.form;
  const w = words(s.name);
  if (w.includes('loop') || w.includes('loops')) return 'loop';
  if (w.some((x) => x === 'shot' || x === 'shots' || x === 'oneshot' || x === 'oneshots' || x === 'hit' || x === 'hits' || x === 'single') || /one[\s_-]?shot/i.test(s.name)) return 'shot';
  // A sample that already lies in a "Shots" / "Loops" folder is one (the nearest two folders; a word in the name decided above).
  const inFolder = (s.folder ?? '').split('/').filter(Boolean).slice(-2).flatMap(words);
  if (inFolder.some((x) => x === 'shot' || x === 'shots' || x === 'oneshot' || x === 'oneshots' || x === 'hits')) return 'shot';
  if (inFolder.some((x) => x === 'loop' || x === 'loops')) return 'loop';
  const length = lengthOf(s);
  if (length) return (length * (s.bpm ?? projectBpm)) / 240 < 0.75 ? 'shot' : 'loop';
  if (s.bpm) return 'loop';
  const type = sampleTypeOf(s);
  return type && DRUM_TYPES.has(type) ? 'shot' : 'loop';
}

const SIXTEENTHS = Array.from({ length: 16 }, (_, i) => i / 16);

/**
 * Where a one-shot plays in each bar of its MIDI clip (in bars): kick, punch, rumble and a drum hit four on the floor (Karl: "4to4 Kick"),
 * a closed hihat on every 16th (Karl: "the shaker layer for the open hat"), bass, open hats, tops and grooves on the off-beats, claps and
 * snares on 2 and 4, rides on every 8th, percussion syncopated on 16ths; a vocal, a lead or a pad once a bar, an effect once at the start.
 */
export const SHOT_PATTERN: Record<SampleType, number[]> = {
  kick: [0, 0.25, 0.5, 0.75],
  punch: [0, 0.25, 0.5, 0.75],
  rumble: [0, 0.25, 0.5, 0.75],
  drums: [0, 0.25, 0.5, 0.75],
  schranz: [0, 0.25, 0.5, 0.75],
  body: [0, 0.25, 0.5, 0.75],
  attack: [0, 0.25, 0.5, 0.75],
  gate: [0, 0.25, 0.5, 0.75],
  bass: [0.125, 0.375, 0.625, 0.875],
  closedhat: SIXTEENTHS,
  openhat: [0.125, 0.375, 0.625, 0.875],
  top: [0.125, 0.375, 0.625, 0.875],
  groove: [0.125, 0.375, 0.625, 0.875],
  clap: [0.25, 0.75],
  snare: [0.25, 0.75],
  ride: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875],
  perc: [3 / 16, 7 / 16, 10 / 16, 14 / 16],
  vocal: [0],
  tune: [0],
  lead: [0],
  acid: [0],
  melodic: [0],
  seq: [0],
  screech: [0],
  pad: [0],
  fx: [0],
};

/** Sustained sounds hold their note for the bar; drum hits get a 16th (the sampler plays a one-shot to its end anyway). */
const HELD = new Set<SampleType | undefined>(['lead', 'acid', 'melodic', 'seq', 'screech', 'pad', 'vocal']);

/** A 16th hat layer breathes: the off-beat 8th is accented, the 16ths in between are softer (like a shaker), the beat softest. */
function velocityAt(type: SampleType | undefined, pos: number): number {
  if (type !== 'closedhat') return 0.9;
  const step = Math.round(pos * 16) % 4;
  return step === 2 ? 0.9 : step === 0 ? 0.55 : 0.7;
}

/** The notes of a one-shot's MIDI clip over `bars` bars on the sampler's root (C3 = 60); an effect only once at the start. */
export function shotNotes(type: SampleType | undefined, bars: number, pitch = 60): Note[] {
  const at = type ? SHOT_PATTERN[type] : [0];
  const length = HELD.has(type) ? 1 : 1 / 16;
  const out: Note[] = [];
  for (let bar = 0; bar < bars; bar++) {
    if (type === 'fx' && bar > 0) break;
    for (const pos of at) out.push({ pitch, start: bar + pos, length, velocity: velocityAt(type, pos) });
  }
  return out;
}
