// Vercel Function: splits a whole tune into six stems. With REPLICATE_API_TOKEN set it runs Demucs (htdemucs_6s, an open model) on
// Replicate, otherwise ElevenLabs (POST /v1/music/stem-separation). Both give drums, bass, other, piano, guitar and vocals.
// A tune is far bigger than a function request or answer may be (4.5 MB), so the bytes travel through the caller's Google
// Drive: the app uploads the tune into LOOPVX/Stems Export/<tune>, this function reads it there with the caller's own Drive
// token, separates it and writes the stems next to it; the app then downloads them into the library.
import { unzipSync } from 'fflate';
import { deniedStatus, elevenAccess, identify, NO_ELEVEN_KEY, NOT_ALLOWED, text, type Caller } from './_lib/auth';
import { driveDownload, driveUpload } from './_lib/drive';
import { fetchOutput, outputFiles, ReplicateError, runPrediction, uploadFile } from './_lib/replicate';

const ELEVEN = 'https://api.elevenlabs.io/v1';

/**
 * Demucs on Replicate, pinned to one version so an upstream change cannot alter inputs, outputs or cost unreviewed (and no extra
 * request for the latest version is made): ryan5453/demucs, a version whose model choice includes htdemucs_6s.
 * REPLICATE_DEMUCS_MODEL ("owner/name:version") replaces it; REPLICATE_DEMUCS_INPUT (JSON) adds or replaces input fields.
 */
export const DEMUCS_DEFAULT = 'ryan5453/demucs:b26a4313b4d75983d60657f80dfa93b9beb354f6e4fa29ecd27ffe14d60117f6';
const DEMUCS_MODEL = () => process.env.REPLICATE_DEMUCS_MODEL || DEMUCS_DEFAULT;
function demucsInput(audio: string): Record<string, unknown> {
  let extra: Record<string, unknown> = {};
  try {
    extra = JSON.parse(process.env.REPLICATE_DEMUCS_INPUT || '{}') as Record<string, unknown>;
  } catch {
    /* ignore a broken setting */
  }
  return { audio, model: 'htdemucs_6s', output_format: 'mp3', ...extra };
}
/** Time left for Demucs inside the function's 300 s (Drive download and uploads need the rest). */
const DEMUCS_DEADLINE_MS = 240_000;

type Engine = 'demucs' | 'elevenlabs';

/** Which engine separates: the app words its confirm by it (Demucs costs no ElevenLabs credits). */
export const stemEngine = (): Engine => (process.env.REPLICATE_API_TOKEN ? 'demucs' : 'elevenlabs');

/**
 * The engine for this caller. Demucs runs on the server's Replicate account, so only ALLOWED_EMAILS users get it; a signed-in user
 * who is not on the list but brings an own ElevenLabs key separates with ElevenLabs on that key (as before Replicate was added).
 * `denied` holds the German reason when the caller may not separate.
 */
function engineFor(who: Caller, own: boolean): { engine: Engine } | { denied: string } {
  if ('error' in who) return { denied: who.error };
  if (process.env.REPLICATE_API_TOKEN && who.allowed) return { engine: 'demucs' };
  if (own) return { engine: 'elevenlabs' };
  if (who.allowed) return { engine: 'elevenlabs' };
  return { denied: who.reason ?? NOT_ALLOWED };
}

/** The engine: per caller when the request is signed in (an own key may mean ElevenLabs), else the server's. */
export async function GET(req?: Request): Promise<Response> {
  let engine = stemEngine();
  if (req?.headers.get('authorization') && engine === 'demucs') {
    const pick = engineFor(await identify(req), elevenAccess(req).own);
    if ('engine' in pick) engine = pick.engine;
  }
  return Response.json({ engine }, { headers: { 'Cache-Control': 'no-store' } });
}

/** The German label of a stem file (ElevenLabs' ZIP entries, Demucs' outputs) ("vocals.mp3" -> "Vocal"); the six-stem model has no separate FX stem. */
export function stemLabel(fileName: string): string {
  const base = fileName.split('/').pop() ?? fileName;
  if (/vocal|voice|vox/i.test(base)) return 'Vocal';
  if (/drum/i.test(base)) return 'Drums';
  if (/bass/i.test(base)) return 'Bass';
  if (/piano|key/i.test(base)) return 'Keys';
  if (/guitar/i.test(base)) return 'Gitarre';
  return 'Synth + FX';
}

