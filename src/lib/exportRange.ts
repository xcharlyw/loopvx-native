import { projectEndBars } from '../audio/timing';
import type { Project } from '../types';

export type ExportRange = 'content' | 'loop';

export const fileSafe = (name: string, fallback: string) => name.replace(/[^\w\s+.-]/g, ' ').replace(/\s+/g, ' ').trim() || fallback;

/** By default all clip content (first clip to the last clip's end); the loop region only when chosen and the loop is on. */
export function regionOf(project: Project, range: ExportRange): { from: number; to: number } {
  if (range === 'loop' && project.loop.enabled) return { from: project.loop.start, to: project.loop.end };
  let first = Infinity;
  for (const t of project.tracks) if (!t.reference) for (const c of t.clips) first = Math.min(first, c.start);
  return { from: Number.isFinite(first) ? Math.floor(first) : 0, to: projectEndBars(project) };
}

/** "3,4 MB" / "820 KB" for the export feedback. */
export function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
