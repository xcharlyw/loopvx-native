import { requireOptionalNativeModule } from 'expo';
import type { MidiPort } from '../audio/midiOutMath';

// Native builds: MIDI through the local Expo module `modules/loopvx-midi` (iOS: CoreMIDI, so USB and Bluetooth MIDI devices).
// It sends notes out; listening to controllers (input) is not built natively yet. A build without the module (Expo Go,
// Android) has no MIDI. The web build uses midiAccess.web.ts.

export type { MidiPort };

export interface MidiHandle {
  /** Names of the connected controllers. */
  inputs(): string[];
  /** The connected outputs (synths, interfaces). */
  outputs(): MidiPort[];
  /** Send one message to an output, `delayMs` from now (0 = at once); the port times it exactly. */
  send(outputId: string, bytes: number[], delayMs: number): void;
  close(): void;
}

interface NativeMidi {
  outputs(): { id: string; name: string }[];
  send(outputId: string, bytes: number[], delayMs: number): void;
  showBluetooth(): Promise<void>;
  addListener(event: 'onChange', listener: () => void): { remove(): void };
}

const native = () => requireOptionalNativeModule<NativeMidi>('LoopvxMidi');

export const midiSupported = () => !!native();

/** iOS can connect Bluetooth MIDI devices from inside the app (Apple's own picker). */
export const midiBluetooth = () => !!native();

export async function showBluetoothMidi(): Promise<void> {
  await native()?.showBluetooth();
}

export async function openMidi(_onMessage: (data: Uint8Array) => void, onChange: () => void): Promise<MidiHandle> {
  const midi = native();
  if (!midi) throw new Error('Diese App-Version hat kein MIDI. Im Browser geht es in Chrome am PC oder auf Android.');
  const sub = midi.addListener('onChange', onChange);
  return {
    inputs: () => [],
    outputs: () => midi.outputs().map((o): MidiPort => ({ id: String(o.id), name: o.name || 'MIDI-Ausgang' })),
    send: (outputId, bytes, delayMs) => midi.send(outputId, bytes, Math.max(0, delayMs)),
    close: () => sub.remove(),
  };
}
