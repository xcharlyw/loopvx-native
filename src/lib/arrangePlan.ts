import { FX_KINDS, isKeyWord, type ArrangeStyles, type FxHit, type Role, type Section, type SectionId } from './arranger';
import { KEYS } from './project';
import { parseBuild, sectionsForGenre, type BuildRecipe } from './trackBuild';

// An arrangement plan from a language model (Gemini, via api/arrange): the structure and the styles, chosen from a text
// like "dark 160 BPM banger with a long break and no pad". The model only answers JSON; everything it says is checked
// here, so a wrong or made-up answer can never break a project. The rule based arranger then builds the clips.

export type PlanSectionType = 'intro' | 'build' | 'drop' | 'break' | 'outro';

export interface PlanSection {
  type: PlanSectionType;
  bars: number;
  name?: string;
  mute?: Role[];
}

export interface ArrangePlan {
  sections: PlanSection[];
  bpm?: number;
  key?: string;
  styles: ArrangeStyles;
  /** Missing roles to add as new tracks. */
  addRoles: Role[];
  automation: boolean;
  /** One or two German sentences: what the model made of the text. */
  summary?: string;
  /** One-off effect sounds from the library on their own audio tracks (impact at the vocal break ...). */
  fx: FxHit[];
  /**
   * 'fx_only': the text only asks for single additions (an effect at a bar): nothing else of the project is touched.
   * 'track': a whole new tune is built (`build`): the app makes the tracks, the mix and the master itself.
   */
  scope: 'full' | 'fx_only' | 'track';
  /** For 'track': what the tune is made of (trackBuild.ts). */
  build?: BuildRecipe;
  /** What the text asked for that a plan cannot express; shown so nothing is silently dropped. */
  notes?: string[];
  /** The model that planned it (the server may fall back to a lighter one). */
  model?: string;
}

const TYPES: PlanSectionType[] = ['intro', 'build', 'drop', 'break', 'outro'];
const ROLES: Role[] = ['drums', 'bass', 'lead', 'pad', 'kickLoop', 'topLoop', 'synthLoop', 'vocal'];
const ADDABLE: Role[] = ['drums', 'lead', 'pad']; // never a bass: the user's kick samples carry the low end
const BASS = ['rumble', 'offbeat', 'reese', 'acid'] as const;
const LEAD = ['hook', 'rollarp', 'screech', 'trance', 'hypnotic', 'arp', 'prog', 'stabs', 'rave', 'schranz', 'rework'] as const;
const DRUMS = ['kit-techno', 'kit-rolling', 'kit-minimal', 'kit-schranz', 'kit-baile'] as const;

export const PLAN_LIMITS = { maxFx: 12, maxSections: 16, minBars: 8, maxBars: 64, maxTotal: 256, minBpm: 120, maxBpm: 200 };

/** Roles the section editor can mute, in the order the chips show them. */
export const SECTION_ROLES = ['kickLoop', 'topLoop', 'drums', 'bass', 'synthLoop', 'lead', 'pad', 'vocal'] as const;

export const SECTION_STEP = 8;

const LABEL: Record<PlanSectionType, string> = { intro: 'Intro', build: 'Build-up', drop: 'Drop', break: 'Break', outro: 'Outro' };

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined);

