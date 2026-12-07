/**
 * ECS capacity limits, zero-copy SharedArrayBuffer memory layouts,
 * lock-free SPSC Command Ring Buffers, and zero-allocation EventBus contracts.
 */

import type {
  BodyHandle,
  ChunkKey,
  EntityId,
  InteriorId,
  MissionId,
  ProtagonistId,
  Quat,
  Vec3,
  VehicleHandle,
  WeaponId,
  WeatherType,
} from './types.js';

export const ECS_LIMITS = {
  MAX_ENTITIES: 8192,
  MAX_VEHICLES: 256,
  MAX_WHEELS_PER_VEHICLE: 4,
  MAX_PEDESTRIANS: 512,
  MAX_PROJECTILES: 512,
  MAX_CHUNK_ENTITIES: 2048,
} as const;

export const ComponentFlags = {
  NONE: 0,
  TRANSFORM: 1 << 0,
  RIGID_BODY: 1 << 1,
  VEHICLE: 1 << 2,
  CHARACTER: 1 << 3,
  PROTAGONIST: 1 << 4,
  PEDESTRIAN_AI: 1 << 5,
  TRAFFIC_AI: 1 << 6,
  POLICE_UNIT: 1 << 7,
  RENDERABLE: 1 << 8,
  NEON_EMISSIVE: 1 << 9,
  INTERIOR_PORTAL: 1 << 10,
} as const;

export type ComponentFlagMask = number;

/**
 * Cache-line aligned (64-byte) SharedArrayBuffer layout for double-buffered
 * physics -> main/AI entity transforms.
 */
export const TRANSFORM_SAB_LAYOUT = {
  HEADER_BYTES: 64,
  HEADER_WRITE_SLOT_I32: 0,
  HEADER_READ_SLOT_I32: 1,
  HEADER_TICK_I32: 2,
  HEADER_BUSY_I32: 3,
  HEADER_ACTIVE_COUNT_I32: 4,
  STRIDE_FLOATS: 10, // [px, py, pz, qx, qy, qz, qw, vx, vy, vz]
  OFFSET_PX: 0,
  OFFSET_PY: 1,
  OFFSET_PZ: 2,
  OFFSET_QX: 3,
  OFFSET_QY: 4,
  OFFSET_QZ: 5,
  OFFSET_QW: 6,
  OFFSET_VX: 7,
  OFFSET_VY: 8,
  OFFSET_VZ: 9,
} as const;

/**
 * SharedArrayBuffer layout for 4-wheel raycast suspension & wheel transforms.
 */
export const WHEEL_SAB_LAYOUT = {
  HEADER_BYTES: 64,
  STRIDE_FLOATS: 8, // [px, py, pz, qx, qy, qz, qw, compression]
  OFFSET_PX: 0,
  OFFSET_PY: 1,
  OFFSET_PZ: 2,
  OFFSET_QX: 3,
  OFFSET_QY: 4,
  OFFSET_QZ: 5,
  OFFSET_QW: 6,
  OFFSET_COMPRESSION: 7,
} as const;

export function calculateTransformSABByteLength(
  maxEntities: number = ECS_LIMITS.MAX_ENTITIES
): number {
  const slotBytes = maxEntities * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS * Float32Array.BYTES_PER_ELEMENT;
  return TRANSFORM_SAB_LAYOUT.HEADER_BYTES + slotBytes * 2;
}

export function calculateWheelSABByteLength(
  maxVehicles: number = ECS_LIMITS.MAX_VEHICLES,
  wheelsPerVehicle: number = ECS_LIMITS.MAX_WHEELS_PER_VEHICLE
): number {
  const wheelCount = maxVehicles * wheelsPerVehicle;
  return (
    WHEEL_SAB_LAYOUT.HEADER_BYTES +
    wheelCount * WHEEL_SAB_LAYOUT.STRIDE_FLOATS * Float32Array.BYTES_PER_ELEMENT
  );
}

export const RingCommandType = {
  NOP: 0,
  SPAWN_BODY: 1,
  DESPAWN_BODY: 2,
  SET_VEHICLE_INPUT: 3,
  SET_CHARACTER_INPUT: 4,
  APPLY_IMPULSE: 5,
  TELEPORT_ENTITY: 6,
  COLLISION_EVENT: 7,
  RAYCAST_REQUEST: 8,
  RAYCAST_RESULT: 9,
  AI_STATE_SYNC: 10,
} as const;

export type RingCommandTypeCode = (typeof RingCommandType)[keyof typeof RingCommandType];

export interface RingCommandRecord {
  readonly type: RingCommandTypeCode;
  readonly entityId: EntityId;
  readonly arg0: number;
  readonly arg1: number;
  readonly f0: number;
  readonly f1: number;
  readonly f2: number;
  readonly f3: number;
  readonly f4: number;
  readonly f5: number;
}

