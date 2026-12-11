import { db } from '../storage/db';
import { projectFromAbleton, type AbletonSet } from './abletonImport';
import { getState, openProject } from './store';
import { supabase } from './supabase';

// Arrangements sent from Ableton by the LOOPVX Bridge ("An LOOPVX senden"), waiting in Supabase (ableton_inbox) until the app imports them.

export interface InboxItem {
  id: string;
  name: string;
  created_at: string;
  data: AbletonSet;
}

export async function loadInbox(): Promise<InboxItem[]> {
  const { data, error } = await supabase().from('ableton_inbox').select('id, name, created_at, data').order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as InboxItem[];
}

export async function dropInboxItem(id: string): Promise<void> {
  const { error } = await supabase().from('ableton_inbox').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/** Makes the arrangement a SAMPLEVX project (saved and opened), removes it from the inbox and says what it found and what it missed. */
export async function importInboxItem(item: InboxItem): Promise<string> {
  const { project, missing, matched } = projectFromAbleton({ ...item.data, name: item.data.name || item.name }, getState().samples);
  await db.putProject(project);
  await openProject(project);
  await dropInboxItem(item.id);
  const midi = project.tracks.filter((t) => t.kind === 'midi').length;
  const parts = [`„${project.name}“ aus Ableton geöffnet: ${project.tracks.length} Spuren (${midi} MIDI), ${matched} Audio-Clips mit Samples aus deiner Library.`];
  if (missing.length) parts.push(`Nicht in der Library (zuerst importieren, dann noch einmal senden): ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` und ${missing.length - 4} weitere` : ''}.`);
  return parts.join(' ');
}