/** "f minor", "Fm", "F# min", "a moll" -> an entry of KEYS, or undefined. */
export function normalizeKey(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^\s*([a-g])\s*([#b♯♭]|sharp|flat)?\s*(m|min|minor|moll|maj|major|dur)?\s*$/i.exec(v.trim());
  if (!m) return undefined;
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let i = names.indexOf(m[1].toUpperCase());
  const acc = (m[2] ?? '').toLowerCase();
  if (acc === '#' || acc === '♯' || acc === 'sharp') i += 1;
  if (acc === 'b' || acc === '♭' || acc === 'flat') i -= 1;
  const mode = m[3] && /^(maj|major|dur)$/i.test(m[3]) ? 'major' : 'minor'; // no mode given: minor, the techno default
  const key = `${names[(i + 12) % 12]} ${mode}`;
  return KEYS.includes(key) ? key : undefined;
}

/** The effect list of a plan: `bar` comes in as the 1-based bar number shown in the ruler and goes out 0-based; unknown kinds and nonsense are dropped. */
export function parseFx(raw: unknown): FxHit[] {
  const out: FxHit[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (out.length >= PLAN_LIMITS.maxFx || !item || typeof item !== 'object') continue;
    const it = item as Record<string, unknown>;
    const kind = pick(FX_KINDS, it.kind) ?? 'other';
    const n = Number(it.bar);
    if (!Number.isFinite(n) || n < 1 || n > PLAN_LIMITS.maxTotal) continue;
    const len = Number(it.length);
    const length = Number.isFinite(len) && len > 0 ? Math.min(128, Math.max(0.25, Math.round(len * 4) / 4)) : undefined;
    const track = typeof it.track === 'string' && it.track.trim() ? it.track.trim().slice(0, 24) : undefined;
    // One word each: a model may answer "impact fx" as one entry.
    const search = Array.isArray(it.search) ? [...new Set(it.search.filter((w): w is string => typeof w === 'string').flatMap((w) => w.toLowerCase().split(/[^a-z0-9äöüß]+/)).filter((w) => w.length >= 2 && !isKeyWord(w)).map((w) => w.slice(0, 24)))].slice(0, 6) : [];
    const sample = typeof it.sample === 'string' && it.sample.trim() ? it.sample.trim().slice(0, 80) : undefined;
    const key = normalizeKey(it.key);
    out.push({ kind, bar: Math.round(n) - 1, ...(key ? { key } : {}), ...(length ? { length } : {}), ...(track ? { track } : {}), ...(search.length ? { search } : {}), ...(sample ? { sample } : {}) });
  }
  return out;
}

/** Checks and repairs a model's answer: unknown fields go, bars snap to whole phrases of 8, the total is capped. Null when nothing usable is left. */
export function parsePlan(raw: unknown): ArrangePlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.scope === 'fx_only') {
    // Only effects: no structure is needed (or wanted); without a usable effect there is nothing to do.
    const fx = parseFx(r.fx);
    if (!fx.length) return null;
    const summary = typeof r.summary === 'string' && r.summary.trim() ? r.summary.trim().slice(0, 300) : undefined;
    const notes = Array.isArray(r.notes) ? r.notes.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 6).map((x) => x.trim().slice(0, 200)) : [];
    return { scope: 'fx_only', sections: [], styles: {}, addRoles: [], automation: false, fx, ...(notes.length ? { notes } : {}), ...(summary ? { summary } : {}) };
  }
  const sections: PlanSection[] = [];
  let total = 0;
  for (const item of Array.isArray(r.sections) ? r.sections : []) {
    if (sections.length >= PLAN_LIMITS.maxSections || !item || typeof item !== 'object') continue;
    const it = item as Record<string, unknown>;
    const type = pick(TYPES, it.type);
    const n = Number(it.bars);
    if (!type || !Number.isFinite(n)) continue;
    const bars = Math.min(PLAN_LIMITS.maxBars, Math.max(PLAN_LIMITS.minBars, Math.round(n / 8) * 8), PLAN_LIMITS.maxTotal - total);
    if (bars < PLAN_LIMITS.minBars) break;
    const mute = Array.isArray(it.mute) ? [...new Set(it.mute.map((x) => pick(ROLES, x)).filter((x): x is Role => !!x))] : [];
    const name = typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 24) : undefined;
    sections.push({ type, bars, ...(name ? { name } : {}), ...(mute.length ? { mute } : {}) });
    total += bars;
  }
  const track = r.scope === 'track';
  // A tune to build always gets a structure: the genre's own template when the model's is unusable (Schranz is not the hard-techno one).
  if (track && !sections.some((sec) => sec.type === 'drop')) {
    const genre = r.build && typeof r.build === 'object' ? (r.build as { genre?: unknown }).genre : undefined;
    sections.splice(0, sections.length, ...sectionsForGenre(typeof genre === 'string' ? genre : undefined));
  }
  if (!sections.some((sec) => sec.type === 'drop')) return null; // a track without a drop is not what anyone asked for
  const bpmN = Number(r.bpm);
  const bpm = Number.isFinite(bpmN) && bpmN >= PLAN_LIMITS.minBpm && bpmN <= PLAN_LIMITS.maxBpm ? Math.round(bpmN) : undefined;
  const st = (r.styles && typeof r.styles === 'object' ? r.styles : {}) as Record<string, unknown>;
  const styles: ArrangeStyles = {};
  const bass = pick(BASS, st.bass);
  const lead = pick(LEAD, st.lead);
  const drums = pick(DRUMS, st.drums);
  if (bass) styles.bass = bass;
  if (lead) styles.lead = lead;
  if (drums) styles.drums = drums;
  const addRoles = Array.isArray(r.addRoles) ? [...new Set(r.addRoles.map((x) => pick(ADDABLE, x)).filter((x): x is Role => !!x))] : []; // the plan decides: no list, no new tracks
  const summary = typeof r.summary === 'string' && r.summary.trim() ? r.summary.trim().slice(0, 300) : undefined;
  const notes = Array.isArray(r.notes) ? r.notes.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 6).map((x) => x.trim().slice(0, 200)) : [];
  if (track) {
    // The builder makes its own tracks: only a pad may be added on top.
    return { scope: 'track', build: parseBuild(r.build), sections, bpm, key: normalizeKey(r.key), styles, addRoles: addRoles.filter((x) => x === 'pad'), automation: false, fx: parseFx(r.fx), ...(notes.length ? { notes } : {}), ...(summary ? { summary } : {}) };
  }
  return { scope: 'full', sections, bpm, key: normalizeKey(r.key), styles, addRoles, automation: false, fx: parseFx(r.fx), ...(notes.length ? { notes } : {}), ...(summary ? { summary } : {}) };
}

