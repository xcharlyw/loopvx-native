import type { Project, Track } from '../types';

// Live collaboration on one project (pure part): what changed between two versions of the project, how a change from someone
// else is merged in (last writer wins per track and per project setting, the same on every device), colours per person, and
// splitting big messages for the realtime channel.

/** The project settings that travel as their own pieces (each with its own "who changed it last"). */
export const META_KEYS = ['name', 'bpm', 'key', 'scale', 'progression', 'loop', 'markers', 'master', 'sceneCount'] as const;
export type MetaKey = (typeof META_KEYS)[number];

/** When and by whom a piece was changed last: the later one wins, equal times go to the larger user id (the same on every device). */
export interface Rev {
  at: number;
  by: string;
}
export type Revs = Record<string, Rev>;

export const newer = (a: Rev, b: Rev | undefined): boolean => !b || a.at > b.at || (a.at === b.at && a.by > b.by);

/** A change: whole tracks that changed, tracks that are gone, the track order and project settings, each piece with its rev. */
export interface CollabPatch {
  from: string;
  tracks?: { track: Track; rev: Rev }[];
  removed?: { id: string; rev: Rev }[];
  order?: { ids: string[]; rev: Rev };
  meta?: { key: MetaKey; value: unknown; rev: Rev }[];
}

/** What differs from `prev` to `next` (tracks by object identity: the project is immutable, so an untouched track is the same object). */
export function diffProject(prev: Project, next: Project): { tracks: Track[]; removed: string[]; order: string[] | null; meta: MetaKey[] } {
  const before = new Map(prev.tracks.map((t) => [t.id, t]));
  const after = new Set(next.tracks.map((t) => t.id));
  const tracks = next.tracks.filter((t) => before.get(t.id) !== t);
  const removed = prev.tracks.filter((t) => !after.has(t.id)).map((t) => t.id);
  const sameOrder = prev.tracks.length === next.tracks.length && prev.tracks.every((t, i) => t.id === next.tracks[i].id);
  const meta = META_KEYS.filter((k) => prev[k] !== next[k]);
  return { tracks, removed, order: sameOrder ? null : next.tracks.map((t) => t.id), meta };
}

export const isEmptyDiff = (d: ReturnType<typeof diffProject>) => !d.tracks.length && !d.removed.length && !d.order && !d.meta.length;

/** A rev for a change made now: later than every rev this device has seen (clocks of two phones are never quite equal). */
export function nextRev(by: string, revs: Revs, now = Date.now()): Rev {
  let at = now;
  for (const r of Object.values(revs)) if (r.at >= at) at = r.at + 1;
  return { at, by };
}

/** The patch for a local change, and the revs it sets. */
export function makePatch(prev: Project, next: Project, by: string, revs: Revs, now = Date.now()): { patch: CollabPatch | null; revs: Revs } {
  const d = diffProject(prev, next);
  if (isEmptyDiff(d)) return { patch: null, revs };
  const rev = nextRev(by, revs, now);
  const out: Revs = { ...revs };
  const patch: CollabPatch = { from: by };
  if (d.tracks.length) {
    patch.tracks = d.tracks.map((track) => ({ track, rev }));
    for (const t of d.tracks) out[`track:${t.id}`] = rev;
  }
  if (d.removed.length) {
    patch.removed = d.removed.map((id) => ({ id, rev }));
    for (const id of d.removed) out[`track:${id}`] = rev;
  }
  if (d.order) {
    patch.order = { ids: d.order, rev };
    out.order = rev;
  }
  if (d.meta.length) {
    patch.meta = d.meta.map((key) => ({ key, value: next[key], rev }));
    for (const k of d.meta) out[`meta:${k}`] = rev;
  }
  return { patch, revs: out };
}

/** Clip ids that are new or changed in `next` against `prev` on one track (for the coloured flash on the clips someone else touched). */
function changedClips(prev: Track | undefined, next: Track): string[] {
  const old = new Map((prev?.clips ?? []).map((c) => [c.id, c]));
  return next.clips.filter((c) => old.get(c.id) !== c && JSON.stringify(old.get(c.id)) !== JSON.stringify(c)).map((c) => c.id);
}

/**
 * Merge someone else's patch into the project: a piece is taken only when its rev is newer than what this device has for it, so every
 * device ends with the same project whatever order the messages came in. Returns the project, the revs and what changed.
 */
