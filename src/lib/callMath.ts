// Pure helpers for video calls in chat rooms (kept free of browser APIs so they are unit tested).

/** Mesh WebRTC: every peer uploads its video to every other peer, so keep rooms small. */
export const MAX_PARTICIPANTS = 4;

export interface Peer {
  id: string;
  name: string;
}

export interface Signal {
  from: string;
  to: string;
  kind: 'offer' | 'answer' | 'ice';
  data: unknown;
}

/** Exactly one side of every pair sends the offer, so the two never collide ("glare"). */
export function shouldInitiate(self: string, other: string): boolean {
  return self < other;
}

export function isRoomFull(othersInRoom: number): boolean {
  return othersInRoom + 1 > MAX_PARTICIPANTS;
}

/** Default display name for a new profile: never the full email address. */
export function displayName(user: { email?: string | null; user_metadata?: Record<string, unknown> | null }): string {
  const meta = user.user_metadata ?? {};
  const raw = [meta.full_name, meta.name].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  const name = raw ?? user.email?.split('@')[0] ?? 'Producer';
  return name.trim().slice(0, 24);
}

export function isSignal(v: unknown): v is Signal {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.from === 'string' && typeof s.to === 'string' && (s.kind === 'offer' || s.kind === 'answer' || s.kind === 'ice');
}