/** The plan's sections laid out in bars. A second drop or build plays the arranger's "2" variant (reese bass, the drop's vocal half). */
export function planSections(plan: Pick<ArrangePlan, 'sections'>): Section[] {
  const out: Section[] = [];
  const seen: Partial<Record<PlanSectionType, number>> = {};
  let at = 0;
  for (const sec of plan.sections) {
    const n = (seen[sec.type] = (seen[sec.type] ?? 0) + 1);
    const id: SectionId = sec.type === 'drop' && n > 1 ? 'drop2' : sec.type === 'build' && n > 1 ? 'build2' : sec.type;
    const total = plan.sections.filter((x) => x.type === sec.type).length;
    const label = sec.name ?? (total > 1 ? `${LABEL[sec.type]} ${n}` : LABEL[sec.type]);
    out.push({ id, label, start: at, bars: sec.bars, ...(sec.mute ? { mute: sec.mute } : {}) });
    at += sec.bars;
  }
  return out;
}

/** The laid-out sections back as a plan, so the editor can change the structure that was actually built. */
export function asPlanSections(sections: Section[]): PlanSection[] {
  return sections.map((s) => {
    const type: PlanSectionType = s.id === 'drop2' ? 'drop' : s.id === 'build2' ? 'build' : (s.id as PlanSectionType);
    return { type, bars: s.bars, ...(s.label ? { name: s.label } : {}), ...(s.mute?.length ? { mute: [...s.mute] } : {}) };
  });
}

/**
 * One section longer or shorter by 8 bars. It stays between 8 and 64, and the tune stays within the plan's total.
 * The same list comes back when the step would break that, so a tap at the end changes nothing.
 */
export function nudgeSection(sections: PlanSection[], index: number, dir: 1 | -1): PlanSection[] {
  const s = sections[index];
  if (!s) return sections;
  const bars = s.bars + dir * SECTION_STEP;
  if (bars < PLAN_LIMITS.minBars || bars > PLAN_LIMITS.maxBars) return sections;
  const total = sections.reduce((n, x) => n + x.bars, 0) - s.bars + bars;
  if (total > PLAN_LIMITS.maxTotal || total < PLAN_LIMITS.minBars) return sections;
  return sections.map((x, i) => (i === index ? { ...x, bars } : x));
}

