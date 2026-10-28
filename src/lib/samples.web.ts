import * as DocumentPicker from 'expo-document-picker';
import { parseSampleName } from '../audio/timing';
import { db } from '../storage/db';
import type { Sample } from '../types';
import { deviceFileKind, type DeviceImport } from './deviceFiles';
import { uid } from './project';

// Web implementation: audio blobs live in IndexedDB (like the original web app),
// metadata in AsyncStorage (localStorage) via `db`.

const DB_NAME = 'loopvx-audio';
const STORE = 'blobs';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const idb = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(idb.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function importSamplesFromDevice(): Promise<DeviceImport> {
  // "*/*": an "audio/*" filter greys out .aif, .flac and .mid on iOS (see deviceFiles.ts).
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, base64: false });
  const out: DeviceImport = { samples: [], midi: [], skipped: [] };
  if (result.canceled) return out;
  for (const picked of result.assets) {
    const kind = deviceFileKind(picked.name, picked.mimeType);
    if (kind === 'other') {
      out.skipped.push(picked.name);
      continue;
    }
    const blob: Blob = picked.file ?? (await (await fetch(picked.uri)).blob());
    if (kind === 'midi') {
      out.midi.push({ name: picked.name, data: await blob.arrayBuffer() });
      continue;
    }
    const id = `local:${uid()}`;
    await tx('readwrite', (st) => st.put(blob, id));
    const sample: Sample = { ...parseSampleName(picked.name), id, name: picked.name, folder: 'Uploads', size: picked.size, addedAt: Date.now() };
    await db.putSample(sample);
    out.samples.push(sample);
  }
  return out;
}

/** Files dropped onto the page (web): the audio ones join the library like an upload. */
export async function importDroppedFiles(files: File[]): Promise<Sample[]> {
  const samples: Sample[] = [];
  for (const file of files) {
    const id = `local:${uid()}`;
    await tx('readwrite', (st) => st.put(file, id));
    const sample: Sample = { ...parseSampleName(file.name), id, name: file.name, folder: 'Uploads', size: file.size, addedAt: Date.now() };
    await db.putSample(sample);
    samples.push(sample);
  }
  return samples;
}

/** Persist generated audio (e.g. an AI vocal) and register the sample. */
export async function storeSampleAudio(sample: Sample, data: ArrayBuffer, ext: string): Promise<Sample> {
  await tx('readwrite', (st) => st.put(new Blob([data], { type: ext === 'wav' ? 'audio/wav' : 'audio/mpeg' }), sample.id));
  await db.putSample(sample);
  return sample;
}

/** What the audio engine decodes: the web AudioContext only takes an ArrayBuffer. */
export async function sampleSource(sample: Sample): Promise<string | ArrayBuffer> {
  const blob = await tx<Blob | undefined>('readonly', (st) => st.get(sample.id));
  if (!blob) throw new Error(`Audio für "${sample.name}" nicht gefunden`);
  return blob.arrayBuffer();
}

/** A temporary copy of downloaded audio for auditioning. Web: the engine decodes the bytes directly (a copy, decoding detaches them). */
export async function previewSource(_id: string, data: ArrayBuffer, _ext: string): Promise<string | ArrayBuffer> {
  return data.slice(0);
}

/** Let the user pick any one file (e.g. a .loopvx project backup) and read it. */
export async function pickFile(type: string | string[] = '*/*'): Promise<{ name: string; data: ArrayBuffer } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type, multiple: false });
  if (result.canceled || !result.assets[0]) return null;
  const picked = result.assets[0];
  const blob: Blob = picked.file ?? (await (await fetch(picked.uri)).blob());
  return { name: picked.name, data: await blob.arrayBuffer() };
}

/** The raw audio file, for uploading to Drive. */
export async function readSampleData(sample: Sample): Promise<ArrayBuffer> {
  const blob = await tx<Blob | undefined>('readonly', (st) => st.get(sample.id));
  if (!blob) throw new Error(`Audio für "${sample.name}" nicht gefunden`);
  return blob.arrayBuffer();
}

/** The size in bytes of the audio each sample has on this device. */
export async function audioBytes(samples: Sample[]): Promise<Map<string, number>> {
  const idb = await openDb();
  const wanted = new Set(samples.map((s) => s.id));
  return new Promise((resolve, reject) => {
    const sizes = new Map<string, number>();
    const req = idb.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(sizes);
      if (wanted.has(String(cursor.key))) sizes.set(String(cursor.key), (cursor.value as Blob).size);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSample(sample: Sample): Promise<void> {
  await tx('readwrite', (st) => st.delete(sample.id));
}

/** The samples whose audio is really stored on this device (metadata can outlive the audio, e.g. when Safari clears site data). */
export async function samplesWithAudio(samples: Sample[]): Promise<Set<string>> {
  const keys = await tx<IDBValidKey[]>('readonly', (st) => st.getAllKeys());
  const stored = new Set(keys.map(String));
  return new Set(samples.filter((s) => stored.has(s.id)).map((s) => s.id));
}
