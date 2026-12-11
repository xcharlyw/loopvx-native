import type { Sample } from '../types';
import { clipNotes, liveHex, projectFromAbleton } from './abletonImport';

const sample = (id: string, name: string): Sample => ({ id, name, category: 'kick', addedAt: 0 });

describe('Live arrangement → SAMPLEVX project', () => {
  const set = {
    name: 'Afterglow',
    tempo: 155,
    bpb: 4,
    key: 'F minor',
    cues: [{ time: 32, name: 'Intro' }, { time: 96, name: 'Drop' }, { time: 0, name: 'before' }],
    tracks: [
      { name: 'Kick', midi: false, color: 0xff3300, clips: [{ start: 32, end: 96, file: '/Users/karl/Music/Packs/RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav', startMarker: 4 }, { start: 96, end: 160, file: '/x/Unknown Loop.aif' }] },
      { name: 'Lead', midi: true, color: 0, clips: [{ start: 64, end: 80, looping: true, loopStart: 0, loopEnd: 8, notes: [{ pitch: 65, time: 0, duration: 1, velocity: 127 }, { pitch: 68, time: 6, duration: 4, velocity: 64 }] }] },
      { name: 'Empty', midi: false, clips: [] },
    ],
  };

  it('builds the project: tempo, key, tracks from bar 1, samples by file name, the missing ones listed, markers', () => {
    const { project, missing, matched } = projectFromAbleton(set, [sample('drive:1', 'RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav')]);
    expect(project.name).toBe('Afterglow');
    expect(project.bpm).toBe(155);
    expect(project.key).toBe('F minor');
    expect(project.tracks.map((t) => t.name)).toEqual(['Kick', 'Lead']);
    const kick = project.tracks[0];
    expect(kick.color).toBe('#ff3300');
    expect(kick.clips).toHaveLength(1);
    expect(kick.clips[0]).toMatchObject({ sampleId: 'drive:1', start: 0, length: 16, offset: 1 });
    expect(missing).toEqual(['Unknown Loop.aif']);
    expect(matched).toBe(1);
    const lead = project.tracks[1];
    expect(lead.kind).toBe('midi');
    expect(lead.clips[0]).toMatchObject({ start: 8, length: 4 });
    expect(project.markers?.map((m) => [m.bar, m.name])).toEqual([[0, 'Intro'], [16, 'Drop']]);
  });

  it('repeats a looping MIDI clip and cuts notes at its end', () => {
    const notes = clipNotes({ start: 0, end: 16, looping: true, loopStart: 0, loopEnd: 8, notes: [{ pitch: 60, time: 0, duration: 1, velocity: 127 }, { pitch: 62, time: 6, duration: 4, velocity: 64 }] }, 4);
    expect(notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[60, 0, 0.25], [62, 1.5, 0.5], [60, 2, 0.25], [62, 3.5, 0.5]]);
    expect(notes[0].velocity).toBe(1);
  });

  it('reads Live colours', () => {
    expect(liveHex(0x00ff00, '#000')).toBe('#00ff00');
    expect(liveHex(0, '#abc')).toBe('#abc');
  });
});
