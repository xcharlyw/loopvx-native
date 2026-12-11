import { AppState, Platform } from 'react-native';
import { db, onDbChange } from '../storage/db';
import type { Project, Sample, SampleCategory } from '../types';
import { copyFile, createFile, uploadLarge, childrenOf, download, DriveAuthError, DriveRequestError, driveLinked, folder, forgetDriveToken, trash, updateFile, type DriveFile } from './drive';
import { createProject } from './project';
import { usedSampleIds } from './duplicates';
import { planMissing } from './missingSamples';
import { audioBytes, deleteSample, readSampleData, samplesWithAudio, storeSampleAudio } from './samples';
import { planEviction } from './cachePlan';
import { errorText, flushSave, getState, openProject, replaceOpenProject, setSamples, setState, toast } from './store';
import { planSync, type RemoteEntry, type SyncMemory } from './syncPlan';
import { isConfirmedMissing } from './sharing';
import { problemsText, problemsToast, retryDue, type SyncProblem } from './syncNotice';

// Two-way sync of projects and samples with a "LOOPVX" folder in the user's Google Drive:
// projects as JSON files, samples as their audio files, metadata in Drive app properties.

const MEMORY_KEY = 'driveSync';
const DEBOUNCE_MS = 2000; // Drive is the master copy: changes go up quickly
const CACHE_LIMIT = 400 * 1024 * 1024; // audio kept on this device; the rest is fetched from Drive when a sample plays

interface StoredMemory {
  projects: { synced: string[]; deleted: string[] };
  samples: { synced: string[]; deleted: string[] };
  lastSyncAt: number;
}

const emptyMemory = (): StoredMemory => ({ projects: { synced: [], deleted: [] }, samples: { synced: [], deleted: [] }, lastSyncAt: 0 });

async function loadMemory(): Promise<StoredMemory> {
  return (await db.getKv<StoredMemory>(MEMORY_KEY)) ?? emptyMemory();
}

const asPlanMemory = (m: StoredMemory, kind: 'projects' | 'samples'): SyncMemory => ({
  synced: new Set(m[kind].synced),
  deleted: new Set(m[kind].deleted),
  lastSyncAt: m.lastSyncAt,
});

// ---------------- metadata <-> Drive app properties ----------------

const cap = (v: string) => v.slice(0, 90); // app property key + value must stay under 124 bytes

function sampleProps(s: Sample): Record<string, string> {
  const props: Record<string, string> = { sid: s.id, updatedAt: String(s.updatedAt ?? s.addedAt), added: String(s.addedAt), cat: s.category };
  if (s.bpm !== undefined) props.bpm = String(s.bpm);
  if (s.key) props.key = cap(s.key);
  if (s.duration !== undefined) props.dur = String(s.duration);
  if (s.folder) props.folder = cap(s.folder);
  if (s.warp) props.warp = s.warp;
  return props;
}

function sampleFromFile(f: DriveFile): Sample {
  const p = f.appProperties ?? {};
  const num = (v?: string) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
  return {
    id: p.sid,
    name: f.name,
    category: (p.cat as SampleCategory) ?? 'other',
    bpm: num(p.bpm),
    key: p.key || undefined,
    duration: num(p.dur),
    folder: p.folder || undefined,
    addedAt: num(p.added) ?? Date.now(),
    updatedAt: num(p.updatedAt),
    warp: p.warp === 'stretch' || p.warp === 'repitch' ? p.warp : undefined,
  };
}

