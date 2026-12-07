import type { WeatherType } from '../core/contracts/types.js';
import type { DistrictId } from '../core/contracts/world.js';

function buildInteriorImpulseResponse(ctx: AudioContext, durationSec = 1.4): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = (ch + 1) * 1337;
    for (let i = 0; i < length; i++) {
      // Deterministic pseudo-random LCG to avoid allocation / jitter
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      const decay = Math.pow(1 - i / length, 2.8);
      data[i] = white * decay * 0.45;
    }
  }
  return buffer;
}

/**
 * Dynamic Vice City ambience controller:
 * - Atlantic ocean surf swell (LFO-modulated lowpass noise)
 * - Urban Vice Strip / Downtown traffic & neon hum
 * - Tropical storm rain / wind layer
 * - Interior dampening (lowpass sweep + wet reverb send when inside)
 */
export class AmbienceController {
  private ctx: AudioContext | null = null;
  private oceanGain: GainNode | null = null;
  private cityGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private interiorLowpass: BiquadFilterNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;

  private oceanSource: AudioBufferSourceNode | null = null;
  private oceanLfo: OscillatorNode | null = null;
  private citySource: AudioBufferSourceNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private started = false;

  public attach(ctx: AudioContext, outputNode: AudioNode, noiseBuffer: AudioBuffer | null): void {
    this.ctx = ctx;

    this.interiorLowpass = ctx.createBiquadFilter();
    this.interiorLowpass.type = 'lowpass';
    this.interiorLowpass.frequency.value = 18000;
    this.interiorLowpass.Q.value = 0.7;

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 1.0;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0.0;

    this.convolver = ctx.createConvolver();
    this.convolver.buffer = buildInteriorImpulseResponse(ctx, 1.3);

    this.interiorLowpass.connect(this.dryGain);
    this.interiorLowpass.connect(this.convolver);
    this.convolver.connect(this.wetGain);

    this.dryGain.connect(outputNode);
    this.wetGain.connect(outputNode);

    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.value = 0.05;
    this.cityGain = ctx.createGain();
    this.cityGain.gain.value = 0.05;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.0;

    if (noiseBuffer) {
      // Ocean surf layer
      this.oceanSource = ctx.createBufferSource();
      this.oceanSource.buffer = noiseBuffer;
      this.oceanSource.loop = true;

      const oceanFilter = ctx.createBiquadFilter();
      oceanFilter.type = 'lowpass';
      oceanFilter.frequency.value = 420;
      oceanFilter.Q.value = 1.2;

      this.oceanLfo = ctx.createOscillator();
      this.oceanLfo.type = 'sine';
      this.oceanLfo.frequency.value = 0.16; // slow ~6.2s Atlantic swell

      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 240;
      this.oceanLfo.connect(lfoDepth);
      lfoDepth.connect(oceanFilter.frequency);

      this.oceanSource.connect(oceanFilter);
      oceanFilter.connect(this.oceanGain);
      this.oceanGain.connect(this.interiorLowpass);

      // City urban hum layer
      this.citySource = ctx.createBufferSource();
      this.citySource.buffer = noiseBuffer;
      this.citySource.loop = true;

      const cityFilter = ctx.createBiquadFilter();
      cityFilter.type = 'bandpass';
      cityFilter.frequency.value = 210;
      cityFilter.Q.value = 0.7;

      this.citySource.connect(cityFilter);
      cityFilter.connect(this.cityGain);
      this.cityGain.connect(this.interiorLowpass);

      // Tropical rain layer
      this.rainSource = ctx.createBufferSource();
      this.rainSource.buffer = noiseBuffer;
      this.rainSource.loop = true;

      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 2600;
      rainFilter.Q.value = 0.55;

      this.rainSource.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.interiorLowpass);

      this.oceanSource.start();
      this.oceanLfo.start();
      this.citySource.start();
      this.rainSource.start();
      this.started = true;
    }
  }

  public update(district: DistrictId, weather: WeatherType, isInsideInterior: boolean): void {
    if (
      !this.ctx ||
      !this.oceanGain ||
      !this.cityGain ||
      !this.rainGain ||
      !this.interiorLowpass ||
      !this.dryGain ||
      !this.wetGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;

    let oceanTarget = 0.04;
    let cityTarget = 0.08;
    switch (district) {
      case 'atlantic_ocean':
        oceanTarget = 0.34;
        cityTarget = 0.02;
        break;
      case 'ocean_beach':
        oceanTarget = 0.24;
        cityTarget = 0.08;
        break;
      case 'vice_strip':
        oceanTarget = 0.09;
        cityTarget = 0.18;
        break;
      case 'causeway_bridge':
        oceanTarget = 0.14;
        cityTarget = 0.14;
        break;
      case 'downtown_island':
        oceanTarget = 0.02;
        cityTarget = 0.22;
        break;
    }

    let rainTarget = 0.0;
    if (weather === 'storm_rain') {
      rainTarget = 0.32;
    } else if (weather === 'tropical_clouds') {
      rainTarget = 0.04;
    } else if (weather === 'neon_fog') {
      rainTarget = 0.02;
    }

    const interiorScale = isInsideInterior ? 0.38 : 1.0;
    this.oceanGain.gain.setTargetAtTime(oceanTarget * interiorScale, now, 0.25);
    this.cityGain.gain.setTargetAtTime(cityTarget * interiorScale, now, 0.25);
    this.rainGain.gain.setTargetAtTime(rainTarget * interiorScale, now, 0.25);

    this.interiorLowpass.frequency.setTargetAtTime(isInsideInterior ? 680 : 18000, now, 0.18);
    this.dryGain.gain.setTargetAtTime(isInsideInterior ? 0.65 : 1.0, now, 0.18);
    this.wetGain.gain.setTargetAtTime(isInsideInterior ? 0.48 : 0.0, now, 0.18);
  }

  public dispose(): void {
    if (this.started) {
      try {
        this.oceanSource?.stop();
        this.oceanLfo?.stop();
        this.citySource?.stop();
        this.rainSource?.stop();
      } catch {
        // Ignore already-stopped sources
      }
    }
    this.oceanSource?.disconnect();
    this.oceanLfo?.disconnect();
    this.citySource?.disconnect();
    this.rainSource?.disconnect();
    this.oceanGain?.disconnect();
    this.cityGain?.disconnect();
    this.rainGain?.disconnect();
    this.interiorLowpass?.disconnect();
    this.convolver?.disconnect();
    this.dryGain?.disconnect();
    this.wetGain?.disconnect();

    this.oceanSource = null;
    this.oceanLfo = null;
    this.citySource = null;
    this.rainSource = null;
    this.oceanGain = null;
    this.cityGain = null;
    this.rainGain = null;
    this.interiorLowpass = null;
    this.convolver = null;
    this.dryGain = null;
    this.wetGain = null;
    this.ctx = null;
    this.started = false;
  }
}
