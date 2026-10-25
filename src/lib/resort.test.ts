import type { Sample } from '../types';
import { applyResort, resortPlan, undoResort } from './resort';

const s = (name: string, category: Sample['category'], extra: Partial<Sample> = {}): Sample => ({ id: `drive:${name}`, name, category, addedAt: 1, ...extra });

describe('resortPlan', () => {
  it('moves a sample the name now places somewhere else', () => {
    const plan = resortPlan([s('SSE Impact Shot 3.wav', 'vocal'), s('Kick Loop 150.wav', 'kick'), s('Hat Loop 150.wav', 'kick')]);
    expect(plan.map((c) => [c.sample.name, c.from, c.to])).toEqual([
      ['Hat Loop 150.wav', 'kick', 'top'],
      ['SSE Impact Shot 3.wav', 'vocal', 'other'],
    ]);
  });

  it('reads a pack folder only as a fallback', () => {
    const plan = resortPlan([s('Kick 03.wav', 'vocal', { folder: 'Hard Vocal Pack' })]);
    expect(plan.map((c) => c.to)).toEqual(['kick']);
  });

  it('leaves a category the user set by hand', () => {
    expect(resortPlan([s('Kick Loop 150.wav', 'synth', { categorySet: true })])).toEqual([]);
  });

  it('leaves stems, takes, renders and generated vocals', () => {
    const list = [
      s('Tune - Bass.mp3', 'kick', { folder: 'Stems Export/Tune' }),
      s('Aufnahme 1.wav', 'vocal', { id: 'rec:1' }),
      s('Kick (eingefroren).wav', 'synth', { id: 'freeze:1' }),
      s('Hook.wav', 'kick', { id: 'vocal:1', folder: 'AI Vocals' }),
    ];
    expect(resortPlan(list)).toEqual([]);
  });

  it('leaves a name that says nothing, unless the old label was a text fragment', () => {
    // no word in the name, the label came from somewhere else (e.g. a deeper Drive folder): kept
    expect(resortPlan([s('0412.wav', 'kick')])).toEqual([]);
    // "Stops" was a top loop only because it contains "tops": now other
    expect(resortPlan([s('Stops 01.wav', 'top')]).map((c) => c.to)).toEqual(['other']);
    // already other: nothing to do
    expect(resortPlan([s('Stops 01.wav', 'other')])).toEqual([]);
  });

  it('is empty when everything is right already', () => {
    expect(resortPlan([s('Kick Loop 150.wav', 'kick'), s('Lead 150 Fmin.wav', 'synth'), s('Vocal 150.wav', 'vocal')])).toEqual([]);
  });
});

describe('applyResort / undoResort', () => {
  const plan = resortPlan([s('Impact 1.wav', 'vocal'), s('Hat Loop.wav', 'kick')]);

  it('applies every change, or all but the skipped ones', () => {
    expect(applyResort(plan).map((x) => x.category).sort()).toEqual(['other', 'top']);
    const skipped = applyResort(plan, new Set([plan[0].sample.id]));
    expect(skipped).toHaveLength(1);
    expect(skipped[0].name).toBe('Impact 1.wav');
  });

  it('brings the old categories back', () => {
    const back = undoResort(plan);
    expect(back.map((x) => [x.name, x.category]).sort()).toEqual([['Hat Loop.wav', 'kick'], ['Impact 1.wav', 'vocal']]);
  });
});
