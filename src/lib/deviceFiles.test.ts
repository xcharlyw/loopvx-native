import { deviceFileKind } from './deviceFiles';

describe('deviceFileKind', () => {
  it('the extension decides, a .mid is never audio even when the browser says audio/midi', () => {
    expect(deviceFileKind('Bass Riff.mid', 'audio/midi')).toBe('midi');
    expect(deviceFileKind('LEAD.MIDI')).toBe('midi');
    expect(deviceFileKind('Kick.wav', 'audio/wav')).toBe('audio');
    expect(deviceFileKind('Sprachmemo.m4a', '')).toBe('audio');
    expect(deviceFileKind('loop.AIF')).toBe('audio');
  });
  it('without a known extension the type answers, anything else is other', () => {
    expect(deviceFileKind('recording', 'audio/mpeg')).toBe('audio');
    expect(deviceFileKind('recording', 'audio/x-midi')).toBe('midi');
    expect(deviceFileKind('notes.txt', 'text/plain')).toBe('other');
    expect(deviceFileKind('mystery')).toBe('other');
  });
});
