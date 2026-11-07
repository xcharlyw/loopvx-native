import { createMidiClip, createMidiTrack, createProject } from './project';
import { keyShift, matchKey } from './keyMatch';
import { applyPreset, presetById } from '../audio/presets';

describe('keyShift', () => {
  it('takes the shorter way round the octave', () => {
    expect(keyShift('F minor', 9)).toBe(4); // F -> A
    expect(keyShift('F minor', 2)).toBe(-3); // F -> D
    expect(keyShift('F minor', 5)).toBe(0);
    expect(keyShift('', 3)).toBe(0); // unknown key: nothing to move from
  });
  it('counts a major key from its relative minor, since the new key is minor', () => {
    expect(keyShift('C major', 9)).toBe(0); // C major = A minor
    expect(keyShift('C major', 2)).toBe(5); // A minor -> D minor
  });
});

describe('matchKey', () => {
  it('moves the pitched MIDI tracks to the kick key and leaves drums alone', () => {
    const lead = applyPreset(createMidiTrack(8, 'Lead'), presetById('tl-uplift')!);
    const drums = applyPreset(createMidiTrack(8, 'Drums'), presetById('kit-909')!);
    const clip = { ...createMidiClip(0, 4), notes: [{ pitch: 65, start: 0, length: 1, velocity: 0.8 }] };
    const base = { ...createProject('x', 155, 'F minor'), tracks: [{ ...lead, clips: [clip] }, { ...drums, clips: [{ ...clip, id: 'd' }] }] };
    const out = matchKey(base, 9);
    expect(out.key).toBe('A minor');
    expect(out.shift).toBe(4);
    expect(out.moved).toBe(1);
    expect(out.project.tracks[0].clips[0].notes?.[0].pitch).toBe(69);
    expect(out.project.tracks[1].clips[0].notes?.[0].pitch).toBe(65);
  });
  it('leaves drum shots on samplers alone, moves a bass sampler', () => {
    const note = { ...createMidiClip(0, 4), notes: [{ pitch: 60, start: 0, length: 0.25, velocity: 0.8 }] };
    const sampler = (name: string, sampleId: string, extra: object = {}) => {
      const t = createMidiTrack(8, name);
      return { ...t, ...extra, synth: { ...t.synth!, wave: 'sample' as const, sampleId }, clips: [{ ...note, id: name }] };
    };
    const base = {
      ...createProject('x', 155, 'F minor'),
      tracks: [
        sampler('Kick Shot', 'k', { sampleType: 'kick' }),
        sampler('Hat', 'h'),
        sampler('One', 'o', {}),
        sampler('Sub', 'b'),
        // Loaded as a hat, but now plays a bass one-shot: the sample it plays decides.
        sampler('Swapped', 'b', { sampleType: 'closedhat' }),
      ],
    };
    // Every sampler starts as one-shot (SAMPLER_PRESET), bass samplers too: that alone says nothing about drums.
    base.tracks = base.tracks.map((t) => ({ ...t, synth: { ...t.synth!, oneShot: true } }));
    const types: Record<string, 'closedhat' | 'bass'> = { h: 'closedhat', b: 'bass' };
    const out = matchKey(base, 9, (id) => types[id]);
    expect(out.project.tracks.map((t) => t.clips[0].notes?.[0].pitch)).toEqual([60, 60, 64, 64, 64]);
    expect(out.moved).toBe(3);
  });
  it('lets the scale follow the new key', () => {
    const base = { ...createProject('x', 155, 'C major'), scale: 'major' as const };
    expect(matchKey(base, 9).project.scale).toBeUndefined();
  });
  it('does nothing to the notes when the kick already rings on the key', () => {
    const base = createProject('x', 155, 'F minor');
    const out = matchKey(base, 5);
    expect(out.shift).toBe(0);
    expect(out.moved).toBe(0);
    expect(out.key).toBe('F minor');
  });
});
