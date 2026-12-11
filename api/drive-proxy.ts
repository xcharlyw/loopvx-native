// Vercel Function: relays one Google Drive request. For devices whose network (a company proxy or web filter) blocks googleapis.com but lets
// this app's own domain through: the app sends the request here and Google is called from the server. Only Drive v3 on www.googleapis.com is
// reachable, the caller must be a signed-in SAMPLEVX user, and the Google token travels along in X-Drive-Token (nothing is stored here).
// The answer is always HTTP 200 with Google's status in X-Drive-Status, so a 308 (resumable upload) or a 4xx reaches the app unchanged.
// Vercel limits a request and an answer to 4.5 MB: the app sends and fetches big files in chunks.
import { authorize, deniedStatus, text } from './_lib/auth';

const HOST = 'www.googleapis.com';
const PATHS = ['/drive/v3/', '/upload/drive/v3/'];
/** Request headers passed on to Google. */
const FORWARD = ['content-type', 'x-upload-content-type', 'x-upload-content-length', 'content-range', 'range', 'if-match'];

/** Drive v3 on www.googleapis.com over https, nothing else. */
export function allowedTarget(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.hostname !== HOST || url.port || url.username || url.password) return null;
    return PATHS.some((p) => url.pathname.startsWith(p)) && !url.pathname.includes('..') ? url : null;
  } catch {
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  const denied = await authorize(req);
  if (denied) return text(deniedStatus(denied), denied);

  const target = allowedTarget(req.headers.get('x-drive-url') ?? '');
  if (!target) return text(400, 'Nur Google Drive ist erlaubt');
  const method = (req.headers.get('x-drive-method') ?? 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH'].includes(method)) return text(400, 'Methode nicht erlaubt');

  const headers: Record<string, string> = {};
  try {
    const given = JSON.parse(req.headers.get('x-drive-headers') ?? '{}') as Record<string, string>;
    for (const [k, v] of Object.entries(given)) if (FORWARD.includes(k.toLowerCase()) && typeof v === 'string') headers[k] = v;
  } catch {
    return text(400, 'Ungültige Kopfzeilen');
  }
  const token = req.headers.get('x-drive-token');
  if (token) headers.Authorization = `Bearer ${token}`;

  const body = method === 'GET' ? undefined : new Uint8Array(await req.arrayBuffer());
  let res: Response;
  try {
    res = await fetch(target, { method, headers, body, redirect: 'manual' });
  } catch (e) {
    return text(502, `Google Drive nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
  }

  const out = new Headers({ 'X-Drive-Status': String(res.status), 'X-Proxy': 'loopvx' });
  const type = res.headers.get('content-type');
  if (type) out.set('Content-Type', type);
  for (const [from, to] of [['location', 'X-Drive-Location'], ['content-range', 'X-Drive-Content-Range'], ['range', 'X-Drive-Range']] as const) {
    const v = res.headers.get(from);
    if (v) out.set(to, v);
  }
  return new Response(await res.arrayBuffer(), { status: 200, headers: out });
}
