import type { ExportProgress } from './exportProgress';
import type { SyncProblem } from './syncNotice';
import { useSyncExternalStore } from 'react';
import { engine } from '../audio/engine';
import { db } from '../storage/db';
import type { Project, Sample } from '../types';
import { History } from './history';
import { withNameKeys } from './libraryFilter';
import { createProject, invalidateFrozen, isProject, repairProject } from './project';
import { migrateVocalChains } from './vocalFx';
import { samplesUndoRestores } from './vocalTake';
import { clampUiScale } from './uiScale';
import { DEFAULT_CC_MAP, cleanCcMap, type CcMap, type CcTarget } from './midiIn';
import type { MidiPort } from '../audio/midiOutMath';
import { DEFAULT_REC_SETTINGS, clampRecSettings, type RecSettings } from './recordingMath';
import type { WinRect } from './windows';
import type { BrowserCat } from './browser';
import { cleanUserPresets, type UserDevicePreset } from './userPresets';
import type { VocalDraft } from './songtext';

export type View = 'arrange' | 'session';
/** Size of the open panel: full, half (docked below, the arrangement stays usable) or only its title bar. */
export type SheetSize = 'full' | 'half' | 'bar';
export type Panel = 'none' | 'library' | 'mixer' | 'projects' | 'clip' | 'track' | 'export' | 'piano' | 'instrument' | 'devices' | 'notefx' | 'automation' | 'arranger' | 'markers' | 'shortcuts' | 'menu' | 'slice' | 'record' | 'midi' | 'eleven' | 'community' | 'plugins' | 'songtext' | 'notes' | 'melodytrain' | 'settings' | 'create' | 'packs';
/** Tabs of the Community panel. */
export type CommunityTab = 'chats' | 'samples' | 'people';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  /** A button on the toast (stays long enough to tap). */
  action?: ToastAction;
}

export interface SyncStatus {
  /** off: not signed in with Drive access. */
  state: 'off' | 'idle' | 'syncing' | 'error';
  lastSyncAt?: number;
  error?: string;
  /** Samples the last sync could not upload: one line and the list, shown in Einstellungen (toasted only on a manual sync). */
  warning?: string;
  problems?: SyncProblem[];
  /** The error needs a new Google sign-in (Drive access revoked or expired). */
  needsSignIn?: boolean;
}

