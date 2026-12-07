import { MAX_TASK_CHARS, NOTE_CATS, NOTE_ROWS, cleanNotes, clearTasks, defaultNotes, formatDate, notesOf, notesText, resetInfo, setInfo, setTask } from './sessionNotes';

const NOW = new Date(2026, 11, 5, 12).getTime();

describe('session notes', () => {
  it('has five categories of eight rows and starts empty', () => {
    const n = defaultNotes(NOW);
    expect(NOTE_CATS).toEqual(['DRUMS', 'BASS', 'SYNTHS', 'VOCALS', 'FX']);
    expect(n.tasks).toHaveLength(5);
    expect(n.tasks.every((c) => c.length === NOTE_ROWS)).toBe(true);
    expect(n.tasks.flat().every((t) => t === '')).toBe(true); // no example texts
    expect(n.done.flat()).toHaveLength(40); // the saved shape keeps its flags
    expect(n.info.date).toBe('05.12.2026');
    expect(formatDate(NOW)).toBe('05.12.2026');
  });

  it('edits one task at a time and never touches the rest', () => {
    const n = defaultNotes(NOW);
    const a = setTask(n, 1, 2, 'Reese 150 Hz');
    expect(a.tasks[1][2]).toBe('Reese 150 Hz');
    expect(a.tasks[1][1]).toBe(n.tasks[1][1]);
    expect(a.tasks[0]).toBe(n.tasks[0]); // untouched columns keep their identity
    expect(setTask(a, 1, 2, 'Reese 150 Hz')).toBe(a);
    expect(setTask(n, 5, 0, 'x')).toBe(n);
    expect(setTask(n, 0, 8, 'x')).toBe(n);
  });

  it('keeps a long task whole (only a 2000 character guard)', () => {
    const long = 'Sub Bass: low cut 30 Hz, sidechain to kick, saturate, check mono below 120 Hz and again on the club system';
    expect(setTask(defaultNotes(NOW), 1, 0, long).tasks[1][0]).toBe(long);
    expect(setTask(defaultNotes(NOW), 1, 0, 'x'.repeat(5000)).tasks[1][0]).toHaveLength(MAX_TASK_CHARS);
  });

  it('resets tasks and info separately', () => {
    let n = setTask(setInfo(defaultNotes(NOW), 'genre', 'Schranz'), 0, 1, 'Clap');
    expect(clearTasks(n).tasks.flat().every((t) => t === '')).toBe(true);
    expect(clearTasks(n).info).toBe(n.info);
    n = setInfo(setInfo(n, 'project', 'Afterglow'), 'key', 'F minor');
    const r = resetInfo(n, NOW);
    expect(r.info).toEqual({ project: '', key: '', genre: '', date: '05.12.2026' });
    expect(r.tasks).toBe(n.tasks);
  });

  it('repairs whatever was stored', () => {
    const c = cleanNotes({ tasks: [['a', 5, null], 'x'], done: [[true, 'yes', 1]], info: { genre: 3, key: 'Am' } }, NOW);
    expect(c.tasks[0].slice(0, 3)).toEqual(['a', '', '']);
    expect(c.tasks[1].every((t) => t === '')).toBe(true); // a broken column is empty
    expect(c.info).toEqual({ project: '', key: 'Am', genre: '', date: '05.12.2026' });
    expect(cleanNotes(undefined, NOW)).toEqual(defaultNotes(NOW));
    expect(notesOf({}, NOW)).toEqual(defaultNotes(NOW));
    const stored = setTask(defaultNotes(NOW), 2, 2, 'Screech');
    expect(notesOf({ notes: stored }, NOW)).toEqual(stored);
  });

  it('writes the notes as numbered text for Projekt-Info.txt', () => {
    let n = defaultNotes(NOW);
    n = setTask(setTask(setTask(n, 0, 0, 'Kick'), 0, 3, 'Open Hat'), 4, 0, 'Impact');
    const t = notesText(n, { name: 'Afterglow', bpm: 155, key: 'F minor' });
    expect(t).toContain('SESSION NOTES: Afterglow');
    expect(t).toContain('BPM 155 · Key F minor · 05.12.2026');
    expect(t).toContain('DRUMS\n  1. Kick\n  4. Open Hat');
    expect(t).toContain('FX\n  1. Impact');
    expect(t).not.toContain('BASS');
    expect(t).not.toContain('[');
  });
});
