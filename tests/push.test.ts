import webpush from 'web-push';
import { GET, POST, pushPayload } from '../api/push';

jest.mock('web-push', () => ({ __esModule: true, default: { sendNotification: jest.fn() } }));
const send = webpush.sendNotification as jest.Mock;

const base = { room_id: 'r1', room_kind: 'dm' as const, room_name: null, sender: 'Carl Haze', kind: 'text' as const, body: 'neuer loop!', sample: null };

describe('pushPayload', () => {
  it('names the sender, the collab and links to the room', () => {
    expect(pushPayload(base)).toEqual({ title: 'Carl Haze', body: 'neuer loop!', tag: 'room:r1', url: '/?room=r1', call: false });
    expect(pushPayload({ ...base, room_kind: 'collab', room_name: 'Rave Tool' }).title).toBe('Carl Haze · Rave Tool');
  });
  it('says what a call or a sample is', () => {
    const call = pushPayload({ ...base, kind: 'call', body: 'Video-Call gestartet' });
    expect(call.title).toBe('📹 Carl Haze');
    expect(call.body).toContain('Beitreten');
    expect(call.tag).toBe('call:r1');
    expect(pushPayload({ ...base, body: '', sample: 'Rumble 150' }).body).toContain('Rumble 150');
  });
});

describe('/api/push', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  let answer: Response;

  beforeEach(() => {
    calls.length = 0;
    send.mockReset();
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    answer = Response.json({ ...base, targets: [{ endpoint: 'https://push.example/a', p256dh: 'p', auth: 'a' }, { endpoint: 'https://push.example/gone', p256dh: 'p', auth: 'a' }] });
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/rpc/push_targets')) return answer;
      return new Response('null');
    }) as unknown as typeof fetch;
  });

  const post = (body: unknown, token: string | null = 'user-token') =>
    POST(new Request('http://x/api/push', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

  it('serves the public key', async () => {
    expect(await (await GET()).json()).toEqual({ publicKey: 'pub' });
  });

  it('asks the database as the caller, sends to every target and forgets dead endpoints', async () => {
    send.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
    const res = await post({ messageId: 42 });
    expect(await res.json()).toEqual({ sent: 1 });
    const rpcCall = calls.find((c) => c.url.endsWith('/rpc/push_targets'))!;
    expect((rpcCall.init!.headers as Record<string, string>).Authorization).toBe('Bearer user-token');
    expect(JSON.parse(rpcCall.init!.body as string)).toEqual({ p_message: 42 });
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ title: 'Carl Haze', url: '/?room=r1' });
    expect(send.mock.calls[0][2].vapidDetails).toMatchObject({ publicKey: 'pub', privateKey: 'priv' });
    const forget = calls.find((c) => c.url.endsWith('/rpc/forget_push_endpoint'))!;
    expect(JSON.parse(forget.init!.body as string)).toEqual({ p_endpoint: 'https://push.example/gone' });
  });

  it('sends nothing when the database hands out no targets (not the author, too old, already sent)', async () => {
    answer = Response.json({ ...base, targets: [] });
    expect(await (await post({ messageId: 42 })).json()).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses without login, without keys and with a bad id', async () => {
    expect((await post({ messageId: 1 }, null)).status).toBe(401);
    expect((await post({ messageId: 'x' })).status).toBe(400);
    delete process.env.VAPID_PRIVATE_KEY;
    expect((await post({ messageId: 1 })).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });
});
