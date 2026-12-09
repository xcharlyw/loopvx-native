import { StyleSheet, View } from 'react-native';
import { C } from '../constants/theme';
import { SECTION_ROLES, nudgeSection, toggleSectionMute, type PlanSection } from '../lib/arrangePlan';
import { Chip, Txt } from './kit';

const ROLE_LABEL: Record<(typeof SECTION_ROLES)[number], string> = {
  kickLoop: 'Kick',
  topLoop: 'Tops',
  drums: 'Drums',
  bass: 'Bass',
  synthLoop: 'Synth',
  lead: 'Lead',
  pad: 'Pad',
  vocal: 'Vocal',
};

/** The sections of the last run: ±8 bars each, and a mute chip per role. Each tap is applied by the caller as one undo step. */
export function SectionEditor({ sections, onChange }: { sections: PlanSection[]; onChange: (next: PlanSection[]) => void }) {
  return (
    <View style={s.wrap}>
      <Txt style={s.caption}>Abschnitte · ±8 Takte, ein leuchtender Chip ist in dem Abschnitt stumm</Txt>
      {sections.map((sec, i) => (
        <View key={`${sec.type}-${i}`} style={s.block}>
          <View style={s.row}>
            <Txt style={s.name} numberOfLines={1}>{sec.name ?? sec.type}</Txt>
            <Txt style={s.bars}>{`${sec.bars}`}</Txt>
            <Chip variant="ghost" onPress={() => onChange(nudgeSection(sections, i, -1))} accessibilityLabel={`${sec.name ?? sec.type} 8 Takte kürzer`}>
              −8
            </Chip>
            <Chip variant="ghost" onPress={() => onChange(nudgeSection(sections, i, 1))} accessibilityLabel={`${sec.name ?? sec.type} 8 Takte länger`}>
              +8
            </Chip>
          </View>
          <View style={s.row}>
            {SECTION_ROLES.map((role) => {
              const muted = !!sec.mute?.includes(role);
              return (
                <Chip key={role} variant={muted ? 'on' : 'ghost'} onPress={() => onChange(toggleSectionMute(sections, i, role))} accessibilityLabel={`${ROLE_LABEL[role]} ${muted ? 'spielt wieder' : 'stumm'}`}>
                  {ROLE_LABEL[role]}
                </Chip>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 8 },
  caption: { color: C.dim, fontSize: 11, marginBottom: 6 },
  block: { marginBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 4 },
  name: { color: C.text, fontSize: 13, width: 96 },
  bars: { color: C.muted, fontSize: 12, width: 28 },
});
