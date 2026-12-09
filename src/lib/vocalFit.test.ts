import { vocalFit, linesThatFit, lyricLineCount, fitBpm } from './vocalFit';

describe('vocalFit', () => {
  it('fits about one line per bar, and says so for 8 bars at 155 BPM', () => {
    expect(linesThatFit(8, 155)).toBe(8);
    expect(linesThatFit(8, 150)).toBe(8);
    const fit = vocalFit('eins\nzwei\ndrei\nvier\nfunf\nsechs\nsieben\nacht', 8, 155);
    expect(fit.fit).toBe(8);
    expect(fit.lines).toBe(8);
    expect(fit.hint).toBe('≈ 8 Zeilen passen in 8 Takte bei 155 BPM');
    expect(fit.tooLong).toBe(false);
    expect(fit.warning).toBeNull();
  });

  it('warns when the lyrics are longer than the bars can hold', () => {
    const text = Array.from({ length: 9 }, (_, i) => `Zeile ${i + 1}`).join('\n');
    const fit = vocalFit(text, 8, 155);
    expect(fit.tooLong).toBe(true);
    expect(fit.warning).toBe('9 Zeilen sind zu lang für 8 Takte (etwa 8 passen).');
  });

  it('ignores blank lines and an empty field', () => {
    expect(lyricLineCount('\n  \nNur eine\n')).toBe(1);
    const fit = vocalFit('', 8, 155);
    expect(fit.lines).toBe(0);
    expect(fit.tooLong).toBe(false);
    expect(fit.hint).toMatch(/^≈ 8 Zeilen passen/);
  });

  it('fits fewer lines when the tempo is faster, and speaks of one bar in the singular', () => {
    expect(linesThatFit(8, 180)).toBe(7);
    expect(vocalFit('eine', 1, 150).hint).toBe('≈ 1 Zeile passt in 1 Takt bei 150 BPM');
  });

  it('turns a duration into the tempo stretchClipToBars expects', () => {
    expect(fitBpm(8, 10)).toBe(192);
    expect(fitBpm(0, 10)).toBe(0);
  });
});
