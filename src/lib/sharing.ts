// Pure helpers for sharing samples and the social features (unit tested).
import type { CommunitySample, Profile, Room, Sample, SampleCategory, SampleVisibility } from '../types';

export const MAX_SHARE_BYTES = 25 * 1024 * 1024;
/** Must match create_collab/add_collab_member in supabase/schema.sql. */
export const MAX_ROOM_MEMBERS = 6;

export const VISIBILITY_LABELS: Record<SampleVisibility, string> = {
  private: 'Nur im Chat',
  friends: 'Freunde',
  public: 'Alle',
};

const MIME_BY_EXT: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
};

export function fileExtension(name: string): string {
  return /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
}

/** Storage buckets reject empty/unknown content types, so derive one from the file name. */
export function audioMimeType(name: string, fallback = ''): string {
  return MIME_BY_EXT[fileExtension(name)] ?? (fallback.startsWith('audio/') ? fallback : 'audio/wav');
}

/** `<userId>/<fileId>.<ext>`: the first folder must be the uploader's id (storage policy). */
export function communityStoragePath(userId: string, fileId: string, name: string): string {
  return `${userId}/${fileId}.${fileExtension(name) || 'wav'}`;
}

/** The `community_samples` row for a share; values the table's checks would refuse are left out instead of failing the share. */
export function shareRow(sample: Sample, userId: string, storagePath: string, size: number, visibility: SampleVisibility) {
  const name = sample.name.replace(/\.[a-z0-9]+$/i, '').trim().slice(0, 120) || 'Sample';
  const bpm = typeof sample.bpm === 'number' && Number.isFinite(sample.bpm) && sample.bpm >= 40 && sample.bpm <= 250 ? sample.bpm : null;
  const category: SampleCategory = (['kick', 'top', 'synth', 'vocal', 'other'] as const).includes(sample.category) ? sample.category : 'other';
  return { user_id: userId, name, category, bpm, key: sample.key?.slice(0, 40) || null, size, storage_path: storagePath, visibility };
}

/** Toast after a share: "friends" with no mutual follow reaches nobody, so say so (issue #93). */
export function shareDoneText(visibility: SampleVisibility, friendCount: number): { text: string; warn: boolean } {
  if (visibility === 'public') return { text: 'Für alle geteilt', warn: false };
  if (visibility === 'private') return { text: 'Im Chat geteilt', warn: false };
  if (friendCount === 0) {
    return { text: 'Geteilt, aber noch niemand sieht es: Freunde sind Leute, denen du folgst und die dir zurück folgen (Tab Freunde)', warn: true };
  }
  return { text: `Mit ${friendCount === 1 ? 'deinem Freund' : `deinen ${friendCount} Freunden`} geteilt`, warn: false };
}

/** What the shared list says when nobody else's sample is in it. */
export function emptySharedText(friendCount: number, following: number): string {
  if (friendCount > 0) return 'Deine Freunde haben noch nichts geteilt. Neue Samples erscheinen hier von selbst.';
  if (following > 0) return 'Noch keine Freunde: die Leute, denen du folgst, müssen dir zurück folgen, dann siehst du ihre Samples.';
  return 'Noch keine Freunde: im Tab Freunde jemanden suchen und folgen; folgt er zurück, seht ihr eure Samples.';
}

export interface CommunityRow {
  id: string;
  user_id: string;
  name: string;
  category: SampleCategory;
  bpm: number | null;
  key: string | null;
  size: number;
  storage_path: string;
  visibility: SampleVisibility;
  created_at: string;
}

export function rowToCommunitySample(r: CommunityRow): CommunitySample {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    category: r.category,
    bpm: r.bpm ?? undefined,
    key: r.key ?? undefined,
    size: Number(r.size),
    storagePath: r.storage_path,
    visibility: r.visibility,
    createdAt: Date.parse(r.created_at),
  };
}

/** Library entry for a downloaded shared sample (folder "Geteilt/<author>"). */
export function communityToSample(c: CommunitySample, author: string, now = Date.now()): Sample {
  return {
    id: communitySampleId(c.id),
    name: `${c.name}.${fileExtension(c.storagePath) || 'wav'}`,
    category: c.category,
    bpm: c.bpm,
    key: c.key,
    folder: `Geteilt/${author.replace(/\//g, '-')}`,
    size: c.size,
    addedAt: now,
  };
}

export const communitySampleId = (id: string) => `community:${id}`;

/** Samples that came from someone else's share are not shared on again. */
export function isShareable(s: Sample): boolean {
  // Bought pack files are licensed to the buyer: never shared on.
  return !s.id.startsWith('community:') && !s.id.startsWith('pack:');
}

// ---------------- profiles & follows ----------------

export function normalizeHandle(input: string): string {
  return input.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '_').slice(0, 20);
}

export function isValidHandle(handle: string): boolean {
  return /^[a-z0-9_]{3,20}$/.test(handle);
}