/** Toggles one role's mute on a section. The chip list stays in `SECTION_ROLES` order; an empty mute is left off the section. */
export function toggleSectionMute(sections: PlanSection[], index: number, role: Role): PlanSection[] {
  return sections.map((s, i) => {
    if (i !== index) return s;
    const mute = new Set(s.mute ?? []);
    if (mute.has(role)) mute.delete(role);
    else mute.add(role);
    const list = SECTION_ROLES.filter((r) => mute.has(r));
    const { mute: _old, ...rest } = s;
    return list.length ? { ...rest, mute: list } : rest;
  });
}

const plainText = (v: string) => v.toLowerCase().replace(/\.[a-z0-9]{2,5}\b/g, '').replace(/[^a-z0-9äöüß]+/g, ' ').trim();

/**
 * A model likes to invent a sample name; only one the user typed counts. Everything else is found by the search words (what the
 * user asked for, e.g. "impact") in the library, so the sound is one that really matches.
 */
export function keepNamedSamples(fx: FxHit[], prompt: string): FxHit[] {
  const said = ` ${plainText(prompt)} `;
  return fx.map((hit) => {
    if (!hit.sample) return hit;
    const named = plainText(hit.sample);
    const { sample: _drop, ...rest } = hit;
    return named.length >= 3 && said.includes(` ${named} `) ? hit : rest;
  });
}

const STOP = new Set(['loope', 'loop', 'looped', 'loopen', 'bars', 'takte', 'key', 'ton', 'tonart', 'in', 'ad', 'bei', 'takt', 'auf', 'neuer', 'neue', 'neuen', 'spur', 'spuren', 'sample', 'samples', 'mit', 'dem', 'den', 'der', 'die', 'das', 'ein', 'eine', 'einen', 'und', 'oder', 'the', 'add', 'track', 'new', 'bar', 'von', 'aus', 'meinen', 'meine', 'library', 'einfügen', 'füge', 'mach', 'mache', 'bitte', 'sound', 'sounds', 'effekt', 'effect', 'audio', 'nimm', 'setze', 'lege', 'platziere', 'stelle', 'stell', 'soll', 'will', 'noch', 'nach', 'vor', 'zum', 'zur', 'für']);

/**
 * The words of the user's own sentence that really occur in sample names or folders of the library ("Impact" in "SSE Impact Shot 3"),
 * the rarest first (the most specific). These are the best search words: the user knows what the sound is called.
 */
export function userSearchWords(prompt: string, samples: { name: string; folder?: string }[]): string[] {
  const tokens = samples.map((x) => plainText(`${x.name} ${x.folder ?? ''}`).split(' '));
  const seen = new Set<string>();
  const found: { w: string; n: number; i: number }[] = [];
  plainText(prompt).split(' ').forEach((w, i) => {
    if (w.length < 3 || /^\d+/.test(w) || STOP.has(w) || isKeyWord(w) || seen.has(w)) return;
    seen.add(w);
    const n = tokens.filter((t) => t.some((x) => x === w || (w.length >= 4 && x.startsWith(w)))).length;
    if (n > 0) found.push({ w, n, i });
  });
  return found.sort((a, b) => a.n - b.n || a.i - b.i).slice(0, 3).map((e) => e.w);
}

/** Puts the user's own words in front of the model's search words, for every effect. */
export function withUserWords(fx: FxHit[], prompt: string, samples: { name: string; folder?: string }[]): FxHit[] {
  const words = userSearchWords(prompt, samples);
  if (!words.length) return fx;
  return fx.map((hit) => ({ ...hit, search: [...new Set([...words, ...(hit.search ?? [])])].slice(0, 6) }));
}

/** A key named in the user's text ("in key Fmin", "f minor", "a moll", "C#maj"), as an entry of KEYS; undefined when none. */
export function keyFromPrompt(prompt: string): string | undefined {
  const m = /(?:^|[^a-z0-9#])([a-g])\s?([#b♯♭])?\s?[- ]?(minor|moll|min|major|maj|dur|m)(?![a-z])/i.exec(prompt);
  return m ? normalizeKey(`${m[1]}${m[2] ?? ''}${m[3]}`) : undefined;
}

/** Gives every effect the key the user named, when the model did not. */
export function withPromptKey(fx: FxHit[], prompt: string): FxHit[] {
  const key = keyFromPrompt(prompt);
  return key ? fx.map((h) => ({ ...h, key: h.key ?? key })) : fx;
}
