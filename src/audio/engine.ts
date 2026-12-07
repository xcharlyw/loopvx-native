import {
  AnalyserNode,
  AudioBuffer,
  AudioBufferSourceNode,
  AudioContext,
  AudioManager,
  AudioNode,
  AudioParam,
  BaseAudioContext,
  GainNode,
  OfflineAudioContext,
  OscillatorNode,
  PeriodicWave,
} from 'react-native-audio-api';
import { Platform } from 'react-native';
import type { MeterProbe } from './devicenodes';
import type { ArpSettings, Clip, OscWave, Project, Sample, SeqSettings, SynthSettings, Track } from '../types';
import { applyNoteFx } from './notefx';
import { arrangementSampleIds, audibleGains, playClips, playProject, trackSynth } from '../lib/project';
import { sampleSource } from '../lib/samples';
import { DECAY_FLOOR, padAt, planHit } from './drum909';
import { createLimiter, MixGraph } from './mixgraph';
import { keepPulled } from './pull';
import { driveCurve } from './fx';
import { midiOut, type OutClock } from './midiOut';
import { internalSilent, midiOutOf, outEvents, outNotes } from './midiOutMath';
import { preparePageAudio } from './pageAudio';
import { kickLayerPlan, kickSampleIds } from './kickbuilder';
import { adsrPoints, glideSources, glideTime, isBipolar, lowNoiseRms, kickSweep, morphRange, noiseSamples, noteHold, pitchRate, planVoice, slicePlan, voicePeak, type OscPart } from './synth';
import { tableSpectrum } from './wavetables';
import { loadDsp, startDspVoice } from './dsp/dspVoice';
import { usesDsp } from './dsp/spec';
import { beatsInWindow, clipEnvelope, clipGainAt, dbToGain, loopEndSeconds, nextBoundary, planClip, planPreview, projectEndBars, sampleLengthBars, secondsPerBar, warpRate } from './timing';

type AnyContext = BaseAudioContext;

interface Segment {
  /** Context time at which this window starts. */
  time: number;
  fromBar: number;
  toBar: number;
}

interface SessionVoice {
  source: AudioBufferSourceNode;
  sampleId: string;
  scene: number;
}

/** Wait for `promise`, but give up after `ms`: iOS leaves resume() pending on a stuck context. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([promise.catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(resolve, ms))]);
}

/**
 * On web a stretching voice sets itself up asynchronously: a worklet that queues our messages
 * (buffer, start, loop) until its WASM is ready. Every request to it is answered in order, so
 * answering a no-op request (dropping buffers that end before 0 s) means all earlier ones landed.
 * Plain voices and native ones are ready at once.
 */
async function voiceReady(src: Voice): Promise<void> {
  type Stretcher = { dropBuffers: (toSeconds: number) => Promise<unknown> };
  const node = (src as unknown as { node?: { _operationChain?: Promise<unknown>; stretcherPromise?: Promise<Stretcher> | null } }).node;
  if (!node?.stretcherPromise) return;
  await withTimeout(
    (async () => {
      await node._operationChain;
      await (await node.stretcherPromise!).dropBuffers(0);
    })(),
    10000,
  );
}

const usesStretch = (project: Project, samples: Map<string, Sample>) =>
  project.tracks.some((t) => t.clips.some((c) => c.pitch !== undefined || samples.get(c.sampleId)?.warp === 'stretch'));

const LOOKAHEAD = 1.5; // seconds of audio scheduled ahead
/** The arrangement is scheduled in pieces of this many bars, each queued shortly before it plays: a whole 128-bar track at once is thousands of voices and freezes a phone. */
const CHUNK_BARS = 4;
const TICK_MS = 100;

/** Start a looping, tempo-warped sample voice. */
function startVoice(
  ctx: AnyContext,
  buffer: AudioBuffer,
  sample: Sample,
  projectBpm: number,
  dest: AudioNode,
  when: number,
  offsetBars: number,
  durationBars: number | null,
  /** A clip with a pitch (also 0) is time-stretched and shifted by that many semitones: it sits in the project's key whatever the tempo. */
  semitones?: number,
): AudioBufferSourceNode {
  const rate = warpRate(projectBpm, sample.bpm);
  const shift = semitones === undefined || !Number.isFinite(semitones) ? undefined : Math.max(-12, Math.min(12, semitones));
  // 'stretch' keeps the pitch: the library's time-stretcher (Signalsmith Stretch on web).
  const src = ctx.createBufferSource({ pitchCorrection: shift !== undefined || (sample.warp === 'stretch' && Math.abs(rate - 1) > 1e-4) });
  src.buffer = buffer;
  src.playbackRate.value = rate;
  // With the stretcher on, `detune` (cents) is the pitch shift: the tempo stays.
  if (shift) src.detune.value = shift * 100;
  src.loop = true;
  src.loopStart = 0;
  src.loopEnd = loopEndSeconds(buffer.duration, sample.bpm);
  src.connect(dest);
  const nativeSpb = secondsPerBar(sample.bpm ?? projectBpm);
  const offsetSec = Math.min(offsetBars * nativeSpb, Math.max(0, src.loopEnd - 0.001));
  src.start(when, offsetSec);
  if (durationBars !== null) src.stop(when + durationBars * secondsPerBar(projectBpm));
  return src;
}

/**
 * A synth note made of several nodes (unison oscillators, sub, noise, LFO): stops them all together and
 * reports the end of its longest part, so it behaves like a single source for the transport.
 */
class SynthVoice {
  constructor(
    private parts: { stop(when?: number): void }[],
    private lead: { onEnded: unknown },
  ) {}
  stop(when?: number) {
    for (const p of this.parts) {
      try {
        p.stop(when);
      } catch {
        /* already stopped */
      }
    }
  }
  set onEnded(fn: (() => void) | null) {
    this.lead.onEnded = fn;
  }
}

/** A playing sound: a sample voice or a synth note. All stop and report their end the same way. */
type Voice = AudioBufferSourceNode | OscillatorNode | SynthVoice;

const noiseBuffers = new WeakMap<AnyContext, AudioBuffer>();

/** One second of white noise per context, looped by noise voices. */
function noiseBuffer(ctx: AnyContext): AudioBuffer {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    b.copyToChannel(noiseSamples(ctx.sampleRate), 0);
    noiseBuffers.set(ctx, b);
  }
  return b;
}

const isOscWave = (w: SynthSettings['wave']): w is OscWave => w === 'sawtooth' || w === 'square' || w === 'sine' || w === 'triangle';

const spectra = new Map<string, { real: Float32Array; imag: Float32Array }>();
const waves = new WeakMap<AnyContext, Map<string, PeriodicWave>>();

/** One frame of a wavetable as a PeriodicWave of this context (the spectrum is computed once, the wave once per context). */
function tableWave(ctx: AnyContext, id: string, pos: number): PeriodicWave {
  let perCtx = waves.get(ctx);
  if (!perCtx) waves.set(ctx, (perCtx = new Map()));
  const key = `${id}:${pos}`;
  let w = perCtx.get(key);
  if (!w) {
    let sp = spectra.get(key);
    if (!sp) spectra.set(key, (sp = tableSpectrum(id, pos)));
    perCtx.set(key, (w = ctx.createPeriodicWave(sp.real, sp.imag)));
  }
  return w;
}

/**
 * The oscillator synth: unison oscillators of A (and B; each a basic wave or a wavetable frame), sub and noise ->
 * one or two filters (envelope, tempo-synced LFO) -> level -> ADSR gain -> pan -> destination. The mod matrix feeds
 * LFOs and envelope 2 into cutoff / resonance (filter), pitch (oscillators), level, pan, and into the wavetable
 * position (a crossfade between two frames). The recipe comes from planVoice; this only builds the nodes.
 */
