import { useSyncExternalStore } from 'react';
import { chordNotes, polyphony } from '../audio/chordTrack';
import { melodyNotes } from '../audio/pitchTrack';
import { detectTempo } from '../audio/tempo';
import { parseSampleName } from '../audio/timing';
import { db } from '../storage/db';
import type { Note, Sample } from '../types';
import { download, driveLinked, folderInfo, type DriveFile } from './drive';
import { pickMode } from './audioToMidi';
import type { ScaleName } from './melody';
import { cleanCorpus, toPhrases, withPhrases, withoutSource, type Phrase, type PhraseSource } from './melodyCorpus';
import { eventsToNotes, midiFolders, type MidiFolder } from './melodyTrainPlan';
import { readMidiFile } from './midi';
import { listMidiFiles } from './midiFiles';
import { decode } from './styleRun';

// The melody training at runtime: the corpus (kv `melodyCorpus`, per device like the style profile) and the four ways to fill it:
// the user's synth loops and synth stems (audio → MIDI on this device), MIDI files from Drive, and ideas kept in the piano roll.

interface TrainState {
  corpus: Phrase[];
  loaded: boolean;
  /** a run in progress: its progress line */
  busy: string | null;
}

let state: TrainState = { corpus: [], loaded: false, busy: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<TrainState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let loading: Promise<void> | null = null;
export function loadCorpus(): Promise<void> {
  if (!loading) {
    loading = db
      .getKv<unknown>('melodyCorpus')
      .then((v) => set({ corpus: cleanCorpus(v), loaded: true }))
      .catch(() => set({ loaded: true }));
  }
  return loading;
}

export const training = () => state;

export function useTraining(): TrainState {
  if (!state.loaded) void loadCorpus();
  return useSyncExternalStore(subscribe, () => state, () => state);
}

async function save(corpus: Phrase[]) {
  set({ corpus });
  await db.setKv('melodyCorpus', corpus);
}

async function addPhrases(phrases: Phrase[]) {
  await loadCorpus();
  await save(withPhrases(state.corpus, phrases));
}

export const forgetSource = async (from: string) => save(withoutSource(state.corpus, from));
export const forgetAllMelodies = async () => save([]);

let stop = false;
/** Stops the running training after the item it works on. */
export function cancelTraining() {
  stop = true;
}

export interface TrainResult {
  phrases: number;
  items: number;
  /** items that gave no melody (drums, noise, too short …) */
  empty: string[];
  /** items that could not be read */
  failed: string[];
  cancelled: boolean;
}

const bare = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '');
const keyFrom = (name: string, key?: string) => key ?? parseSampleName(name).key;

/** Runs `learnOne` over items one at a time (each saved at once, so a stop keeps what was learned). */
async function run<T>(items: T[], label: (t: T) => string, learnOne: (t: T) => Promise<Phrase[]>): Promise<TrainResult> {
  await loadCorpus();
  stop = false;
  const res: TrainResult = { phrases: 0, items: 0, empty: [], failed: [], cancelled: false };
  try {
    for (let i = 0; i < items.length; i++) {
      if (stop) {
        res.cancelled = true;
        break;
      }
      const t = items[i];
      set({ busy: `Lerne ${i + 1} / ${items.length}: ${label(t)} …` });
      // the analysis blocks the thread for a moment: let the progress line paint first
      await new Promise((r) => setTimeout(r, 30));
      try {
        const phrases = await learnOne(t);
        res.items++;
        if (!phrases.length) res.empty.push(label(t));
        else {
          res.phrases += phrases.length;
          await addPhrases(phrases);
        }
      } catch {
        res.failed.push(label(t));
      }
    }
  } finally {
    set({ busy: null });
  }
  return res;
}

/** At most this many bars of audio are read per item (loops are shorter; a stem gives several phrases). */
const MAX_BARS = { loop: 16, stem: 64 };

/** Audio → MIDI of one library sample (a loop or a stem): melody, or the top voice of its chords. */
async function audioPhrases(sample: Sample, source: 'loop' | 'stem'): Promise<Phrase[]> {
  const buffer = await decode(sample);
  const sr = buffer.sampleRate;
  const ch = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const full = ch.length === 1 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2);
  const bpm = sample.bpm ?? detectTempo(full, sr)?.bpm;
  if (!bpm) return [];
  const spb = 240 / bpm;
  const mono = full.subarray(0, Math.min(full.length, Math.floor(MAX_BARS[source] * spb * sr)));
  const chordEvents = chordNotes(mono, sr, { minGap: spb / 32 });
  const events = pickMode('auto', polyphony(chordEvents)) === 'chords' ? chordEvents : melodyNotes(mono, sr);
  return toPhrases(eventsToNotes(events, bpm), { name: bare(sample.name), source, from: sample.id, key: keyFrom(sample.name, sample.key) });
}

export const learnLoops = (samples: Sample[]) => run(samples, (s) => bare(s.name), (s) => audioPhrases(s, 'loop'));
export const learnStems = (samples: Sample[]) => run(samples, (s) => bare(s.name), (s) => audioPhrases(s, 'stem'));

/** MIDI files from Drive. */
export const learnMidiFiles = (files: DriveFile[]) =>
  run(
    files,
    (f) => bare(f.name),
    async (f) => {
      const { notes } = readMidiFile(new Uint8Array(await download(f.id)));
      return toPhrases(notes, { name: bare(f.name), source: 'midi', from: f.id, key: keyFrom(f.name) });
    },
  );

/** MIDI files the training can reach in Drive, grouped by folder with the folders' names. */
export async function driveMidiFolders(): Promise<(MidiFolder & { name: string })[]> {
  if (!(await driveLinked())) throw new Error('Für MIDI aus Drive bitte Google Drive verbinden.');
  await loadCorpus();
  // drive.file only lists the folder the app created (LOOPVX/MIDI), not every .mid in the user's Drive.
  const files = await listMidiFiles();
  const groups = midiFolders(files, state.corpus);
  const names = await Promise.all(groups.slice(0, 60).map((g) => (g.id === 'root' ? Promise.resolve({ name: 'LOOPVX/MIDI' }) : folderInfo(g.id))));
  return groups.slice(0, 60).map((g, i) => ({ ...g, name: names[i]?.name ?? 'LOOPVX/MIDI' }));
}

/** A piano roll idea the user kept: learned at once (counts twice in the model). */
export async function learnKeptIdea(notes: Note[], root: number, scale: ScaleName, label: string): Promise<boolean> {
  const mode = scale === 'major' ? 'major' : 'minor';
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const phrases = toPhrases(notes, { name: label, source: 'kept' as PhraseSource, from: `kept:${Date.now()}`, key: `${names[root % 12]} ${mode}` });
  if (!phrases.length) return false;
  await addPhrases(phrases);
  return true;
}

/** One line about a run for a toast. */
export function resultText(r: TrainResult, what: string): string {
  const parts = [`${r.phrases} Phrase${r.phrases === 1 ? '' : 'n'} aus ${r.items} ${what} gelernt`];
  if (r.empty.length) parts.push(`${r.empty.length} ohne Melodie`);
  if (r.failed.length) parts.push(`${r.failed.length} nicht lesbar`);
  if (r.cancelled) parts.push('abgebrochen');
  return parts.join(', ') + '.';
}
