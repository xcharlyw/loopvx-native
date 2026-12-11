import type { ScaleName } from './lib/melody';
import type { SessionNotes } from './lib/sessionNotes';

export type SampleCategory = 'kick' | 'top' | 'synth' | 'vocal' | 'other';

/** The fine kind of a sample the library shows (audio/category.ts); the coarse `SampleCategory` is derived from it. */
export type SampleType = 'kick' | 'bass' | 'rumble' | 'punch' | 'drums' | 'schranz' | 'body' | 'attack' | 'gate' | 'closedhat' | 'openhat' | 'top' | 'clap' | 'snare' | 'ride' | 'fx' | 'perc' | 'groove' | 'lead' | 'acid' | 'melodic' | 'seq' | 'screech' | 'pad' | 'vocal' | 'tune';

export interface Sample {
  id: string;
  name: string;
  category: SampleCategory;
  /** The user chose the category by hand (sample editor): "Library neu einsortieren" leaves it alone. */
  categorySet?: boolean;
  /** The fine type the user set in the sample editor; unset = read from the name (`sampleTypeOf`). */
  type?: SampleType;
  /** Loop or one-shot as the user set it; unset = read from the name, tempo and length (`sampleFormOf`). */
  form?: 'loop' | 'shot';
  /** Starred in the library ("Favoriten"). */
  favorite?: boolean;
  /** Native tempo of the loop, parsed from the file name or set by the user. Undefined for one-shots. */
  bpm?: number;
  /**
   * How clips follow the project tempo: 'repitch' (default; speed and pitch change together, like
   * Ableton's Re-Pitch) or 'stretch' (time-stretch, pitch stays, like Ableton's Complex).
   */
  warp?: 'repitch' | 'stretch';
  key?: string;
  /** What kind of low-end sample it is, when the user set it (else it is read from the name, kickKind.ts): finished kick loop/shot, kick punch, rumble or bass. */
  kickKind?: 'finished' | 'punch' | 'rumble' | 'bass';
  /** Length in seconds, filled after the first decode. */
  duration?: number;
  /** Splice asset id when the sample was downloaded from Splice (its id is `splice:<uuid>`). */
  spliceId?: string;
  /** Google Drive file id when the sample came from Drive. */
  driveId?: string;
  driveModified?: string;
  /** Supabase Storage path for generated vocals, so they sync across devices. */
  storagePath?: string;
  /** Relative folder path inside the chosen Drive folder, e.g. "Kicks/Rumble". */
  folder?: string;
  /** Local file URI (device storage), for samples imported directly on this device. */
  uri?: string;
  size?: number;
  addedAt: number;
  /** Last change of the metadata (tempo, key, category); drives Drive sync. Falls back to addedAt. */
  updatedAt?: number;
}

/** A MIDI note in a MIDI clip; positions in bars from the clip start. */
export interface Note {
  /** MIDI note number, 60 = C3 (Ableton's naming). */
  pitch: number;
  start: number;
  length: number;
  /** 0..1 */
  velocity: number;
}

/** The track's built-in instrument for its MIDI clips: one oscillator, a lowpass filter and an ADSR. */
/** The parts a kick is built from (Kick Builder packs): the click on top, the body, the rumble tail, a gate/cut and a drive layer. */
export type KickPart = 'attack' | 'body' | 'rumble' | 'gate' | 'drive';

/** One layer of the Kick Builder instrument: a library sample that plays with every note. */
export interface KickLayer {
  sampleId?: string;
  /** Level of the layer in dB (-30..+6). */
  gainDb: number;
  muted?: boolean;
  /** Start the layer this many milliseconds late (0..40), to line up phase of body and rumble. */
  delayMs?: number;
}

export interface SynthSettings {
  /**
   * An oscillator; 'sample': the library sample `sampleId` played chromatically; 'kick': a synthesized
   * kick (sine with a pitch drop); 'noise': white noise through a highpass (hats, snares, risers);
   * 'kit909': a 909-style drum machine, one sound per note (kick C1, snare D1, clap D#1, hats F#1/A#1 ...).
   */
  wave: OscWave | 'sample' | 'kick' | 'noise' | 'kit909' | 'kickbuilder';
  /** wave 'kickbuilder': the layers that sound together on every note (the pitch of the note does not matter, `tune` shifts all of them). */
  kickLayers?: Partial<Record<KickPart, KickLayer>>;
  /** wave 'kit909': multiplies every drum decay (1 = as the machine, `tune` shifts the pitch in cents). */
  kitDecay?: number;
  /** wave 'sample': which sample; it sounds at its original pitch on C3 (60). */
  sampleId?: string;
  /** wave 'sample': every note plays the whole sample, whatever its length (drums). */
  oneShot?: boolean;
  /**
   * wave 'sample' as a slicer: start times in seconds of the pieces a loop was cut into. Note 36 + i (the Drum Rack
   * layout, kick C1) plays piece i to the next start (the last one to the end), warped from `sliceBpm` to the project tempo.
   */
  slices?: number[];
  sliceBpm?: number;
  /** wave 'sample': the note on which the sample sounds unchanged (default C3 = 60), fine tune in cents. */
  sampleRoot?: number;
  tune?: number;
  /** Level of the instrument in dB (default 0), for samples and drums that come in too hot or too quiet. */
  gainDb?: number;
  /** Filter cutoff in Hz and its resonance (Q). */
  cutoff: number;
  resonance: number;
  /** Envelope in seconds (sustain is a level 0..1). */
  attack: number;
  decay: number;
  sustain: number;
  release: number;