const extOf = (name: string) => (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? 'mp3').toLowerCase();
const AUDIO_MIME: Record<string, string> = { wav: 'audio/wav', wave: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', ogg: 'audio/ogg' };

const projectFileName = (p: Project) => `${p.name.replace(/[\\/]/g, '-')}.loopvx.json`;
const remoteEntries = (files: DriveFile[], idKey: string): (RemoteEntry & { file: DriveFile })[] =>
  files.filter((f) => f.appProperties?.[idKey]).map((f) => ({ id: f.appProperties![idKey], updatedAt: Number(f.appProperties!.updatedAt) || 0, fileId: f.id, file: f }));

// ---------------- the sync ----------------

let applying = false; // our own database writes must not schedule another sync
const deletedMidSync = new Set<string>(); // ids the user deleted while a sync was already running: it must not bring them back
let ownDeletes = 0; // > 0 while the sync deletes something here because it was deleted elsewhere (not a deletion by the user)

/** Runs a deletion the sync itself does; it must not be remembered as one the user made. */
async function deleteLocally(del: () => Promise<void>) {
  ownDeletes++;
  try {
    await del();
  } finally {
    ownDeletes--;
  }
}
let running: Promise<void> | null = null;
// Bumped by resetSync (sign-out): a sync that started before must not store the old account's memory afterwards.
let generation = 0;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

async function syncProjects(dir: string, memory: StoredMemory): Promise<string[]> {
  await flushSave();
  const local = await db.getProjects();
  const remote = remoteEntries(await childrenOf(dir), 'pid');
  const plan = planSync(local.map((p) => ({ id: p.id, updatedAt: p.updatedAt })), remote, asPlanMemory(memory, 'projects'));
  const synced = new Set(remote.map((r) => r.id));
  const enc = new TextEncoder();

  for (const { id, fileId } of plan.upload) {
    const project = local.find((p) => p.id === id)!;
    const meta = { name: projectFileName(project), appProperties: { pid: id, updatedAt: String(project.updatedAt) } };
    const data = enc.encode(JSON.stringify(project));
    if (fileId) await updateFile(fileId, meta, data, 'application/json');
    else await createFile({ ...meta, parents: [dir], mimeType: 'application/json' }, data, 'application/json');
    synced.add(id);
  }
  const openId = getState().project.id;
  for (const r of plan.download.filter((x) => !deletedMidSync.has(x.id))) {
    const project = JSON.parse(new TextDecoder().decode(await download(r.fileId))) as Project;
    await db.putProject(project);
    if (project.id === openId && project.updatedAt > getState().project.updatedAt) {
      replaceOpenProject(project);
      toast(`„${project.name}“ wurde mit dem Stand aus Google Drive aktualisiert.`);
    }
  }
  for (const r of plan.deleteRemote) {
    await trash(r.fileId);
    synced.delete(r.id);
  }
  for (const id of plan.deleteLocal) {
    await deleteLocally(() => db.deleteProject(id));
    synced.delete(id);
  }
  const saved = (await db.getProjects()).sort((a, b) => b.updatedAt - a.updatedAt);
  if (plan.deleteLocal.includes(openId)) {
    await openProject(saved[0] ?? createProject());
    toast('Das offene Projekt wurde auf einem anderen Gerät gelöscht.');
  } else if (plan.download.length && !saved.some((p) => p.id === openId) && getState().project.tracks.every((t) => !t.clips.length)) {
    // A fresh device shows an empty, never-saved project: open the newest one from Drive instead.
    await openProject(saved[0]);
    toast(`„${saved[0].name}“ aus Google Drive geöffnet.`);
  }
  return [...synced];
}

const MULTIPART_LIMIT = 4_500_000;

/** When a sample's upload last failed, and why: automatic syncs wait before trying it again (issue #157). */
const uploadFailedAt = new Map<string, { at: number; kind: 'failed' | 'unchecked' }>();

/**
 * Bytes to upload. `missing` only when the file is confirmed absent (local miss or empty, and Drive 404/410 or empty).
 * A network error, 5xx or anything else is `unchecked` so the user is not told to delete it. DriveAuthError is rethrown.
 */
async function bytesForUpload(sample: Sample): Promise<{ ok: true; bytes: ArrayBuffer } | { ok: false; kind: 'missing' | 'unchecked' }> {
  let local: ArrayBuffer | undefined;
  let localError: unknown;
  try {
    local = await readSampleData(sample);
  } catch (e) {
    localError = e;
  }
  if (local && local.byteLength > 0) return { ok: true, bytes: local };

  const localMissing = localError == null || isConfirmedMissing(localError);
  if (!sample.driveId) return { ok: false, kind: localMissing ? 'missing' : 'unchecked' };
  try {
    const remote = await download(sample.driveId);
    if (remote.byteLength > 0) return { ok: true, bytes: remote };
    return { ok: false, kind: localMissing ? 'missing' : 'unchecked' };
  } catch (e) {
    if (e instanceof DriveAuthError) throw e;
    // Under drive.file an original the app never opened answers 404/403: as gone for this app as a deleted file.
    if ((isConfirmedMissing(e) || (e instanceof DriveRequestError && e.missing)) && localMissing) return { ok: false, kind: 'missing' };
    return { ok: false, kind: 'unchecked' };
  }
}

async function syncSamples(dir: string, memory: StoredMemory, manual: boolean): Promise<{ synced: string[]; problems: SyncProblem[]; driveSizes: Map<string, number> }> {
  const local = await db.getSamples();
  const remote = remoteEntries(await childrenOf(dir), 'sid');
  const plan = planSync(local.map((s) => ({ id: s.id, updatedAt: s.updatedAt ?? s.addedAt })), remote, asPlanMemory(memory, 'samples'));
  const synced = new Set(remote.map((r) => r.id));
  const problems: SyncProblem[] = [];
  const now = Date.now();

  for (const { id, fileId } of plan.upload) {
    const sample = local.find((s) => s.id === id)!;
    const held = uploadFailedAt.get(id);
    if (!retryDue(held?.at, now, manual)) {
      problems.push({ id, name: sample.name, kind: held?.kind ?? 'failed' });
      continue;
    }
    try {
      if (fileId) {
        await updateFile(fileId, { appProperties: sampleProps(sample) }); // audio never changes, only metadata
      } else {
        const meta = { name: sample.name, parents: [dir], appProperties: sampleProps(sample) };
        // copyFile only reaches a file this app created or the user opened. Otherwise the bytes on this device are uploaded.
        let copied = false;
        if (sample.driveId) {
          try {
            await copyFile(sample.driveId, meta);
            copied = true;
          } catch (e) {
            if (e instanceof DriveAuthError) throw e;
            copied = false;
          }
        }
        if (!copied) {
          // Drive is the master copy, so the device may hold only the metadata: then take the bytes from the original Drive file.
          const read = await bytesForUpload(sample);
          if (!read.ok) {
            // A confirmed miss is not retried as an error (issue #157). Anything else is temporary: say so, and do not offer to delete it.
            problems.push({ id, name: sample.name, kind: read.kind });
            if (read.kind === 'missing') uploadFailedAt.delete(id);
            else uploadFailedAt.set(id, { at: Date.now(), kind: 'unchecked' });
            continue;
          }
          const data = new Uint8Array(read.bytes);
          const mime = AUDIO_MIME[extOf(sample.name)] ?? 'application/octet-stream';
          // Multipart uploads stop at 5 MB; a split drum part of a whole tune is far bigger, so those go up as a resumable upload.
          if (data.byteLength > MULTIPART_LIMIT) await uploadLarge({ ...meta, mimeType: mime }, data, mime);
          else await createFile({ ...meta, mimeType: mime }, data, mime);
        }
      }
      synced.add(id);
      uploadFailedAt.delete(id);
    } catch (e) {
      if (e instanceof DriveAuthError) throw e;
      problems.push({ id, name: sample.name, kind: 'failed' });
      uploadFailedAt.set(id, { at: Date.now(), kind: 'failed' });
      console.warn('sample upload failed', sample.name, e);
    }
  }
  const files = new Map(remote.map((r) => [r.id, r.file]));
  for (const r of plan.download.filter((x) => !deletedMidSync.has(x.id))) {
    const meta = sampleFromFile(files.get(r.id)!);
    const existing = local.find((s) => s.id === r.id);
    try {
      if (existing) await db.putSample({ ...existing, ...meta, uri: existing.uri, size: existing.size });
      else await db.putSample(meta); // audio comes from Drive when the sample is first played (`fetchSampleAudio`)
    } catch (e) {
      problems.push({ id: r.id, name: meta.name, kind: 'failed' });
      console.warn('sample download failed', meta.name, e);
    }
  }
  for (const r of plan.deleteRemote) {
    await trash(r.fileId);
    synced.delete(r.id);
  }
  for (const id of plan.deleteLocal) {
    const sample = local.find((s) => s.id === id);
    if (sample) await deleteSample(sample);
    await deleteLocally(() => db.deleteSample(id));
    synced.delete(id);
  }
  // Audio that this device lacks (another device's sample, a trimmed cache, cleared site data) is not downloaded here: it is fetched from Drive when played.
  if (plan.download.length || plan.deleteLocal.length) setSamples(await db.getSamples());
  // What Drive holds and how big, for the cache trim (a file uploaded in this sync is listed, with its size, next time).
  const driveSizes = new Map(remote.map((r) => [r.id, Number(r.file.size ?? -1)]));
  return { synced: [...synced], problems, driveSizes };
}

async function runSync(manual: boolean) {
  if (!(await driveLinked())) {
    setState({ sync: { state: 'off' } });
    return;
  }
  const startedAt = Date.now();
  const gen = generation;
  setState((st) => ({ sync: { ...st.sync, state: 'syncing', error: undefined, needsSignIn: false } }));
  applying = true;
  deletedMidSync.clear();
  try {
    const memory = await loadMemory();
    const root = await folder('root', 'LOOPVX');
    const [projectsDir, samplesDir] = await Promise.all([folder('projects', 'Projekte', root), folder('samples', 'Samples', root)]);
    const projects = await syncProjects(projectsDir, memory);
    const samples = await syncSamples(samplesDir, memory, manual);
    // Signed out while this sync ran: its lists belong to the old account. Stored, they would make every local
    // project and sample look deleted in the next account's Drive (and the sync would delete them here).
    if (gen !== generation) return;
    // Deletions made while this sync ran stay for the next one.
    await updateMemory((latest) => {
      const pending = (kind: 'projects' | 'samples') => latest[kind].deleted.filter((id) => !memory[kind].deleted.includes(id));
      return {
        projects: { synced: projects, deleted: pending('projects') },
        samples: { synced: samples.synced, deleted: pending('samples') },
        lastSyncAt: startedAt,
      };
    });
    const problems = samples.problems;
    setState({ sync: { state: 'idle', lastSyncAt: Date.now(), warning: problemsText(problems), problems } });
    await trimAudioCache(samples.driveSizes).catch((e) => console.warn('could not trim the audio cache', e));
    const notice = problemsToast(problems, manual);
    if (notice) toast(notice, 'error');
  } catch (e) {
    const needsSignIn = e instanceof DriveAuthError;
    if (needsSignIn) forgetDriveToken();
    setState((st) => ({ sync: { ...st.sync, state: 'error', error: errorText(e), needsSignIn } }));
    if (manual) toast(errorText(e), 'error');
  } finally {
    applying = false;
  }
}

// ---------------- Drive as the master copy: audio on demand, a small cache ----------------

const USED_KEY = 'audioUsed';
const usedNow = new Map<string, number>();
let usedFlushTimer: ReturnType<typeof setTimeout> | null = null;

/** Remember that a sample was just played (the cache removes the longest unused first). Written to storage in batches. */
export function noteAudioUsed(id: string) {
  usedNow.set(id, Date.now());
  if (usedFlushTimer) return;
  usedFlushTimer = setTimeout(() => {
    usedFlushTimer = null;
    void db.getKv<Record<string, number>>(USED_KEY).then((old) => db.setKv(USED_KEY, { ...old, ...Object.fromEntries(usedNow) }));
  }, 5000);
}

let remoteIds: Promise<Map<string, string>> | null = null;
let remoteIdsAt = 0;

/** sample id -> Drive file id of the LOOPVX/Samples copies (one listing shared by everything that loads at the same time). */
function remoteSampleFiles(): Promise<Map<string, string>> {
  if (!remoteIds || Date.now() - remoteIdsAt > 60_000) {
    remoteIdsAt = Date.now();
    remoteIds = (async () => {
      const root = await folder('root', 'LOOPVX');
      const dir = await folder('samples', 'Samples', root);
      return new Map(remoteEntries(await childrenOf(dir), 'sid').map((r) => [r.id, r.fileId]));
    })().catch((e) => {
      remoteIds = null;
      throw e;
    });
  }
  return remoteIds;
}

/** Download a sample's audio from Drive (the SAMPLEVX copy, else the file it was imported from) and keep it in the device cache. */
export async function fetchSampleAudio(sample: Sample): Promise<Sample | undefined> {
  if (!(await driveLinked())) return undefined;
  const fileId = (await remoteSampleFiles()).get(sample.id) ?? sample.driveId;
  if (!fileId) return undefined;
  const data = await download(fileId);
  // The metadata as it is now: a rename or a move made while a big file downloaded must not be written back over,
  // and a sample deleted meanwhile stays deleted (storing it would bring it back, on every device after the next sync).
  const latest = (await db.getSamples()).find((x) => x.id === sample.id);
  if (!latest) return undefined;
  const stored = await storeSampleAudio({ ...latest, uri: undefined }, data, extOf(latest.name));
  setSamples(await db.getSamples());
  return stored;
}

/** A sample's audio bytes: from this device, else fetched from Drive first (the device is only a cache, see trimAudioCache). */
export async function sampleData(sample: Sample): Promise<ArrayBuffer> {
  let local: ArrayBuffer | undefined;
  let localError: unknown;
  try {
    local = await readSampleData(sample);
  } catch (e) {
    localError = e;
  }
  if (local && local.byteLength > 0) return local;

  // An empty local file, or none, is not proof the audio is gone until Drive says so. Not being signed in cannot say that either.
  const localMissing = localError == null || isConfirmedMissing(localError);
  if (!(await driveLinked())) {
    if (!localMissing) throw localError;
    throw new DriveAuthError('Google Drive ist nicht verbunden');
  }
  try {
    const fetched = await fetchSampleAudio(sample);
    if (!fetched) throw localMissing ? new Error(`Audio für "${sample.name}" nicht gefunden`) : localError;
    const data = await readSampleData(fetched);
    if (!data.byteLength) throw localMissing ? new Error(`Audio für "${sample.name}" nicht gefunden`) : localError;
    return data;
  } catch (drive) {
    if (drive instanceof DriveAuthError) throw drive;
    if (!localMissing) throw isConfirmedMissing(drive) ? localError : drive;
    if (isConfirmedMissing(drive)) throw new Error(`Audio für "${sample.name}" nicht gefunden`);
    throw drive;
  }
}

const pinned = new Map<string, number>();

/** Audio a backup or export is reading: the cache trim leaves it on the device until the returned function is called. */
export function pinAudio(ids: Iterable<string>): () => void {
  const list = [...ids];
  for (const id of list) pinned.set(id, (pinned.get(id) ?? 0) + 1);
  return () => {
    for (const id of list) {
      const n = (pinned.get(id) ?? 1) - 1;
      if (n > 0) pinned.set(id, n);
      else pinned.delete(id);
    }
  };
}

/** Keep the audio on this device under `CACHE_LIMIT`: only samples that are safe in Drive, never one the open project plays. */
async function trimAudioCache(driveSizes: ReadonlyMap<string, number>) {
  const samples = await db.getSamples();
  const bytes = await audioBytes(samples);
  const used = { ...(await db.getKv<Record<string, number>>(USED_KEY)), ...Object.fromEntries(usedNow) };
  const entries = [...bytes].map(([id, b]) => ({ id, bytes: b, usedAt: used[id] ?? 0 }));
  const keep = new Set([...usedSampleIds([getState().project]), ...pinned.keys()]);
  const evict = planEviction(entries, driveSizes, keep, CACHE_LIMIT);
  if (!evict.length) return;
  const byId = new Map(samples.map((x) => [x.id, x]));
  for (const id of evict) {
    const sample = byId.get(id);
    if (sample) await deleteSample(sample);
  }
}

/**
 * "Fehlende Samples laden": sync first (this device uploads what Drive lacks and fetches what it lacks), then load every sample
 * of the open project or the library that still has no audio here, from the SAMPLEVX copy or the original Drive file.
 */
export async function loadMissingSamples(): Promise<{ loaded: string[]; missing: string[] }> {
  if (!(await driveLinked())) throw new Error('Nicht mit Google Drive verbunden. Melde dich mit Google an, dann werden die Samples über Drive geholt.');
  await syncNow({ manual: true });
  const root = await folder('root', 'LOOPVX');
  const dir = await folder('samples', 'Samples', root);
  const remote = new Map(remoteEntries(await childrenOf(dir), 'sid').map((r) => [r.id, { fileId: r.fileId, name: r.file.name, file: r.file }]));
  const local = await db.getSamples();
  const byId = new Map(local.map((s) => [s.id, s]));
  // Only what the open project plays: Drive is the master copy and the device a cache, so loading the whole library would fill the
  // device just for the next sync to trim it again.
  const used = usedSampleIds([getState().project]);
  const plan = planMissing(used, local.filter((s) => used.has(s.id)), await samplesWithAudio(local), remote);
  const loaded: string[] = [];
  const missing: string[] = [];
  for (const m of plan) {
    if (m.from === 'none' || !m.fileId) {
      missing.push(m.name);
      continue;
    }
    try {
      const meta = byId.get(m.id) ?? sampleFromFile(remote.get(m.id)!.file);
      await storeSampleAudio({ ...meta, uri: undefined }, await download(m.fileId), extOf(meta.name));
      loaded.push(m.name);
    } catch (e) {
      if (e instanceof DriveAuthError) throw e;
      console.warn('could not load sample', m.name, e);
      missing.push(m.name);
    }
  }
  if (loaded.length) setSamples(await db.getSamples());
  return { loaded, missing };
}

let loadingMissing = false;

/** The button / menu entry: runs `loadMissingSamples` and says what happened. */
export async function runLoadMissing(): Promise<void> {
  if (loadingMissing) return;
  loadingMissing = true;
  toast('Suche fehlende Samples …');
  try {
    const { loaded, missing } = await loadMissingSamples();
    const list = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` und ${names.length - 3} weitere` : ''}`;
    if (!loaded.length && !missing.length) toast('Alle Samples sind auf diesem Gerät.');
    else if (!missing.length) toast(`${loaded.length} Sample(s) aus Google Drive geladen.`);
    else
      toast(
        `${loaded.length ? `${loaded.length} geladen. ` : ''}Noch nicht in Drive: ${list(missing)}. Öffne SAMPLEVX auf dem Gerät, auf dem sie liegen, und tippe dort auch „Fehlende Samples laden“: dann werden sie hochgeladen.`,
        'error',
      );
  } catch (e) {
    toast(errorText(e), 'error');
  } finally {
    loadingMissing = false;
  }
}

/** Sync now (or right after the sync that is already running). */
export function syncNow(opts: { manual?: boolean } = {}): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (running) {
    again = true;
    return running;
  }
  running = runSync(!!opts.manual).finally(() => {
    running = null;
    if (again) {
      again = false;
      scheduleSync(1000);
    }
  });
  return running;
}

export function scheduleSync(delay = DEBOUNCE_MS) {
  if (getState().sync.state === 'off') return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

// Every change of the sync memory goes through this queue, one at a time: deleting a whole folder fires an event per
// sample, and parallel read-modify-writes would lose entries (a deleted sample would then come back from Drive).
let memoryQueue: Promise<void> = Promise.resolve();

function updateMemory(change: (memory: StoredMemory) => StoredMemory | void): Promise<void> {
  memoryQueue = memoryQueue
    .then(async () => {
      const memory = await loadMemory();
      await db.setKv(MEMORY_KEY, change(memory) ?? memory);
    })
    .catch((e) => console.warn('could not update the sync memory', e));
  return memoryQueue;
}

function rememberDeleted(kind: 'projects' | 'samples', id: string): Promise<void> {
  return updateMemory((memory) => {
    if (!memory[kind].deleted.includes(id)) memory[kind].deleted.push(id);
  });
}

/**
 * Forget what was synced, e.g. on sign-out: with another Google account the old account's files
 * would look deleted and take the local copies with them.
 */
export async function resetSync() {
  if (timer) clearTimeout(timer);
  timer = null;
  generation++;
  forgetDriveToken();
  // After the running sync (it now discards its result) and through the memory queue, so nothing written later
  // can bring the old account's lists back.
  await running?.catch(() => {});
  await updateMemory(() => emptyMemory());
  setState({ sync: { state: 'off' } });
}

let started = false;

/** Sync at start-up, after local changes, and whenever the app comes back to the foreground. */
export function startSync() {
  if (started) return;
  started = true;
  onDbChange((change) => {
    // A deletion by the user is remembered even while a sync runs (the sync's own deletions are not); it is sent to Drive by the next pass.
    if (change.deleted && !ownDeletes && (running || applying)) deletedMidSync.add(change.id);
    if (change.deleted && !ownDeletes) void rememberDeleted(change.kind === 'project' ? 'projects' : 'samples', change.id);
    // Writes during a sync are mostly its own; the user's edits in that window get one more pass.
    if (applying) {
      again = true;
      return;
    }
    if (running) again = true;
    else scheduleSync();
  });
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      // Visible: pick up what other devices wrote. Hidden: send the last edits before the tab or app goes away.
      void syncNow();
    });
  } else {
    AppState.addEventListener('change', (s) => {
      if (s === 'active') void syncNow();
    });
  }
  void syncNow();
}
