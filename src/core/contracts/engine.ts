/**
 * Rendering Engine contracts: WebGPU with transparent WebGL2 fallback,
 * Miami/Vice City day-night cycle, dynamic weather, Gerstner ocean surface,
 * selective neon bloom, wet-asphalt reflections, and camera transitions.
 */

import type {
  ColorRGB,
  EntityId,
  GraphicsSettings,
  ISystem,
  Quat,
  TimeOfDayState,
  Vec2,
  Vec3,
  WeatherState,
  WeatherType,
} from './types.js';

export type RendererBackend = 'webgpu' | 'webgl2';

export interface RenderEngineConfig {
  readonly canvas: HTMLCanvasElement;
  readonly preferWebGPU: boolean;
  readonly initialQuality: GraphicsSettings;
  readonly initialTimeHour: number;
  readonly initialWeather: WeatherType;
}

export type CameraMode =
  | 'third_person'
  | 'vehicle_chase'
  | 'vehicle_hood'
  | 'aim_over_shoulder'
  | 'cover'
  | 'aerial_switch'
  | 'cinematic';

export interface CameraState {
  readonly mode: CameraMode;
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly shakeAmplitude: number;
}

export interface CameraTransitionRequest {
  readonly fromPosition: Vec3;
  readonly toPosition: Vec3;
  readonly toTarget: Vec3;
  readonly durationSeconds: number;
  readonly peakAltitudeMeters: number;
  readonly kind: 'protagonist_switch' | 'interior_snap' | 'death_cam';
}

export interface DayNightConfig {
  readonly dawnColor: ColorRGB;
  readonly noonSkyColor: ColorRGB;
  readonly sunsetColor: ColorRGB;
  readonly nightSkyColor: ColorRGB;
  readonly neonAccentMagenta: ColorRGB;
  readonly neonAccentCyan: ColorRGB;
}

export interface OceanSurfaceSample {
  readonly heightMeters: number;
  readonly normal: Vec3;
  readonly foamFactor: number;
  readonly horizontalDisplacement: Vec2;
}

export interface InstancedBatchDescriptor {
  readonly batchId: string;
  readonly maxInstances: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly lodLevel: 0 | 1 | 2;
}

export interface NeonSignDescriptor {
  readonly id: string;
  readonly position: Vec3;
  readonly rotation: Quat;
  readonly dimensions: Vec2;
  readonly color: ColorRGB;
  readonly emissiveStrength: number;
  readonly flickerPattern: 'steady' | 'pulse' | 'broken_buzz';
}

export interface DynamicLightDescriptor {
  readonly id: string;
  readonly kind: 'point' | 'spot';
  readonly position: Vec3;
  readonly direction?: Vec3;
  readonly color: ColorRGB;
  readonly intensity: number;
  readonly rangeMeters: number;
  readonly spotAngleRad?: number;
}

export interface IRenderEngine extends ISystem {
  readonly backend: RendererBackend;
  readonly drawCallsLastFrame: number;
  readonly trianglesLastFrame: number;
  readonly timeOfDay: TimeOfDayState;
  readonly weather: WeatherState;

  resize(width: number, height: number, devicePixelRatio: number): void;
  applyGraphicsSettings(settings: GraphicsSettings): void;
  getGraphicsSettings(): GraphicsSettings;

  setTimeOfDay(hour: number, timeScale?: number): void;
  setWeather(weather: WeatherType, transitionSeconds?: number): void;

  setCameraState(state: Partial<CameraState>): void;
  getCameraState(): CameraState;
  startCameraTransition(request: CameraTransitionRequest): Promise<void>;

  /** Evaluates the shared Gerstner wave height & normal at world (x, z). */
  sampleOceanSurface(worldX: number, worldZ: number, timeSeconds?: number): OceanSurfaceSample;

  registerEntityMesh(entityId: EntityId, meshObject: unknown): void;
  unregisterEntityMesh(entityId: EntityId): void;
  setDynamicLight(light: DynamicLightDescriptor): void;
  removeDynamicLight(lightId: string): void;
  registerNeonSign(sign: NeonSignDescriptor): void;

  /** Renders a single frame with fixed-step interpolation factor alpha in [0, 1]. */
  render(alpha: number, frameDt: number): void;
}