export interface AppState {
  project: Project;
  samples: Sample[];
  /** Empty library folders the user made (folders that hold samples need no entry). */
  folders: string[];
  view: View;
  panel: Panel;
  sheetSize: SheetSize;
  /** 1 = a full-size panel as is; below 1 it is docked at that fraction of its full height (dragged with the handle). */
  sheetScale: number;
  /** What a running stem separation is doing (shown in the Library), null when none runs. */
  stemStatus: string | null;
  /** where stems are separated (Library → Stems): null = the device's default (browser on a computer, server elsewhere) */
  stemMode: 'browser' | 'server' | null;
  /** The progress card of a long export (0..1), null when none runs. */
  exportProgress: ExportProgress | null;
  /** A library folder the Library should open (set after stems arrive), consumed by the Library. */
  libraryJump: string | null;
  /** Wide screens: the Library as Live's browser column on the left (independent of the open panel). */
  browserOpen: boolean;
  communityTab: CommunityTab;
  /** The browser's category or place (sidebar of the Library). */
  browserCat: BrowserCat;
  /** Wide screens: the browser column's width as the user dragged it (null = the default for the window), a per-device preference. */
  browserW: number | null;
  /** The user's own device presets (the save button of a device card), a per-device preference. */
  devicePresets: UserDevicePreset[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  /** More clips selected together with `selectedClipId` (multi-selection: Shift/Cmd/Ctrl-click, or the multi-select mode on touch). */
  extraClipIds: string[];
  /** The primary clip the extras were selected with: they count only while it is still the primary one. */
  extraHead: string | null;
  /** Taps on clips add to / remove from the selection instead of replacing it. */
  multiSelect: boolean;
  /** The AI Vocals sheet (PromptBar) is open. */
  vocalsOpen: boolean;
  /** A song text the AI Songtext tool sent to AI Vocals ("In AI Vocals"); the PromptBar takes it into its fields. */
  vocalDraft: VocalDraft | null;
  /** Ableton's automation mode (A): every track shows a curve over its clips, and touches edit the curve instead of the clips. */
  autoMode: boolean;
  /** Ableton's draw mode (B): a drag over an automation curve draws the line freehand instead of moving points. */
  drawMode: boolean;
  /** Arrangement snap: whole bars, beats (1/4 bar) or off (fine). */
  snap: 'bar' | 'beat' | 'off';
  /** Wide screens: the plugin windows (Sound, Geräte, MIDI-Effekte) floating above the arrangement; the last one is in front. */
  windows: WinRect[];
  /** Where each plugin window was when it was closed, so it opens there again. */
  winMemory: Partial<Record<WinRect['id'], WinRect>>;
  /** What the device panel shows: the selected track's chain or the master bus. */
  devicesFor: 'track' | 'master';
  /** Playhead when stopped (bars). */
  cursor: number;
  /** Timeline zoom: pixels per bar. */
  zoom: number;
  /** Library sample armed for placing into the session grid. */
  armedSampleId: string | null;
  /** The sample the Slice panel cuts up. */
  sliceSampleId: string | null;
  toasts: Toast[];
  ready: boolean;
  canUndo: boolean;
  canRedo: boolean;
  sync: SyncStatus;
  /** Metronome during playback (a per-device preference, not part of the project). */
  metronome: boolean;
  /** Recording onto a track: null when idle. `count` = the count-in, `rec` = the take runs, `saving` = the take is being stored. */
  recording: { phase: 'count' | 'rec' | 'saving'; trackId: string | null; startBar: number; startedAt: number } | null;
  /** Count-in bars (0 = none) and the device latency in ms the take is moved earlier by; a per-device preference. */
  recSettings: RecSettings;
  /** MIDI controller: whether the browser can do it, whether it is switched on, the connected inputs, the last thing heard and the CC being learned. */
  /**
   * MIDI in and out. `outputs` are the connected output ports, `out` the one notes are sent to (the chosen one, else picked
   * automatically), `outPref` the user's choice (kept per device), `outOffsetMs` shifts the sent notes against the audio.
   */
  midi: {
    supported: boolean;
    enabled: boolean;
    inputs: string[];
    last: string;
    learn: CcTarget | null;
    outputs: MidiPort[];
    out: MidiPort | null;
    outPref: MidiPort | null;
    outOffsetMs: number;
    /** Remote control over MIDI channel 16 (a Deskimon robot or any controller runs commands, transport, tempo); a per-device preference. */
    remote: boolean;
  };
  /** Controller knob (CC number) -> parameter of the selected track; a per-device preference. */
  ccMap: CcMap;
  /** Audition level in dB (Library / Drive browser), a per-device preference like the metronome. */
  previewDb: number;
  /** Size of the whole interface, 1 / 0.9 / 0.8 / 0.7 (web zoom), a per-device preference. */
  uiScale: number;
}

let state: AppState = {
  project: createProject(),
  samples: [],
  folders: [],
  view: 'arrange',
  panel: 'none',
  sheetSize: 'full',
  sheetScale: 1,
  stemStatus: null,
  stemMode: null,
  exportProgress: null,
  libraryJump: null,
  browserOpen: false,
  communityTab: 'chats',
  browserCat: 'samples',
  browserW: null,
  devicePresets: [],
  selectedTrackId: null,
  selectedClipId: null,
  extraClipIds: [],
  extraHead: null,
  multiSelect: false,
  vocalsOpen: false,
  vocalDraft: null,
  autoMode: false,
  drawMode: false,
  snap: 'bar',
  windows: [],
  winMemory: {},
  devicesFor: 'track',
  cursor: 0,
  zoom: 56,
  armedSampleId: null,
  sliceSampleId: null,
  toasts: [],
  ready: false,
  canUndo: false,
  canRedo: false,
  sync: { state: 'off' },
  metronome: false,
  recording: null,
  recSettings: DEFAULT_REC_SETTINGS,
  midi: { supported: false, enabled: false, inputs: [], last: '', learn: null, outputs: [], out: null, outPref: null, outOffsetMs: 0, remote: false },
  ccMap: { ...DEFAULT_CC_MAP },
  previewDb: 0,
  uiScale: 1,
};

const listeners = new Set<() => void>();

/** Every selected clip id: the primary one plus the extras (none when nothing is selected). */
export function selectedClipIds(s: Pick<AppState, 'selectedClipId' | 'extraClipIds' | 'extraHead'> = state): string[] {
  if (!s.selectedClipId) return [];
  const extras = s.extraHead === s.selectedClipId ? s.extraClipIds : [];
  return [s.selectedClipId, ...extras.filter((id) => id !== s.selectedClipId)];
}

/** Select `primary` and, with it, `extras` (a multi-selection). */
export function setClipSelection(primary: string | null, extras: string[] = []) {
  setState({ selectedClipId: primary, extraClipIds: extras, extraHead: primary });
}

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

/** Called after every state change (the live collaboration watches the project with it). */
export function subscribeStore(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
    // Server snapshot: the web build is pre-rendered in Node, where React needs
    // it (without it the whole page bailed out to client rendering, error #419).
    () => selector(state),
  );
}