function startOscVoice(ctx: AnyContext, synth: SynthSettings, pitch: number, level: number, when: number, hold: number, bpm: number, dest: AudioNode, fromPitch?: number): Voice {
  const plan = planVoice(synth, pitch, bpm);
  const points = adsrPoints(synth, level, hold);
  const end = when + points[points.length - 1].t + 0.01;
  const f = plan.filter;
  const filters = Array.from({ length: f.steep ? 2 : 1 }, () => {
    const fl = ctx.createBiquadFilter();
    fl.type = f.type;
    fl.Q.value = f.q;
    fl.frequency.setValueAtTime(f.startCutoff, when);
    if (f.startCutoff > f.cutoff) fl.frequency.exponentialRampToValueAtTime(f.cutoff, when + f.decay);
    return fl;
  });
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, when);
  for (const p of points) amp.gain.linearRampToValueAtTime(p.v, when + p.t);
  const mix = ctx.createGain();
  const levelGain = ctx.createGain(); // tremolo target of the mod matrix
  mix.connect(filters[0]);
  filters.forEach((fl, i) => fl.connect(filters[i + 1] ?? levelGain));
  levelGain.connect(amp);
  const slots = plan.mod.slots;

  const parts: { stop(when?: number): void }[] = [];
  let lead: OscillatorNode | null = null;
  // modulation sources: LFOs swing -1..1, envelope 2 goes 0..1
  const sources = new Map<string, AudioNode>();
  for (const l of plan.mod.lfos) {
    const lfo = ctx.createOscillator();
    lfo.type = l.shape;
    lfo.frequency.value = l.hz;
    lfo.start(when);
    lfo.stop(end);
    parts.push(lfo);
    sources.set(l.source, lfo);
  }
  if (plan.mod.env2) {
    const c = ctx.createConstantSource();
    c.offset.setValueAtTime(0, when);
    for (const p of adsrPoints(plan.mod.env2, 1, hold)) c.offset.linearRampToValueAtTime(p.v, when + p.t);
    c.start(when);
    c.stop(end);
    parts.push(c);
    sources.set('env2', c);
  }
  /** Send a source into a parameter, scaled; several routings into one parameter simply add up. */
  function route(source: string, param: AudioParam, scale: number) {
    const src = sources.get(source);
    if (!src) return;
    const g = ctx.createGain();
    g.gain.value = scale;
    src.connect(g);
    g.connect(param);
  }
  if (slots.some((m) => m.target === 'pan')) {
    const pan = ctx.createStereoPanner();
    amp.connect(pan);
    pan.connect(dest);
    pan.pan.value = 0;
    for (const m of slots.filter((x) => x.target === 'pan')) route(m.source, pan.pan, m.amount);
  } else amp.connect(dest);
  const oscNodes: OscillatorNode[] = [];
  // Stereo unison: one panner per side (copies on the same side share it), feeding the filter, which then runs in stereo.
  const sides = new Map<number, AudioNode>();
  const busFor = (pan?: number): AudioNode => {
    if (!pan) return mix;
    let bus = sides.get(pan);
    if (!bus) {
      const g = ctx.createGain();
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(filters[0]);
      sides.set(pan, g);
      bus = g;
    }
    return bus;
  };
  const addOsc = (wave: OscWave, freq: number, gain: number, table?: PeriodicWave, pan?: number, phase = 0): GainNode => {
    const o = ctx.createOscillator();
    if (table) o.setPeriodicWave(table);
    else o.type = wave;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    o.connect(g);
    g.connect(busFor(pan));
    // A start a fraction of a period early is a start phase (the amp envelope is still closed then): free-running unison.
    o.start(Math.max(0, when - phase / freq));
    o.stop(end);
    parts.push(o);
    oscNodes.push(o);
    lead ??= o;
    return g;
  };
  /** A wavetable oscillator whose position is modulated: two frames, crossfaded by the source. */
  const addMorph = (part: OscPart, slot: (typeof slots)[number]) => {
    const { lo, hi } = morphRange(part.table!.pos, slot.amount);
    const toHigh = slot.amount >= 0; // the source value 1 sits at pos + amount: the high frame for a positive amount, the low one for a negative
    const fade = (frame: number, towardSource: boolean) => {
      const g = addOsc(part.wave, part.freq, part.gain, tableWave(ctx, part.table!.id, frame), part.pan, part.phase);
      const fadeGain = ctx.createGain();
      // gain = source value (towardSource) or 1 - source value, with the bipolar LFO mapped to 0..1 around 0.5
      const bi = isBipolar(slot.source);
      fadeGain.gain.value = bi ? 0.5 : towardSource ? 0 : 1;
      route(slot.source, fadeGain.gain, (bi ? 0.5 : 1) * (towardSource ? 1 : -1));
      // splice the fade in front of the oscillator's own gain: osc -> g(level) -> mix  becomes  osc -> fade -> g -> mix
      const o = oscNodes[oscNodes.length - 1];
      o.disconnect();
      o.connect(fadeGain);
      fadeGain.connect(g);
    };
    fade(lo, !toHigh);
    fade(hi, toHigh);
  };
  for (const o of plan.oscs) {
    const target = o.osc === 'B' ? 'posB' : 'posA';
    const slot = o.table ? slots.find((m) => m.target === target) : undefined;
    if (o.table && slot) addMorph(o, slot);
    else addOsc(o.wave, o.freq, o.gain, o.table ? tableWave(ctx, o.table.id, o.table.pos) : undefined, o.pan, o.phase);
  }
  if (plan.sub) addOsc('sine', plan.sub.freq, plan.sub.gain);
  if (plan.grit) {
    // Grit: band-limited noise into every oscillator's detune (noise FM), scaled so its RMS is the plan's cents.
    const n = ctx.createBufferSource({ pitchCorrection: false });
    n.buffer = noiseBuffer(ctx);
    n.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'lowpass';
    band.frequency.value = plan.grit.hz;
    const depth = ctx.createGain();
    depth.gain.value = plan.grit.cents / lowNoiseRms(plan.grit.hz, ctx.sampleRate);
    n.connect(band);
    band.connect(depth);
    for (const o of oscNodes) depth.connect(o.detune);
    n.start(when);
    n.stop(end);
    parts.push(n);
  }
  // Glide: a legato note starts at the pitch of the note before it and slides to its own (linear in cents = exponential in Hz).
  const glide = glideTime(synth);
  if (fromPitch !== undefined && glide > 0 && fromPitch !== pitch) {
    for (const o of oscNodes) {
      o.detune.setValueAtTime((fromPitch - pitch) * 100, when);
      o.detune.linearRampToValueAtTime(0, when + glide);
    }
  }
  if (plan.noise > 0) {
    const n = ctx.createBufferSource({ pitchCorrection: false });
    n.buffer = noiseBuffer(ctx);
    n.loop = true;
    const g = ctx.createGain();
    g.gain.value = plan.noise;
    n.connect(g);
    g.connect(mix);
    n.start(when);
    n.stop(end);
    parts.push(n);
  }
  if (f.lfoHz > 0) {
    const lfo = ctx.createOscillator();
    lfo.type = synth.lfoShape ?? 'sine';
    lfo.frequency.value = f.lfoHz;
    const depth = ctx.createGain();
    depth.gain.value = f.lfoDepthHz;
    lfo.connect(depth);
    for (const fl of filters) depth.connect(fl.frequency);
    lfo.start(when);
    lfo.stop(end);
    parts.push(lfo);
  }
  for (const m of slots) {
    if (m.target === 'cutoff') for (const fl of filters) route(m.source, fl.detune, m.amount * 4800); // +-4 octaves
    else if (m.target === 'reso') for (const fl of filters) route(m.source, fl.Q, m.amount * 12);
    else if (m.target === 'pitch') for (const o of oscNodes) route(m.source, o.detune, m.amount * 1200); // +-1 octave
    else if (m.target === 'level') route(m.source, levelGain.gain, m.amount * 0.5);
  }
  return new SynthVoice(parts, lead!);
}

