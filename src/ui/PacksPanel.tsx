import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { loadCatalog, loadItems, loadOrders, loadOwned, previewingPack, shopPlatform, startCheckout, stopPackPreview, stripeConfigured, togglePackPreview, unlockPack, type PackOrder } from '../lib/packShop';
import { buyState, myPacks, packContentsText, packIosPriceText, packPriceText, packTempoText, type PackItemMeta, type ShopPack } from '../lib/packs';
import { setState, toast, useStore } from '../lib/store';
import { useSession } from '../lib/supabase';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

// Packs (issues #181, #186): the shop reads the catalogue and the owner list from Supabase, pays through Stripe on the web
// (api/packs.ts) and unlocks owned packs into the library. The app never marks a pack as bought by itself: ownership comes from the server.

type Tab = 'shop' | 'mine';

const ORDER_TEXT: Record<PackOrder['status'], string> = { pending: 'Offen (nicht bezahlt)', paid: 'Bezahlt', expired: 'Abgelaufen', refunded: 'Erstattet' };
const SUPPORT = 'Support & Rückerstattung: schreib an DRKNSS Music (Kontaktadresse folgt). Bei Problemen mit einem Kauf nenne die Bestell-Nummer.';

export function PacksPanel() {
  const [tab, setTab] = useState<Tab>('shop');
  const [open, setOpen] = useState<string | null>(null);
  const [packs, setPacks] = useState<ShopPack[] | null>(null);
  const [owned, setOwned] = useState<string[]>([]);
  const [orders, setOrders] = useState<PackOrder[]>([]);
  const [stripe, setStripe] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const samples = useStore((st) => st.samples);
  const signedIn = !!useSession();
  const mine = myPacks(samples);

  const reload = useCallback(async () => {
    try {
      setProblem(null);
      const [p, o, ord] = await Promise.all([loadCatalog(), loadOwned(), loadOrders()]);
      setPacks(p);
      setOwned(o);
      setOrders(ord);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setPacks((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    void reload();
    void stripeConfigured().then(setStripe);
    // Back from Stripe: the webhook may need a moment, so look a few times.
    const back = typeof window !== 'undefined' && /checkout=success/.test(window.location?.search ?? '');
    if (!back) return;
    let n = 0;
    const t = setInterval(() => {
      void reload();
      if (++n >= 8) clearInterval(t);
    }, 3000);
    return () => clearInterval(t);
  }, [reload]);

  useEffect(() => () => stopPackPreview(), []);

  const pack = packs?.find((p) => p.id === open);
  const ownedPacks = (packs ?? []).filter((p) => owned.includes(p.id));
  return (
    <Sheet title="Packs">
      <View style={s.tabs}>
        <Chip variant={tab === 'shop' ? 'on' : 'ghost'} onPress={() => { setTab('shop'); setOpen(null); }} accessibilityLabel="Shop">
          Shop
        </Chip>
        <Chip variant={tab === 'mine' ? 'on' : 'ghost'} onPress={() => setTab('mine')} accessibilityLabel="Meine Packs">
          {`Meine Packs (${Math.max(mine.length, ownedPacks.length)})`}
        </Chip>
      </View>
      {problem && (
        <View style={s.notice}>
          <Txt style={s.noticeText}>{problem}</Txt>
        </View>
      )}
      {tab === 'shop' &&
        (packs === null ? (
          <Txt style={[s.meta, { padding: 14 }]}>Lädt …</Txt>
        ) : pack ? (
          <PackDetail pack={pack} owned={owned.includes(pack.id)} signedIn={signedIn} stripe={stripe} orders={orders.filter((o) => o.packId === pack.id)} onBack={() => setOpen(null)} onChanged={reload} />
        ) : (
          <ShopList packs={packs} owned={owned} onOpen={setOpen} />
        ))}
      {tab === 'mine' && (
        <>
          <Section title="Gekaufte Packs">
            {!signedIn ? (
              <Txt style={s.meta}>Melde dich an, um deine gekauften Packs zu sehen.</Txt>
            ) : ownedPacks.length === 0 ? (
              <Txt style={s.meta}>Noch kein Pack gekauft.</Txt>
            ) : (
              ownedPacks.map((p) => <OwnedRow key={p.id} pack={p} inLibrary={samples.filter((x) => x.id.startsWith('pack:') && (x.folder ?? '').split('/')[0] === p.title).length} />)
            )}
          </Section>
          <Section title="Meine Ordner">
            {mine.length === 0 ? (
              <Txt style={s.meta}>Noch keine Ordner. Samples aus Drive, Splice oder vom Gerät landen hier als Ordner.</Txt>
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
          {orders.length > 0 && (
            <Section title="Bestellungen">
              {orders.map((o) => (
                <View key={o.id} style={s.row}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt numberOfLines={1} style={s.name}>{packs?.find((p) => p.id === o.packId)?.title ?? o.packId}</Txt>
                    <Txt style={s.meta}>{`${ORDER_TEXT[o.status]} · ${(o.amountCents / 100).toFixed(2).replace('.', ',')} € · ${o.createdAt.slice(0, 10)} · Nr. ${o.id.slice(0, 8)}`}</Txt>
                  </View>
                </View>
              ))}
              <Txt style={s.meta}>{SUPPORT}</Txt>
            </Section>
          )}
        </>
      )}
    </Sheet>
  );
}

function ShopList({ packs, owned, onOpen }: { packs: ShopPack[]; owned: string[]; onOpen: (id: string) => void }) {
  return (
    <Section title="Sample-Packs">
      {packs.length === 0 && <Txt style={s.meta}>Noch keine Packs im Shop.</Txt>}
      {packs.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`${p.title} ansehen`} onPress={() => onOpen(p.id)} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.panel2 }]}>
          {p.coverUrl ? <Image source={{ uri: p.coverUrl }} style={s.coverSmall} /> : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt numberOfLines={1} style={s.name}>{p.title}</Txt>
            <Txt style={s.meta}>{[p.artist, p.genre, packTempoText(p)].filter(Boolean).join(' · ')}</Txt>
            <Txt style={s.meta}>{packContentsText(p)}</Txt>
          </View>
          <Txt style={s.soon}>{owned.includes(p.id) ? 'Gekauft' : packPriceText(p)}</Txt>
        </Pressable>
      ))}
    </Section>
  );
}

