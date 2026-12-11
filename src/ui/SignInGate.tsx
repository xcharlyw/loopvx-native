import { useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { C, font } from '../constants/theme';
import { errorText } from '../lib/store';
import { signIn, signInWithEmail } from '../lib/supabase';
import { Txt } from './kit';

/** The classic four-colour Google "G". */
function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <Path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" />
      <Path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </Svg>
  );
}

/** Concentric rings with a lime glow behind the mark, like a speaker cone seen from the front. */
function Rings() {
  return (
    <Svg width={340} height={190} viewBox="0 0 340 190" style={s.rings} pointerEvents="none">
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0" stopColor={C.accent} stopOpacity="0.28" />
          <Stop offset="1" stopColor={C.accent} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width={340} height={190} fill="url(#glow)" />
      <G fill="none" stroke={C.accent}>
        {[28, 52, 78, 106, 136].map((rx, i) => (
          <Ellipse key={rx} cx={170} cy={95} rx={rx} ry={rx * 0.34} strokeOpacity={0.5 - i * 0.085} strokeWidth={1} />
        ))}
      </G>
      <Circle cx={170} cy={95} r={3} fill={C.accent} />
    </Svg>
  );
}

const POINTS = ['Anmeldung nur für dein SAMPLEVX-Konto, ohne Zugriff auf dein ganzes Drive', 'Danach „Google Drive verbinden“: nur der Ordner LOOPVX', 'Projekte und Samples sind dann auf Handy und PC gleich'];

/** The app opens once the Google account is signed in. Drive is a second step and only sees the SAMPLEVX folder. */
export function SignInGate({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  // The session arrives through onAuthStateChange and swaps the gate for the app; no Drive step for e-mail users.
  const goEmail = async () => {
    setEmailBusy(true);
    setError(undefined);
    try {
      await signInWithEmail(email, password);
    } catch (e) {
      setError(e instanceof Error ? e.message : errorText(e));
    } finally {
      setEmailBusy(false);
    }
  };
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await signIn(); // on the web the page leaves for Google and comes back signed in
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={s.root}>
      <View style={s.top}>
        <Rings />
        <View style={s.mark}>
          <Txt style={s.markText}>
            S<Txt style={[s.markText, { color: C.accent }]}>X</Txt>
          </Txt>
        </View>
        <Txt style={s.logo}>
          SAMPLE<Txt style={[s.logo, { color: C.accent }]}>VX</Txt>
        </Txt>
        <Txt style={s.tag}>Dein Studio für hartes Techno, klein genug für die Hosentasche.</Txt>
      </View>

      <View style={s.card}>
        <Pressable accessibilityRole="button" accessibilityLabel="Mit Google anmelden" disabled={busy} onPress={go} style={({ pressed }) => [s.google, pressed && { opacity: 0.85 }, busy && { opacity: 0.6 }]}>
          <GoogleG />
          <Txt style={s.googleText}>{busy ? 'Anmelden …' : 'Mit Google anmelden'}</Txt>
        </Pressable>
        <View style={s.divider} />
        <TextInput
          accessibilityLabel="E-Mail"
          value={email}
          onChangeText={setEmail}
          placeholder="E-Mail"
          placeholderTextColor={C.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
          style={s.input}
        />
        <TextInput
          accessibilityLabel="Passwort"
          value={password}
          onChangeText={setPassword}
          placeholder="Passwort"
          placeholderTextColor={C.muted}
          secureTextEntry
          autoCapitalize="none"
          textContentType="password"
          autoComplete="current-password"
          onSubmitEditing={goEmail}
          style={s.input}
        />
        <Pressable accessibilityRole="button" accessibilityLabel="Mit E-Mail anmelden" disabled={emailBusy || busy} onPress={goEmail} style={({ pressed }) => [s.mail, pressed && { opacity: 0.85 }, (emailBusy || busy) && { opacity: 0.6 }]}>
          <Txt style={s.mailText}>{emailBusy ? 'Anmelden …' : 'Mit E-Mail anmelden'}</Txt>
        </Pressable>
        {error ? <Txt style={s.error}>{error}</Txt> : null}
        <View style={s.divider} />
        {POINTS.map((p) => (
          <View key={p} style={s.point}>
            <View style={s.dot} />
            <Txt style={s.pointText}>{p}</Txt>
          </View>
        ))}
      </View>
      <Txt style={s.foot}>{Platform.OS === 'web' ? 'Du wirst kurz zu Google weitergeleitet.' : 'Die Anmeldung öffnet sich in einem Fenster von Google.'}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 26, padding: 24 },
  top: { alignItems: 'center', gap: 10, paddingTop: 10 },
  rings: { position: 'absolute', top: -40 },
  mark: { width: 78, height: 78, borderRadius: 20, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  markText: { ...font(700), color: C.text, fontSize: 30, letterSpacing: 1 },
  logo: { ...font(700), color: C.text, fontSize: 34, letterSpacing: 2 },
  tag: { color: C.muted, fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 300 },
  card: { width: '100%', maxWidth: 420, backgroundColor: C.panel, borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 18, gap: 12 },
  google: { height: 52, borderRadius: 26, backgroundColor: '#ffffff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  googleText: { ...font(600), color: '#1f1f1f', fontSize: 16 },
  input: { height: 46, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, color: C.text, paddingHorizontal: 14, fontSize: 15 },
  mail: { height: 48, borderRadius: 24, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  mailText: { ...font(600), color: '#0b0b0d', fontSize: 15 },
  divider: { height: 1, backgroundColor: C.line, marginVertical: 4 },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.accent, marginTop: 7 },
  pointText: { flex: 1, color: C.muted, fontSize: 14, lineHeight: 20 },
  error: { color: C.danger, fontSize: 13, textAlign: 'center' },
  foot: { color: C.muted, fontSize: 12, textAlign: 'center', opacity: 0.7 },
});
