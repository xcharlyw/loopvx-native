import type { Clip, Project, Sample, Track } from '../types';
import { addClip, removeClip } from './project';

/** Library folder every generated vocal is filed in. */
export const AI_VOCALS_FOLDER = 'AI Vocals';

export function isAiVocalSample(sample: { id: string; folder?: string }): boolean {
  return sample.id.startsWith('vocal:') || sample.folder === AI_VOCALS_FOLDER;
}

const usesSample = (track: Track, sampleId: string): boolean => {
  if (track.clips.some((c) => c.sampleId === sampleId)) return true;
  if (track.slots?.some((slot) => slot?.sampleId === sampleId)) return true;
  if (track.synth?.sampleId === sampleId) return true;
  if (track.frozen?.sampleId === sampleId) return true;
  const layers = track.synth?.kickLayers;
  if (layers) {
    for (const layer of Object.values(layers)) if (layer?.sampleId === sampleId) return true;
  }
  return false;
};

/** True when this project still plays the sample (a clip, a slot, an instrument or a freeze). */
export function projectUsesSample(project: Project, sampleId: string): boolean {
  return project.tracks.some((t) => usesSample(t, sampleId));
}

/** Sample ids played by every project except `exceptProjectId` (a take the user kept in another project). */
export function sampleIdsInOtherProjects(projects: Pick<Project, 'id' | 'tracks'>[], exceptProjectId: string): Set<string> {
  const ids = new Set<string>();
  for (const project of projects) {
    if (project.id === exceptProjectId) continue;
    for (const track of project.tracks) {
      for (const clip of track.clips) if (clip.sampleId) ids.add(clip.sampleId);
      for (const slot of track.slots ?? []) if (slot?.sampleId) ids.add(slot.sampleId);
      if (track.synth?.sampleId) ids.add(track.synth.sampleId);
      if (track.frozen?.sampleId) ids.add(track.frozen.sampleId);
      const layers = track.synth?.kickLayers;
      if (layers) for (const layer of Object.values(layers)) if (layer?.sampleId) ids.add(layer.sampleId);
    }
  }
  return ids;
}

/**
 * The AI vocal clip on `trackId` that starts on this bar (0-based), if one is there.
 * A sample the user moved out of the AI Vocals folder is still the take that was generated there.
 */
export function takeAt(project: Project, samples: { id: string; folder?: string }[], trackId: string, bar: number): Clip | null {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return null;
  const byId = new Map(samples.map((s) => [s.id, s]));
  const start = Math.floor(bar);
  return (
    track.clips.find((c) => {
      if (c.notes || Math.floor(c.start) !== start) return false;
      const sample = byId.get(c.sampleId);
      return sample ? isAiVocalSample(sample) : c.sampleId.startsWith('vocal:');
    }) ?? null
  );
}

/**
 * A spoken take (no tempo of its own: text-to-speech keeps its natural length) at this bar.
 * Sung AI vocals carry the project tempo and are not stretched from here.
 */
export function spokenClip(
  project: Project,
  samples: Pick<Sample, 'id' | 'folder' | 'bpm'>[],
  trackId: string,
  bar: number,
): { sampleId: string; clipId: string } | null {
  const clip = takeAt(project, samples, trackId, bar);
  if (!clip) return null;
  const sample = samples.find((s) => s.id === clip.sampleId);
  if (!sample || sample.bpm) return null;
  return { sampleId: sample.id, clipId: clip.id };
}

export interface TakePlan {
  /** The project after the new clip is in place. One value: one undo step. */
  project: Project;
  /** The previous AI vocal clip at the same track and bar, when this take replaces it. */
  replacedClipId: string | null;
  /**
   * The replaced sample, when nothing else plays it and the user left it in the AI Vocals folder.
   * Null when they kept it (another clip, a slot, another project, or a different folder).
   */
  dropSampleId: string | null;
}

/**
 * Puts `clip` on `trackId`. An AI vocal that already starts on the same bar is replaced.
 * The caller applies `project` in one `updateProject` and then removes `dropSampleId` from the library.
 */
export function planVocalTake(
  project: Project,
  samples: Pick<Sample, 'id' | 'folder'>[],
  trackId: string,
  clip: Clip,
  keptIds: ReadonlySet<string> = new Set(),
): TakePlan {
  const previous = takeAt(project, samples, trackId, clip.start);
  const next = previous ? addClip(removeClip(project, previous.id), trackId, clip) : addClip(project, trackId, clip);
  if (!previous) return { project: next, replacedClipId: null, dropSampleId: null };
  const sample = samples.find((s) => s.id === previous.sampleId);
  const moved = !!sample?.folder && sample.folder !== AI_VOCALS_FOLDER;
  const kept = !sample || !isAiVocalSample(sample) || moved || keptIds.has(sample.id) || projectUsesSample(next, sample.id);
  return { project: next, replacedClipId: previous.id, dropSampleId: kept ? null : sample.id };
}

/**
 * Samples an undo step still needs: they were in the snapshot, the restored project plays them,
 * and they are gone from the library now (a replaced take that was dropped).
 */
export function samplesUndoRestores(snapshot: Sample[], current: Sample[], project: Project): Sample[] {
  const have = new Set(current.map((s) => s.id));
  return snapshot.filter((s) => !have.has(s.id) && projectUsesSample(project, s.id));
}
