// Song texts shared with the LOOPVX Bridge (Supabase table song_texts, supabase/plugin.sql): the app pushes its saved texts and pulls
// the ones the Bridge saved. Pure merge in `mergeSongTexts` (tested); offline nothing changes.
import { getSession, supabase } from './supabase';
import type { SongText } from './songTexts';

interface Row { id: string; title: string; text: string; language: string | null; updated_at: string }

/** The device list plus texts only in the database (made in the Bridge); same id = the device's copy stays. */
export function mergeSongTexts(local: SongText[], remote: { id: string; title: string; text: string; language?: string | null; at: number }[]): SongText[] {
  const ids = new Set(local.map((t) => t.id));
  const titles = new Set(local.map((t) => t.title.trim().toLowerCase()));
  const extra = remote
    .filter((r) => !ids.has(r.id) && !titles.has(r.title.trim().toLowerCase()))
    .map((r) => ({ id: r.id, title: r.title, text: r.text, ...(r.language ? { language: r.language } : {}), addedAt: r.at }));
  return [...local, ...extra];
}

/** The rows written for the list: `training` = the text trains the lyric AI (the app's inspiration switch), so the Bridge uses it too. */
export function songTextRows(list: SongText[], userId: string, trainingIds: string[]) {
  const training = new Set(trainingIds);
  return list.map((t) => ({ user_id: userId, id: t.id, title: t.title, text: t.text, language: t.language ?? null, training: training.has(t.id) }));
}

/** Writes the list (and removes what was deleted here), then returns it merged with the Bridge's texts. Never throws. */
export async function syncSongTexts(list: SongText[], removed: string[] = [], trainingIds: string[] = []): Promise<SongText[]> {
  try {
    const session = await getSession();
    if (!session) return list;
    const uid = session.user.id;
    const sb = supabase();
    if (removed.length) await sb.from('song_texts').delete().in('id', removed);
    if (list.length) await sb.from('song_texts').upsert(songTextRows(list, uid, trainingIds));
    const { data } = await sb.from('song_texts').select('id, title, text, language, updated_at');
    return mergeSongTexts(list, ((data ?? []) as Row[]).map((r) => ({ ...r, at: Date.parse(r.updated_at) || Date.now() })));
  } catch {
    return list;
  }
}

/** Records an Ableton export in Drive, so the Bridge lists it on its Projekte page. Never throws. */
export async function recordAbletonExport(name: string, folder: string): Promise<void> {
  try {
    const session = await getSession();
    if (!session) return;
    await supabase().from('ableton_exports').upsert({ user_id: session.user.id, name, folder, updated_at: new Date().toISOString() });
  } catch {
    /* the export itself is done */
  }
}
