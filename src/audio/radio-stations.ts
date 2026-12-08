import type { RadioStationSpec } from '../core/contracts/audio.js';
import type { RadioStationId } from '../core/contracts/types.js';

export const VICE_RADIO_STATIONS: readonly RadioStationSpec[] = [
  {
    id: 'vice_synthwave',
    displayName: 'Flashback 86 FM',
    frequencyFm: '86.4 FM',
    genre: 'Vice Synthwave / Outrun',
    streamTrackUrls: ['/assets/audio/radio/vice_synthwave_01.ogg'],
    proceduralPreset: {
      bpm: 112,
      baseFrequencyHz: 110, // A2
      scaleSemitones: [0, 3, 7, 10, 12, 15, 7, 3],
      mood: 'synthwave',
    },
  },
  {
    id: 'leonida_hiphop',
    displayName: 'Leonida 101.7',
    frequencyFm: '101.7 FM',
    genre: 'Southern Trap & Hip-Hop',
    streamTrackUrls: ['/assets/audio/radio/leonida_hiphop_01.ogg'],
    proceduralPreset: {
      bpm: 92,
      baseFrequencyHz: 73.42, // D2
      scaleSemitones: [0, 0, 3, 5, 0, 7, 6, 3],
      mood: 'hiphop',
    },
  },
  {
    id: 'ocean_reggaeton',
    displayName: 'Sol 94.9 Ocean',
    frequencyFm: '94.9 FM',
    genre: 'Latin Urban & Reggaeton',
    streamTrackUrls: ['/assets/audio/radio/ocean_reggaeton_01.ogg'],
    proceduralPreset: {
      bpm: 98,
      baseFrequencyHz: 98.0, // G2
      scaleSemitones: [0, 4, 7, 11, 7, 4, 5, 7],
      mood: 'reggaeton',
    },
  },
  {
    id: 'vice_talk',
    displayName: 'VCPR Talk Radio',
    frequencyFm: '88.1 FM',
    genre: 'Late-Night Vice Talk',
    streamTrackUrls: ['/assets/audio/radio/vice_talk_01.ogg'],
    proceduralPreset: {
      bpm: 120,
      baseFrequencyHz: 146.83, // D3
      scaleSemitones: [0, 2, 5, 3, 7, 5, 2, 0],
      mood: 'talk',
    },
  },
] as const;

function semitoneToHz(baseHz: number, semitones: number): number {
  return baseHz * Math.pow(2, semitones / 12);
}

let cachedManifestAudioUrlsPromise: Promise<ReadonlySet<string>> | null = null;

function getManifestAudioUrls(): Promise<ReadonlySet<string>> {
  if (cachedManifestAudioUrlsPromise) {
    return cachedManifestAudioUrlsPromise;
  }
  if (typeof fetch !== 'function') {
    cachedManifestAudioUrlsPromise = Promise.resolve(new Set<string>());
    return cachedManifestAudioUrlsPromise;
  }

  cachedManifestAudioUrlsPromise = fetch('/assets/manifest.json')
    .then(async (res) => {
      if (!res.ok) return new Set<string>();
      const raw: unknown = await res.json();
      const entries = Array.isArray(raw)
        ? raw
        : typeof raw === 'object' &&
            raw !== null &&
            Array.isArray((raw as { assets?: unknown }).assets)
          ? (raw as { assets: unknown[] }).assets
          : [];
      const urls = new Set<string>();
      for (const item of entries) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { url?: unknown }).url === 'string' &&
          (item as { available?: unknown }).available !== false
        ) {
          urls.add((item as { url: string }).url);
        }
      }
      return urls;
    })
    .catch(() => new Set<string>());

  return cachedManifestAudioUrlsPromise;
}

/**
 * Dual-mode Car Radio player:
 * Attempts to stream `.ogg` tracks via HTMLAudioElement routed into Web Audio,
 * and seamlessly falls back to a procedural Web Audio groove/talk synthesizer
 * when `.ogg` streams are absent, fail to load, or fail autoplay decoding.
 */
export class CarRadioPlayer {
  private ctx: AudioContext | null = null;
  private outputNode: AudioNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeStation: RadioStationId = 'off';
  private inVehicle = false;
  private isPlaying = false;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private streamGain: GainNode | null = null;
  private proceduralGain: GainNode | null = null;
  private streamReady = false;
  private streamFailed = false;

  private stepIndex = 0;
  private nextStepTime = 0;
  private readonly lookaheadSec = 0.12;

