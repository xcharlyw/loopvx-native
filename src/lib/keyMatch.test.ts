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
  it('does nothing to the notes when the kick already rings on the key', () => {
    const base = createProject('x', 155, 'F minor');
    const out = matchKey(base, 5);
    expect(out.shift).toBe(0);
    expect(out.moved).toBe(0);
    expect(out.key).toBe('F minor');
  });
});
