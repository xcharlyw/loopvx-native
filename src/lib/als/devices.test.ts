import type { Device, DeviceType, SynthSettings } from '../../types';
import { liveChain, liveDeviceXml, setParam, simplerXml, TRANSLATED } from './devices';

/** Every tag opened is closed in order (a small well-formedness check without an XML library). */
function balanced(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.matchAll(/<(\/?)([\w.]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) {
      if (stack.pop() !== m[2]) return false;
    } else stack.push(m[2]);
  }
  return stack.length === 0;
}

/** The Manual value of the first parameter at `path` (each step inside the one before). */
function manual(xml: string, path: string[]): string | undefined {
  let at = 0;
  for (const tag of path) {
    const m = new RegExp(`<${tag.replace(/\./g, '\\.')}[ >]`, 'g');
    m.lastIndex = at;
    const hit = m.exec(xml);
    if (!hit) return undefined;
    at = hit.index;
  }
  return /<Manual Value="([^"]*)"/.exec(xml.slice(at))?.[1];
}

const dev = (type: DeviceType, params: Record<string, number> = {}, on = true): Device => ({ id: type, type, on, params });

describe('live devices', () => {
  it('sets a parameter by its path and refuses a path that does not exist', () => {
    const xml = '<A><B><LomId Value="0" /><Manual Value="1" /></B><C><B><LomId Value="0" /><Manual Value="2" /></B></C><D Value="0" /></A>';
    expect(setParam(xml, ['C', 'B'], 5)).toContain('<C><B><LomId Value="0" /><Manual Value="5" />');
    expect(setParam(xml, ['B'], true)).toContain('<B><LomId Value="0" /><Manual Value="true" /></B><C>');
    expect(setParam(xml, ['D'], 3)).toContain('<D Value="3" />');
    expect(() => setParam(xml, ['C', 'D'], 1)).toThrow();
  });

  it('writes every translated device as complete Live XML with its knobs', () => {
    for (const type of Object.keys(TRANSLATED) as DeviceType[]) {
      const xml = liveDeviceXml(dev(type), 3, 150)!;
      expect(xml).toBeTruthy();
      expect(balanced(xml)).toBe(true);
      expect(xml).not.toMatch(/\{\{\w+\}\}/);
      expect(xml).toMatch(/^<\w+ Id="3">/);
      expect(xml).not.toMatch(/KeyMidi|\/Volumes|\/Users|BrowserContentPath/);
    }
  });

  it('translates the knobs', () => {
    const eq = liveDeviceXml(dev('eq', { hp: 120, p1G: 4, p1F: 900, p1Q: 2, lp: 20000 }), 0, 150)!;
    expect(manual(eq, ['Bands.0', 'ParameterA', 'IsOn'])).toBe('true');
    expect(manual(eq, ['Bands.0', 'ParameterA', 'Freq'])).toBe('120');
    expect(manual(eq, ['Bands.2', 'ParameterA', 'Gain'])).toBe('4');
    expect(manual(eq, ['Bands.2', 'ParameterA', 'Q'])).toBe('2');
    expect(manual(eq, ['Bands.1', 'ParameterA', 'IsOn'])).toBe('false'); // low shelf at 0 dB
    expect(manual(eq, ['Bands.5', 'ParameterA', 'IsOn'])).toBe('false'); // high cut wide open

    const comp = liveDeviceXml(dev('comp', { threshold: -20, ratio: 4, attack: 5, release: 200, mix: 0.5 }), 0, 150)!;
    expect(Number(manual(comp, ['Threshold']))).toBeCloseTo(0.1, 4);
    expect(manual(comp, ['Ratio'])).toBe('4');
    expect(manual(comp, ['Attack'])).toBe('5');
    expect(manual(comp, ['Release'])).toBe('200');
    expect(manual(comp, ['DryWet'])).toBe('0.5');

    const echo = liveDeviceXml(dev('echo', { sync: 1, division: 3, feedback: 0.5, pingpong: 0 }), 0, 120)!;
    expect(manual(echo, ['Delay_SyncL'])).toBe('false');
    expect(manual(echo, ['Delay_TimeL'])).toBe('0.5'); // a quarter at 120 BPM
    expect(manual(echo, ['Feedback'])).toBe('0.5');

    const verb = liveDeviceXml(dev('reverb', { size: 3, predelay: 20, lowcut: 200, damp: 8000, mix: 0.3 }), 0, 150)!;
    expect(manual(verb, ['DecayTime'])).toBe('3000');
    expect(manual(verb, ['PreDelay'])).toBe('20');
    expect(manual(verb, ['MixDirect'])).toBe('0.3');

    const util = liveDeviceXml(dev('utility', { gain: 6, pan: -0.5, invert: 1 }), 0, 150)!;
    expect(Number(manual(util, ['Gain']))).toBeCloseTo(1.995, 2);
    expect(manual(util, ['Balance'])).toBe('-0.5');
    expect(manual(util, ['PhaseInvertL'])).toBe('true');

    const filter = liveDeviceXml(dev('filter', { type: 1, cutoff: 300 }), 0, 150)!;
    expect(manual(filter, ['Filter_Type'])).toBe('1');
    expect(manual(filter, ['Filter_Frequency'])).toBe('300');
    expect(manual(filter, ['Lfo_Amount'])).toBe('0');

    const sat = liveDeviceXml(dev('sat', { drive: 12, out: 3 }, false), 0, 150)!;
    expect(manual(sat, ['On'])).toBe('false');
    expect(manual(sat, ['PreDrive'])).toBe('12');
    expect(manual(sat, ['PostDrive'])).toBe('0'); // Live's output stops at 0 dB
  });

  it('builds a chain with numbered devices and names what it could not translate', () => {
    const chain = liveChain([dev('eq'), dev('transient'), dev('meter'), dev('reverb'), dev('limiter')], 150);
    expect(chain.translated.map((d) => d.type)).toEqual(['eq', 'reverb']);
    expect(chain.skipped.map((d) => d.type)).toEqual(['transient', 'limiter']);
    expect(chain.xml).toMatch(/^<Eq8 Id="0">/);
    expect(chain.xml).toContain('<Reverb Id="1">');
    expect(balanced(chain.xml)).toBe(true);
  });

  it('writes the sampler as a Simpler that plays its file', () => {
    const synth = { wave: 'sample', sampleId: 's', cutoff: 16000, resonance: 0.7, attack: 0.001, decay: 1.5, sustain: 1, release: 0.05, oneShot: true, sampleRoot: 62, tune: 130, gainDb: -3 } as SynthSettings;
    const xml = simplerXml({ relPath: 'Samples/Sampler/Kick & Co.wav', name: 'Kick & Co.wav', bytes: 9000, frames: 4410, sampleRate: 44100, modDate: 1790000000 }, synth, 0);
    expect(balanced(xml)).toBe(true);
    expect(xml).not.toMatch(/\{\{\w+\}\}/);
    expect(xml).toContain('<RelativePath Value="Samples/Sampler/Kick &amp; Co.wav" />');
    expect(xml).toContain('<Name Value="Kick &amp; Co" />');
    expect(xml).toContain('<RootKey Value="62" />');
    expect(xml).toContain('<SampleEnd Value="4409" />');
    expect(xml).toContain('<DefaultDuration Value="4410" />');
    expect(xml).toContain('<PlaybackMode Value="1" />');
    expect(manual(xml, ['Pitch', 'TransposeKey'])).toBe('1');
    expect(manual(xml, ['Pitch', 'TransposeFine'])).toBe('30');
    expect(manual(xml, ['VolumeAndPan', 'Volume'])).toBe('-3');
    expect(manual(xml, ['Filter', 'IsOn'])).toBe('false');
    expect(xml).not.toMatch(/KeyMidi|\/Volumes|\/Users|JUMP/);
    // note length instead of one-shot, with a closed filter
    const held = simplerXml({ relPath: 'a.wav', name: 'a.wav', bytes: 1, frames: 10, sampleRate: 48000, modDate: 0 }, { ...synth, oneShot: false, cutoff: 900 });
    expect(held).toContain('<PlaybackMode Value="0" />');
    expect(manual(held, ['Filter', 'IsOn'])).toBe('true');
    expect(manual(held, ['Filter', 'SimplerFilter', 'Freq'])).toBe('900');
  });
});
