import type { Sample } from '../types';
import type { ArrangePlan } from './arrangePlan';
import { readStemSignals, stemsOf, withReferenceStyle, type StemSignal } from './refStems';
import { DEFAULT_RECIPE } from './trackBuild';

const SR = 22050;
const BPM = 150;
const BAR = (SR * 240) / BPM;
const LEAD = Math.round(0.5 * SR); // half a second of silence before bar 1

/** Bars [from, to) in which a stem plays, as samples. */
const span = (from: number, to: number) => [LEAD + Math.round(from * BAR), LEAD + Math.round(to * BAR)] as const;

function stem(kind: StemSignal['kind'], bars: number, fill: (out: Float32Array) => void): StemSignal {
  const data = new Float32Array(LEAD + Math.round(bars * BAR));
  fill(data);
  return { kind, data, sampleRate: SR };
}

let seed = 1;
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};

/** A kick on every beat and a hat on every off-beat. */
const drumsIn = (out: Float32Array, from: number, to: number) => {
  const [a, b] = span(from, to);
  const beat = BAR / 4;
  for (let at = a; at < b - 1; at += beat) {
    for (let i = 0; i < Math.min(0.2 * SR, out.length - at); i++) {
      const t = i / SR;
      out[at + i] += 0.8 * Math.exp(-t / 0.06) * Math.sin(2 * Math.PI * (45 + 80 * Math.exp(-t / 0.02)) * t);
    }
    const hat = at + Math.round(beat / 2);
    for (let i = 0; i < Math.min(0.04 * SR, out.length - hat); i++) out[hat + i] += 0.25 * Math.exp(-i / SR / 0.012) * noise();
  }
};
const bassIn = (out: Float32Array, from: number, to: number) => {
  const [a, b] = span(from, to);
  for (let i = a; i < Math.min(b, out.length); i++) out[i] += 0.5 * Math.sin((2 * Math.PI * 55 * (i - a)) / SR);
};
/** Four short chords a bar. */
const stabsIn = (out: Float32Array, from: number, to: number) => {
  const [a, b] = span(from, to);
  for (let at = a; at < b - 1; at += BAR / 4) {
    for (let i = 0; i < Math.min(0.3 * SR, out.length - at); i++) {
      const t = i / SR;
      out[at + i] += 0.3 * Math.exp(-t / 0.08) * ((Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 275 * t) + Math.sin(2 * Math.PI * 330 * t)) / 3);
    }
  }
};
const vocalIn = (out: Float32Array, from: number, to: number) => {
  const [a, b] = span(from, to);
  for (let i = a; i < Math.min(b, out.length); i++) out[i] += 0.4 * Math.sin((2 * Math.PI * 440 * (i - a)) / SR) * (0.6 + 0.4 * Math.sin((2 * Math.PI * 3 * (i - a)) / SR));
};

// intro 8 (drums) · drop 16 (drums, bass, synth) · break 8 (synth, vocal) · drop 8 (drums, bass, synth)
const BARS = 40;
const STEMS: StemSignal[] = [
  stem('drums', BARS, (o) => [[0, 24], [32, BARS]].forEach(([a, b]) => drumsIn(o, a, b))),
  stem('bass', BARS, (o) => [[8, 24], [32, BARS]].forEach(([a, b]) => bassIn(o, a, b))),
  stem('synth', BARS, (o) => stabsIn(o, 8, BARS)),
  stem('vocal', BARS, (o) => vocalIn(o, 24, 32)),
];

describe('readStemSignals', () => {
  const r = readStemSignals(STEMS, BPM);

  it('finds the tempo and the first beat after the lead-in', () => {
    expect(r.bpm).toBe(150);
    expect(r.offsetSec).toBeGreaterThan(0.45);
    expect(r.offsetSec).toBeLessThan(0.56);
  });

  it('reads the structure from what every stem really plays', () => {
    expect(r.sections.map((s) => [s.type, s.bars])).toEqual([['intro', 8], ['drop', 16], ['break', 8], ['drop', 8]]);
    const [intro, drop, brk] = r.sections;
    expect(intro.mute).toEqual(expect.arrayContaining(['bass', 'lead', 'synthLoop', 'vocal']));
    expect(intro.mute).not.toContain('kickLoop');
    // the synth and the vocal are MEASURED here, not assumed: the drop has a synth but no vocal, the break a vocal but no drums
    expect(drop.mute).toContain('vocal');
    expect(drop.mute).not.toContain('lead');
    expect(brk.mute).toEqual(expect.arrayContaining(['kickLoop', 'bass']));
    expect(brk.mute).not.toContain('vocal');
    expect(brk.mute).not.toContain('lead');
  });

  it('says which stems it measured', () => {
    expect([...r.kinds].sort()).toEqual(['bass', 'drums', 'synth', 'vocal']);
  });

  it('reads the synth line: short chords four times a bar are rave stabs', () => {
    expect(r.style?.features.notesPerBar).toBeGreaterThanOrEqual(3);
    expect(r.style?.features.sustain).toBeLessThan(0.4);
    expect([r.style?.hint.lead, r.style?.hint.sound]).toEqual(['rave', 'ht-rave-stab']);
  });

  it('needs the drums for the grid', () => {
    expect(() => readStemSignals(STEMS.filter((s) => s.kind !== 'drums'), BPM)).toThrow(/Drums/);
  });
});