// ---------------- project updates + autosave ----------------

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

/** What undo restores: the project plus the sample tempos and warp modes (warping is stored on the sample). */
interface Snapshot {
  project: Project;
  samples: Sample[];
}

const history = new History<Snapshot>();

function syncHistory() {
  setState({ canUndo: history.canUndo, canRedo: history.canRedo });
}

function commit(project: Project, reschedule: boolean) {
  setState({ project });
  engine.syncMixer(project);
  if (reschedule) {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void engine.refresh(getState().project), 120);
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persist(getState().project), 800);
}

/**
 * Take someone else's change of the shared project (live collaboration): saved and heard like an edit, but no undo step of its own
 * (undo stays for your own edits).
 */
export function applyRemoteProject(project: Project) {
  commit(project, true);
}

/** Remember the current state as an undo step. Call before changing something that is not a project update. */
export function recordHistory(opts: { continuous?: boolean } = {}) {
  history.record({ project: state.project, samples: state.samples }, opts);
  syncHistory();
}

/** Drop the undo step recorded by `recordHistory` (the gesture it was for changed nothing in the end). */
export function discardLastHistory() {
  history.discardLast();
  syncHistory();
}

/**
 * The one way to change the project. Changes with reschedule:false (faders, names, mute/solo, tempo)
 * come in bursts and merge into one undo step per burst; `merge` does the same for a burst that
 * must also be heard right away (a clip gain fader).
 */
export function updateProject(fn: (p: Project) => Project, opts: { reschedule?: boolean; merge?: boolean; record?: boolean } = {}) {
  const before = state.project;
  const edited = fn(before);
  // A frozen track whose sound was edited thaws: its render would no longer match.
  const { project: changed, thawed } = invalidateFrozen(before, edited);
  if (thawed.length) toast(`${thawed.map((n) => `„${n}“`).join(', ')} ${thawed.length > 1 ? 'wurden' : 'wurde'} aufgetaut, weil sich der Klang geändert hat.`);
  // `record: false`: the caller already recorded the undo step (a drag records once, however long it takes).
  if (changed !== before && opts.record !== false) {
    history.record({ project: before, samples: state.samples }, { continuous: opts.merge ?? opts.reschedule === false });
  }
  commit({ ...changed, updatedAt: Date.now() }, opts.reschedule !== false);
  syncHistory();
}

