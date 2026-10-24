import { engine } from '../audio/engine';
import { detectKey } from '../audio/keyDetect';
import { toMono } from '../audio/tempo';
import type { Project, Sample } from '../types';
import { candidates, materialKey, materialSampleId, ownMaterial } from './arranger';
import { normalizeKey } from './arrangePlan';

/**
 * What the arranger needs to know about the audio before it runs (the arranger itself is pure):
 * - the length of the samples it may use (own loops and the first library candidates), so a one-shot is recognised and its hits are
 *   cut at its own length instead of looping inside the clip;
 * - the key of the user's synth loop when the plan names none: from the file name, else measured on the audio (`detectKey`);
 * - the key of melodic library candidates whose name gives none (measured; only for this run, not stored).
 */
export async function prepareArrange(project: Project, samples: Sample[], wantKey: boolean): Promise<{ samples: Sample[]; key?: string; keyFrom?: 'name' | 'audio' }> {
  const ids = new Set<string>();
  for (const t of project.tracks) {
    const own = ownMaterial(t);
    if (own?.sampleId) ids.add(own.sampleId);
  }
  for (const c of ['kick', 'top', 'synth', 'vocal'] as const) for (const s of candidates(samples, c, project).slice(0, 8)) ids.add(s.id);
  // Melodic candidates whose name gives no key are measured, so one in another key is not picked as "fits everything".
  const unkeyed = new Set(samples.filter((s) => ids.has(s.id) && !s.key && (s.category === 'synth' || s.category === 'vocal')).map((s) => s.id));
  const durations = new Map<string, number>();
  const keys = new Map<string, string>();
  const buffers = new Map<string, AudioBuffer>();
  await Promise.all(
    [...ids].map(async (id) => {
      const known = samples.find((s) => s.id === id)?.duration;
      if (known && !unkeyed.has(id)) return durations.set(id, known);
      try {
        const b = await engine.loadBuffer(id);
        durations.set(id, b.duration);
        buffers.set(id, b as unknown as AudioBuffer);
        if (unkeyed.has(id)) {
          const key = detectKey(toMono(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i))), b.sampleRate);
          if (key) keys.set(id, key);
        }
      } catch {
        // audio not on this device: the arranger goes by the name only
      }
    }),
  );
  const filled = samples.map((s) => {
    let next = durations.has(s.id) && !s.duration ? { ...s, duration: durations.get(s.id) } : s;
    if (keys.has(s.id)) next = { ...next, key: keys.get(s.id) };
    return next;
  });
  if (!wantKey) return { samples: filled };
  const named = normalizeKey(materialKey(project, filled));
  if (named) return { samples: filled, key: named, keyFrom: 'name' };
  const id = materialSampleId(project);
  if (!id) return { samples: filled };
  try {
    const buffer = buffers.get(id) ?? ((await engine.loadBuffer(id)) as unknown as AudioBuffer);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const key = detectKey(toMono(channels), buffer.sampleRate);
    return key ? { samples: filled, key, keyFrom: 'audio' } : { samples: filled };
  } catch {
    return { samples: filled };
  }
}
