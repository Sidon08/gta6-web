/**
 * Core primitive types, branded identifiers, math structs, lifecycle interfaces,
 * and strict performance budget constants shared across all threads and domains.
 *
 * Zero DOM or external runtime dependencies — safe to import in Main Thread and Web Workers.
 */

export type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type EntityId = Brand<number, 'EntityId'>;
export type ChunkKey = Brand<string, 'ChunkKey'>;
export type AssetId = Brand<string, 'AssetId'>;
export type BodyHandle = Brand<number, 'BodyHandle'>;
export type ColliderHandle = Brand<number, 'ColliderHandle'>;
export type VehicleHandle = Brand<number, 'VehicleHandle'>;
export type CharacterHandle = Brand<number, 'CharacterHandle'>;
export type SoundHandle = Brand<number, 'SoundHandle'>;
export type RoadNodeId = Brand<number, 'RoadNodeId'>;
export type RoadEdgeId = Brand<number, 'RoadEdgeId'>;
export type InteriorId = Brand<string, 'InteriorId'>;
export type ProtagonistId = 'lucia' | 'jason';
export type WeaponId =
  | 'unarmed'
  | 'pistol_vice9'
  | 'smg_mp5'
  | 'shotgun_pump'
  | 'rifle_carbine'
  | 'sniper_bolt'
  | 'bat_neon'
  | 'grenade_frag';
export type MissionId = Brand<string, 'MissionId'>;
export type RadioStationId =
  | 'off'
  | 'vice_synthwave'
  | 'leonida_hiphop'
  | 'ocean_reggaeton'
  | 'vice_talk';

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface Transform3D {
  readonly position: Vec3;
  readonly rotation: Quat;
  readonly scale: Vec3;
}

export interface AABB {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface ColorRGB {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Common lifecycle contract implemented by every engine/simulation subsystem.
 */
export interface ISystem {
  readonly name: string;
  init(): Promise<void>;
  fixedUpdate?(fixedDt: number): void;
  update?(frameDt: number, alpha: number): void;
  dispose(): void;
}

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  readonly quality: GraphicsQuality;
  readonly renderScale: number;
  readonly shadowsEnabled: boolean;
  readonly shadowMapSize: 512 | 1024 | 2048 | 4096;
  readonly bloomEnabled: boolean;
  readonly ssrEnabled: boolean;
  readonly drawDistanceMeters: number;
  readonly maxTrafficVehicles: number;
  readonly maxPedestrians: number;
  readonly targetFps: 60 | 120 | 144;
}

export interface PerformanceBudget {
  readonly targetFps: number;
  readonly maxFrameTimeMs: number;
  readonly fixedStepHz: number;
  readonly fixedStepSeconds: number;
  readonly maxSubstepsPerFrame: number;
  readonly maxDrawCalls: number;
  readonly maxMemoryMb: number;
}

export const PERFORMANCE_BUDGET: PerformanceBudget = {
  targetFps: 60,
  maxFrameTimeMs: 16.6,
  fixedStepHz: 60,
  fixedStepSeconds: 1 / 60,
  maxSubstepsPerFrame: 3,
  maxDrawCalls: 200,
  maxMemoryMb: 1536,
} as const;

export interface TelemetrySnapshot {
  readonly fps: number;
  readonly frameTimeMs: number;
  readonly simTimeMs: number;
  readonly physicsTimeMs: number;
  readonly aiTimeMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly activeEntities: number;
  readonly loadedChunks: number;
  readonly estimatedMemoryMb: number;
  readonly crossOriginIsolated: boolean;
  readonly rendererBackend: 'webgpu' | 'webgl2';
}

export type WeatherType = 'clear' | 'tropical_clouds' | 'storm_rain' | 'neon_fog';

export interface WeatherState {
  readonly current: WeatherType;
  readonly target: WeatherType;
  readonly transitionProgress: number;
  readonly rainIntensity: number;
  readonly roadWetness: number;
  readonly windDirection: Vec2;
  readonly windSpeedMs: number;
  readonly fogDensity: number;
}

export interface TimeOfDayState {
  /** Normalized 24-hour clock in [0, 24). */
  readonly hour: number;
  /** Time progression scale (e.g. 1 real second = 1 in-game minute -> 60). */
  readonly timeScale: number;
  readonly sunElevationRad: number;
  readonly sunAzimuthRad: number;
  readonly isNight: boolean;
  readonly neonIntensity: number;
}
