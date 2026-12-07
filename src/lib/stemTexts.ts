// Texts of the stem separation, worded by the engine the server uses (Demucs on Replicate, or ElevenLabs with its credits).
import { STEMS_ENDPOINT } from '../config';

export type StemEngine = 'demucs' | 'elevenlabs';
export type StemStep = 'upload' | 'separate' | 'download';

export const STEP_TEXT: Record<StemStep, string> = { upload: 'Lade den Tune in deinen Drive-Ordner …', separate: 'Die KI trennt die Stems (dauert 1–3 Minuten) …', download: 'Lade Stem' };

/** One progress line: the step's text plus what it works on ("Lade Stem Bass …"). */
export const stepLine = (step: StemStep, detail?: string) => `${STEP_TEXT[step]}${detail ? ` ${detail} …` : ''}`;

let known: StemEngine | null = null;

/** The engine the server separates with (asked once; ElevenLabs when the answer does not come, the careful wording). */
export async function stemEngine(): Promise<StemEngine> {
  if (known) return known;
  try {
    const res = await fetch(STEMS_ENDPOINT, { method: 'GET' });
    const engine = res.ok ? ((await res.json()) as { engine?: string }).engine : undefined;
    if (engine === 'demucs' || engine === 'elevenlabs') known = engine;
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

/** Longest tune the browser path takes (memory: ~3 GB at 5 minutes on the package's figures). */
export const MAX_LOCAL_MINUTES = 10;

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
  `Gratis: die Trennung läuft auf deinem Computer im Browser${durationSec ? `, ca. ${localMinutes(durationSec, null)} Minuten` : ''} (beim ersten Mal lädt sie das Modell, ${MODEL_MB} MB). Lass den Tab offen. Es gibt 4 Stems: Drums, Bass, Synth + FX und Vocal.`;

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
      return `Trenne auf deinem Computer${step.device === 'webgpu' ? ' (Grafikkarte)' : step.device === 'wasm' ? ' (Prozessor)' : ''}: ${step.done} / ${step.total || '?'} …`;
    case 'save':
      return `Speichere Stem ${step.stem} (Library + Drive) …`;
  }
}
