import { keepPulled } from './pull';
import type { AnalyserNode, AudioNode, BaseAudioContext, BiquadFilterNode, DelayNode, GainNode, StereoPannerNode, WaveShaperNode } from 'react-native-audio-api';
import { knobValue, laneValue, parseDeviceParam, sampleLane } from '../lib/automation';
import { audibleGains, groupOf } from '../lib/project';
import { pumpHits } from '../lib/sidechain';
import type { AutoParam, Device, Project, Track } from '../types';
import { DELAY_FEEDBACK, LIMITER_RANGE, delaySeconds, djFilter, driveCurve, driveGains, limiterCurve, pumpEvents, reverbImpulse, trackFx } from './fx';
import { DeviceBay } from './devicebay';
import type { MeterProbe } from './devicenodes';
import type { RhythmEnv } from './devicenodes';
import { secondsPerBar } from './timing';

/** Oversampling keeps a shaper's harmonics from folding back as inharmonic hash; not every platform has it. */
function oversample(shaper: WaveShaperNode, mode: 'none' | '2x' | '4x') {
  try {
    shaper.oversample = mode;
  } catch {
    // unsupported: the shaper runs without
  }
}

/**
 * Safety limiter for the master sum: connect the sources to `.input`, take the result from `.output`.
 * Below 0.8 full scale the signal passes untouched; peaks above are rounded off up to +6 dBFS.
 */
export function createLimiter(ctx: BaseAudioContext): { input: AudioNode; output: AudioNode } {
  const input = ctx.createGain();
  input.gain.value = 1 / LIMITER_RANGE;
  const shaper = ctx.createWaveShaper();
  shaper.curve = limiterCurve();
  oversample(shaper, '2x'); // peaks that reach the shoulder would alias without it
  input.connect(shaper);
  return { input, output: shaper };
}

/** One track's strip: input -> devices -> highpass -> lowpass -> drive (dry + shaped) -> pan -> pump -> fader. */
class TrackChain {
  readonly input: GainNode;
  readonly fader: GainNode;
  private bay: DeviceBay;
  private hp: BiquadFilterNode;
  private lp: BiquadFilterNode;
  private dry: GainNode;
  private pre: GainNode;
  private shaper: WaveShaperNode;
  private wet: GainNode;
  private pan: StereoPannerNode;
  /** The strip's own filter and distortion are in the signal path only while they do something: a neutral track runs input -> devices -> pan -> fader. */
  private post: GainNode;
  private mid: GainNode;
  private filterOn = false;
  private driveOn = false;
  /** Ducking on the beat; automated by the scheduler, never by `apply`. */
  readonly pump: GainNode;
  /** After the fader and the sends' tap: where the strip's sound goes (the master bus, or a group track's input). */
  private router: GainNode;
  private target: AudioNode;
  reverbSend: GainNode | null = null;
  delaySend: GainNode | null = null;
  /** Parameters an automation lane drives right now: `apply` leaves them alone so a project edit cannot fight the curve. */
  readonly automated = new Set<AutoParam>();
  private lastApply: { ctx: BaseAudioContext; track: Track; gain: number; graph: MixGraph; bpm: number } | null = null;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.input = ctx.createGain();
    const afterDevices = ctx.createGain();
    this.post = afterDevices;
    this.mid = ctx.createGain();
    this.bay = new DeviceBay(ctx, this.input, afterDevices);
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    for (const f of [this.hp, this.lp]) {
      f.frequency.value = f === this.hp ? 10 : 22000;
      f.Q.value = 1;
    }
    this.dry = ctx.createGain();
    this.pre = ctx.createGain();
    this.pre.gain.value = 1;
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = driveCurve();
    this.wet = ctx.createGain();
    this.wet.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.pump = ctx.createGain();
    this.fader = ctx.createGain();
    this.router = ctx.createGain();
    this.target = out;

