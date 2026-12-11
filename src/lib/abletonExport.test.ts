import { DEFAULT_SEQ } from '../audio/notefx';
import type { Clip, Project, SynthSettings, Track } from '../types';
import { hasEffects, wetProject, noteName, samplerAudioForLive, samplerFileName, samplerSample, clipNotes, exportableTracks, instrumentText, liveColor, midiTrackNotes, projectInfoText, readmeText, trackEffectHints, trackFileName, uniqueSamplerName, wavInfo, audioFileInfo } from './abletonExport';
import { liveChain, simplerXml } from './als/devices';
import { encodeWav } from '../audio/wav';
import { defaultNotes, setTask } from './sessionNotes';

const clip = (start: number, length: number, notes?: Clip['notes'], extra: Partial<Clip> = {}): Clip => ({ id: `c${start}`, sampleId: notes ? '' : 's1', start, length, offset: 0, notes, ...extra });
const track = (over: Partial<Track> = {}): Track => ({ id: 't', name: 'Lead', category: 'synth', color: '#fff', volume: 1, muted: false, solo: false, clips: [], ...over }) as Track;
const project = (tracks: Track[]): Project => ({ id: 'p', name: 'Vocal Session', bpm: 156, key: 'F minor', tracks, sceneCount: 4, loop: { enabled: false, start: 0, end: 4 }, markers: [{ id: 'm', bar: 16, name: 'Drop' }], updatedAt: 0 }) as Project;

describe('ableton export of groups', () => {
  it('names the group, its tracks and that its effects are only in the reference mixdown', () => {
    const g = track({ id: 'g', name: 'Drums Bus', kind: 'group', volume: 1 });
    const a = track({ id: 'a', name: 'Kick', kind: 'audio', groupId: 'g', clips: [clip(0, 4)] });
    const info = projectInfoText(project([g, a]), [], [{ track: a, file: '01 Kick.wav' }]);
    expect(info).toContain('Gehört zur Gruppe „Drums Bus“');
    expect(info).toContain('„Drums Bus“: Kick');
    expect(info).toContain('Referenz Mixdown');
    expect(exportableTracks(project([g, a])).map((t) => t.id)).toEqual(['a']);
  });
});

