import { engine } from '../audio/engine';
import { detectTempo } from '../audio/tempo';
import type { Sample } from '../types';
import type { PlanSection } from './arrangePlan';
import { bandOf, monoForAnalysis, transcribeDrums } from './drumSplit';
import { barLevels } from './referenceArrange';
import { lowBand, mixBars, structureFromMix } from './refTunes';
import { upsertSamples } from './store';

// Reading a reference tune (the finished mix from the library): tempo, where bar 1 starts, and its structure (refTunes.ts).

export interface RefAnalysis {
  sampleId: string;
  name: string;
  bpm: number;
  /** Where bar 1 starts in the file (the first kick on a beat). */
  offsetSec: number;
  bars: number;
  seconds: number;
  sections: PlanSection[];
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
  const out: RefAnalysis = { sampleId: sample.id, name: sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''), bpm, offsetSec, bars: sections.reduce((n, s) => n + s.bars, 0), seconds: buffer.duration, sections };
  cache.set(sample.id, out);
  return out;
}
