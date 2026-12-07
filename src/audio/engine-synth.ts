import type { EngineAudioParams } from '../core/contracts/audio.js';

function createSoftClipCurve(): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * 2.2);
  }
  return curve;
}

/**
 * Procedural RPM-linked vehicle engine synthesizer:
 * - Multi-harmonic oscillator stack (fundamental sawtooth, 2nd harmonic triangle, sub sine)
 * - Dynamic lowpass filter driven by RPM & throttle load
 * - Subtle soft-clip exhaust saturation
 * - Velocity- & drift-linked bandpass tire screech noise layer
 */
export class ProceduralEngineSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private oscFundamental: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechSource: AudioBufferSourceNode | null = null;
  private started = false;

  public attach(ctx: AudioContext, outputNode: AudioNode, noiseBuffer: AudioBuffer | null): void {
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 260;
    this.filter.Q.value = 2.2;

    const shaper = ctx.createWaveShaper();
    shaper.curve = createSoftClipCurve();
    shaper.oversample = '2x';

    this.oscFundamental = ctx.createOscillator();
    this.oscFundamental.type = 'sawtooth';
    this.oscFundamental.frequency.value = 45;

    this.oscHarmonic = ctx.createOscillator();
    this.oscHarmonic.type = 'triangle';
    this.oscHarmonic.frequency.value = 90;

    this.oscSub = ctx.createOscillator();
    this.oscSub.type = 'sine';
    this.oscSub.frequency.value = 22.5;

    const fundGain = ctx.createGain();
    fundGain.gain.value = 0.45;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;

    this.oscFundamental.connect(fundGain);
    this.oscHarmonic.connect(harmGain);
    this.oscSub.connect(subGain);

    fundGain.connect(shaper);
    harmGain.connect(shaper);
    subGain.connect(shaper);

    shaper.connect(this.filter);
    this.filter.connect(this.masterGain);
    this.masterGain.connect(outputNode);

    if (noiseBuffer) {
      this.screechSource = ctx.createBufferSource();
      this.screechSource.buffer = noiseBuffer;
      this.screechSource.loop = true;

      this.screechFilter = ctx.createBiquadFilter();
      this.screechFilter.type = 'bandpass';
      this.screechFilter.frequency.value = 1450;
      this.screechFilter.Q.value = 6.5;

      this.screechGain = ctx.createGain();
      this.screechGain.gain.value = 0;

      this.screechSource.connect(this.screechFilter);
      this.screechFilter.connect(this.screechGain);
      this.screechGain.connect(outputNode);
    }

    if (!this.started) {
      this.oscFundamental.start();
      this.oscHarmonic.start();
      this.oscSub.start();
      this.screechSource?.start();
      this.started = true;
    }
  }

  public update(inVehicle: boolean, params: EngineAudioParams | null): void {
    if (!this.ctx || !this.masterGain || !this.filter) return;
    if (!this.oscFundamental || !this.oscHarmonic || !this.oscSub) return;

    const now = this.ctx.currentTime;
    if (!inVehicle || !params) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.08);
      this.screechGain?.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const safeMaxRpm = Math.max(1000, params.maxRpm);
    const rpmNorm = Math.min(1.15, Math.max(0.08, params.rpm / safeMaxRpm));
    const throttle = Math.min(1, Math.max(0, params.throttle));

    // 4-stroke V8-style fundamental firing frequency (~32 Hz idle -> ~195 Hz redline)
    const fundamentalHz = 32 + rpmNorm * 165;
    this.oscFundamental.frequency.setTargetAtTime(fundamentalHz, now, 0.03);
    this.oscHarmonic.frequency.setTargetAtTime(fundamentalHz * 2.0, now, 0.03);
    this.oscSub.frequency.setTargetAtTime(fundamentalHz * 0.5, now, 0.03);

    // Filter opens wide with RPM & throttle load
    const cutoffHz = 180 + rpmNorm * 1450 + throttle * 950;
    this.filter.frequency.setTargetAtTime(cutoffHz, now, 0.04);

    // Gain rises smoothly with load and RPM
    const targetGain = 0.14 + throttle * 0.16 + rpmNorm * 0.14;
    this.masterGain.gain.setTargetAtTime(targetGain, now, 0.04);

    // Tire screech during drift at speed
    if (this.screechGain && this.screechFilter) {
      const speedFactor = Math.min(1, Math.max(0, params.speedKmh / 90));
      const screechLevel = params.isDrifting ? 0.08 + speedFactor * 0.22 : 0;
      const screechHz = 1250 + speedFactor * 650;
      this.screechFilter.frequency.setTargetAtTime(screechHz, now, 0.05);
      this.screechGain.gain.setTargetAtTime(screechLevel, now, 0.05);
    }
  }

  public dispose(): void {
    if (this.started) {
      try {
        this.oscFundamental?.stop();
        this.oscHarmonic?.stop();
        this.oscSub?.stop();
        this.screechSource?.stop();
      } catch {
        // Ignore already-stopped nodes during teardown
      }
    }
    this.oscFundamental?.disconnect();
    this.oscHarmonic?.disconnect();
    this.oscSub?.disconnect();
    this.screechSource?.disconnect();
    this.screechFilter?.disconnect();
    this.screechGain?.disconnect();
    this.filter?.disconnect();
    this.masterGain?.disconnect();

    this.oscFundamental = null;
    this.oscHarmonic = null;
    this.oscSub = null;
    this.screechSource = null;
    this.screechFilter = null;
    this.screechGain = null;
    this.filter = null;
    this.masterGain = null;
    this.ctx = null;
    this.started = false;
  }
}
