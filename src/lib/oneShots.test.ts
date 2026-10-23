import { drumHitOf, hitClips, isOneShot, sampleBars } from './oneShots';

describe('one-shots', () => {
  it('knows a one-shot by its name or its length', () => {
    expect(isOneShot({ name: '001_PSP_PYREZ_CLAP_SHOT_155_BPM.wav', bpm: 155 }, 155)).toBe(true);
    expect(isOneShot({ name: 'Kick One Shot 03.wav' }, 155)).toBe(true);
    expect(isOneShot({ name: 'Hits Loop 155.wav', bpm: 155 }, 155)).toBe(false);
    expect(isOneShot({ name: '003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav', duration: 0.45 }, 155)).toBe(true);
    expect(isOneShot({ name: 'Top Loop 155.wav', bpm: 155, duration: (240 / 155) * 2 }, 155)).toBe(false);
    expect(isOneShot({ name: 'Mystery.wav' }, 155)).toBe(false); // nothing known: treated as a loop
  });

  it('measures the sample in bars of the project', () => {
    expect(sampleBars({ duration: 240 / 155, bpm: 155 }, 150)).toBeCloseTo(1);
    expect(sampleBars({ duration: 0.4 }, 150)).toBeCloseTo(0.25);
  });

  it('reads the drum from the name, else from the track', () => {
    expect(drumHitOf('001_PSP_PYREZ_CLAP_SHOT_155_BPM', 'hat')).toBe('clap');
    expect(drumHitOf('Rumble Kick 4', 'hat')).toBe('kick');
    expect(drumHitOf('Open HH 2', 'kick')).toBe('hat');
    expect(drumHitOf('003_PSP_PYREZ_HARD_TECHNO_PUNCH', 'kick')).toBe('kick');
  });

  it('puts the kick on every beat from the one, claps on 2 and 4, hats on the off-beats', () => {
    const kick = hitClips({ sampleId: 'k', gainDb: -2 }, 'kick', 32, 2, 0.3);
    expect(kick.map((c) => c.start)).toEqual([32, 32.25, 32.5, 32.75, 33, 33.25, 33.5, 33.75]);
    expect(kick.every((c) => c.length === 0.25 && c.gainDb === -2)).toBe(true); // a 0.3-bar kick is cut at the next beat
    expect(hitClips({ sampleId: 'c' }, 'clap', 0, 1, 0.1).map((c) => [c.start, c.length])).toEqual([[0.25, 0.1], [0.75, 0.1]]);
    expect(hitClips({ sampleId: 'h' }, 'hat', 0, 1).map((c) => c.start)).toEqual([0.125, 0.375, 0.625, 0.875]);
  });
});