function restore(entry: Snapshot) {
  const back = samplesUndoRestores(entry.samples, state.samples, entry.project);
  if (back.length) {
    setSamples([...state.samples, ...back]);
    void db.putSamples(back);
  }
  for (const old of entry.samples) {
    const current = state.samples.find((x) => x.id === old.id);
    if (current && (current.bpm !== old.bpm || current.warp !== old.warp)) void upsertSample({ ...current, bpm: old.bpm, warp: old.warp });
  }
  const { project } = entry;
  const clipIds = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const selectedClipId = state.selectedClipId && clipIds.has(state.selectedClipId) ? state.selectedClipId : null;
  const hasTrack = project.tracks.some((t) => t.id === state.selectedTrackId);
  setState({ selectedClipId, selectedTrackId: hasTrack ? state.selectedTrackId : (project.tracks[0]?.id ?? null) });
  commit({ ...project, updatedAt: Date.now() }, true);
  syncHistory();
}

export function undo() {
  const entry = history.undo({ project: state.project, samples: state.samples });
  if (entry) restore(entry);
}

export function redo() {
  const entry = history.redo({ project: state.project, samples: state.samples });
  if (entry) restore(entry);
}

async function persist(project: Project) {
  await db.putProject(project);
  await db.setKv('lastProjectId', project.id);
}

/** Write a pending autosave right away (before a sync reads the saved projects). */
export async function flushSave() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  await persist(state.project);
}

/** Repair, then tag a Techno-Vocal-FX chain that was saved before the tag existed. */
const prepareProject = (loaded: Project): Project => migrateVocalChains(repairProject(loaded));

/**
 * Swap in a newer copy of the open project (synced from another device) without closing panels.
 * Undo steps belonged to the old copy, so they go.
 */
export function replaceOpenProject(loaded: Project) {
  const project = prepareProject(loaded);
  history.clear();
  syncHistory();
  const clipIds = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const hasTrack = project.tracks.some((t) => t.id === state.selectedTrackId);
  setState({
    project,
    selectedClipId: state.selectedClipId && clipIds.has(state.selectedClipId) ? state.selectedClipId : null,
    selectedTrackId: hasTrack ? state.selectedTrackId : (project.tracks[0]?.id ?? null),
  });
  engine.syncMixer(project);
  void engine.refresh(project);
}

export async function openProject(loaded: Project) {
  const project = prepareProject(loaded);
  engine.stop();
  history.clear();
  syncHistory();
  setState({ project, selectedClipId: null, selectedTrackId: project.tracks[0]?.id ?? null, cursor: 0, panel: 'none' });
  engine.syncMixer(project);
  await db.setKv('lastProjectId', project.id);
}

// ---------------- samples ----------------

export function setSamples(samples: Sample[]) {
  engine.setSamples(samples);
  setState({ samples });
}

/** Save a sample's metadata. `touch: false` for facts that are the same on every device (duration). */
export async function upsertSample(sample: Sample, opts: { touch?: boolean } = {}): Promise<void> {
  const next = opts.touch === false ? sample : { ...sample, updatedAt: Date.now() };
  await db.putSample(next);
  const others = state.samples.filter((s) => s.id !== next.id);
  setSamples([...others, next]);
}

/** Several samples changed at once (e.g. moved to another folder): one storage write, one state update. */
export async function upsertSamples(changed: Sample[]): Promise<void> {
  if (!changed.length) return;
  const now = Date.now();
  const next = changed.map((s) => ({ ...s, updatedAt: now }));
  await db.putSamples(next);
  const ids = new Set(next.map((s) => s.id));
  setSamples([...state.samples.filter((s) => !ids.has(s.id)), ...next]);
}

/** Removes samples for good: their audio, their library entry and (via the sync) their copy in Drive. */
export async function removeSamples(list: Sample[], deleteAudio: (s: Sample) => Promise<void>): Promise<void> {
  if (!list.length) return;
  for (const s of list) await deleteAudio(s).catch((e) => console.warn('could not delete audio', s.name, e));
  await db.deleteSamples(list.map((s) => s.id));
  const gone = new Set(list.map((s) => s.id));
  setSamples(state.samples.filter((s) => !gone.has(s.id)));
}

/** The user's empty library folders. */
export function setFolders(folders: string[]) {
  setState({ folders });
  void db.setKv('folders', folders);
}

engine.onDuration = (id, duration) => {
  const s = state.samples.find((x) => x.id === id);
  if (s) void upsertSample({ ...s, duration }, { touch: false });
};

