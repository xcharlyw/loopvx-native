import { deviceParams, ECHO_BEATS } from '../../audio/devices';
import type { Device, DeviceType, SynthSettings } from '../../types';
import { ALS_DEVICE_AUTOFILTER, ALS_DEVICE_COMPRESSOR, ALS_DEVICE_ECHO, ALS_DEVICE_EQ8, ALS_DEVICE_REVERB, ALS_DEVICE_SATURATOR, ALS_DEVICE_SIMPLER, ALS_DEVICE_UTILITY } from './deviceTemplates';

// SAMPLEVX devices as real Live 12 devices for the Ableton export (#14). Every device is a template cut from a real Live 12.3.7
// set (`deviceTemplates.ts`), so Live gets its own XML; here only the knobs are set (`setParam`) from the SAMPLEVX values
// (`deviceParams` fills defaults and clamps). Values are clamped to the ranges Live's own file gives each parameter.
// What has no Live device here (Transient, Kickstart, ShaperBox, Chorus, Limiter, Meter, Splice) is not written: `liveChain`
// returns it as "skipped" and the info file names it.

/** The Live device each SAMPLEVX device becomes in the set (the others only appear in Projekt-Info.txt). */
export const TRANSLATED: Partial<Record<DeviceType, string>> = {
  eq: 'EQ Eight',
  comp: 'Compressor',
  sat: 'Saturator',
  echo: 'Echo',
  reverb: 'Reverb',
  filter: 'Auto Filter',
  utility: 'Utility',
};

const num = (x: number) => String(Number(x.toFixed(6)));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));
const dbToGain = (db: number) => Math.pow(10, db / 20);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** End of the element that opens at `start` (`<tag …>` … `</tag>`), nesting of the same tag counted. */
function elementEnd(xml: string, start: number, tag: string): number {
  const open = new RegExp(`<(/?)${tag.replace(/\./g, '\\.')}(?=[ />])[^>]*?(/?)>`, 'g');
  open.lastIndex = start;
  let depth = 0;
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    if (m[1]) depth--;
    else if (!m[2]) depth++;
    if (depth === 0) return m.index + m[0].length;
  }
  throw new Error(`Live-Gerät: </${tag}> fehlt`);
}

/** Position of the first `<tag>` / `<tag …>` in xml[from, to), or -1. */
function findTag(xml: string, tag: string, from: number, to: number): number {
  const re = new RegExp(`<${tag.replace(/\./g, '\\.')}(?=[ />])`, 'g');
  re.lastIndex = from;
  const m = re.exec(xml);
  return m && m.index < to ? m.index : -1;
}

/**
 * Sets a parameter, found by its element path (each step inside the one before, the first match): a Live parameter
 * (`<Freq><LomId /><Manual Value="…" />`) gets a new Manual value, a plain setting (`<PlaybackMode Value="…" />`) a new Value.
 * Throws when the path does not exist, so a typo cannot silently write nothing.
 */
export function setParam(xml: string, path: string[], value: number | boolean): string {
  let from = 0;
  let to = xml.length;
  for (const [i, tag] of path.entries()) {
    const at = findTag(xml, tag, from, to);
    if (at < 0) throw new Error(`Live-Gerät: ${path.slice(0, i + 1).join(' › ')} fehlt`);
    from = at;
    to = elementEnd(xml, at, tag);
  }
  const text = typeof value === 'boolean' ? String(value) : num(value);
  const el = xml.slice(from, to);
  const head = el.slice(0, el.indexOf('>') + 1);
  const plain = /^<[\w.]+ Value="[^"]*"\s*\/>$/.test(head);
  const target = plain ? /^(<[\w.]+ Value=")[^"]*(")/ : /^(<[\w.]+><LomId Value="0" \/><Manual Value=")[^"]*(")/;
  if (!target.test(el)) throw new Error(`Live-Gerät: ${path.join(' › ')} hat keinen Wert`);
  return xml.slice(0, from) + el.replace(target, `$1${text}$2`) + xml.slice(to);
}

