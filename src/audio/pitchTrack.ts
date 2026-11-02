// Audio to MIDI for a melody (issue #63): the notes of a monophonic line (a lead loop, a synth stem, a hummed take) from its audio. Pure,
// tested on synthetic melodies. The pitch of each short frame comes from YIN (de Cheveigné & Kawahara 2002: the cumulative mean normalised
// difference function, first dip under a threshold, parabolic interpolation); frames that are too quiet or have no clear period count as
// silence. Notes are runs of frames on the same semitone; a new note also starts on a fresh attack at the same pitch (repeated notes).
// Chords and full mixes have no single pitch: YIN then follows the loudest voice or finds none, so the result is only as good as the source is
// monophonic.

/** Analysis rate: enough for leads up to ~2 kHz fundamentals, small enough to stay fast. */
const RATE = 11025;
const WINDOW = 384; // 35 ms
const HOP = 128; // 11.6 ms
const MIN_HZ = 55;
const MAX_HZ = 1800;
const THRESHOLD = 0.15;
/** Deepest dip accepted when none is under THRESHOLD (a note with reverb or another note's release under it). */
const FALLBACK = 0.4;

export interface PitchFrames {
  /** Seconds between frames. */
  hop: number;
  /** Share of the sounding frames whose period was clear (a dip under the YIN threshold): low for a line soaked in reverb. */
  clarity: number;
  /** Fractional MIDI pitch per frame, 0 = no pitch. */
  midi: Float32Array;
  rms: Float32Array;
}

export interface MelodyNote {
  /** Seconds from the start of the analysed audio. */
  start: number;
  end: number;
  pitch: number;
  /** 0..1 from the note's loudness against the loudest note. */
  velocity: number;
}

/** Averages blocks of samples down to about `RATE` (a box filter: crude, but enough to keep the fundamental of a lead). */
function downsample(x: ArrayLike<number>, sampleRate: number): { y: Float32Array; rate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / RATE));
  const y = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < y.length; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += x[i * factor + k];
    y[i] = s / factor;
  }
  return { y, rate: sampleRate / factor };
}

/** The pitch of every frame of a mono signal. */
export function trackPitch(mono: ArrayLike<number>, sampleRate: number): PitchFrames {
  const { y, rate } = downsample(mono, sampleRate);
  const tauMin = Math.max(2, Math.floor(rate / MAX_HZ));
  const tauMax = Math.ceil(rate / MIN_HZ);
  const frames = Math.max(0, Math.floor((y.length - WINDOW - tauMax) / HOP) + 1);
  const midi = new Float32Array(frames);
  const rms = new Float32Array(frames);
  const d = new Float64Array(tauMax + 2);
  let loudest = 0;
  for (let f = 0; f < frames; f++) {
    const at = f * HOP;
    let e = 0;
    for (let j = 0; j < WINDOW; j++) e += y[at + j] * y[at + j];
    rms[f] = Math.sqrt(e / WINDOW);
    loudest = Math.max(loudest, rms[f]);
  }
  let sounding = 0;
  let clear = 0;
  for (let f = 0; f < frames; f++) {
    // Quieter than -30 dB under the loudest frame: silence or a tail, no note.
    if (rms[f] < loudest * 0.03) continue;
    sounding++;
    const at = f * HOP;
    let running = 0;
    d[0] = 1;
    let found = -1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let j = 0; j < WINDOW; j++) {
        const v = y[at + j] - y[at + j + tau];
        s += v * v;
      }
      running += s;
      d[tau] = running > 0 ? (s * tau) / running : 1;
      if (found < 0 && tau > tauMin && d[tau - 1] < THRESHOLD && d[tau - 1] <= d[tau]) found = tau - 1;
      if (found >= 0) break;
    }
    // No dip under the threshold: a reverb tail or a release mixed under the note. The deepest dip still marks the note's period when it
    // is clear enough (the usual YIN fallback); a mixture with no period at all stays silent.
    // The first dip close to the deepest one is taken, not the deepest itself: multiples of the period dip about as deep (octave errors).
    if (found >= 0) clear++;
    if (found < 0) {
      let deepest = Infinity;
      for (let tau = tauMin + 1; tau < tauMax; tau++) deepest = Math.min(deepest, d[tau]);
      if (deepest >= FALLBACK) continue;
      for (let tau = tauMin + 1; tau < tauMax && found < 0; tau++) if (d[tau] <= deepest + 0.05 && d[tau] <= d[tau - 1] && d[tau] <= d[tau + 1]) found = tau;
      if (found < 0) continue;
    }
    const a = d[found - 1] ?? d[found];
    const b = d[found];
    const c = d[found + 1] ?? d[found];
    const den = a - 2 * b + c;
    const tau = found + (den !== 0 ? (0.5 * (a - c)) / den : 0);
    const hz = rate / tau;
    if (hz >= MIN_HZ && hz <= MAX_HZ) midi[f] = 69 + 12 * Math.log2(hz / 440);
  }
  return { hop: HOP / rate, midi, rms, clarity: sounding ? clear / sounding : 1 };
}

