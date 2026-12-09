import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C } from '../constants/theme';
import { googlePickerConfigured, importFromDriveOrDevice } from '../lib/drivePick';
import { errorText, toast } from '../lib/store';
import { Btn, Txt } from './kit';

/**
 * Bringing the user's own loops in without `drive.readonly`. The app cannot list the whole Drive.
 * On iPhone the document picker shows the Files app (and the Drive app inside it). On the web the
 * Google Picker is used when a browser key is configured, otherwise the same file picker.
 */
export function DriveImport() {
  const [busy, setBusy] = useState(false);
  const picker = googlePickerConfigured();
  const run = async () => {
    setBusy(true);
    try {
      await importFromDriveOrDevice();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={s.box}>
      <Txt style={s.note}>
        {picker
          ? 'Dateien direkt aus Google Drive wählen. Die App sieht danach nur die gewählten Dateien und den Ordner LOOPVX, den sie selbst anlegt. Audio kommt in die Library, eine .mid wird zur MIDI-Spur.'
          : 'Die App durchsucht dein Drive nicht mehr. Wähle die Dateien selbst: auf dem iPhone über die Dateien-App (dort liegt auch Google Drive), am Computer über die Dateiauswahl. Audio kommt in die Library (Ordner „Uploads“), eine .mid wird zur MIDI-Spur.'}
      </Txt>
      <View style={s.row}>
        <Btn kind="primary" small disabled={busy} accessibilityLabel="Dateien wählen" onPress={() => void run()}>
          {busy ? 'Öffne …' : 'Dateien wählen'}
        </Btn>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  box: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  note: { color: C.muted, fontSize: 12, lineHeight: 17 },
});