/**
 * One hit of the 909 kit: the pad's parts (oscillators with a pitch drop, filtered noise, "metal" squares) each with an
 * exponential decay, summed into one gain. Stopping the voice (a closed hat cutting an open one, or the transport
 * stopping) fades it out in 10 ms instead of clicking. A note without a pad stays silent (null).
 */
/** The Kick Builder: every layer (attack, body, rumble, gate, drive) starts together on the note and plays out; the note's pitch does not matter. */
/** Samples only muted Kick Builder layers use (no clip, sampler or audible layer plays them). */
function mutedLayerOnlyIds(project: Project): Set<string> {
  const muted = new Set<string>();
  const audible = new Set<string>();
  for (const t of project.tracks) {
    for (const c of t.clips) if (c.sampleId) audible.add(c.sampleId);
    if (!t.synth) continue;
    if (t.synth.sampleId) audible.add(t.synth.sampleId);
    if (t.synth.wave !== 'kickbuilder') continue;
    for (const l of kickLayerPlan(t.synth)) audible.add(l.sampleId);
    for (const id of kickSampleIds(t.synth)) if (!audible.has(id)) muted.add(id);
  }
  return new Set([...muted].filter((id) => !audible.has(id)));
}

function startKickBuilderVoice(ctx: AnyContext, synth: SynthSettings, level: number, when: number, dest: AudioNode, buffers: Map<string, AudioBuffer>): Voice | null {
  const out = ctx.createGain();
  out.gain.value = level;
  out.connect(dest);
  const sources: AudioBufferSourceNode[] = [];
  // The voice ends with the layer that rings longest (the rumble, not the click), or Stop would miss the tail.
  let lead: AudioBufferSourceNode | null = null;
  let leadEnd = -1;
  for (const layer of kickLayerPlan(synth)) {
    const buffer = buffers.get(layer.sampleId);
    if (!buffer) continue;
    const src = ctx.createBufferSource({ pitchCorrection: false });
    src.buffer = buffer;
    src.playbackRate.value = pitchRate(60, 60, synth.tune);
    const g = ctx.createGain();
    g.gain.value = layer.gain;
    src.connect(g);
    g.connect(out);
    src.start(when + layer.delay);
    sources.push(src);
    const end = layer.delay + buffer.duration / src.playbackRate.value;
    if (end > leadEnd) [lead, leadEnd] = [src, end];
  }
  if (!sources.length || !lead) return null;
  const fade = {
    stop(at?: number) {
      const t = Math.max(at ?? ctx.currentTime, ctx.currentTime);
      out.gain.setValueAtTime(level, t);
      out.gain.linearRampToValueAtTime(0, t + 0.01);
    },
  };
  // Stopped just after the 10 ms fade, also without a time (a source stopped at once would click).
  return new SynthVoice([fade, ...sources.map((s) => ({ stop: (at?: number) => s.stop((at ?? ctx.currentTime) + 0.02) }))], lead);
}

function startKitVoice(ctx: AnyContext, synth: SynthSettings, pitch: number, level: number, when: number, dest: AudioNode): Voice | null {
  const plan = planHit(pitch, { tune: synth.tune, decay: synth.kitDecay });
  if (!plan) return null;
  const out = ctx.createGain();
  out.gain.value = level;
  out.connect(dest);
  const sources: (AudioBufferSourceNode | OscillatorNode)[] = [];
  const decayEnv = (peak: number, start: number, decay: number): GainNode => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(peak, start + 0.001);
    g.gain.exponentialRampToValueAtTime(peak * DECAY_FLOOR, start + 0.001 + decay);
    g.connect(out);
    return g;
  };
  plan.parts.forEach((part, i) => {
    const start = when + (part.kind === 'metal' ? 0 : part.delay ?? 0);
    const end = start + part.decay + 0.03;
    const env = decayEnv(part.gain, start, part.decay);
    if (part.kind === 'osc') {
      const o = ctx.createOscillator();
      o.type = part.type;
      o.frequency.setValueAtTime(part.from, start);
      if (part.to !== part.from) o.frequency.exponentialRampToValueAtTime(part.to, start + part.sweep);
      o.connect(env);
      o.start(start);
      o.stop(end);
      sources.push(o);
    } else if (part.kind === 'noise') {
      const n = ctx.createBufferSource({ pitchCorrection: false });
      n.buffer = noiseBuffer(ctx);
      n.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = part.filter;
      f.frequency.value = part.freq;
      f.Q.value = part.q;
      n.connect(f);
      f.connect(env);
      n.start(start, (i * 0.137) % 0.9); // each burst reads another stretch of the noise
      n.stop(end);
      sources.push(n);
    } else {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = part.hp;
      let tail: AudioNode = hp;
      if (part.bp) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = part.bp;
        bp.Q.value = 0.8;
        hp.connect(bp);
        tail = bp;
      }
      tail.connect(env);
      const mix = ctx.createGain();
      mix.gain.value = 1 / part.ratios.length;
      mix.connect(hp);
      for (const r of part.ratios) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = part.base * r;
        o.connect(mix);
        o.start(start);
        o.stop(end);
        sources.push(o);
      }
    }
  });
  const fade = {
    stop(at?: number) {
      const t = Math.max(at ?? ctx.currentTime, ctx.currentTime);
      out.gain.setValueAtTime(level, t);
      out.gain.linearRampToValueAtTime(0, t + 0.01);
    },
  };
  return new SynthVoice([fade, ...sources.map((s) => ({ stop: (at?: number) => s.stop(at === undefined ? undefined : at + 0.02) }))], sources[0]);
}

export interface PlayOptions {
  countIn?: number;
  recording?: boolean;
}

/** A take can run this long past its start before the transport stops by itself. */
const RECORD_MAX_BARS = 2000;

/**
 * One instrument note: oscillator synth, synthesized kick, noise or the instrument's sample (re-pitched)
 * -> filter -> ADSR gain -> destination. A sample instrument without its sample stays silent (null).
 */
