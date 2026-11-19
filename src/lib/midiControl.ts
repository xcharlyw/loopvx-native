import { engine } from '../audio/engine';
import { midiOut } from '../audio/midiOut';
import { clampChannel, clampOffset, isRemotePort, midiOutOf, pickOutput, type MidiPort } from '../audio/midiOutMath';
import { CC_TARGETS, NoteRecorder, applyCc, learnCc, parseMidiMessage, type CcTarget, type MidiMessage } from './midiIn';
import { splitMidi as splitMidiBytes, channelTrack, isRemoteChannel, remoteAction, remoteFeedback, REMOTE_NOTES, type RemoteAction } from './remote';
import { togglePlay } from './actions';
import { midiSupported, openMidi, type MidiHandle } from './midiAccess';
import { mapTrack, trackKind, trackSynth } from './project';
import { db } from '../storage/db';
import { errorText, getState, setCcMap, setState, subscribeStore, toast, updateProject } from './store';
import type { MidiOutSettings, Track } from '../types';

let handle: MidiHandle | null = null;

/** A take being played in: where it began on the timeline, the audio-clock time of that bar line, and how much earlier to place notes. */
let take: { rec: NoteRecorder; trackId: string; startBar: number; barStart: number; latencyBars: number } | null = null;

/** Keys held on the controller that play the external instrument: "<track>:<note>" -> the channel its note on went to. */
const thru = new Map<string, number>();
/** The track each held key plays ("<channel>:<note>" -> track id), so its note off reaches the same track even if the selection changed. */
const heldOn = new Map<string, string>();

const setMidi = (patch: Partial<ReturnType<typeof getState>['midi']>) => setState({ midi: { ...getState().midi, ...patch } });

/** Read the ports again (a device was plugged in or pulled) and point the output at the right one. */
function refreshPorts() {
  const outputs = handle?.outputs() ?? [];
  const out = pickOutput(outputs, getState().midi.outPref);
  setMidi({ inputs: handle?.inputs() ?? [], outputs, out });
  const h = handle;
  midiOut.setSender(h && out ? (bytes, delayMs) => h.send(out.id, bytes, delayMs) : null);
}

/** The track the controller plays: the selected MIDI track. */
function playTrack() {
  const { project, selectedTrackId } = getState();
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  return track && trackKind(track) === 'midi' ? track : undefined;
}

// ---------------------------------------------------------------- remote control (channel 16, Deskimon)

/** Runs a command of `COMMANDS` by id; set by the app at start (the command table lives in the UI layer). */
let runCommand: ((id: string) => boolean) | null = null;
export function setRemoteRunner(fn: (id: string) => boolean) {
  runCommand = fn;
}

function runRemote(a: RemoteAction) {
  const state = getState();
  if (a.kind === 'start') {
    if (!engine.playing && !state.recording) void togglePlay();
    setMidi({ last: 'Fernsteuerung: Start' });
  } else if (a.kind === 'stop') {
    if (engine.playing || state.recording) void togglePlay();
    setMidi({ last: 'Fernsteuerung: Stop' });
  } else if (a.kind === 'tempo') {
    if (state.project.bpm !== a.bpm) updateProject((p) => ({ ...p, bpm: a.bpm }), { merge: true });
    setMidi({ last: `Fernsteuerung: Tempo ${a.bpm} BPM` });
  } else if (a.kind === 'track') {
    const track = state.project.tracks[a.index];
    if (track) setState({ selectedTrackId: track.id });
    setMidi({ last: track ? `Fernsteuerung: Spur „${track.name}“` : `Fernsteuerung: keine Spur ${a.index + 1}` });
  } else {
    const label = REMOTE_NOTES.find((n) => n.id === a.id)?.label ?? a.id;
    const ran = runCommand?.(a.id) ?? false;
    setMidi({ last: `Fernsteuerung: ${label}${ran ? '' : ' (gerade nicht möglich)'}` });
  }
}

/** Remote control on or off (MIDI channel 16 steers the app, channels 2..15 play the MIDI tracks). */
export function setRemote(on: boolean) {
  setMidi({ remote: on, last: on ? 'Fernsteuerung an: Kanal 16 steuert die App.' : '' });
  void db.setKv('midiRemote', on);
  lastFeedback = '';
  if (on) sendFeedback();
}

let lastFeedback = '';
let unwatch: (() => void) | null = null;

/** Tell the remote device (ports named like Deskimon / ESP32) when the transport, the tempo or the selected track changes. */
function sendFeedback() {
  const h = handle;
  const state = getState();
  if (!h || !state.midi.remote) return;
  const index = state.project.tracks.findIndex((t) => t.id === state.selectedTrackId);
  const key = `${engine.playing}|${state.project.bpm}|${index}|${state.midi.outputs.length}`;
  if (key === lastFeedback) return;
  lastFeedback = key;
  const ports = state.midi.outputs.filter((p) => isRemotePort(p.name));
  for (const port of ports) for (const msg of remoteFeedback(engine.playing, state.project.bpm, index)) h.send(port.id, msg, 0);
}

