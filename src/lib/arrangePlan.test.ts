import { keepNamedSamples, keyFromPrompt, normalizeKey, parsePlan, planSections, userSearchWords } from './arrangePlan';

describe('arrange plan', () => {
  it('normalizes keys', () => {
    expect(normalizeKey('f minor')).toBe('F minor');
    expect(normalizeKey('Fm')).toBe('F minor');
    expect(normalizeKey('F#')).toBe('F# minor');
    expect(normalizeKey('Bb minor')).toBe('A# minor');
    expect(normalizeKey('a moll')).toBe('A minor');
    expect(normalizeKey('C Dur')).toBe('C major');
    expect(normalizeKey('H minor')).toBeUndefined();
    expect(normalizeKey(5)).toBeUndefined();
  });

  it('repairs a model answer', () => {
    const plan = parsePlan({
      summary: 'Düster, langer Break.',
      bpm: 160.4,
      key: 'f minor',
      sections: [
        { type: 'intro', bars: 15, name: 'Start' },
        { type: 'drop', bars: 33, mute: ['pad', 'nonsense'] },
        { type: 'solo', bars: 8 },
        { type: 'break', bars: 2 },
        { type: 'drop', bars: 999 },
      ],
      styles: { bass: 'acid', lead: 'dubstep', drums: 'kit-rolling' },
      addRoles: ['bass', 'choir'],
      automation: false,
    })!;
    expect(plan.bpm).toBe(160);
    expect(plan.key).toBe('F minor');
    expect(plan.sections).toEqual([
      { type: 'intro', bars: 16, name: 'Start' },
      { type: 'drop', bars: 32, mute: ['pad'] },
      { type: 'break', bars: 4 },
      { type: 'drop', bars: 64 },
    ]);
    expect(plan.styles).toEqual({ bass: 'acid', drums: 'kit-rolling' });
    expect(plan.addRoles).toEqual([]); // a bass is never added: the kick samples carry it
    expect(plan.automation).toBe(false);
    expect(plan.summary).toBe('Düster, langer Break.');
  });

  it('caps the length and needs a drop', () => {
    expect(parsePlan({ sections: [{ type: 'intro', bars: 16 }] })).toBeNull();
    expect(parsePlan('x')).toBeNull();
    const long = parsePlan({ sections: Array.from({ length: 20 }, () => ({ type: 'drop', bars: 64 })) })!;
    expect(long.sections.reduce((n, s) => n + s.bars, 0)).toBe(256);
    expect(long.bpm).toBeUndefined();
    // the plan decides: what it does not mention is not added
    expect(long.addRoles).toEqual([]);
    expect(long.automation).toBe(false);
    expect(parsePlan({ sections: [{ type: 'drop', bars: 8 }], addRoles: ['pad'], automation: true })).toMatchObject({ addRoles: ['pad'], automation: false });
  });

  it('lays sections out and numbers repeats', () => {
    const secs = planSections({ sections: [{ type: 'intro', bars: 16 }, { type: 'build', bars: 8 }, { type: 'drop', bars: 32 }, { type: 'build', bars: 8 }, { type: 'drop', bars: 32, name: 'Finale' }] });
    expect(secs.map((s) => [s.id, s.label, s.start, s.bars])).toEqual([
      ['intro', 'Intro', 0, 16],
      ['build', 'Build-up 1', 16, 8],
      ['drop', 'Drop 1', 24, 32],
      ['build2', 'Build-up 2', 56, 8],
      ['drop2', 'Finale', 64, 32],
    ]);
  });
});

describe('plan effects', () => {
  const base = { sections: [{ type: 'drop', bars: 32 }] };
  it('keeps valid effects (bar 1-based in, 0-based out) and drops nonsense', () => {
    const plan = parsePlan({
      ...base,
      fx: [
        { kind: 'impact', bar: 65, track: ' Impact FX ', search: ['impact', 'hit', '', 7], sample: 'SSE Pattern 05 Perc FX', length: null },
        { kind: 'riser', bar: 57.4, length: 7.9 },
        { kind: 'laser', bar: 3 },
        { kind: 'crash', bar: 0 },
        { kind: 'crash', bar: 'x' },
        'no',
      ],
      notes: ['Keine Gesangsspur möglich', 4, ' '],
    })!;
    expect(plan.fx).toEqual([
      { kind: 'impact', bar: 64, track: 'Impact FX', search: ['impact', 'hit'], sample: 'SSE Pattern 05 Perc FX' },
      { kind: 'riser', bar: 56, length: 8 },
      { kind: 'other', bar: 2 },
    ]);
    expect(plan.notes).toEqual(['Keine Gesangsspur möglich']);
  });
  it('has no effects without a list', () => {
    expect(parsePlan(base)!.fx).toEqual([]);
    expect(parsePlan({ ...base, fx: 'impact' })!.fx).toEqual([]);
  });
});

