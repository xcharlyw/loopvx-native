import { StyleSheet } from 'react-native';
import { C, font, mono } from '../constants/theme';

/** Shared styles of the Community panel and its chat room (the original's .search, .project-item, .sample-meta, .chip look). */
export const s = StyleSheet.create({
  input: {
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    paddingHorizontal: 12,
    marginBottom: 8,
    color: C.text,
    ...font(400),
    fontSize: 14,
    outlineWidth: 0,
  },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  meta: { ...mono(), fontSize: 11, color: C.muted },
  note: { color: C.muted, fontSize: 13 },
  h: { ...font(600), fontSize: 13, color: C.muted, marginTop: 16, marginBottom: 4 },
  kind: { borderWidth: 1, borderColor: C.line, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2 },
  kindText: { fontSize: 10, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, paddingHorizontal: 12 },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginVertical: 10 },
  box: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: C.accent, borderColor: C.accent },
});
