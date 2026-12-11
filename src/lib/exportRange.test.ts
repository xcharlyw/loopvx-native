import { regionOf as exportRegion, sizeText } from './exportRange';
import { createProject } from './project';
import type { Project } from '../types';

const withClip = (p: Project, start: number, length: number): Project => ({
  ...p,
  tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, clips: [{ id: 'c', sampleId: 's', start, length, offset: 0 }] } : t)),
});

describe('exportRegion', () => {
  it('defaults to the clip content, not the 8-bar loop', () => {
    const p = withClip({ ...createProject('t'), loop: { enabled: true, start: 0, end: 8 } }, 2, 14);
    expect(exportRegion(p, 'content')).toEqual({ from: 2, to: 16 });
  });
  it('uses the loop only when asked and on', () => {
    const p = withClip({ ...createProject('t'), loop: { enabled: true, start: 4, end: 8 } }, 0, 16);
    expect(exportRegion(p, 'loop')).toEqual({ from: 4, to: 8 });
    expect(exportRegion({ ...p, loop: { ...p.loop, enabled: false } }, 'loop')).toEqual({ from: 0, to: 16 });
  });
});

describe('sizeText', () => {
  it('words KB and MB', () => {
    expect(sizeText(2048)).toBe('2 KB');
    expect(sizeText(3.4 * 1024 * 1024)).toBe('3,4 MB');
  });
});
