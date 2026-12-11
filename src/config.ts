import { Platform } from 'react-native';

// Branding lives here so the app can be renamed in one place (also update app.json).
export const APP_NAME = 'SAMPLEVX';

export const BEATS_PER_BAR = 4;

/** Brand lime, shared with the SoulVX sister app. */
export const BRAND_COLOR = '#c6ff3d';

// Public by design (a publishable key only works through RLS / Auth); never put a secret key here.
export const SUPABASE_URL = 'https://imjsaqqbfpyegkkqcgzf.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_XlXcSoqbc0Wb5koV_b-nyg_DxhkpgPt';

/** Vercel Functions in api/. The web build is served from the same host. */
const API_BASE = Platform.OS === 'web' ? '/api' : 'https://loopvx-native.vercel.app/api';
/** The ElevenLabs proxy. */
export const VOCALS_ENDPOINT = `${API_BASE}/vocals`;
/** Voice cloning (ElevenLabs Instant Voice Cloning). */
export const VOICE_ENDPOINT = `${API_BASE}/voice`;
/** Stem separation (Demucs on Replicate or ElevenLabs, see api/stems.ts; the tune and its stems travel through the user's Drive). */
export const STEMS_ENDPOINT = `${API_BASE}/stems`;
/** Web Push for the community chats (POST after a message; GET = the VAPID public key). */
export const PUSH_ENDPOINT = `${API_BASE}/push`;
/** The pack shop: Stripe checkout, owner-only file URLs, webhook (api/packs.ts). */
export const PACKS_ENDPOINT = `${API_BASE}/packs`;
/** Gemini arrangement planner (the key stays on the server). */
export const ARRANGE_ENDPOINT = `${API_BASE}/arrange`;
/** Splice connection (OAuth + MCP proxy; the user's Splice tokens stay on the device). */
export const SPLICE_ENDPOINT = `${API_BASE}/splice`;
/** Trades the Google refresh token for a Drive access token (needs the client secret, so server-side). */
export const DRIVE_TOKEN_ENDPOINT = `${API_BASE}/drive-token`;
/** Relays Drive requests for networks that block googleapis.com (see lib/driveRelay.ts). */
export const DRIVE_PROXY_ENDPOINT = `${API_BASE}/drive-proxy`;

/**
 * The only Drive scope the app requests. Non-sensitive: files and folders the app created,
 * plus files the user opens in the Google Picker. `drive.readonly` is restricted (CASA audit) and is not requested.
 */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
/**
 * Public browser key for the Google Picker (Cloud Console → APIs → Picker API, HTTP-referrer restricted).
 * Unset: the web import uses the file picker. Not a secret.
 */
export const GOOGLE_PICKER_KEY = process.env.EXPO_PUBLIC_GOOGLE_PICKER_KEY ?? '';
/**
 * Optional Cloud project number for the Picker's setAppId. Not a secret.
 * Unset: the number is derived from the server's Google OAuth client id (the digits before the first "-").
 */
export const GOOGLE_APP_ID = process.env.EXPO_PUBLIC_GOOGLE_APP_ID ?? '';
/** Lyric / hook ideas for AI vocals (Gemini). */
export const LYRICS_ENDPOINT = `${API_BASE}/lyrics`;
/** Vocals to text (Gemini). */
export const TRANSCRIBE_ENDPOINT = `${API_BASE}/transcribe`;

/**
 * Optional TURN relay for video calls (STUN alone fails behind some mobile/corporate NATs).
 * Browser-visible: use a service with short-lived or limited credentials.
 */
export const TURN: { urls: string; username?: string; credential?: string } | null = process.env.EXPO_PUBLIC_TURN_URL
  ? { urls: process.env.EXPO_PUBLIC_TURN_URL, username: process.env.EXPO_PUBLIC_TURN_USERNAME, credential: process.env.EXPO_PUBLIC_TURN_CREDENTIAL }
  : null;
/** The app's "brain": Gemini listens to the user's favourite tunes and describes their style. */
export const STYLE_ENDPOINT = `${API_BASE}/style`;
