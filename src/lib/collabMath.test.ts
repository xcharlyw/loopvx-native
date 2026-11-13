import type { Project, Track } from '../types';
import { ChunkCollector, applyPatch, colorFor, diffProject, makePatch, newer, rowAt, splitText } from './collabMath';

const track = (id: string, clips: string[] = []): Track =>
  ({ id, name: id, color: '#fff', volume: 1, muted: false, solo: false, clips: clips.map((c) => ({ id: c, sampleId: 's', start: 0, length: 4, offset: 0 })), slots: [] }) as unknown as Track;
const project = (tracks: Track[], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'Song', bpm: 150, key: 'F minor', tracks, sceneCount: 4, loop: { enabled: false, start: 0, end: 4 }, updatedAt: 0, ...extra }) as Project;

describe('collab diff and merge', () => {
  it('finds changed, removed and reordered tracks and changed settings', () => {
    const a = track('a');
    const b = track('b');
    const prev = project([a, b]);
    const next = { ...prev, bpm: 155, tracks: [{ ...b, name: 'B2' }, track('c')] };
    const d = diffProject(prev, next);
    expect(d.tracks.map((t) => t.id)).toEqual(['b', 'c']);
    expect(d.removed).toEqual(['a']);
    expect(d.order).toEqual(['b', 'c']);
    expect(d.meta).toEqual(['bpm']);
    expect(diffProject(prev, { ...prev, tracks: prev.tracks })).toEqual({ tracks: [], removed: [], order: null, meta: [] });
  });

  it('applies another person’s change and reports the touched clips', () => {
    const base = project([track('a', ['c1']), track('b')]);
    const edited = { ...base, tracks: [{ ...base.tracks[0], clips: [...base.tracks[0].clips, { id: 'c2', sampleId: 's', start: 4, length: 4, offset: 0 }] }, base.tracks[1]] } as Project;
    const { patch } = makePatch(base, edited, 'karl', {}, 1000);
    const res = applyPatch(base, patch!, {});
    expect(res.project.tracks[0].clips.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(res.clips).toEqual(['c2']);
    expect(res.tracks).toEqual(['a']);
  });

  it('converges: the later change of a track wins on both devices, whatever order the messages arrive in', () => {
    const base = project([track('a')]);
    const mine = { ...base, tracks: [{ ...base.tracks[0], name: 'Karl' }] };
    const theirs = { ...base, tracks: [{ ...base.tracks[0], name: 'Charly' }] };
    const pk = makePatch(base, mine, 'karl', {}, 1000);
    const pc = makePatch(base, theirs, 'charly', {}, 2000);
    // Karl's device: own change first, then Charly's (later) one.
    const atKarl = applyPatch(mine, pc.patch!, pk.revs);
    // Charly's device: own change first, then Karl's (older) one, which loses.
    const atCharly = applyPatch(theirs, pk.patch!, pc.revs);
    expect(atKarl.project.tracks[0].name).toBe('Charly');
    expect(atCharly.project.tracks[0].name).toBe('Charly');
    expect(atCharly.project).toBe(theirs);
  });

  it('keeps tracks the incoming order does not know at the end', () => {
    const base = project([track('a'), track('b')]);
    const res = applyPatch(project([track('a'), track('b'), track('x')]), { from: 'c', order: { ids: ['b', 'a'], rev: { at: 5, by: 'c' } } }, {});
    expect(res.project.tracks.map((t) => t.id)).toEqual(['b', 'a', 'x']);
    expect(base.tracks.length).toBe(2);
  });

  it('breaks equal times by the user id', () => {
    expect(newer({ at: 1, by: 'b' }, { at: 1, by: 'a' })).toBe(true);
    expect(newer({ at: 1, by: 'a' }, { at: 1, by: 'b' })).toBe(false);
  });
});

describe('collab helpers', () => {
  it('gives the same colour for the same person', () => {
    expect(colorFor('abc')).toBe(colorFor('abc'));
    expect(colorFor('abc')).toMatch(/^#/);
  });

  it('splits a big message and puts it back together in any order', () => {
    const text = 'x'.repeat(250).concat('end');
    const parts = splitText('m1', text, 100);
    expect(parts).toHaveLength(3);
    const c = new ChunkCollector();
    expect(c.add(parts[2])).toBeNull();
    expect(c.add(parts[0])).toBeNull();
    expect(c.add(parts[1])).toBe(text);
  });

  it('finds the track row under a y position', () => {
    expect(rowAt([60, 100, 60], 70)).toEqual({ index: 1, within: 0.1 });
    expect(rowAt([60], 80)).toBeNull();
  });
});
