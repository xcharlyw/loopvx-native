import { engine } from '../audio/engine';
import { detectKey } from '../audio/keyDetect';
import { toMono } from '../audio/tempo';
import type { Sample } from '../types';
import { MAX_LOOP_BARS, KIT_ROLES, chooseKit, hasEmptyBars, type Kit, type KitOptions } from './kit';
import { isOneShot, sampleBars } from './oneShots';
import { barLevels } from './referenceArrange';

// Choosing the kit with the audio: the parts chooseKit picks are decoded and checked (no empty bars in a loop, at most 16 bars, the key
// measured when the name gives none); a part that fails is skipped and the kit chosen again, up to six rounds.

const channelsOf = (b: { numberOfChannels: number; getChannelData: (c: number) => Float32Array }) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

export interface KitResult {
  kit: Kit;
  /** The samples with what was measured (length, key), for the arranger. */
  samples: Sample[];
  /** Parts left out and why (German, for the result), and their ids (to leave them out of the next swap too). */
  rejected: string[];
  skipped: string[];
}

export async function prepareKit(samples: Sample[], opts: KitOptions): Promise<KitResult> {
  let pool = samples;
  const skip = new Set(opts.skip ?? []);
  const checked = new Set<string>();
  const rejected: string[] = [];
  const update = (s: Sample) => (pool = pool.map((x) => (x.id === s.id ? s : x)));
  let kit: Kit = {};
  for (let round = 0; round < 6; round++) {
    kit = chooseKit(pool, { ...opts, skip });
    let changed = false;
    for (const role of KIT_ROLES) {
      const s = kit[role];
      if (!s || checked.has(s.id) || opts.keep?.[role]) continue;
      checked.add(s.id);
      let buffer: { duration: number; sampleRate: number; numberOfChannels: number; getChannelData: (c: number) => Float32Array };
      try {
        buffer = await engine.loadBuffer(s.id);
      } catch {
        skip.add(s.id);
        rejected.push(`${s.name} (Audio fehlt auf diesem Gerät)`);
        changed = true;
        continue;
      }
      let next: Sample = s.duration ? s : { ...s, duration: buffer.duration };
      const mono = toMono(channelsOf(buffer));
      if (!next.key && (role === 'synth' || role === 'vocal')) {
        const key = detectKey(mono, buffer.sampleRate);
        if (key) next = { ...next, key };
      }
      update(next);
      const bars = sampleBars(next, opts.bpm);
      const loop = role !== 'vocal' && !(role === 'kick' && isOneShot(next, opts.bpm));
      if (loop && bars !== undefined && bars > MAX_LOOP_BARS + 0.01) {
        skip.add(s.id);
        rejected.push(`${s.name} (${Math.round(bars)} Takte: kein Loop)`);
        changed = true;
      } else if (loop && next.bpm && hasEmptyBars(barLevels(mono, buffer.sampleRate, next.bpm))) {
        skip.add(s.id);
        rejected.push(`${s.name} (leere Takte im Loop)`);
        changed = true;
      } else if (next.key !== s.key) {
        changed = true; // a measured key may change which parts fit
      }
    }
    if (!changed) break;
  }
  return { kit, samples: pool, rejected, skipped: [...skip].filter((id) => !(opts.skip ?? new Set()).has(id)) };
}
