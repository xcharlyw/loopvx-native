import './url-polyfill';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../config';
import { DRIVE_CONNECT_PARAMS, LOGIN_SCOPES, driveConnectScopes } from './googleScopes';
import { revokeGoogleToken } from './googleRevoke';
import { emailFormProblem, emailSignInError } from './emailAuth';

const isWeb = Platform.OS === 'web';

/** Google refresh token for Drive sync. Google only hands it out at sign-in, so keep it. */
const GOOGLE_REFRESH_KEY = 'loopvx:googleRefreshToken';

let client: SupabaseClient | null = null;

/**
 * Created on first use, not at import: Expo pre-renders the web build in Node, where the
 * client's session restore would touch `window.localStorage` and crash the export.
 */
export function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Web returns from Google with ?code= in the URL; native hands the code back from the auth session instead.
      detectSessionInUrl: isWeb,
      flowType: 'pkce',
    },
  });
  client.auth.onAuthStateChange((_event, session) => {
    if (session?.provider_refresh_token) void AsyncStorage.setItem(GOOGLE_REFRESH_KEY, session.provider_refresh_token);
  });
  return client;
}

export async function getGoogleRefreshToken(): Promise<string | null> {
  return AsyncStorage.getItem(GOOGLE_REFRESH_KEY);
}

export async function getSession(): Promise<Session | null> {
  const { data } = await supabase().auth.getSession();
  return data.session;
}

/**
 * Google OAuth through Supabase. `offline` is only the Drive connect: it asks for a refresh token
 * (`prompt=consent`) and does not set `include_granted_scopes`, so a reconnect replaces the old grant.
 */
async function googleOAuth(scopes: string, offline: boolean): Promise<void> {
  const options = { scopes, ...(offline ? { queryParams: { ...DRIVE_CONNECT_PARAMS } } : {}) };
  if (isWeb) {
    const { error } = await supabase().auth.signInWithOAuth({ provider: 'google', options: { ...options, redirectTo: window.location.origin } });
    if (error) throw error;
    return;
  }
  const redirectTo = Linking.createURL('auth-callback');
  const { data, error } = await supabase().auth.signInWithOAuth({
    provider: 'google',
    options: { ...options, redirectTo, skipBrowserRedirect: true },
  });
  if (error) throw error;
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return;
  const code = Linking.parse(result.url).queryParams?.code;
  if (typeof code !== 'string') throw new Error('Anmeldung fehlgeschlagen');
  const { data: exchanged, error: exchangeError } = await supabase().auth.exchangeCodeForSession(code);
  if (exchangeError) throw exchangeError;
  if (exchanged.session?.provider_refresh_token) await AsyncStorage.setItem(GOOGLE_REFRESH_KEY, exchanged.session.provider_refresh_token);
}

/** Account only: openid, email, profile. No Drive scope and no refresh token. */
export function signIn(): Promise<void> {
  return googleOAuth(LOGIN_SCOPES, false);
}

/** E-mail + password (test / review account). Throws a German message; no Google, no Drive. */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  const problem = emailFormProblem(email, password);
  if (problem) throw new Error(problem);
  let error: { message: string } | null;
  try {
    ({ error } = await supabase().auth.signInWithPassword({ email: email.trim(), password }));
  } catch (e) {
    throw new Error(emailSignInError(e instanceof Error ? e.message : undefined));
  }
  if (error) throw new Error(emailSignInError(error.message));
}

/**
 * Drive for an already signed-in user: `drive.file` plus offline access. Same Google account as the login.
 * The previous refresh token is revoked first. Revoking any token for this client drops the whole grant,
 * including a token from a later consent, so the new consent has to come after the revoke.
 */
export async function connectDrive(): Promise<void> {
  const previous = await getGoogleRefreshToken();
  if (previous && (await revokeGoogleToken(previous))) await AsyncStorage.removeItem(GOOGLE_REFRESH_KEY);
  const { forgetDriveToken, driveAccessToken } = await import('./drive');
  forgetDriveToken();
  await googleOAuth(driveConnectScopes(), true);
  // Web leaves the page for Google, so the new token is fetched after the reload. On the phone the
  // cached access token would otherwise keep the old drive.readonly scope for up to an hour.
  if (!isWeb) {
    forgetDriveToken();
    await driveAccessToken().catch(() => undefined);
  }
}

export async function signOut(): Promise<void> {
  await AsyncStorage.removeItem(GOOGLE_REFRESH_KEY);
  await supabase().auth.signOut();
}

/** Current session, kept up to date across sign-in, sign-out and token refresh. */
export function useSession(): Session | null {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    void getSession().then((s) => {
      setSession(s);
      markAuthReady();
    });
    const { data } = supabase().auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

// The first restored session (including "signed out") has landed. The sign-in gate waits for this so it does not flash.
let authReady = false;
const authReadyListeners = new Set<() => void>();

function markAuthReady() {
  if (authReady) return;
  authReady = true;
  authReadyListeners.forEach((l) => l());
}

/** True once the stored session has been read. Stays false on the first render. */
export function useAuthReady(): boolean {
  const [ready, setReady] = useState(authReady);
  useEffect(() => {
    if (authReady) {
      setReady(true);
      return;
    }
    const listen = () => setReady(true);
    authReadyListeners.add(listen);
    return () => {
      authReadyListeners.delete(listen);
    };
  }, []);
  return ready;
}