function startSynthVoice(
  ctx: AnyContext,
  synth: SynthSettings,
  pitch: number,
  level: number,
  when: number,
  hold: number,
  dest: AudioNode,
  buffers: Map<string, AudioBuffer>,
  bpm: number,
  fromPitch?: number,
): Voice | null {
  if (isOscWave(synth.wave)) {
    if (usesDsp(synth)) {
      // The new engine (AudioWorklet); the classic one plays while it is not loaded in this context or not available.
      const v = startDspVoice(ctx, synth, pitch, level, when, hold, bpm, dest, fromPitch);
      if (v) return new SynthVoice([v], v.lead);
    }
    return startOscVoice(ctx, synth, pitch, level, when, hold, bpm, dest, fromPitch);
  }
  if (synth.wave === 'kit909') return startKitVoice(ctx, synth, pitch, level, when, dest);
  if (synth.wave === 'kickbuilder') return startKickBuilderVoice(ctx, synth, level, when, dest, buffers);
  let osc: AudioBufferSourceNode | OscillatorNode;
  let sliceStart = 0;
  let sliceLength: number | undefined;
  if (synth.wave === 'sample') {
    const buffer = synth.sampleId ? buffers.get(synth.sampleId) : undefined;
    if (!buffer) return null;
    const src = ctx.createBufferSource({ pitchCorrection: false });
    src.buffer = buffer;
    if (synth.slices) {
      // A slicer: the note is a pad that plays one piece of the loop, to its end (one-shot), in the project tempo.
      const plan = slicePlan(synth, pitch, buffer.duration, bpm);
      if (!plan) return null;
      src.playbackRate.value = plan.rate;
      // The release ends exactly where the piece does, so the cut never clicks.
      hold = Math.max(0.005, plan.length / plan.rate - synth.release);
      sliceStart = plan.offset;
      sliceLength = plan.length;
    } else {
      src.playbackRate.value = pitchRate(pitch, synth.sampleRoot, synth.tune);
      // One-shot: the sample plays out (drums); otherwise the note length gates it like a synth.
      if (synth.oneShot) hold = Math.max(hold, buffer.duration / src.playbackRate.value);
    }
    osc = src;
  } else if (synth.wave === 'noise') {
    const src = ctx.createBufferSource({ pitchCorrection: false });
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    osc = src;
  } else if (synth.wave === 'kick') {
    const o = ctx.createOscillator();
    o.type = 'sine';
    const sweep = kickSweep(pitch);
    o.frequency.setValueAtTime(sweep.from, when);
    o.frequency.exponentialRampToValueAtTime(sweep.to, when + sweep.time);
    osc = o;
  } else {
    return null;
  }
  hold = noteHold(synth, hold);
  const filter = ctx.createBiquadFilter();
  // Noise is shaped from below (hats); everything else is a lowpass synth.
  filter.type = synth.wave === 'noise' ? 'highpass' : 'lowpass';
  filter.frequency.value = synth.cutoff;
  filter.Q.value = synth.resonance;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0, when);
  const points = adsrPoints(synth, level, hold);
  for (const p of points) amp.gain.linearRampToValueAtTime(p.v, when + p.t);
  osc.connect(filter);
  filter.connect(amp);
  amp.connect(dest);
  if (sliceLength !== undefined) (osc as AudioBufferSourceNode).start(when, sliceStart, sliceLength);
  else osc.start(when);
  osc.stop(when + points[points.length - 1].t + 0.01);
  return osc;
}

/** The notes of a MIDI clip that start sounding inside [fromBar, toBar); they ring on to their end but are cut at `cutBar` (the loop or arrangement end). */
function scheduleNotes(
  ctx: AnyContext,
  clip: Clip,
  synth: SynthSettings,
  fx: { arp?: ArpSettings; seq?: SeqSettings },
  buffers: Map<string, AudioBuffer>,
  dest: AudioNode,
  spb: number,
  time: number,
  fromBar: number,
  toBar: number,
  cutBar: number,
  fresh: boolean,
): Voice[] {
  const voices: Voice[] = [];
  const clipEnd = clip.start + clip.length;
  const kit = synth.wave === 'kit909';
  let openHat: { voice: Voice; at: number } | undefined; // a closed hat cuts the open hat before it
  // The track's MIDI effects (arpeggiator, step sequencer) rewrite the notes right before they are scheduled: live and export alike.
  const played = applyNoteFx(clip.notes ?? [], fx, clip.length);
  const slides = glideTime(synth) > 0 ? glideSources(played) : null;
  for (const note of kit ? [...played].sort((a, b) => a.start - b.start) : played) {
    const start = clip.start + note.start;
    const end = Math.min(start + note.length, clipEnd, cutBar);
    const begin = Math.max(start, fromBar);
    // Notes that began before this piece were scheduled with the piece before (unless the transport starts here).
    if (begin >= end - 1e-9 || start >= clipEnd || begin >= toBar - 1e-9 || (!fresh && start < fromBar - 1e-9)) continue;
    const level = voicePeak(synth, note.velocity) * clipGainAt(clip, begin - clip.start);
    const at = time + (begin - fromBar) * spb;
    // a note joined mid-way (the transport starts inside it) does not slide
    const from = slides && begin === start ? slides.get(note) : undefined;
    const voice = startSynthVoice(ctx, synth, note.pitch, level, at, (end - begin) * spb, dest, buffers, 240 / spb, from);
    if (voice) voices.push(voice);
    if (kit && voice) {
      const hit = padAt(note.pitch)?.id;
      if (hit === 'hatClosed' && openHat && openHat.at < at) openHat.voice.stop(at);
      if (hit === 'hatOpen') openHat = { voice, at };
    }
  }
  return voices;
}

/**
 * Schedule the arrangement clips and notes that start inside [fromBar, toBar), at context time `time`. `cutBar` is where
 * everything stops (default the window end); `fresh` is true when the transport starts at this window, so clips already
 * sounding at `fromBar` are included.
 */
function scheduleWindow(
  ctx: AnyContext,
  project: Project,
  samples: Map<string, Sample>,
  buffers: Map<string, AudioBuffer>,
  trackDest: (track: Track) => AudioNode,
  time: number,
  fromBar: number,
  toBar: number,
  cutBar = toBar,
  fresh = true,
): Voice[] {
  const spb = secondsPerBar(project.bpm);
  const sources: Voice[] = [];
  for (const track of project.tracks) {
    // An external instrument plays this track's notes (MIDI out): its own instrument stays silent, live and in the export.
    const external = internalSilent(track);
    for (const clip of playClips(track)) {
      if (clip.muted) continue; // deactivated clip: silent live and in the export
      if (clip.notes) {
        if (external) continue;
        sources.push(...scheduleNotes(ctx, clip, trackSynth(track), { arp: track.arp, seq: track.seq }, buffers, trackDest(track), spb, time, fromBar, toBar, cutBar, fresh));
        continue;
      }
      const sample = samples.get(clip.sampleId);
      const buffer = buffers.get(clip.sampleId);
      if (!sample || !buffer) continue;
      const loopBars = sampleLengthBars(buffer.duration, project.bpm, sample.bpm);
      // Like notes: a clip is scheduled with the piece it starts in, and runs on (to `cutBar`) past the piece's end.
      if (clip.start >= toBar - 1e-9 || (!fresh && clip.start < fromBar - 1e-9)) continue;
      const plan = planClip(clip, fromBar, cutBar, loopBars);
      if (!plan) continue;
      const when = time + plan.delayBars * spb;
      // Clip gain and fades: a gain node per voice, automated along the clip's envelope.
      const from = fromBar + plan.delayBars - clip.start;
      const envelope = clipEnvelope(clip, from, from + plan.durationBars);
      let dest = trackDest(track);
      if (envelope.some((p) => p.gain !== 1)) {
        const g = ctx.createGain();
        g.gain.setValueAtTime(envelope[0].gain, when);
        for (const p of envelope.slice(1)) g.gain.linearRampToValueAtTime(p.gain, when + (p.pos - from) * spb);
        g.connect(dest);
        dest = g;
      }
      sources.push(startVoice(ctx, buffer, sample, project.bpm, dest, when, plan.offsetBars, plan.durationBars, clip.pitch));
    }
  }
  return sources;
}

