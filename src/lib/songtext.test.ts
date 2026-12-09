import { appendText, appendWork, buildVocalDraft, confirmOverwrite, hasBefore, ideaPart, ideasPerRound, replaceWork, restoreBefore, sanitizeDraft, songtextDraft, structureCount, lineCount, type WorkState } from './songtext';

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

  it('asks before an overwrite, including Leeren, and not before the same text or an empty field', () => {
    expect(confirmOverwrite('alt', 'neu')).toBe(true);
    expect(confirmOverwrite('alt', '')).toBe(true);
    expect(confirmOverwrite('   ', '')).toBe(true);
    expect(confirmOverwrite('', 'neu')).toBe(false);
    expect(confirmOverwrite('alt', 'alt')).toBe(false);
    expect(structureCount(4)).toBe(2);
    expect(structureCount(16)).toBe(2);
  });
});

const work = (over: Partial<WorkState> = {}): WorkState => ({ text: 'alt', title: 'ALT', prompt: 'prompt alt', before: null, ...over });

describe('overwrite and Davor', () => {
  it('keeps one step back, and a second overwrite drops the older text', () => {
    const once = replaceWork(work(), { text: 'neu', title: 'NEU', prompt: 'prompt neu' });
    expect(once.text).toBe('neu');
    expect(once.prompt).toBe('prompt neu');
    expect(hasBefore(once)).toBe(true);
    expect(once.before).toEqual({ text: 'alt', title: 'ALT', prompt: 'prompt alt' });
    const twice = replaceWork(once, { text: '', title: '', prompt: null });
    expect(twice.before).toEqual({ text: 'neu', title: 'NEU', prompt: 'prompt neu' });
    expect(restoreBefore(twice)).toEqual({ text: 'neu', title: 'NEU', prompt: 'prompt neu', before: null });
    expect(hasBefore(restoreBefore(twice))).toBe(false);
  });

  it('does not move Davor when a part is appended, and stores that idea prompt', () => {
    const base = work({ before: { text: 'davor', title: 'D', prompt: null } });
    const added = appendWork(base, 'Hook', 'ALT', 'vom Hook');
    expect(added.text).toBe('alt\n\nHook');
    expect(added.prompt).toBe('vom Hook');
    expect(added.before).toEqual(base.before);
    expect(appendWork(base, '   ')).toEqual({ ...base, text: 'alt' });
  });

  it('leaves the state alone when nothing changed', () => {
    const same = work();
    expect(replaceWork(same, { text: 'alt', title: 'ALT', prompt: 'prompt alt' })).toBe(same);
    expect(restoreBefore(same)).toBe(same);
  });
});

describe('In AI Vocals', () => {
  it('carries the stored style prompt, gender, style and bars, and strips part markers', () => {
    const draft = buildVocalDraft({
      text: '[Strophe]\nFeel it\nBurn\n\n[Hook]\nStay',
      prompt: 'dry close-mic rap, no pop singing',
      language: 'de',
      genre: 'hard-techno',
      gender: 'female',
      style: 'rap',
      bars: 8,
      n: 3,
    });
    expect(draft).toEqual({
      lyrics: 'Feel it\nBurn\n\nStay',
      prompt: 'dry close-mic rap, no pop singing',
      language: 'de',
      genre: 'hard-techno',
      gender: 'female',
      style: 'rap',
      bars: 8,
      n: 3,
    });
    expect(draft.lyrics).not.toContain('[Strophe]');
  });

  it('omits a missing idea prompt instead of guessing one', () => {
    expect(buildVocalDraft({ text: 'nur text', language: 'en', n: 1 })).toEqual({ lyrics: 'nur text', language: 'en', n: 1 });
  });
});

describe('draft reload', () => {
  it('keeps text, title, prompt and Davor, and ignores a broken value', () => {
    const saved = songtextDraft(work({ before: { text: 'davor', title: 'D', prompt: 'p' } }));
    expect(sanitizeDraft(saved)).toEqual(saved);
    expect(sanitizeDraft({ text: 'hallo' })).toEqual({ text: 'hallo', title: '', prompt: null, before: null });
    expect(sanitizeDraft({ text: 'hallo', before: { text: 1 } })).toEqual({ text: 'hallo', title: '', prompt: null, before: null });
    expect(sanitizeDraft(null)).toBeNull();
    expect(sanitizeDraft({ title: 'ohne text' })).toBeNull();
  });
});
