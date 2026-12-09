import { FEATURES } from './features';
import { parseMidiMessage } from './midiIn';
import { channelTrack, isRemoteChannel, isRemotePort, listedRemoteNotes, remoteAction, remoteFeedback, splitMidi } from './remote';
import { pickOutput } from '../audio/midiOutMath';
import type { Project, Track } from '../types';

const msg = (...bytes: number[]) => parseMidiMessage(bytes);

describe('listedRemoteNotes', () => {
  it('hides Arrangement / Session while the Session view is hidden and lists it when the view is on', () => {
    const before = FEATURES.session;
    try {
      FEATURES.session = false;
      const hidden = listedRemoteNotes();
      expect(hidden.some((n) => n.note === 11 || n.id === 'view')).toBe(false);
      expect(hidden.map((n) => n.note)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17]);

      FEATURES.session = true;
      const shown = listedRemoteNotes();
      expect(shown.find((n) => n.note === 11)).toEqual({ note: 11, id: 'view', label: 'Arrangement / Session' });
      expect(shown).toHaveLength(hidden.length + 1);
    } finally {
      FEATURES.session = before;
    }
  });
});

describe('remoteAction', () => {
  it('maps channel 16 notes to commands, start and stop', () => {
    expect(remoteAction(msg(0x9f, 0, 100))).toEqual({ kind: 'command', id: 'play' });
    expect(remoteAction(msg(0x9f, 1, 100))).toEqual({ kind: 'command', id: 'record' });
    expect(remoteAction(msg(0x9f, 16, 100))).toEqual({ kind: 'start' });
    expect(remoteAction(msg(0x9f, 17, 100))).toEqual({ kind: 'stop' });
    expect(remoteAction(msg(0x9f, 60, 100))).toBeNull(); // unknown note
    expect(remoteAction(msg(0x8f, 0, 0))).toBeNull(); // note off does nothing
    expect(remoteAction(msg(0x9f, 0, 0))).toBeNull(); // velocity 0 = note off
  });

  it('ignores other channels', () => {
    expect(remoteAction(msg(0x90, 0, 100))).toBeNull();
    expect(remoteAction(msg(0xb0, 20, 50))).toBeNull();
  });

  it('reads MIDI real-time start, continue and stop', () => {
    expect(remoteAction(msg(0xfa))).toEqual({ kind: 'start' });
    expect(remoteAction(msg(0xfb))).toEqual({ kind: 'start' });
    expect(remoteAction(msg(0xfc))).toEqual({ kind: 'stop' });
    expect(remoteAction(msg(0xf8))).toBeNull(); // clock
  });

  it('sets the tempo from CC 20 and picks tracks with CC 21 or a program change', () => {
    expect(remoteAction(msg(0xbf, 20, 55))).toEqual({ kind: 'tempo', bpm: 155 });
    expect(remoteAction(msg(0xbf, 20, 127))).toEqual({ kind: 'tempo', bpm: 220 });
    expect(remoteAction(msg(0xbf, 21, 2))).toEqual({ kind: 'track', index: 2 });
    expect(remoteAction(msg(0xcf, 3))).toEqual({ kind: 'track', index: 3 });
    expect(remoteAction(msg(0xbf, 74, 64))).toBeNull(); // falls through to the knob map
  });

  it('knows the control channel', () => {
    expect(isRemoteChannel(msg(0x9f, 60, 100))).toBe(true);
    expect(isRemoteChannel(msg(0x90, 60, 100))).toBe(false);
    expect(isRemoteChannel(msg(0xfa))).toBe(false);
  });
});

describe('channelTrack', () => {
  const t = (id: string, kind: 'audio' | 'midi'): Track => ({ id, name: id, kind, clips: [], volume: 1, muted: false, solo: false }) as unknown as Track;
  const project = { tracks: [t('a', 'audio'), t('m1', 'midi'), t('b', 'audio'), t('m2', 'midi')] } as unknown as Project;

  it('plays the MIDI tracks in order from channel 2, channel 1 = selected', () => {
    expect(channelTrack(project, 0)).toBeUndefined();
    expect(channelTrack(project, 1)?.id).toBe('m1');
    expect(channelTrack(project, 2)?.id).toBe('m2');
    expect(channelTrack(project, 3)).toBeUndefined();
    expect(channelTrack(project, 15)).toBeUndefined();
  });
});

describe('remoteFeedback', () => {
  it('sends start/stop, tempo and track on channel 16', () => {
    expect(remoteFeedback(true, 155, 2)).toEqual([[0xfa], [0xbf, 20, 55], [0xbf, 21, 2]]);
    expect(remoteFeedback(false, 150.4, -1)).toEqual([[0xfc], [0xbf, 20, 50]]);
  });
});

describe('splitMidi', () => {
  it('splits running status and real-time bytes', () => {
    expect(splitMidi([0x90, 60, 100, 62, 90, 0xf8, 64, 0])).toEqual([
      [0x90, 60, 100],
      [0x90, 62, 90],
      [0xf8],
      [0x90, 64, 0],
    ]);
  });

  it('handles program change, sysex and stray data', () => {
    expect(splitMidi([5, 0xc2, 7, 0xf0, 1, 2, 3, 0xf7, 0xb0, 7, 100, 0xfa])).toEqual([[0xc2, 7], [0xb0, 7, 100], [0xfa]]);
  });

  it('ends running status after system common messages', () => {
    expect(splitMidi([0x90, 60, 100, 0xf2, 1, 2, 61, 100])).toEqual([[0x90, 60, 100], [0xf2, 1, 2]]);
  });
});

describe('remote ports', () => {
  it('recognises the robot and never sends song notes to it by itself', () => {
    expect(isRemotePort('Deskimon Orbit')).toBe(true);
    expect(isRemotePort('ESP32-S3 MIDI')).toBe(true);
    expect(isRemotePort('FM-1')).toBe(false);
    expect(pickOutput([{ id: '1', name: 'Deskimon' }, { id: '2', name: 'USB MIDI Interface' }])?.id).toBe('2');
    expect(pickOutput([{ id: '1', name: 'Deskimon' }])).toBeNull();
    expect(pickOutput([{ id: '1', name: 'Deskimon' }], { id: '1' })?.id).toBe('1');
  });
});
