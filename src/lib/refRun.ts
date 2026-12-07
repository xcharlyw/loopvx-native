import { engine } from '../audio/engine';
import type { StyleFeatures, StyleHint } from '../audio/styleFeatures';
import { detectTempo } from '../audio/tempo';
import type { Sample } from '../types';
import type { PlanSection } from './arrangePlan';
import { bandOf, monoForAnalysis, transcribeDrums } from './drumSplit';
import { driveLinked } from './drive';
import { barLevels, stemKindOf } from './referenceArrange';
import { readStemSignals, stemsOf, type StemSignal } from './refStems';
import { lowBand, mixBars, structureFromMix } from './refTunes';
import { readSampleData, sampleSource } from './samples';
import { separateTune, separateTuneLocally } from './stems';
import { localStepLine, stemModeFor, stepLine } from './stemTexts';
import { localEnv } from './stemsBrowser';
import { stemFolder, tuneName } from './stemNames';
import { errorText, getState, upsertSamples } from './store';
import { getSession } from './supabase';

// Reading a reference tune: tempo, where bar 1 starts, and its structure (refTunes.ts). Best from its STEMS (refStems.ts: every part is
// measured; ElevenLabs separates them, which costs credits and is asked first), else from the finished mix by signal processing
// (kick, bass and hats are measured, the synth and the vocal are assumed).

export interface RefAnalysis {
  sampleId: string;
  name: string;
  bpm: number;
  /** Where bar 1 starts in the file (the first kick on a beat). */
  offsetSec: number;
  bars: number;
  seconds: number;
  sections: PlanSection[];
  /** How it was read: from the stems (every part measured) or from the finished mix (synth and vocal assumed). */
  source: 'stems' | 'signal';
  /** From the stems: the key of the synth line and the synth sound and melody style that fit it. */
  style?: { hint: StyleHint; features: StyleFeatures };
}

// Measured once per sample while the app runs.
const cache = new Map<string, RefAnalysis>();

const channelsOf = (b: { numberOfChannels: number; getChannelData: (c: number) => Float32Array }) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

/**
 * Tempo (the sample's own, else measured on the kicks), bar 1 and the sections of a reference tune. The measured tempo is stored on
 * the sample, with time-stretch (pitch kept) so the reference plays in its own key at the project tempo.
 */
export async function analyzeReference(sample: Sample): Promise<RefAnalysis> {
  const known = cache.get(sample.id);
  if (known) return known;
  const buffer = await engine.loadBuffer(sample.id);
  const mono = monoForAnalysis(channelsOf(buffer), buffer.sampleRate);
  // The kicks carry the tempo of a club tune; skip the first 20 s (a beatless intro) when the tune is long enough.
  const skip = buffer.duration > 60 ? Math.floor(20 * mono.sampleRate) : 0;
  const guess = sample.bpm ?? detectTempo(mono.data.subarray(skip), mono.sampleRate, { minBpm: 120, maxBpm: 200, maxSeconds: 60 })?.bpm;
  if (!guess) throw new Error(`Tempo von „${sample.name}“ nicht erkannt: trag das BPM in der Library ein und versuch es nochmal.`);
  const named = Math.abs(guess - Math.round(guess)) <= 0.35 ? Math.round(guess) : guess;
  // The transcript gives the grid (tempo, bar 1) and the hats; the kick and the bass fill come from the low band (`lowBand`).
  const t = transcribeDrums(mono.data, mono.sampleRate, named);
  const bpm = Math.abs(t.bpm - named) < 0.05 ? named : Math.round(t.bpm * 100) / 100;
  const offsetSec = t.downbeatMs / 1000;
  const levels = barLevels(mono.data, mono.sampleRate, bpm, offsetSec);
  const low = lowBand(bandOf(mono.data, mono.sampleRate, 'kick'), mono.sampleRate, bpm, offsetSec);
  if (!low.kick.some(Boolean)) throw new Error(`In „${sample.name}“ wurde keine Kick gefunden: ist das ein ganzer Tune?`);
  const sections = structureFromMix(mixBars(t.notes, levels, low));
  if (!sections.length) throw new Error(`„${sample.name}“ ist zu kurz für einen Aufbau.`);
  if (sample.bpm !== bpm || !sample.warp) await upsertSamples([{ ...sample, bpm, warp: sample.warp ?? 'stretch', updatedAt: Date.now() }]);
  const out: RefAnalysis = { sampleId: sample.id, name: sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''), bpm, offsetSec, bars: sections.reduce((n, s) => n + s.bars, 0), seconds: buffer.duration, sections, source: 'signal' };
  cache.set(sample.id, out);
  return out;
}

