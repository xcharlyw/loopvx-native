import { MAX_DEVICES } from '../audio/devices';
import type { Device, Project, Track } from '../types';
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

const isTagged = (d: Device): boolean => d.tag === VOCAL_FX_TAG;

/**
 * Contiguous runs written by #148: the five chain types, in order, as preset devices with no tag yet.
 * A sound preset is not this sequence, and a chain the user already edited out of order is left alone.
 */
function legacySpans(devices: Device[]): { start: number; end: number }[] {
  const n = VOCAL_CHAIN.length;
  const spans: { start: number; end: number }[] = [];
  for (let i = 0; i <= devices.length - n; ) {
    const match = VOCAL_CHAIN.every((spec, k) => {
      const d = devices[i + k];
      return d.type === spec.type && !!d.preset && !isTagged(d);
    });
    if (match) {
      spans.push({ start: i, end: i + n });
      i += n;
    } else i += 1;
  }
  return spans;
}

/** Indices the toggle owns: tagged devices, plus an untagged #148 run of the same types. */
function ownedIndices(devices: Device[]): Set<number> {
  const owned = new Set<number>();
  devices.forEach((d, i) => {
    if (isTagged(d)) owned.add(i);
  });
  for (const span of legacySpans(devices)) {
    for (let i = span.start; i < span.end; i++) owned.add(i);
  }
  return owned;
}

function tagOwned(devices: Device[]): Device[] | null {
  const spans = legacySpans(devices);
  if (!spans.length) return null;
  const legacy = new Set<number>();
  for (const span of spans) for (let i = span.start; i < span.end; i++) legacy.add(i);
  return devices.map((d, i) => (legacy.has(i) ? { ...d, tag: VOCAL_FX_TAG } : d));
}

/** The track carries the vocal chain, including one saved before the tag existed. */
export function hasVocalChain(track: Track): boolean {
  return ownedIndices(track.devices ?? []).size > 0;
}

/** Room for the whole chain beside everything that is not already part of it. A partial chain is never an option. */
export function vocalChainFits(track: Track): boolean {
  const devices = track.devices ?? [];
  return devices.length - ownedIndices(devices).size + VOCAL_CHAIN.length <= MAX_DEVICES;
}

/**
 * Tags an untagged #148 chain in place. Same project when there is nothing to tag, so a load that finds no old chain
 * does not look like an edit.
 */
export function migrateVocalChains(project: Project): Project {
  let changed = false;
  const tracks = project.tracks.map((t) => {
    const devices = t.devices;
    if (!devices) return t;
    const tagged = tagOwned(devices);
    if (!tagged) return t;
    changed = true;
    return { ...t, devices: tagged };
  });
  return changed ? { ...project, tracks } : project;
}

/**
 * Switches the vocal chain on (in front of the other devices) or off again.
 * Only devices this toggle owns are added or removed. An untagged #148 chain counts as on and is tagged, so turning
 * it off removes it. When the whole chain does not fit, the track comes back unchanged.
 */
export function withVocalChain(track: Track, on: boolean): Track {
  const devices = track.devices ?? [];
  const owned = ownedIndices(devices);
  if (!on) {
    if (!owned.size) return track;
    const rest = devices.filter((_, i) => !owned.has(i));
    return { ...track, devices: rest.length ? rest : undefined };
  }
  if (owned.size) {
    const tagged = tagOwned(devices);
    return tagged ? { ...track, devices: tagged } : track;
  }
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

/**
 * What stays when a new sound replaces the previous sound's preset devices: the user's own devices, and the vocal
 * chain. An untagged #148 run is tagged here so the next sound does not take it away either.
 */
export function devicesKeptOnSoundChange(devices: Device[] | undefined): Device[] {
  const list = devices ?? [];
  const tagged = tagOwned(list) ?? list;
  return tagged.filter((d) => isTagged(d) || !d.preset);
}
