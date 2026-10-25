import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { errorText } from '../lib/store';
import { signIn } from '../lib/supabase';
import { Btn, Txt } from './kit';

/** Google Drive holds every project and sample, so LOOPVX works only while signed in with Drive access. */
export function SignInGate({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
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
      <Txt style={s.logo}>LOOPVX</Txt>
      <Txt style={s.text}>Deine Projekte und Samples liegen in Google Drive, nichts bleibt dauerhaft auf diesem Gerät. Melde dich mit Google an und erlaube den Drive-Zugriff.</Txt>
      <Btn kind="primary" onPress={go} disabled={busy} accessibilityLabel="Mit Google anmelden">
        {busy ? 'Anmelden …' : 'Mit Google anmelden'}
      </Btn>
      {error ? <Txt style={s.error}>{error}</Txt> : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 28 },
  logo: { ...font(700), color: C.text, fontSize: 30, letterSpacing: 1 },
  text: { color: C.muted, fontSize: 15, lineHeight: 22, textAlign: 'center', maxWidth: 420 },
  error: { color: C.danger, fontSize: 13, textAlign: 'center', maxWidth: 420 },
});
