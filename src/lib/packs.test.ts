import { SHOP_PACKS, myPacks, packPriceText } from './packs';

describe('packs', () => {
  it('lists the DRKNSS pack as announced', () => {
    const p = SHOP_PACKS.find((x) => x.id === 'drknss');
    expect(p?.soon).toBe(true);
    expect(packPriceText(p!)).toBe('Preis folgt');
  });
  it('formats a price', () => {
    expect(packPriceText({ priceCents: 1999 })).toBe('19,99 €');
  });
  it('groups library samples by top-level folder, biggest first', () => {
    const list = myPacks([{ folder: 'A/Kicks' }, { folder: 'A' }, { folder: 'B' }, { folder: undefined }, { folder: '' }, { folder: 'A/Hats' }]);
    expect(list).toEqual([
      { folder: 'A', count: 3 },
      { folder: 'B', count: 1 },
    ]);
  });
});
