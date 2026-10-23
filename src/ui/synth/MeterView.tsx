import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { C, mono } from '../../constants/theme';
import { LUFS_TARGETS } from '../../audio/meterMath';
import { Txt } from '../kit';
import { SKIN } from '../skin';
import { MeterReader, fmtDb, type MeterFrame } from './meterReader';

// The Meter device natively: the numbers only (LUFS, peak, max), 8 times a second. The web build draws the full MiniMeters view
// on a canvas (MeterView.web.tsx); nobody has run this on a phone build yet.

export function MeterView({ deviceId, target, width }: { deviceId: string; target: number; width: number; compact?: boolean }) {
  const reader = useRef(new MeterReader(deviceId));
  const [frame, setFrame] = useState<MeterFrame | null>(null);
  useEffect(() => {
    reader.current = new MeterReader(deviceId);
    let last = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      setFrame(reader.current.read((now - last) / 1000));
      last = now;
    }, 125);
    return () => clearInterval(id);
  }, [deviceId]);
  const goal = LUFS_TARGETS[Math.round(target)] ?? -9;
  const cells: [string, string][] = frame
    ? [
        ['S', fmtDb(frame.shortTerm)],
        ['M', fmtDb(frame.momentary)],
        ['I', fmtDb(frame.integrated)],
        ['PK', fmtDb(frame.peakDb)],
        ['MAX', fmtDb(frame.maxDb)],
        ['Ziel', String(goal)],
      ]
    : [];
  return (
    <View style={[s.box, { width }]}>
      <View style={s.cells}>
        {cells.map(([k, v]) => (
          <View key={k} style={s.cell}>
            <Txt style={s.label}>{k}</Txt>
            <Txt style={s.value}>{v}</Txt>
          </View>
        ))}
      </View>
      <Pressable accessibilityLabel="Messung zurücksetzen" onPress={() => reader.current.reset()}>
        <Txt style={s.label}>Zurücksetzen</Txt>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: SKIN.slot, borderRadius: 6, padding: 8, marginBottom: 8, gap: 6 },
  cells: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { minWidth: 56 },
  label: { ...mono(), fontSize: 9, color: C.dim },
  value: { ...mono(500), fontSize: 14, color: SKIN.lcdText },
});
