import { vocalGainDb } from './loudness';
import { engine } from '../audio/engine';
import { sampleLengthBars } from '../audio/timing';
import { VOCALS_ENDPOINT } from '../config';
import { db } from '../storage/db';
import type { Sample } from '../types';
import { addClip, createTrack, mapTrack, uid } from './project';
import { newVocalName, vocalTarget } from './vocalTarget';
import { calmSplit, pauseSeconds } from './vocalCalm';
import { deleteSample, storeSampleAudio } from './samples';
import { getState, removeSamples, setClipSelection, setSamples, setState, toast, updateProject } from './store';
import { getSession } from './supabase';
import { serverErrorText } from './driveError';
import { elevenHeaders } from './elevenKey';
import { VOCAL } from './vocalCopy';
import { VOCAL_CHAIN_FULL, hasVocalChain, vocalChainFits, withVocalChain } from './vocalFx';
import { AI_VOCALS_FOLDER, planVocalTake, sampleIdsInOtherProjects } from './vocalTake';
import { stripPartMarkers } from './songParts';

export interface VocalRequest {
  prompt: string;
  lyrics: string;
  bars: number;
  vocalsOnly: boolean;
  /** A cloned voice (lib/voices.ts): the generated vocal is sung in it. */
  voiceId?: string;
  /** Name of that voice, only for the sample name and the message. */
  voiceName?: string;
  /** With a voice the text is spoken in it (a cloned voice does not sing); without, these steer the AI vocal. */
  gender?: 'male' | 'female';
  style?: 'rap' | 'spoken' | 'sing';
  language?: 'de' | 'es' | 'en' | 'pt';
  genre?: string;
  /** Knobs for the spoken voice: expression 0..1, speed 0.7..1.2. "Ruhe" 0..3: stability up to 1, the rest = a bit slower and a rest after every line (vocalCalm.ts). */
  stability?: number;
  expression?: number;
  speed?: number;
  /** Closeness to the cloned original, 0..1. */
  similarity?: number;
  /** Fixed take: the same text and settings with the same seed give the same read. */
  seed?: number;
}

/** Longest text one spoken request takes (mirrors MAX_SPEAK_CHARS in api/vocals.ts). */
export const MAX_SPEAK_CHARS = 2500;

/** The user cancelled. Nothing was left in the project or the library. */
export class VocalAbort extends Error {
  constructor() {
    super('aborted');
    this.name = 'VocalAbort';
  }
}

export const isVocalAbort = (e: unknown): boolean => e instanceof Error && (e.name === 'VocalAbort' || e.name === 'AbortError');

export interface VocalResult {
  sample: Sample;
  trackName: string;
  /** 1-based bar the clip starts on. */
  bar: number;
  clipId: string;
  trackId: string;
  /** Text-to-speech: the clip keeps its natural length until "In Takte einpassen". */
  spoken: boolean;
}

const stopIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new VocalAbort();
};

/** Drop a take that never landed on a clip (cancel, or a failure before the project changed). */
async function discardUnplaced(sample: Sample): Promise<void> {
  const current = getState().samples.find((s) => s.id === sample.id) ?? sample;
  await removeSamples([current], deleteSample).catch(() => undefined);
}

/**
 * Take the replaced sample out of the library. The audio stays on the device so Rückgängig can play the
 * previous clip again (the undo snapshot still names this sample). A sample the user moved or still uses is not passed here.
 */
async function forgetLibrarySample(id: string): Promise<void> {
  await db.deleteSample(id);
  setSamples(getState().samples.filter((s) => s.id !== id));
}

/** Switch the techno vocal chain on and open the clip sheet, where the chop buttons are. */
export function openVocalFxChops(trackId: string, clipId: string) {
  const track = getState().project.tracks.find((t) => t.id === trackId);
  if (track && !hasVocalChain(track)) {
    if (!vocalChainFits(track)) toast(VOCAL_CHAIN_FULL);
    else updateProject((p) => mapTrack(p, trackId, (t) => withVocalChain(t, true)), { reschedule: false });
  }
  setClipSelection(clipId);
  setState({ panel: 'clip', selectedTrackId: trackId });
}