/** Friends are people you follow who follow you back. */
export function friendIds(following: string[], followers: string[]): string[] {
  const back = new Set(followers);
  return following.filter((id) => back.has(id));
}

export type Relation = 'self' | 'friend' | 'following' | 'follower' | 'none';

export function relationTo(id: string, me: string, following: string[], followers: string[]): Relation {
  if (id === me) return 'self';
  const out = following.includes(id);
  const back = followers.includes(id);
  if (out && back) return 'friend';
  if (out) return 'following';
  if (back) return 'follower';
  return 'none';
}

export function profileName(p: Profile | undefined): string {
  return p ? p.displayName || `@${p.handle}` : 'Unbekannt';
}

// ---------------- rooms ----------------

/** DM rooms are named after the other person, collabs carry their own name. */
export function roomTitle(room: Room, me: string, profiles: Map<string, Profile>): string {
  if (room.kind === 'collab') return room.name || 'Collab';
  const other = room.memberIds.find((id) => id !== me);
  return profileName(other ? profiles.get(other) : undefined);
}

/** Most recent activity first. */
export function sortRooms(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt));
}

/** Rows per community request. PostgREST stops at its max-rows, so lists are read page by page until a short page. */
export const COMMUNITY_PAGE = 200;
/** Pages the 30 s poll refetches. A manual refresh still reads every page. */
export const COMMUNITY_POLL_PAGES = 1;
/** Ids per `.in()` filter: a few hundred uuids already overflow a GET URL. */
export const COMMUNITY_ID_CHUNK = 40;

/** Split a list so each request stays small. */
export function chunkIds<T>(ids: readonly T[], size = COMMUNITY_ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** First occurrence wins. Offset pages can repeat a row when the sort is not unique. */
export function dedupeById<T extends { id: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

/**
 * Fold a poll (the newest page, or a few) into the list already on screen.
 * A short page is the whole result, so older rows are not kept. A full page keeps them, without duplicating an id.
 */
export function mergeSharedList<T extends { id: string }>(previous: readonly T[] | null | undefined, fresh: readonly T[], pageSize: number): T[] {
  const page = dedupeById(fresh);
  if (page.length < pageSize) return page;
  return dedupeById([...page, ...(previous ?? [])]);
}

/** Replace rows whose key was just refetched; leave the rest. Fresh rows come after the ones that were kept. */
export function mergeRefreshed<T>(previous: readonly T[], fresh: readonly T[], keyOf: (row: T) => string, refreshed: ReadonlySet<string>): T[] {
  return [...previous.filter((row) => !refreshed.has(keyOf(row))), ...fresh];
}

function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return '';
}

/** HTTP status from a Drive or Storage error, when the caller kept it. */
export function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const raw = 'status' in error ? (error as { status?: unknown }).status : undefined;
  const code = raw ?? ('statusCode' in error ? (error as { statusCode?: unknown }).statusCode : undefined);
  const n = typeof code === 'number' ? code : typeof code === 'string' && /^\d+$/.test(code) ? Number(code) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The audio is confirmed absent: HTTP 404/410, an empty file (the caller checks the byte length), or the local
 * "nicht gefunden". Offline, 5xx and an expired Drive sign-in are not this.
 */
export function isConfirmedMissing(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === 404 || status === 410) return true;
  const msg = errorMessage(error);
  if (/google drive (404|410)\b/i.test(msg)) return true;
  if (/nicht gefunden/i.test(msg)) return true;
  if (/object not found|file not found|the resource was not found/i.test(msg)) return true;
  return false;
}

function isDriveSignInError(error: unknown): boolean {
  if (error instanceof Error && error.name === 'DriveAuthError') return true;
  return /drive-zugriff abgelaufen|drive ist nicht verbunden|neu mit google anmelden|invalid_grant/i.test(errorMessage(error));
}

function isNetworkError(error: unknown): boolean {
  return /failed to fetch|network request failed|networkerror|load failed|offline|internet connection appears to be offline|econnreset|enotfound|timeout|timed out/i.test(errorMessage(error));
}

/** Shown when a share cannot find the audio on this device or in Drive. */
export function missingAudioMessage(name: string): string {
  return `Audio von „${name}“ ist weder auf diesem Gerät noch in Google Drive zu finden`;
}

/** German message for a failed audio read while sharing. Only a confirmed miss uses the "not in Drive" wording. */
export function shareAudioError(name: string, error: unknown): string {
  if (isConfirmedMissing(error)) return missingAudioMessage(name);
  if (isDriveSignInError(error)) return 'Google-Drive-Anmeldung abgelaufen. Bitte neu anmelden und es nochmal versuchen.';
  if (isNetworkError(error)) return 'Keine Verbindung. Bitte später erneut versuchen.';
  return `„${name}“ konnte gerade nicht gelesen werden. Bitte später erneut versuchen.`;
}