describe('ableton export', () => {
  it('names files with the track number and a safe name', () => {
    expect(trackFileName(0, 'Kick + Bass/Rumble', 'wav')).toBe('01 Kick + Bass Rumble.wav');
    expect(trackFileName(11, '???', 'mid')).toBe('12 Spur.mid');
  });

  it('puts the notes of all clips on one timeline, cut at their clip and without deactivated clips', () => {
    const t = track({
      clips: [
        clip(0, 2, [{ pitch: 60, start: 0, length: 1, velocity: 1 }, { pitch: 62, start: 1.5, length: 2, velocity: 1 }]),
        clip(4, 2, [{ pitch: 64, start: 0.5, length: 1, velocity: 0.5 }]),
        clip(8, 2, [{ pitch: 65, start: 0, length: 1, velocity: 1 }], { muted: true }),
      ],
    });
    const notes = midiTrackNotes(t);
    expect(notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[60, 0, 1], [62, 1.5, 0.5], [64, 4.5, 1]]);
  });

  it('exports the notes as they sound: the sequencer is applied', () => {
    const base = { pitch: 36, start: 0, length: 1, velocity: 1 };
    const plain = midiTrackNotes(track({ clips: [clip(0, 1, [base])] }));
    const seq = midiTrackNotes(track({ clips: [clip(0, 1, [base])], seq: { ...DEFAULT_SEQ, on: true } }));
    expect(plain).toHaveLength(1);
    expect(seq.length).toBeGreaterThan(1);
  });

  it('only exports tracks that have an active clip', () => {
    const a = track({ id: 'a', clips: [clip(0, 4)] });
    const b = track({ id: 'b', clips: [clip(0, 4, undefined, { muted: true })] });
    const c = track({ id: 'c', clips: [] });
    expect(exportableTracks(project([a, b, c])).map((t) => t.id)).toEqual(['a']);
  });

  it('describes what does not travel and the Live device for it', () => {
    const comp = { id: 'd', type: 'comp' as const, on: true, params: {} };
    const kick = { id: 'e', type: 'kickstart' as const, on: false, params: {} };
    const t = track({ name: 'Bass', volume: 0.5, fx: { pan: -0.5, drive: 0.4, reverb: 0.2 }, devices: [comp, kick] });
    const chain = liveChain([comp, kick], 156);
    const report = { written: chain.translated, skipped: chain.skipped };
    const hints = trackEffectHints(t, report);
    expect(hints.join('\n')).toContain('Saturator');
    expect(hints.join('\n')).toContain('Compressor → im Set als Compressor, Regler übernommen');
    expect(hints.join('\n')).toMatch(/Nicht ins Set übernommen:[\s\S]*Kickstart \(aus\) → nicht übersetzt, selbst einsetzen: Kickstart 2/);
    expect(hints.join('\n')).toMatch(/Kickstart.*\(aus\)/);
    const info = projectInfoText(project([t]), [], [{ track: t, file: '01 Bass.wav' }], ['Spur „X“: Audio fehlt'], new Set(), { tracks: new Map([[t.id, report]]) });
    expect(info).toContain('Spur „X“: Audio fehlt');
    expect(info).toContain('Tempo: 156 BPM');
    expect(info).toContain('Takt 17: Drop');
    expect(info).toContain('-6.0 dB');
    expect(info).toContain('Pan L 50 %');
    expect(info).toContain('Wet-Version (mit den SAMPLEVX-Effekten, in Live stummgeschaltet): 01 Bass wet.wav');
  });

  it('puts the project\'s session notes into Projekt-Info.txt only when there are some', () => {
    const t = track({ name: 'Bass' });
    expect(projectInfoText(project([t]), [], [])).not.toContain('SESSION NOTES');
    const notes = setTask(defaultNotes(0), 0, 0, 'Kick');
    const info = projectInfoText({ ...project([t]), notes }, [], []);
    expect(info).toContain('SESSION NOTES:');
    expect(info).toContain('DRUMS\n  1. Kick');
  });

  it('describes instruments and the how-to', () => {
    expect(instrumentText(track({ synth: { wave: 'kit909', cutoff: 1, resonance: 0 } as Track['synth'] }), [])).toContain('Drum Rack');
    expect(instrumentText(track({ synth: { wave: 'sawtooth', cutoff: 2400, resonance: 0 } as Track['synth'] }), [])).toContain('2400 Hz');
    const smp = [{ id: 's9', name: 'Vocal Chop #3.mp3' }];
    const sampler = track({ synth: { wave: 'sample', sampleId: 's9', sampleRoot: 62, tune: -20, oneShot: true, cutoff: 1, resonance: 0 } as Track['synth'] });
    expect(instrumentText(sampler, smp)).toContain('Samples/Sampler/Vocal Chop 3.mp3');
    expect(instrumentText(sampler, smp)).toContain('Grundton D3, -20 Cent, One-Shot');
    expect(instrumentText(sampler, smp, true)).toContain('im Set als Simpler');
    expect(samplerSample(sampler, smp)?.id).toBe('s9');
    expect(samplerSample(track({ synth: { wave: 'sawtooth', cutoff: 1, resonance: 0 } as Track['synth'] }), smp)).toBeUndefined();
    expect(noteName(60)).toBe('C3');
    expect(noteName(36)).toBe('C1');
    expect(samplerFileName({ name: 'a/b:c' })).toBe('a b c.wav');
    expect(readmeText(project([]), 64.2, 'X Project')).toContain('65 Takte');
    expect(readmeText(project([]), 64, 'X Project')).toContain('156 BPM');
  });

  it('knows which tracks have effects and builds their wet render without fader and pan', () => {
    expect(hasEffects(track())).toBe(false);
    expect(hasEffects(track({ fx: { pan: 0.4 } }))).toBe(false);
    expect(hasEffects(track({ fx: { reverb: 0.2 } }))).toBe(true);
    expect(hasEffects(track({ devices: [{ id: 'd', type: 'eq', on: false, params: {} }] }))).toBe(false);
    expect(hasEffects(track({ devices: [{ id: 'd', type: 'eq', on: true, params: {} }] }))).toBe(true);
    const kick = track({ id: 'kick', name: 'Kick', volume: 0.7, clips: [clip(0, 4, [{ pitch: 36, start: 0, length: 1, velocity: 1 }])] });
    const bass = track({ id: 'bass', volume: 0.5, fx: { pump: 0.8, pumpFrom: 'kick', pan: -0.3, reverb: 0.1 }, clips: [clip(0, 4, undefined, { muted: false }), clip(8, 2, undefined, { muted: true })] });
    const w = wetProject(project([kick, bass]), bass);
    expect(w.tracks.map((t) => [t.id, t.volume])).toEqual([['bass', 1], ['kick', 0]]);
    expect(w.tracks[0].fx).toMatchObject({ pump: 0.8, pumpFrom: 'kick', reverb: 0.1, pan: 0 });
    expect(w.tracks[0].clips).toHaveLength(1);
    expect(wetProject(project([kick]), kick).tracks).toHaveLength(1);
  });

  it('cuts the notes of one clip and reads WAV headers', () => {
    const t = track({ clips: [clip(0, 1, [{ pitch: 60, start: 0.5, length: 2, velocity: 1 }, { pitch: 62, start: 1.5, length: 1, velocity: 1 }])] });
    expect(clipNotes(t, t.clips[0])).toEqual([{ pitch: 60, start: 0.5, length: 0.5, velocity: 1 }]);
    const wav = new Uint8Array(encodeWav({ sampleRate: 44100, channels: [new Float32Array(1000), new Float32Array(1000)] }));
    expect(wavInfo(wav)).toEqual({ frames: 1000, sampleRate: 44100 });
    expect(audioFileInfo(wav)).toEqual({ frames: 1000, sampleRate: 44100 });
    expect(new Set([0, 1, 2, 3, 4].map(liveColor)).size).toBe(5);
  });

  it('reads frames and rate of a WAV with extra chunks and does not invent a length for other files', () => {
    const fmt = [0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 1, 0, 2, 0, 0x80, 0xbb, 0, 0, 0, 0, 0, 0, 4, 0, 16, 0];
    const extra = [0x4c, 0x49, 0x53, 0x54, 3, 0, 0, 0, 1, 2, 3, 0]; // a LIST chunk of odd size, padded
    const data = [0x64, 0x61, 0x74, 0x61, 40, 0, 0, 0, ...new Array(40).fill(0)];
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, ...fmt, ...extra, ...data]);
    expect(audioFileInfo(wav)).toEqual({ frames: 10, sampleRate: 48000 });
    expect(audioFileInfo(new Uint8Array([0xff, 0xfb, 0, 0]))).toBeNull();
  });

  it('converts a non-WAV sample to WAV and uses the decoded length and rate', async () => {
    let decoded = false;
    const out = await samplerAudioForLive(new Uint8Array([0xff, 0xfb, 0x90, 0xc4]), async () => {
      decoded = true;
      return { sampleRate: 48000, channels: [new Float32Array(100), new Float32Array(100)] };
    });
    expect(decoded).toBe(true);
    expect(out.converted).toBe(true);
    expect(String.fromCharCode(...out.bytes.subarray(0, 4))).toBe('RIFF');
    expect(wavInfo(out.bytes)).toEqual({ frames: 100, sampleRate: 48000 });
    expect(out.frames).toBe(100);
    expect(samplerFileName({ name: 'Vocal Chop #3.mp3' }, true)).toBe('Vocal Chop 3.wav');
    const synth = { wave: 'sample', sampleId: 's9', cutoff: 16000, resonance: 0.7, attack: 0.001, decay: 0.2, sustain: 1, release: 0.05, oneShot: true, sampleRoot: 60 } as SynthSettings;
    const xml = simplerXml({ relPath: 'Samples/Sampler/Vocal Chop 3.wav', name: 'Vocal Chop 3.wav', bytes: out.bytes.byteLength, frames: out.frames, sampleRate: out.sampleRate, modDate: 0 }, synth, 0);
    expect(xml).toContain('<SampleEnd Value="99" />');
    expect(xml).toContain('<SustainLoop><Start Value="0" /><End Value="99" />');
    const sampler = track({ id: 't', synth });
    const info = projectInfoText(project([sampler]), [{ id: 's9', name: 'Vocal Chop #3.mp3' }], [{ track: sampler, file: '01 Vocal.mid' }], [], new Set(['t']), { samplerNames: new Map([['s9', 'Vocal Chop 3.wav']]) });
    expect(info).toContain('Datei: Samples/Sampler/Vocal Chop 3.wav');
    expect(info).not.toContain('Samples/Sampler/Vocal Chop 3.mp3');
  });

  it('gives Kick.mp3 and Kick.wav different files so each Simpler points at its own', () => {
    const used: string[] = [];
    const wavName = uniqueSamplerName(samplerFileName({ name: 'Kick.wav' }), used);
    used.push(wavName);
    const mp3Name = uniqueSamplerName(samplerFileName({ name: 'Kick.mp3' }, true), used);
    expect(wavName).toBe('Kick.wav');
    expect(mp3Name).toBe('Kick (2).wav');
    expect(wavName.toLowerCase()).not.toBe(mp3Name.toLowerCase());
    const synth = { wave: 'sample', sampleId: 's', cutoff: 16000, resonance: 0.7, attack: 0.001, decay: 0.2, sustain: 1, release: 0.05, oneShot: true, sampleRoot: 60 } as SynthSettings;
    const xml = (file: string) => simplerXml({ relPath: `Samples/Sampler/${file}`, name: file, bytes: 8, frames: 10, sampleRate: 44100, modDate: 0 }, synth, 0);
    const wavXml = xml(wavName);
    const mp3Xml = xml(mp3Name);
    expect(wavXml).toContain('<RelativePath Value="Samples/Sampler/Kick.wav" />');
    expect(mp3Xml).toContain('<RelativePath Value="Samples/Sampler/Kick (2).wav" />');
    expect(wavXml).not.toContain('Kick (2)');
    expect(mp3Xml).not.toContain('Samples/Sampler/Kick.wav"');
  });

  it('takes the length from the audio when the sample has no saved duration', async () => {
    // A WAV is measured from its data chunk. Missing Sample.duration used to become 1 frame (a silent Simpler).
    const wav = new Uint8Array(encodeWav({ sampleRate: 48000, channels: [new Float32Array(2400)] }));
    const kept = await samplerAudioForLive(wav, async () => {
      throw new Error('a readable WAV is not decoded');
    });
    expect(kept.converted).toBe(false);
    expect(kept.bytes).toBe(wav);
    expect(kept.frames).toBe(2400);
    expect(kept.sampleRate).toBe(48000);
    // Not a WAV, and no duration to guess from: the decoded buffer is the length, not 1 frame at 44.1 kHz.
    const decoded = await samplerAudioForLive(new Uint8Array([0xff, 0xfb, 1, 2]), async () => ({ sampleRate: 44100, channels: [new Float32Array(4800)] }));
    expect(decoded.frames).toBe(4800);
    expect(decoded.frames).not.toBe(1);
    expect(wavInfo(decoded.bytes)).toEqual({ frames: 4800, sampleRate: 44100 });
    const synth = { wave: 'sample', sampleId: 's', cutoff: 900, resonance: 0.7, attack: 0.001, decay: 0.2, sustain: 1, release: 0.05, oneShot: false, sampleRoot: 60 } as SynthSettings;
    const xml = simplerXml({ relPath: 'Samples/Sampler/Loop.wav', name: 'Loop.wav', bytes: decoded.bytes.byteLength, frames: decoded.frames, sampleRate: decoded.sampleRate, modDate: 0 }, synth, 0);
    expect(xml).toContain('<SampleEnd Value="4799" />');
    expect(xml).toContain('<ReleaseLoop><Start Value="0" /><End Value="4799" />');
    expect(xml).not.toContain('Value="0" /><SustainLoop><Start Value="0" /><End Value="0" />');
  });

  it('lists a skipped effect apart from devices that were written into the set', () => {
    const eq = { id: 'eq1', type: 'eq' as const, on: true, params: {} };
    const lim = { id: 'lim', type: 'limiter' as const, on: true, params: {} };
    const t = track({ id: 't', name: 'Bass', devices: [eq, lim] });
    const g = track({ id: 'g', name: 'Bus', kind: 'group', devices: [{ id: 'geq', type: 'eq', on: true, params: {} }] });
    const chain = liveChain([eq, lim], 156);
    expect(chain.translated.map((d) => d.type)).toEqual(['eq']);
    expect(chain.skipped.map((d) => d.type)).toEqual(['limiter']);
    const info = projectInfoText(project([g, t]), [], [{ track: t, file: '01 Bass.wav' }], [], new Set(), { tracks: new Map([[t.id, { written: chain.translated, skipped: chain.skipped }]]) });
    expect(info).toContain('EQ → im Set als EQ Eight, Regler übernommen');
    expect(info).not.toContain('Limiter → im Set');
    expect(info).not.toContain('im Set als Limiter');
    const trackSkipped = info.slice(info.indexOf('Nicht ins Set übernommen:'), info.indexOf('Gruppen ('));
    expect(trackSkipped).toContain('Limiter → nicht übersetzt, selbst einsetzen: Limiter');
    expect(trackSkipped).not.toContain('im Set als EQ Eight');
    const groups = info.slice(info.indexOf('Gruppen ('));
    expect(groups).not.toContain('im Set');
    expect(groups).toContain('nicht ins Set geschrieben, selbst einsetzen: EQ Eight');
  });
});
