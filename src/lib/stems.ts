import { STEMS_ENDPOINT } from '../config';
import type { Sample } from '../types';
import { autoDetectTempos } from './actions';
import { FOLDER_MIME, copyFile, createFile, download, driveAccessToken, driveLinked, folder, uploadLarge } from './drive';
import { byStemOrder, stemSample, STEMS_ROOT, tuneName } from './stemNames';
import { storeSampleAudio } from './samples';
import { errorText, getState, setSamples, setState, toast, upsertSamples } from './store';
import { pickFile, readSampleData } from './samples';
import { fetchSampleAudio } from './sync';
import { confirmDestructive } from '../ui/confirm';
import { stemFolder } from './stemNames';
import { getSession } from './supabase';
import { serverErrorText } from './driveError';
import { elevenHeaders } from './elevenKey';

export type StemStep = 'upload' | 'separate' | 'download';

const mimeOf = (name: string) => (/\.wav$/i.test(name) ? 'audio/wav' : /\.(aif|aiff)$/i.test(name) ? 'audio/aiff' : /\.flac$/i.test(name) ? 'audio/flac' : /\.m4a$/i.test(name) ? 'audio/mp4' : 'audio/mpeg');

/**
 * Splits a tune into stems: upload to LOOPVX/Stems Export/<tune> in Drive, separation on the server (ElevenLabs, the stems land
 * next to the tune in Drive), then every stem into the library folder "Stems Export/<tune>". All stems get the tune's tempo
 * (from the name, else measured on the drums), so they line up when played together.
 */
export async function separateTune(file: { name: string; data?: ArrayBuffer; driveId?: string }, onStep: (step: StemStep, detail?: string) => void): Promise<Sample[]> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  if (!(await driveLinked())) throw new Error('Für Stems braucht die App Google Drive: bitte mit Google anmelden.');
  const tune = tuneName(file.name);

  onStep('upload');
  const root = await folder('root', 'LOOPVX');
  const exportDir = await folder('stems', STEMS_ROOT, root);
  const tuneDir = await createFile({ name: tune, mimeType: FOLDER_MIME, parents: [exportDir] });
  const meta = { name: file.name, parents: [tuneDir.id], appProperties: { loopvx: 'stem-source' } };
  // A tune that is already in Drive is copied inside Drive (nothing goes through the phone); bytes are uploaded.
  let uploaded: { id: string } | null = null;
  if (file.driveId) uploaded = await copyFile(file.driveId, meta).catch(() => null);
  if (!uploaded) {
    const data = file.data ?? (file.driveId ? await download(file.driveId) : undefined);
    if (!data) throw new Error('Kein Audio für den Tune gefunden.');
    uploaded = await uploadLarge(meta, new Uint8Array(data), mimeOf(file.name));
  }

  onStep('separate');
  const res = await fetch(STEMS_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) },
    body: JSON.stringify({ fileId: uploaded.id, folderId: tuneDir.id, name: tune, accessToken: await driveAccessToken() }),
  });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Stem-Trennung fehlgeschlagen'));
  const { stems } = (await res.json()) as { stems: { id: string; name: string; stem: string; size: number }[] };

  const added: Sample[] = [];
  for (const stem of byStemOrder(stems)) {
    onStep('download', stem.stem);
    const sample = stemSample(file.name, stem);
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(stem.name)?.[1] ?? 'mp3').toLowerCase();
    await storeSampleAudio(sample, await download(stem.id), ext);
    added.push(sample);
    setSamples([...getState().samples.filter((x) => x.id !== sample.id), sample]);
  }

  // One tempo for all stems: from the name, else measured on the drums (the clearest rhythm).
  if (!added[0]?.bpm) {
    const drums = added.find((x) => /- Drums\./.test(x.name)) ?? added.find((x) => x.category !== 'vocal');
    if (drums && (await autoDetectTempos([drums]))) {
      const bpm = getState().samples.find((x) => x.id === drums.id)?.bpm;
      if (bpm) await upsertSamples(getState().samples.filter((x) => added.some((a) => a.id === x.id) && x.bpm !== bpm).map((x) => ({ ...x, bpm })));
    }
  }
  return added;
}

const STEP_TEXT: Record<StemStep, string> = { upload: 'Lade den Tune in deinen Drive-Ordner …', separate: 'ElevenLabs trennt die Stems (dauert 1–3 Minuten) …', download: 'Lade Stem' };

/** Confirms the credits, separates, opens the stems' folder. */
async function runSeparation(file: { name: string; data?: ArrayBuffer; driveId?: string }): Promise<void> {
  const tune = tuneName(file.name);
  const ok = await confirmDestructive(
    `„${tune}“ in Stems trennen?`,
    'ElevenLabs trennt den Tune in Drums, Bass, Synth + FX, Keys, Gitarre und Vocal. Das kostet ElevenLabs-Credits (wie die AI Vocals). Tune und Stems liegen danach auch in Google Drive unter LOOPVX/Stems Export.',
    'Trennen',
  );
  if (!ok) return;
  setState({ panel: 'library', stemStatus: 'Startet …' });
  const added = await separateTune(file, (step, detail) => setState({ stemStatus: `${STEP_TEXT[step]}${detail ? ` ${detail} …` : ''}` }));
  setState({ libraryJump: stemFolder(tune) });
  toast(`${added.length} Stems von „${tune}“ in der Library (Stems Export/${tune})`);
}

/** The whole flow from a tap (Library button or menu): pick the tune from the device, confirm the credits, separate, open the stems' folder. */
export async function startStemSeparation(): Promise<void> {
  if (getState().stemStatus) {
    toast('Es läuft schon eine Stem-Trennung.');
    return;
  }
  try {
    // First, inside the tap: browsers only open the file chooser in a gesture. Audio types, not "*/*": iOS greyed out Drive tunes with that.
    const picked = await pickFile(['audio/*', '.mp3', '.wav', '.aif', '.aiff', '.flac', '.m4a']);
    if (!picked) return;
    await runSeparation(picked);
  } catch (e) {
    toast(errorText(e), 'error');
  } finally {
    setState({ stemStatus: null });
  }
}

/**
 * A tune that is already in the Library (Karl: on the iPhone the file chooser showed his Drive tunes greyed out): a Drive tune is copied
 * inside Drive, any other is read from this device (fetched from Drive first when only its metadata is here).
 */
export async function separateLibraryTune(sample: Sample): Promise<void> {
  if (getState().stemStatus) {
    toast('Es läuft schon eine Stem-Trennung.');
    return;
  }
  try {
    if (sample.driveId) return await runSeparation({ name: sample.name, driveId: sample.driveId });
    let data: ArrayBuffer;
    try {
      data = await readSampleData(sample);
    } catch {
      const fetched = await fetchSampleAudio(sample);
      if (!fetched) throw new Error(`Audio für „${sample.name}“ ist auf diesem Gerät nicht da und nicht in Drive.`);
      data = await readSampleData(fetched);
    }
    await runSeparation({ name: sample.name, data });
  } catch (e) {
    toast(errorText(e), 'error');
  } finally {
    setState({ stemStatus: null });
  }
}
