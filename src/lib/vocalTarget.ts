import type { Project, Track } from '../types';
import { trackKind } from './project';

// Where a new AI vocal lands. The selected audio track counts only when it is meant for it: a vocal track or one without a fixed role.
// A drum or synth loop track (Kick, Top Loop, Synth / Lead) is selected by default in a new project, and a vocal there would play on
// the kick track. Otherwise the first empty vocal track, else a new one.

/** A selected audio track a vocal may go on (not the template's kick, top or synth loop track). */
export function takesVocal(t: Track): boolean {
  return trackKind(t) === 'audio' && !t.reference && (t.category === 'vocal' || t.category === 'other');
}

/** The track the vocal goes on, or null for a new vocal track. */
export function vocalTarget(project: Project, selectedTrackId: string | null | undefined): Track | null {
  const selected = project.tracks.find((t) => t.id === selectedTrackId);
  if (selected && takesVocal(selected)) return selected;
  return project.tracks.find((t) => t.category === 'vocal' && trackKind(t) === 'audio' && !t.reference && t.clips.length === 0) ?? null;
}

/** The name of the track a new vocal track gets ("Vocals", "Vocals 2" …). */
export function newVocalName(project: Project): string {
  const n = project.tracks.filter((t) => t.category === 'vocal' && !t.reference).length;
  return n ? `Vocals ${n + 1}` : 'Vocals';
}
