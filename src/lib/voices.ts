import { engine } from '../audio/engine';
import { encodeWav } from '../audio/wav';
import { VOICE_ENDPOINT } from '../config';
import { db } from '../storage/db';
import { getSession } from './supabase';
import { withStockVoice } from './stockVoices';
import { voiceClip } from './voiceClip';
import { serverErrorText } from './driveError';
import { elevenHeaders } from './elevenKey';

/** A voice cloned with ElevenLabs; only its id and name are kept on the device (the audio stays in the library). */
export interface Voice {
  id: string;
  name: string;
  addedAt: number;
  /** 'stock' = one of ElevenLabs' own voices: removing it only forgets it here, nothing is deleted at ElevenLabs. */
  kind?: 'clone' | 'stock';
}

/** One of the voices ElevenLabs offers (api/voice.ts `list`). */
export interface StockVoice {
  id: string;
  name: string;
  category: string;
  info: string;
}

export const loadVoices = async (): Promise<Voice[]> => (await db.getKv<Voice[]>('voices')) ?? [];
const saveVoices = (v: Voice[]) => db.setKv('voices', v);

/** Clone a voice from a library sample (an own recording, an uploaded mp3 or a vocal sample). `consent` must be confirmed by the user. */
export async function cloneVoice(sampleId: string, name: string, consent: boolean, denoise = false): Promise<Voice> {
  if (!consent) throw new Error('Bitte bestätige, dass du die Stimme verwenden darfst (eigene Stimme oder Erlaubnis der Person).');
  if (!name.trim()) throw new Error('Bitte gib der Stimme einen Namen.');
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');

  const buffer = await engine.loadBuffer(sampleId);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const clip = voiceClip(channels, buffer.sampleRate);
  if (clip.data.length / clip.sampleRate < 5) throw new Error('Die Aufnahme ist zu kurz: für eine gute Stimme brauchst du mindestens etwa eine Minute klare Sprache oder Gesang.');
  const wav = encodeWav({ sampleRate: clip.sampleRate, channels: [clip.data] });

  const form = new FormData();
  form.append('name', name.trim());
  form.append('consent', '1');
  if (denoise) form.append('denoise', '1');
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'voice.wav');
  const res = await fetch(VOICE_ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) }, body: form });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Klonen fehlgeschlagen'));
  const { voiceId } = (await res.json()) as { voiceId: string };

  const voice: Voice = { id: voiceId, name: name.trim(), addedAt: Date.now() };
  await saveVoices([...(await loadVoices()), voice]);
  return voice;
}

/** The voices ElevenLabs offers on the account: its ready-made voices and anything added from the voice library. */
export async function listStockVoices(): Promise<StockVoice[]> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  const res = await fetch(VOICE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) },
    body: JSON.stringify({ action: 'list' }),
  });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Stimmen laden fehlgeschlagen'));
  return ((await res.json()) as { voices: StockVoice[] }).voices;
}

/** Add an ElevenLabs voice to the device's voices. */
export async function addStockVoice(v: StockVoice): Promise<Voice[]> {
  const next = withStockVoice(await loadVoices(), v);
  await saveVoices(next);
  return next;
}

/** Remove a cloned voice at ElevenLabs and on the device; an ElevenLabs voice is only forgotten here. */
export async function removeVoice(id: string): Promise<void> {
  const session = (await loadVoices()).find((v) => v.id === id)?.kind === 'stock' ? null : await getSession();
  if (session) {
    const res = await fetch(VOICE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(await elevenHeaders()) },
      body: JSON.stringify({ action: 'delete', voiceId: id }),
    });
    if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Löschen fehlgeschlagen'));
  }
  await saveVoices((await loadVoices()).filter((v) => v.id !== id));
}
