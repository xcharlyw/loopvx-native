import { categoryHint, typeHint } from '../audio/category';
import type { Sample, SampleCategory, SampleType } from '../types';
import { sampleTypeOf } from './sampleType';
import { isMaterial } from './kit';

// "Library neu einsortieren" (Karl: the old library should be labelled by the new rules too). Pure, tested. Only samples whose category
// came from their name are touched: not stems, renders, takes or generated vocals (`isMaterial`), and never a category the user set by
// hand (`Sample.categorySet`). The result is a plan the user checks before anything changes.

export interface ResortChange {
  sample: Sample;
  from: SampleCategory;
  to: SampleCategory;
  /** The fine library type before and after (Kick, Bass, Snares, Schranz …), what the browser's chips show; undefined = "Sonstiges". */
  fromType?: SampleType;
  toType?: SampleType;
}

/** The rules before whole-word matching, kept to tell a label that came from a text fragment ("Stops" = top) from one that came from elsewhere. */
function legacyCategory(name: string, folder = ''): SampleCategory {
  const s = `${folder}/${name}`.toLowerCase();
  if (/vocal|vox|acapella|a_cappella|hook|phrase|lyric/.test(s)) return 'vocal';
  if (/no[_\s-]?kick|top[_\s-]?loop|tops?\b|_top_|hat|hihat|perc|ride|shaker|cymbal|clap/.test(s)) return 'top';
  if (/kick|rumble/.test(s)) return 'kick';
  if (/synth|lead|pluck|arp|screech|acid|stab|pad|chord|hoover|reese|bass|melod|music/.test(s)) return 'synth';
  return 'other';
}

/**
 * Samples whose category the current rules read differently. A name that says something decides. A name that says nothing is left
 * alone, except when the old label was a fragment guess that the whole-word rules no longer find ("Stops 01" was a top loop): then it
 * is "other".
 */
export function resortPlan(samples: Sample[]): ResortChange[] {
  const out: ResortChange[] = [];
  for (const sample of samples) {
    if (sample.categorySet || !isMaterial(sample)) continue;
    const hint = categoryHint(sample.name, sample.folder);
    const to = hint ?? (sample.category !== 'other' && sample.category === legacyCategory(sample.name, sample.folder) ? 'other' : undefined);
    if (to && to !== sample.category) out.push({ sample, from: sample.category, to, fromType: sampleTypeOf(sample), toType: typeHint(sample.name, sample.folder) ?? sampleTypeOf({ ...sample, category: to }) });
  }
  return out.sort((a, b) => a.sample.name.localeCompare(b.sample.name));
}

/** The samples with the new category (`skip` = ids the user took off the list). */
export const applyResort = (changes: ResortChange[], skip: ReadonlySet<string> = new Set()): Sample[] =>
  changes.filter((c) => !skip.has(c.sample.id)).map((c) => ({ ...c.sample, category: c.to }));

/** The samples as they were, to undo an applied plan. */
export const undoResort = (changes: ResortChange[], skip: ReadonlySet<string> = new Set()): Sample[] =>
  changes.filter((c) => !skip.has(c.sample.id)).map((c) => ({ ...c.sample, category: c.from }));
