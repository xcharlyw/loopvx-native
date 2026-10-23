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
 * - the key of the user's synth loop when the plan names none: from the file name, else measured on the audio (`detectKey`).
 */
export async function prepareArrange(project: Project, samples: Sample[], wantKey: boolean): Promise<{ samples: Sample[]; key?: string; keyFrom?: 'name' | 'audio' }> {
  const ids = new Set<string>();
  for (const t of project.tracks) {
    const own = ownMaterial(t);
    if (own?.sampleId) ids.add(own.sampleId);
  }
  for (const c of ['kick', 'top', 'synth'] as const) for (const s of candidates(samples, c, project).slice(0, 8)) ids.add(s.id);
  const durations = new Map<string, number>();
  const buffers = new Map<string, AudioBuffer>();
  await Promise.all(
    [...ids].map(async (id) => {
      const known = samples.find((s) => s.id === id)?.duration;
      if (known) return durations.set(id, known);
      try {
        const b = await engine.loadBuffer(id);
        durations.set(id, b.duration);
        buffers.set(id, b as unknown as AudioBuffer);
      } catch {
        // audio not on this device: the arranger goes by the name only
      }
    }),
  );
  const filled = samples.map((s) => (durations.has(s.id) && !s.duration ? { ...s, duration: durations.get(s.id) } : s));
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
