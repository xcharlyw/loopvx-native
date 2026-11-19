import type { MidiOutSettings, Project, Track } from '../types';
import { applyNoteFx } from './notefx';

// MIDI output to an external instrument (a hardware synth on USB or Bluetooth MIDI). Pure part: which notes a piece of the
// arrangement sends, the bytes, the queue that hands them to the port shortly before they are due, and which port to use.

/** A track's output settings when it sends notes out: channel kept in 1..16. Undefined for audio tracks, groups and "off". */
export function midiOutOf(track: Track | undefined): Required<MidiOutSettings> | undefined {
  const out = track?.midiOut;
  if (!track || !out?.on || track.kind === 'audio' || track.kind === 'group') return undefined;
  return { on: true, channel: clampChannel(out.channel), internal: !!out.internal };
}

/** The track's own instrument stays silent: its notes only go to the external device. */
export const internalSilent = (track: Track): boolean => {
  const out = midiOutOf(track);
  return !!out && !out.internal;
};

export const clampChannel = (channel: number): number => (Number.isFinite(channel) ? Math.max(1, Math.min(16, Math.round(channel))) : 1);

/** Earlier (negative) or later (positive) than the audio, in ms: hardware synths answer a note with a little delay. */
export const clampOffset = (ms: number): number => (Number.isFinite(ms) ? Math.max(-200, Math.min(200, Math.round(ms))) : 0);

const byte = (v: number) => Math.max(0, Math.min(127, Math.round(v)));

/** Velocity 0..1 as 1..127 (a note on with velocity 0 would be a note off). */
export const velocityByte = (velocity: number): number => Math.max(1, byte((Number.isFinite(velocity) ? velocity : 0.8) * 127));

export const noteOnBytes = (channel: number, pitch: number, velocity: number): number[] => [0x90 | (clampChannel(channel) - 1), byte(pitch), velocityByte(velocity)];
export const noteOffBytes = (channel: number, pitch: number): number[] => [0x80 | (clampChannel(channel) - 1), byte(pitch), 0];
/** CC 123 (all notes off) and CC 120 (all sound off) for every channel: the panic button for a hanging note. */
export const panicMessages = (): number[][] => Array.from({ length: 16 }, (_, c) => [[0xb0 | c, 123, 0], [0xb0 | c, 120, 0]]).flat();

/** One note for the external device; `on` and `off` are positions in bars on the timeline. */
export interface OutNote {
  trackId: string;
  channel: number;
  pitch: number;
  /** 0..1 */
  velocity: number;
  on: number;
  off: number;
}

/**
 * The notes of the tracks with a MIDI output that start sounding inside [fromBar, toBar): the same rule as the engine's own
 * voices (`scheduleNotes`), so the external synth plays exactly what the built-in instrument would. Notes ring on past the
 * piece but are cut at the clip end and at `cutBar` (loop or arrangement end); `fresh` = the transport starts here, so notes
 * already sounding at `fromBar` begin there. The track's arpeggiator / sequencer is applied first. Muted clips send nothing;
 * a frozen track still sends its notes (the freeze is audio of the built-in instrument).
 */
export function outNotes(project: Project, fromBar: number, toBar: number, cutBar = toBar, fresh = true): OutNote[] {
  const notes: OutNote[] = [];
  for (const track of project.tracks) {
    const out = midiOutOf(track);
    if (!out) continue;
    for (const clip of track.clips) {
      if (clip.muted || !clip.notes) continue;
      const clipEnd = clip.start + clip.length;
      for (const note of applyNoteFx(clip.notes, { arp: track.arp, seq: track.seq }, clip.length)) {
        const start = clip.start + note.start;
        const end = Math.min(start + note.length, clipEnd, cutBar);
        const begin = Math.max(start, fromBar);
        if (begin >= end - 1e-9 || start >= clipEnd || begin >= toBar - 1e-9 || (!fresh && start < fromBar - 1e-9)) continue;
        const pitch = Math.round(note.pitch);
        if (!(pitch >= 0 && pitch <= 127)) continue;
        notes.push({ trackId: track.id, channel: out.channel, pitch, velocity: note.velocity, on: begin, off: end });
      }
    }
  }
  return notes.sort((a, b) => a.on - b.on);
}

/** A message waiting for its moment; `time` is on the audio clock (seconds). An "off" belongs to the "on" with the same `note` id. */
export interface OutEvent {
  time: number;
  kind: 'on' | 'off';
  note: number;
  trackId: string;
  channel: number;
  pitch: number;
  velocity: number;
}

/** A note ends this much before its nominal end, so a repeated pitch gets its note off before the next note on. */
const GATE_GAP = 0.003;
const MIN_GATE = 0.01;

let noteIds = 0;

