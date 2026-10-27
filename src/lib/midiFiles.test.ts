import type { DriveFile } from './drive';
import { midiDriveFiles, midiFileName } from './midiFiles';

describe('midiFileName', () => {
  it('keeps a readable name and always ends in .mid', () => {
    expect(midiFileName('Bass Riff.mid')).toBe('Bass Riff.mid');
    expect(midiFileName('lead:01/final.MIDI')).toBe('lead 01 final.mid');
    expect(midiFileName('')).toBe('MIDI.mid');
  });
});

describe('midiDriveFiles', () => {
  it('lists only .mid files, newest first', () => {
    const f = (name: string, modifiedTime: string): DriveFile => ({ id: name, name, modifiedTime });
    const out = midiDriveFiles([f('a.mid', '2026-10-01'), f('b.txt', '2026-10-09'), f('c.midi', '2026-10-05')]);
    expect(out.map((x) => x.name)).toEqual(['c.midi', 'a.mid']);
  });
});
