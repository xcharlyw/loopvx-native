import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { shorterVersionWarning, shownVersions, versionText, type TextVersion } from '../lib/lyrics';
import { Chip, Txt } from './kit';

/**
 * Up to three "Text verbessern" versions. The Songtext panel and the prompt bar both use this,
 * including the confirm before a shorter version replaces the text.
 */
export function ImproveVersions({
  source,
  versions,
  arm,
  onArm,
  onTake,
  onDismiss,
}: {
  source: string;
  versions: TextVersion[];
  /** Index whose "Übernehmen" is armed ("Trotzdem übernehmen"). */
  arm: number | null;
  onArm: (index: number | null) => void;
  /** `confirmed` is true when the user accepted a shorter version. */
  onTake: (version: TextVersion, confirmed: boolean) => void;
  onDismiss: (version: TextVersion) => void;
}) {
  const list = shownVersions(versions);
  if (!list.length) return null;
  return (
    <View>
      {list.map((v, i) => {
        const short = shorterVersionWarning(source, v.lines);
        const armed = !!short && arm === i;
        return (
          <View key={`${i}-${v.note}`} style={s.card}>
            <Txt style={s.cardTitle}>
              Version {i + 1}
              {v.rhyme ? ` · Reim ${v.rhyme}` : ''}
            </Txt>
            <Txt style={s.cardLines}>{versionText(v)}</Txt>
            {v.note !== '' && <Txt style={s.small}>{v.note}</Txt>}
            {short && <Txt style={[s.small, { color: C.danger }]}>{short}</Txt>}
            <View style={s.row}>
              <Chip
                variant="solid"
                accessibilityLabel={armed ? 'Trotzdem übernehmen' : 'Übernehmen'}
                onPress={() => {
                  if (short && arm !== i) {
                    onArm(i);
                    return;
                  }
                  onTake(v, armed);
                }}
              >
                {armed ? 'Trotzdem übernehmen' : 'Übernehmen'}
              </Chip>
              <Chip
                onPress={() => {
                  onArm(null);
                  onDismiss(v);
                }}
              >
                Weg
              </Chip>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 },
  small: { color: C.muted, fontSize: 11, lineHeight: 15, marginTop: 4 },
  card: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 10, paddingTop: 8 },
  cardTitle: { color: C.accent, fontSize: 12, ...font(700) },
  cardLines: { color: C.text, fontSize: 13, lineHeight: 18, marginTop: 2 },
});
