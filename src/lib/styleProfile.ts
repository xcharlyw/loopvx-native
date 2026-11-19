import type { Note } from '../types';
import type { ScaleName } from './melody';
import { STEP, degreeOf, degreeToPitch, tidy } from './noteTools';
import { seededRandom } from './patterns';

// The "brain" (pure part): Gemini listens to the user's own favourite tunes (api/style.ts) and describes each one: genre, tempo, key,
// the lead's rhythm and contour, the groove, the vocal, the structure. The app keeps those descriptions as a style profile and also
// learns from the user's choices (every MIDI idea he keeps adds its rhythm and contour). The profile steers the piano roll ("Mein
// Stil" ideas), the AI arrangement and the lyric ideas. Only statistics and descriptions are kept: no audio, no melodies copied note
// for note (a learned riff combines a rhythm of one tune with a contour of another and the project's key).

export type LeadType = 'riff' | 'screech' | 'stab' | 'arp' | 'hoover' | 'pad' | 'acid' | 'none';
export type Delivery = 'chant' | 'shout' | 'spoken' | 'rap' | 'sung' | 'none';
export type Register = 'low' | 'mid' | 'high';

export const LEAD_TYPES: LeadType[] = ['riff', 'screech', 'stab', 'arp', 'hoover', 'pad', 'acid', 'none'];
const DELIVERIES: Delivery[] = ['chant', 'shout', 'spoken', 'rap', 'sung', 'none'];

/** What Gemini heard in one tune. Masks are one bar of 16 steps, "x" = a hit. */
export interface StyleTrack {
  sampleId: string;
  name: string;
  genre: string;
  bpm?: number;
  key?: string;
  energy: number;
  kick: string;
  lead: { type: LeadType; rhythm: string; contour: number[]; register: Register; sound: string };
  groove: { hats: string; clap: string; perc: string };
  vocal: { delivery: Delivery; style: string; words: string };
  arrangement: { introBars: number; breakBars: number; dropBars: number };
  summary: string;
}

/** A MIDI idea the user kept in the piano roll. */
export interface KeptIdea {
  rhythm: string;
  contour: number[];
  at: number;
}

export interface StyleProfile {
  tracks: StyleTrack[];
  kept: KeptIdea[];
}

export const EMPTY_PROFILE: StyleProfile = { tracks: [], kept: [] };
export const MAX_TRACKS = 40;
export const MAX_KEPT = 48;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
};
const pick = <T extends string>(v: unknown, ok: readonly T[], fallback: T): T => {
  const s = typeof v === 'string' ? v.toLowerCase().trim() : '';
  return (ok as readonly string[]).includes(s) ? (s as T) : fallback;
};

/** A 16-step bar as "x" and "."; anything hit-like ("x", "X", "1", "*") counts, other lengths are cut or padded. */
export function cleanMask(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\s|\|/g, '') : '';
  let out = '';
  for (let i = 0; i < 16; i++) out += /[xX1*#o]/.test(s[i] ?? '') ? 'x' : '.';
  return out;
}

export const maskHits = (mask: string) => [...mask].flatMap((c, i) => (c === 'x' ? [i] : []));

/** Gemini's answer for one tune, checked field by field; null when it is not an analysis at all. */
export function parseStyleTrack(answer: unknown, sampleId: string, name: string): StyleTrack | null {
  const a = answer as Record<string, unknown> | null;
  if (!a || typeof a !== 'object') return null;
  const lead = (a.lead ?? {}) as Record<string, unknown>;
  const groove = (a.groove ?? {}) as Record<string, unknown>;
  const vocal = (a.vocal ?? {}) as Record<string, unknown>;
  const arr = (a.arrangement ?? {}) as Record<string, unknown>;
  const genre = str(a.genre, 40);
  const summary = str(a.summary, 400);
  if (!genre && !summary) return null;
  const contour = (Array.isArray(lead.contour) ? lead.contour : [])
    .map((d) => num(d, -7, 14))
    .filter((d): d is number => d !== undefined)
    .map(Math.round)
    .slice(0, 8);
  const type = pick(lead.type, LEAD_TYPES, 'riff');
  const bars = (v: unknown) => Math.round(num(v, 0, 128) ?? 0);
  return {
    sampleId,
    name: name.slice(0, 80),
    genre: genre || 'unknown',
    bpm: num(a.bpm, 60, 220),
    key: str(a.key, 16) || undefined,
    energy: Math.round(num(a.energy, 1, 10) ?? 5),
    kick: str(a.kick, 120),
    lead: { type, rhythm: cleanMask(lead.rhythm), contour, register: pick(lead.register, ['low', 'mid', 'high'] as const, 'mid'), sound: str(lead.sound, 120) },
    groove: { hats: cleanMask(groove.hats), clap: cleanMask(groove.clap), perc: cleanMask(groove.perc) },
    vocal: { delivery: pick(vocal.delivery, DELIVERIES, 'none'), style: str(vocal.style, 200), words: str(vocal.words, 120) },
    arrangement: { introBars: bars(arr.introBars), breakBars: bars(arr.breakBars), dropBars: bars(arr.dropBars) },
    summary,
  };
}