const setAll = (xml: string, values: [string[], number | boolean][]) => values.reduce((x, [path, v]) => setParam(x, path, v), xml);

const fillDevice = (template: string, id: number, on: boolean) => template.replace('{{DEVID}}', String(id)).replace('{{ON}}', on ? 'true' : 'false');

/** EQ Eight band `n`, stereo part A (B stays as Live leaves it, only used in M/S or L/R mode). */
const band = (n: number, key: string): string[] => [`Bands.${n}`, 'ParameterA', key];
// EQ Eight filter types (the "Mode" list): 1 low cut 12 dB, 2 low shelf, 3 bell, 5 high shelf, 6 high cut 12 dB
const EQ_MODE = { lowcut: 1, lowshelf: 2, bell: 3, highshelf: 5, highcut: 6 };
const eqGain = (db: number) => clamp(db, -15, 15);
const eqQ = (q: number) => clamp(q, 0.1, 18);

function eqXml(p: Record<string, number>, id: number, on: boolean): string {
  const bands: { mode: number; f: number; g?: number; q?: number; on: boolean }[] = [
    { mode: EQ_MODE.lowcut, f: p.hp, on: p.hp > 20.5 },
    { mode: EQ_MODE.lowshelf, f: p.lsF, g: p.lsG, on: Math.abs(p.lsG) > 0.01 },
    { mode: EQ_MODE.bell, f: p.p1F, g: p.p1G, q: p.p1Q, on: Math.abs(p.p1G) > 0.01 },
    { mode: EQ_MODE.bell, f: p.p2F, g: p.p2G, q: p.p2Q, on: Math.abs(p.p2G) > 0.01 },
    { mode: EQ_MODE.highshelf, f: p.hsF, g: p.hsG, on: Math.abs(p.hsG) > 0.01 },
    { mode: EQ_MODE.highcut, f: p.lp, on: p.lp < 19999 },
  ];
  const values: [string[], number | boolean][] = [];
  bands.forEach((b, n) => {
    values.push([band(n, 'IsOn'), b.on], [band(n, 'Mode'), b.mode], [band(n, 'Freq'), clamp(b.f, 10, 22000)], [band(n, 'Gain'), eqGain(b.g ?? 0)], [band(n, 'Q'), eqQ(b.q ?? 0.7071)]);
  });
  for (const n of [6, 7]) values.push([band(n, 'IsOn'), false]);
  values.push([['GlobalGain'], 0]);
  return setAll(fillDevice(ALS_DEVICE_EQ8, id, on), values);
}

function compXml(p: Record<string, number>, id: number, on: boolean): string {
  return setAll(fillDevice(ALS_DEVICE_COMPRESSOR, id, on), [
    // Live keeps the threshold as a linear level; its range in the file is 0 … -30 dB
    [['Threshold'], clamp(dbToGain(p.threshold), 0.0316227749, 1)],
    [['Ratio'], Math.max(1, p.ratio)],
    [['Attack'], clamp(p.attack, 0.01, 1000)],
    [['Release'], clamp(p.release, 1, 3000)],
    [['Knee'], clamp(p.knee, 0, 18)],
    // Live's own makeup instead of a number: the file does not show the unit of the output gain safely
    [['GainCompensation'], p.makeup > 0],
    [['DryWet'], clamp(p.mix, 0, 1)],
  ]);
}

function satXml(p: Record<string, number>, id: number, on: boolean): string {
  return setAll(fillDevice(ALS_DEVICE_SATURATOR, id, on), [
    [['PreDrive'], clamp(p.drive, -36, 36)],
    [['PostDrive'], clamp(p.out, -36, 0)],
    [['DryWet'], clamp(p.mix, 0, 1)],
    [['ColorOn'], false],
  ]);
}