describe('readStemSignals with fewer stems', () => {
  const mini = (kinds: Record<string, (o: Float32Array) => void>) => Object.entries(kinds).map(([k, f]) => stem(k as StemSignal['kind'], 16, f));

  it('without a synth stem there is no style, the structure is still read', () => {
    const lean = readStemSignals(mini({ drums: (o) => drumsIn(o, 0, 16), bass: (o) => bassIn(o, 8, 16) }), BPM);
    expect(lean.style).toBeUndefined();
    expect(lean.sections.length).toBeGreaterThan(0);
  });

  it('keys and guitar add to the synth stem: the louder bar of the two counts', () => {
    const both = readStemSignals([...mini({ drums: (o) => drumsIn(o, 0, 16), synth: (o) => stabsIn(o, 8, 16) }), stem('synth', 16, (o) => stabsIn(o, 0, 8))], BPM);
    expect(both.sections.every((s) => !s.mute?.includes('lead'))).toBe(true); // a synth plays in every section
  });
});

describe('stemsOf', () => {
  const s = (name: string, folder: string): Sample => ({ id: name, name, folder, category: 'kick', addedAt: 1 });
  const lib = [
    s('Kirk - The Clock (Original Mix) - Drums.mp3', 'Stems Export/Kirk - The Clock (Original Mix)'),
    s('Kirk - The Clock (Original Mix) - Bass.mp3', 'Stems Export/Kirk - The Clock (Original Mix)'),
    s('Other - Drums.mp3', 'Stems Export/Other'),
    s('Lonely - Bass.mp3', 'Stems Export/Lonely'),
  ];

  it('finds the stems of a tune by its name, and only when there is a drums stem', () => {
    expect(stemsOf({ name: 'Kirk - The Clock (Original Mix).mp3' }, lib)).toHaveLength(2);
    expect(stemsOf({ name: 'Lonely.wav' }, lib)).toEqual([]);
    expect(stemsOf({ name: 'Unknown.wav' }, lib)).toEqual([]);
  });
});

describe('withReferenceStyle', () => {
  const plan: ArrangePlan = { scope: 'track', sections: [], styles: { bass: 'rumble', lead: 'trance' }, addRoles: [], automation: false, fx: [], build: { ...DEFAULT_RECIPE, sound: 'tl-hard' } };
  const hint = (lead: 'screech' | 'rave', sound: string) => ({ sound, lead, label: `${lead} mit ${sound}`, why: 'x', rough: false });
  const refs = [{ name: 'No Stems' }, { name: 'Ref A', style: { hint: hint('screech', 'ht-screech') } }, { name: 'Ref B', style: { hint: hint('rave', 'ht-rave-stab') } }];

  it("puts the reference's synth sound and melody style in place of the plan's own pick, the rest stays", () => {
    const r = withReferenceStyle(plan, refs, null, true);
    expect([r.plan.build?.sound, r.plan.styles.lead, r.plan.styles.bass]).toEqual(['ht-screech', 'screech', 'rumble']);
    expect(r.from?.name).toBe('Ref A');
    expect(plan.build?.sound).toBe('tl-hard'); // the plan itself is not changed
  });

  it('takes the followed reference when it has a style', () => {
    expect(withReferenceStyle(plan, refs, 2, true).plan.styles.lead).toBe('rave');
    expect(withReferenceStyle(plan, refs, 0, true).plan.styles.lead).toBe('screech'); // the followed one has none: the first with a style
  });

  it('leaves the plan alone when switched off or when no reference has a style', () => {
    expect(withReferenceStyle(plan, refs, null, false)).toEqual({ plan });
    expect(withReferenceStyle(plan, [{ name: 'No Stems' }], null, true)).toEqual({ plan });
  });

  it('works for a plan without a recipe (the defaults, with the suggested sound)', () => {
    const bare = { ...plan, build: undefined };
    expect(withReferenceStyle(bare, refs, null, true).plan.build).toEqual({ ...DEFAULT_RECIPE, sound: 'ht-screech' });
  });
});
