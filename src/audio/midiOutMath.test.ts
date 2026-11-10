import { createMidiClip, createMidiTrack, createProject } from '../lib/project';
import type { Note, Project, Track } from '../types';
import { OutQueue, clampChannel, clampOffset, internalSilent, midiOutOf, noteOffBytes, noteOnBytes, outEvents, outNotes, panicMessages, pickOutput, velocityByte } from './midiOutMath';

const note = (pitch: number, start: number, length: number, velocity = 0.8): Note => ({ pitch, start, length, velocity });

/** A project with one MIDI track that sends on `channel`, holding one clip at `clipStart` of `clipLength` bars. */
function project(notes: Note[], opts: { channel?: number; clipStart?: number; clipLength?: number; patch?: Partial<Track> } = {}): Project {
  const base = createProject();
  const track: Track = {
    ...createMidiTrack(base.sceneCount, 'FM-1'),
    midiOut: { on: true, channel: opts.channel ?? 1 },
    clips: [{ ...createMidiClip(opts.clipStart ?? 0, opts.clipLength ?? 4), notes }],
    ...opts.patch,
  };
  return { ...base, tracks: [track] };
}

describe('settings', () => {
  it('only MIDI tracks that are switched on send, with the channel kept in 1..16', () => {
    const p = project([]);
    expect(midiOutOf(p.tracks[0])).toEqual({ on: true, channel: 1, internal: false });
    expect(midiOutOf({ ...p.tracks[0], midiOut: { on: false, channel: 3 } })).toBeUndefined();
    expect(midiOutOf({ ...p.tracks[0], midiOut: undefined })).toBeUndefined();
    expect(midiOutOf({ ...p.tracks[0], kind: 'audio' })).toBeUndefined();
    expect(midiOutOf({ ...p.tracks[0], midiOut: { on: true, channel: 40 } })?.channel).toBe(16);
    expect(clampChannel(NaN)).toBe(1);
    expect(clampChannel(0)).toBe(1);
  });
  it('the own instrument is silent unless "internal" is on', () => {
    const p = project([]);
    expect(internalSilent(p.tracks[0])).toBe(true);
    expect(internalSilent({ ...p.tracks[0], midiOut: { on: true, channel: 1, internal: true } })).toBe(false);
    expect(internalSilent({ ...p.tracks[0], midiOut: { on: false, channel: 1 } })).toBe(false);
  });
  it('the offset stays within ±200 ms', () => {
    expect(clampOffset(-500)).toBe(-200);
    expect(clampOffset(12.4)).toBe(12);
    expect(clampOffset(NaN)).toBe(0);
  });
});

describe('bytes', () => {
  it('note on and off carry the channel in the status byte', () => {
    expect(noteOnBytes(1, 60, 1)).toEqual([0x90, 60, 127]);
    expect(noteOnBytes(10, 36, 0.5)).toEqual([0x99, 36, 64]);
    expect(noteOffBytes(16, 72)).toEqual([0x8f, 72, 0]);
  });
  it('a note on never has velocity 0 (that would be a note off)', () => {
    expect(velocityByte(0)).toBe(1);
    expect(velocityByte(2)).toBe(127);
  });
  it('panic covers all 16 channels', () => {
    const m = panicMessages();
    expect(m).toHaveLength(32);
    expect(m[0]).toEqual([0xb0, 123, 0]);
    expect(m[31]).toEqual([0xbf, 120, 0]);
  });
});

describe('outNotes', () => {
  const p = project([note(60, 0, 0.25), note(62, 1, 0.5), note(64, 3.5, 1), note(65, 5, 1)], { channel: 3 });

  it('gives the notes that start in the piece, on the timeline, with the channel', () => {
    expect(outNotes(p, 0, 4)).toEqual([
      { trackId: p.tracks[0].id, channel: 3, pitch: 60, velocity: 0.8, on: 0, off: 0.25 },
      { trackId: p.tracks[0].id, channel: 3, pitch: 62, velocity: 0.8, on: 1, off: 1.5 },
      // cut at the clip end (bar 4), the note past the clip is dropped
      { trackId: p.tracks[0].id, channel: 3, pitch: 64, velocity: 0.8, on: 3.5, off: 4 },
    ]);
  });
  it('a later piece does not repeat notes that began before it', () => {
    expect(outNotes(p, 1.25, 4, 4, false).map((n) => n.pitch)).toEqual([64]);
  });
  it('a transport that starts inside a note begins it there', () => {
    const got = outNotes(p, 1.25, 4, 4, true);
    expect(got[0]).toMatchObject({ pitch: 62, on: 1.25, off: 1.5 });
  });
  it('notes ring past the piece but stop at the loop end', () => {
    const long = project([note(60, 3, 6)], { clipLength: 16 });
    expect(outNotes(long, 0, 4, 16, true)[0]).toMatchObject({ on: 3, off: 9 });
    expect(outNotes(long, 0, 4, 8, true)[0]).toMatchObject({ on: 3, off: 8 });
  });
  it('follows the clip position', () => {
    const moved = project([note(60, 0.5, 0.25)], { clipStart: 8 });
    expect(outNotes(moved, 8, 12)[0]).toMatchObject({ on: 8.5, off: 8.75 });
    expect(outNotes(moved, 0, 4)).toEqual([]);
  });
  it('muted clips, switched-off tracks and pitches outside 0..127 send nothing', () => {
    const muted = project([note(60, 0, 1)]);
    muted.tracks[0].clips[0].muted = true;
    expect(outNotes(muted, 0, 4)).toEqual([]);
    expect(outNotes(project([note(60, 0, 1)], { patch: { midiOut: { on: false, channel: 1 } } }), 0, 4)).toEqual([]);
    expect(outNotes(project([note(140, 0, 1), note(60, 1, 1)]), 0, 4).map((n) => n.pitch)).toEqual([60]);
  });
  it('sends what the arpeggiator plays, not the held chord', () => {
    const chord = project([note(60, 0, 1), note(64, 0, 1), note(67, 0, 1)], {
      patch: { arp: { on: true, pattern: 'up', rate: 16, octaves: 1, gate: 0.5, swing: 0 } },
    });
    const got = outNotes(chord, 0, 1);
    expect(got).toHaveLength(16);
    expect(got.slice(0, 4).map((n) => n.pitch)).toEqual([60, 64, 67, 60]);
    expect(got[1].on).toBeCloseTo(1 / 16);
  });
  it('a frozen track still sends its notes', () => {
    const frozen = project([note(60, 0, 1)], { patch: { frozen: { sampleId: 'freeze:x', bars: 4 } } });
    expect(outNotes(frozen, 0, 4)).toHaveLength(1);
  });
});