/**
 * Lock-free Single-Producer Single-Consumer ring buffer backed by SharedArrayBuffer
 * (or transferable fallback queue when crossOriginIsolated is false).
 */
export interface ICommandRingBuffer {
  readonly capacity: number;
  readonly isSharedMemory: boolean;
  push(record: RingCommandRecord): boolean;
  pop(out: {
    type: RingCommandTypeCode;
    entityId: EntityId;
    arg0: number;
    arg1: number;
    f0: number;
    f1: number;
    f2: number;
    f3: number;
    f4: number;
    f5: number;
  }): boolean;
  availableToRead(): number;
  clear(): void;
}

export interface WorkerMessageEnvelope<TKind extends string = string, TPayload = unknown> {
  readonly channel: 'physics' | 'ai' | 'chunk';
  readonly kind: TKind;
  readonly tick: number;
  readonly payload: TPayload;
}

export interface GameEventMap {
  'collision': {
    readonly entityA: EntityId;
    readonly entityB: EntityId;
    readonly bodyA: BodyHandle;
    readonly bodyB: BodyHandle;
    readonly impulse: number;
    readonly point: Vec3;
    readonly normal: Vec3;
  };
  'vehicle:entered': {
    readonly protagonist: ProtagonistId;
    readonly vehicleEntity: EntityId;
    readonly vehicleHandle: VehicleHandle;
    readonly seatIndex: number;
  };
  'vehicle:exited': {
    readonly protagonist: ProtagonistId;
    readonly vehicleEntity: EntityId;
    readonly vehicleHandle: VehicleHandle;
  };
  'vehicle:damaged': {
    readonly vehicleEntity: EntityId;
    readonly vehicleHandle: VehicleHandle;
    readonly impactSpeedMs: number;
    readonly healthRemaining: number;
  };
  'weapon:fired': {
    readonly shooterEntity: EntityId;
    readonly weaponId: WeaponId;
    readonly origin: Vec3;
    readonly direction: Vec3;
  };
  'entity:damaged': {
    readonly targetEntity: EntityId;
    readonly attackerEntity: EntityId | null;
    readonly damage: number;
    readonly hitPoint: Vec3;
  };
  'entity:killed': {
    readonly targetEntity: EntityId;
    readonly killerEntity: EntityId | null;
  };
  'crime:reported': {
    readonly offenderEntity: EntityId;
    readonly crimeCode: string;
    readonly position: Vec3;
    readonly severity: number;
  };
  'wanted:changed': {
    readonly previousLevel: number;
    readonly currentLevel: number;
    readonly isSearching: boolean;
    readonly lastKnownPosition: Vec3;
  };
  'protagonist:switched': {
    readonly from: ProtagonistId;
    readonly to: ProtagonistId;
    readonly targetPosition: Vec3;
  };
  'interior:entered': {
    readonly interiorId: InteriorId;
    readonly entityId: EntityId;
  };
  'interior:exited': {
    readonly interiorId: InteriorId;
    readonly entityId: EntityId;
  };
  'chunk:loaded': {
    readonly chunkKey: ChunkKey;
    readonly lod: number;
  };
  'chunk:unloaded': {
    readonly chunkKey: ChunkKey;
  };
  'weather:changed': {
    readonly weather: WeatherType;
    readonly rainIntensity: number;
  };
  'mission:updated': {
    readonly missionId: MissionId;
    readonly status: 'active' | 'completed' | 'failed';
    readonly objectiveText: string;
  };
}

export type GameEventType = keyof GameEventMap;
export type GameEventHandler<K extends GameEventType> = (payload: GameEventMap[K]) => void;

export interface IEventBus {
  on<K extends GameEventType>(event: K, handler: GameEventHandler<K>): () => void;
  off<K extends GameEventType>(event: K, handler: GameEventHandler<K>): void;
  emit<K extends GameEventType>(event: K, payload: GameEventMap[K]): void;
  flush(): void;
  clear(): void;
}

export interface IECSWorld {
  readonly maxEntities: number;
  readonly activeCount: number;
  readonly transformSAB: SharedArrayBuffer | null;
  readonly wheelSAB: SharedArrayBuffer | null;
  createEntity(flags?: ComponentFlagMask): EntityId;
  destroyEntity(entityId: EntityId): void;
  hasComponent(entityId: EntityId, flag: ComponentFlagMask): boolean;
  addComponent(entityId: EntityId, flag: ComponentFlagMask): void;
  removeComponent(entityId: EntityId, flag: ComponentFlagMask): void;
  setTransform(entityId: EntityId, position: Vec3, rotation: Quat): void;
  getInterpolatedTransform(
    entityId: EntityId,
    alpha: number,
    outPosition: { x: number; y: number; z: number },
    outRotation: { x: number; y: number; z: number; w: number }
  ): boolean;
  reset(): void;
}
