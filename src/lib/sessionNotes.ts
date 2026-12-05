// SESSION NOTES: a production checklist saved with the project (Karl: "a note taking feature in LOOPVX, and an extra Max for Live plugin").
// Five categories with eight rows each (a checkbox and a free text), plus project info (Projekt, BPM, Tonart, Genre, Datum).
// The Max for Live device LOOPVX Session Notes (ableton/src/session-notes.js) has the same shape. Pure and tested.
import type { Project } from '../types';

export const NOTE_CATS = ['DRUMS', 'BASS', 'SYNTHS', 'VOCALS', 'FX'] as const;
export type NoteCat = (typeof NOTE_CATS)[number];
export const NOTE_ROWS = 8;
/** A task is never cut silently; this only protects the project file from a pasted novel. */
export const MAX_TASK_CHARS = 2000;

export interface NotesInfo {
  /** Empty = the project's name. */
  project: string;
  /** Empty = the project's key (TopBar). */
  key: string;
  genre: string;
  /** dd.mm.yyyy, filled in when the notes are made. */
  date: string;
}

export interface SessionNotes {
  /** [category][row] */
  tasks: string[][];
  done: boolean[][];
  info: NotesInfo;
}

/** The example labels the notes start with (all editable, "Alle Aufgaben löschen" empties them). */
export const EXAMPLE_TASKS: string[][] = [
  ['Kick', 'Clap', 'Snare', 'Closed Hat', 'Open Hat', 'Percussion', 'Ride', 'Drum Bus'],
  ['Sub', 'Rumble', 'Reese', 'Mid Bass', 'Acid', 'Bass Bus', 'Sidechain', 'Mono Check'],
  ['Lead', 'Screech', 'Stab', 'Pad', 'Arp', 'Chords', 'Pluck', 'Synth Bus'],
  ['Lead Vox', 'Hook', 'Chops', 'Adlibs', 'Harmony', 'Vocal FX', 'De-Ess', 'Vocal Bus'],
  ['Impact', 'Riser', 'Downlifter', 'Sweep', 'Crash', 'Noise', 'Reverse', 'FX Bus'],
];

const grid = <T,>(fill: (c: number, r: number) => T): T[][] => NOTE_CATS.map((_, c) => Array.from({ length: NOTE_ROWS }, (_, r) => fill(c, r)));

/** dd.mm.yyyy */
export function formatDate(now: number = Date.now()): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export const emptyInfo = (now: number = Date.now()): NotesInfo => ({ project: '', key: '', genre: '', date: formatDate(now) });

export function defaultNotes(now: number = Date.now()): SessionNotes {
  return { tasks: grid((c, r) => EXAMPLE_TASKS[c][r]), done: grid(() => false), info: emptyInfo(now) };
}

/** Whatever was stored (an older version, a hand-edited file) as valid notes: 5 x 8 cells, strings and booleans only. */
export function cleanNotes(raw: unknown, now: number = Date.now()): SessionNotes {
  const r = (raw ?? {}) as Partial<SessionNotes>;
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_TASK_CHARS) : '');
  const info = (r.info ?? {}) as Partial<NotesInfo>;
  return {
    tasks: grid((c, i) => (Array.isArray(r.tasks) && Array.isArray(r.tasks[c]) ? text(r.tasks[c][i]) : EXAMPLE_TASKS[c][i])),
    done: grid((c, i) => !!(Array.isArray(r.done) && Array.isArray(r.done[c]) && r.done[c][i] === true)),
    info: {
      project: text(info.project).slice(0, 120),
      key: text(info.key).slice(0, 40),
      genre: text(info.genre).slice(0, 60),
      date: text(info.date).slice(0, 20) || formatDate(now),
    },
  };
}

/** The project's notes, made on first use. */
export const notesOf = (project: Pick<Project, 'notes'>, now: number = Date.now()): SessionNotes => (project.notes ? cleanNotes(project.notes, now) : defaultNotes(now));

const inside = (c: number, r: number) => Number.isInteger(c) && Number.isInteger(r) && c >= 0 && c < NOTE_CATS.length && r >= 0 && r < NOTE_ROWS;

export function setTask(notes: SessionNotes, c: number, r: number, text: string): SessionNotes {
  if (!inside(c, r)) return notes;
  const value = text.slice(0, MAX_TASK_CHARS);
  if (notes.tasks[c][r] === value) return notes;
  return { ...notes, tasks: notes.tasks.map((col, i) => (i === c ? col.map((t, j) => (j === r ? value : t)) : col)) };
}

export function setDone(notes: SessionNotes, c: number, r: number, done: boolean): SessionNotes {
  if (!inside(c, r) || notes.done[c][r] === done) return notes;
  return { ...notes, done: notes.done.map((col, i) => (i === c ? col.map((d, j) => (j === r ? done : d)) : col)) };
}

export const toggleDone = (notes: SessionNotes, c: number, r: number): SessionNotes => (inside(c, r) ? setDone(notes, c, r, !notes.done[c][r]) : notes);

export function setInfo(notes: SessionNotes, field: keyof NotesInfo, text: string): SessionNotes {
  if (notes.info[field] === text) return notes;
  return { ...notes, info: { ...notes.info, [field]: text } };
}

export const clearChecks = (notes: SessionNotes): SessionNotes => ({ ...notes, done: grid(() => false) });
export const clearTasks = (notes: SessionNotes): SessionNotes => ({ ...notes, tasks: grid(() => '') });
export const resetInfo = (notes: SessionNotes, now: number = Date.now()): SessionNotes => ({ ...notes, info: emptyInfo(now) });

/** Ticked rows out of the rows that have a text ("5 / 31"): an empty row is no task. */
export function notesProgress(notes: SessionNotes): { done: number; total: number } {
  let done = 0;
  let total = 0;
  notes.tasks.forEach((col, c) =>
    col.forEach((t, r) => {
      if (!t.trim()) return;
      total++;
      if (notes.done[c][r]) done++;
    }),
  );
  return { done, total };
}

/** The notes as plain text (for Projekt-Info.txt of the Ableton export and for copying). */
export function notesText(notes: SessionNotes, project: Pick<Project, 'name' | 'bpm' | 'key'>): string {
  const lines = [`SESSION NOTES: ${notes.info.project || project.name}`, `BPM ${Math.round(project.bpm * 100) / 100} · Tonart ${notes.info.key || project.key}${notes.info.genre ? ` · ${notes.info.genre}` : ''} · ${notes.info.date}`, ''];
  NOTE_CATS.forEach((cat, c) => {
    const rows = notes.tasks[c].map((t, r) => (t.trim() ? `  [${notes.done[c][r] ? 'x' : ' '}] ${t.trim()}` : '')).filter(Boolean);
    if (rows.length) lines.push(cat, ...rows, '');
  });
  const p = notesProgress(notes);
  lines.push(`${p.done} von ${p.total} erledigt`);
  return lines.join('\n');
}
