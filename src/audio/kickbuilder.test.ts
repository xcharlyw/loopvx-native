import type { SynthSettings } from '../types';
import { kickLayerOf, kickLayerPlan, kickSampleIds, withKickLayer } from './kickbuilder';

describe('kick builder layers', () => {
  it('plays only layers with a sample that are not muted, in part order', () => {
    const synth = { kickLayers: { rumble: { sampleId: 'r', gainDb: -6 }, attack: { sampleId: 'a', gainDb: 0 }, body: { sampleId: 'b', gainDb: 0, muted: true }, gate: { gainDb: 0 } } };
    const plan = kickLayerPlan(synth);
    expect(plan.map((p) => p.part)).toEqual(['attack', 'rumble']);
    expect(plan[1].gain).toBeCloseTo(0.501, 3);
  });
  it('cleans levels and delays', () => {
    expect(kickLayerOf({ kickLayers: { body: { sampleId: 'b', gainDb: 99, delayMs: -4 } } }, 'body')).toMatchObject({ gainDb: 6, delayMs: 0 });
    expect(kickLayerOf({ kickLayers: { body: { sampleId: 'b', gainDb: NaN, delayMs: 500 } } }, 'body')).toMatchObject({ gainDb: 0, delayMs: 40 });
    expect(kickLayerOf({}, 'gate')).toMatchObject({ gainDb: 0 });
  });
  it('lists the used samples and edits one layer', () => {
    const synth = withKickLayer(withKickLayer({} as Pick<SynthSettings, 'kickLayers'>, 'attack', { sampleId: 'a' }), 'drive', { sampleId: 'd', gainDb: -3 });
    expect(kickSampleIds(synth)).toEqual(['a', 'd']);
    expect(withKickLayer(synth, 'attack', { gainDb: -2 }).kickLayers?.attack).toMatchObject({ sampleId: 'a', gainDb: -2 });
    expect(kickSampleIds(undefined)).toEqual([]);
  });
});
