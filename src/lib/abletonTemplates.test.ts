import { templatePlanSections, usableTemplate, type AbletonTemplate } from './abletonTemplates';

describe('Ableton templates in the app', () => {
  const tpl: AbletonTemplate = {
    name: 'Club',
    bars: 64,
    sections: [
      { name: 'Intro', type: 'intro', start: 0, bars: 16 },
      { name: 'Drop 1', type: 'drop', start: 16, bars: 32 },
      { name: 'Break', type: 'break', start: 48, bars: 16 },
    ],
    tracks: [
      { name: 'Kick', role: 'kickLoop', ranges: [[0, 15], [16, 32]] },
      { name: 'Synth', role: 'synthLoop', ranges: [[16, 48]] },
      { name: 'FX', role: 'fx', ranges: [[16, 1]] },
    ],
  };

  it('mutes the roles that do not play in a section, leaves roles without a track to the arranger', () => {
    expect(templatePlanSections(tpl)).toEqual([
      { type: 'intro', bars: 16, name: 'Intro', mute: ['synthLoop'] },
      { type: 'drop', bars: 32, name: 'Drop 1' },
      { type: 'break', bars: 16, name: 'Break', mute: ['kickLoop'] },
    ]);
  });

  it('accepts only templates with a drop', () => {
    expect(usableTemplate(tpl)).toBe(true);
    expect(usableTemplate({ ...tpl, sections: [{ name: 'x', type: 'intro', start: 0, bars: 8 }] })).toBe(false);
    expect(usableTemplate(null)).toBe(false);
  });
});
