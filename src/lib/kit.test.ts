import type { Sample } from '../types';
import { chooseKit, hasEmptyBars, swapOptions, isMaterial, kitCandidates, kitKey, kitText, packOf } from './kit';

const S = (id: string, name: string, category: Sample['category'], extra: Partial<Sample> = {}): Sample => ({ id, name, category, addedAt: 1, ...extra });

// Karl's "Projekt 13" library, roughly: what went wrong there must not be picked again.
const LIB: Sample[] = [
  S('stem', 'Hardtekk Tutorial - Drums.mp3', 'kick', { folder: 'Stems Export/Hardtekk Tutorial', bpm: 155, duration: 180 }),
  S('ai', 'Stimme PSP Money – Fierce female rave.mp3', 'vocal', { folder: 'AI Vocals' }),
  S('rec', 'Aufnahme 18.10. 22:36.wav', 'kick', { id: 'rec:1', folder: 'Aufnahmen', bpm: 155 } as Partial<Sample>),
  S('kick', 'PSP_PYREZ_KICK_LOOP_155_BPM.wav', 'kick', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, duration: 6.2 }),
  S('kick2', 'Hardtekk_Kick_Loop_155.wav', 'kick', { folder: 'Hardtekk Pack', bpm: 155, duration: 6.2 }),
  S('top', '002_PSP_PYREZ_PERCUSSION_LOOP_155_BPM.wav', 'top', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, duration: 6.2 }),
  S('top2', 'Other_Top_Loop_150.wav', 'top', { folder: 'Other Pack', bpm: 150, duration: 6.4 }),
  S('cmaj', '001_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_CMaj.wav', 'synth', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, key: 'C major', duration: 12.4 }),
  S('cmin', '003_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_CMin.wav', 'synth', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, key: 'C minor', duration: 12.4 }),
  S('vcmin', '001_PSP_PYREZ_FULL_VOCAL_155_BPM_CMin.wav', 'vocal', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, key: 'C minor' }),
  S('vfs', '002_PSP_PYREZ_FULL_VOCAL_155_BPM_F#Min.wav', 'vocal', { folder: 'PSP PYREZ HARD SOUNDS', bpm: 155, key: 'F# minor' }),
  S('long', 'Synth Song Part 155 Fmin.wav', 'synth', { folder: 'Other Pack', bpm: 155, key: 'F minor', duration: 50 }),
];

describe('isMaterial', () => {
  it('stems, generated voices, takes, renders and tutorials are not material; pack loops are', () => {
    expect(LIB.filter(isMaterial).map((s) => s.id)).toEqual(['kick', 'kick2', 'top', 'top2', 'cmaj', 'cmin', 'vcmin', 'vfs', 'long']);
    expect(isMaterial({ id: 'freeze:1', name: 'Bass (eingefroren).wav', folder: 'Eingefroren' })).toBe(false);
    expect(isMaterial({ id: 'x', name: 'Tune - Top Loop.wav', folder: 'Somewhere' })).toBe(false);
    expect(isMaterial({ id: 'drive:1', name: 'RY_HADES_FX_IMPACT_013.wav', folder: 'RY' })).toBe(true);
  });
});

describe('kitCandidates', () => {
  it('only real loops near the tempo: no song parts over 16 bars', () => {
    expect(kitCandidates(LIB, 'synth', 155).map((s) => s.id)).toEqual(['cmaj', 'cmin']);
    expect(kitCandidates(LIB, 'kick', 155).map((s) => s.id)).toEqual(['kick', 'kick2']);
    expect(kitCandidates(LIB, 'top', 155).map((s) => s.id)).toEqual(['top', 'top2']);
    // the window is 10 BPM (150..160 is the builder's range, so every pack in it fits at every tempo of it); 11 away is out
    expect(kitCandidates(LIB, 'top', 160).map((s) => s.id)).toEqual(['top', 'top2']);
    expect(kitCandidates(LIB, 'top', 161).map((s) => s.id)).toEqual(['top']);
  });
});

