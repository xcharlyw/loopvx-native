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
