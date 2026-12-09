import { extendPart, formatSong, isPartName, lyricLines, parseParts, replacePart, splitSong, stripPartMarkers, vocalWords } from './songParts';

const SONG = ['[Strophe]', 'Wenn wir nachts', 'durch die Stadt', '', '[Hook]', 'Bauch von Wien', 'hoch und hin', '', '[Break]', 'Stille jetzt', '', '[hook]', 'Bauch von Wien', 'hoch und hin'].join('\n');

describe('song parts', () => {
  it('reads [Strophe], [Hook] and [Break], and a second hook', () => {
    expect(parseParts(SONG).map((p) => p.name)).toEqual(['Strophe', 'Hook', 'Break', 'Hook']);
    expect(parseParts(SONG)[0].lines).toEqual(['Wenn wir nachts', 'durch die Stadt']);
    expect(parseParts('[HOOK] Bauch von Wien')[0]).toEqual({ name: 'Hook', lines: ['Bauch von Wien'] });
    expect(isPartName('Break')).toBe(true);
    expect(isPartName('Verse')).toBe(false);
  });

  it('keeps a title line out of the parts and strips every marker before speaking', () => {
    expect(parseParts('[Dark Desire]\nFeel it\nBurn')).toEqual([]);
    expect(stripPartMarkers('[Dark Desire]\nFeel it\nBurn')).toBe('Feel it\nBurn');
    expect(stripPartMarkers(SONG)).toBe(['Wenn wir nachts', 'durch die Stadt', '', 'Bauch von Wien', 'hoch und hin', '', 'Stille jetzt', '', 'Bauch von Wien', 'hoch und hin'].join('\n'));
    expect(stripPartMarkers('eine Zeile\n\nzweite')).toBe('eine Zeile\n\nzweite');
    expect(vocalWords('[Hook]\nHallo', 'prompt')).toBe('Hallo');
    expect(vocalWords('[Strophe]', 'sprich das')).toBe('sprich das');
    expect(vocalWords('', '')).toBe('');
  });

  it('replaces and extends one part and leaves the others', () => {
    const replaced = replacePart(SONG, 2, ['Neue Stille', 'im Break']);
    expect(parseParts(replaced)[2]).toEqual({ name: 'Break', lines: ['Neue Stille', 'im Break'] });
    expect(parseParts(replaced).map((p) => p.name)).toEqual(['Strophe', 'Hook', 'Break', 'Hook']);
    const extended = extendPart(SONG, 0, ['[Strophe]', 'und weiter', 'durch die Nacht']);
    expect(parseParts(extended)[0].lines).toEqual(['Wenn wir nachts', 'durch die Stadt', 'und weiter', 'durch die Nacht']);
    expect(replacePart(SONG, 9, ['x', 'y'])).toBe(SONG);
    expect(extendPart('ohne Teile', 0, ['a', 'b'])).toBe('ohne Teile');
  });

  it('round-trips a song and keeps a note above the first part', () => {
    const note = `Notiz\n\n${SONG}`;
    const split = splitSong(note);
    expect(split.preamble).toEqual(['Notiz']);
    expect(formatSong(split)).toBe(['Notiz', '', '[Strophe]', 'Wenn wir nachts', 'durch die Stadt', '', '[Hook]', 'Bauch von Wien', 'hoch und hin', '', '[Break]', 'Stille jetzt', '', '[Hook]', 'Bauch von Wien', 'hoch und hin'].join('\n'));
    expect(lyricLines(['[Strophe]', 'a', '', '[Hook] b', 'c'])).toEqual(['a', 'b', 'c']);
  });
});