    afterDevices.connect(this.mid);
    this.mid.connect(this.dry);
    this.hp.connect(this.lp);
    this.lp.connect(this.mid);
    this.pre.connect(this.shaper);
    this.shaper.connect(this.wet);
    this.dry.connect(this.pan);
    this.wet.connect(this.pan);
    this.pan.connect(this.pump);
    this.pump.connect(this.fader);
    this.fader.connect(this.router);
    this.router.connect(out);
  }

  /** Put the DJ filter and the drive path into the signal only when they are used (or automated). */
  private routeStrip(filter: boolean, drive: boolean) {
    if (filter !== this.filterOn) {
      this.filterOn = filter;
      this.post.disconnect(filter ? this.mid : this.hp);
      this.post.connect(filter ? this.hp : this.mid);
    }
    if (drive !== this.driveOn) {
      this.driveOn = drive;
      if (drive) this.mid.connect(this.pre);
      else this.mid.disconnect(this.pre);
    }
  }

  /** Play into `to` instead (a group track's input, or the master bus again). Only the router moves: sends and meter stay on the fader. */
  route(to: AudioNode) {
    if (to === this.target) return;
    this.router.disconnect();
    this.router.connect(to);
    this.target = to;
  }

  /** Move every parameter to the track's settings: glide while playing (`smooth`), jump when rendering. */
  apply(ctx: BaseAudioContext, track: Track, gain: number, graph: MixGraph, smooth: boolean, bpm: number) {
    this.lastApply = { ctx, track, gain, graph, bpm };
    this.bay.sync(track.devices, bpm, smooth);
    const fx = trackFx(track.fx);
    const auto = this.automated;
    const { lowpass, highpass } = djFilter(fx.filter);
    const drive = driveGains(fx.drive);
    const set = (param: { setTargetAtTime: (v: number, t: number, c: number) => unknown; setValueAtTime: (v: number, t: number) => unknown }, v: number) =>
      smooth ? param.setTargetAtTime(v, ctx.currentTime, 0.015) : param.setValueAtTime(v, 0);
    this.routeStrip(highpass > 10.5 || lowpass < 21999 || auto.has('filter'), fx.drive > 0 || auto.has('drive'));
    // Oversampling costs CPU: only while the distortion is on.
    if (!auto.has('drive')) oversample(this.shaper, fx.drive > 0 ? '4x' : 'none');
    if (!auto.has('filter')) {
      set(this.lp.frequency, lowpass);
      set(this.hp.frequency, highpass);
    }
    if (!auto.has('drive')) {
      set(this.dry.gain, drive.dry);
      set(this.pre.gain, drive.pre);
      set(this.wet.gain, drive.wet);
    }
    if (!auto.has('pan')) set(this.pan.pan, Math.max(-1, Math.min(1, fx.pan)));
    if (!auto.has('volume')) set(this.fader.gain, gain);
    // Sends exist only once a track uses them, so projects without effects carry no reverb at all.
    if (fx.reverb > 0 || this.reverbSend || auto.has('reverb')) {
      this.reverbSend ??= graph.connectSend(this.fader, 'reverb');
      if (!auto.has('reverb')) set(this.reverbSend.gain, fx.reverb);
    }
    if (fx.delay > 0 || this.delaySend || auto.has('delay')) {
      this.delaySend ??= graph.connectSend(this.fader, 'delay');
      if (!auto.has('delay')) set(this.delaySend.gain, fx.delay);
    }
  }

  /** One automation event for `param` at context time `t`: a jump (`set`) or a linear ramp ending there. */
  automate(param: AutoParam, value: number, t: number, kind: 'set' | 'ramp', gain: (v: number) => number, graph: MixGraph) {
    this.automated.add(param);
    const to = (p: { setValueAtTime: (v: number, t: number) => unknown; linearRampToValueAtTime: (v: number, t: number) => unknown }, v: number) =>
      kind === 'set' ? p.setValueAtTime(v, t) : p.linearRampToValueAtTime(v, t);
    switch (param) {
      case 'filter': {
        this.routeStrip(true, this.driveOn);
        const f = djFilter(value);
        to(this.lp.frequency, f.lowpass);
        to(this.hp.frequency, f.highpass);
        break;
      }
      case 'drive': {
        this.routeStrip(this.filterOn, true);
        const d = driveGains(value);
        oversample(this.shaper, '4x');
        to(this.dry.gain, d.dry);
        to(this.pre.gain, d.pre);
        to(this.wet.gain, d.wet);
        break;
      }
      case 'pan':
        to(this.pan.pan, Math.max(-1, Math.min(1, value)));
        break;
      case 'volume':
        to(this.fader.gain, gain(value));
        break;
      case 'reverb':
        this.reverbSend ??= graph.connectSend(this.fader, 'reverb');
        to(this.reverbSend.gain, value);
        break;
      case 'delay':
        this.delaySend ??= graph.connectSend(this.fader, 'delay');
        to(this.delaySend.gain, value);
        break;
    }
  }

  /** Drop every automation event and go back to the track's own settings. */
  /** Automation of device knobs: one update of the device at context time `at` with the automated values on top. */
  automateDevice(device: Device, override: Record<string, number>, bpm: number, at: number, ramp: boolean) {
    this.bay.slot(device.id)?.automate(device, override, bpm, at, ramp);
  }

  /** Tempo-synced devices of this track (Kickstart, ShaperBox) for one window. */
  scheduleRhythm(track: Track, env: RhythmEnv) {
    this.bay.scheduleRhythm(track.devices, env);
  }

  resetRhythm() {
    this.bay.resetRhythm();
  }

  probe(deviceId: string) {
    return this.bay.probe(deviceId);
  }

  resetAutomation() {
    if (this.lastApply) this.bay.resetAutomation(this.lastApply.track.devices, this.lastApply.bpm);
    if (!this.automated.size) return;
    const params: { cancelScheduledValues: (t: number) => unknown }[] = [this.lp.frequency, this.hp.frequency, this.dry.gain, this.pre.gain, this.wet.gain, this.pan.pan, this.fader.gain];
    if (this.reverbSend) params.push(this.reverbSend.gain);
    if (this.delaySend) params.push(this.delaySend.gain);
    for (const p of params) p.cancelScheduledValues(0);
    this.automated.clear();
    if (this.lastApply) {
      const { ctx, track, gain, graph, bpm } = this.lastApply;
      this.apply(ctx, track, gain, graph, true, bpm);
    }
  }
}

