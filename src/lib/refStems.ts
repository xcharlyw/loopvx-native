import { styleFeatures, styleHint, type StyleFeatures, type StyleHint } from '../audio/styleFeatures';
import { detectTempo } from '../audio/tempo';
import type { Sample } from '../types';
import type { ArrangePlan, PlanSection } from './arrangePlan';
import { transcribeDrums } from './drumSplit';
import { barLevels, stemKindOf, structureFromStems, type StemKind } from './referenceArrange';
import { stemFolder, tuneName } from './stemNames';
import { DEFAULT_RECIPE } from './trackBuild';

// A reference tune read from its STEMS (ElevenLabs stem separation: Drums, Bass, Synth + FX, Keys, Gitarre, Vocal) instead of from the
// finished mix: how loud each stem is in every bar says where the drums, the bass, the synth and the vocal really play (the mix
// analysis measures kick, bass and hats only and ASSUMES the synth and the vocal), and the synth stem tells what kind of line it
// plays (styleFeatures.ts). Pure, so it is tested on synthetic stems; refRun.ts decodes the real ones.

export interface StemSignal {
  kind: StemKind;
  /** Mono samples (24 kHz at most is plenty) and their rate. */
  data: Float32Array;
  sampleRate: number;
}

export interface StemReading {
  bpm: number;
  /** Where bar 1 starts in the file (the first kick on a beat). */
  offsetSec: number;
  sections: PlanSection[];
  /** The stems that were measured. */
  kinds: StemKind[];
  /** What the synth stem plays, and the suggestion for the builder; undefined when no stem plays in enough bars. */
  style?: { hint: StyleHint; features: StyleFeatures };
}

/** The stems of a reference sample in the library ("Stems Export/<tune>/<tune> - Drums.mp3" ...); [] unless there is a drums stem. */
export function stemsOf(sample: Pick<Sample, 'name'>, samples: Sample[]): Sample[] {
  const folder = stemFolder(tuneName(sample.name));
  const stems = samples.filter((s) => s.folder === folder && stemKindOf(s.name));
  return stems.some((s) => stemKindOf(s.name) === 'drums') ? stems : [];
}

/** The loudest of a stem's bars (its 90th percentile), to pick the main one of several synth stems. */
const loud = (levels: number[]) => [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0;

/**
 * Tempo (known, else measured on the drums), bar 1, the structure from every stem's level per bar, and the synth line's style.
 * Throws when there is no drums stem or no tempo.
 */
export function readStemSignals(stems: StemSignal[], knownBpm?: number): StemReading {
  const drums = stems.find((s) => s.kind === 'drums');
  if (!drums) throw new Error('Ohne Drums-Stem kann ich das Raster nicht finden.');
  const guess = knownBpm ?? detectTempo(drums.data, drums.sampleRate, { minBpm: 120, maxBpm: 200, maxSeconds: 60 })?.bpm;
  if (!guess) throw new Error('Das Tempo des Tunes wurde nicht erkannt: trag das BPM in der Library ein und versuch es nochmal.');
  const named = Math.abs(guess - Math.round(guess)) <= 0.35 ? Math.round(guess) : guess;
  const t = transcribeDrums(drums.data, drums.sampleRate, named);
  const bpm = Math.abs(t.bpm - named) < 0.05 ? named : Math.round(t.bpm * 100) / 100;
  const offsetSec = t.downbeatMs / 1000;
  const levels: Partial<Record<StemKind, number[]>> = {};
  const synthLevels: { stem: StemSignal; levels: number[] }[] = [];
  for (const s of stems) {
    const lv = barLevels(s.data, s.sampleRate, bpm, offsetSec);
    // Keys and guitar count with the synth stem: the louder bar of the two.
    levels[s.kind] = levels[s.kind] ? levels[s.kind]!.map((v, i) => Math.max(v, lv[i] ?? 0)) : lv;
    if (s.kind === 'synth') synthLevels.push({ stem: s, levels: lv });
  }
  const sections = structureFromStems(levels);
  if (!sections.length) throw new Error('Die Stems sind zu kurz für einen Aufbau.');
  // The style comes from the main synth stem: the loudest one that plays in enough bars.
  let style: StemReading['style'];
  for (const { stem } of [...synthLevels].sort((a, b) => loud(b.levels) - loud(a.levels))) {
    const features = styleFeatures(stem.data, stem.sampleRate, bpm, offsetSec);
    if (features) {
      style = { hint: styleHint(features), features };
      break;
    }
  }
  return { bpm, offsetSec, sections, kinds: [...new Set(stems.map((s) => s.kind))], ...(style ? { style } : {}) };
}

/**
 * The plan with the synth sound and the melody style a reference's synth stem suggests, in place of the plan's own pick: the followed
 * reference's, else the first one that has a style. `from` names it for the result. The plan is returned as it is when `use` is off or
 * no reference was read from stems.
 */
export function withReferenceStyle(plan: ArrangePlan, refs: { name: string; style?: { hint: StyleHint } }[], follow: number | null, use: boolean): { plan: ArrangePlan; from?: { name: string; hint: StyleHint } } {
  const ref = use ? (follow !== null && refs[follow]?.style ? refs[follow] : refs.find((r) => r.style)) : undefined;
  if (!ref?.style) return { plan };
  const { hint } = ref.style;
  return { plan: { ...plan, build: { ...(plan.build ?? DEFAULT_RECIPE), sound: hint.sound }, styles: { ...plan.styles, lead: hint.lead } }, from: { name: ref.name, hint } };
}