/**
 * One stem as a mono signal for the measurements. Decoded WITHOUT the engine's buffer cache: six stereo stems of a five-minute tune
 * are ~600 MB, a phone cannot keep them; only the mono copy (~26 MB) is kept while the stems are read one after the other.
 */
async function stemSignal(stem: Sample): Promise<StemSignal | undefined> {
  const kind = stemKindOf(stem.name);
  if (!kind) return undefined;
  const buffer = await engine.decodePreview(await sampleSource(stem));
  const mono = monoForAnalysis(channelsOf(buffer), buffer.sampleRate);
  return { kind, data: mono.data, sampleRate: mono.sampleRate };
}

/** A reference tune read from its stems in the library (see `readStemSignals`). */
export async function analyzeReferenceFromStems(sample: Sample, stems: Sample[]): Promise<RefAnalysis> {
  const key = `stems:${sample.id}`;
  const known = cache.get(key);
  if (known) return known;
  const signals: StemSignal[] = [];
  for (const s of stems) {
    const sig = await stemSignal(s);
    if (sig) signals.push(sig);
  }
  const reading = readStemSignals(signals, sample.bpm ?? stems.find((s) => s.bpm)?.bpm);
  if (sample.bpm !== reading.bpm || !sample.warp) await upsertSamples([{ ...sample, bpm: reading.bpm, warp: sample.warp ?? 'stretch', updatedAt: Date.now() }]);
  const drums = signals.find((s) => s.kind === 'drums')!;
  const out: RefAnalysis = {
    sampleId: sample.id,
    name: sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
    bpm: reading.bpm,
    offsetSec: reading.offsetSec,
    bars: reading.sections.reduce((n, s) => n + s.bars, 0),
    seconds: drums.data.length / drums.sampleRate,
    sections: reading.sections,
    source: 'stems',
    ...(reading.style ? { style: reading.style } : {}),
  };
  cache.set(key, out);
  return out;
}

export interface ReadHooks {
  /** Asked before a stem separation (ElevenLabs credits or Replicate time): separate this tune into stems? */
  askSeparate: (tune: string) => Promise<boolean>;
  /** Progress text while the stems are made. */
  onStep: (text: string) => void;
}

/**
 * The best reading of a reference tune that is possible: its stems when they are in the library, else (signed in with Drive, and only
 * when the user agrees to the separation) stems made now, else the signal processing of the finished mix. `note` says, in
 * German, why a better reading was not possible when that was the case.
 */
export async function readReference(
  sample: Sample,
  hooks: ReadHooks,
  /** The two ways of reading (replaceable for tests). */
  read: { fromStems: (sample: Sample, stems: Sample[]) => Promise<RefAnalysis>; fromMix: (sample: Sample) => Promise<RefAnalysis> } = { fromStems: analyzeReferenceFromStems, fromMix: analyzeReference },
): Promise<{ analysis: RefAnalysis; note?: string }> {
  let stems = stemsOf(sample, getState().samples);
  let note: string | undefined;
  if (!stems.length) {
    if (!(await getSession()) || !(await driveLinked())) {
      note = 'Ohne Anmeldung mit Google (Drive) gibt es keine Stem-Trennung: Analyse per Signalverarbeitung.';
    } else if (await hooks.askSeparate(tuneName(sample.name))) {
      try {
        const file = { name: sample.name, data: await readSampleData(sample) };
        const added =
          stemModeFor(getState().stemMode, localEnv()) === 'browser'
            ? await separateTuneLocally(file, (step) => hooks.onStep(localStepLine(step)))
            : await separateTune(file, (step, detail) => hooks.onStep(stepLine(step, detail)));
        stems = added.length ? stemsOf(sample, getState().samples) : [];
        if (!stems.length) note = `Die Stems von „${tuneName(sample.name)}“ liegen nicht in ${stemFolder(tuneName(sample.name))}: Analyse per Signalverarbeitung.`;
      } catch (e) {
        note = `Stem-Trennung nicht möglich (${errorText(e)}): Analyse per Signalverarbeitung.`;
      }
    }
  }
  if (stems.length) {
    try {
      return { analysis: await read.fromStems(sample, stems), ...(note ? { note } : {}) };
    } catch (e) {
      note = `Die Stems konnten nicht gelesen werden (${errorText(e)}): Analyse per Signalverarbeitung.`;
    }
  }
  return { analysis: await read.fromMix(sample), ...(note ? { note } : {}) };
}
