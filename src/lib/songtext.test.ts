import { appendText, ideaPart, ideasPerRound, lineCount } from './songtext';

describe('song text tool', () => {
  it('appends a part after one blank line', () => {
    expect(appendText('', 'Hook one\nHook two')).toBe('Hook one\nHook two');
    expect(appendText('Verse  \n\n', '  Hook ')).toBe('Verse\n\nHook');
    expect(appendText('Verse', '   ')).toBe('Verse');
  });
  it('counts lines with words, ideas per round shrink with longer texts', () => {
    expect(lineCount('a\n\n b \n')).toBe(2);
    expect([4, 8, 16].map(ideasPerRound)).toEqual([4, 3, 2]);
  });
  it('writes an idea as a song part', () => {
    const idea = { title: 'Dark Desire', genre: 'Hard Techno', lines: ['Feel it', 'Burn'], stylePrompt: 'x' };
    expect(ideaPart(idea, true)).toBe('[Dark Desire]\nFeel it\nBurn');
    expect(ideaPart(idea, false)).toBe('Feel it\nBurn');
  });
});