describe('only finished kicks are the kick of the kit', () => {
  const lib: Sample[] = [
    S('fin', 'Kick Loop 155.wav', 'kick', { bpm: 155, duration: 6.2 }),
    S('fin2', 'Hard Kick Shot.wav', 'kick', { duration: 0.4 }),
    S('punch', 'Punch Kick 155.wav', 'kick', { bpm: 155, duration: 6.2 }),
    S('rumble', 'Rumble Loop 155.wav', 'kick', { bpm: 155, duration: 6.2 }),
    S('typed', 'Kick Loop 2 155.wav', 'kick', { bpm: 155, duration: 6.2, kickKind: 'rumble' }),
    S('bass', 'Sub Bass Loop 155 Fmin.wav', 'synth', { bpm: 155, key: 'F minor', duration: 6.2 }),
    S('lead', 'Rave Lead 155 Fmin.wav', 'synth', { bpm: 155, key: 'F minor', duration: 6.2 }),
  ];

  it('takes finished kick loops and shots only, and no bass or rumble as the synth', () => {
    expect(kitCandidates(lib, 'kick', 155).map((s) => s.id)).toEqual(['fin', 'fin2']);
    expect(kitCandidates(lib, 'synth', 155).map((s) => s.id)).toEqual(['lead']);
    for (let seed = 1; seed <= 20; seed++) {
      const kit = chooseKit(lib, { bpm: 155, seed });
      expect(['fin', 'fin2']).toContain(kit.kick!.id);
      expect(kit.synth!.id).toBe('lead');
    }
  });

  it('has no kick when the library holds only punches and rumbles', () => {
    expect(chooseKit(lib.filter((s) => !['fin', 'fin2'].includes(s.id)), { bpm: 155, seed: 1 }).kick).toBeUndefined();
  });
});

describe('the whole library gets its turn (Karl: "use my whole library, not just PSP PYREZ")', () => {
  // Four complete packs at the same tempo and key; one of them has file names that start with numbers (they sort first).
  const PACKS = ['PSP PYREZ', 'RY WRAITH', 'SSE', 'Zed Audio'];
  const pack = (p: string, i: number): Sample[] => {
    const num = p === 'PSP PYREZ' ? `00${i + 1}_` : '';
    const f = p;
    return [
      S(`${p}-k`, `${num}${p}_KICK_LOOP_155.wav`, 'kick', { folder: f, bpm: 155, duration: 6.2 }),
      S(`${p}-t`, `${num}${p}_TOP_LOOP_155.wav`, 'top', { folder: f, bpm: 155, duration: 6.2 }),
      S(`${p}-s`, `${num}${p}_SYNTH_LOOP_155_FMin.wav`, 'synth', { folder: f, bpm: 155, key: 'F minor', duration: 12.4 }),
      S(`${p}-v`, `${num}${p}_VOCAL_155_FMin.wav`, 'vocal', { folder: f, bpm: 155, key: 'F minor' }),
    ];
  };
  const lib = PACKS.flatMap(pack);

  it('picks every pack in turn, none wins for its file names', () => {
    const counts = new Map<string, number>();
    for (let seed = 1; seed <= 80; seed++) {
      const kit = chooseKit(lib, { bpm: 155, seed });
      const p = packOf(kit.synth!).toUpperCase();
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(PACKS.map((p) => p.toUpperCase()).sort());
    for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(8);
  });

  it('a kit keeps its parts in one pack when the library has complete packs', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const kit = chooseKit(lib, { bpm: 155, seed });
      expect(new Set([kit.kick, kit.top, kit.synth, kit.vocal].map((s) => packOf(s!))).size).toBe(1);
    }
  });

  it('a style word helps a little but never decides alone', () => {
    const withWord = lib.map((s) => (packOf(s) === 'sse' ? { ...s, name: s.name.replace('SSE', 'SSE_RAVE') } : s));
    const picked = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) picked.add(packOf(chooseKit(withWord, { bpm: 155, seed, style: ['rave'] }).synth!));
    expect(picked.size).toBeGreaterThan(1);
  });

  it('uses a pack at 150 BPM in a tune of 160 and the other way round', () => {
    const only150 = lib.map((s) => ({ ...s, bpm: 150 }));
    expect(chooseKit(only150, { bpm: 160, seed: 1 }).synth).toBeDefined();
    const only160 = lib.map((s) => ({ ...s, bpm: 160 }));
    expect(chooseKit(only160, { bpm: 150, seed: 1 }).kick).toBeDefined();
  });
});

