import {
  MAX_IMPROVE_CHARS,
  MAX_IMPROVE_LINE,
  MAX_IMPROVE_LINES,
  commitImproved,
  improveLengthWarning,
  prepareTake,
  shorterVersionWarning,
  undoAfterEdit,
  undoAfterImprove,
  shownVersions,
  undoAfterDraft,
  undoDrop,
  undoRestore,
  type LyricUndo,
} from './improveText';

const none: LyricUndo = { lyrics: 'alt', snapshot: null };

describe('Vocals Original snapshot', () => {
  it('remembers the text an improvement replaced, and a second improvement keeps that snapshot', () => {
    const once = undoAfterImprove(none, 'neu');
    expect(once).toEqual({ lyrics: 'neu', snapshot: 'alt' });
    expect(undoAfterImprove(once, 'noch neuer')).toEqual({ lyrics: 'noch neuer', snapshot: 'alt' });
    expect(undoRestore(once)).toEqual({ lyrics: 'alt', snapshot: null });
  });

  it('drops the snapshot once the user edits, so Original cannot overwrite the edit', () => {
    const once = undoAfterImprove(none, 'neu');
    const edited = undoAfterEdit(once, 'neu, von Hand');
    expect(edited).toEqual({ lyrics: 'neu, von Hand', snapshot: null });
    // the chip is off: restoring does not put the stale text back
    expect(undoRestore(edited)).toEqual(edited);
  });

  it('keeps the snapshot when the field did not actually change', () => {
    const once = undoAfterImprove(none, 'neu');
    expect(undoAfterEdit(once, 'neu')).toBe(once);
  });

  it('a draft or a preset drops the snapshot, including when the letters match', () => {
    const once = undoAfterImprove(none, 'neu');
    expect(undoDrop(once, 'neu')).toEqual({ lyrics: 'neu', snapshot: null });
    const drafted = undoDrop(once, 'aus dem Songtext');
    expect(drafted.snapshot).toBeNull();
    expect(undoRestore(drafted).lyrics).toBe('aus dem Songtext');
  });

  it('an edit after a draft still has nothing older to restore', () => {
    const drafted = undoDrop(undoAfterImprove(none, 'neu'), 'Entwurf');
    const edited = undoAfterEdit(drafted, 'Entwurf!');
    expect(undoRestore(edited)).toEqual({ lyrics: 'Entwurf!', snapshot: null });
  });

  it('a song text handed to the prompt bar keeps the lyrics it replaced', () => {
    const field = undoAfterImprove(none, 'im Feld');
    const drafted = undoAfterDraft(field, 'aus dem Songtext');
    expect(drafted).toEqual({ lyrics: 'aus dem Songtext', snapshot: 'im Feld' });
    expect(undoRestore(drafted)).toEqual({ lyrics: 'im Feld', snapshot: null });
    // the same letters do not throw the older snapshot away
    expect(undoAfterDraft(field, 'im Feld')).toBe(field);
  });

  it('shows at most three improve versions', () => {
    expect(shownVersions(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c']);
    expect(shownVersions(['a'])).toEqual(['a']);
  });
});

describe('improve length', () => {
  it('fits a normal hook and warns in German past 64 lines or 3000 characters', () => {
    expect(improveLengthWarning('a\nb')).toBeNull();
    expect(improveLengthWarning('  \n  ')).toBeNull();
    const lines = Array.from({ length: MAX_IMPROVE_LINES + 1 }, (_, i) => `Zeile ${i + 1}`).join('\n');
    expect(improveLengthWarning(lines)).toMatch(/65 Zeilen \(höchstens 64\)/);
    expect(improveLengthWarning(lines)).toMatch(/Ende würde beim Verbessern verloren gehen/);
    const chars = 'ä'.repeat(MAX_IMPROVE_CHARS + 1);
    expect(improveLengthWarning(chars)).toMatch(/3001 Zeichen \(höchstens 3000\)/);
    expect(improveLengthWarning('x'.repeat(MAX_IMPROVE_CHARS))).toBeNull();
    expect(improveLengthWarning(Array.from({ length: MAX_IMPROVE_LINES }, () => 'a').join('\n'))).toBeNull();
  });

  it('does not replace a too-long song with a shorter version', () => {
    const original = `${'a'.repeat(MAX_IMPROVE_CHARS - 10)}\nENDE DES LIEDES`;
    expect(original).toContain('ENDE DES LIEDES');
    const refused = commitImproved(original, ['nur der Anfang', 'zweite Zeile']);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.warning).toMatch(/Text zu lang/);
      expect(refused.warning).toMatch(/ENDE|Zeichen/);
    }
    // the caller keeps `original`; the result must not be the short version
    expect(refused).not.toMatchObject({ text: 'nur der Anfang\nzweite Zeile' });
  });

  it('refuses a version that is only the old 64-line or 160-character head', () => {
    const song = Array.from({ length: 70 }, (_, i) => `Zeile ${i + 1}`).join('\n');
    const head = Array.from({ length: MAX_IMPROVE_LINES }, (_, i) => `Zeile ${i + 1} neu`);
    const cutLines = commitImproved(song, head);
    expect(cutLines.ok).toBe(false);
    if (!cutLines.ok) expect(cutLines.warning).toMatch(/Ende/);

    const longLine = 'W'.repeat(MAX_IMPROVE_LINE + 40);
    const sliced = commitImproved(`kurz\n${longLine}`, ['kurz', longLine.slice(0, MAX_IMPROVE_LINE)]);
    expect(sliced.ok).toBe(false);
  });

  it('applies a full version of a text that fits, including a line longer than 160 characters', () => {
    const line = 'W'.repeat(MAX_IMPROVE_LINE + 20);
    const applied = commitImproved(`kurz\n${line}`, ['Kurz', line]);
    expect(applied).toEqual({ ok: true, text: `Kurz\n${line}` });
  });
});

