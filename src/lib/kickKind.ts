import type { Sample } from '../types';
import { typeHint } from '../audio/category';

// The kinds of low-end samples in the library (Karl: "tell Kick Loop/Shot — finished, with bass or rumble — from Kick Punch, Rumble and
// Bass; the auto arranger takes only finished kick loops or shots"). The kind comes from the file and folder name unless the user set
// it in the sample editor (`Sample.kickKind`). Pure, so it is tested.

export type KickKind = 'finished' | 'punch' | 'rumble' | 'bass';
export const KICK_KINDS: KickKind[] = ['finished', 'punch', 'rumble', 'bass'];

/** The names shown in the library (tags, filter, editor). */
export const KICK_KIND_LABEL: Record<KickKind, string> = { finished: 'Kick Loop/Shot', punch: 'Kick Punch', rumble: 'Rumble', bass: 'Bass' };
/** What each kind is, for the editor's hint. */
export const KICK_KIND_HINT: Record<KickKind, string> = {
  finished: 'fertige Kick mit Bass oder Rumble (Loop oder Shot): nur diese nimmt der Auto-Arranger',
  punch: 'nur der Punch der Kick, ohne Bass oder Rumble',
  rumble: 'Rumble allein',
  bass: 'Bass allein',
};

const text = (s: Pick<Sample, 'name' | 'folder'>) => `${s.folder ?? ''} ${s.name}`.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').replace(/[^a-z0-9]+/g, ' ');
const KICK = /\b(kick|kicks|bd|bassdrum|bass drum)\b/;
const PUNCH = /\b(punch|punchy|punches)\b/;
const BUILDER_PART = /\b(builder|attack|body|gate|gatefx)\b/; // layers of a kick builder: no finished kick
const SCHRANZ = /\bschranz\b/i; // Schranz loops and kick builder layers have their own type, they are no finished kick
const RUMBLE = /\b(rumble|rumbles|rumbling|rumbler)\b/;
const BASS = /\b(bass|basses|bassline|basslines|sub|subs|808)\b/;

/**
 * The kind of a low-end sample, or undefined for any other sample (a hat, a synth, a vocal). A name with "kick" is a **finished** kick
 * (a loop or a shot, "Kick Rumble Loop" and "Kick Bass Loop" too) unless it says "punch"; without "kick" a name with "rumble" is a
 * rumble and one with "bass" a bass. A sample the importer filed under Kick but whose name says none of it counts as finished.
 */
export function kickKindOf(s: Pick<Sample, 'name' | 'folder' | 'category' | 'kickKind'>): KickKind | undefined {
  if (s.kickKind) return s.kickKind;
  const t = text(s);
  const n = s.name.toLowerCase().replace(/[^a-z0-9]+/g, ' '); // the name only: a pack folder says nothing about each file
  if (BUILDER_PART.test(n)) return RUMBLE.test(n) ? 'rumble' : undefined;
  // A schranz sound is no finished kick unless it is a Schranz KICK (loop or shot), not a kick builder's Schranz Drive layer.
  if (SCHRANZ.test(n) && (!KICK.test(n) || /\bdrive\b/.test(n))) return undefined;
  if (KICK.test(t)) return PUNCH.test(t) ? 'punch' : 'finished';
  if (RUMBLE.test(t)) return 'rumble';
  if (BASS.test(t)) return 'bass';
  if (s.category === 'kick') return PUNCH.test(t) ? 'punch' : 'finished';
  return undefined;
}

/** A finished kick (loop or shot): the only kind the auto arranger and the track builder take as THE kick. */
export const isFinishedKick = (s: Pick<Sample, 'name' | 'folder' | 'category' | 'kickKind' | 'categorySet' | 'type'>): boolean => isKickSample(s) && kickKindOf(s) === 'finished';

/**
 * Filed as a kick, or filed as Other but named like a kick when nobody chose its category by hand: a sample imported before a naming rule was fixed (the Schranz
 * kick loops came in as Other) still counts, without "Library neu einsortieren".
 */
export function isKickSample(s: Pick<Sample, 'name' | 'folder' | 'category' | 'categorySet' | 'type'>): boolean {
  if (s.category === 'kick') return true;
  // Only what the importer filed as Other (that is where the Schranz kick loops went); a sample filed as Top or Synth stays what it is.
  if (s.category !== 'other' || s.categorySet || s.type) return false;
  return typeHint(s.name, s.folder ?? '') === 'kick';
}

/** A low-end sample that is no melody and no kick: a rumble or a bass (never picked as the synth loop either). */
export const isLowEnd = (s: Pick<Sample, 'name' | 'folder' | 'category' | 'kickKind'>): boolean => {
  const k = kickKindOf(s);
  return k === 'rumble' || k === 'bass';
};
