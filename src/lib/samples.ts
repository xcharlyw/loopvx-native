import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { parseSampleName } from '../audio/timing';
import { db } from '../storage/db';
import type { Sample } from '../types';
import { deviceFileKind, type DeviceImport } from './deviceFiles';
import { uid } from './project';

// Native implementation; the web build uses samples.web.ts (expo-file-system has no web support).

function ensureSamplesDir(): Directory {
  const dir = new Directory(Paths.document, 'samples');
  if (!dir.exists) dir.create();
  return dir;
}

/** Let the user pick audio and MIDI files; audio is copied into app storage, MIDI is returned as bytes. */
export async function importSamplesFromDevice(): Promise<DeviceImport> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
  const out: DeviceImport = { samples: [], midi: [], skipped: [] };
  if (result.canceled) return out;
  const samplesDir = ensureSamplesDir();
  for (const picked of result.assets) {
    const kind = deviceFileKind(picked.name, picked.mimeType);
    if (kind === 'other') {
      out.skipped.push(picked.name);
      continue;
    }
    if (kind === 'midi') {
      out.midi.push({ name: picked.name, data: await new File(picked.uri).arrayBuffer() });
      continue;
    }
    const id = uid();
    const ext = picked.name.includes('.') ? picked.name.split('.').pop() : 'm4a';
    const dest = new File(samplesDir, `${id}.${ext}`);
    new File(picked.uri).copySync(dest);
    const parsed = parseSampleName(picked.name);
    const sample: Sample = { ...parsed, id, name: picked.name, folder: 'Uploads', uri: dest.uri, size: picked.size, addedAt: Date.now() };
    await db.putSample(sample);
    out.samples.push(sample);
  }
  return out;
}

/** Persist generated audio (e.g. an AI vocal) and register the sample. */
export async function storeSampleAudio(sample: Sample, data: ArrayBuffer, ext: string): Promise<Sample> {
  const file = new File(ensureSamplesDir(), `${sample.id.replace(/[^\w-]/g, '_')}.${ext}`);
  if (file.exists) file.delete();
  file.create();
  file.write(new Uint8Array(data));
  const stored = { ...sample, uri: file.uri };
  await db.putSample(stored);
  return stored;
}

/** What the audio engine decodes: a local file URI on native. */
export async function sampleSource(sample: Sample): Promise<string | ArrayBuffer> {
  if (!sample.uri) throw new Error(`Audio für "${sample.name}" nicht gefunden`);
  return sample.uri;
}

/** A temporary copy of downloaded audio for auditioning. Native: a file in the cache directory, which the engine decodes. */
export async function previewSource(id: string, data: ArrayBuffer, ext: string): Promise<string | ArrayBuffer> {
  const dir = new Directory(Paths.cache, 'drivepreview');
  if (!dir.exists) dir.create();
  const file = new File(dir, `${id.replace(/[^\w-]/g, '_')}.${ext}`);
  if (file.exists) file.delete();
  file.create();
  file.write(new Uint8Array(data));
  return file.uri;
}

/** Dropping files onto the page exists on the web only. */
export async function importDroppedFiles(_files: unknown[]): Promise<Sample[]> {
  return [];
}

/** Let the user pick any one file (e.g. a .loopvx project backup) and read it. */
export async function pickFile(type: string | string[] = '*/*'): Promise<{ name: string; data: ArrayBuffer } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type, multiple: false, copyToCacheDirectory: true });
  if (result.canceled || !result.assets[0]) return null;
  const picked = result.assets[0];
  return { name: picked.name, data: await new File(picked.uri).arrayBuffer() };
}

/** The raw audio file, for uploading to Drive. */
export async function readSampleData(sample: Sample): Promise<ArrayBuffer> {
  if (!sample.uri) throw new Error(`Audio für "${sample.name}" nicht gefunden`);
  return new File(sample.uri).arrayBuffer();
}

/** The size in bytes of the audio each sample has on this device. */
export async function audioBytes(samples: Sample[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const s of samples) {
    try {
      if (s.uri) {
        const f = new File(s.uri);
        if (f.exists) sizes.set(s.id, f.size ?? 0);
      }
    } catch {
      /* unreadable uri: not counted */
    }
  }
  return sizes;
}

export async function deleteSample(sample: Sample): Promise<void> {
  if (!sample.uri) return;
  try {
    new File(sample.uri).delete();
  } catch {
    /* already gone */
  }
}

/** The samples whose audio file is really on this device. */
export async function samplesWithAudio(samples: Sample[]): Promise<Set<string>> {
  const ok = new Set<string>();
  for (const s of samples) {
    try {
      if (s.uri && new File(s.uri).exists) ok.add(s.id);
    } catch {
      /* unreadable uri: missing */
    }
  }
  return ok;
}
