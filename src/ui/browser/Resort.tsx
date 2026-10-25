import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { C, font } from '../../constants/theme';
import { CATEGORY_COLORS, CATEGORY_LABELS } from '../../lib/project';
import { applyResort, resortPlan, undoResort, type ResortChange } from '../../lib/resort';
import { toast, upsertSamples, useStore } from '../../lib/store';
import { Btn, Txt } from '../kit';

/** "Library neu einsortieren": the samples the current rules would file differently, to check and untick before anything changes; undo afterwards. */
export function ResortCard({ onClose }: { onClose: () => void }) {
  const samples = useStore((st) => st.samples);
  const [plan] = useState<ResortChange[]>(() => resortPlan(samples));
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [done, setDone] = useState(false);
  const count = plan.length - skip.size;

  const toggle = (id: string) =>
    setSkip((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const apply = async () => {
    await upsertSamples(applyResort(plan, skip));
    setDone(true);
    toast(`${count} Sample(s) neu einsortiert`);
  };
  const undo = async () => {
    await upsertSamples(undoResort(plan, skip));
    toast('Einsortierung rückgängig gemacht');
    onClose();
  };

  if (!plan.length) {
    return (
      <View style={s.card}>
        <Txt style={s.note}>Alles passt schon: Kein Sample müsste anders einsortiert werden.</Txt>
        <Btn small onPress={onClose}>
          Schließen
        </Btn>
      </View>
    );
  }
  return (
    <View style={s.card}>
      <Txt style={s.title}>{done ? `${count} Sample(s) einsortiert` : `${plan.length} Sample(s) würden anders einsortiert`}</Txt>
      {!done && <Txt style={s.note}>Tippe ein Sample an, um es auszunehmen. Stems, Aufnahmen, eingefrorene Spuren und Kategorien, die du selbst gesetzt hast, fasse ich nicht an.</Txt>}
      <ScrollView style={s.list} nestedScrollEnabled>
        {plan.map((c) => {
          const off = skip.has(c.sample.id);
          return (
            <Pressable key={c.sample.id} disabled={done} accessibilityLabel={`${c.sample.name}: ${CATEGORY_LABELS[c.from]} zu ${CATEGORY_LABELS[c.to]}`} onPress={() => toggle(c.sample.id)} style={[s.row, off && s.rowOff]}>
              <Txt numberOfLines={1} style={s.name}>
                {c.sample.name}
              </Txt>
              <Txt style={[s.tag, { color: CATEGORY_COLORS[c.from] }]}>{CATEGORY_LABELS[c.from]}</Txt>
              <Txt style={s.arrow}>→</Txt>
              <Txt style={[s.tag, { color: CATEGORY_COLORS[c.to] }]}>{CATEGORY_LABELS[c.to]}</Txt>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={s.btns}>
        {done ? (
          <>
            <Btn small onPress={() => void undo()}>
              Rückgängig
            </Btn>
            <Btn small kind="primary" onPress={onClose}>
              Fertig
            </Btn>
          </>
        ) : (
          <>
            <Btn small onPress={onClose}>
              Abbrechen
            </Btn>
            <Btn small kind="primary" disabled={!count} onPress={() => void apply()}>
              {`${count} einsortieren`}
            </Btn>
          </>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { gap: 6, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  title: { ...font(600), fontSize: 13 },
  note: { color: C.muted, fontSize: 12 },
  list: { maxHeight: 220 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: C.line },
  rowOff: { opacity: 0.35 },
  name: { flex: 1, fontSize: 12 },
  tag: { ...font(600), fontSize: 11 },
  arrow: { color: C.muted, fontSize: 12 },
  btns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6 },
});
