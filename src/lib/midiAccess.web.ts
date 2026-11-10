import type { MidiHandle, MidiPort } from './midiAccess';

// Web MIDI (Chrome, Edge, Opera on desktop and Android; not Safari or any browser on iOS). The browser asks for permission.

export type { MidiHandle, MidiPort };

interface WebMidiInput {
  id: string;
  name?: string | null;
  state?: string;
  onmidimessage: ((e: { data: Uint8Array }) => void) | null;
}
interface WebMidiOutput {
  id: string;
  name?: string | null;
  state?: string;
  /** `timestamp` is on the `performance.now()` clock; without it the message goes out at once. */
  send(data: number[] | Uint8Array, timestamp?: number): void;
}
interface WebMidiAccess {
  inputs: Map<string, WebMidiInput>;
  outputs: Map<string, WebMidiOutput>;
  onstatechange: (() => void) | null;
}

const request = () => (typeof navigator !== 'undefined' ? (navigator as unknown as { requestMIDIAccess?: () => Promise<WebMidiAccess> }).requestMIDIAccess?.bind(navigator) : undefined);

export const midiSupported = () => !!request();

/** Bluetooth MIDI devices are paired in the operating system on a computer; there is no picker in the browser. */
export const midiBluetooth = () => false;
export async function showBluetoothMidi(): Promise<void> {}

/**
 * Listen to every connected input (and the ones plugged in later) and list the outputs. `onChange` fires when a device
 * appears or goes.
 */
export async function openMidi(onMessage: (data: Uint8Array) => void, onChange: () => void): Promise<MidiHandle> {
  const ask = request();
  if (!ask) throw new Error('Dieser Browser kann kein Web MIDI. Nimm Chrome am PC oder Android.');
  let access: WebMidiAccess;
  try {
    access = await ask();
  } catch {
    throw new Error('Kein Zugriff auf MIDI. Erlaube ihn in den Browser-Einstellungen für diese Seite.');
  }
  const attach = () => {
    for (const input of access.inputs.values()) input.onmidimessage = (e) => onMessage(e.data);
  };
  attach();
  access.onstatechange = () => {
    attach();
    onChange();
  };
  return {
    inputs: () => [...access.inputs.values()].filter((i) => i.state !== 'disconnected').map((i) => i.name || 'MIDI-Eingang'),
    outputs: () => [...(access.outputs?.values() ?? [])].filter((o) => o.state !== 'disconnected').map((o): MidiPort => ({ id: o.id, name: o.name || 'MIDI-Ausgang' })),
    send(outputId, bytes, delayMs) {
      const out = access.outputs?.get(outputId);
      if (!out || out.state === 'disconnected') return;
      out.send(bytes, delayMs > 0 ? performance.now() + delayMs : undefined);
    },
    close() {
      access.onstatechange = null;
      for (const input of access.inputs.values()) input.onmidimessage = null;
    },
  };
}