describe('outEvents', () => {
  it('places bars on the audio clock and ends a note just before its end', () => {
    const p = project([note(60, 0, 0.25), note(60, 0.25, 0.25)]);
    const spb = 1.6; // 150 BPM
    const ev = outEvents(outNotes(p, 0, 4), 10, 0, spb);
    expect(ev.map((e) => e.kind)).toEqual(['on', 'off', 'on', 'off']);
    expect(ev[0].time).toBeCloseTo(10);
    expect(ev[2].time).toBeCloseTo(10.4);
    // the first note's off comes before the second note's on (same pitch retriggers)
    expect(ev[1].time).toBeLessThan(ev[2].time);
    expect(ev[1].time).toBeGreaterThan(10.39);
    expect(ev[0].note).toBe(ev[1].note);
    expect(ev[0].note).not.toBe(ev[2].note);
  });
  it('a piece that starts mid-arrangement counts from its first bar', () => {
    const p = project([note(60, 0.5, 0.5)], { clipStart: 8 });
    const ev = outEvents(outNotes(p, 8, 12), 3, 8, 2);
    expect(ev[0].time).toBeCloseTo(4);
  });
});

describe('OutQueue', () => {
  const p = project([note(60, 0, 1), note(62, 1, 1), note(64, 2, 1)]);
  const events = () => outEvents(outNotes(p, 0, 4), 0, 0, 1);

  it('hands out only what is due, in time order', () => {
    const q = new OutQueue();
    q.add(events());
    expect(q.take(0.1).map((e) => [e.kind, e.pitch])).toEqual([['on', 60]]);
    expect(q.take(0.1)).toEqual([]);
    expect(q.take(1.05).map((e) => [e.kind, e.pitch])).toEqual([['off', 60], ['on', 62]]);
    expect(q.size).toBe(3);
  });
  it('stop returns exactly the notes that were started and not ended', () => {
    const q = new OutQueue();
    q.add(events());
    q.take(1.05);
    const held = q.stop();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ channel: 1, pitch: 62 });
    expect(held[0].time).toBeCloseTo(1);
    expect(q.busy).toBe(false);
    expect(q.take(100)).toEqual([]);
  });
  it('a note held back (track muted) never gets its note off either', () => {
    const q = new OutQueue();
    q.add(events());
    expect(q.take(0.5, () => false)).toEqual([]);
    // unmuted again: the muted note's off is skipped, the next note plays whole
    expect(q.take(2.05).map((e) => [e.kind, e.pitch])).toEqual([['on', 62], ['off', 62], ['on', 64]]);
    expect(q.stop().map((n) => n.pitch)).toEqual([64]);
  });
  it('at the same moment a note off goes before a note on', () => {
    const q = new OutQueue();
    const base = { trackId: 't', channel: 1, velocity: 0.8 };
    q.add([
      { ...base, time: 1, kind: 'on', note: 2, pitch: 60 },
      { ...base, time: 0, kind: 'on', note: 1, pitch: 60 },
      { ...base, time: 1, kind: 'off', note: 1, pitch: 60 },
    ]);
    expect(q.take(2).map((e) => [e.kind, e.note])).toEqual([['on', 1], ['off', 1], ['on', 2]]);
  });
});

describe('pickOutput', () => {
  const gs = { id: 'a', name: 'Microsoft GS Wavetable Synth' };
  const fm = { id: 'b', name: 'FM-1' };
  const key = { id: 'c', name: 'Launchkey Mini' };

  it('takes the chosen port by id, else by name (ids change)', () => {
    expect(pickOutput([gs, fm, key], { id: 'c', name: 'Launchkey Mini' })).toBe(key);
    expect(pickOutput([gs, fm, key], { id: 'gone', name: 'Launchkey Mini' })).toBe(key);
  });
  it('without a choice prefers the synth, then any real device over the built-in software ports', () => {
    expect(pickOutput([gs, key, fm])).toBe(fm);
    expect(pickOutput([gs, key])).toBe(key);
    expect(pickOutput([{ id: 'm', name: 'Midi Through Port-0' }, key])).toBe(key);
  });
  it('a software port is only used when chosen', () => {
    expect(pickOutput([gs])).toBeNull();
    expect(pickOutput([gs], gs)).toBe(gs);
  });
  it('falls back to the automatic pick when the chosen device is unplugged, and to null without any', () => {
    expect(pickOutput([gs, fm], { id: 'c', name: 'Launchkey Mini' })).toBe(fm);
    expect(pickOutput([], { id: 'c', name: 'x' })).toBeNull();
  });
});
