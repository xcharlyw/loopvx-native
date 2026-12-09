// Shared samples: upload to the `community` bucket, list what friends/everyone shared, import into the library.
import type { CommunitySample, Sample, SampleVisibility } from '../types';
import { uid } from './project';
import { storeSampleAudio } from './samples';
import { sampleData } from './sync';
import {
  MAX_SHARE_BYTES,
  audioMimeType,
  communityStoragePath,
  communityToSample,
  fileExtension,
  rowToCommunitySample,
  shareRow,
  socialErrorMessage,
  type CommunityRow,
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
