import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { myPacks, packPriceText, SHOP_PACKS, type ShopPack } from '../lib/packs';
import { setState, toast, useStore } from '../lib/store';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

// Packs (issue #181): the sample pack shop and "Meine Packs". Payment does not exist yet: the shop is a clearly marked placeholder
// (list, detail, preview and buy/unlock buttons that say so), "Meine Packs" is real: the library's top-level folders.

type Tab = 'shop' | 'mine';

export function PacksPanel() {
  const [tab, setTab] = useState<Tab>('shop');
  const [open, setOpen] = useState<string | null>(null);
  const samples = useStore((st) => st.samples);
  const mine = myPacks(samples);
  const pack = SHOP_PACKS.find((p) => p.id === open);
  return (
    <Sheet title="Packs">
      <View style={s.tabs}>
        <Chip variant={tab === 'shop' ? 'on' : 'ghost'} onPress={() => { setTab('shop'); setOpen(null); }} accessibilityLabel="Shop">
          Shop
        </Chip>
        <Chip variant={tab === 'mine' ? 'on' : 'ghost'} onPress={() => setTab('mine')} accessibilityLabel="Meine Packs">
          {`Meine Packs (${mine.length})`}
        </Chip>
      </View>
      {tab === 'shop' && (pack ? <PackDetail pack={pack} onBack={() => setOpen(null)} /> : <ShopList onOpen={setOpen} />)}
      {tab === 'mine' && (
        <Section title="Meine Packs">
          {mine.length === 0 ? (
            <Txt style={s.meta}>Noch keine Packs. Samples aus Drive, Splice oder vom Gerät landen hier als Ordner.</Txt>
          ) : (
            mine.map((m) => (
              <Pressable key={m.folder} accessibilityRole="button" accessibilityLabel={`${m.folder} in der Library öffnen`} onPress={() => setState({ panel: 'library', libraryJump: m.folder })} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.panel2 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt numberOfLines={1} style={s.name}>{m.folder}</Txt>
                  <Txt style={s.meta}>{m.count} Samples</Txt>
                </View>
                <Txt style={s.meta}>Öffnen ›</Txt>
              </Pressable>
            ))
          )}
        </Section>
      )}
    </Sheet>
  );
}

function ShopList({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <Section title="Sample-Packs">
      <View style={s.notice}>
        <Txt style={s.noticeText}>Platzhalter: Der Shop ist noch nicht freigeschaltet. Es wird nichts abgebucht.</Txt>
      </View>
      {SHOP_PACKS.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`${p.name} ansehen`} onPress={() => onOpen(p.id)} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.panel2 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt numberOfLines={1} style={s.name}>{p.name}</Txt>
            <Txt style={s.meta}>{p.artist} · {p.tempo}</Txt>
          </View>
          <Txt style={s.soon}>{p.soon ? 'Bald' : packPriceText(p)}</Txt>
        </Pressable>
      ))}
    </Section>
  );
}

function PackDetail({ pack, onBack }: { pack: ShopPack; onBack: () => void }) {
  return (
    <Section title={pack.name}>
      <Btn small onPress={onBack} accessibilityLabel="Zurück zur Liste">‹ Zurück</Btn>
      <Txt style={s.meta}>{pack.artist} · {pack.tempo}</Txt>
      <Txt>{pack.blurb}</Txt>
      <View style={s.chips}>
        {pack.contents.map((c) => (
          <Chip key={c}>{c}</Chip>
        ))}
      </View>
      <View style={s.notice}>
        <Txt style={s.noticeText}>Platzhalter: Vorschau und Kauf sind noch nicht aktiv, das Pack ist angekündigt.</Txt>
      </View>
      <Btn onPress={() => toast('Vorschau-Audio folgt, sobald das Pack hochgeladen ist.')}>▶ Vorschau (Platzhalter)</Btn>
      <Btn kind="primary" onPress={() => toast('Bezahlung ist noch nicht aktiv: das Pack kann noch nicht gekauft oder freigeschaltet werden.')}>
        {`Kaufen / Freischalten · ${packPriceText(pack)}`}
      </Btn>
    </Section>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingTop: 10 },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  name: { ...font(600), fontSize: 15 },
  meta: { fontSize: 12, color: C.muted },
  soon: { ...font(700), fontSize: 11, color: C.accent },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  notice: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(198,255,61,0.45)', backgroundColor: 'rgba(198,255,61,0.08)' },
  noticeText: { fontSize: 12, color: C.accent },
});
