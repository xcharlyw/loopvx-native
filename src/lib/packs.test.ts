import { buyState, myPacks, packContentsText, packFromRow, packIosPriceText, packPriceText, packSampleOf, packTempoText } from './packs';
import { isShareable } from './sharing';

const row = { id: 'drknss-1', title: 'DRKNSS Vol 1', artist: 'Carl Haze x Stanix', label: 'DRKNSS Music', genre: 'Hard Techno', bpm_min: 150, bpm_max: 160, price_web: 1999, price_ios: 2499 };

describe('packs', () => {
  it('formats web and iOS prices', () => {
    const p = packFromRow(row)!;
    expect(packPriceText(p)).toBe('19,99 €');
    expect(packIosPriceText(p)).toBe('24,99 €');
    expect(packIosPriceText({ priceIos: null })).toBe('Preis folgt');
    expect(packPriceText({ priceWeb: 0 })).toBe('Gratis');
  });
  it('reads a row with its contents', () => {
    const p = packFromRow(row, [{ category: 'kick' }, { category: 'kick' }, { category: 'vocal' }, { category: 'weird' }])!;
    expect(p.itemCount).toBe(4);
    expect(packContentsText(p)).toBe('2 Kicks · 1 Vocals · 1 Sonstiges');
    expect(packTempoText(p)).toBe('150–160 BPM');
    expect(packFromRow({ id: '' })).toBeNull();
  });
  it('turns a pack file into a library sample in the pack folder that is not shared on', () => {
    const s = packSampleOf({ id: 'i1', name: 'Kick 01.wav', category: 'kick', folder: 'Kicks', bpm: 150, key: null, size: 9 }, 'DRKNSS Vol 1');
    expect(s).toMatchObject({ id: 'pack:i1', folder: 'DRKNSS Vol 1/Kicks', bpm: 150 });
    expect(isShareable(s as never)).toBe(false);
  });
  it('never offers a purchase it cannot make', () => {
    expect(buyState({ owned: true, signedIn: true, platform: 'web', stripe: true })).toBe('owned');
    expect(buyState({ owned: false, signedIn: false, platform: 'web', stripe: true })).toBe('signin');
    expect(buyState({ owned: false, signedIn: true, platform: 'web', stripe: false })).toBe('setup');
    expect(buyState({ owned: false, signedIn: true, platform: 'web', stripe: null })).toBe('setup');
    expect(buyState({ owned: false, signedIn: true, platform: 'web', stripe: true })).toBe('web');
    expect(buyState({ owned: false, signedIn: true, platform: 'ios', stripe: true })).toBe('ios');
  });
  it('groups library samples by top-level folder, biggest first', () => {
    const list = myPacks([{ folder: 'A/Kicks' }, { folder: 'A' }, { folder: 'B' }, { folder: undefined }, { folder: '' }, { folder: 'A/Hats' }]);
    expect(list).toEqual([
      { folder: 'A', count: 3 },
      { folder: 'B', count: 1 },
    ]);
  });
});