  /** Id of the preset this sound started from (display only). */
  preset?: string;

  // ---- oscillator synth only (wave is an oscillator); every field is optional and defaults to "off" ----
  /** Second oscillator: wave, octaves (-2..2), fine tune in cents and level 0..1; with `table` it plays that wavetable at `pos`. */
  oscB?: { wave: OscWave; octave: number; detune: number; level: number; table?: string; pos?: number };
  /** Oscillator A as a wavetable (`wavetables.ts` id) at position 0..1 instead of `wave`. */
  tableA?: string;
  posA?: number;
  /** Two filters in a row (24 dB/octave). */
  filter24?: boolean;
  /** LFO 1 shape (default sine). LFO 1 runs at `lfoRate` and drives the cutoff by `lfoDepth`, and is a mod source. */
  lfoShape?: OscWave;
  /** LFO 2: cycles per bar and shape, only a mod source. */
  lfo2Rate?: number;
  lfo2Shape?: OscWave;
  /** Envelope 2 (0..1), only a mod source. */
  env2?: { attack: number; decay: number; sustain: number; release: number };
  /** The mod matrix: up to 8 routings source -> target with an amount -1..1. */
  mods?: ModSlot[];
  /** Unison: 1..7 detuned copies of each oscillator, spread over `spread` cents in total. */
  unison?: number;
  spread?: number;
  /** Stereo width of the unison copies, 0..1 (default 0 = mono): the detuned-down ones go left, the detuned-up ones right. */
  width?: number;
  /** Glide (portamento) in seconds: a note that starts while the one before it still sounds slides from its pitch (0 / unset = off). */
  glide?: number;
  /** Grit 0..1: noise frequency modulation of the oscillators (a smeared, screaming top; see `gritPlan`). */
  grit?: number;
  /** Sine one octave below (0..1) and white noise (0..1). */
  sub?: number;
  noise?: number;
  /** Filter type (default lowpass). */
  filterType?: 'lowpass' | 'highpass' | 'bandpass';
  /** Filter envelope: the cutoff starts `filterEnv` octaves higher and falls back within `filterDecay` seconds. */
  filterEnv?: number;
  filterDecay?: number;
  /** LFO on the cutoff, tempo-synced: `lfoRate` cycles per bar, `lfoDepth` 0..1 of the cutoff. */
  lfoRate?: number;
  lfoDepth?: number;
  /**
   * Which engine plays the oscillator synth: 'classic' (default: Web Audio nodes) or 'dsp' (the new engine, `audio/dsp/`:
   * an AudioWorklet that renders the same recipe sample by sample, band-limited, plus the drive). Web only for now; where the
   * new engine is not available the classic one plays.
   */
  engine?: 'classic' | 'dsp';
  /** Drive after the filter (new engine only): 0..1 = 0..30 dB into the curve, peaks kept; `driveMode` soft (tanh) / hard (clip) / fold. */
  drive?: number;
  driveMode?: 'soft' | 'hard' | 'fold';
}

export type OscWave = 'sawtooth' | 'square' | 'sine' | 'triangle';

export type ArpPattern = 'up' | 'down' | 'updown' | 'random' | 'played' | 'chord';

/** Arpeggiator (a MIDI effect of the track): turns the notes held at each step into a run. Positions are in bars. */
export interface ArpSettings {
  on: boolean;
  pattern: ArpPattern;
  /** Steps per bar: 8 = 1/8, 16 = 1/16, 24 = 1/16 triplets, 32 = 1/32. */
  rate: number;
  /** Octaves the run climbs through, 1..4. */
  octaves: number;
  /** Note length as a fraction of a step, 0.05..1. */
  gate: number;
  /** Delay of every second step as a fraction of a step, 0..0.5. */
  swing: number;
  /** Id of the arp preset this started from (display only). */
  preset?: string;
}

