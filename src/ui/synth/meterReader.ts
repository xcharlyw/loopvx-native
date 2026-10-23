import { engine } from '../../audio/engine';
import { LoudnessMeter, bandShares, gainToDb, holdPeaks, logBands, meanSquare, peakOf, stereoMs } from '../../audio/meterMath';

/** What the Meter shows in one frame. Levels in dBFS / LUFS (-Infinity = silence). */
export interface MeterFrame {
  live: boolean;
  momentary: number;
  shortTerm: number;
  integrated: number;
  peakDb: number;
  /** Highest peak since the last reset (MiniMeters' "max"). */
  maxDb: number;
  rmsDb: number;
  bands: number[];
  hold: number[];
  /** The newest waveform column: its peak (linear) and its low / mid / high energy shares. */
  column: { peak: number; shares: [number, number, number] };
}

export const SPECTRUM_BANDS = 72;

/** Reads a Meter device's analysers in the live mix and keeps the running loudness, peak hold and maximum. */
export class MeterReader {
  private loudness = new LoudnessMeter();
  private time = new Float32Array(0);
  private weighted = new Float32Array(0);
  private freq = new Float32Array(0);
  private hold: number[] | null = null;
  private max = -Infinity;

  constructor(private deviceId: string) {}

  reset() {
    this.loudness.reset();
    this.max = -Infinity;
    this.hold = null;
  }

  /** One frame; `seconds` since the previous one. */
  read(seconds: number): MeterFrame {
    const probe = engine.meterProbe(this.deviceId);
    const silent: MeterFrame = { live: false, momentary: -Infinity, shortTerm: -Infinity, integrated: this.loudness.integrated, peakDb: -Infinity, maxDb: this.max, rmsDb: -Infinity, bands: [], hold: this.hold ?? [], column: { peak: 0, shares: [0, 0, 0] } };
    if (!probe) return silent;
    // Sized from what the analyser really fills (frequencyBinCount): unfilled entries would read as 0 dB / silence.
    const bins = probe.spectrum.frequencyBinCount;
    if (this.freq.length !== bins) {
      this.freq = new Float32Array(bins);
      this.time = new Float32Array(bins * 2);
    }
    if (this.weighted.length !== probe.weighted.frequencyBinCount * 2) this.weighted = new Float32Array(probe.weighted.frequencyBinCount * 2);
    probe.spectrum.getFloatTimeDomainData(this.time);
    probe.weighted.getFloatTimeDomainData(this.weighted);
    probe.spectrum.getFloatFrequencyData(this.freq);
    const peak = peakOf(this.time);
    // Paused or stopped: the analysers hold their last block; only count real audio so the integrated value stays honest.
    const playing = engine.playing || peak > 1e-5;
    if (playing) this.loudness.push(stereoMs(meanSquare(this.weighted)), Math.min(0.25, seconds));
    const peakDb = gainToDb(peak);
    if (playing) this.max = Math.max(this.max, peakDb);
    const bands = logBands(this.freq, probe.sampleRate, SPECTRUM_BANDS);
    this.hold = holdPeaks(this.hold, bands, seconds);
    return {
      live: playing,
      momentary: this.loudness.momentary,
      shortTerm: this.loudness.shortTerm,
      integrated: this.loudness.integrated,
      peakDb,
      maxDb: this.max,
      rmsDb: gainToDb(Math.sqrt(stereoMs(meanSquare(this.time)) / 2)),
      bands,
      hold: this.hold,
      column: { peak, shares: peak > 1e-4 ? bandShares(this.freq, probe.sampleRate) : [0, 0, 0] },
    };
  }
}

/** "-8.4" / "–" for silence. */
export const fmtDb = (v: number) => (Number.isFinite(v) && v > -99 ? v.toFixed(1) : '–');