function watchFeedback() {
  unwatch?.();
  const offEngine = engine.subscribe(sendFeedback);
  const offStore = subscribeStore(sendFeedback);
  unwatch = () => {
    offEngine();
    offStore();
  };
}

function onMessage(data: Uint8Array) {
  for (const bytes of splitIncoming(data)) handleMessage(parseMidiMessage(bytes));
}

/** Web MIDI hands over one message at a time; a native packet can hold several (running status, BLE MIDI). */
function splitIncoming(data: Uint8Array): ArrayLike<number>[] {
  return data.length <= 3 && (data[0] ?? 0) >= 0x80 ? [data] : splitMidiBytes(data);
}

function handleMessage(m: MidiMessage) {
  if (m.type === 'other') return;
  const state = getState();
  if (state.midi.remote) {
    const action = remoteAction(m);
    if (action) return runRemote(action);
    // Other notes on the control channel are not played (a robot's spare buttons should not make a sound).
    if (m.type !== 'cc' && isRemoteChannel(m)) return;
  }
  if (m.type === 'start' || m.type === 'continue' || m.type === 'stop' || m.type === 'program') return;
  if (m.type === 'cc') {
    if (state.midi.learn) {
      const target = state.midi.learn;
      setCcMap(learnCc(state.ccMap, m.controller, target));
      setMidi({ learn: null, last: `CC ${m.controller} steuert jetzt ${CC_TARGETS.find((t) => t.id === target)?.label}` });
      return;
    }
    const target = state.ccMap[m.controller];
    const track = state.project.tracks.find((t) => t.id === state.selectedTrackId);
    if (!target || !track) return;
    updateProject((p) => applyCc(p, track.id, target, m.value), { reschedule: false, merge: true });
    return;
  }
  const held = `${m.channel}:${m.note}`;
  // With remote control on, channels 2..15 play the MIDI tracks in order; channel 1 (and every channel without it) the selected one.
  const track =
    m.type === 'noteOff'
      ? state.project.tracks.find((t) => t.id === heldOn.get(held))
      : (state.midi.remote ? channelTrack(state.project, m.channel) : undefined) ?? playTrack();
  if (!track) {
    if (m.type === 'noteOn') setMidi({ last: 'Wähle eine MIDI-Spur aus, dann spielt das Keyboard sie.' });
    return;
  }
  // A track that plays an external instrument passes the keys on to it (and only also plays its own sound when that is on).
  const out = midiOutOf(track);
  const key = `${track.id}:${m.note}`;
  if (m.type === 'noteOn') {
    heldOn.set(held, track.id);
    setMidi({ last: `Note ${m.note} auf „${track.name}“` });
    if (out && midiOut.connected) {
      thru.set(key, out.channel);
      midiOut.noteOn(out.channel, m.note, m.velocity);
    }
    if (!out || out.internal) void engine.liveNoteOn(state.project, track, m.note, m.velocity);
    if (take && take.trackId === track.id && engine.contextTime() >= take.barStart - 0.02) take.rec.noteOn(m.note, m.velocity, engine.position() - take.latencyBars);
  } else {
    heldOn.delete(held);
    const channel = thru.get(key);
    if (channel !== undefined) {
      thru.delete(key);
      midiOut.noteOff(channel, m.note);
    }
    engine.liveNoteOff(m.note, track.id);
    if (take && take.trackId === track.id) take.rec.noteOff(m.note, engine.position() - take.latencyBars);
  }
}

/** Connect the controllers and the outputs (asks the browser for permission). Remembers the choice for the next start. */
export async function enableMidi() {
  if (handle) return;
  try {
    // Opened inside a tap in the panel: also starts the audio so played notes can sound.
    await engine.unlock().catch(() => undefined);
    handle = await openMidi(onMessage, refreshPorts);
    setMidi({ enabled: true, last: '' });
    refreshPorts();
    watchFeedback();
    lastFeedback = '';
    sendFeedback();
    void db.setKv('midiEnabled', true);
  } catch (e) {
    handle = null;
    midiOut.setSender(null);
    setMidi({ enabled: false, inputs: [], outputs: [], out: null });
    toast(errorText(e), 'error');
  }
}

export function disableMidi() {
  midiOut.releaseHeld();
  midiOut.setSender(null);
  thru.clear();
  heldOn.clear();
  unwatch?.();
  unwatch = null;
  handle?.close();
  handle = null;
  engine.liveAllOff();
  setMidi({ enabled: false, inputs: [], outputs: [], out: null, learn: null });
  void db.setKv('midiEnabled', false);
}

