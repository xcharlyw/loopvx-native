// Shared samples: upload to the `community` bucket, list what friends/everyone shared, import into the library.
import type { AudioBuffer } from 'react-native-audio-api';
import type { CommunitySample, Sample, SampleVisibility } from '../types';
import { uid } from './project';
import { engine } from '../audio/engine';
import { previewSource, storeSampleAudio } from './samples';
import { sampleData } from './sync';
import {
  MAX_SHARE_BYTES,
  audioMimeType,
  cleanComment,
  communitySampleId,
  communityStoragePath,
  communityToSample,
  fileExtension,
  rowToCommunitySample,
  shareRow,
  socialErrorMessage,
  type CommunityRow,
  type Reaction,
  type ReactionRow,
  type SampleComment,
} from './sharing';
import { loadProfiles, nameOf } from './social';
import { getState, setSamples } from './store';
import { getSession, supabase } from './supabase';

const BUCKET = 'community';
const COLUMNS = 'id, user_id, name, category, bpm, key, size, storage_path, visibility, created_at';

function fail(error: { message: string }): never {
  throw new Error(socialErrorMessage(error?.message));
}

/** Everything the database lets you see (own, friends', public, and samples sent in your chats). */
export async function listSharedSamples(): Promise<CommunitySample[]> {
  const { data, error } = await supabase().from('community_samples').select(COLUMNS).order('created_at', { ascending: false }).limit(300);
  if (error) fail(error);
  const list = ((data ?? []) as CommunityRow[]).map(rowToCommunitySample);
  await loadProfiles(list.map((s) => s.userId));
  return list;
}

export async function getSharedSamples(ids: string[]): Promise<CommunitySample[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase().from('community_samples').select(COLUMNS).in('id', ids);
  if (error) fail(error);
  return ((data ?? []) as CommunityRow[]).map(rowToCommunitySample);
}

/** Upload a library sample and register it. `private` samples are only visible in the chats they are sent to. */
export async function shareSample(sample: Sample, visibility: SampleVisibility): Promise<CommunitySample> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden');
  // Since Drive is the master copy the audio may not be on this device: sampleData fetches it first.
  const data = await sampleData(sample).catch(() => new ArrayBuffer(0));
  if (!data.byteLength) throw new Error(`Audio von „${sample.name}“ ist weder auf diesem Gerät noch in Google Drive zu finden`);
  if (data.byteLength > MAX_SHARE_BYTES) throw new Error('Datei ist größer als 25 MB');
  const path = communityStoragePath(session.user.id, uid(), sample.name);
  const up = await supabase().storage.from(BUCKET).upload(path, data, { upsert: false, contentType: audioMimeType(sample.name) });
  if (up.error) fail(up.error);
  const { data: row, error } = await supabase()
    .from('community_samples')
    .insert(shareRow(sample, session.user.id, path, data.byteLength, visibility))
    .select(COLUMNS)
    .single();
  if (error) {
    await supabase().storage.from(BUCKET).remove([path]);
    fail(error);
  }
  return rowToCommunitySample(row as CommunityRow);
}

export async function setSampleVisibility(c: CommunitySample, visibility: SampleVisibility): Promise<void> {
  const { error } = await supabase().from('community_samples').update({ visibility }).eq('id', c.id);
  if (error) fail(error);
}

/** Download a shared sample into the local library (it then syncs to the user's Drive like any sample). */
export async function importSharedSample(c: CommunitySample): Promise<Sample> {
  const { data, error } = await supabase().storage.from(BUCKET).download(c.storagePath);
  if (error || !data) fail(error ?? { message: 'Download fehlgeschlagen' });
  await loadProfiles([c.userId]);
  const sample = await storeSampleAudio(communityToSample(c, nameOf(c.userId)), await data.arrayBuffer(), fileExtension(c.storagePath) || 'wav');
  setSamples([...getState().samples.filter((x) => x.id !== sample.id), sample]);
  return sample;
}

export async function deleteSharedSample(c: CommunitySample): Promise<void> {
  const { error } = await supabase().from('community_samples').delete().eq('id', c.id);
  if (error) fail(error);
  await supabase().storage.from(BUCKET).remove([c.storagePath]);
}

// ---------------- audition, reactions and comments (issue #156) ----------------

const previews = new Map<string, AudioBuffer>();
let previewingId: string | null = null;

/** The shared sample being auditioned (null when nothing or something else plays). */
export function previewingShared(): string | null {
  return previewingId && engine.isPreviewing() ? previewingId : null;
}

/** Play a shared sample at the project tempo without importing it; a second tap on the same one stops it. */
export async function togglePreviewShared(c: CommunitySample): Promise<void> {
  if (previewingShared() === c.id) {
    engine.stopPreview();
    previewingId = null;
    return;
  }
  const bpm = getState().project.bpm;
  const own = getState().samples.find((s) => s.id === communitySampleId(c.id));
  previewingId = c.id;
  if (own) return engine.preview(own, bpm);
  let buffer = previews.get(c.id);
  if (!buffer) {
    const { data, error } = await supabase().storage.from(BUCKET).download(c.storagePath);
    if (error || !data) fail(error ?? { message: 'Download fehlgeschlagen' });
    const ext = fileExtension(c.storagePath) || 'wav';
    buffer = await engine.decodePreview(await previewSource(`community-${c.id}`, await data.arrayBuffer(), ext));
    if (previews.size >= 12) previews.delete(previews.keys().next().value as string);
    previews.set(c.id, buffer);
  }
  await engine.startPreview(buffer, c.bpm, bpm);
}

export interface SampleFeedback {
  reactions: ReactionRow[];
  comments: SampleComment[];
}

/** Reactions and comments of the listed samples (the database only returns those of samples you may see). */
export async function loadFeedback(ids: string[]): Promise<SampleFeedback> {
  if (!ids.length) return { reactions: [], comments: [] };
  const [r, c] = await Promise.all([
    supabase().from('sample_reactions').select('sample_id, user_id, emoji').in('sample_id', ids),
    supabase().from('sample_comments').select('id, sample_id, user_id, body, created_at').in('sample_id', ids).order('created_at').limit(500),
  ]);
  if (r.error) fail(r.error);
  if (c.error) fail(c.error);
  const comments = ((c.data ?? []) as { id: string; sample_id: string; user_id: string; body: string; created_at: string }[]).map((x) => ({
    id: x.id,
    sampleId: x.sample_id,
    userId: x.user_id,
    body: x.body,
    createdAt: Date.parse(x.created_at),
  }));
  await loadProfiles(comments.map((x) => x.userId));
  return { reactions: (r.data ?? []) as ReactionRow[], comments };
}

export async function setReaction(sampleId: string, emoji: Reaction, on: boolean): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden');
  const table = supabase().from('sample_reactions');
  const { error } = on
    ? await table.insert({ sample_id: sampleId, user_id: session.user.id, emoji })
    : await table.delete().eq('sample_id', sampleId).eq('user_id', session.user.id).eq('emoji', emoji);
  if (error && !/duplicate key/i.test(error.message)) fail(error);
}

export async function addComment(sampleId: string, text: string): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden');
  const body = cleanComment(text);
  if (!body) return;
  const { error } = await supabase().from('sample_comments').insert({ sample_id: sampleId, user_id: session.user.id, body });
  if (error) fail(error);
}

export async function deleteComment(id: string): Promise<void> {
  const { error } = await supabase().from('sample_comments').delete().eq('id', id);
  if (error) fail(error);
}