  public attach(ctx: AudioContext, outputNode: AudioNode, noiseBuffer: AudioBuffer | null): void {
    this.ctx = ctx;
    this.outputNode = outputNode;
    this.noiseBuffer = noiseBuffer;

    this.streamGain = ctx.createGain();
    this.streamGain.gain.value = 0;
    this.streamGain.connect(outputNode);

    this.proceduralGain = ctx.createGain();
    this.proceduralGain.gain.value = 0;
    this.proceduralGain.connect(outputNode);

    this.syncPlaybackState();
  }

  public setInVehicle(inVehicle: boolean): void {
    if (this.inVehicle === inVehicle) return;
    this.inVehicle = inVehicle;
    this.syncPlaybackState();
  }

  public setStation(stationId: RadioStationId): void {
    if (this.activeStation === stationId) return;
    this.activeStation = stationId;
    this.stepIndex = 0;
    this.streamReady = false;
    this.streamFailed = false;

    if (stationId !== 'off' && this.inVehicle) {
      this.playTuningStatic();
    }

    void this.loadStreamForStation(stationId);
    this.syncPlaybackState();
  }

  public getStation(): RadioStationId {
    return this.activeStation;
  }

  public tick(): void {
    if (!this.ctx || !this.isPlaying || !this.proceduralGain) return;
    if (this.streamReady && !this.streamFailed) return;

    const spec = this.findStationSpec(this.activeStation);
    if (!spec) return;

    const now = this.ctx.currentTime;
    if (this.nextStepTime < now) {
      this.nextStepTime = now + 0.02;
    }

    const sixteenthSec = 60 / spec.proceduralPreset.bpm / 4;
    while (this.nextStepTime < now + this.lookaheadSec) {
      this.scheduleStep(spec, this.stepIndex, this.nextStepTime, sixteenthSec);
      this.nextStepTime += sixteenthSec;
      this.stepIndex = (this.stepIndex + 1) % 16;
    }
  }

  public dispose(): void {
    this.teardownAudioElement();
    this.streamGain?.disconnect();
    this.proceduralGain?.disconnect();
    this.streamGain = null;
    this.proceduralGain = null;
    this.ctx = null;
    this.outputNode = null;
    this.noiseBuffer = null;
    this.isPlaying = false;
  }

  private findStationSpec(stationId: RadioStationId): RadioStationSpec | undefined {
    return VICE_RADIO_STATIONS.find((s) => s.id === stationId);
  }

  private syncPlaybackState(): void {
    const shouldPlay = this.inVehicle && this.activeStation !== 'off';
    this.isPlaying = shouldPlay;

    if (!this.ctx || !this.streamGain || !this.proceduralGain) return;
    const now = this.ctx.currentTime;

    if (!shouldPlay) {
      this.streamGain.gain.setTargetAtTime(0, now, 0.05);
      this.proceduralGain.gain.setTargetAtTime(0, now, 0.05);
      if (this.audioEl && !this.audioEl.paused) {
        this.audioEl.pause();
      }
      return;
    }

    this.nextStepTime = now + 0.03;

    if (this.streamReady && !this.streamFailed && this.audioEl) {
      this.streamGain.gain.setTargetAtTime(0.85, now, 0.08);
      this.proceduralGain.gain.setTargetAtTime(0, now, 0.08);
      void this.audioEl.play().catch(() => {
        this.streamFailed = true;
        this.syncPlaybackState();
      });
    } else {
      this.streamGain.gain.setTargetAtTime(0, now, 0.05);
      this.proceduralGain.gain.setTargetAtTime(0.6, now, 0.08);
    }
  }

  private async loadStreamForStation(stationId: RadioStationId): Promise<void> {
    this.teardownAudioElement();
    if (stationId === 'off' || typeof Audio === 'undefined' || !this.ctx || !this.streamGain) {
      return;
    }

    const spec = this.findStationSpec(stationId);
    const url = spec?.streamTrackUrls[0];
    if (!url) {
      this.streamFailed = true;
      return;
    }

    const manifestUrls = await getManifestAudioUrls();
    if (this.activeStation !== stationId || !this.ctx || !this.streamGain) {
      return;
    }

    if (!manifestUrls.has(url)) {
      this.streamReady = false;
      this.streamFailed = true;
      this.syncPlaybackState();
      return;
    }

    try {
      const el = new Audio();
      el.crossOrigin = 'anonymous';
      el.loop = true;
      el.preload = 'none';
      el.src = url;

      el.addEventListener('canplay', () => {
        if (this.activeStation !== stationId) return;
        this.streamReady = true;
        this.streamFailed = false;
        this.syncPlaybackState();
      });

      el.addEventListener('error', () => {
        if (this.activeStation !== stationId) return;
        this.streamReady = false;
        this.streamFailed = true;
        this.syncPlaybackState();
      });

      this.mediaSource = this.ctx.createMediaElementSource(el);
      this.mediaSource.connect(this.streamGain);
      this.audioEl = el;
      if (this.inVehicle) {
        el.load();
      }
    } catch {
      this.streamFailed = true;
      this.streamReady = false;
      this.syncPlaybackState();
    }
  }

