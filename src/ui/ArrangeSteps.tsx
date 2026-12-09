import { StyleSheet, View } from 'react-native';
import { C } from '../constants/theme';
import { ARRANGE_STEPS, STEP_LABEL, cancelArrangeRun, type ArrangeStep } from '../lib/arrangeRun';
import { Btn, Txt } from './kit';

/** Plan, Clips, Vocal, Mix — the step that runs now is lit, and Abbrechen stops the run between steps. */
export function ArrangeSteps({ step }: { step: ArrangeStep | null }) {
  const at = ARRANGE_STEPS.indexOf(step ?? 'plan');
  return (
    <View style={s.row}>
      {ARRANGE_STEPS.map((id, i) => (
        <Txt key={id} style={[s.step, { color: i === at ? C.accent : i < at ? C.text : C.dim }]}>
          {STEP_LABEL[id]}
        </Txt>
      ))}
      <Btn kind="danger" onPress={cancelArrangeRun} accessibilityLabel="Abbrechen">
        Abbrechen
      </Btn>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 8 },
  step: { fontSize: 13 },
});