/** One step of the step sequencer: on/off, the semitones above the held note, and an accent. */
export interface SeqStep {
  on: boolean;
  semi: number;
  accent?: boolean;
}

/** Step sequencer (a MIDI effect of the track): every held note plays the pattern, transposed to that note. */
export interface SeqSettings {
  on: boolean;
  /** Steps per bar (see ArpSettings.rate). */
  rate: number;
  /** How many of the 16 steps the pattern uses (1..16). */
  length: number;
  steps: SeqStep[];
  gate: number;
  swing: number;
  preset?: string;
}

export type ModSource = 'lfo1' | 'lfo2' | 'env2';
export type ModTarget = 'cutoff' | 'reso' | 'pitch' | 'posA' | 'posB' | 'level' | 'pan';
export interface ModSlot {
  source: ModSource;
  target: ModTarget;
  /** -1..1 */
  amount: number;
}

export interface TrackFx {
  /** DJ filter: -1 lowpass closed … 0 off … 1 highpass closed. */
  filter?: number;
  /** Distortion 0..1. */
  drive?: number;
  /** Post-fader sends to the project's reverb and delay, 0..1. */
  reverb?: number;
  delay?: number;
  /** Stereo position -1 (left) … 1 (right). */
  pan?: number;
  /** Sidechain-style ducking on every beat (like Kickstart), 0..1. */
  pump?: number;
  /** Duck on the kick hits of this (drum MIDI) track instead of on every beat. */
  pumpFrom?: string;
}

/** A track parameter that can follow a curve over the arrangement. */
/** A track parameter that can follow a curve over the arrangement. */
export type TrackAutoParam = 'filter' | 'drive' | 'reverb' | 'delay' | 'pan' | 'volume';
/** Track parameters, or a device knob as `dev:<deviceId>:<paramKey>` (its curve holds the knob position 0..1). */
export type AutoParam = TrackAutoParam | `dev:${string}`;

/** One point of an automation curve: `bar` is the position in bars, `value` is in the parameter's own range. */
export interface AutoPoint {
  bar: number;
  value: number;
}

/** A curve of one parameter: linear between the points, held before the first and after the last. */
export interface AutomationLane {
  param: AutoParam;
  points: AutoPoint[];
}

/** Effects that can sit in a track's device chain (after the instrument or the audio clips). */
export type DeviceType = 'eq' | 'comp' | 'sat' | 'echo' | 'reverb' | 'chorus' | 'filter' | 'limiter' | 'utility' | 'splice' | 'transient' | 'kickstart' | 'shaper' | 'meter';

export interface Device {
  id: string;
  type: DeviceType;
  /** Off = bypassed (the signal passes untouched). */
  on: boolean;
  /** Values by parameter key; missing keys use the device's defaults (see `audio/devices.ts`). */
  params: Record<string, number>;
  /** Came with the instrument's sound preset (its FX section): loading another sound replaces it, the user's own devices stay. */
  preset?: boolean;
  /**
   * Set only by a feature that owns these devices. `vocal-fx` is the Techno-Vocal-FX toggle: it adds and removes
   * just those, and leaves every other device (including other preset devices) where it is.
   */
  tag?: 'vocal-fx';
}

export interface Clip {
  id: string;
  /** The audio clip's sample; '' for a MIDI clip. */
  sampleId: string;
  /** Present on MIDI clips: the notes the track's synth plays. */
  notes?: Note[];
  /** Position on the timeline in bars (0-based, may be fractional at beat resolution). */
  start: number;
  /** Length on the timeline in bars. The sample loops to fill it. */
  length: number;
  /** Offset into the (warped) sample in bars. */
  offset: number;
  /** Clip volume in dB (default 0). */
  gainDb?: number;
  /** Linear fade lengths in bars from the clip's start / towards its end (default 0 = none). */
  fadeIn?: number;
  fadeOut?: number;
  /** Deactivated (Live's "Deactivate clip", key 0): stays in place, greyed out, and is not played or rendered. */
  muted?: boolean;
  /**
   * Semitones (-12..+12) the audio clip is shifted to sit in the project's key. A clip with `pitch` set (also 0) is time-stretched,
   * so tempo changes keep its pitch; without it the sample's own warp mode applies (re-pitch by default).
   */
  pitch?: number;
}

export interface SessionSlot {
  sampleId: string;
}

/**
 * An audio track holds audio clips; a MIDI track holds MIDI clips and has an instrument; a group track holds
 * nothing itself: the tracks that name it in `groupId` play through its devices, fader and sends (Live's group / a bus).
 */
export type TrackKind = 'audio' | 'midi' | 'group';

export interface FrozenTrack {
  sampleId: string;
  /** Bars the render covers, from bar 0 (the last clip plus a tail for reverb and delay). */
  bars: number;
}

