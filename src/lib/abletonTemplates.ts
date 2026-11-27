import type { Role } from './arranger';
import type { PlanSection, PlanSectionType } from './arrangePlan';
import { supabase } from './supabase';

// The Aufbau-Vorlagen of the LOOPVX Bridge (Ableton), kept in Supabase (ableton_templates, supabase/plugin.sql) by the Bridge, read here
// so "Track bauen" can build a tune in the same shape: the template's sections, and in each section only the roles that played there.

export interface TemplateTrack {
  name: string;
  role: string | null;
  midi?: boolean;
  /** Bars the track plays: [start, length], from the template's first bar. */
  ranges: [number, number][];
}

export interface AbletonTemplate {
  name: string;
  bars: number;
  bpm?: number | null;
  key?: string | null;
  sections: { name: string; type: string; start: number; bars: number }[];
  tracks: TemplateTrack[];
  savedAt?: string | null;
}

const TYPES: PlanSectionType[] = ['intro', 'build', 'drop', 'break', 'outro'];
const ROLES: Role[] = ['drums', 'bass', 'lead', 'pad', 'kickLoop', 'topLoop', 'synthLoop', 'vocal', 'layer'];

function covered(ranges: [number, number][], start: number, bars: number): number {
  let n = 0;
  for (const [a, len] of ranges) n += Math.max(0, Math.min(start + bars, a + len) - Math.max(start, a));
  return n;
}

/**
 * The template's shape as plan sections: its sections in order with their bars, and as `mute` every role the template has tracks for
 * that play in less than half of the section. Roles the template has no track for are left to the arranger.
 */
export function templatePlanSections(tpl: AbletonTemplate): PlanSection[] {
  const roles = ROLES.filter((r) => tpl.tracks.some((t) => t.role === r));
  return tpl.sections
    .filter((s) => s.bars > 0)
    .map((s) => {
      const mute = roles.filter((r) => !tpl.tracks.some((t) => t.role === r && covered(t.ranges, s.start, s.bars) * 2 >= s.bars));
      const type = (TYPES.includes(s.type as PlanSectionType) ? s.type : 'drop') as PlanSectionType;
      return { type, bars: s.bars, ...(s.name ? { name: s.name.slice(0, 24) } : {}), ...(mute.length ? { mute } : {}) };
    });
}

/** A template is usable when it has sections and a drop. */
export function usableTemplate(raw: unknown): raw is AbletonTemplate {
  const t = raw as AbletonTemplate;
  return !!t && typeof t.name === 'string' && Array.isArray(t.sections) && Array.isArray(t.tracks) && t.sections.some((s) => s.type === 'drop' && s.bars > 0);
}

/** The signed-in user's templates from the Bridge, newest first. */
export async function loadAbletonTemplates(): Promise<AbletonTemplate[]> {
  const { data, error } = await supabase().from('ableton_templates').select('data, updated_at').order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: { data: unknown }) => r.data).filter(usableTemplate);
}