/** At start: note whether this build can do MIDI and reconnect when it was on last time. */
export async function bootMidi() {
  const supported = midiSupported();
  const [pref, offset, remote] = await Promise.all([db.getKv<MidiPort | null>('midiOutPort'), db.getKv<number>('midiOutOffsetMs'), db.getKv<boolean>('midiRemote')]);
  const outOffsetMs = clampOffset(typeof offset === 'number' ? offset : 0);
  midiOut.setOffset(outOffsetMs);
  setMidi({ supported, outOffsetMs, remote: remote === true, outPref: pref && typeof pref.id === 'string' && typeof pref.name === 'string' ? { id: pref.id, name: pref.name } : null });
  if (supported && (await db.getKv<boolean>('midiEnabled'))) await enableMidi();
}

export function startLearn(target: CcTarget | null) {
  setMidi({ learn: target, last: target ? `Bewege jetzt einen Regler für ${CC_TARGETS.find((t) => t.id === target)?.label} …` : '' });
}

// ---------------------------------------------------------------- MIDI output (external instruments)

/** Send to this output from now on; null = pick one automatically. A per-device preference. */
export function chooseMidiOutput(port: MidiPort | null) {
  setMidi({ outPref: port });
  void db.setKv('midiOutPort', port);
  refreshPorts();
}

/** Shift the sent notes against the audio: negative = earlier (a synth that answers late), positive = later. */
export function setMidiOutOffset(ms: number) {
  const outOffsetMs = clampOffset(ms);
  midiOut.setOffset(outOffsetMs);
  setMidi({ outOffsetMs });
  void db.setKv('midiOutOffsetMs', outOffsetMs);
}

/** A short C3 on `channel`, to hear that the cable, the port and the channel are right. */
export function testMidiOutput(channel = 1) {
  if (!midiOut.connected) {
    toast(getState().midi.enabled ? 'Kein MIDI-Ausgang gefunden. Stecke das Gerät an (USB) oder verbinde es per Bluetooth.' : 'Schalte zuerst MIDI ein.');
    return;
  }
  midiOut.tap(clampChannel(channel), 60, 0.8, 300);
}

/** Every note off on all channels: for a note that hangs. */
export function midiPanic() {
  thru.clear();
  heldOn.clear();
  engine.liveAllOff();
  midiOut.panic();
}

/** Change a track's external-instrument settings; switching it on also connects MIDI when that is still off (inside the tap). */
export function setTrackMidiOut(trackId: string, patch: Partial<MidiOutSettings>) {
  updateProject((p) =>
    mapTrack(p, trackId, (t) => {
      const next = { on: false, channel: 1, ...t.midiOut, ...patch };
      return { ...t, midiOut: { ...next, channel: clampChannel(next.channel) } };
    }),
  );
  if (patch.on && !handle && midiSupported()) void enableMidi();
}

/**
 * A note tapped in the piano roll: on the external instrument when the track plays one (through the port, at once), and on the
 * track's own instrument unless that is silenced.
 */
export function hearTrackNote(track: Track, pitch: number) {
  const out = midiOutOf(track);
  if (out && midiOut.connected) midiOut.tap(out.channel, pitch);
  // Without a connected output the built-in sound still answers, so a tap is never silent.
  if (!out || out.internal || !midiOut.connected) void engine.previewNote(trackSynth(track), pitch);
}

let warned = false;

/** Before play: say once when a track is set to an external instrument but nothing is connected (it would simply be silent). */
export function warnMidiOutMissing() {
  if (warned || midiOut.connected) return;
  const track = getState().project.tracks.find((t) => midiOutOf(t));
  if (!track) return;
  warned = true;
  toast(
    !midiSupported()
      ? `„${track.name}“ sendet an ein externes Gerät, aber hier gibt es kein MIDI (am iPhone nur in der installierten App, sonst Chrome am PC).`
      : `„${track.name}“ sendet an ein externes Gerät, aber kein MIDI-Ausgang ist verbunden: Optionen → MIDI.`,
  );
}

// ---------------------------------------------------------------- MIDI takes (used by the record button)

export const midiConnected = () => !!handle && getState().midi.inputs.length > 0;

/** Start collecting the notes played from now on; notes before `barStart` (the count-in) are ignored. */
export function beginNoteTake(trackId: string, startBar: number, barStart: number, latencyBars: number) {
  take = { rec: new NoteRecorder(startBar), trackId, startBar, barStart, latencyBars };
}

/** The notes of the take (held ones closed at `endBar`); null when none is running. */
export function endNoteTake(endBar: number, quantize: boolean) {
  const t = take;
  take = null;
  return t ? { notes: t.rec.finish(endBar - t.latencyBars, quantize), startBar: t.startBar } : null;
}

export const noteTakeRunning = () => !!take;