describe('shorter version needs a confirm', () => {
  const four = 'a\nb\nc\nd';

  it('warns in German when the version keeps under 75% of the lines, and does not replace until confirmed', () => {
    const warning = shorterVersionWarning(four, ['A', 'B']);
    expect(warning).toMatch(/2 von 4 Zeilen/);
    expect(warning).toMatch(/Ende fehlt vielleicht/);
    expect(warning).toMatch(/Trotzdem übernehmen/);
    const held = prepareTake(four, ['A', 'B']);
    expect(held).toMatchObject({ ok: false, confirm: true });
    if (!held.ok) expect(held.warning).toBe(warning);
    expect(prepareTake(four, ['A', 'B'], true)).toEqual({ ok: true, text: 'A\nB' });
  });

  it('lets a small tighten and a full-length rewrite through without a confirm', () => {
    expect(shorterVersionWarning(four, ['A', 'B', 'C'])).toBeNull();
    expect(prepareTake(four, ['A', 'B', 'C'])).toEqual({ ok: true, text: 'A\nB\nC' });
    const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    expect(shorterVersionWarning(eight.join('\n'), eight.slice(0, 6).map((l) => l.toUpperCase()))).toBeNull();
    expect(prepareTake(eight.join('\n'), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])).toEqual({ ok: true, text: 'A\nB\nC\nD\nE\nF\nG\nH' });
  });

  it('warns when a section is gone, even if most lines are still there', () => {
    const src = ['Strophe eins', 'Strophe zwei', 'Strophe drei', 'Strophe vier', '', 'Hook eins', 'Hook zwei', 'Hook drei', 'Hook vier'].join('\n');
    const kept = ['Strophe eins', 'Strophe zwei', 'Strophe drei', 'Hook eins', 'Hook zwei', 'Hook drei'];
    const warning = shorterVersionWarning(src, kept);
    expect(warning).toMatch(/6 von 8 Zeilen, 1 von 2 Teilen/);
    expect(prepareTake(src, kept).ok).toBe(false);
    expect(prepareTake(src, ['S1', 'S2', 'S3', 'S4', '', 'H1', 'H2', 'H3', 'H4']).ok).toBe(true);
  });

  it('a too-long song is still a hard refusal, not a confirm', () => {
    const song = Array.from({ length: 70 }, (_, i) => `Zeile ${i + 1}`).join('\n');
    const held = prepareTake(song, ['nur', 'der Anfang']);
    expect(held).toMatchObject({ ok: false, confirm: false });
    if (!held.ok) expect(held.warning).toMatch(/Text zu lang/);
  });
});