// ---------------- metronome ----------------

export function setMetronome(on: boolean) {
  engine.setMetronome(on);
  setState({ metronome: on });
  void db.setKv('metronome', on);
}

export function setRecSettings(patch: Partial<RecSettings>) {
  const next = clampRecSettings({ ...getState().recSettings, ...patch });
  setState({ recSettings: next });
  void db.setKv('recSettings', next);
}

export function setCcMap(map: CcMap) {
  setState({ ccMap: map });
  void db.setKv('ccMap', map);
}

export function setUiScale(v: number) {
  const scale = clampUiScale(v);
  setState({ uiScale: scale });
  void db.setKv('uiScale', scale);
}

export function setBrowserW(w: number | null) {
  setState({ browserW: w });
  void db.setKv('browserW', w);
}

export function setDevicePresets(list: UserDevicePreset[]) {
  setState({ devicePresets: list });
  void db.setKv('devicePresets', list);
}

export function setStemMode(mode: 'browser' | 'server') {
  setState({ stemMode: mode });
  void db.setKv('stemMode', mode);
}

export function setPreviewDb(level: number) {
  const v = Math.max(-24, Math.min(6, Math.round(level * 2) / 2));
  engine.setPreviewDb(v);
  setState({ previewDb: v });
  void db.setKv('previewDb', v);
}

// ---------------- toasts ----------------

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: ToastAction) {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts, { id, text, kind, ...(action ? { action } : {}) }] }));
  setTimeout(() => dismissToast(id), action ? 8000 : kind === 'error' ? 6000 : 3000);
}

export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------- boot ----------------

/** Stored as the last project id to make the next start open a fresh project (error screen escape). */
export const START_BLANK = '__start-blank__';

export async function boot() {
  const [samples, projects, lastId, metronome, previewDb, folders, uiScale, recSettings, ccMap, browserW, devicePresets, stemMode] = await Promise.all([
    db.getSamples(),
    db.getProjects(),
    db.getKv<string>('lastProjectId'),
    db.getKv<boolean>('metronome'),
    db.getKv<number>('previewDb'),
    db.getKv<string[]>('folders'),
    db.getKv<number>('uiScale'),
    db.getKv<Partial<RecSettings>>('recSettings'),
    db.getKv<unknown>('ccMap'),
    db.getKv<number>('browserW'),
    db.getKv<unknown>('devicePresets'),
    db.getKv<string>('stemMode'),
  ]);
  if (Array.isArray(folders)) setState({ folders });
  setState({ uiScale: clampUiScale(uiScale), recSettings: clampRecSettings(recSettings), ccMap: cleanCcMap(ccMap), devicePresets: cleanUserPresets(devicePresets), browserW: typeof browserW === 'number' && Number.isFinite(browserW) ? browserW : null });
  if (stemMode === 'browser' || stemMode === 'server') setState({ stemMode });
  if (metronome) setMetronome(true);
  if (typeof previewDb === 'number' && Number.isFinite(previewDb)) setPreviewDb(previewDb);
  // Keys the name parser learned to read later ("AMin", "D#Min"): filled in once and stored.
  const keyed = withNameKeys(samples);
  if (keyed.length) void db.putSamples(keyed).catch(() => undefined);
  const ids = new Set(keyed.map((s) => s.id));
  setSamples(keyed.length ? [...samples.filter((s) => !ids.has(s.id)), ...keyed] : samples);
  // Damaged entries (never written by this app, but storage can be edited) are skipped, not fatal.
  const valid = projects.filter(isProject);
  if (valid.length < projects.length) toast(`${projects.length - valid.length} beschädigte(s) Projekt(e) übersprungen.`, 'error');
  const last = lastId === START_BLANK ? undefined : (valid.find((p) => p.id === lastId) ?? valid[0]);
  if (last) setState({ project: prepareProject(last) });
  setState({ ready: true, selectedTrackId: getState().project.tracks[0]?.id ?? null });
  engine.syncMixer(getState().project);
}