/** On and off events of `notes`, placed on the audio clock: bar `fromBar` sounds at `time`, a bar lasts `spb` seconds. */
export function outEvents(notes: OutNote[], time: number, fromBar: number, spb: number): OutEvent[] {
  const events: OutEvent[] = [];
  for (const n of notes) {
    const on = time + (n.on - fromBar) * spb;
    const off = Math.max(on + MIN_GATE, time + (n.off - fromBar) * spb - GATE_GAP);
    const note = ++noteIds;
    const base = { note, trackId: n.trackId, channel: n.channel, pitch: n.pitch, velocity: n.velocity };
    events.push({ ...base, time: on, kind: 'on' }, { ...base, time: off, kind: 'off' });
  }
  return events;
}

export interface HeldNote {
  channel: number;
  pitch: number;
  time: number;
}

/**
 * Events wait here and are handed out only shortly before they are due: a MIDI port cannot take a message back, so anything
 * given to it early would still play after Stop. The queue remembers which notes it started, so Stop can end exactly those.
 */
export class OutQueue {
  private pending: OutEvent[] = [];
  /** Notes whose "on" went out and whose "off" has not: note id -> channel, pitch and the time of the "on". */
  private sounding = new Map<number, HeldNote>();
  /** Notes whose "on" was held back (track muted meanwhile): their "off" is dropped too. */
  private skipped = new Set<number>();

  add(events: OutEvent[]) {
    if (!events.length) return;
    this.pending.push(...events);
    // At the same moment a note off goes first, so a repeated pitch retriggers.
    this.pending.sort((a, b) => a.time - b.time || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
  }

  get size() {
    return this.pending.length;
  }

  /** True while events wait or notes are held. */
  get busy() {
    return this.pending.length > 0 || this.sounding.size > 0;
  }

  /** The events due up to `until` (audio clock), in order. `allow(trackId)` is asked for every note on (mute, solo, output switched off). */
  take(until: number, allow: (trackId: string) => boolean = () => true): OutEvent[] {
    let n = 0;
    while (n < this.pending.length && this.pending[n].time <= until) n++;
    const due = this.pending.splice(0, n);
    const out: OutEvent[] = [];
    for (const e of due) {
      if (e.kind === 'on') {
        if (!allow(e.trackId)) {
          this.skipped.add(e.note);
          continue;
        }
        this.sounding.set(e.note, { channel: e.channel, pitch: e.pitch, time: e.time });
        out.push(e);
      } else {
        if (this.skipped.delete(e.note)) continue;
        if (!this.sounding.delete(e.note)) continue;
        out.push(e);
      }
    }
    return out;
  }

  /**
   * Forget what waits and return the notes that were started and not ended. `time` is when each note on sounds: one that is
   * still ahead (handed to the port early) needs its note off right behind it, not now.
   */
  stop(): HeldNote[] {
    const notes = [...this.sounding.values()];
    this.pending = [];
    this.sounding.clear();
    this.skipped.clear();
    return notes;
  }
}

export interface MidiPort {
  id: string;
  name: string;
}

/** Ports that are software inside the computer, not a synth on a cable: never picked automatically. */
const INTERNAL_PORT = /microsoft gs wavetable|midi through|^iac |iac-treiber|iac driver|network session|netzwerk-session/i;
const HARDWARE_HINT = /fm-?1|m-?vave|sinco/i;
/** Ports that are a remote-control device (a Deskimon robot, an ESP32, "LOOPVX Remote"): they get the remote feedback, never song notes by themselves. */
export const isRemotePort = (name: string) => /deskimon|esp32|loopvx.?remote/i.test(name);

/**
 * The output to send to: the one the user chose (by id, else by name: ids can change between sessions), else the first that
 * looks like the hardware synth, else the first real device. A software port (Windows' built-in GM synth, a loopback) is only
 * used when chosen: picked by itself it would play a piano along. Null without a usable output.
 */
export function pickOutput(ports: MidiPort[], wanted?: { id?: string; name?: string } | null): MidiPort | null {
  if (!ports.length) return null;
  if (wanted) {
    const chosen = ports.find((p) => p.id === wanted.id) ?? ports.find((p) => !!wanted.name && p.name === wanted.name);
    if (chosen) return chosen;
  }
  return ports.find((p) => HARDWARE_HINT.test(p.name)) ?? ports.find((p) => !INTERNAL_PORT.test(p.name) && !isRemotePort(p.name)) ?? null;
}

/** "Kanal 3" style line for the track sheet and the header. */
export const midiOutLabel = (track: Track): string => {
  const out = midiOutOf(track);
  return out ? `Kanal ${out.channel}${out.internal ? ' + interner Klang' : ''}` : 'aus';
};
