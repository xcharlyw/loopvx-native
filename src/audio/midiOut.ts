import { Platform } from 'react-native';
import { OutQueue, clampOffset, noteOffBytes, noteOnBytes, panicMessages, type OutEvent } from './midiOutMath';

/** Hands one MIDI message to the output port, `delayMs` from now (0 = at once). */
export type MidiSender = (bytes: number[], delayMs: number) => void;

/** How the audio clock maps to real time: `now` in seconds, and the ms until the moment `time` is heard. */
export interface OutClock {
  now(): number;
  msUntil(time: number): number;
}

/** Events leave the queue this long before they are due (the port times them exactly); longer while the tab is hidden, where timers run rarely. */
const HORIZON = 0.15;
const HIDDEN_HORIZON = 1.6;
const PUMP_MS = 25;

/**
 * The way out to an external instrument. The engine queues the notes of what it schedules (`schedule`), a short timer hands
 * each message to the port just before its time, and `stop` ends what is still held. Live notes (`noteOn` / `noteOff`) go out
 * at once. Without a sender (no output connected) everything is a no-op.
 */
class MidiOutBus {
  private sender: MidiSender | null = null;
  private queue = new OutQueue();
  private timer: ReturnType<typeof setInterval> | null = null;
  private clock: OutClock | null = null;
  private allow: (trackId: string) => boolean = () => true;
  /** Notes played by hand that are still held: "channel:pitch". */
  private held = new Set<string>();
  /** Note-on messages of the playing song handed to the port since the app started (the MIDI panel shows it: 0 after a play means nothing was sent). */
  sentNotes = 0;
  /** Shift of every scheduled note against the audio in ms (negative = earlier). */
  private offsetMs = 0;

  /** True while an output is connected: only then is there anything to do. */
  get connected() {
    return !!this.sender;
  }

  setSender(sender: MidiSender | null) {
    if (this.sender && this.sender !== sender) this.stop();
    this.sender = sender;
    if (!sender) this.stop();
  }

  setOffset(ms: number) {
    this.offsetMs = clampOffset(ms);
  }

  /** Queue the notes of a scheduled piece. `allow` is asked right before a note goes out (the track may be muted by then). */
  schedule(events: OutEvent[], clock: OutClock, allow: (trackId: string) => boolean) {
    if (!this.sender || !events.length) return;
    this.clock = clock;
    this.allow = allow;
    this.queue.add(events);
    this.pump();
    this.timer ??= setInterval(() => this.pump(), PUMP_MS);
  }

  private pump() {
    const { sender, clock } = this;
    if (!sender || !clock) return;
    const hidden = Platform.OS === 'web' && typeof document !== 'undefined' && document.hidden;
    // A negative offset sends earlier, so those events have to leave the queue earlier too.
    const until = clock.now() + (hidden ? HIDDEN_HORIZON : HORIZON) + Math.max(0, -this.offsetMs) / 1000;
    for (const e of this.queue.take(until, this.allow)) {
      const delay = Math.max(0, clock.msUntil(e.time) + this.offsetMs);
      if (e.kind === 'on') this.sentNotes++;
      this.emit(e.kind === 'on' ? noteOnBytes(e.channel, e.pitch, e.velocity) : noteOffBytes(e.channel, e.pitch), delay);
    }
    if (!this.queue.busy && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Transport stopped or re-scheduled: drop what waits and end the notes that were started. */
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const now = this.clock?.now() ?? 0;
    for (const n of this.queue.stop()) {
      // A note on that already sits in the port with a time ahead gets its note off right behind it; an off sent now would come first.
      const ahead = n.time > now && this.clock ? Math.max(0, this.clock.msUntil(n.time) + this.offsetMs) + 2 : 0;
      this.emit(noteOffBytes(n.channel, n.pitch), ahead);
    }
  }

  /** Silence the device whatever it is doing (a note that hangs after a cable was pulled, a crashed take). */
  panic() {
    this.stop();
    this.held.clear();
    for (const bytes of panicMessages()) this.emit(bytes, 0);
  }

  /** A note played by hand (controller, piano roll): out at once. */
  noteOn(channel: number, pitch: number, velocity: number) {
    if (!this.sender) return;
    this.held.add(`${channel}:${pitch}`);
    this.emit(noteOnBytes(channel, pitch, velocity), 0);
  }

  noteOff(channel: number, pitch: number) {
    if (!this.sender) return;
    this.held.delete(`${channel}:${pitch}`);
    this.emit(noteOffBytes(channel, pitch), 0);
  }

  /** A short note (a tap in the piano roll, the test tone). */
  tap(channel: number, pitch: number, velocity = 0.8, ms = 250) {
    if (!this.sender) return;
    this.emit(noteOnBytes(channel, pitch, velocity), 0);
    this.emit(noteOffBytes(channel, pitch), ms);
  }

  /** End every note played by hand. */
  releaseHeld() {
    for (const key of this.held) {
      const [channel, pitch] = key.split(':').map(Number);
      this.emit(noteOffBytes(channel, pitch), 0);
    }
    this.held.clear();
  }

  private emit(bytes: number[], delayMs: number) {
    try {
      this.sender?.(bytes, delayMs);
    } catch {
      /* the device was unplugged: the port list refreshes on its own */
    }
  }
}

export const midiOut = new MidiOutBus();