/** Generate a vocal with the ElevenLabs Music API (via api/vocals) and drop it on the vocal track at the playhead. `signal` aborts the request and leaves nothing behind. */
export async function generateVocal(req: VocalRequest, opts: { signal?: AbortSignal } = {}): Promise<VocalResult> {
  const signal = opts.signal;
  const { project, cursor } = getState();
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  // [Strophe] / [Hook] / [Break] stay in the editor. The voice gets the lyric lines only.
  const lyrics = stripPartMarkers(req.lyrics);
  const spokenText = (lyrics.trim() || req.prompt.trim()).length;
  if (req.voiceId && spokenText > MAX_SPEAK_CHARS) throw new Error(`Der Text ist zu lang: ${spokenText} von höchstens ${MAX_SPEAK_CHARS} Zeichen. Teile ihn in zwei Teile.`);
  stopIfAborted(signal);

  // Ruhe above 100 %: ElevenLabs gets full stability, the voice speaks a little slower and the server leaves a pause after every line (no stretched take)
  const calm = req.voiceId ? calmSplit(req.stability) : { stability: req.stability, pauseBeats: 0, slow: 1 };

  let res: Response;
  try {
    res = await fetch(VOCALS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) },
      body: JSON.stringify({ prompt: req.prompt, lyrics, bars: req.bars, vocalsOnly: req.vocalsOnly, voiceId: req.voiceId, speak: !!req.voiceId, gender: req.gender, style: req.style, language: req.language, genre: req.genre, stability: calm.stability, pause: pauseSeconds(calm.pauseBeats, project.bpm), expression: req.expression, speed: req.speed === undefined ? (calm.slow < 1 ? calm.slow : undefined) : req.speed * calm.slow, similarity: req.similarity, seed: req.seed, bpm: project.bpm, key: project.key }),
      signal,
    });
  } catch (e) {
    if (isVocalAbort(e)) throw new VocalAbort();
    throw e;
  }
  stopIfAborted(signal);
  if (!res.ok) {
    throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), VOCAL.generateFailed));
  }
  if (req.voiceId && res.headers.get('x-voice-id') !== req.voiceId) {
    throw new Error('Die geklonte Stimme wurde vom Server nicht angewendet (die Funktion ist noch nicht auf dem neuesten Stand). Bitte kurz warten und noch einmal versuchen.');
  }
  const ext = (res.headers.get('content-type') ?? '').includes('wav') ? 'wav' : 'mp3';
  const data = await res.arrayBuffer();
  stopIfAborted(signal);

  const id = `vocal:${uid()}`;
  const short = req.prompt.slice(0, 32).replace(/[^\w\s-]/g, '').trim() || 'vocal';
  const spoken = !!req.voiceId;
  const sample = await storeSampleAudio(
    { id, name: `${spoken ? `${VOCAL.voice} ${req.voiceName ?? ''} – ` : 'AI Vocal – '}${short}.${ext}`, category: 'vocal', ...(spoken ? {} : { bpm: project.bpm, key: project.key }), folder: AI_VOCALS_FOLDER, addedAt: Date.now() },
    data,
    ext,
  );
  setSamples([...getState().samples.filter((x) => x.id !== id), sample]);

  const bar0 = Math.floor(cursor);
  let trackName = '';
  let trackId = '';
  let clipId = '';
  let committed = false;
  try {
    stopIfAborted(signal);
    const buffer = await engine.loadBuffer(id);
    stopIfAborted(signal);
    // every new vocal is brought to one level (the answers of ElevenLabs differ a lot), through the clip gain
    const matchDb = vocalGainDb(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
    // generated vocals are cut to the chosen bars; spoken ones keep their natural length (rounded up to whole bars)
    const length = spoken ? Math.max(1, Math.ceil(sampleLengthBars(buffer.duration, project.bpm, sample.bpm))) : Math.min(req.bars, sampleLengthBars(buffer.duration, project.bpm, sample.bpm));
    let keptIds = new Set<string>();
    try {
      keptIds = sampleIdsInOtherProjects(await db.getProjects(), getState().project.id);
    } catch {
      keptIds = new Set();
    }
    stopIfAborted(signal);
    const clip = { id: uid(), sampleId: id, start: bar0, length, offset: 0, ...(matchDb ? { gainDb: matchDb } : {}) };
    clipId = clip.id;
    let dropSampleId: string | null = null;
    // One project update: a previous AI vocal at this track and bar is replaced, otherwise the clip is added.
    updateProject((p) => {
      const target = vocalTarget(p, getState().selectedTrackId);
      if (target) {
        trackId = target.id;
        trackName = target.name;
        const plan = planVocalTake(p, getState().samples, target.id, clip, keptIds);
        dropSampleId = plan.dropSampleId;
        return plan.project;
      }
      const track = createTrack('vocal', p.sceneCount, newVocalName(p));
      trackId = track.id;
      trackName = track.name;
      return addClip({ ...p, tracks: [...p.tracks, track] }, track.id, clip);
    });
    committed = true;
    if (dropSampleId) await forgetLibrarySample(dropSampleId);
    setState({ selectedTrackId: trackId });
    return { sample, trackName, bar: bar0 + 1, clipId, trackId, spoken };
  } catch (e) {
    if (!committed) await discardUnplaced(sample);
    if (isVocalAbort(e)) throw new VocalAbort();
    throw e;
  }
}
