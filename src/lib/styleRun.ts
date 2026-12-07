import { useSyncExternalStore } from 'react';
import { engine } from '../audio/engine';
import { encodeWav } from '../audio/wav';
import { STYLE_ENDPOINT } from '../config';
import { db } from '../storage/db';
import type { Note, Sample } from '../types';
import { serverErrorText } from './driveError';
import type { ScaleName } from './melody';
import { sampleSource } from './samples';
import { EMPTY_PROFILE, cleanProfile, learnKept, parseStyleTrack, riffFeatures, withTrack, withoutTrack, type StyleProfile } from './styleProfile';
import { getSession } from './supabase';
import { fetchSampleAudio } from './sync';
import { monoClip } from './voiceClip';

// The "brain" at runtime: the style profile (kv `styleProfile`, a per-device preference like the vocal presets), learning from tunes
// (an excerpt of each goes to api/style.ts) and from kept MIDI ideas, and whether the arranger / lyric ideas use it (kv `styleUse`).

/** 60 s at 16 kHz mono 16-bit = 1.9 MB, well under the 4.4 MB a function accepts. */
const EXCERPT_SECONDS = 60;
/** Where the excerpt starts: past the intro, usually in the first drop or its build. */
const EXCERPT_AT = 0.33;

interface BrainState {
  profile: StyleProfile;
  use: boolean;
  loaded: boolean;
}

let state: BrainState = { profile: EMPTY_PROFILE, use: true, loaded: false };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let loading: Promise<void> | null = null;
/** Reads the profile once (the first panel that needs it). */
export function loadBrain(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      const [profile, use] = await Promise.all([db.getKv<unknown>('styleProfile'), db.getKv<boolean>('styleUse')]);
      state = { profile: cleanProfile(profile), use: use !== false, loaded: true };
      emit();
    })().catch(() => {
      state = { ...state, loaded: true };
      emit();
    });
  }
  return loading;
}

export const brain = () => state;

export function useBrain(): BrainState {
  if (!state.loaded) void loadBrain();
  return useSyncExternalStore(subscribe, () => state, () => state);
}

async function save(profile: StyleProfile) {
  state = { ...state, profile };
  emit();
  await db.setKv('styleProfile', profile);
}

export async function setBrainUse(use: boolean) {
  state = { ...state, use };
  emit();
  await db.setKv('styleUse', use);
}

/** The profile when the user lets the AI use it, else null (for requests to Gemini). */
export async function activeProfile(): Promise<StyleProfile | null> {
  await loadBrain();
  return state.use && state.profile.tracks.length ? state.profile : null;
}

export async function forgetAll() {
  await save(EMPTY_PROFILE);
}

export async function forgetTune(sampleId: string) {
  await save(withoutTrack(state.profile, sampleId));
}

/** A kept piano roll idea teaches the brain its rhythm and contour. */
export async function learnFromNotes(notes: Note[], root: number, scale: ScaleName): Promise<boolean> {
  await loadBrain();
  const idea = riffFeatures(notes, root, scale);
  if (!idea) return false;
  await save(learnKept(state.profile, idea));
  return true;
}

/** Decodes a library sample, fetching its audio from Drive first when the device has only the metadata. */
export async function decode(sample: Sample): Promise<AudioBuffer> {
  try {
    return await engine.decodePreview(await sampleSource(sample));
  } catch {
    // The device is only a cache (Drive is the master copy): fetch the audio first.
    const fetched = await fetchSampleAudio(sample).catch(() => undefined);
    if (!fetched) throw new Error(`„${sample.name}“ ist auf diesem Gerät nicht da und konnte nicht aus Drive geladen werden.`);
    return engine.decodePreview(await sampleSource(fetched));
  }
}

/** Gemini listens to one tune (an excerpt) and the description joins the profile. */
export async function learnTune(sample: Sample): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  await loadBrain();
  const buffer = await decode(sample);
  const from = Math.floor(Math.max(0, Math.min(buffer.duration - EXCERPT_SECONDS, buffer.duration * EXCERPT_AT)) * buffer.sampleRate);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).subarray(from));
  const clip = monoClip(channels, buffer.sampleRate, 16000, EXCERPT_SECONDS);
  if (clip.data.length / clip.sampleRate < 10) throw new Error(`„${sample.name}“ ist zu kurz zum Lernen.`);
  const wav = encodeWav({ sampleRate: clip.sampleRate, channels: [clip.data] });
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'excerpt.wav');
  form.append('name', sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''));
  if (sample.bpm) form.append('bpm', String(sample.bpm));
  if (sample.key) form.append('key', sample.key);
  const res = await fetch(STYLE_ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` }, body: form });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Lernen fehlgeschlagen'));
  const { analysis } = (await res.json()) as { analysis?: unknown };
  const track = parseStyleTrack(analysis, sample.id, sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''));
  if (!track) throw new Error('Gemini hat keine brauchbare Beschreibung geliefert.');
  await save(withTrack(state.profile, track));
}

/** Learns several tunes one after the other (each saved at once, so a stop keeps what was learned). */
export async function learnTunes(samples: Sample[], onStep: (done: number, name: string) => void, cancelled: () => boolean): Promise<{ learned: number; failed: string[] }> {
  const failed: string[] = [];
  let learned = 0;
  for (let i = 0; i < samples.length; i++) {
    if (cancelled()) break;
    onStep(i, samples[i].name);
    try {
      await learnTune(samples[i]);
      learned++;
    } catch (e) {
      failed.push(`${samples[i].name}: ${e instanceof Error ? e.message : String(e)}`);
      // A missing key or a sign-in problem fails every tune the same way: stop.
      if (/GEMINI_API_KEY|anmelden|401/.test(String(e))) break;
    }
  }
  return { learned, failed };
}