describe('chooseKit', () => {
  it('one pack, in one key: the synth sets the key and the vocal fits it', () => {
    for (let seed = 1; seed < 8; seed++) {
      const kit = chooseKit(LIB, { bpm: 155, seed });
      expect(kit.synth?.id).toBe('cmin'); // C major has no fitting vocal
      expect(kit.vocal?.id).toBe('vcmin');
      expect(kit.key).toBe('C minor');
      expect(kit.kick?.id).toBe('kick'); // same pack, and never the hardtekk loop
      expect(kit.top?.id).toBe('top');
    }
  });

  it('a fixed key (asked for, or the user’s own loops) rules the synth and vocal', () => {
    const kit = chooseKit(LIB, { bpm: 155, seed: 1, key: 'F minor' });
    expect(kit.synth?.id).toBe('cmin'); // C minor is F minor's fifth: it mixes
    expect(kit.key).toBe('F minor');
    expect(chooseKit(LIB, { bpm: 155, seed: 1, key: 'E major' }).synth).toBeUndefined();
  });

  it('skip and keep: a swapped part is replaced, the others stay', () => {
    const first = chooseKit(LIB, { bpm: 155, seed: 1 });
    const swapped = chooseKit(LIB, { bpm: 155, seed: 1, skip: new Set(['kick']), keep: { synth: first.synth, top: first.top, vocal: first.vocal } });
    expect(swapped.kick?.id).toBe('kick2');
    expect(swapped.synth?.id).toBe(first.synth?.id);
  });

  it('swapping a part keeps the key: no synth in another key next to the kept vocal', () => {
    const kit = chooseKit(LIB, { bpm: 155, seed: 1 });
    expect(chooseKit(LIB, swapOptions(kit, 'synth', { bpm: 155, seed: 1 })).synth).toBeUndefined(); // C major does not fit C minor
    expect(swapOptions(kit, 'synth', { bpm: 155, seed: 1 }).key).toBe('C minor');
  });

  it('style words win, other genres lose', () => {
    const lib = [S('a', 'Techno Synth Loop 155 Am.wav', 'synth', { bpm: 155, key: 'A minor' }), S('b', 'Hardtekk Synth Loop 155 Am.wav', 'synth', { bpm: 155, key: 'A minor' })];
    expect(chooseKit(lib, { bpm: 155, seed: 3 }).synth?.id).toBe('a');
    expect(chooseKit(lib, { bpm: 155, seed: 3, techno: false, style: ['hardtekk'] }).synth?.id).toBe('b');
  });

  it('text and key', () => {
    const kit = chooseKit(LIB, { bpm: 155, seed: 1 });
    expect(kitText(kit)).toContain('Synth: 003_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_CMin (C minor)');
    expect(kitKey(kit, { key: 'F minor' })).toBe('C minor');
    expect(kitKey(kit, { key: 'C minor' })).toBeUndefined();
    expect(packOf(LIB[3])).toBe('psp pyrez hard sounds');
  });
});

describe('hasEmptyBars', () => {
  it('a loop with a quarter of its bars (near) silent is not a seamless loop', () => {
    expect(hasEmptyBars([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3])).toBe(false);
    expect(hasEmptyBars([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.02, 0.01])).toBe(true);
    expect(hasEmptyBars([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.02])).toBe(false);
    expect(hasEmptyBars([0, 0])).toBe(true);
  });
});

describe('favourites and the kind of top loop', () => {
  const synth = S('syn', 'Lead Loop 150 Fmin.wav', 'synth', { folder: 'A', bpm: 150, key: 'F minor', duration: 6.4 });
  const kicks = [S('k1', 'Kick Loop 150 A.wav', 'kick', { folder: 'A', bpm: 150, duration: 6.4 }), S('k2', 'Kick Loop 150 B.wav', 'kick', { folder: 'A', bpm: 150, duration: 6.4, favorite: true })];

  it('a favourite wins among parts that fit as well', () => {
    for (let seed = 1; seed <= 8; seed++) expect(chooseKit([synth, ...kicks], { bpm: 150, seed }).kick?.id).toBe('k2');
  });

  it('the top loop is a tops or groove loop, not a hats-only, percussion or ride loop', () => {
    const tops = [
      S('hat', 'Hihat Loop 150.wav', 'top', { folder: 'A', bpm: 150, duration: 6.4 }),
      S('perc', 'Perc Loop 150.wav', 'top', { folder: 'A', bpm: 150, duration: 6.4 }),
      S('groove', 'Groove Loop 150.wav', 'top', { folder: 'B', bpm: 150, duration: 6.4 }),
    ];
    for (let seed = 1; seed <= 8; seed++) expect(chooseKit([synth, ...tops], { bpm: 150, seed }).top?.id).toBe('groove');
  });
});

describe('a Schranz kick loop imported as Other is the kit kick', () => {
  it('is chosen', () => {
    const lib: Sample[] = [
      { id: 'k', name: 'RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav', category: 'other', addedAt: 1, bpm: 155, duration: 4 * 4 * (60 / 155) },
      { id: 's', name: 'PSP_Synth_Loop_155_Fmin.wav', category: 'synth', addedAt: 1, bpm: 155, key: 'F minor', duration: 4 * 4 * (60 / 155) },
    ];
    expect(chooseKit(lib, { bpm: 155, seed: 1 }).kick?.id).toBe('k');
  });
});