/** Adds (or replaces, same sample) an analysed tune; the newest first, at most MAX_TRACKS. */
export function withTrack(p: StyleProfile, t: StyleTrack): StyleProfile {
  return { ...p, tracks: [t, ...p.tracks.filter((x) => x.sampleId !== t.sampleId)].slice(0, MAX_TRACKS) };
}

export const withoutTrack = (p: StyleProfile, sampleId: string): StyleProfile => ({ ...p, tracks: p.tracks.filter((x) => x.sampleId !== sampleId) });

/** A stored profile read back defensively (older or broken kv values). */
export function cleanProfile(v: unknown): StyleProfile {
  const p = v as Partial<StyleProfile> | null;
  if (!p || typeof p !== 'object') return EMPTY_PROFILE;
  const tracks = (Array.isArray(p.tracks) ? p.tracks : []).filter((t): t is StyleTrack => !!t && typeof t === 'object' && typeof t.sampleId === 'string' && !!t.lead).slice(0, MAX_TRACKS);
  const kept = (Array.isArray(p.kept) ? p.kept : [])
    .filter((k): k is KeptIdea => !!k && typeof k.rhythm === 'string' && Array.isArray(k.contour))
    .map((k) => ({ rhythm: cleanMask(k.rhythm), contour: k.contour.filter((d) => typeof d === 'number').slice(0, 8), at: Number(k.at) || 0 }))
    .slice(0, MAX_KEPT);
  return { tracks, kept };
}

/** Rhythm (first bar that has notes) and contour (scale degrees of the first hits, relative to the root) of a clip. */
export function riffFeatures(notes: Note[], root: number, scale: ScaleName): KeptIdea | null {
  if (!notes.length) return null;
  const firstBar = Math.floor(Math.min(...notes.map((n) => n.start)) + 1e-9);
  const inBar = notes.filter((n) => n.start >= firstBar - 1e-9 && n.start < firstBar + 1 - 1e-9).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const steps = new Map<number, Note>();
  for (const n of inBar) {
    const s = Math.round((n.start - firstBar) / STEP);
    if (s >= 0 && s < 16 && !steps.has(s)) steps.set(s, n); // the lowest note of a chord
  }
  if (steps.size < 2) return null;
  const rhythm = Array.from({ length: 16 }, (_, i) => (steps.has(i) ? 'x' : '.')).join('');
  const hits = [...steps.values()];
  const lowest = Math.min(...hits.map((n) => n.pitch));
  // Degrees relative to the root in the octave of the lowest hit, so a riff an octave up has the same contour.
  const base = lowest - ((((lowest - root) % 12) + 12) % 12);
  const contour = hits.slice(0, 8).map((n) => Math.max(-7, Math.min(14, degreeOf(n.pitch, base, scale))));
  return { rhythm, contour, at: 0 };
}

/** Learns from a kept idea: the newest first, a repeat of the same rhythm and contour only once. */
export function learnKept(p: StyleProfile, idea: KeptIdea, at = Date.now()): StyleProfile {
  const same = (k: KeptIdea) => k.rhythm === idea.rhythm && k.contour.join() === idea.contour.join();
  return { ...p, kept: [{ ...idea, at }, ...p.kept.filter((k) => !same(k))].slice(0, MAX_KEPT) };
}

