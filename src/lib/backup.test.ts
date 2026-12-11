import { packProject, unpackProject, usedSampleIds } from './backup';
import { addClip, createProject, setSlot } from './project';

describe('project backup files', () => {
  const sample = (id: string, name: string) => ({ id, name, category: 'kick' as const, addedAt: 1, uri: 'file:///device/only' });

  it('round-trips the project and its audio', () => {
    let p = createProject('Rave');
    p = addClip(p, p.tracks[0].id, { id: 'c', sampleId: 'a', start: 0, length: 4, offset: 0 });
    const packed = packProject(p, [
      { sample: sample('a', 'kick.wav'), data: new Uint8Array([1, 2, 3]) },
      { sample: sample('b', 'vox.mp3'), data: new Uint8Array([9]) },
    ]);
    const { project, samples } = unpackProject(packed);
    expect(project).toEqual(p);
    expect(samples.map((s) => [s.sample.id, s.sample.uri, [...s.data]])).toEqual([
      ['a', undefined, [1, 2, 3]],
      ['b', undefined, [9]],
    ]);
  });

  it('finds samples used in the arrangement and the session grid', () => {
    let p = createProject();
    p = addClip(p, p.tracks[0].id, { id: 'c', sampleId: 'a', start: 0, length: 4, offset: 0 });
    p = setSlot(p, p.tracks[1].id, 2, 'b');
    expect([...usedSampleIds(p)].sort()).toEqual(['a', 'b']);
  });

  it('rejects files that are not SAMPLEVX projects', () => {
    expect(() => unpackProject(new Uint8Array([1, 2, 3]))).toThrow('keine SAMPLEVX-Projektdatei');
  });
});

describe('Drive samples without audio', () => {
  it('travel as metadata only and come back without bytes', () => {
    const project = { id: 'p', name: 'x', bpm: 155, key: 'F minor', sceneCount: 1, tracks: [], loop: { enabled: false, start: 0, end: 8 }, updatedAt: 1 } as never;
    const sample = { id: 'drive:abc', name: 'Kick Loop.wav', category: 'kick', driveId: 'abc', addedAt: 1 } as never;
    const local = { id: 'local:1', name: 'Gone.wav', category: 'kick', addedAt: 1 } as never;
    const out = unpackProject(packProject(project, [{ sample, data: new Uint8Array(0) }, { sample: local, data: new Uint8Array(0) }]));
    expect(out.samples.map((s) => [s.sample.id, s.data.length])).toEqual([['drive:abc', 0]]); // a local sample without bytes is still dropped
  });
});
