// Small Replicate client (HTTP API, no SDK) for the stem separation with Demucs: upload a file, run a prediction and wait for it,
// read its output files. Replicate runs open models on GPUs and bills per second; the token stays on the server.
const API = 'https://api.replicate.com/v1';

const pollMs = () => Number(process.env.REPLICATE_POLL_MS ?? 2000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ReplicateError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

async function call(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) };
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init, headers });
    if (res.ok) return res;
    if (attempt === 0 && [429, 500, 502, 503, 504].includes(res.status)) {
      await sleep(pollMs());
      continue;
    }
    const body = (await res.text()).slice(0, 300);
    let detail = body;
    try {
      detail = (JSON.parse(body) as { detail?: string }).detail ?? body;
    } catch {
      /* plain text */
    }
    // a refused token or an empty account is the server's problem, not the caller's: never pass 401 on (the app would sign out)
    throw new ReplicateError(`Replicate ${res.status}: ${detail}`, res.status === 402 || res.status === 422 ? res.status : 502);
  }
}

/** Uploads bytes to Replicate's file store (up to 100 MB) and returns the URL a model input takes. */
export async function uploadFile(token: string, data: Uint8Array, name: string, type: string): Promise<string> {
  const form = new FormData();
  form.append('content', new Blob([data as BlobPart], { type }), name);
  const res = await call(token, `${API}/files`, { method: 'POST', body: form });
  const file = (await res.json()) as { urls?: { get?: string } };
  if (!file.urls?.get) throw new ReplicateError('Replicate: Datei ohne Adresse');
  return file.urls.get;
}

interface Prediction {
  id?: string;
  status?: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  output?: unknown;
  error?: unknown;
  urls?: { get?: string };
}

/** "owner/name" or "owner/name:version" → the version to run (a community model needs one; the latest when none is named). */
async function versionOf(token: string, model: string): Promise<string> {
  const [ref, version] = model.split(':');
  if (version) return version;
  const res = await call(token, `${API}/models/${ref}`);
  const id = ((await res.json()) as { latest_version?: { id?: string } }).latest_version?.id;
  if (!id) throw new ReplicateError(`Replicate: Modell ${ref} hat keine Version`);
  return id;
}

/** Runs a model and waits until it is done or the deadline passes (ms from now). Returns the output. */
export async function runPrediction(token: string, model: string, input: Record<string, unknown>, deadlineMs: number): Promise<unknown> {
  const end = Date.now() + deadlineMs;
  const version = await versionOf(token, model);
  const res = await call(token, `${API}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'wait=60' },
    body: JSON.stringify({ version, input }),
  });
  let p = (await res.json()) as Prediction;
  const url = p.urls?.get ?? (p.id ? `${API}/predictions/${p.id}` : undefined);
  while (p.status !== 'succeeded') {
    if (p.status === 'failed' || p.status === 'canceled') throw new ReplicateError(`Demucs: ${String(p.error ?? p.status).slice(0, 300)}`);
    if (!url) throw new ReplicateError('Replicate: Antwort ohne Vorhersage');
    if (Date.now() >= end) {
      void call(token, `${url}/cancel`, { method: 'POST' }).catch(() => undefined);
      throw new ReplicateError('Demucs hat zu lange gebraucht (Zeitlimit). Versuch es noch einmal.', 504);
    }
    await sleep(pollMs());
    p = (await (await call(token, url)).json()) as Prediction;
  }
  return p.output;
}

/** The files of a prediction's output: an object of named URLs ({ drums: url, … }, empty ones skipped) or a list of URLs. */
export function outputFiles(output: unknown): { name: string; url: string }[] {
  const fileOf = (url: string) => decodeURIComponent(url.split('?')[0].split('/').pop() || 'stem');
  const ext = (url: string) => /\.([a-z0-9]{2,4})$/i.exec(url.split('?')[0])?.[1] ?? 'mp3';
  if (typeof output === 'string') return [{ name: fileOf(output), url: output }];
  if (Array.isArray(output)) return output.filter((u): u is string => typeof u === 'string' && /^https:\/\//.test(u)).map((url) => ({ name: fileOf(url), url }));
  if (output && typeof output === 'object')
    return Object.entries(output as Record<string, unknown>)
      .filter((e): e is [string, string] => typeof e[1] === 'string' && /^https:\/\//.test(e[1]))
      .map(([key, url]) => ({ name: `${key}.${ext(url)}`, url }));
  return [];
}

/** Downloads one output file (Replicate's delivery URLs; the token is sent too, file-store URLs need it). */
export async function fetchOutput(token: string, url: string): Promise<Uint8Array> {
  const res = await fetch(url, url.startsWith(API) ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
  if (!res.ok) throw new ReplicateError(`Stem nicht ladbar (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}
