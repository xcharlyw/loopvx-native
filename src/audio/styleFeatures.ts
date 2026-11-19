import type { ArrangeStyles } from '../lib/arranger';
import { activeBars, barLevels } from '../lib/referenceArrange';
import { presetById } from './presets';
import { chroma, detectKey } from './keyDetect';

// What kind of synth line a reference tune plays, measured on its synth stem (ElevenLabs "Synth + FX" / "Keys"): how many notes per
// bar, how long they are held, how bright, how many pitches. `styleHint` turns that into one of the app's synth sounds and melody
// styles (a screech line, rave stabs, a rave hook, a rolling arp, long chords). Pure, so it is tested on synthetic signals; the
// thresholds come from Karl's own example loops (a screech = one held note every two bars, a hook = a riff of 4-10 hits a bar) and
// have NOT been checked against real stems yet.

export interface StyleFeatures {
  /** Notes (onsets) per bar, the median over the bars where the synth plays. */
  notesPerBar: number;
  /** Share of the time the synth sounds loud in those bars, 0..1 (a held screech or pad: high, short stabs: low). */
  sustain: number;
  /** Share of the energy above 3 kHz, 0..1 (a screech is bright, a pad is dull). */
  bright: number;
  /** Pitch classes that carry at least 60 % of the strongest one's energy (1 = a single line, 3+ = chords). */
  pitches: number;
  /** The key of the line, when it is clear. */
  key?: string;
}

type Lead = NonNullable<ArrangeStyles['lead']>;

export interface StyleHint {
  /** A synth preset of the builder (BUILD_SOUNDS) and the melody generator style that fit the line. */
  sound: string;
  lead: Lead;
  /** "Screech-Linie mit Raveyard Screech", for the panel. */
  label: string;
  /** The measurement behind it, in German. */
  why: string;
  /** True when no rule fits well (the default hook was taken). */
  rough: boolean;
}

/** Bars the measurement looks at (spread over the tune), and the least it needs. */
const MAX_BARS = 24;
const MIN_BARS = 4;
/** A bar's analysis starts this long before the bar line, so a note that starts exactly on the one still counts as a start. */
const PRE_ROLL = 0.1;
/**
 * Note starts: the level in 48 ms windows every 8 ms must rise this many dB above its lowest value in the 64 ms before, after it has
 * fallen back from the peak of the last start (so one note is counted once, not again while its window is still rising); 60 ms apart at least. The window is longer than the swing of a chord's low notes (27.5 Hz apart = 36 ms), which looked like a new note every 100 ms.
 */
const START_RISE_DB = 5;
const FALL_DB = 2;
const START_GAP = 0.06;
const WINDOW = 0.048;
const HOP = 0.008;
const LOOK_BACK = 0.064;

/** The share of the energy above `fc` (two RC stages, 12 dB per octave). */
function highShare(x: Float32Array, sampleRate: number, fc = 3000): number {
  const rc = 1 / (2 * Math.PI * fc);
  const a = rc / (rc + 1 / sampleRate);
  let y1 = 0;
  let y2 = 0;
  let prev = 0;
  let prev1 = 0;
  let hi = 0;
  let total = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o1 = a * (y1 + v - prev);
    prev = v;
    y1 = o1;
    const o2 = a * (y2 + o1 - prev1);
    prev1 = o1;
    y2 = o2;
    hi += o2 * o2;
    total += v * v;
  }
  return total > 0 ? hi / total : 0;
}

/**
 * Starts of notes in a segment (seconds): where the level in a long window jumped. Not the slicer's 10 ms energy steps: a held chord of
 * low notes swings in level inside 10 ms and looked like a new note every 100 ms.
 */
function noteStarts(x: Float32Array, sampleRate: number): number[] {
  const win = Math.max(2, Math.round(WINDOW * sampleRate));
  const hop = Math.max(1, Math.round(HOP * sampleRate));
  const db: number[] = [];
  for (let at = 0; at + win <= x.length; at += hop) {
    let sum = 0;
    for (let i = at; i < at + win; i++) sum += x[i] * x[i];
    db.push(10 * Math.log10(sum / win + 1e-12));
  }
  const peak = Math.max(-120, ...db);
  const back = Math.round(LOOK_BACK / HOP);
  const out: number[] = [];
  let last = -Infinity;
  let peakSince = -Infinity;
  let lowSince = Infinity;
  let released = true;
  for (let i = back; i < db.length; i++) {
    if (db[i] > peakSince) {
      peakSince = db[i];
      lowSince = db[i]; // still climbing: the low point starts again at the peak
    } else {
      lowSince = Math.min(lowSince, db[i]);
      if (db[i] <= peakSince - FALL_DB) released = true;
    }
    if (db[i] < peak - 35) continue; // the noise floor is no note
    // The first start is measured against the 64 ms before it, later ones against the lowest level since the last peak: a note that
    // falls away is not a rise, and one that falls away and comes back is.
    const low = out.length ? lowSince : Math.min(...db.slice(i - back, i));
    const t = (i * hop + win) / sampleRate - 0.006; // the window end, less the few ms of note that made it jump
    if (released && db[i] - low >= START_RISE_DB && t - last >= START_GAP) {
      out.push(t);
      last = t;
      peakSince = db[i];
      lowSince = db[i];
      released = false;
    }
  }
  return out;
}

