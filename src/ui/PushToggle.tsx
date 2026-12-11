import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { C } from '../constants/theme';
import { PUSH_HINT, disablePush, enablePush, pushStatus, type PushStatus } from '../lib/push';
import { errorText, toast } from '../lib/store';
import { s } from './communityStyles';
import { Btn, Section, Txt } from './kit';

/** "Benachrichtigungen" for new chat messages and video calls (Web Push). `compact`: only shown while off, as a nudge. */
export function PushToggle({ compact }: { compact?: boolean }) {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void pushStatus().then(setStatus);
  }, []);
  if (!status || (compact && status !== 'off')) return null;

  const on = async () => {
    setBusy(true);
    try {
      const next = await enablePush();
      setStatus(next);
      if (next === 'on') toast('Benachrichtigungen sind an');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const off = async () => {
    setBusy(true);
    try {
      await disablePush();
      setStatus(await pushStatus());
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="🔔 Benachrichtigungen">
      <Txt style={[s.note, { marginBottom: status === 'on' || status === 'off' ? 10 : 0 }]}>
        {status === 'on'
          ? 'An: du wirst benachrichtigt, wenn dir jemand schreibt oder einen Video-Call startet, auch wenn SAMPLEVX zu ist.'
          : status === 'off'
            ? 'Lass dich benachrichtigen, wenn dir jemand schreibt oder dich anruft, auch wenn SAMPLEVX zu ist.'
            : PUSH_HINT[status]}
      </Txt>
      {(status === 'on' || status === 'off') && (
        <View style={{ flexDirection: 'row' }}>
          {status === 'off' ? (
            <Btn kind="primary" disabled={busy} onPress={() => void on()}>
              {busy ? 'Einen Moment …' : 'Benachrichtigungen aktivieren'}
            </Btn>
          ) : (
            <Btn small disabled={busy} onPress={() => void off()} textStyle={{ color: C.muted }}>
              Ausschalten
            </Btn>
          )}
        </View>
      )}
    </Section>
  );
}