/**
 * The mixing graph of one context (the live one or an offline render): a strip per track and
 * shared reverb and delay returns, all summed into `out`.
 */
export class MixGraph {
  private chains = new Map<string, TrackChain>();
  private reverbIn: GainNode | null = null;
  private delayIn: GainNode | null = null;
  private delay: DelayNode | null = null;
  /** The master bus: every track and return goes into `bus`, through the master devices, into `master` (the limiter). */
  private bus: GainNode;
  private masterBay: DeviceBay;
  private meters = new Map<string, AnalyserNode>();
  private out: AudioNode;

  constructor(
    private ctx: BaseAudioContext,
    master: AudioNode,
  ) {
    this.bus = ctx.createGain();
    this.masterBay = new DeviceBay(ctx, this.bus, master);
    this.out = this.bus;
  }

  /** The analysers of a Meter device on any track or the master. */
  probe(deviceId: string): MeterProbe | undefined {
    for (const c of this.chains.values()) {
      const p = c.probe(deviceId);
      if (p) return p;
    }
    return this.masterBay.probe(deviceId);
  }

  /** A level probe on a track's output (after its fader), made on first use; live context only. */
  meter(trackId: string): AnalyserNode | null {
    const chain = this.chains.get(trackId);
    if (!chain) return null;
    let m = this.meters.get(trackId);
    if (!m) {
      m = this.ctx.createAnalyser();
      m.fftSize = 512;
      chain.fader.connect(m);
      keepPulled(this.ctx, m);
      this.meters.set(trackId, m);
    }
    return m;
  }

  /** Where a track's voices connect. */
  input(track: Track): AudioNode {
    return this.chain(track).input;
  }

  private chain(track: Track): TrackChain {
    let c = this.chains.get(track.id);
    if (!c) {
      c = new TrackChain(this.ctx, this.out);
      this.chains.set(track.id, c);
    }
    return c;
  }

  /** Volumes, mute/solo, effects and the delay time. Safe to call on every project change. */
  apply(project: Project, smooth = true) {
    const gains = audibleGains(project);
    for (const t of project.tracks) this.chain(t).apply(this.ctx, t, gains.get(t.id) ?? t.volume, this, smooth, project.bpm);
    // Tracks in a group play through the group's strip; everything else (and a group whose track is gone) into the master bus.
    for (const t of project.tracks) {
      const group = groupOf(project, t);
      this.chain(t).route(group ? this.chain(group).input : this.out);
    }
    this.masterBay.sync(project.master?.devices, project.bpm, smooth);
    if (this.delay) {
      const seconds = delaySeconds(project.bpm);
      if (smooth) this.delay.delayTime.setTargetAtTime(seconds, this.ctx.currentTime, 0.05);
      else this.delay.delayTime.setValueAtTime(seconds, 0);
    }
  }

  /**
   * Pump automation for the beats in [fromBar, toBar) of a window starting at context time `time`.
   * Beats already in the past (a late window) are skipped.
   */
  schedulePump(project: Project, time: number, fromBar: number, toBar: number, automation = true) {
    if (automation) this.scheduleAutomation(project, time, fromBar, toBar);
    const env = { bpm: project.bpm, time, fromBar, toBar };
    for (const t of project.tracks) if (t.devices?.some((d) => d.type === 'kickstart' || d.type === 'shaper')) this.chain(t).scheduleRhythm(t, env);
    this.masterBay.scheduleRhythm(project.master?.devices, env);
    const pumped = project.tracks.filter((t) => trackFx(t.fx).pump > 0);
    if (!pumped.length) return;
    const spb = secondsPerBar(project.bpm);
    const beat = spb / 4;
    for (const t of pumped) {
      const g = this.chain(t).pump.gain;
      for (const bar of pumpHits(project, t.fx?.pumpFrom, fromBar, toBar)) {
        const when = time + (bar - fromBar) * spb;
        if (when < this.ctx.currentTime) continue;
        for (const e of pumpEvents(when, trackFx(t.fx).pump, beat)) {
          if (e.kind === 'set') g.setValueAtTime(e.v, e.t);
          else if (e.kind === 'ramp') g.linearRampToValueAtTime(e.v, e.t);
          else g.setTargetAtTime(e.v, e.t, e.tau);
        }
      }
    }
  }

