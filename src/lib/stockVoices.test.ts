import { stockChoices, withStockVoice } from './stockVoices';
import type { StockVoice, Voice } from './voices';

const stock = (id: string, name: string, category = 'premade'): StockVoice => ({ id, name, category, info: '' });

describe('stock voices', () => {
  it('adds an ElevenLabs voice marked as stock and replaces the same id', () => {
    const mine: Voice[] = [{ id: 'clone_abc123', name: 'Karl', addedAt: 1 }];
    const once = withStockVoice(mine, stock('voice_rachel1', 'Rachel'), 5);
    expect(once).toEqual([...mine, { id: 'voice_rachel1', name: 'Rachel', addedAt: 5, kind: 'stock' }]);
    expect(withStockVoice(once, stock('voice_rachel1', 'Rachel Neu'), 9).filter((v) => v.id === 'voice_rachel1')).toHaveLength(1);
  });

  it('offers ready-made voices first and hides the ones already added', () => {
    const offered = [stock('voice_zed0001', 'Zed', 'professional'), stock('voice_bella1', 'Bella'), stock('voice_adam01', 'Adam'), stock('voice_rachel1', 'Rachel')];
    const have: Voice[] = [{ id: 'voice_rachel1', name: 'Rachel', addedAt: 1, kind: 'stock' }];
    expect(stockChoices(offered, have).map((v) => v.name)).toEqual(['Adam', 'Bella', 'Zed']);
  });
});
