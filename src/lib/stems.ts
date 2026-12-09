import { STEMS_ENDPOINT } from '../config';
import type { Sample } from '../types';
import { autoDetectTempos } from './actions';
import { FOLDER_MIME, DriveAuthError, DriveRequestError, copyFile, createFile, download, driveAccessToken, driveLinked, folder, uploadLarge } from './drive';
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
import { browserCostText, costText, localStepLine, MAX_LOCAL_MINUTES, minSec, stemEngine, stemModeFor, stepLine, TooLongForBrowser, type LocalStep, type StemStep } from './stemTexts';
import { cancelLocal, localEnv, separateLocally } from './stemsBrowser';
import { encodeWav } from '../audio/wav';

export type { StemStep } from './stemTexts';

const mimeOf = (name: string) => (/\.wav$/i.test(name) ? 'audio/wav' : /\.(aif|aiff)$/i.test(name) ? 'audio/aiff' : /\.flac$/i.test(name) ? 'audio/flac' : /\.m4a$/i.test(name) ? 'audio/mp4' : 'audio/mpeg');

/**
 * Splits a tune into stems: upload to LOOPVX/Stems Export/<tune> in Drive, separation on the server (Demucs or ElevenLabs, see api/stems.ts; the stems land
 * next to the tune in Drive), then every stem into the library folder "Stems Export/<tune>". All stems get the tune's tempo
 * (from the name, else measured on the drums), so they line up when played together.
 */
export async function separateTune(file: { name: string; data?: ArrayBuffer; driveId?: string }, onStep: (step: StemStep, detail?: string) => void): Promise<Sample[]> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  if (!(await driveLinked())) throw new Error('Für Stems braucht die App Google Drive: bitte mit Google anmelden.');
  const tune = tuneName(file.name);

  onStep('upload');
  const tuneDir = await stemDir(tune);
  const meta = { name: file.name, parents: [tuneDir.id], appProperties: { loopvx: 'stem-source' } };
  // A tune the app can see is copied inside Drive. Otherwise the bytes on this device are uploaded.
  let uploaded: { id: string } | null = null;
  if (file.driveId) {
    try {
      uploaded = await copyFile(file.driveId, meta);
    } catch (e) {
      if (e instanceof DriveAuthError) throw e;
      uploaded = null;
    }
  }
  if (!uploaded) {
    let data = file.data;
    if (!data && file.driveId) {
      try {
        data = await download(file.driveId);
      } catch (e) {
        if (e instanceof DriveAuthError) throw e;
        if (e instanceof DriveRequestError && e.missing) data = undefined;
        else throw e;
      }
    }
    if (!data) throw new Error('Kein Audio für den Tune gefunden. Die Datei liegt nicht auf diesem Gerät, und Drive gibt das Original nicht her.');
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

  await oneTempo(added);
  return added;
}

/** A new folder LOOPVX/Stems Export/<tune> in Drive. */
async function stemDir(tune: string) {
  const root = await folder('root', 'LOOPVX');
  const exportDir = await folder('stems', STEMS_ROOT, root);
  return createFile({ name: tune, mimeType: FOLDER_MIME, parents: [exportDir] });
}

/** One tempo for all stems: from the name, else measured on the drums (the clearest rhythm). */
async function oneTempo(added: Sample[]) {
  if (added[0]?.bpm) return;
  const drums = added.find((x) => /- Drums\./.test(x.name)) ?? added.find((x) => x.category !== 'vocal');
  if (drums && (await autoDetectTempos([drums]))) {
    const bpm = getState().samples.find((x) => x.id === drums.id)?.bpm;
    if (bpm) await upsertSamples(getState().samples.filter((x) => added.some((a) => a.id === x.id) && x.bpm !== bpm).map((x) => ({ ...x, bpm })));
  }
}

