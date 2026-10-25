import type { KickLayer, KickPart, SampleType, SynthSettings } from '../types';

// The Kick Builder instrument: the layers of a kick (attack click, body, rumble, gate, drive) are library samples that play together on every
// note, each with its own level. Pure planning here (tested); the engine starts the sources.

export const KICK_PARTS: KickPart[] = ['attack', 'body', 'rumble', 'gate', 'drive'];

export const KICK_PART_LABEL: Record<KickPart, string> = { attack: 'Attack', body: 'Body', rumble: 'Rumble', gate: 'GateFx', drive: 'Drive' };

/** The library type whose samples fit a part (Schranz Drive layers are filed as "Schranz"). */
export const KICK_PART_TYPE: Record<KickPart, SampleType> = { attack: 'attack', body: 'body', rumble: 'rumble', gate: 'gate', drive: 'schranz' };

export const MIN_LAYER_DB = -30;
export const MAX_LAYER_DB = 6;
export const MAX_DELAY_MS = 40;

export const DEFAULT_LAYER: KickLayer = { gainDb: 0 };

/** The layers of an instrument with the values cleaned up (a project file can hold anything). */
export function kickLayerOf(synth: Pick<SynthSettings, 'kickLayers'>, part: KickPart): KickLayer {
  const l = synth.kickLayers?.[part];
  const gainDb = Number.isFinite(l?.gainDb) ? Math.min(MAX_LAYER_DB, Math.max(MIN_LAYER_DB, l!.gainDb)) : 0;
  const delayMs = Number.isFinite(l?.delayMs) ? Math.min(MAX_DELAY_MS, Math.max(0, l!.delayMs!)) : 0;
  return { sampleId: l?.sampleId, gainDb, muted: l?.muted, delayMs };
}

export interface LayerPlan {
  part: KickPart;
  sampleId: string;
  /** Linear gain. */
  gain: number;
  /** Seconds to start late. */
  delay: number;
}

/** What plays on a note: every layer that has a sample and is not muted. */
export function kickLayerPlan(synth: Pick<SynthSettings, 'kickLayers'>): LayerPlan[] {
  const out: LayerPlan[] = [];
  for (const part of KICK_PARTS) {
    const l = kickLayerOf(synth, part);
    if (!l.sampleId || l.muted) continue;
    out.push({ part, sampleId: l.sampleId, gain: Math.pow(10, l.gainDb / 20), delay: (l.delayMs ?? 0) / 1000 });
  }
  return out;
}

/** Every sample the layers use (the project must keep and load them). */
export function kickSampleIds(synth: Pick<SynthSettings, 'kickLayers'> | undefined): string[] {
  if (!synth?.kickLayers) return [];
  return KICK_PARTS.map((p) => synth.kickLayers?.[p]?.sampleId).filter((id): id is string => !!id);
}

/** The instrument with one layer changed. */
export function withKickLayer<T extends Pick<SynthSettings, 'kickLayers'>>(synth: T, part: KickPart, patch: Partial<KickLayer>): T {
  return { ...synth, kickLayers: { ...synth.kickLayers, [part]: { ...kickLayerOf(synth, part), ...patch } } };
}