export function applyPatch(project: Project, patch: CollabPatch, revs: Revs): { project: Project; revs: Revs; clips: string[]; tracks: string[] } {
  const out: Revs = { ...revs };
  let tracks = project.tracks.slice();
  const clips: string[] = [];
  const touched: string[] = [];
  let applied = false;
  for (const { track, rev } of patch.tracks ?? []) {
    const key = `track:${track.id}`;
    if (!newer(rev, out[key])) continue;
    out[key] = rev;
    const i = tracks.findIndex((t) => t.id === track.id);
    clips.push(...changedClips(i >= 0 ? tracks[i] : undefined, track));
    touched.push(track.id);
    applied = true;
    if (i >= 0) tracks[i] = track;
    else tracks.push(track);
  }
  for (const { id, rev } of patch.removed ?? []) {
    const key = `track:${id}`;
    if (!newer(rev, out[key])) continue;
    out[key] = rev;
    applied = true;
    tracks = tracks.filter((t) => t.id !== id);
  }
  if (patch.order && newer(patch.order.rev, out.order)) {
    out.order = patch.order.rev;
    applied = true;
    const pos = new Map(patch.order.ids.map((id, i) => [id, i]));
    // Tracks the order does not know (added here meanwhile) keep their place at the end.
    tracks = tracks.map((t, i) => ({ t, i })).sort((a, b) => (pos.get(a.t.id) ?? 1e6 + a.i) - (pos.get(b.t.id) ?? 1e6 + b.i)).map((x) => x.t);
  }
  let next: Project = { ...project, tracks };
  for (const { key, value, rev } of patch.meta ?? []) {
    if (!(META_KEYS as readonly string[]).includes(key) || !newer(rev, out[`meta:${key}`])) continue;
    out[`meta:${key}`] = rev;
    applied = true;
    next = { ...next, [key]: value } as Project;
  }
  return { project: applied ? next : project, revs: out, clips, tracks: touched };
}

/** One colour per person in the session, the same on every device (from the user id). */
export const COLLAB_COLORS = ['#ff5a8a', '#3dd6ff', '#ffb02e', '#9b7bff', '#4cd97b', '#ff7a3d', '#e04dff', '#f2e94e'];

export function colorFor(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return COLLAB_COLORS[h % COLLAB_COLORS.length];
}

/** Realtime messages have a size limit: a big text (a whole project) goes as numbered pieces and is put back together. */
export const CHUNK_CHARS = 90_000;

export interface Chunk {
  id: string;
  i: number;
  n: number;
  part: string;
}

export function splitText(id: string, text: string, size = CHUNK_CHARS): Chunk[] {
  const n = Math.max(1, Math.ceil(text.length / size));
  return Array.from({ length: n }, (_, i) => ({ id, i, n, part: text.slice(i * size, (i + 1) * size) }));
}

/** Collects pieces; `add` returns the whole text once every piece of that message is there. */
export class ChunkCollector {
  private parts = new Map<string, { n: number; got: Map<number, string>; at: number }>();

  add(c: Chunk, now = Date.now()): string | null {
    // Messages that never completed (a piece got lost) are dropped after a minute.
    for (const [id, p] of this.parts) if (now - p.at > 60_000) this.parts.delete(id);
    let p = this.parts.get(c.id);
    if (!p) {
      p = { n: c.n, got: new Map(), at: now };
      this.parts.set(c.id, p);
    }
    p.got.set(c.i, c.part);
    if (p.got.size < p.n) return null;
    this.parts.delete(c.id);
    return Array.from({ length: p.n }, (_, i) => p!.got.get(i) ?? '').join('');
  }
}

/** Where a person points in the arrangement: a bar and a track (and how far down in that track's row, 0..1). */
export interface CollabCursor {
  from: string;
  bar: number;
  trackId: string | null;
  y: number;
  at: number;
}

/** The track row under a y position in the lanes (rows of different heights, open automation lanes count). */
export function rowAt(heights: number[], y: number): { index: number; within: number } | null {
  let top = 0;
  for (let i = 0; i < heights.length; i++) {
    if (y < top + heights[i]) return { index: i, within: Math.max(0, Math.min(1, (y - top) / heights[i])) };
    top += heights[i];
  }
  return null;
}
