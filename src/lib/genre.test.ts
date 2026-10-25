import { presetById } from '../audio/presets';
import { BUILD_GENRES, DEFAULT_TEMPO, GENRES, TEMPO, buildTempo, clampTempo, genreOf, isGenre } from './genre';
import { BUILD_SOUNDS } from './trackBuild';

describe('genres', () => {
  it('give every genre a real synth sound the builder may use', () => {
    for (const g of BUILD_GENRES) {
      expect(BUILD_SOUNDS).toContain(GENRES[g].sound);
      expect(presetById(GENRES[g].sound)).toBeDefined();
      expect(GENRES[g].words.length).toBeGreaterThan(0);
    }
  });

  it('searches no generic words that every techno pack has in its names', () => {
    for (const g of BUILD_GENRES) for (const w of ['hard', 'techno']) expect(GENRES[g].words).not.toContain(w);
  });

  it('knows its names and falls back to hard techno', () => {
    expect(isGenre('trance')).toBe(true);
    expect(isGenre('polka')).toBe(false);
    expect(genreOf('polka').label).toBe('Hard Techno');
    expect(genreOf('tech-house').label).toBe('Tech House');
  });
});

describe('tempo', () => {
  it('is 150 to 160 BPM and nothing else', () => {
    expect(TEMPO).toEqual({ min: 150, max: 160 });
    expect(DEFAULT_TEMPO).toBe(150);
  });

  it('clamps into the range and ignores what is no tempo', () => {
    expect(clampTempo(128)).toBe(150);
    expect(clampTempo(172.4)).toBe(160);
    expect(clampTempo(154.6)).toBe(155);
    expect(clampTempo(150)).toBe(150);
    expect(clampTempo(160)).toBe(160);
    expect(clampTempo('abc')).toBeUndefined();
    expect(clampTempo(0)).toBeUndefined();
    expect(clampTempo(undefined)).toBeUndefined();
  });

  it('builds at the first tempo given, brought into the range, else at 150', () => {
    expect(buildTempo(undefined, 156, 128)).toBe(156);
    expect(buildTempo(undefined, undefined, 128)).toBe(150);
    expect(buildTempo(135, 156)).toBe(150);
    expect(buildTempo(172, 150)).toBe(160);
    expect(buildTempo(undefined, undefined, undefined)).toBe(150);
    expect(buildTempo(0, NaN, 'x', 158)).toBe(158);
  });
});
