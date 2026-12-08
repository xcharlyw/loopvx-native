import type { PresetDevice } from '../audio/presets';
import { withPresetDevices } from '../audio/presets';
import type { Track } from '../types';

/**
 * One-click vocal chain for techno vocals: low cut + presence, a leveling compressor, soft warmth, a dotted 1/8 ping-pong echo and a
 * plate, both mixed low so the voice stays in front. Parameters are the factory presets vocal-presence, vocal-leveler, gentle-warmth,
 * dub-dotted and plate, adjusted for a vocal over a dense hard techno mix.
 */
export const VOCAL_CHAIN: PresetDevice[] = [
  { type: 'eq', params: { hp: 160, p1F: 300, p1G: -2, p2F: 3000, p2G: 3, hsF: 10000, hsG: 2 } },
  { type: 'comp', params: { threshold: -26, ratio: 3, attack: 8, release: 150, knee: 10, makeup: 8 } },
  { type: 'sat', params: { mode: 0, drive: 4, out: -1, mix: 0.5 } },
  { type: 'echo', params: { sync: 1, division: 2, pingpong: 1, feedback: 0.35, hp: 300, lp: 5000, mix: 0.18 } },
  { type: 'reverb', params: { size: 1.4, predelay: 20, lowcut: 300, damp: 9000, mix: 0.18 } },
];

/** The track carries the vocal chain (as preset devices, in this order). */
export function hasVocalChain(track: Track): boolean {
  const types = (track.devices ?? []).filter((d) => d.preset).map((d) => d.type);
  return types.length === VOCAL_CHAIN.length && VOCAL_CHAIN.every((d, i) => d.type === types[i]);
}

/** Switches the vocal chain on (in front of the user's own devices) or off again; the user's own devices are never touched. */
export function withVocalChain(track: Track, on: boolean): Track {
  return { ...track, devices: withPresetDevices(track.devices, on ? VOCAL_CHAIN : []) };
}