function echoXml(p: Record<string, number>, id: number, on: boolean, bpm: number): string {
  // written as a free time (seconds at the project tempo): exact, whatever Live's sync modes mean in the file
  const sec = p.sync ? (ECHO_BEATS[Math.round(p.division)] ?? 0.75) * (60 / bpm) : p.time / 1000;
  const time = clamp(sec, 0.001, 2.5);
  return setAll(fillDevice(ALS_DEVICE_ECHO, id, on), [
    [['Delay_SyncL'], false],
    [['Delay_SyncR'], false],
    [['Delay_TimeL'], time],
    [['Delay_TimeR'], time],
    [['Delay_TimeLink'], true],
    [['Feedback'], clamp(p.feedback, 0, 1.5)],
    [['Filter_On'], true],
    [['Filter_HighPassFrequency'], clamp(p.hp, 20, 19999)],
    [['Filter_LowPassFrequency'], clamp(p.lp, 20, 19999)],
    [['DryWet'], clamp(p.mix, 0, 1)],
  ]);
}

function reverbXml(p: Record<string, number>, id: number, on: boolean): string {
  // SAMPLEVX filters the reverb between a low cut and a high cut; Live's input filter is a band (centre and width in octaves)
  const lo = clamp(p.lowcut, 20, 18000);
  const hi = clamp(Math.max(p.damp, lo * 1.5), 50, 20000);
  return setAll(fillDevice(ALS_DEVICE_REVERB, id, on), [
    [['PreDelay'], clamp(p.predelay, 0.5, 250)],
    [['DecayTime'], clamp(p.size * 1000, 200, 60000)],
    [['BandLowOn'], true],
    [['BandHighOn'], true],
    [['BandFreq'], Math.sqrt(lo * hi)],
    [['BandWidth'], clamp(Math.log2(hi / lo), 0.5, 9)],
    [['MixDirect'], clamp(p.mix, 0, 1)],
  ]);
}

function filterXml(p: Record<string, number>, id: number, on: boolean): string {
  return setAll(fillDevice(ALS_DEVICE_AUTOFILTER, id, on), [
    // Auto Filter's types begin Lowpass, Highpass, Bandpass, like SAMPLEVX's
    [['Filter_Type'], clamp(Math.round(p.type), 0, 2)],
    [['Filter_Frequency'], clamp(p.cutoff, 20, 19999)],
    [['Filter_Resonance'], clamp(p.res / 24, 0, 1)],
    [['Lfo_Amount'], clamp(p.lfoDepth / 4, 0, 1)],
    [['Lfo_Frequency'], clamp(p.lfoRate, 0.1, 60)],
    [['Envelope_Amount'], 0],
  ]);
}

function utilityXml(p: Record<string, number>, id: number, on: boolean): string {
  const invert = p.invert >= 0.5;
  return setAll(fillDevice(ALS_DEVICE_UTILITY, id, on), [
    [['Gain'], clamp(dbToGain(p.gain), 0, 56.2341309)],
    [['Balance'], clamp(p.pan, -1, 1)],
    [['PhaseInvertL'], invert],
    [['PhaseInvertR'], invert],
  ]);
}

/** One SAMPLEVX device as Live XML, or null when Live has no device for it here. `id` must be unique in its chain. */
export function liveDeviceXml(device: Device, id: number, bpm: number): string | null {
  const p = deviceParams(device);
  const on = device.on !== false;
  switch (device.type) {
    case 'eq':
      return eqXml(p, id, on);
    case 'comp':
      return compXml(p, id, on);
    case 'sat':
      return satXml(p, id, on);
    case 'echo':
      return echoXml(p, id, on, bpm);
    case 'reverb':
      return reverbXml(p, id, on);
    case 'filter':
      return filterXml(p, id, on);
    case 'utility':
      return utilityXml(p, id, on);
    default:
      return null;
  }
}

