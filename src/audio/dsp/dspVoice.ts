// The new synth engine in the native app: not wired yet (react-native-audio-api's WorkletSourceNode is the planned
// route). Every note plays on the classic engine there.
import type { AudioNode, BaseAudioContext } from 'react-native-audio-api';
import type { SynthSettings } from '../../types';

export const DSP_URL = '';

export const loadDsp = (_ctx: BaseAudioContext): Promise<boolean> => Promise.resolve(false);
export const dspReady = (_ctx: BaseAudioContext) => false;

export interface DspVoiceHandle {
  stop(when?: number): void;
  lead: { onEnded: unknown };
}

export function startDspVoice(
  _ctx: BaseAudioContext,
  _synth: SynthSettings,
  _pitch: number,
  _level: number,
  _when: number,
  _hold: number,
  _bpm: number,
  _dest: AudioNode,
  _fromPitch?: number,
): DspVoiceHandle | null {
  return null;
}