/** Share of 10 ms frames that are at least a fifth as loud as the loudest one in the segment. */
function sustainOf(x: Float32Array, sampleRate: number): number {
  const frame = Math.max(1, Math.round(sampleRate * 0.01));
  const rms: number[] = [];
  for (let at = 0; at + frame <= x.length; at += frame) {
    let sum = 0;
    for (let i = at; i < at + frame; i++) sum += x[i] * x[i];
    rms.push(Math.sqrt(sum / frame));
  }
  const peak = Math.max(0, ...rms);
  return peak > 0 ? rms.filter((v) => v >= peak * 0.2).length / rms.length : 0;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/**
 * The features of a synth stem (mono, bar 1 at `offsetSec`, 4/4 at `bpm`); null when it plays in fewer than 4 bars (nothing to read).
 */
export function styleFeatures(data: Float32Array, sampleRate: number, bpm: number, offsetSec = 0): StyleFeatures | null {
  const levels = barLevels(data, sampleRate, bpm, offsetSec);
  const active = activeBars(levels).flatMap((on, i) => (on ? [i] : []));
  if (active.length < MIN_BARS) return null;
  const bars = active.length <= MAX_BARS ? active : Array.from({ length: MAX_BARS }, (_, k) => active[Math.floor((k * active.length) / MAX_BARS)]);
  const perBar = (sampleRate * 240) / bpm;
  const first = Math.round(offsetSec * sampleRate);
  const pre = Math.round(PRE_ROLL * sampleRate);
  const notes: number[] = [];
  const sustain: number[] = [];
  const bright: number[] = [];
  const parts: Float32Array[] = [];
  for (const b of bars) {
    const from = first + Math.round(b * perBar);
    const to = Math.min(data.length, first + Math.round((b + 1) * perBar));
    const seg = data.subarray(Math.max(0, from - pre), to);
    // A start belongs to the bar it falls in; a note on the bar line is found up to 12 ms off either way.
    const barStart = (from - Math.max(0, from - pre)) / sampleRate - 0.012;
    notes.push(noteStarts(seg, sampleRate).filter((t) => t >= barStart && t < barStart + (to - from) / sampleRate).length);
    const bar = data.subarray(from, to);
    sustain.push(sustainOf(bar, sampleRate));
    bright.push(highShare(bar, sampleRate));
    parts.push(bar);
  }
  const joined = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    joined.set(p, at);
    at += p.length;
  }
  const c = chroma(joined, sampleRate);
  const top = c ? Math.max(...c) : 0;
  const key = detectKey(joined, sampleRate) ?? undefined;
  return {
    notesPerBar: Math.round(median(notes) * 10) / 10,
    sustain: Math.round((sustain.reduce((a, v) => a + v, 0) / sustain.length) * 100) / 100,
    bright: Math.round((bright.reduce((a, v) => a + v, 0) / bright.length) * 100) / 100,
    pitches: c && top > 0 ? c.filter((v) => v >= top * 0.6).length : 0,
    ...(key ? { key } : {}),
  };
}

const LEAD_LABEL: Record<Lead, string> = { hook: 'Rave-Hook', rollarp: 'Rolling Arp', screech: 'Screech-Linie', rave: 'Rave-Akkorde', prog: 'Akkord-Folge', trance: 'Trance-Melodie', hypnotic: 'hypnotische Linie', arp: 'Arp', stabs: 'Stabs', schranz: 'Schranz-Riff', rework: 'Rework-Hymne' };
/** A held note is long: more than this share of the time sounding. */
const HELD = 0.55;
/** Bright = at least this share of the energy above 3 kHz (a sawtooth screech measures ~0.09, a clean pad ~0). */
const BRIGHT = 0.06;

/**
 * The synth sound and melody style for a measured line:
 * - one note or fewer every bar or two, held, bright: a screech line; held and dull with several pitches: long chords;
 * - 11 or more notes a bar: a rolling arp in 16ths;
 * - short chords (3+ pitches, 1.5-6 a bar, not held): rave stabs;
 * - 6-11 notes a bar on few pitches: a rave hook (a riff);
 * - otherwise the rave hook, marked rough.
 */
export function styleHint(f: StyleFeatures): StyleHint {
  const { notesPerBar: n, sustain, bright, pitches } = f;
  let sound = 'ht-rave-lead';
  let lead: Lead = 'hook';
  let rough = false;
  if (n <= 2 && sustain >= HELD) {
    if (bright >= BRIGHT) {
      sound = 'ht-screech';
      lead = 'screech';
    } else if (pitches >= 4) {
      sound = 'supersaw';
      lead = 'prog';
    } else {
      sound = 'ht-hoover';
      lead = 'hypnotic';
    }
  } else if (n >= 11) {
    sound = 'ht-pluck';
    lead = 'rollarp';
  } else if (sustain < 0.4 && n >= 1.5 && n <= 6 && pitches >= 3) {
    sound = 'ht-rave-stab';
    lead = 'rave';
  } else if (n > 6 && n < 11 && pitches <= 3) {
    sound = 'ht-rave-lead';
    lead = 'hook';
  } else {
    rough = true;
  }
  const why = `${f.notesPerBar} Töne pro Takt, ${Math.round(sustain * 100)} % gehalten, ${Math.round(bright * 100)} % hell, ${pitches} Tonhöhe${pitches === 1 ? '' : 'n'}${f.key ? `, ${f.key}` : ''}`;
  return { sound, lead, label: `${LEAD_LABEL[lead]} mit ${presetById(sound)?.name ?? sound}`, why, rough };
}
