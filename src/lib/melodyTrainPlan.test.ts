import type { Sample } from '../types';
import { eventsToNotes, midiFolders, synthStems, trainableLoops } from './melodyTrainPlan';

const s = (id: string, name: string, extra: Partial<Sample> = {}): Sample => ({ id, name, category: 'synth', addedAt: 0, ...extra }) as Sample;

describe('melody training plan', () => {
  it('takes synth loops of the user, not drums, stems, shots or what was learned', () => {
    const lib = [
      s('a', 'PYREZ_LEAD_LOOP_155_F.wav', { bpm: 155 }),
      s('b', 'Screech Loop 150 Am.wav', { bpm: 150 }),
      s('c', 'Kick Loop 150.wav', { category: 'kick', bpm: 150 }),
      s('d', 'Lead Shot C.wav'),
      s('e', 'Tune - Synth + FX.mp3', { folder: 'Stems Export/Tune', bpm: 150 }),
      s('f', 'Acid Loop 150.wav', { bpm: 150 }),
    ];
    const learned = [{ from: 'f' }] as never;
    expect(trainableLoops(lib, learned, 150).map((x) => x.id)).toEqual(['a', 'b']);
    expect(synthStems(lib, []).map((x) => x.id)).toEqual(['e']);
  });

  it('groups MIDI files by folder, most first, and counts the new ones', () => {
    const files = [
      { id: '1', name: 'Loop_01_F.mid', parents: ['p1'] },
      { id: '2', name: 'Loop_02_F.mid', parents: ['p1'] },
      { id: '3', name: 'Hook.mid', parents: ['p2'] },
      { id: '4', name: 'notes.txt', parents: ['p2'] },
    ];
    const g = midiFolders(files, [{ from: '1' }] as never);
    expect(g.map((x) => [x.id, x.files.length, x.fresh])).toEqual([['p1', 2, 1], ['p2', 1, 1]]);
  });

  it('turns seconds into bars at the tempo', () => {
    const [n] = eventsToNotes([{ start: 0.4, end: 0.8, pitch: 65, velocity: 0.9 }], 150);
    expect(n.start).toBeCloseTo(0.25);
    expect(n.length).toBeCloseTo(0.25);
  });
});