describe('plan scope', () => {
  it('fx_only needs no structure and touches nothing else', () => {
    const plan = parsePlan({ scope: 'fx_only', summary: 'Impact bei Takt 65.', sections: [{ type: 'drop', bars: 32 }], addRoles: ['bass'], automation: true, bpm: 170, fx: [{ kind: 'impact', bar: 65 }] })!;
    expect(plan.scope).toBe('fx_only');
    expect(plan.sections).toEqual([]);
    expect(plan.addRoles).toEqual([]);
    expect(plan.automation).toBe(false);
    expect(plan.bpm).toBeUndefined();
    expect(plan.fx).toEqual([{ kind: 'impact', bar: 64 }]);
  });
  it('fx_only without a usable effect is no plan', () => {
    expect(parsePlan({ scope: 'fx_only', fx: [] })).toBeNull();
    expect(parsePlan({ scope: 'fx_only', fx: [{ kind: 'impact', bar: 0 }] })).toBeNull();
  });
  it('anything else is a full plan', () => {
    expect(parsePlan({ sections: [{ type: 'drop', bars: 8 }] })!.scope).toBe('full');
  });
});

describe('keepNamedSamples', () => {
  const fx = [{ kind: 'impact' as const, bar: 64, search: ['impact'], sample: 'SSE Pattern 05 Perc FX' }];
  it('drops a sample name the model made up', () => {
    expect(keepNamedSamples(fx, 'Impact FX bei Takt 65 auf neuer Spur')).toEqual([{ kind: 'impact', bar: 64, search: ['impact'] }]);
  });
  it('keeps a name the user typed', () => {
    expect(keepNamedSamples(fx, 'Impact bei Takt 65 mit dem Sample "SSE Pattern 05 Perc FX"')).toEqual(fx);
    expect(keepNamedSamples(fx, 'nimm sse pattern 05 perc fx.wav bei 65')).toEqual(fx);
  });
});

describe('user search words', () => {
  const lib = [
    { name: 'SSE Impact Shot 1', folder: '06 Impact Shots' },
    { name: 'SSE Impact Shot 2', folder: '06 Impact Shots' },
    { name: 'SSE Pattern 05 Perc FX' },
    { name: 'SSE Clap FX' },
    { name: 'Kick 150' },
  ];
  it("takes the words of the user's sentence that occur in the library, the most specific first", () => {
    expect(userSearchWords("'Impact' Sample bei Takt 65 auf neuer Spur", lib)).toEqual(['impact']);
    expect(userSearchWords('Impact FX bei Takt 65 auf neuer Spur', lib)).toEqual(['impact']); // "fx" is too short and too generic to search for
    expect(userSearchWords('mach was', lib)).toEqual([]);
  });
  it('splits a multi-word answer of the model', () => {
    const plan = parsePlan({ scope: 'fx_only', fx: [{ kind: 'impact', bar: 65, search: ['Impact FX', 'hit'] }] })!;
    expect(plan.fx[0].search).toEqual(['impact', 'fx', 'hit']);
  });
});

describe('keys in the text', () => {
  it('reads the key and keeps it out of the search words', () => {
    expect(keyFromPrompt('Ad screech synth in key Fmin bei takt 97 und loope 32bars')).toBe('F minor');
    expect(keyFromPrompt('impact bei takt 65')).toBeUndefined();
    const fx = parsePlan({ scope: 'fx_only', fx: [{ kind: 'other', bar: 97, length: 32, search: ['screech', 'Fmin'], key: 'f minor' }] })!.fx;
    expect(fx[0]).toMatchObject({ bar: 96, length: 32, key: 'F minor', search: ['screech'] });
    expect(userSearchWords('screech synth Fmin', [{ name: 'Screech Synth Fmin' }])).toEqual(expect.not.arrayContaining(['fmin']));
  });
});
