import type {
  AudioCategory,
  EngineAudioParams,
  IAudioSystem,
  RadioStationSpec,
  SpatialSoundDescriptor,
} from '../core/contracts/audio.js';
import type { RadioStationId, SoundHandle, Vec3, WeatherType } from '../core/contracts/types.js';
import type { DistrictId } from '../core/contracts/world.js';
import { AmbienceController } from './ambience.js';
import { ProceduralEngineSynth } from './engine-synth.js';
import { CarRadioPlayer, VICE_RADIO_STATIONS } from './radio-stations.js';
import { SpatialSfxManager } from './spatial-fx.js';

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function createWhiteNoiseBuffer(ctx: AudioContext, durationSec = 2.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const channel = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    channel[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

/**
 * Spatial 3D Web Audio subsystem implementing IAudioSystem.
 * Gracefully degrades to a silent no-op in headless/Node environments where AudioContext is absent.
 */
export class AudioSystem implements IAudioSystem {
  public readonly name = 'AudioSystem';

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private categoryGains: Partial<Record<AudioCategory, GainNode>> = {};
  private noiseBuffer: AudioBuffer | null = null;
  private graphAttached = false;
  private unlocked = false;

  private readonly volumes: Record<AudioCategory, number> = {
    master: 0.85,
    sfx: 0.9,
    vehicle_engine: 0.75,
    radio: 0.7,
    ambience: 0.65,
    ui: 0.8,
  };

  private readonly radio = new CarRadioPlayer();
  private readonly engineSynth = new ProceduralEngineSynth();
  private readonly ambience = new AmbienceController();
  private readonly spatialFx = new SpatialSfxManager();

  private lastDistrict: DistrictId = 'vice_strip';
  private lastWeather: WeatherType = 'clear';
  private lastInterior = false;
  private lastInVehicle = false;
  private lastEngineParams: EngineAudioParams | null = null;

  public get isUnlocked(): boolean {
    return this.unlocked;
  }

  public get activeRadioStation(): RadioStationId {
    return this.radio.getStation();
  }

  public async init(): Promise<void> {
    this.ensureContextCreated();
    if (this.ctx && this.ctx.state === 'running') {
      this.unlocked = true;
    }
  }

  public async unlockAudioContext(): Promise<void> {
    this.ensureContextCreated();
    if (!this.ctx) {
      return;
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }

    // Play a 1-sample silent buffer to satisfy strict browser autoplay policies
    try {
      const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context cannot start yet
    }

    this.unlocked = this.ctx.state === 'running';
    if (this.unlocked) {
      this.ambience.update(this.lastDistrict, this.lastWeather, this.lastInterior);
      this.engineSynth.update(this.lastInVehicle, this.lastEngineParams);
    }
  }

  public setCategoryVolume(category: AudioCategory, volume01: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(volume01) ? volume01 : 0));
    this.volumes[category] = clamped;

    if (!this.ctx) return;
    const node = this.categoryGains[category];
    if (node) {
      node.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.03);
    }
  }

  public getCategoryVolume(category: AudioCategory): number {
    return this.volumes[category];
  }

  public updateListener(position: Vec3, forward: Vec3, up: Vec3, velocity: Vec3): void {
    this.spatialFx.setListenerKinematics(position, velocity);
    if (!this.ctx) return;

    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;

    if ('positionX' in listener && listener.positionX) {
      listener.positionX.setValueAtTime(position.x, now);
      listener.positionY.setValueAtTime(position.y, now);
      listener.positionZ.setValueAtTime(position.z, now);
      listener.forwardX.setValueAtTime(forward.x, now);
      listener.forwardY.setValueAtTime(forward.y, now);
      listener.forwardZ.setValueAtTime(forward.z, now);
      listener.upX.setValueAtTime(up.x, now);
      listener.upY.setValueAtTime(up.y, now);
      listener.upZ.setValueAtTime(up.z, now);
    } else {
      const legacy = listener as unknown as {
        setPosition?: (x: number, y: number, z: number) => void;
        setOrientation?: (
          fx: number,
          fy: number,
          fz: number,
          ux: number,
          uy: number,
          uz: number
        ) => void;
      };
      legacy.setPosition?.(position.x, position.y, position.z);
      legacy.setOrientation?.(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  public updateAmbience(
    district: DistrictId,
    weather: WeatherType,
    isInsideInterior: boolean
  ): void {
    this.lastDistrict = district;
    this.lastWeather = weather;
    this.lastInterior = isInsideInterior;
    this.ambience.update(district, weather, isInsideInterior);
  }

  public updatePlayerVehicleAudio(inVehicle: boolean, params: EngineAudioParams | null): void {
    this.lastInVehicle = inVehicle;
    this.lastEngineParams = params;
    this.engineSynth.update(inVehicle, params);
    this.radio.setInVehicle(inVehicle);
  }

  public playSpatialSound(descriptor: SpatialSoundDescriptor): SoundHandle {
    return this.spatialFx.playSpatial(descriptor);
  }

  public updateSpatialSound(handle: SoundHandle, position: Vec3, velocity?: Vec3): void {
    this.spatialFx.updateSpatial(handle, position, velocity);
  }

  public stopSound(handle: SoundHandle): void {
    this.spatialFx.stop(handle);
  }

  public getRadioStations(): readonly RadioStationSpec[] {
    return VICE_RADIO_STATIONS;
  }

  public setRadioStation(stationId: RadioStationId): void {
    this.radio.setStation(stationId);
  }

  public playUiClick(kind: 'confirm' | 'hover' | 'wheel_tick' | 'error' = 'confirm'): void {
    this.spatialFx.playUiClick(kind);
  }

  public playCarHorn(): void {
    this.spatialFx.playCarHorn();
  }

  public playNitroWhoosh(): void {
    this.spatialFx.playNitroWhoosh();
  }

  public playCashChime(): void {
    this.spatialFx.playCashChime();
  }

  public playFanfare(kind: 'mission' | 'stunt'): void {
    this.spatialFx.playFanfare(kind);
  }

  public playPhoneBeep(): void {
    this.spatialFx.playPhoneBeep();
  }

  public playCheckpointChime(): void {
    this.spatialFx.playCheckpointChime();
  }

  public playCollectibleChime(): void {
    this.spatialFx.playCollectibleChime();
  }

  public fixedUpdate(_fixedDt: number): void {
    if (!this.ctx || !this.unlocked) return;
    this.radio.tick();
    this.spatialFx.tickDoppler();
  }

  public update(_frameDt: number, _alpha: number): void {
    if (this.ctx && this.ctx.state === 'running' && !this.unlocked) {
      this.unlocked = true;
    }
  }

  public dispose(): void {
    this.spatialFx.dispose();
    this.radio.dispose();
    this.engineSynth.dispose();
    this.ambience.dispose();

    for (const key of Object.keys(this.categoryGains) as AudioCategory[]) {
      this.categoryGains[key]?.disconnect();
    }
    this.categoryGains = {};
    this.masterGain?.disconnect();
    this.masterGain = null;
    this.noiseBuffer = null;

    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }

    this.graphAttached = false;
    this.unlocked = false;
  }

  private ensureContextCreated(): void {
    if (this.ctx) return;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return;

    try {
      this.ctx = new Ctor();
      this.attachAudioGraph(this.ctx);
    } catch {
      this.ctx = null;
    }
  }

  private attachAudioGraph(ctx: AudioContext): void {
    if (this.graphAttached) return;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.volumes.master;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.15;

    this.masterGain.connect(limiter);
    limiter.connect(ctx.destination);

    const sfxGain = ctx.createGain();
    const engineGain = ctx.createGain();
    const radioGain = ctx.createGain();
    const ambienceGain = ctx.createGain();
    const uiGain = ctx.createGain();

    sfxGain.gain.value = this.volumes.sfx;
    engineGain.gain.value = this.volumes.vehicle_engine;
    radioGain.gain.value = this.volumes.radio;
    ambienceGain.gain.value = this.volumes.ambience;
    uiGain.gain.value = this.volumes.ui;

    sfxGain.connect(this.masterGain);
    engineGain.connect(this.masterGain);
    radioGain.connect(this.masterGain);
    ambienceGain.connect(this.masterGain);
    uiGain.connect(this.masterGain);

    this.categoryGains = {
      master: this.masterGain,
      sfx: sfxGain,
      vehicle_engine: engineGain,
      radio: radioGain,
      ambience: ambienceGain,
      ui: uiGain,
    };

    this.noiseBuffer = createWhiteNoiseBuffer(ctx, 2.0);

    this.engineSynth.attach(ctx, engineGain, this.noiseBuffer);
    this.ambience.attach(ctx, ambienceGain, this.noiseBuffer);
    this.radio.attach(ctx, radioGain, this.noiseBuffer);
    this.spatialFx.attach(ctx, this.noiseBuffer, {
      master: this.masterGain,
      sfx: sfxGain,
      vehicle_engine: engineGain,
      radio: radioGain,
      ambience: ambienceGain,
      ui: uiGain,
    });

    this.graphAttached = true;
  }
}