  /**
   * The automation lanes over [fromBar, toBar) of a window starting at context time `time`: the curve sampled every
   * 1/16 bar, a jump to the first value and linear ramps after it. Samples already in the past just land immediately.
   */
  scheduleAutomation(project: Project, time: number, fromBar: number, toBar: number) {
    const gains = audibleGains(project);
    const spb = secondsPerBar(project.bpm);
    for (const t of project.tracks) {
      const chain = t.automation?.some((l) => l.points.length) ? this.chain(t) : null;
      if (!chain) continue;
      // Device knobs: all lanes of one device go out as one update per moment, or they would overwrite each other.
      const byDevice = new Map<string, { key: string; points: { bar: number; value: number }[] }[]>();
      for (const lane of t.automation!) {
        const dev = parseDeviceParam(lane.param);
        if (dev && lane.points.length) byDevice.set(dev.deviceId, [...(byDevice.get(dev.deviceId) ?? []), { key: dev.key, points: lane.points }]);
      }
      for (const [deviceId, lanes] of byDevice) {
        const device = t.devices?.find((d) => d.id === deviceId);
        if (!device) continue;
        const bars = [...new Set(lanes.flatMap((l) => sampleLane(l.points, fromBar, toBar).map((p) => p.bar)))].sort((a, b) => a - b);
        bars.forEach((bar, i) => {
          const override = Object.fromEntries(lanes.map((l) => [l.key, knobValue(device, l.key, laneValue(l.points, bar)!)]));
          chain.automateDevice(device, override, project.bpm, time + (bar - fromBar) * spb, i > 0);
        });
      }
      for (const lane of t.automation!) {
        if (parseDeviceParam(lane.param)) continue;
        const samples = sampleLane(lane.points, fromBar, toBar);
        samples.forEach((p, i) => chain.automate(lane.param, p.value, time + (p.bar - fromBar) * spb, i === 0 ? 'set' : 'ramp', (v) => ((gains.get(t.id) ?? 0) === 0 ? 0 : t.volume * v), this));
      }
    }
  }

  /** Drop all pump and automation events (transport stopped or rescheduled). */
  resetPump() {
    for (const c of this.chains.values()) c.resetAutomation();
    for (const c of this.chains.values()) c.resetRhythm();
    this.masterBay.resetRhythm();
    const now = this.ctx.currentTime;
    for (const c of this.chains.values()) {
      c.pump.gain.cancelScheduledValues(0);
      c.pump.gain.setValueAtTime(1, now);
    }
  }

  /** A send gain from `from` into the reverb or delay return (built on first use). */
  connectSend(from: AudioNode, to: 'reverb' | 'delay'): GainNode {
    const send = this.ctx.createGain();
    send.gain.value = 0;
    from.connect(send);
    send.connect(to === 'reverb' ? this.reverbReturn() : this.delayReturn());
    return send;
  }

  private reverbReturn(): GainNode {
    if (!this.reverbIn) {
      const ctx = this.ctx;
      this.reverbIn = ctx.createGain();
      const [l, r] = reverbImpulse(ctx.sampleRate);
      const ir = ctx.createBuffer(2, l.length, ctx.sampleRate);
      ir.copyToChannel(l, 0);
      ir.copyToChannel(r, 1);
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      // Keep the rumble clean: no sub in the reverb.
      const lowCut = ctx.createBiquadFilter();
      lowCut.type = 'highpass';
      lowCut.frequency.value = 120;
      // The normalized impulse comes back quiet: lift the return so a full send sounds properly wet.
      const level = ctx.createGain();
      level.gain.value = 1.6;
      this.reverbIn.connect(lowCut);
      lowCut.connect(conv);
      conv.connect(level);
      level.connect(this.out);
    }
    return this.reverbIn;
  }

  private delayReturn(): GainNode {
    if (!this.delayIn) {
      const ctx = this.ctx;
      this.delayIn = ctx.createGain();
      this.delay = ctx.createDelay(2);
      this.delay.delayTime.value = delaySeconds(120);
      const tone = ctx.createBiquadFilter();
      tone.type = 'bandpass';
      tone.frequency.value = 1800;
      tone.Q.value = 0.5;
      const feedback = ctx.createGain();
      feedback.gain.value = DELAY_FEEDBACK;
      this.delayIn.connect(this.delay);
      this.delay.connect(tone);
      tone.connect(feedback);
      feedback.connect(this.delay);
      tone.connect(this.out);
    }
    return this.delayIn;
  }
}