/** Median of the voiced frames around each frame: single wrong frames (an octave slip, a click) do not start a note. */
function smooth(midi: Float32Array, radius = 2): Float32Array {
  const out = new Float32Array(midi.length);
  for (let i = 0; i < midi.length; i++) {
    if (!midi[i]) continue;
    const near: number[] = [];
    for (let k = i - radius; k <= i + radius; k++) if (k >= 0 && k < midi.length && midi[k]) near.push(midi[k]);
    near.sort((p, q) => p - q);
    out[i] = near[near.length >> 1];
  }
  return out;
}

/**
 * The notes of a pitch track. A note ends after two silent frames, when the pitch moves to another semitone for three frames in a row, or
 * on a new attack (after falling under 60 % of the note's peak, the level jumps by half from one frame to the next): that keeps repeated notes of the
 * same pitch apart, while the beating of a detuned unison lead does not cut its notes.
 */
export function notesFromPitch(track: PitchFrames, minSeconds = 0.05): MelodyNote[] {
  const midi = smooth(track.midi);
  const { rms, hop } = track;
  const raw: { from: number; to: number; pitches: number[]; peak: number }[] = [];
  let cur: (typeof raw)[number] | null = null;
  let silent = 0;
  let away = 0;
  let dip = Infinity;
  // `to` is exclusive: the first silent frame, or the first frame of the next note.
  const close = (to: number) => {
    if (cur) {
      cur.to = to;
      raw.push(cur);
    }
    cur = null;
  };
  for (let i = 0; i < midi.length; i++) {
    const m = midi[i];
    if (!m) {
      if (cur && ++silent >= 2) close(i - silent + 1);
      continue;
    }
    silent = 0;
    if (!cur) {
      cur = { from: i, to: i, pitches: [m], peak: rms[i] };
      dip = Infinity;
      away = 0;
      continue;
    }
    const note = median(cur.pitches);
    away = Math.abs(m - note) > 0.6 ? away + 1 : 0;
    dip = Math.min(dip, rms[i]);
    // A real attack jumps up from one frame to the next; the slow swell of detuned unison voices beating against each other does not.
    const attack = dip < cur.peak * 0.6 && rms[i] > rms[i - 1] * 1.5 && i - cur.from > 3;
    if (away >= 3 || attack) {
      const at = away >= 3 ? i - 2 : i;
      const next = { from: at, to: at, pitches: away >= 3 ? [midi[i - 2], midi[i - 1], m] : [m], peak: rms[i] };
      close(at);
      cur = next;
      away = 0;
      dip = Infinity;
      continue;
    }
    if (!away) cur.pitches.push(m);
    // The dip counts only after the loudest point so far: a note that swells in (a slow attack, a pumped lead) is still rising, not re-struck.
    if (rms[i] > cur.peak) {
      cur.peak = rms[i];
      dip = Infinity;
    }
  }
  close(midi.length);
  const loudest = Math.max(1e-9, ...raw.map((n) => n.peak));
  return raw
    .map((n) => ({ start: n.from * hop, end: n.to * hop, pitch: Math.round(median(n.pitches)), velocity: Math.round((0.5 + 0.5 * (n.peak / loudest)) * 100) / 100 }))
    .filter((n) => n.end - n.start >= minSeconds);
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/**
 * Octave slips of a line: YIN sometimes locks onto the second harmonic or half the period, so a single note lands an octave (or two) off
 * its neighbours. A note 10 or more semitones away from the median of the notes around it (up to four on each side) is moved by whole
 * octaves to the one closest to that median, when that brings it within 7 semitones. Real leaps stay: they are rarely that far from the
 * line, and an octave jump the riff repeats keeps its neighbours on its side.
 */
export function fixOctaves(notes: MelodyNote[], radius = 4): MelodyNote[] {
  if (notes.length < 3) return notes;
  const pitches = notes.map((n) => n.pitch);
  // The line's own register too: neighbours that are themselves octave slips can pull the local median away (an A3 in an arp next to two
  // E5 slips would be "corrected" up); a note far from its neighbours but at home in the line stays.
  const line = median(pitches);
  return notes.map((n, i) => {
    const near: number[] = [];
    for (let k = Math.max(0, i - radius); k <= Math.min(notes.length - 1, i + radius); k++) if (k !== i) near.push(pitches[k]);
    const med = median(near);
    if (Math.abs(n.pitch - med) < 10 || Math.abs(n.pitch - line) < 10) return n;
    const shift = Math.round((med - n.pitch) / 12) * 12;
    const moved = n.pitch + shift;
    return shift && Math.abs(moved - med) <= 7 && moved >= 0 && moved <= 127 ? { ...n, pitch: moved } : n;
  });
}

/** The melody of a mono signal as notes in seconds (octave slips corrected). */
export const melodyNotes = (mono: ArrayLike<number>, sampleRate: number): MelodyNote[] => fixOctaves(notesFromPitch(trackPitch(mono, sampleRate)));

/** How clear the line's period is frame by frame (see `PitchFrames.clarity`). Under `CLEAR_LINE` the source is too wet for the tracker. */
export const lineClarity = (mono: ArrayLike<number>, sampleRate: number): number => trackPitch(mono, sampleRate).clarity;
export const CLEAR_LINE = 0.75;
