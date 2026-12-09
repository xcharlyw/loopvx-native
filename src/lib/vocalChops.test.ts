import { chopClip } from './vocalChops';
import { VOCAL_CHAIN_FULL, VOCAL_FX_TAG, hasVocalChain, VOCAL_CHAIN, vocalChainFits, withVocalChain } from './vocalFx';
import { DEVICE_DEFS, MAX_DEVICES } from '../audio/devices';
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
  it('keeps the source fade-in on the first chop only', () => {
    const chops = chopClip(clip({ fadeIn: 0.5 }), 1);
    expect(chops[0].fadeIn).toBe(0.5);
    expect(chops.slice(1).every((c) => c.fadeIn === undefined)).toBe(true);
    expect(chops.every((c) => (c.fadeOut ?? 0) > 0)).toBe(true);
    expect(chopClip(clip(), 1).every((c) => c.fadeIn === undefined)).toBe(true);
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
    expect(on.devices!.slice(0, VOCAL_CHAIN.length).every((d) => d.tag === VOCAL_FX_TAG && d.preset)).toBe(true);
  });
  it('adds nothing when the track already has four user devices', () => {
    const own = [0, 1, 2, 3].map((i) => ({ id: `o${i}`, type: 'limiter' as const, on: true, params: {} }));
    const full = track(own);
    expect(vocalChainFits(full)).toBe(false);
    expect(VOCAL_CHAIN_FULL).toContain(`${MAX_DEVICES}`);
    expect(withVocalChain(full, true)).toBe(full);
    expect(hasVocalChain(full)).toBe(false);
    expect(full.devices).toEqual(own);
    const room = track(own.slice(0, MAX_DEVICES - VOCAL_CHAIN.length));
    const fitted = withVocalChain(room, true);
    expect(hasVocalChain(fitted)).toBe(true);
    expect(fitted.devices).toHaveLength(MAX_DEVICES);
    expect(fitted.devices!.slice(VOCAL_CHAIN.length).map((d) => d.id)).toEqual(['o0', 'o1', 'o2']);
  });
  it('removes only its own devices and keeps other preset devices', () => {
    const sound = { id: 'sound', type: 'chorus' as const, on: true, params: { mix: 0.2 }, preset: true };
    const own = { id: 'own', type: 'limiter' as const, on: true, params: {} };
    const base = track([sound, own]);
    expect(hasVocalChain(base)).toBe(false);
    const on = withVocalChain(base, true);
    expect(hasVocalChain(on)).toBe(true);
    expect(on.devices!.filter((d) => d.tag === VOCAL_FX_TAG).map((d) => d.type)).toEqual(VOCAL_CHAIN.map((d) => d.type));
    expect(on.devices!.slice(-2)).toEqual([sound, own]);
    const off = withVocalChain(on, false);
    expect(hasVocalChain(off)).toBe(false);
    expect(off.devices).toEqual([sound, own]);
    expect(withVocalChain(off, false)).toBe(off);
  });
});
