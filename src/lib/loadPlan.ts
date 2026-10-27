import { TYPE_CATEGORY, TYPE_LABEL } from '../audio/category';
import type { Project, Sample, SampleCategory, SampleType, Track } from '../types';
import { CATEGORY_LABELS, trackKind } from './project';
import { sampleFormOf, sampleTypeOf } from './sampleType';

// Where a sample goes when it is loaded from the library (Karl: "name the track after the sample's category when it is loaded into the project;
// add a new audio or MIDI track with the sample if it does not fit a track of the basic template"). Pure, tested; placeSample runs it.
// A loop is an audio clip on an audio track; a one-shot is a sampler on a MIDI track with a pattern (sampleType.ts).

export interface LoadPlan {
  type?: SampleType;
  form: 'loop' | 'shot';
  /** The kind of track the sample needs. */
  kind: 'audio' | 'midi';
  /** An existing track to load onto. */
  trackId?: string;
  /** Otherwise the new track to make: its name, coarse category (colour) and the type it is for. */
  newTrack?: { name: string; category: SampleCategory; sampleType?: SampleType; index: number };
}

/** Which sample types a track of the basic template takes (Kick, Top Loop, Synth / Lead, Vocals): everything else gets its own track. */
const TEMPLATE_FIT: Record<SampleCategory, SampleType[]> = { kick: ['kick'], top: ['top', 'groove'], synth: ['lead', 'acid', 'melodic', 'seq', 'screech'], vocal: ['vocal'], other: [] };

/** The name a track for this sample gets: the type's name, else the coarse category's. */
export const trackNameFor = (type: SampleType | undefined, category: SampleCategory) => (type ? TYPE_LABEL[type] : CATEGORY_LABELS[category]);

const usable = (t: Track) => !t.reference && trackKind(t) !== 'group';

/** A free name: "Kick", else "Kick 2", "Kick 3" … */
export function freeTrackName(project: Project, name: string): string {
  const taken = new Set(project.tracks.map((t) => t.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/** A new track sits after the last track of its coarse category (a new "Bass" after the Kick), else at the end. */
function insertIndex(project: Project, category: SampleCategory): number {
  let at = -1;
  project.tracks.forEach((t, i) => {
    if (t.category === category && !t.reference) at = i;
  });
  return at < 0 ? project.tracks.length : at + 1;
}

export function loadPlan(project: Project, sample: Sample): LoadPlan {
  const type = sampleTypeOf(sample);
  const form = sampleFormOf(sample, project.bpm);
  const kind = form === 'shot' ? 'midi' : 'audio';
  const category = type ? TYPE_CATEGORY[type] : sample.category;
  const name = trackNameFor(type, category);
  const tracks = project.tracks.filter((t) => usable(t) && trackKind(t) === kind);
  if (kind === 'midi') {
    // A shot reuses only a sampler that already plays this very sample; any other sound gets its own track (loading never swaps a sound out).
    const same = tracks.find((t) => t.synth?.wave === 'sample' && t.synth.sampleId === sample.id && !t.synth.slices);
    if (same) return { type, form, kind, trackId: same.id };
  } else {
    // A loop goes onto the track made for its type (or named like it), else onto the template track that takes it.
    const own = tracks.find((t) => (type && t.sampleType === type) || t.name.toLowerCase() === name.toLowerCase());
    if (own) return { type, form, kind, trackId: own.id };
    const template = type ? tracks.find((t) => !t.sampleType && TEMPLATE_FIT[t.category].includes(type)) : undefined;
    if (template) return { type, form, kind, trackId: template.id };
  }
  // A shot whose name is taken (by the audio track of the template, "Kick") is the "Kick Shot" track.
  const taken = project.tracks.some((t) => t.name.toLowerCase() === name.toLowerCase());
  const fresh = freeTrackName(project, kind === 'midi' && taken ? `${name} Shot` : name);
  return { type, form, kind, newTrack: { name: fresh, category, ...(type ? { sampleType: type } : {}), index: insertIndex(project, category) } };
}

/** "Kick" (an existing track) or "neue Spur „Bass“" / "neue MIDI-Spur „Kick Shot“", for the browser's ＋ button. */
export function loadPlanLabel(project: Project, plan: LoadPlan): string {
  if (plan.trackId) return project.tracks.find((t) => t.id === plan.trackId)?.name ?? '';
  return `${plan.kind === 'midi' ? 'neue MIDI-Spur' : 'neue Spur'} „${plan.newTrack?.name ?? ''}“`;
}