/** A MIDI track that plays an external instrument (a hardware synth on a MIDI output), like Live's External Instrument. */
export interface MidiOutSettings {
  on: boolean;
  /** MIDI channel 1..16. */
  channel: number;
  /** Also play the track's own instrument. Default off: only the external device sounds (live and in exports). */
  internal?: boolean;
}

export interface Track {
  id: string;
  name: string;
  category: SampleCategory;
  color: string;
  /** Linear gain, 0..1.5 (1 = 0 dB). */
  volume: number;
  muted: boolean;
  solo: boolean;
  clips: Clip[];
  /** Missing in older projects: see `trackKind` (inferred from what the track holds). */
  kind?: TrackKind;
  /** The sample type this track was made for when a sample was loaded (loadPlan.ts): the next sample of that type goes here too. */
  sampleType?: SampleType;
  /**
   * Frozen (bounced): the track's sound rendered to the library sample `sampleId`, which plays instead of its clips, instrument and effects
   * (CPU relief). The track's own data stays untouched; any change to what the render was made from drops the freeze (`invalidateFrozen`).
   */
  frozen?: FrozenTrack;
  /** The group track this track plays through (instead of straight into the master); one level, groups do not nest. */
  groupId?: string;
  /** Made by "Track bauen" for this slot (kick, low, hat, top, synth): building again replaces it instead of keeping it as own material. */
  built?: 'kick' | 'low' | 'hat' | 'hat16' | 'perc' | 'ride' | 'top' | 'synth' | 'fx';
  /** A reference tune on top of the project (to compare, like in Ableton): never arranged, mixed or exported with the tune. */
  reference?: boolean;
  /** Instrument for the track's MIDI clips (defaults apply when missing). */
  synth?: SynthSettings;
  /** Track effects; absent means none. */
  fx?: TrackFx;
  /** Plugin slots after the instrument, in signal order (before the DJ filter, drive and fader). */
  devices?: Device[];
  /** Arpeggiator and step sequencer: MIDI effects that rewrite the track's notes while they play (the clips stay as drawn). */
  arp?: ArpSettings;
  seq?: SeqSettings;
  /** Send the track's notes (after the MIDI effects) to an external instrument on the MIDI output. */
  midiOut?: MidiOutSettings;
  /** Parameter curves over the arrangement (filter sweeps, reverb throws, fades); at most one lane per parameter. */
  automation?: AutomationLane[];
  /** Session grid: one slot per scene. */
  slots: (SessionSlot | null)[];
}

/** A named position in the arrangement (Ableton's locator). */
export interface Marker {
  id: string;
  bar: number;
  name: string;
}

export interface Project {
  id: string;
  name: string;
  bpm: number;
  key: string;
  /** Scale the MIDI generators use (default: the mode of `key`) and the index of their shared chord progression. */
  scale?: ScaleName;
  progression?: number;
  tracks: Track[];
  sceneCount: number;
  loop: { enabled: boolean; start: number; end: number };
  /** The master bus: a device chain on the sum of all tracks (before the safety limiter). */
  master?: { devices?: Device[] };
  /** Locators shown in the ruler (sections like "Drop 1"). */
  markers?: Marker[];
  /** SESSION NOTES: the production checklist saved with the project (`lib/sessionNotes.ts`). */
  notes?: SessionNotes;
  updatedAt: number;
}

export type SampleVisibility = 'private' | 'friends' | 'public';

/** A sample a producer shared (with friends, everyone, or only inside a chat). Lives in Supabase (`community_samples`). */
export interface CommunitySample {
  id: string;
  userId: string;
  name: string;
  category: SampleCategory;
  bpm?: number;
  key?: string;
  size: number;
  storagePath: string;
  visibility: SampleVisibility;
  createdAt: number;
}

export interface Profile {
  userId: string;
  /** Unique @name, lowercase a-z 0-9 _ */
  handle: string;
  displayName: string;
  /** Public URL of the profile picture (bucket `avatars`), with a version query so a new picture is not cached. */
  avatarUrl?: string;
  /** Optional profile line, e.g. "Hard Techno" (max 40). */
  genre?: string;
  /** Optional short bio (max 200). */
  bio?: string;
}

/** Chat room: a direct message between two friends or a collab room. */
export interface Room {
  id: string;
  kind: 'dm' | 'collab';
  name: string | null;
  memberIds: string[];
  createdAt: number;
  lastMessageAt?: number;
}

export interface Message {
  id: number;
  roomId: string;
  userId: string;
  body: string;
  sampleId: string | null;
  /** 'call' = "started a video call". */
  kind: 'text' | 'call';
  createdAt: number;
}