/** A device chain as Live XML (`firstId` onwards), with the devices that were translated and the ones that were not. */
export function liveChain(devices: Device[] | undefined, bpm: number, firstId = 0): { xml: string; translated: Device[]; skipped: Device[] } {
  const translated: Device[] = [];
  const skipped: Device[] = [];
  let xml = '';
  for (const d of devices ?? []) {
    if (d.type === 'meter' || d.type === 'splice') continue; // passes the sound unchanged: nothing to carry over
    const one = liveDeviceXml(d, firstId + translated.length, bpm);
    if (one) {
      xml += one;
      translated.push(d);
    } else skipped.push(d);
  }
  return { xml, translated, skipped };
}

export interface SimplerFile {
  /** Path relative to the project folder ("Samples/Sampler/Kick.wav"). */
  relPath: string;
  name: string;
  bytes: number;
  frames: number;
  sampleRate: number;
  /** Unix seconds. */
  modDate: number;
}

const SIMPLER_FILTER_TYPE = { lowpass: 0, highpass: 1, bandpass: 2 } as const;

/** The SAMPLEVX sampler as Live's Simpler with its sample: root note, tune, level, one-shot or note length, envelope and filter. */
export function simplerXml(file: SimplerFile, synth: SynthSettings, id = 0): string {
  const cents = Math.round(synth.tune ?? 0);
  const semis = clamp(Math.round(cents / 100), -48, 48);
  const frames = Math.max(1, Math.round(file.frames));
  // the sampler presets keep the filter at 16 kHz, i.e. open: only a cutoff well below that is a filter worth switching on
  const filterOn = synth.cutoff > 0 && synth.cutoff < 15000;
  const xml = ALS_DEVICE_SIMPLER.replace('{{DEVID}}', String(id))
    .replace('{{ON}}', 'true')
    .replace('{{NAME}}', esc(file.name.replace(/\.[a-z0-9]{2,5}$/i, '')))
    .replace('{{ROOT}}', String(clamp(Math.round(synth.sampleRoot ?? 60), 0, 127)))
    .replace(/\{\{SAMPLEEND\}\}/g, String(frames - 1))
    .replace(/\{\{RELPATH\}\}/g, esc(file.relPath))
    .replace('{{FILESIZE}}', String(file.bytes))
    .replace('{{MODDATE}}', String(file.modDate))
    .replace('{{FRAMES}}', String(frames))
    .replace('{{RATE}}', String(file.sampleRate));
  return setAll(xml, [
    [['Globals', 'PlaybackMode'], synth.oneShot ? 1 : 0],
    [['Pitch', 'TransposeKey'], semis],
    [['Pitch', 'TransposeFine'], clamp(cents - semis * 100, -50, 50)],
    [['VolumeAndPan', 'Volume'], clamp(synth.gainDb ?? 0, -36, 36)],
    [['VolumeAndPan', 'Envelope', 'AttackTime'], clamp(synth.attack * 1000, 0.1, 20000)],
    [['VolumeAndPan', 'Envelope', 'DecayTime'], clamp(synth.decay * 1000, 1, 60000)],
    [['VolumeAndPan', 'Envelope', 'SustainLevel'], clamp(synth.sustain, 0.0003162277571, 1)],
    [['VolumeAndPan', 'Envelope', 'ReleaseTime'], clamp(synth.release * 1000, 1, 60000)],
    [['Filter', 'IsOn'], filterOn],
    [['Filter', 'SimplerFilter', 'Type'], SIMPLER_FILTER_TYPE[synth.filterType ?? 'lowpass']],
    [['Filter', 'SimplerFilter', 'Freq'], clamp(synth.cutoff, 30, 22000)],
    [['Filter', 'SimplerFilter', 'Res'], clamp((synth.resonance - 0.7) / 10, 0, 1.25)],
    [['Filter', 'SimplerFilter', 'Envelope', 'Amount'], 0],
  ]);
}