/** The profiles table lacks the genre / bio columns (supabase/profiles-genre-bio.sql was never run). */
export function isMissingProfileColumn(message: string | null | undefined): boolean {
  const raw = typeof message === 'string' ? message : '';
  return /profiles\.(genre|bio)\b.*does not exist|column .*\b(genre|bio)\b.*(does not exist|schema cache)|could not find the '(genre|bio)' column/i.test(raw);
}

/** Turn database / storage error text into a message for the user. `status` is the HTTP status when the caller has it. */
export function socialErrorMessage(message: string | null | undefined, status?: number): string {
  // A gateway error (Supabase down, a proxy page) can come back without a message.
  const raw = typeof message === 'string' ? message : '';
  const probe = { message: raw, status };
  if (isDriveSignInError(probe)) return 'Google-Drive-Anmeldung abgelaufen. Bitte neu anmelden und es nochmal versuchen.';
  if (isNetworkError(probe)) return 'Keine Verbindung. Bitte später erneut versuchen.';
  if (!raw.trim()) {
    if (status === 404 || status === 410) return 'Existiert nicht mehr';
    if (status === 401) return 'Bitte zuerst anmelden';
    return 'Community gerade nicht erreichbar, bitte später nochmal versuchen';
  }
  if (isMissingProfileColumn(raw)) {
    return 'Profil-Felder Genre/Bio fehlen in der Datenbank: supabase/profiles-genre-bio.sql im Supabase SQL-Editor ausführen';
  }
  if (raw.includes('not_friends')) return 'Ihr müsst euch gegenseitig folgen, um das zu tun';
  if (raw.includes('room_full')) return `Ein Collab-Raum hat maximal ${MAX_ROOM_MEMBERS} Leute`;
  if (raw.includes('not_authenticated')) return 'Bitte zuerst anmelden';
  if (raw.includes('not_found')) return 'Existiert nicht mehr';
  if (raw.includes('profiles_handle_key') || (raw.includes('duplicate key') && raw.includes('handle'))) return 'Dieser Name ist schon vergeben';
  if (/(function|relation|table) .*(does not exist|not found)|schema cache/i.test(raw)) {
    return 'Social-Funktionen nicht eingerichtet: supabase/schema.sql in Supabase ausführen';
  }
  // Postgres / Storage answer in English; these reach the user as a toast (issue #93: sharing failed with the raw RLS text).
  if (/row-level security/i.test(raw)) {
    return 'Die Datenbank hat das abgelehnt (keine Berechtigung). Bitte ab- und wieder anmelden; hilft das nicht, supabase/community.sql in Supabase neu ausführen';
  }
  if (/mime type .*not supported/i.test(raw)) return 'Dieses Dateiformat kann nicht geteilt werden (WAV, MP3, AIFF, FLAC, OGG)';
  if (/exceeded the maximum allowed size|payload too large/i.test(raw)) return 'Datei ist größer als 25 MB';
  if (/violates check constraint/i.test(raw)) return 'Die Angaben des Samples passen nicht (z. B. Tempo außerhalb 40–250 BPM)';
  if (status === 404 || status === 410 || /object not found|file not found|the resource was not found/i.test(raw)) return 'Existiert nicht mehr';
  if (status === 401) return 'Bitte zuerst anmelden';
  if ((status !== undefined && status >= 500) || status === 429 || /\b(502|503|504|429)\b|too many requests|gateway timeout/i.test(raw)) {
    return 'Gerade nicht erreichbar, bitte später erneut versuchen';
  }
  return raw;
}

// ---------------- reactions and comments on shared samples (issue #156) ----------------

/** Must match the check on sample_reactions.emoji in supabase/community.sql. ❤️ is the like. */
export const REACTIONS = ['❤️', '🔥', '🤯', '👏', '😍'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const MAX_COMMENT = 500;

export interface ReactionRow {
  sample_id: string;
  user_id: string;
  emoji: string;
}

export interface SampleComment {
  id: string;
  sampleId: string;
  userId: string;
  body: string;
  createdAt: number;
}

/** Count per emoji for one sample, in the fixed order, and whether I gave it. */
export function reactionSummary(rows: ReactionRow[], sampleId: string, me: string): { emoji: Reaction; count: number; mine: boolean }[] {
  const mine = rows.filter((r) => r.sample_id === sampleId);
  return REACTIONS.map((emoji) => {
    const of = mine.filter((r) => r.emoji === emoji);
    return { emoji, count: of.length, mine: of.some((r) => r.user_id === me) };
  });
}

/** A comment as it is stored: trimmed, blank runs collapsed, at most MAX_COMMENT characters; empty = nothing to send. */
export function cleanComment(text: string): string {
  return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_COMMENT);
}

/** The Samples tab lists what was shared with friends or everyone; samples sent in a chat stay in that chat (issue #156). */
export function inSamplesTab(c: CommunitySample): boolean {
  return c.visibility !== 'private';
}
