// Texts of the stem separation, worded by the engine the server uses (Demucs on Replicate, or ElevenLabs with its credits).
import { STEMS_ENDPOINT } from '../config';

export type StemEngine = 'demucs' | 'elevenlabs';
export type StemStep = 'upload' | 'separate' | 'download';

export const STEP_TEXT: Record<StemStep, string> = { upload: 'Lade den Tune in deinen Drive-Ordner …', separate: 'Die KI trennt die Stems (dauert 1–3 Minuten) …', download: 'Lade Stem' };

/** One progress line: the step's text plus what it works on ("Lade Stem Bass …"). */
export const stepLine = (step: StemStep, detail?: string) => `${STEP_TEXT[step]}${detail ? ` ${detail} …` : ''}`;

/** The answer per own-key state (a key added or removed changes it: a user not on the allow list with an own key pays ElevenLabs). */
const known = new Map<boolean, StemEngine>();

/** Session token and own ElevenLabs key for the question (loaded lazily: this module is also used by pure tests). */
async function callerHeaders(): Promise<Record<string, string>> {
  try {
    const [{ getSession }, { elevenHeaders }] = await Promise.all([import('./supabase'), import('./elevenKey')]);
    const session = await getSession();
    return session ? { Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) } : {};
  } catch {
    return {};
  }
}

/** The engine the server separates with for this user (ElevenLabs when the answer does not come: the careful wording). */
export async function stemEngine(): Promise<StemEngine> {
  try {
    const headers = await callerHeaders();
    const own = 'x-elevenlabs-key' in headers;
    const cached = known.get(own);
    if (cached) return cached;
    const res = await fetch(STEMS_ENDPOINT, { method: 'GET', headers });
    const engine = res.ok ? ((await res.json()) as { engine?: string }).engine : undefined;
    if (engine === 'demucs' || engine === 'elevenlabs') known.set(own, engine);
    return engine === 'demucs' ? 'demucs' : 'elevenlabs';
  } catch {
    return 'elevenlabs';
  }
}

/** The sentence about the cost in the confirms. */
export const costText = (engine: StemEngine) =>
  engine === 'demucs' ? 'Die Trennung läuft über Demucs (offenes Modell), ohne ElevenLabs-Credits.' : 'Das kostet ElevenLabs-Credits (wie die AI Vocals).';

// ---------------- free separation in the browser (SCNet, see stemsBrowser.web.ts) ----------------

/** Where the separation runs: on this computer in the browser (free) or on the server (Demucs on Replicate / ElevenLabs). */
export type StemMode = 'browser' | 'server';

/** The browser path's 4 stems by the model's names, in our stem labels (no Keys / Gitarre: SCNet is a 4-stem model). */
export const BROWSER_STEMS: Record<string, string> = { drums: 'Drums', bass: 'Bass', other: 'Synth + FX', vocals: 'Vocal' };

/** The size of the model file (downloaded once, then kept in the browser's cache). */
export const MODEL_MB = 13;

/**
 * Longest tune the browser path takes. The model runs in pieces of CHUNK_SEC, each in a fresh worker (its WebAssembly heap is
 * freed after every piece, so the ~3 GB peak the package measures does not grow with the tune), but the tune and its 4 stereo
 * stems stay in the page: about 0.9 GB at 8 minutes (4 stems x 2 channels x 8 min x 44.1 kHz x 4 bytes + the input).
 */
export const MAX_LOCAL_MINUTES = 8;
/** Length of one piece the worker separates (seconds) and how much neighbouring pieces overlap for the crossfade. */
export const CHUNK_SEC = 60;
export const CHUNK_OVERLAP_SEC = 4;

/** m:ss of a duration in seconds. */
export const minSec = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/** A tune longer than MAX_LOCAL_MINUTES: the app offers the server instead. */
export class TooLongForBrowser extends Error {
  constructor(readonly durationSec: number) {
    super(
      `Der Tune ist ${minSec(durationSec)} lang: der Browser trennt Tunes bis ${MAX_LOCAL_MINUTES} Minuten, sonst reicht der Speicher nicht. Trenne ihn auf dem Server (Library → Stems → „Server“).`,
    );
    this.name = 'TooLongForBrowser';
  }
}

export interface BrowserEnv {
  web: boolean;
  /** iPhone, iPad, Android: not enough memory for the model */
  mobile: boolean;
  worker: boolean;
  wasm: boolean;
}

/** Can this device separate in the browser at all? */
export const canSeparateLocally = (env: BrowserEnv) => env.web && !env.mobile && env.worker && env.wasm;

/** The mode to use: the user's choice where it is possible, else the browser on a computer and the server elsewhere. */
export const stemModeFor = (chosen: StemMode | null | undefined, env: BrowserEnv): StemMode => (!canSeparateLocally(env) ? 'server' : (chosen ?? 'browser'));

/** Rough minutes for a tune in the browser: about real time with WebGPU, twice that on the CPU (package figures, a busy 14-core Mac). */
export const localMinutes = (durationSec: number, gpu: boolean | null) => {
  const lo = Math.max(1, Math.round((durationSec / 60) * 0.9));
  const hi = Math.max(lo + 1, Math.round((durationSec / 60) * (gpu === true ? 1.3 : 2)));
  return `${lo}–${hi}`;
};

export const browserCostText = (durationSec?: number) =>
  `Gratis: die Trennung läuft auf deinem Computer im Browser${durationSec ? `, ca. ${localMinutes(durationSec, null)} Minuten` : ''} (beim ersten Mal lädt sie das Modell, ${MODEL_MB} MB). Lass den Tab offen. Tunes bis ${MAX_LOCAL_MINUTES} Minuten. Es gibt 4 Stems: Drums, Bass, Synth + FX und Vocal.`;

/** Progress of the browser path as one line. */
export type LocalStep =
  | { phase: 'decode' }
  | { phase: 'download'; done: number; total: number }
  | { phase: 'separate'; done: number; total: number; device?: string }
  | { phase: 'save'; stem: string };

export function localStepLine(step: LocalStep): string {
  const pct = (done: number, total: number) => (total > 0 ? ` ${Math.min(100, Math.round((done / total) * 100))} %` : '');
  switch (step.phase) {
    case 'decode':
      return 'Lese den Tune …';
    case 'download':
      return `Lade das Trenn-Modell (einmalig, ${MODEL_MB} MB)${pct(step.done, step.total)} …`;
    case 'separate':
      return `Trenne auf deinem Computer${step.device === 'webgpu' ? ' (Grafikkarte)' : step.device === 'wasm' ? ' (Prozessor)' : ''}${pct(step.done, step.total)} …`;
    case 'save':
      return `Speichere Stem ${step.stem} (Library + Drive) …`;
  }
}