const counts = <T extends string>(xs: T[]) => {
  const m = new Map<T, number>();
  for (const x of xs) if (x) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export interface StyleSummary {
  tunes: number;
  kept: number;
  genres: string[];
  bpm?: number;
  keys: string[];
  leads: LeadType[];
  deliveries: Delivery[];
  /** Share of tunes with a hit on each of the 16 steps of the lead rhythm. */
  leadSteps: number[];
  introBars?: number;
  breakBars?: number;
  dropBars?: number;
}

export function summarize(p: StyleProfile): StyleSummary {
  const t = p.tracks;
  const leadSteps = Array.from({ length: 16 }, (_, i) => (t.length ? t.filter((x) => x.lead.rhythm[i] === 'x').length / t.length : 0));
  const avgBars = (f: (x: StyleTrack) => number) => {
    const xs = t.map(f).filter((n) => n > 0);
    return xs.length ? Math.round((median(xs) ?? 0) / 4) * 4 || undefined : undefined;
  };
  return {
    tunes: t.length,
    kept: p.kept.length,
    genres: counts(t.map((x) => x.genre.toLowerCase())).slice(0, 3).map(([g]) => g),
    bpm: median(t.map((x) => x.bpm).filter((b): b is number => !!b)),
    keys: counts(t.map((x) => x.key ?? '')).slice(0, 3).map(([k]) => k),
    leads: counts(t.map((x) => x.lead.type).filter((x) => x !== 'none')).slice(0, 3).map(([l]) => l),
    deliveries: counts(t.map((x) => x.vocal.delivery).filter((x) => x !== 'none')).slice(0, 2).map(([d]) => d),
    leadSteps,
    introBars: avgBars((x) => x.arrangement.introBars),
    breakBars: avgBars((x) => x.arrangement.breakBars),
    dropBars: avgBars((x) => x.arrangement.dropBars),
  };
}

export const LEAD_LABEL: Record<LeadType, string> = { riff: 'Riff', screech: 'Screech', stab: 'Stabs', arp: 'Arp', hoover: 'Hoover', pad: 'Flächen', acid: 'Acid', none: 'kein Lead' };
export const DELIVERY_LABEL: Record<Delivery, string> = { chant: 'Chant', shout: 'Shouts', spoken: 'gesprochen', rap: 'Rap', sung: 'gesungen', none: 'keine' };

/** One German line for the panel. */
export function summaryText(p: StyleProfile): string {
  const s = summarize(p);
  if (!s.tunes && !s.kept) return 'Noch nichts gelernt.';
  const parts = [
    s.tunes ? `${s.tunes} Tune${s.tunes === 1 ? '' : 's'}` : '',
    s.kept ? `${s.kept} behaltene Idee${s.kept === 1 ? '' : 'n'}` : '',
    s.genres.length ? s.genres.join(' / ') : '',
    s.bpm ? `${Math.round(s.bpm)} BPM` : '',
    s.leads.length ? `Lead: ${s.leads.map((l) => LEAD_LABEL[l]).join(', ')}` : '',
    s.deliveries.length ? `Vocals: ${s.deliveries.map((d) => DELIVERY_LABEL[d]).join(', ')}` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

const clean = (v: string, max: number) => v.replace(/["\n]/g, ' ').slice(0, max);

/** The learned style for a Gemini prompt (arrangement and track building): what the user's own favourite tunes have in common. */
export function profileText(p: StyleProfile): string {
  const s = summarize(p);
  if (!s.tunes) return '';
  const rhythm = s.leadSteps.map((v) => (v >= 0.5 ? 'x' : v >= 0.25 ? 'o' : '.')).join('');
  const lines = [
    `LEARNED STYLE of the user's own favourite tunes (${s.tunes} analysed by listening; follow it unless the request says otherwise):`,
    `genres ${s.genres.join(', ') || '?'}; tempo ${s.bpm ? Math.round(s.bpm) : '?'} BPM; keys ${s.keys.join(', ') || '?'}.`,
    `leads mostly ${s.leads.join(', ') || '?'}; typical lead rhythm per bar (x often, o sometimes) ${rhythm}.`,
    s.deliveries.length ? `vocals: ${s.deliveries.join(', ')}.` : 'vocals: mostly none.',
    s.introBars || s.breakBars || s.dropBars ? `structure: intro about ${s.introBars ?? '?'} bars, breaks about ${s.breakBars ?? '?'} bars, drops about ${s.dropBars ?? '?'} bars.` : '',
    ...p.tracks.slice(0, 6).map((t) => `- ${clean(t.genre, 30)}, ${clean(t.lead.type, 10)} lead (${clean(t.lead.sound, 80)}), kick ${clean(t.kick, 80)}`),
  ];
  return lines.filter(Boolean).join('\n').slice(0, 1800);
}

/** The vocal side of the learned style (lyric ideas): how the vocals of the user's tunes are delivered. */
export function vocalStyleText(p: StyleProfile): string {
  const voc = p.tracks.filter((t) => t.vocal.delivery !== 'none').slice(0, 6);
  if (!voc.length) return '';
  return [
    `LEARNED VOCAL STYLE of the user's favourite tunes (described, never copy words from them):`,
    ...voc.map((t) => `- ${t.vocal.delivery}: ${clean(t.vocal.style, 160)}${t.vocal.words ? ` (kind of words: ${clean(t.vocal.words, 100)})` : ''}`),
  ].join('\n').slice(0, 1200);
}

const REGISTER_BASE: Record<Register, number> = { low: 36, mid: 48, high: 60 };

interface Source {
  rhythm: string;
  contour: number[];
  type: LeadType;
  register: Register;
}

/** Rhythms and contours to draw from: kept ideas count twice (the user's own choices), tunes once; empty masks are skipped. */
function sources(p: StyleProfile): Source[] {
  const fromKept = p.kept.filter((k) => maskHits(k.rhythm).length >= 2).map((k) => ({ rhythm: k.rhythm, contour: k.contour, type: 'riff' as LeadType, register: 'mid' as Register }));
  const fromTunes = p.tracks.filter((t) => t.lead.type !== 'none' && t.lead.type !== 'pad' && maskHits(t.lead.rhythm).length >= 1).map((t) => ({ ...t.lead }));
  return [...fromKept, ...fromKept, ...fromTunes];
}

export const canGenerate = (p: StyleProfile) => sources(p).length > 0;

/**
 * A riff in the learned style: the rhythm of one source and the contour of another (seeded), in the project's key and scale. Bars 1 and 2
 * play it, bar 3 moves its last hit a scale step, bar 4 ends on the root an octave lower (like the user's riffs); the 4-bar phrase repeats.
 * A screech holds each hit until the next one.
 */
export function learnedRiff(p: StyleProfile, o: { root: number; scale: ScaleName; bars: number; seed: number }): Note[] {
  const list = sources(p);
  if (!list.length) return [];
  const rand = seededRandom(o.seed);
  const a = list[Math.floor(rand() * list.length)];
  const b = list[Math.floor(rand() * list.length)];
  const hits = maskHits(a.rhythm);
  const contour = (b.contour.length ? b.contour : a.contour.length ? a.contour : [0]).slice();
  const base = REGISTER_BASE[a.register] + (o.root % 12) - (o.root % 12 > 6 ? 12 : 0);
  const hold = a.type === 'screech' || a.type === 'hoover';
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const phraseBar = bar % 4;
    hits.forEach((step, i) => {
      let degree = contour[i % contour.length];
      if (phraseBar === 2 && i === hits.length - 1) degree += rand() < 0.5 ? 1 : -1;
      let pitch = degreeToPitch(degree, base, o.scale);
      if (phraseBar === 3 && i === hits.length - 1) pitch = degreeToPitch(0, base - 12, o.scale);
      const next = i + 1 < hits.length ? hits[i + 1] : 16 + (hits[0] ?? 0);
      const len = hold ? (next - step) * STEP : Math.min(2, next - step) * STEP;
      out.push({ pitch, start: bar + step * STEP, length: Math.max(STEP / 2, len - STEP * 0.1), velocity: step % 4 === 0 ? 0.95 : step % 2 ? 0.8 : 0.88 });
    });
  }
  return tidy(out, o.bars);
}