export type EngineMode = 'arrange' | 'session';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  analyser: AnalyserNode | null = null;
  private meterData = new Float32Array(512);

  /** The analysers of a Meter device in the live mix (null until the mix is built or when the device is gone). */
  meterProbe(deviceId: string): MeterProbe | null {
    return this.mix?.probe(deviceId) ?? null;
  }

  /** Peak level (linear) of a track's output right now, for the mixer meters; 0 while nothing plays. */
  trackPeak(trackId: string): number {
    const m = this.mix?.meter(trackId);
    if (!m) return 0;
    m.getFloatTimeDomainData(this.meterData);
    let peak = 0;
    for (const v of this.meterData) peak = Math.max(peak, Math.abs(v));
    return peak;
  }
  /** Track strips (effects, faders) and the reverb/delay returns of the live context. */
  private mix: MixGraph | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer>>();
  private samples = new Map<string, Sample>();
  private project: Project | null = null;

  playing = false;
  /** Bumped whenever session clips start or stop, for UI subscriptions. */
  sessionVersion = 0;
  mode: EngineMode = 'arrange';
  private sources: Voice[] = [];
  /** Metronome on/off and its scheduled clicks (straight to the output: not metered, never exported). */
  metronome = false;
  private clicks: OscillatorNode[] = [];
  /** Session mode: bars since the session clock started that already have their clicks. */
  private sessionClickedTo = 0;
  /** Session mode: bars since the session clock started that already have their pump automation. */
  private sessionPumpedTo = 0;
  private segments: Segment[] = [];
  /** Where arrangement playback stops or loops: the loop end, or the end of the last clip. */
  private playEnd = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sessionOrigin = 0;
  private sessionVoices = new Map<string, SessionVoice>();
  private previewSource: AudioBufferSourceNode | null = null;
  private previewGain: GainNode | null = null;
  /** Level of auditions (Library, Drive browser) in dB, so a sample can be matched to the track it is meant for. */
  private previewDb = 0;
  private unlocking: Promise<AudioContext> | null = null;
  private listeners = new Set<() => void>();

  /** Called with the decoded duration so the sample record can be updated. */
  onDuration?: (sampleId: string, duration: number) => void;
  /** Google Drive is the master copy: audio this device does not have (or no longer has) is fetched from there, then decoded. */
  fetchAudio?: (sample: Sample) => Promise<Sample | undefined>;
  /** A sample's audio was just loaded from this device (the cache keeps the least recently used out of its limit). */
  onAudioUsed?: (sampleId: string) => void;
  /** Told when clips could not be loaded for playback (the reason is shown to the user instead of silence). */
  onLoadFailed?: (names: string[], reason: string) => void;

  /** Create the AudioContext (suspended until `unlock`); enough for decoding. */
  private async ensureContext(): Promise<AudioContext> {
    if (!this.ctx && Platform.OS !== 'web') {
      AudioManager.setAudioSessionOptions({ iosCategory: 'playback' });
      await AudioManager.setAudioSessionActivity(true);
    }
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      const limiter = createLimiter(this.ctx);
      this.master.connect(limiter.input);
      limiter.output.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.mix = new MixGraph(this.ctx, this.master);
      void loadDsp(this.ctx); // the new synth engine's worklet, ready before the first note in most cases
    }
    return this.ctx;
  }

  /**
   * Start audio output. Call from a user gesture (e.g. tapping play): on the web, Safari only lets a
   * context start inside a tap, so everything up to resume() runs synchronously there.
   */
  unlock(): Promise<AudioContext> {
    // One start at a time: the tap handler and the play button both call this for the same tap.
    this.unlocking ??= this.startOutput().finally(() => {
      this.unlocking = null;
    });
    return this.unlocking;
  }

  private async startOutput(): Promise<AudioContext> {
    preparePageAudio();
    let ctx = this.ctx ?? (await this.ensureContext());
    if (ctx.state !== 'running') await withTimeout(ctx.resume(), 1000);
    if (ctx.state !== 'running' && Platform.OS === 'web') {
      // iOS can leave a context stuck "interrupted" after a call or lock; a fresh one starts fine.
      ctx = await this.rebuildContext();
      await withTimeout(ctx.resume(), 1000);
    }
    if (ctx.state !== 'running') throw new Error(`Audio konnte nicht gestartet werden (${ctx.state}). Bitte noch einmal tippen.`);
    return ctx;
  }

  /** Replace the AudioContext (and everything wired to it). Decoded buffers stay: they are context-independent. */
  private async rebuildContext(): Promise<AudioContext> {
    const wasPlaying = this.playing;
    this.stopPreview();
    this.stopAll();
    this.playing = false;
    const old = this.ctx;
    this.ctx = null;
    this.master = null;
    this.analyser = null;
    this.mix = null;
    this.noteBus = null;
    this.noteTap = null;
    void old?.close().catch(() => undefined);
    const ctx = await this.ensureContext();
    if (this.project) this.syncMixer(this.project);
    if (wasPlaying) this.emit();
    return ctx;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  setSamples(samples: Sample[]) {
    this.samples = new Map(samples.map((s) => [s.id, s]));
  }

  async loadBuffer(sampleId: string): Promise<AudioBuffer> {
    const ready = this.buffers.get(sampleId);
    if (ready) return ready;
    const pending = this.loading.get(sampleId);
    if (pending) return pending;
    const sample = this.samples.get(sampleId);
    if (!sample) throw new Error('Sample nicht in der Library');
    const p = (async () => {
      // Decoding works on a suspended context, so loading waveforms never starts audio outside a tap.
      const ctx = await this.ensureContext();
      let buffer: AudioBuffer;
      try {
        buffer = await ctx.decodeAudioData(await sampleSource(sample));
      } catch (e) {
        const fetched = await this.fetchAudio?.(sample).catch(() => undefined);
        if (!fetched) throw e;
        buffer = await ctx.decodeAudioData(await sampleSource(fetched));
      }
      this.onAudioUsed?.(sampleId);
      this.buffers.set(sampleId, buffer);
      if (sample.duration !== buffer.duration) this.onDuration?.(sampleId, buffer.duration);
      return buffer;
    })();
    this.loading.set(sampleId, p);
    try {
      return await p;
    } finally {
      this.loading.delete(sampleId);
    }
  }

  /** The samples an instrument plays (the sampler's, the Kick Builder's layers), loaded before a note sounds. */
  private async loadInstrumentSamples(synth: SynthSettings) {
    const ids = synth.wave === 'sample' ? (synth.sampleId ? [synth.sampleId] : []) : synth.wave === 'kickbuilder' ? kickSampleIds(synth) : [];
    await Promise.all(ids.map((id) => this.loadBuffer(id).catch(() => undefined)));
  }

  getBuffer(sampleId: string): AudioBuffer | undefined {
    return this.buffers.get(sampleId);
  }

  /** Where a track's voices connect: the start of its effect strip. */
  private trackGain(track: Track): AudioNode {
    return this.mix!.input(track);
  }

  /** Apply volumes, mute, solo and track effects. Safe to call on every project change. */
  syncMixer(project: Project) {
    // Frozen tracks sound as their render: the engine only ever sees the project as it sounds.
    this.project = playProject(project);
    this.mix?.apply(this.project);
  }

  setMasterVolume(v: number) {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
  }

  // ---------------- arrangement transport ----------------

  /** Options of the running arrange transport, kept so an edit while playing re-schedules it the same way (without a second count-in). */
  private playOpts: PlayOptions = {};

  /** The audio clock in seconds (0 before the first start). */
  contextTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /**
   * Start the arrangement at `fromBar`. `countIn` bars of clicks come first (always audible, the position waits at `fromBar`);
   * `recording` keeps the transport running past the end of the arrangement and ignores the loop, so a take can be as long as it is.
   * Returns the context time at which bar `fromBar` sounds.
   */
  async play(project: Project, fromBar: number, opts: PlayOptions = {}): Promise<number> {
    this.playOpts = opts;
    await this.unlock();
    this.stopAll();
    project = playProject(project);
    this.project = project;
    this.mode = 'arrange';
    const ids = arrangementSampleIds(project);
    const failed: string[] = [];
    let reason = '';
    await Promise.all(
      [...ids].map((id) =>
        this.loadBuffer(id).catch((e) => {
          failed.push(this.samples.get(id)?.name ?? id);
          reason ||= e instanceof Error ? e.message : String(e);
        }),
      ),
    );
    if (failed.length) this.onLoadFailed?.(failed, reason);
    this.syncMixer(project);
    const ctx = this.ctx!;
    // Stretching voices need a moment to set up on web; start a little later so they come in on time.
    const base = ctx.currentTime + (Platform.OS === 'web' && usesStretch(project, this.samples) ? 0.4 : 0.06);
    const lead = Math.max(0, opts.countIn ?? 0) * secondsPerBar(project.bpm);
    const start = base + lead;
    if (lead > 0) this.scheduleCountIn(base, opts.countIn!, project.bpm);
    const end = opts.recording ? fromBar + RECORD_MAX_BARS : project.loop.enabled && fromBar < project.loop.end ? project.loop.end : projectEndBars(project);
    this.segments = [];
    this.playEnd = Math.max(fromBar + 0.25, end);
    this.queueSegment(start, fromBar, Math.min(this.playEnd, fromBar + CHUNK_BARS), true);
    this.playing = true;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.emit();
    return start;
  }

  /**
   * Diagnosis for the iPhone app: the same test tone through longer and longer pieces of the signal path, one step after
   * the other. `say` announces each step; the step after the last one heard is the piece that eats the sound.
   */
  async soundTest(project: Project, say: (text: string) => void) {
    const ctx = await this.unlock();
    const master = this.master!;
    const sr = ctx.sampleRate;
    const make = () => {
      const b = ctx.createBuffer(1, Math.floor(sr * 0.5), sr);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = 0.35 * Math.sin((2 * Math.PI * 330 * i) / sr);
      return b;
    };
    const steps: [string, (src: AudioNode) => AudioNode | void][] = [
      ['1 direkt zum Master', (src) => src.connect(master)],
      ['2 Gain', (src) => { const g = ctx.createGain(); src.connect(g); g.connect(master); }],
      ['3 Filter hoch + tief', (src) => {
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 10;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 22000;
        src.connect(hp); hp.connect(lp); lp.connect(master);
      }],
      ['4 Waveshaper', (src) => { const w = ctx.createWaveShaper(); w.curve = driveCurve(); src.connect(w); w.connect(master); }],
      ['5 Pan', (src) => { const p = ctx.createStereoPanner(); src.connect(p); p.connect(master); }],
      ['6 Gain mit setTargetAtTime', (src) => {
        const g = ctx.createGain(); g.gain.value = 1; g.gain.setTargetAtTime(0.8, ctx.currentTime, 0.015);
        src.connect(g); g.connect(master);
      }],
      ['7 echte Spur + Master-Bus', (src) => {
        const track = project.tracks[0];
        if (!track || !this.mix) return src.connect(master);
        this.mix.apply(project, false);
        src.connect(this.mix.input(track));
      }],
    ];
    for (const [name, wire] of steps) {
      say(`Ton-Test ${name}`);
      const src = ctx.createBufferSource({ pitchCorrection: false });
      src.buffer = make();
      wire(src);
      src.start(ctx.currentTime + 0.05);
      await new Promise((r) => setTimeout(r, 1100));
    }
    say('Ton-Test fertig');
  }

  /** `bars` bars of clicks (accent on every bar's first beat) from context time `time`, whatever the metronome switch says. */
  private scheduleCountIn(time: number, bars: number, bpm: number) {
    const ctx = this.ctx!;
    const beat = secondsPerBar(bpm) / 4;
    for (let i = 0; i < bars * 4; i++) {
      const when = time + i * beat;
      const accent = i % 4 === 0;
      const osc = ctx.createOscillator();
      osc.frequency.value = accent ? 1600 : 1000;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, when);
      env.gain.linearRampToValueAtTime(accent ? 0.6 : 0.4, when + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      osc.connect(env);
      env.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.06);
      osc.onEnded = () => {
        this.clicks = this.clicks.filter((c) => c !== osc);
      };
      this.clicks.push(osc);
    }
  }

  private queueSegment(time: number, fromBar: number, toBar: number, fresh: boolean) {
    const project = this.project!;
    this.segments.push({ time, fromBar, toBar });
    if (this.segments.length > 8) this.segments.shift();
    const created = scheduleWindow(this.ctx!, project, this.samples, this.buffers, (t) => this.trackGain(t), time, fromBar, toBar, this.playEnd, fresh);
    for (const s of created) {
      s.onEnded = () => {
        this.sources = this.sources.filter((x) => x !== s);
      };
    }
    this.sources.push(...created);
    this.mix?.schedulePump(project, time, fromBar, toBar);
    this.scheduleClicks(time, fromBar, toBar);
    // Tracks that play an external instrument: the same notes, sent to the MIDI output at the moment the audio is heard.
    if (midiOut.connected) {
      midiOut.schedule(outEvents(outNotes(project, fromBar, toBar, this.playEnd, fresh), time, fromBar, secondsPerBar(project.bpm)), this.outClock, this.sendsMidi);
    }
  }

  /** The audio clock for the MIDI output: when a context time is heard, in ms from now. */
  private outClock: OutClock = {
    now: () => this.ctx?.currentTime ?? 0,
    msUntil: (time) => this.msUntil(time),
  };

  /**
   * Milliseconds from now until the audio scheduled at context time `time` leaves the speaker. On the web the context says which
   * of its samples is being heard at which wall-clock moment (`getOutputTimestamp`); otherwise the output latency is added.
   */
  private msUntil(time: number): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    type Raw = { getOutputTimestamp?: () => { contextTime?: number; performanceTime?: number }; outputLatency?: number; baseLatency?: number };
    const raw = ((ctx as unknown as { context?: Raw }).context ?? (ctx as unknown as Raw)) as Raw;
    if (Platform.OS === 'web' && typeof performance !== 'undefined') {
      const stamp = raw.getOutputTimestamp?.();
      if (stamp && stamp.contextTime && stamp.performanceTime) {
        const ms = stamp.performanceTime + (time - stamp.contextTime) * 1000 - performance.now();
        // A stamp that is far off (a context that just started) is not trusted.
        if (Math.abs(ms - (time - ctx.currentTime) * 1000) < 500) return ms;
      }
    }
    const latency = raw.outputLatency || raw.baseLatency || 0;
    return (time - ctx.currentTime + (Number.isFinite(latency) ? latency : 0)) * 1000;
  }

  /** Asked right before a queued note goes out: the track still sends (not switched off, not muted, not silenced by a solo). */
  private sendsMidi = (trackId: string): boolean => {
    const project = this.project;
    const track = project?.tracks.find((t) => t.id === trackId);
    return !!project && !!midiOutOf(track) && (audibleGains(project).get(trackId) ?? 0) > 0;
  };

  /** Clicks for the beats in [fromBar, toBar), starting at context time `time`. */
  private scheduleClicks(time: number, fromBar: number, toBar: number) {
    if (!this.metronome || !this.ctx || !this.project) return;
    const ctx = this.ctx;
    const spb = secondsPerBar(this.project.bpm);
    for (const beat of beatsInWindow(fromBar, toBar)) {
      const when = time + (beat.bar - fromBar) * spb;
      if (when < ctx.currentTime) continue;
      const osc = ctx.createOscillator();
      osc.frequency.value = beat.accent ? 1600 : 1000;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, when);
      env.gain.linearRampToValueAtTime(beat.accent ? 0.5 : 0.3, when + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      osc.connect(env);
      env.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.06);
      osc.onEnded = () => {
        this.clicks = this.clicks.filter((c) => c !== osc);
      };
      this.clicks.push(osc);
    }
  }

  setMetronome(on: boolean) {
    this.metronome = on;
    if (!on) {
      this.stopClicks();
      return;
    }
    if (!this.playing || !this.ctx || !this.project) return;
    // Click the rest of what is already scheduled.
    const spb = secondsPerBar(this.project.bpm);
    if (this.mode === 'arrange') {
      for (const seg of this.segments) this.scheduleClicks(seg.time, seg.fromBar, seg.toBar);
    } else {
      const now = (this.ctx.currentTime - this.sessionOrigin) / spb;
      this.sessionClickedTo = Math.max(this.sessionClickedTo, now);
      this.tick();
    }
  }

  private stopClicks() {
    const now = this.ctx?.currentTime ?? 0;
    for (const c of this.clicks) {
      try {
        c.stop(now);
      } catch {
        /* already stopped */
      }
    }
    this.clicks = [];
  }

  private tick() {
    const ctx = this.ctx!;
    const project = this.project!;
    if (this.mode === 'arrange' && this.segments.length) {
      const last = this.segments[this.segments.length - 1];
      const lastEnd = last.time + (last.toBar - last.fromBar) * secondsPerBar(project.bpm);
      // Queue the next piece shortly before the last one ends (one per tick keeps a tick short); after the end, loop back or stop.
      if (lastEnd - ctx.currentTime < LOOKAHEAD) {
        if (last.toBar < this.playEnd - 1e-9) {
          this.queueSegment(lastEnd, last.toBar, Math.min(this.playEnd, last.toBar + CHUNK_BARS), false);
        } else if (!this.playOpts.recording && project.loop.enabled && project.loop.end > project.loop.start) {
          this.playEnd = project.loop.end;
          this.queueSegment(lastEnd, project.loop.start, Math.min(project.loop.end, project.loop.start + CHUNK_BARS), true);
        } else if (ctx.currentTime >= lastEnd) {
          this.stop();
          return;
        }
      }
    }
    if (this.mode === 'session') {
      const spb = secondsPerBar(project.bpm);
      const until = (ctx.currentTime + LOOKAHEAD - this.sessionOrigin) / spb;
      if (this.metronome && until > this.sessionClickedTo) {
        this.scheduleClicks(this.sessionOrigin + this.sessionClickedTo * spb, this.sessionClickedTo, until);
        this.sessionClickedTo = until;
      }
      if (until > this.sessionPumpedTo) {
        this.mix?.schedulePump(project, this.sessionOrigin + this.sessionPumpedTo * spb, this.sessionPumpedTo, until, false);
        this.sessionPumpedTo = until;
      }
    }
    this.emit();
  }

  /** Current transport position in bars. */
  position(): number {
    if (!this.ctx || !this.playing || !this.project) return 0;
    const now = this.ctx.currentTime;
    const spb = secondsPerBar(this.project.bpm);
    if (this.mode === 'session') return Math.max(0, (now - this.sessionOrigin) / spb);
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const s = this.segments[i];
      if (now >= s.time) return Math.min(s.toBar, s.fromBar + (now - s.time) / spb);
    }
    return this.segments[0]?.fromBar ?? 0;
  }

  /** Re-schedule after edits while playing, keeping the playhead. */
  async refresh(project: Project) {
    if (!this.playing || this.mode !== 'arrange') {
      this.project = project;
      this.syncMixer(project);
      return;
    }
    // A running take keeps its transport untouched: restarting it (a new start delay, and during the count-in no count-in)
    // would shift the backing against the take, which is cut by the first start. Mixer changes apply at once, the rest after the take.
    if (this.playOpts.recording) {
      // The queued pieces are timed at the take's tempo: a tempo edit waits for the end of the take, or the next piece would
      // start early or late against the one playing. Samples the edit added are loaded for the pieces still to come.
      const keep = { ...project, bpm: this.project?.bpm ?? project.bpm };
      this.syncMixer(keep);
      for (const id of arrangementSampleIds(keep)) void this.loadBuffer(id).catch(() => undefined);
      return;
    }
    await this.play(project, this.position());
  }

  stop() {
    this.stopAll();
    this.playing = false;
    this.emit();
  }

  private stopAll() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const now = this.ctx?.currentTime ?? 0;
    for (const s of this.sources) {
      try {
        s.stop(now);
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    this.segments = [];
    for (const v of this.sessionVoices.values()) {
      try {
        v.source.stop(now);
      } catch {
        /* already stopped */
      }
    }
    this.sessionVoices.clear();
    this.stopClicks();
    this.mix?.resetPump();
    midiOut.stop();
    this.sessionVersion++;
  }

  // ---------------- session (clip launching) ----------------

  private async ensureSessionClock(project: Project) {
    await this.unlock();
    this.project = project;
    if (!this.playing || this.mode !== 'session') {
      this.stopAll();
      this.mode = 'session';
      this.sessionOrigin = this.ctx!.currentTime + 0.06;
      this.sessionClickedTo = 0;
      this.sessionPumpedTo = 0;
      this.playing = true;
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.tick(); // schedule right away, or the first downbeat's click is already in the past
    }
    this.syncMixer(project);
  }

  /** Next bar boundary of the session clock. */
  private nextBar(): number {
    const spb = secondsPerBar(this.project!.bpm);
    return nextBoundary(this.ctx!.currentTime + 0.03, this.sessionOrigin, spb);
  }

  async launchSlot(project: Project, trackId: string, scene: number) {
    const track = project.tracks.find((t) => t.id === trackId);
    const slot = track?.slots[scene];
    if (!track || !slot) return;
    const sample = this.samples.get(slot.sampleId);
    if (!sample) return;
    const buffer = await this.loadBuffer(slot.sampleId);
    await this.ensureSessionClock(project);
    const when = this.nextBar();
    const prev = this.sessionVoices.get(trackId);
    if (prev) prev.source.stop(when);
    const source = startVoice(this.ctx!, buffer, sample, project.bpm, this.trackGain(track), when, 0, null);
    this.sessionVoices.set(trackId, { source, sampleId: slot.sampleId, scene });
    this.sessionVersion++;
    this.emit();
  }

  async launchScene(project: Project, scene: number) {
    await Promise.all(
      project.tracks.map((t) => (t.slots[scene] ? this.launchSlot(project, t.id, scene) : this.stopTrack(t.id))),
    );
  }

  stopTrack(trackId: string) {
    const v = this.sessionVoices.get(trackId);
    if (!v || !this.ctx) return;
    const when = this.nextBar();
    v.source.stop(when);
    this.sessionVoices.delete(trackId);
    this.sessionVersion++;
    this.emit();
  }

  /** Scene index currently playing per track (session mode). */
  activeSlots(): Map<string, number> {
    return new Map([...this.sessionVoices].map(([id, v]) => [id, v.scene]));
  }

  // ---------------- live playing (MIDI controller) ----------------

  /** Keys held on a controller: pitch -> the voice playing. */
  /** Held controller notes by track and pitch ("<trackId>:<pitch>"), so two tracks played at once keep their own voices. */
  private live = new Map<string, { pitch: number; voice: Voice }>();

  /**
   * A key pressed on a controller: plays the track's instrument through the track's effect strip, as long as the key is held
   * for synths and sustained samples (drums, one-shot samples and slicer pads play out). Silent until the page has been tapped once.
   */
  async liveNoteOn(project: Project, track: Track, pitch: number, velocity: number) {
    let ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') {
      try {
        ctx = await this.unlock();
      } catch {
        return; // no tap yet: the browser does not let a MIDI message start the sound
      }
    }
    const synth = trackSynth(track);
    await this.loadInstrumentSamples(synth);
    if (!this.playing || this.project?.id !== project.id) this.syncMixer(project);
    this.liveNoteOff(pitch, track.id);
    const sustains = isOscWave(synth.wave) || (synth.wave === 'sample' && !synth.oneShot);
    // legato on the keyboard: a key pressed while another is held on the same track glides from the newest held one
    const held = [...this.live.entries()].filter(([k]) => k.startsWith(`${track.id}:`)).pop()?.[1].pitch;
    const voice = startSynthVoice(ctx, synth, pitch, voicePeak(synth, velocity), ctx.currentTime + 0.005, sustains ? 60 : 0.3, this.trackGain(track), this.buffers, project.bpm, held);
    if (voice && sustains) this.live.set(`${track.id}:${pitch}`, { pitch, voice });
  }

  /** The key was released: the held voice ends (with a short fade). Notes that play out on their own are left alone. */
  liveNoteOff(pitch: number, trackId: string) {
    const key = `${trackId}:${pitch}`;
    const held = this.live.get(key);
    if (!held || !this.ctx) return;
    this.live.delete(key);
    held.voice.stop(this.ctx.currentTime);
  }

  liveAllOff() {
    if (this.ctx) for (const { voice } of this.live.values()) voice.stop(this.ctx.currentTime);
    this.live.clear();
  }

  // ---------------- preview ----------------

  /** Play one synth note now (piano roll taps). */
  async previewNote(synth: SynthSettings, pitch: number) {
    const ctx = await this.unlock();
    await this.loadInstrumentSamples(synth);
    startSynthVoice(ctx, synth, pitch, voicePeak(synth, 0.8), ctx.currentTime + 0.01, 0.2, this.noteOut(ctx), this.buffers, this.project?.bpm ?? 150);
  }

  /** Auditioned notes go through one bus with a tap on it, so the synth's display can draw what they sound like. */
  private noteBus: GainNode | null = null;
  private noteTap: AnalyserNode | null = null;
  private noteOut(ctx: AudioContext): GainNode {
    if (!this.noteBus) {
      this.noteBus = ctx.createGain();
      this.noteBus.connect(this.master!);
      this.noteTap = ctx.createAnalyser();
      this.noteTap.fftSize = 1024;
      this.noteBus.connect(this.noteTap);
      keepPulled(ctx, this.noteTap);
    }
    return this.noteBus;
  }

  /**
   * The waveform an instrument plays right now, for the oscilloscope in the synth's display: the track's output while the song or a
   * controller plays it, else the auditioned notes (preset play button, keyboard). Fills `out` and returns its peak (0 = silence).
   */
  instrumentWave(trackId: string, out: Float32Array): number {
    let best = 0;
    for (const node of [this.mix?.meter(trackId), this.noteTap]) {
      if (!node) continue;
      const n = Math.min(out.length, node.fftSize);
      const buf = new Float32Array(n);
      node.getFloatTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
      if (peak > best) {
        best = peak;
        out.fill(0);
        out.set(buf);
      }
    }
    return best;
  }

  /** Audition a library sample at the project tempo (see `startPreview`). */
  async preview(sample: Sample, projectBpm: number) {
    const buffer = await this.loadBuffer(sample.id);
    await this.startPreview(buffer, sample.bpm, projectBpm);
  }

  /** Decode audio that is not in the library (a Drive file being auditioned); `source` is bytes on web, a file URI on native. */
  async decodePreview(source: string | ArrayBuffer): Promise<AudioBuffer> {
    return (await this.ensureContext()).decodeAudioData(source);
  }

  /**
   * Audition a buffer warped to the project tempo, like Ableton's browser: loops repeat until stopped, and while the song
   * plays it starts on the next bar line at the loop's matching bar (`planPreview`), so it can be heard in the groove.
   */
  async startPreview(buffer: AudioBuffer, sampleBpm: number | undefined, projectBpm: number) {
    const ctx = await this.unlock();
    this.stopPreview();
    const plan = planPreview({ positionBars: this.playing ? this.position() : null, projectBpm, sampleBpm, durationSec: buffer.duration });
    const src = ctx.createBufferSource({ pitchCorrection: false });
    src.buffer = buffer;
    src.playbackRate.value = warpRate(projectBpm, sampleBpm);
    if (plan.loop) {
      src.loop = true;
      src.loopStart = 0;
      src.loopEnd = plan.loopEnd;
    }
    const gain = ctx.createGain();
    gain.gain.value = dbToGain(this.previewDb);
    src.connect(gain);
    gain.connect(this.master!);
    src.start(ctx.currentTime + plan.delay, plan.offset);
    src.onEnded = () => {
      gain.disconnect();
      if (this.previewSource === src) {
        this.previewSource = null;
        this.previewGain = null;
      }
      this.emit();
    };
    this.previewSource = src;
    this.previewGain = gain;
    this.emit();
  }

  /** Audition level in dB; changes the sample that is playing right away. */
  setPreviewDb(db: number) {
    this.previewDb = db;
    const g = this.previewGain;
    if (g && this.ctx) g.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.02);
  }

  stopPreview() {
    try {
      this.previewSource?.stop();
    } catch {
      /* already stopped */
    }
    const was = this.previewSource !== null;
    this.previewSource = null;
    if (was) this.emit();
  }

  isPreviewing(): boolean {
    return this.previewSource !== null;
  }

  // ---------------- offline render ----------------

  /** Render the arrangement (or the loop region) to an AudioBuffer. */
  async render(project: Project, region: { from: number; to: number }): Promise<AudioBuffer> {
    project = playProject(project);
    const ids = arrangementSampleIds(project);
    // A muted Kick Builder layer is not heard: a deleted sample there must not stop the export (anything audible still must load).
    const lenient = mutedLayerOnlyIds(project);
    await Promise.all([...ids].map((id) => (lenient.has(id) ? this.loadBuffer(id).catch(() => undefined) : this.loadBuffer(id))));
    const sampleRate = 44100;
    const seconds = (region.to - region.from) * secondsPerBar(project.bpm);
    // Stretchers compensate their latency only for audio scheduled ahead: give them a short lead-in.
    const lead = Platform.OS === 'web' && usesStretch(project, this.samples) ? 0.1 : 0;
    const off = new OfflineAudioContext(2, Math.ceil((seconds + lead) * sampleRate) + sampleRate, sampleRate);
    const limiter = createLimiter(off);
    limiter.output.connect(off.destination);
    // The new synth engine must be in the offline context before its first note is scheduled.
    if (project.tracks.some((t) => usesDsp(trackSynth(t)))) await loadDsp(off);
    const mix = new MixGraph(off, limiter.input);
    mix.apply(project, false);
    mix.schedulePump(project, lead, region.from, region.to);
    const voices = scheduleWindow(off, project, this.samples, this.buffers, (t) => mix.input(t), lead, region.from, region.to);
    // Offline rendering runs far faster than real time: stretchers must have everything first.
    // (Pausing the render with suspend() instead crashes Chromium together with the worklet.)
    await Promise.all(voices.map(voiceReady));
    const rendered = await off.startRendering();
    return trimTo(rendered, seconds, lead);
  }
}

/** `seconds` of audio starting `skip` seconds in. */
function trimTo(buffer: AudioBuffer, seconds: number, skip = 0): AudioBuffer {
  const start = Math.round(skip * buffer.sampleRate);
  const frames = Math.min(buffer.length - start, Math.ceil(seconds * buffer.sampleRate));
  const out = new AudioBuffer({ length: frames, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(start, start + frames), c);
  return out;
}

export const engine = new AudioEngine();
