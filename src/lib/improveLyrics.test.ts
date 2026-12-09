jest.mock('./supabase', () => ({ getSession: jest.fn() }));
jest.mock('./styleRun', () => ({ activeProfile: async () => null }));

import { improveLyrics } from './lyrics';
import { getSession } from './supabase';

describe('improveLyrics', () => {
  it('refuses a too-long text in German before signing in or calling the server', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const song = `${'a'.repeat(2990)}\nENDE DES LIEDES`;
    await expect(improveLyrics(song)).rejects.toThrow(/Text zu lang[\s\S]*Ende würde beim Verbessern verloren gehen/);
    await expect(improveLyrics(Array.from({ length: 65 }, (_, i) => `Zeile ${i + 1}`).join('\n'))).rejects.toThrow(/65 Zeilen/);
    expect(getSession).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
