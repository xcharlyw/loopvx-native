import { EXAMPLE_TASKS, MAX_TASK_CHARS, NOTE_CATS, NOTE_ROWS, cleanNotes, clearChecks, clearTasks, defaultNotes, formatDate, notesOf, notesProgress, notesText, resetInfo, setDone, setInfo, setTask, toggleDone } from './sessionNotes';

const NOW = new Date(2026, 11, 5, 12).getTime();

describe('session notes', () => {
  it('has five categories of eight rows: 40 tasks and 40 checkboxes', () => {
    const n = defaultNotes(NOW);
    expect(NOTE_CATS).toEqual(['DRUMS', 'BASS', 'SYNTHS', 'VOCALS', 'FX']);
    expect(n.tasks).toHaveLength(5);
    expect(n.tasks.every((c) => c.length === NOTE_ROWS)).toBe(true);
    expect(n.done.flat()).toHaveLength(40);
    expect(n.tasks[0].slice(0, 3)).toEqual(['Kick', 'Clap', 'Snare']);
    expect(EXAMPLE_TASKS.every((c) => c.length === NOTE_ROWS)).toBe(true);
    expect(n.info.date).toBe('05.12.2026');
    expect(formatDate(NOW)).toBe('05.12.2026');
  });

  it('edits one task or one checkbox at a time and never touches the rest', () => {
    const n = defaultNotes(NOW);
    const a = setTask(n, 1, 2, 'Reese 150 Hz');
    expect(a.tasks[1][2]).toBe('Reese 150 Hz');
    expect(a.tasks[1][1]).toBe(n.tasks[1][1]);
    expect(a.tasks[0]).toBe(n.tasks[0]); // untouched columns keep their identity
    const b = toggleDone(a, 3, 7);
    expect(b.done[3][7]).toBe(true);
    expect(b.done.flat().filter(Boolean)).toHaveLength(1);
    expect(setDone(b, 3, 7, true)).toBe(b);
    expect(setTask(n, 5, 0, 'x')).toBe(n);
    expect(setTask(n, 0, 8, 'x')).toBe(n);
    expect(toggleDone(n, -1, 0)).toBe(n);
  });

  it('keeps a long task whole (only a 2000 character guard)', () => {
    const long = 'Sub Bass: low cut 30 Hz, sidechain to kick, saturate, check mono below 120 Hz and again on the club system';
    expect(setTask(defaultNotes(NOW), 1, 0, long).tasks[1][0]).toBe(long);
    expect(setTask(defaultNotes(NOW), 1, 0, 'x'.repeat(5000)).tasks[1][0]).toHaveLength(MAX_TASK_CHARS);
  });

  it('counts only rows that have a text', () => {
    let n = defaultNotes(NOW);
    expect(notesProgress(n)).toEqual({ done: 0, total: 40 });
    n = toggleDone(toggleDone(n, 0, 0), 4, 7);
    n = setTask(n, 0, 7, '   ');
    expect(notesProgress(n)).toEqual({ done: 2, total: 39 });
  });

  it('resets in three separate steps', () => {
    let n = toggleDone(setInfo(defaultNotes(NOW), 'genre', 'Schranz'), 0, 1);
    expect(clearChecks(n).done.flat().some(Boolean)).toBe(false);
    expect(clearChecks(n).tasks).toBe(n.tasks);
    expect(clearTasks(n).tasks.flat().every((t) => t === '')).toBe(true);
    expect(clearTasks(n).done[0][1]).toBe(true);
    n = setInfo(setInfo(n, 'project', 'Afterglow'), 'key', 'F minor');
    const r = resetInfo(n, NOW);
    expect(r.info).toEqual({ project: '', key: '', genre: '', date: '05.12.2026' });
    expect(r.tasks).toBe(n.tasks);
  });

  it('repairs whatever was stored', () => {
    const c = cleanNotes({ tasks: [['a', 5, null], 'x'], done: [[true, 'yes', 1]], info: { genre: 3, key: 'Am' } }, NOW);
    expect(c.tasks[0].slice(0, 3)).toEqual(['a', '', '']);
    expect(c.tasks[1][0]).toBe(EXAMPLE_TASKS[1][0]); // a broken column falls back to the examples
    expect(c.done[0].slice(0, 3)).toEqual([true, false, false]);
    expect(c.info).toEqual({ project: '', key: 'Am', genre: '', date: '05.12.2026' });
    expect(cleanNotes(undefined, NOW)).toEqual(defaultNotes(NOW));
    expect(notesOf({}, NOW)).toEqual(defaultNotes(NOW));
    const stored = toggleDone(defaultNotes(NOW), 2, 2);
    expect(notesOf({ notes: stored }, NOW)).toEqual(stored);
  });

  it('writes the notes as text for Projekt-Info.txt', () => {
    let n = clearTasks(defaultNotes(NOW));
    n = setTask(setTask(n, 0, 0, 'Kick'), 4, 0, 'Impact');
    n = toggleDone(n, 0, 0);
    const t = notesText(n, { name: 'Afterglow', bpm: 155, key: 'F minor' });
    expect(t).toContain('SESSION NOTES: Afterglow');
    expect(t).toContain('BPM 155 · Tonart F minor · 05.12.2026');
    expect(t).toContain('DRUMS\n  [x] Kick');
    expect(t).toContain('FX\n  [ ] Impact');
    expect(t).not.toContain('BASS');
    expect(t).toContain('1 von 2 erledigt');
  });
});