  private teardownAudioElement(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
      this.audioEl = null;
    }
    if (this.mediaSource) {
      this.mediaSource.disconnect();
      this.mediaSource = null;
    }
  }

  private playTuningStatic(): void {
    if (!this.ctx || !this.outputNode || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900, now);
    bp.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.outputNode);
    src.start(now);
    src.stop(now + 0.15);
  }

  private scheduleStep(
    spec: RadioStationSpec,
    step: number,
    time: number,
    stepSec: number
  ): void {
    if (!this.ctx || !this.proceduralGain) return;
    const { mood, baseFrequencyHz, scaleSemitones } = spec.proceduralPreset;
    const noteSemitone = scaleSemitones[step % scaleSemitones.length] ?? 0;

    if (mood === 'synthwave') {
      // Driving 8th-note neon bassline + 4-on-floor kick + gated snare on 4/12
      if (step % 2 === 0) {
        this.triggerTone(
          semitoneToHz(baseFrequencyHz, noteSemitone),
          'sawtooth',
          time,
          stepSec * 1.4,
          0.22,
          950
        );
      }
      if (step % 4 === 0) {
        this.triggerKick(time, 115, 0.34);
      }
      if (step === 4 || step === 12) {
        this.triggerSnare(time, 0.18, 1800);
      }
      if (step % 4 === 2) {
        this.triggerTone(
          semitoneToHz(baseFrequencyHz * 4, noteSemitone),
          'triangle',
          time,
          stepSec * 1.8,
          0.11,
          2800
        );
      }
      return;
    }

    if (mood === 'hiphop') {
      // 808 sub bass + syncopated kick/snare + crisp trap hats
      if (step === 0 || step === 6 || step === 10) {
        this.triggerKick(time, 85, 0.42);
        this.triggerTone(
          semitoneToHz(baseFrequencyHz, noteSemitone),
          'sine',
          time,
          stepSec * 3.5,
          0.32,
          320
        );
      }
      if (step === 4 || step === 12) {
        this.triggerSnare(time, 0.22, 2400);
      }
      if (step % 2 === 1 || step === 14) {
        this.triggerHiHat(time, 0.08);
      }
      if (step === 2 || step === 9) {
        this.triggerTone(
          semitoneToHz(baseFrequencyHz * 4, noteSemitone),
          'triangle',
          time,
          stepSec * 2.2,
          0.09,
          1600
        );
      }
      return;
    }

    if (mood === 'reggaeton') {
      // Classic Dembow: kick on 0,4,8,12; snare syncopation on 3,6,11,14
      if (step % 4 === 0) {
        this.triggerKick(time, 105, 0.36);
      }
      if (step === 3 || step === 6 || step === 11 || step === 14) {
        this.triggerSnare(time, 0.2, 1600);
      }
      if (step % 3 === 0) {
        this.triggerTone(
          semitoneToHz(baseFrequencyHz * 2, noteSemitone),
          'triangle',
          time,
          stepSec * 1.5,
          0.17,
          2200
        );
      }
      return;
    }

    // 'talk': VCPR late-night radio jingle cadence + modulated formant speech bursts
    if (step === 0) {
      this.triggerTone(
        semitoneToHz(baseFrequencyHz, noteSemitone),
        'sine',
        time,
        stepSec * 3,
        0.08,
        800
      );
    }
    if (step % 3 !== 2) {
      const formantHz = 130 + ((step * 37) % 110);
      this.triggerTone(formantHz, 'sawtooth', time, stepSec * 0.85, 0.08, 1100);
    }
  }

  private triggerTone(
    freqHz: number,
    type: OscillatorType,
    time: number,
    durationSec: number,
    peakGain: number,
    cutoffHz: number
  ): void {
    if (!this.ctx || !this.proceduralGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.proceduralGain);

    osc.start(time);
    osc.stop(time + durationSec + 0.02);
  }

  private triggerKick(time: number, startHz: number, peakGain: number): void {
    if (!this.ctx || !this.proceduralGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(36, time + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);

    osc.connect(gain);
    gain.connect(this.proceduralGain);

    osc.start(time);
    osc.stop(time + 0.19);
  }

  private triggerSnare(time: number, peakGain: number, centerHz: number): void {
    if (!this.ctx || !this.proceduralGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerHz, time);
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.proceduralGain);

    src.start(time);
    src.stop(time + 0.13);
  }

  private triggerHiHat(time: number, peakGain: number): void {
    if (!this.ctx || !this.proceduralGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6500, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.proceduralGain);

    src.start(time);
    src.stop(time + 0.05);
  }
}
