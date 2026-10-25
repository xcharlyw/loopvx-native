import { presetById } from '../audio/presets';
import { BUILD_GENRES, GENRES, TEMPO, TEMPO_CHOICES, clampTempo, genreOf, isGenre, tempoHint } from './genre';
import { BUILD_SOUNDS } from './trackBuild';

describe('genres', () => {
  it('give every genre a real synth sound the builder may use', () => {
    for (const g of BUILD_GENRES) {
      expect(BUILD_SOUNDS).toContain(GENRES[g].sound);
      expect(presetById(GENRES[g].sound)).toBeDefined();
      expect(GENRES[g].words.length).toBeGreaterThan(0);
    }
  });

  it('keeps every typical tempo inside the builder range', () => {
    for (const g of BUILD_GENRES) {
      const [lo, hi] = GENRES[g].tempo;
      expect(lo).toBeGreaterThanOrEqual(TEMPO.min);
      expect(hi).toBeLessThanOrEqual(TEMPO.max);
      expect(lo).toBeLessThan(hi);
    }
  });

  it('knows its names and falls back to hard techno', () => {
    expect(isGenre('trance')).toBe(true);
    expect(isGenre('polka')).toBe(false);
    expect(genreOf('polka').label).toBe('Hard Techno');
    expect(genreOf('tech-house').label).toBe('Tech House');
  });
});

describe('tempo', () => {
  it('offers 135 to 160 in steps of five', () => {
    expect(TEMPO_CHOICES).toEqual([135, 140, 145, 150, 155, 160]);
  });

  it('clamps into the range and ignores what is no tempo', () => {
    expect(clampTempo(128)).toBe(135);
    expect(clampTempo(172.4)).toBe(160);
    expect(clampTempo(149.6)).toBe(150);
    expect(clampTempo('abc')).toBeUndefined();
    expect(clampTempo(0)).toBeUndefined();
    expect(clampTempo(undefined)).toBeUndefined();
  });

  it('says when the tempo is outside what the genre usually runs at', () => {
    expect(tempoHint('hard-techno', 150)).toBe('Hard Techno: typisch 145–160 BPM.');
    expect(tempoHint('hard-techno', 135)).toContain('darunter');
    expect(tempoHint('melodic-techno', 160)).toContain('darüber');
    expect(tempoHint('techno', undefined)).toBe('Techno: typisch 135–145 BPM.');
  });
});
