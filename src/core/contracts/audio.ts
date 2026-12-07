/**
 * Spatial 3D Web Audio API contracts:
 * Procedural RPM-linked engine synthesizer, Doppler police sirens,
 * ocean/city ambience with interior reverb zones, weapon foley, and Car Radio.
 */

import type {
  ISystem,
  RadioStationId,
  SoundHandle,
  Vec3,
  WeatherType,
} from './types.js';
import type { DistrictId } from './world.js';

export type AudioCategory =
  | 'master'
  | 'sfx'
  | 'vehicle_engine'
  | 'radio'
  | 'ambience'
  | 'ui';

export interface RadioSynthPreset {
  readonly bpm: number;
  readonly baseFrequencyHz: number;
  readonly scaleSemitones: readonly number[];
  readonly mood: 'synthwave' | 'hiphop' | 'reggaeton' | 'talk';
}

export interface RadioStationSpec {
  readonly id: RadioStationId;
  readonly displayName: string;
  readonly frequencyFm: string;
  readonly genre: string;
  readonly streamTrackUrls: readonly string[];
  readonly proceduralPreset: RadioSynthPreset;
}

export interface EngineAudioParams {
  readonly rpm: number;
  readonly maxRpm: number;
  readonly throttle: number;
  readonly speedKmh: number;
  readonly isDrifting: boolean;
}

export interface SpatialSoundDescriptor {
  readonly soundId: string;
  readonly category: AudioCategory;
  readonly position: Vec3;
  readonly velocity?: Vec3;
  readonly volume: number;
  readonly loop: boolean;
  readonly refDistanceMeters: number;
  readonly maxDistanceMeters: number;
  readonly enableDoppler: boolean;
}

export interface IAudioSystem extends ISystem {
  readonly isUnlocked: boolean;
  readonly activeRadioStation: RadioStationId;

  unlockAudioContext(): Promise<void>;
  setCategoryVolume(category: AudioCategory, volume01: number): void;
  getCategoryVolume(category: AudioCategory): number;

  updateListener(position: Vec3, forward: Vec3, up: Vec3, velocity: Vec3): void;
  updateAmbience(district: DistrictId, weather: WeatherType, isInsideInterior: boolean): void;
  updatePlayerVehicleAudio(inVehicle: boolean, params: EngineAudioParams | null): void;

  playSpatialSound(descriptor: SpatialSoundDescriptor): SoundHandle;
  updateSpatialSound(handle: SoundHandle, position: Vec3, velocity?: Vec3): void;
  stopSound(handle: SoundHandle): void;

  getRadioStations(): readonly RadioStationSpec[];
  setRadioStation(stationId: RadioStationId): void;
  playUiClick(kind?: 'confirm' | 'hover' | 'wheel_tick' | 'error'): void;
}
