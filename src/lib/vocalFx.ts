import { MAX_DEVICES } from '../audio/devices';
import type { Device, Track } from '../types';
import { uid } from './project';

/**
 * One-click vocal chain for techno vocals: low cut + presence, a leveling compressor, soft warmth, a dotted 1/8 ping-pong echo and a
 * plate, both mixed low so the voice stays in front. Parameters are the factory presets vocal-presence, vocal-leveler, gentle-warmth,
 * dub-dotted and plate, adjusted for a vocal over a dense hard techno mix.
 */
export const VOCAL_CHAIN: { type: Device['type']; params: Record<string, number> }[] = [
  { type: 'eq', params: { hp: 160, p1F: 300, p1G: -2, p2F: 3000, p2G: 3, hsF: 10000, hsG: 2 } },
  { type: 'comp', params: { threshold: -26, ratio: 3, attack: 8, release: 150, knee: 10, makeup: 8 } },
  { type: 'sat', params: { mode: 0, drive: 4, out: -1, mix: 0.5 } },
  { type: 'echo', params: { sync: 1, division: 2, pingpong: 1, feedback: 0.35, hp: 300, lp: 5000, mix: 0.18 } },
  { type: 'reverb', params: { size: 1.4, predelay: 20, lowcut: 300, damp: 9000, mix: 0.18 } },
];

/** Marks the devices the Techno-Vocal-FX toggle added. Sound presets stay untagged, so the toggle never removes them. */
export const VOCAL_FX_TAG = 'vocal-fx' as const;

/** Toast when the chain would pass MAX_DEVICES. The track is left unchanged: no partial chain. */
export const VOCAL_CHAIN_FULL = `Techno-Vocal-FX passt nicht: mehr als ${MAX_DEVICES} Geräte pro Spur sind nicht möglich. Es wurde nichts hinzugefügt.`;

const isVocalFx = (d: Device): boolean => d.tag === VOCAL_FX_TAG;

/** The track carries devices this toggle added. */
export function hasVocalChain(track: Track): boolean {
  return (track.devices ?? []).some(isVocalFx);
}

/** Room for the whole chain beside everything that is not already part of it. A partial chain is never an option. */
export function vocalChainFits(track: Track): boolean {
  const rest = (track.devices ?? []).filter((d) => !isVocalFx(d)).length;
  return rest + VOCAL_CHAIN.length <= MAX_DEVICES;
}

/**
 * Switches the vocal chain on (in front of the other devices) or off again.
 * Only devices tagged by this toggle are added or removed. When the whole chain does not fit, the track comes back unchanged.
 */
export function withVocalChain(track: Track, on: boolean): Track {
  const devices = track.devices ?? [];
  if (!on) {
    if (!devices.some(isVocalFx)) return track;
    const rest = devices.filter((d) => !isVocalFx(d));
    return { ...track, devices: rest.length ? rest : undefined };
  }
  if (devices.some(isVocalFx)) return track;
  if (devices.length + VOCAL_CHAIN.length > MAX_DEVICES) return track;
  const added: Device[] = VOCAL_CHAIN.map((d) => ({
    id: uid(),
    type: d.type,
    on: true,
    params: { ...d.params },
    preset: true,
    tag: VOCAL_FX_TAG,
  }));
  return { ...track, devices: [...added, ...devices] };
}
