import { styleFeatures, styleHint, type StyleFeatures } from './styleFeatures';

const SR = 22050;
const BPM = 150;
const BAR = (SR * 240) / BPM; // samples per bar

interface Note {
  /** Start and length in bars. */
  at: number;
  bars: number;
  freqs: number[];
  /** 'saw' has harmonics up to the Nyquist limit (bright), 'sine' is clean (clean pitch classes). */
  wave: 'saw' | 'sine';
  /** Exponential decay time constant in seconds (0 = held at full level). */
  decay?: number;
  amp?: number;
}

function render(totalBars: number, notes: Note[]): Float32Array {
  const out = new Float32Array(Math.round(totalBars * BAR));
  for (const n of notes) {
    const from = Math.round(n.at * BAR);
    const len = Math.min(out.length - from, Math.round(n.bars * BAR));
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const fade = Math.min(1, t / 0.004, (len - i) / (0.004 * SR));
      const env = (n.decay ? Math.exp(-t / n.decay) : 1) * fade;
      let v = 0;
      for (const f of n.freqs) {
        if (n.wave === 'sine') v += Math.sin(2 * Math.PI * f * t);
        else for (let h = 1; f * h < SR / 2 - 200; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      }
      out[from + i] += ((n.amp ?? 0.3) * env * v) / n.freqs.length;
    }
  }
  return out;
}

const every = (bars: number, total: number, make: (at: number) => Note[]) => Array.from({ length: Math.floor(total / bars) }, (_, k) => make(k * bars)).flat();
// Chord notes on one harmonic series (multiples of 27.5 / 55 Hz): sines at other ratios beat against each other, and a beating chord
// looks like a new note every few milliseconds to an onset detector.
const A2 = 110;
const C3 = 130.81;
const CS3 = 137.5;
const E3 = 165;
const G3 = 192.5;
const A3 = 220;
const CS4 = 275;
const E4 = 330;
const A_STEPS = [A2, 164.81, A3, 277.18];

describe('styleFeatures + styleHint on synthetic synth stems', () => {
  const total = 16;

  it('a held bright note every two bars is a screech line', () => {
    const x = render(total, every(2, total, (at) => [{ at, bars: 1.6, freqs: [1760], wave: 'saw' }]));
    const f = styleFeatures(x, SR, BPM)!;
    expect(f.notesPerBar).toBeLessThanOrEqual(1);
    expect(f.sustain).toBeGreaterThanOrEqual(0.55);
    expect(f.bright).toBeGreaterThanOrEqual(0.06);
    const h = styleHint(f);
    expect([h.lead, h.sound, h.rough]).toEqual(['screech', 'ht-screech', false]);
    expect(h.label).toContain('Screech-Linie');
  });

  it('long dull chords are a chord progression on a supersaw', () => {
    const x = render(total, every(2, total, (at) => [{ at, bars: 1.95, freqs: [A2, CS3, E3, G3], wave: 'sine' }]));
    const f = styleFeatures(x, SR, BPM)!;
    expect(f.pitches).toBe(4);
    expect(f.bright).toBeLessThan(0.06);
    expect([styleHint(f).lead, styleHint(f).sound]).toEqual(['prog', 'supersaw']);
  });

  it('one held dull note is a hypnotic line', () => {
    const x = render(total, every(2, total, (at) => [{ at, bars: 1.95, freqs: [A2], wave: 'sine' }]));
    expect(styleHint(styleFeatures(x, SR, BPM)!).lead).toBe('hypnotic');
  });

  it('short chords four times a bar are rave stabs', () => {
    const x = render(total, Array.from({ length: total * 4 }, (_, k) => ({ at: k / 4, bars: 0.25, freqs: [A3, CS4, E4], wave: 'sine' as const, decay: 0.08 })));
    const f = styleFeatures(x, SR, BPM)!;
    expect(f.notesPerBar).toBe(4);
    expect(f.sustain).toBeLessThan(0.4);
    expect(f.pitches).toBe(3);
    expect([styleHint(f).lead, styleHint(f).sound]).toEqual(['rave', 'ht-rave-stab']);
  });

  it('sixteen plucks a bar are a rolling arp', () => {
    const x = render(total, Array.from({ length: total * 16 }, (_, k) => ({ at: k / 16, bars: 1 / 16, freqs: [A_STEPS[k % 4]], wave: 'sine' as const, decay: 0.05 })));
    const f = styleFeatures(x, SR, BPM)!;
    expect(f.notesPerBar).toBeGreaterThanOrEqual(14);
    expect(styleHint(f).lead).toBe('rollarp');
  });

  it('eight notes a bar on two pitches are a rave hook', () => {
    const x = render(total, Array.from({ length: total * 8 }, (_, k) => ({ at: k / 8, bars: 1 / 8, freqs: [k % 2 ? C3 : A2], wave: 'sine' as const, decay: 0.1 })));
    const f = styleFeatures(x, SR, BPM)!;
    expect(f.notesPerBar).toBeGreaterThanOrEqual(7);
    expect(f.pitches).toBe(2);
    const h = styleHint(f);
    expect([h.lead, h.rough]).toEqual(['hook', false]);
  });

  it('reads the key of the line', () => {
    const x = render(total, every(2, total, (at) => [{ at, bars: 1.9, freqs: [110, 132, 165], wave: 'sine' }]));
    expect(styleFeatures(x, SR, BPM)!.key).toBe('A minor');
  });

  it('says nothing about silence or a stem that plays in fewer than four bars', () => {
    expect(styleFeatures(new Float32Array(total * BAR), SR, BPM)).toBeNull();
    expect(styleFeatures(render(total, [{ at: 0, bars: 3, freqs: [A2], wave: 'sine' }]), SR, BPM)).toBeNull();
  });
});

describe('styleHint rules', () => {
  const f = (p: Partial<StyleFeatures>): StyleFeatures => ({ notesPerBar: 8, sustain: 0.4, bright: 0.05, pitches: 2, ...p });

  it('follows its rules in order', () => {
    expect(styleHint(f({ notesPerBar: 0.5, sustain: 0.9, bright: 0.3, pitches: 1 })).lead).toBe('screech');
    expect(styleHint(f({ notesPerBar: 12, sustain: 0.5 })).lead).toBe('rollarp');
    expect(styleHint(f({ notesPerBar: 4, sustain: 0.2, pitches: 3 })).lead).toBe('rave');
    expect(styleHint(f({ notesPerBar: 8, pitches: 2 })).rough).toBe(false);
  });

  it('marks a line no rule fits as rough and falls back to the rave hook', () => {
    const h = styleHint(f({ notesPerBar: 5, sustain: 0.5, pitches: 1 }));
    expect([h.rough, h.lead, h.sound]).toEqual([true, 'hook', 'ht-rave-lead']);
  });

  it('always names a sound the builder knows', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { BUILD_SOUNDS } = require('../lib/trackBuild') as { BUILD_SOUNDS: string[] };
    for (const n of [0.5, 4, 8, 14]) for (const s of [0.2, 0.9]) for (const b of [0.02, 0.3]) for (const p of [1, 3, 5]) expect(BUILD_SOUNDS).toContain(styleHint({ notesPerBar: n, sustain: s, bright: b, pitches: p }).sound);
  });

  it('explains the measurement in German', () => {
    expect(styleHint(f({ notesPerBar: 4, sustain: 0.25, bright: 0.07, pitches: 3, key: 'F minor' })).why).toBe('4 Töne pro Takt, 25 % gehalten, 7 % hell, 3 Tonhöhen, F minor');
  });
});
