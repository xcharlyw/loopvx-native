import type { Note } from '../types';
import { cleanCorpus, keyOf, notesKey, phraseNotes, toPhrases, topVoice, withPhrases, withoutSource } from './melodyCorpus';

const n = (pitch: number, start: number, length = 1 / 16, velocity = 0.8): Note => ({ pitch, start, length, velocity });
// an F minor pedal riff (F3 = 65): root, root, b3, root, then 5th; 2 bars repeated twice = 4 bars
const riffBar = (bar: number, top: number) => [n(65, bar), n(65, bar + 2 / 16), n(68, bar + 6 / 16), n(65, bar + 8 / 16), n(top, bar + 10 / 16, 2 / 16)];
const riff = [0, 1, 2, 3].flatMap((b) => riffBar(b, b % 2 ? 72 : 70));

describe('melody corpus', () => {
  it('reads keys from names and from notes', () => {
    expect(keyOf('Eb major')).toEqual({ root: 3, mode: 'major' });
    expect(keyOf('nonsense')).toBeUndefined();
    expect(notesKey(riff)).toEqual({ root: 5, mode: 'minor' });
  });

  it('keeps the top voice of chords and marks the source chordy', () => {
    const chords = [0, 0.25, 0.5, 0.75].flatMap((t) => [n(57, t), n(60, t), n(64, t)]);
    const { notes, chordy } = topVoice(chords);
    expect(chordy).toBe(true);
    expect(notes.map((x) => x.pitch)).toEqual([64, 64, 64, 64]);
  });

  it('turns notes into key-free 4-bar phrases and back into any key', () => {
    const [p, ...rest] = toPhrases(riff, { name: 'PYREZ Lead', source: 'loop', from: 's1', key: 'F minor', now: 1 });
    expect(rest).toHaveLength(0);
    expect(p.bars).toBe(4);
    expect(p.notes[0]).toMatchObject({ step: 0, deg: 0, alt: 0 });
    expect(p.notes.map((x) => x.deg).slice(0, 5)).toEqual([0, 0, 2, 0, 3]);
    // back in A minor in the same register: the same shape a third up
    const a = phraseNotes(p, 9, 'minor');
    expect(a.slice(0, 5).map((x) => x.pitch - a[0].pitch)).toEqual([0, 0, 3, 0, 5]);
    expect(a[0].pitch % 12).toBe(9);
  });

  it('drops pieces that teach nothing and cuts long lines', () => {
    expect(toPhrases([n(60, 0), n(60, 0.5), n(60, 1), n(60, 1.5)], { name: 'x', source: 'midi', from: 'f' })).toHaveLength(0);
    const eight = [...riff, ...riff.map((x) => ({ ...x, start: x.start + 4 }))];
    expect(toPhrases(eight, { name: 'x', source: 'midi', from: 'f', key: 'F minor' })).toHaveLength(2);
  });

  it('dedupes, forgets a source and repairs stored data', () => {
    const p = toPhrases(riff, { name: 'a', source: 'loop', from: 's1', key: 'F minor' });
    const again = toPhrases(riff, { name: 'b', source: 'midi', from: 'f2', key: 'F minor' });
    const c = withPhrases(withPhrases([], p), again);
    expect(c).toHaveLength(1);
    expect(c[0].from).toBe('f2'); // the newer copy stays
    expect(withoutSource(c, 'f2')).toHaveLength(0);
    expect(cleanCorpus([{ id: 'x', notes: [{ step: 0, len: 1, deg: 0 }, { step: 2, len: 1, deg: 1 }] }, null, { id: 3 }])).toHaveLength(1);
    expect(cleanCorpus('bad')).toEqual([]);
  });
});
