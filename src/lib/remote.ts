import type { Project, Track } from '../types';
import { isRemotePort } from '../audio/midiOutMath';
import { FEATURES } from './features';
import type { MidiMessage } from './midiIn';
import { trackKind } from './project';

// Remote control over MIDI (pure part): a small device such as Karl's Deskimon (an ESP32-S3 desk robot) or any controller
// steers the app with plain MIDI. Channel 16 is the control channel: its notes run app commands, CC 20 sets the tempo, CC 21 and
// program changes pick a track, MIDI Start / Continue / Stop run the transport. Notes on channels 2..15 play the MIDI tracks in
// order (channel 2 = first MIDI track), channel 1 the selected track as before. The app answers on the same channel: Start /
// Stop, the tempo and the selected track, so the device can follow (dance to the beat, show what plays).

/** 0-based channel number of MIDI channel 16. */
export const REMOTE_CHANNEL = 15;
/** CC on channel 16: tempo = 100 + value BPM (so 145..165 BPM are values 45..65). */
export const TEMPO_CC = 20;
/** CC on channel 16: select the track with this index (0 = the first track). */
export const TRACK_CC = 21;
export const TEMPO_BASE = 100;
export const MIN_REMOTE_BPM = 100;
export const MAX_REMOTE_BPM = 220;

/** Note on channel 16 → command id of `COMMANDS` (ui/commands.ts). Start (16) and stop (17) are separate so a device needs no state. */
export const REMOTE_NOTES: { note: number; id: string; label: string }[] = [
  { note: 0, id: 'play', label: 'Play / Stop' },
  { note: 1, id: 'record', label: 'Aufnehmen' },
  { note: 2, id: 'home', label: 'Zum Anfang' },
  { note: 3, id: 'loop', label: 'Loop an/aus' },
  { note: 4, id: 'metronome', label: 'Metronom' },
  { note: 5, id: 'undo', label: 'Rückgängig' },
  { note: 6, id: 'redo', label: 'Wiederholen' },
  { note: 7, id: 'trackUp', label: 'Spur davor' },
  { note: 8, id: 'trackDown', label: 'Spur danach' },
  { note: 9, id: 'midiClip', label: 'MIDI-Clip einfügen' },
  { note: 10, id: 'marker', label: 'Marker setzen' },
  { note: 11, id: 'view', label: 'Arrangement / Session' },
  { note: 12, id: 'mixer', label: 'Mixer' },
  { note: 13, id: 'duplicate', label: 'Duplizieren' },
  { note: 14, id: 'muteClip', label: 'Clip stumm' },
  { note: 15, id: 'split', label: 'Clip teilen' },
  { note: 16, id: 'start', label: 'Start' },
  { note: 17, id: 'stop', label: 'Stop' },
];

/** Notes the MIDI panel lists. Arrangement / Session is left out while the Session view is hidden: that command does nothing then. */
export function listedRemoteNotes(session = FEATURES.session): { note: number; id: string; label: string }[] {
  return session ? REMOTE_NOTES : REMOTE_NOTES.filter((n) => n.id !== 'view');
}

export type RemoteAction =
  | { kind: 'command'; id: string }
  | { kind: 'start' }
  | { kind: 'stop' }
  | { kind: 'tempo'; bpm: number }
  | { kind: 'track'; index: number };

/**
 * What a message means as remote control, or null when it is not one (then it plays or moves a knob as usual). Only notes going on
 * count (a note off on channel 16 does nothing), CCs other than tempo / track fall through to the knob map.
 */
export function remoteAction(m: MidiMessage): RemoteAction | null {
  if (m.type === 'start' || m.type === 'continue') return { kind: 'start' };
  if (m.type === 'stop') return { kind: 'stop' };
  if (m.type === 'program' && m.channel === REMOTE_CHANNEL) return { kind: 'track', index: m.program };
  if (m.type === 'cc' && m.channel === REMOTE_CHANNEL) {
    const raw = Math.round(m.value * 127);
    if (m.controller === TEMPO_CC) return { kind: 'tempo', bpm: Math.min(MAX_REMOTE_BPM, Math.max(MIN_REMOTE_BPM, TEMPO_BASE + raw)) };
    if (m.controller === TRACK_CC) return { kind: 'track', index: raw };
    return null;
  }
  if (m.type === 'noteOn' && m.channel === REMOTE_CHANNEL) {
    const hit = REMOTE_NOTES.find((n) => n.note === m.note);
    if (!hit) return null;
    if (hit.id === 'start') return { kind: 'start' };
    if (hit.id === 'stop') return { kind: 'stop' };
    return { kind: 'command', id: hit.id };
  }
  return null;
}

/** True for messages on the control channel, which never play a note (also note offs and unknown notes). */
export const isRemoteChannel = (m: MidiMessage) => 'channel' in m && m.channel === REMOTE_CHANNEL;

/** The track a note on `channel` (0-based) plays: channel 1 = undefined (the selected track), channels 2..15 = the MIDI tracks in order. */
export function channelTrack(project: Project, channel: number): Track | undefined {
  if (channel < 1 || channel >= REMOTE_CHANNEL) return undefined;
  return project.tracks.filter((t) => trackKind(t) === 'midi')[channel - 1];
}

/** The messages the app sends back on channel 16: Start or Stop, the tempo and the selected track. */
export function remoteFeedback(playing: boolean, bpm: number, trackIndex: number): number[][] {
  const cc = 0xb0 | REMOTE_CHANNEL;
  const tempo = Math.min(127, Math.max(0, Math.round(bpm) - TEMPO_BASE));
  const out: number[][] = [[playing ? 0xfa : 0xfc], [cc, TEMPO_CC, tempo]];
  if (trackIndex >= 0) out.push([cc, TRACK_CC, Math.min(127, trackIndex)]);
  return out;
}


export { isRemotePort };

const dataLength = (status: number) => ((status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2);
const commonLength = (status: number) => (status === 0xf1 || status === 0xf3 ? 1 : status === 0xf2 ? 2 : 0);

/**
 * A byte stream (one CoreMIDI packet, one BLE MIDI packet) cut into single messages: running status (data bytes after a channel
 * message repeat its status), real-time bytes (clock, start, stop) anywhere in between, system exclusive skipped.
 */
export function splitMidi(bytes: ArrayLike<number>): number[][] {
  const out: number[][] = [];
  let status = 0;
  let cur: number[] | null = null;
  let need = 0;
  let sysex = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] & 0xff;
    if (b >= 0xf8) {
      out.push([b]);
      continue;
    }
    if (b === 0xf0) {
      sysex = true;
      cur = null;
      continue;
    }
    if (b === 0xf7) {
      sysex = false;
      continue;
    }
    if (b >= 0x80) {
      sysex = false;
      if (b >= 0xf0) {
        status = 0; // system common messages end running status
        need = commonLength(b);
      } else {
        status = b;
        need = dataLength(b);
      }
      cur = [b];
      if (need === 0) {
        out.push(cur);
        cur = null;
      }
      continue;
    }
    if (sysex) continue;
    if (!cur) {
      if (!status) continue;
      cur = [status];
      need = dataLength(status);
    }
    cur.push(b);
    if (--need === 0) {
      out.push(cur);
      cur = null;
    }
  }
  return out;
}