const ID = /^[\w-]{10,200}$/;
const mimeOf = (name: string) => (/\.wav$/i.test(name) ? 'audio/wav' : /\.flac$/i.test(name) ? 'audio/flac' : 'audio/mpeg');

interface Body {
  fileId?: string;
  folderId?: string;
  name?: string;
  accessToken?: string;
}

export async function POST(req: Request): Promise<Response> {
  const replicate = process.env.REPLICATE_API_TOKEN;
  const { apiKey, own } = elevenAccess(req);
  if (!replicate && !apiKey) return text(400, NO_ELEVEN_KEY);
  const pick = engineFor(await identify(req), own);
  if ('denied' in pick) return text(deniedStatus(pick.denied), pick.denied);
  const engine = pick.engine;
  if (engine === 'elevenlabs' && !apiKey) return text(400, NO_ELEVEN_KEY);
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  const { fileId, folderId, accessToken } = body;
  if (!fileId || !folderId || !ID.test(fileId) || !ID.test(folderId) || !accessToken) return text(400, 'Ungültige Anfrage');
  const name = (body.name ?? 'Tune').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Tune';

  let tune: { data: Uint8Array; type: string };
  try {
    tune = await driveDownload(accessToken, fileId);
  } catch (e) {
    return text(502, `Tune nicht aus Google Drive lesbar: ${(e as Error).message}`);
  }

  let files: [string, Uint8Array][];
  if (engine === 'demucs' && replicate) {
    try {
      const audio = await uploadFile(replicate, tune.data, 'tune', tune.type || 'audio/mpeg');
      const outs = outputFiles(await runPrediction(replicate, DEMUCS_MODEL(), demucsInput(audio), DEMUCS_DEADLINE_MS));
      files = await Promise.all(outs.map(async (o) => [o.name, await fetchOutput(replicate, o.url)] as [string, Uint8Array]));
    } catch (e) {
      return text(e instanceof ReplicateError ? e.status : 502, `Stem-Trennung (Demucs): ${(e as Error).message}`);
    }
    files = files.filter(([, d]) => d.length > 0);
  } else {
    const got = await elevenStems(apiKey!, tune);
    if (got instanceof Response) return got;
    files = got;
  }
  if (!files.length) return text(502, 'Stem-Trennung lieferte keine Dateien');
  return saveStems(accessToken, folderId, name, files, engine);
}

/** ElevenLabs' six-stem separation: the files of its ZIP, or the error answer. */
async function elevenStems(apiKey: string, tune: { data: Uint8Array; type: string }): Promise<[string, Uint8Array][] | Response> {
  const form = new FormData();
  form.append('file', new Blob([tune.data as BlobPart], { type: tune.type }), 'tune');
  form.append('stem_variation_id', process.env.ELEVENLABS_STEM_VARIATION || 'six_stems_v1');
  const res = await fetch(`${ELEVEN}/music/stem-separation`, { method: 'POST', headers: { 'xi-api-key': apiKey }, body: form });
  if (!res.ok) return text(res.status, `ElevenLabs Stem-Trennung: ${(await res.text()).slice(0, 300)}`);

  try {
    return Object.entries(unzipSync(new Uint8Array(await res.arrayBuffer()))).filter(([n, d]) => d.length > 0 && !n.endsWith('/') && !/__MACOSX|\.DS_Store/.test(n));
  } catch {
    return text(502, 'ElevenLabs lieferte kein lesbares ZIP');
  }
}

/** Writes each stem as "<tune> - <Stem>.<ext>" into the tune's Drive folder. */
async function saveStems(accessToken: string, folderId: string, name: string, files: [string, Uint8Array][], engine: Engine): Promise<Response> {
  try {
    const stems = await Promise.all(
      files.map(async ([file, data]) => {
        const label = stemLabel(file);
        const ext = (/\.([a-z0-9]{2,4})$/i.exec(file)?.[1] ?? 'mp3').toLowerCase();
        const up = await driveUpload(accessToken, { name: `${name} - ${label}.${ext}`, parents: [folderId], appProperties: { loopvx: 'stem' } }, data, mimeOf(file));
        return { id: up.id, name: up.name, stem: label, size: data.length };
      }),
    );
    return Response.json({ stems, engine }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return text(502, `Stems konnten nicht in Google Drive gespeichert werden: ${(e as Error).message}`);
  }
}