function OwnedRow({ pack, inLibrary }: { pack: ShopPack; inLibrary: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setBusy('Lädt …');
    try {
      const n = await unlockPack(pack.id, (d, t) => setBusy(`Lädt ${d}/${t} …`));
      toast(n ? `${n} Samples aus „${pack.title}“ in der Library.` : 'Alles schon in der Library.');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={s.row}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt numberOfLines={1} style={s.name}>{pack.title}</Txt>
        <Txt style={s.meta}>{`${inLibrary} von ${pack.itemCount} Samples in der Library`}</Txt>
      </View>
      {inLibrary > 0 && <Btn small onPress={() => setState({ panel: 'library', libraryJump: pack.title })}>Öffnen</Btn>}
      <Btn small onPress={load} disabled={!!busy}>{busy ?? (inLibrary >= pack.itemCount ? 'Prüfen' : 'In Library laden')}</Btn>
    </View>
  );
}

function PackDetail({ pack, owned, signedIn, stripe, orders, onBack, onChanged }: { pack: ShopPack; owned: boolean; signedIn: boolean; stripe: boolean | null; orders: PackOrder[]; onBack: () => void; onChanged: () => Promise<void> }) {
  const [items, setItems] = useState<PackItemMeta[]>([]);
  const [playing, setPlaying] = useState(previewingPack() === pack.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  useEffect(() => {
    void loadItems(pack.id).then(setItems).catch(() => undefined);
  }, [pack.id]);
  const state = buyState({ owned, signedIn, platform: shopPlatform(), stripe });
  const play = async () => {
    try {
      setPlaying((await togglePackPreview(pack)) === pack.id);
    } catch (e) {
      setPlaying(false);
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const unlock = () =>
    run('Lädt …', async () => {
      const n = await unlockPack(pack.id, (d, t) => setBusy(`Lädt ${d}/${t} …`));
      toast(n ? `${n} Samples in der Library.` : 'Alles schon in der Library.');
      setState({ panel: 'library', libraryJump: pack.title });
    });
  return (
    <Section title={pack.title}>
      <Btn small onPress={onBack} accessibilityLabel="Zurück zur Liste">‹ Zurück</Btn>
      {pack.coverUrl ? <Image source={{ uri: pack.coverUrl }} style={s.cover} resizeMode="cover" /> : null}
      <Txt style={s.meta}>{[pack.artist, pack.label, pack.genre, packTempoText(pack), pack.key].filter(Boolean).join(' · ')}</Txt>
      {pack.description ? <Txt>{pack.description}</Txt> : null}
      <Txt style={s.meta}>{`Inhalt: ${pack.itemCount} Samples${packContentsText(pack) ? ` (${packContentsText(pack)})` : ''}`}</Txt>
      {items.length > 0 && (
        <View style={s.chips}>
          {items.slice(0, 12).map((it) => (
            <Chip key={it.id}>{it.name.replace(/\.[a-z0-9]+$/i, '')}</Chip>
          ))}
          {items.length > 12 && <Chip>{`+${items.length - 12}`}</Chip>}
        </View>
      )}
      <Btn onPress={play} disabled={!pack.previewUrl} accessibilityLabel="Vorschau">{!pack.previewUrl ? 'Keine Vorschau' : playing ? '■ Vorschau stoppen' : '▶ Vorschau'}</Btn>
      {!owned && <Txt style={s.meta}>Ohne Kauf ist nur die Vorschau hörbar: die Samples sind gesperrt und lassen sich nicht laden.</Txt>}

      {!owned && (
        <View style={s.licence}>
          <Txt style={s.name}>Lizenz</Txt>
          <Txt style={s.meta}>{pack.licence || 'Für dieses Pack ist noch kein Lizenztext hinterlegt.'}</Txt>
        </View>
      )}

      {state === 'owned' && (
        <>
          <Btn kind="primary" onPress={unlock} disabled={!!busy}>{busy ?? 'In Library laden'}</Btn>
          <Txt style={s.meta}>Gehört dir. Dieselbe Anmeldung schaltet es auf jedem Gerät frei.</Txt>
        </>
      )}
      {state === 'signin' && <Btn kind="primary" onPress={() => setState({ panel: 'settings' })}>{`Anmelden zum Kaufen · ${packPriceText(pack)}`}</Btn>}
      {state === 'web' && (
        <>
          <Chip variant={agreed ? 'on' : 'ghost'} onPress={() => setAgreed(!agreed)} accessibilityLabel="Lizenz akzeptieren">
            {agreed ? '✓ Lizenz gelesen und akzeptiert' : 'Lizenz gelesen und akzeptiert'}
          </Chip>
          <Btn kind="primary" disabled={!agreed || !!busy} onPress={() => run('Öffnet Kasse …', () => startCheckout(pack.id))}>
            {busy ?? `Kaufen · ${packPriceText(pack)}`}
          </Btn>
          <Txt style={s.meta}>{`Bezahlung über Stripe. iOS-Preis in der App: ${packIosPriceText(pack)}. Das Pack wird erst nach bestätigter Zahlung freigeschaltet.`}</Txt>
        </>
      )}
      {state === 'setup' && (
        <View style={s.notice}>
          <Txt style={s.noticeText}>Bezahlung ist noch nicht eingerichtet (Stripe-Schlüssel fehlen auf dem Server, siehe docs/PACKS.md). Es kann nichts gekauft werden.</Txt>
        </View>
      )}
      {state === 'ios' && (
        <View style={s.notice}>
          <Txt style={s.noticeText}>{`In der iPhone-App ist der Kauf noch nicht freigeschaltet (Apple In-App-Kauf folgt, Preis dort ${packIosPriceText(pack)}). Kaufe im Web für ${packPriceText(pack)}: dieselbe Anmeldung schaltet das Pack hier frei.`}</Txt>
        </View>
      )}
      {orders.length > 0 && (
        <Txt style={s.meta}>{`Bestellung: ${ORDER_TEXT[orders[0].status]} · Nr. ${orders[0].id.slice(0, 8)}`}</Txt>
      )}
      {owned && orders.length === 0 ? null : <Txt style={s.meta}>{SUPPORT}</Txt>}
      {orders[0]?.status === 'pending' && (
        <Btn small onPress={() => void onChanged()}>Status aktualisieren</Btn>
      )}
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
  licence: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, gap: 4 },
  cover: { width: '100%', height: 180, borderRadius: 12, backgroundColor: C.panel2 },
  coverSmall: { width: 48, height: 48, borderRadius: 8, backgroundColor: C.panel2 },
});
