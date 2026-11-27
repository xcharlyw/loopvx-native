import { createProject, createTrack } from './project';
import { newVocalName, takesVocal, vocalTarget } from './vocalTarget';

describe('vocalTarget', () => {
  const base = createProject('Test');
  const kick = base.tracks.find((t) => t.category === 'kick')!;
  const vocal = base.tracks.find((t) => t.category === 'vocal')!;

  it('never puts a vocal on the kick track that is selected by default', () => {
    expect(takesVocal(kick)).toBe(false);
    expect(vocalTarget(base, kick.id)?.id).toBe(vocal.id);
  });

  it('takes a selected vocal track, even with clips on it', () => {
    const p = { ...base, tracks: base.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [{ id: 'c', sampleId: 's', start: 0, length: 4, offset: 0 }] } : t)) };
    expect(vocalTarget(p, vocal.id)?.id).toBe(vocal.id);
    // not selected and full: a new track
    expect(vocalTarget(p, kick.id)).toBeNull();
    expect(newVocalName(p)).toBe('Vocals 2');
  });

  it('takes a selected audio track without a role, never a reference track', () => {
    const free = createTrack('other', base.sceneCount, 'Aufnahme');
    const ref = { ...createTrack('other', base.sceneCount, 'Ref: Tune'), reference: true };
    const p = { ...base, tracks: [...base.tracks, free, ref] };
    expect(vocalTarget(p, free.id)?.id).toBe(free.id);
    expect(vocalTarget(p, ref.id)?.id).toBe(vocal.id);
  });

  it('names the first vocal track Vocals', () => {
    const p = { ...base, tracks: base.tracks.filter((t) => t.category !== 'vocal') };
    expect(vocalTarget(p, null)).toBeNull();
    expect(newVocalName(p)).toBe('Vocals');
  });
});
