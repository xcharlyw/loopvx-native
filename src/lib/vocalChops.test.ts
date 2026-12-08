import { chopClip } from './vocalChops';
import { hasVocalChain, VOCAL_CHAIN, withVocalChain } from './vocalFx';
import { DEVICE_DEFS } from '../audio/devices';
import type { Clip, Track } from '../types';

const clip = (patch: Partial<Clip> = {}): Clip => ({ id: 'c', sampleId: 's', start: 8, length: 8, offset: 1, gainDb: -2, pitch: 3, ...patch });

describe('chopClip', () => {
  it('repeats the first bar every two bars over the clip span', () => {
    const chops = chopClip(clip(), 1);
    expect(chops.map((c) => c.start)).toEqual([8, 10, 12, 14]);
    expect(chops.every((c) => c.length === 1 && c.offset === 1 && c.gainDb === -2 && c.pitch === 3)).toBe(true);
    expect(chops.every((c) => (c.fadeOut ?? 0) > 0 && c.id !== 'c')).toBe(true);
    expect(new Set(chops.map((c) => c.id)).size).toBe(4);
  });
  it('half-bar stutter and two-bar hook', () => {
    expect(chopClip(clip(), 0.5).map((c) => c.start)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(chopClip(clip(), 2).map((c) => [c.start, c.length])).toEqual([[8, 2], [12, 2]]);
  });
  it('cuts the last chop at the clip end', () => {
    const chops = chopClip(clip({ length: 5 }), 2);
    expect(chops.map((c) => [c.start, c.length])).toEqual([[8, 2], [12, 1]]);
  });
  it('leaves short clips and MIDI clips alone', () => {
    const short = clip({ length: 1 });
    expect(chopClip(short, 1)).toEqual([short]);
    const midi = clip({ notes: [] });
    expect(chopClip(midi, 1)).toEqual([midi]);
  });
});

describe('vocal chain', () => {
  const track = (devices?: Track['devices']): Track => ({ id: 't', name: 'Vocals', category: 'vocal', clips: [], slots: [], volume: 1, muted: false, solo: false, devices } as unknown as Track);
  it('uses only parameters the devices know, inside their ranges', () => {
    for (const d of VOCAL_CHAIN) {
      const defs = DEVICE_DEFS[d.type].params;
      for (const [k, v] of Object.entries(d.params ?? {})) {
        const def = defs.find((p) => p.key === k);
        expect(def).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(def!.min);
        expect(v).toBeLessThanOrEqual(def!.max);
      }
    }
  });
  it('goes in front of own devices and comes off again', () => {
    const own = { id: 'own', type: 'limiter' as const, on: true, params: {} };
    const on = withVocalChain(track([own]), true);
    expect(hasVocalChain(on)).toBe(true);
    expect(on.devices!.map((d) => d.type)).toEqual(['eq', 'comp', 'sat', 'echo', 'reverb', 'limiter']);
    const off = withVocalChain(on, false);
    expect(hasVocalChain(off)).toBe(false);
    expect(off.devices).toEqual([own]);
  });
});