/** The tune's bytes: given, from this device's library copy or from Drive. */
async function tuneBytes(file: { data?: ArrayBuffer; driveId?: string }): Promise<ArrayBuffer> {
  const data = file.data ?? (file.driveId ? await download(file.driveId) : undefined);
  if (!data) throw new Error('Kein Audio für den Tune gefunden.');
  return data;
}

let localAbort: AbortController | null = null;

/** Stops a separation running in the browser. */
export function cancelStemSeparation() {
  localAbort?.abort();
  cancelLocal();
}

/**
 * The free path: SCNet separates on this computer (stemsBrowser.web.ts), each stem is written as a 16-bit WAV to
 * LOOPVX/Stems Export/<tune> in Drive and stored in the library under its Drive id, like the server's stems.
 */
export async function separateTuneLocally(file: { name: string; data?: ArrayBuffer; driveId?: string }, onStep: (step: LocalStep) => void): Promise<Sample[]> {
  if (!(await driveLinked())) throw new Error('Für Stems braucht die App Google Drive: bitte mit Google anmelden.');
  const tune = tuneName(file.name);
  onStep({ phase: 'decode' });
  localAbort = new AbortController();
  const result = await separateLocally(await tuneBytes(file), onStep, localAbort.signal).finally(() => (localAbort = null));
  const tuneDir = await stemDir(tune);
  const added: Sample[] = [];
  for (const { stem, channels } of result.stems) {
    onStep({ phase: 'save', stem });
    const wav = encodeWav({ sampleRate: result.sampleRate, channels });
    const name = `${tune} - ${stem}.wav`;
    const up = await uploadLarge({ name, parents: [tuneDir.id], appProperties: { loopvx: 'stem' } }, new Uint8Array(wav), 'audio/wav');
    const sample = stemSample(file.name, { id: up.id, name, stem, size: wav.byteLength });
    await storeSampleAudio(sample, wav, 'wav');
    added.push(sample);
    setSamples([...getState().samples.filter((x) => x.id !== sample.id), sample]);
  }
  await oneTempo(added);
  return added;
}

/** Confirms (credits or the free browser path), separates, opens the stems' folder. */
async function runSeparation(file: { name: string; data?: ArrayBuffer; driveId?: string }): Promise<void> {
  const tune = tuneName(file.name);
  const local = stemModeFor(getState().stemMode, localEnv()) === 'browser';
  const ok = await confirmDestructive(
    `„${tune}“ in Stems trennen?`,
    local
      ? `${browserCostText()} Die Stems liegen danach auch in Google Drive unter LOOPVX/Stems Export.`
      : `Die KI trennt den Tune in Drums, Bass, Synth + FX, Keys, Gitarre und Vocal. ${costText(await stemEngine())} Tune und Stems liegen danach auch in Google Drive unter LOOPVX/Stems Export.`,
    'Trennen',
  );
  if (!ok) return;
  setState({ panel: 'library', stemStatus: 'Startet …' });
  const onServer = () => separateTune(file, (step, detail) => setState({ stemStatus: stepLine(step, detail) }));
  let added: Sample[];
  if (!local) added = await onServer();
  else {
    try {
      added = await separateTuneLocally(file, (step) => setState({ stemStatus: localStepLine(step) }));
    } catch (e) {
      if (!(e instanceof TooLongForBrowser)) throw e;
      // too long for the browser's memory: offer the server (Demucs on Replicate, or ElevenLabs) with the same file
      setState({ stemStatus: null });
      const go = await confirmDestructive(
        `„${tune}“ ist zu lang für den Browser`,
        `Der Browser trennt Tunes bis ${MAX_LOCAL_MINUTES} Minuten, dieser hat ${minSec(e.durationSec)}. Stattdessen auf dem Server trennen? Dann gibt es 6 Stems (Drums, Bass, Synth + FX, Keys, Gitarre, Vocal). ${costText(await stemEngine())}`,
        'Auf dem Server trennen',
      );
      if (!go) return;
      setState({ stemStatus: 'Startet …' });
      added = await onServer();
    }
  }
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
