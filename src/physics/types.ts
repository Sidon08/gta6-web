import type {
  BodyHandle,
  CharacterHandle,
  CharacterInput,
  CharacterStateSnapshot,
  CollisionEvent,
  EntityId,
  IEventBus,
  PhysicsMaterialType,
  Quat,
  RaycastHit,
  RaycastQuery,
  Vec3,
  VehicleClass,
  VehicleHandle,
  VehicleInput,
  VehicleRuntimeTelemetry,
  VehicleSpec,
} from '../core/contracts/index.js';

export type PresetVehicleClass = Exclude<VehicleClass, 'helicopter'>;

export type PhysicsBackendMode = 'worker-rapier' | 'main-rapier' | 'main-deterministic';

export interface PhysicsSystemOptions {
  readonly transformSAB?: SharedArrayBuffer | null;
  readonly wheelSAB?: SharedArrayBuffer | null;
  readonly heightWaterSAB?: SharedArrayBuffer | null;
  readonly eventBus?: IEventBus | null;
  readonly preferWorker?: boolean;
  readonly fixedStepSeconds?: number;
  readonly maxEntities?: number;
  readonly maxVehicles?: number;
  readonly workerBootTimeoutMs?: number;
  readonly getGroundHeightAt?: (worldX: number, worldZ: number) => number;
  readonly getWaterDepthAt?: (worldX: number, worldZ: number) => number;
}

export interface StaticChunkColliderRecord {
  readonly chunkKey: string;
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly material: PhysicsMaterialType;
}

export interface MutableVec3 {
  x: number;
  y: number;
  z: number;
}

export interface MutableQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const PHYSICS_MATERIAL_TO_CODE: Readonly<Record<PhysicsMaterialType, number>> = {
  asphalt: 0,
  wet_asphalt: 1,
  sand: 2,
  concrete: 3,
  water: 4,
  metal: 5,
  glass: 6,
  foliage: 7,
};

export const CODE_TO_PHYSICS_MATERIAL: readonly PhysicsMaterialType[] = [
  'asphalt',
  'wet_asphalt',
  'sand',
  'concrete',
  'water',
  'metal',
  'glass',
  'foliage',
] as const;

export const COLLISION_GROUP_DEFAULT = 0xffff_ffff;
export const COLLISION_MASK_WORLD = 1 << 0;
export const COLLISION_MASK_VEHICLE = 1 << 1;
export const COLLISION_MASK_CHARACTER = 1 << 2;
export const COLLISION_MASK_DYNAMIC = 1 << 3;

export function buildInteractionGroups(membershipMask: number, filterMask: number): number {
  return ((membershipMask & 0xffff) << 16) | (filterMask & 0xffff);
}

export interface WorkerInitPayload {
  readonly transformSAB: SharedArrayBuffer | null;
  readonly wheelSAB: SharedArrayBuffer | null;
  readonly heightWaterSAB: SharedArrayBuffer | null;
  readonly maxEntities: number;
  readonly maxVehicles: number;
  readonly fixedStepSeconds: number;
}

export type PhysicsWorkerRequest =
  | { readonly type: 'init'; readonly requestId: number; readonly payload: WorkerInitPayload }
  | { readonly type: 'step'; readonly dt: number }
  | {
      readonly type: 'createVehicle';
      readonly requestId: number;
      readonly entityId: EntityId;
      readonly handle: VehicleHandle;
      readonly slotIndex: number;
      readonly spec: VehicleSpec;
      readonly position: Vec3;
      readonly rotation: Quat;
    }
  | { readonly type: 'destroyVehicle'; readonly handle: VehicleHandle }
  | { readonly type: 'setVehicleInput'; readonly handle: VehicleHandle; readonly input: VehicleInput }
  | { readonly type: 'setVehicleBoost'; readonly handle: VehicleHandle; readonly active: boolean }
  | { readonly type: 'repairVehicle'; readonly handle: VehicleHandle }
  | {
      readonly type: 'vehicle:teleport';
      readonly handle: VehicleHandle;
      readonly position: Vec3;
      readonly rotation?: Quat;
    }
  | {
      readonly type: 'createCharacter';
      readonly requestId: number;
      readonly entityId: EntityId;
      readonly handle: CharacterHandle;
      readonly slotIndex: number;
      readonly position: Vec3;
      readonly radiusMeters: number;
      readonly heightMeters: number;
    }
  | { readonly type: 'destroyCharacter'; readonly handle: CharacterHandle }
  | { readonly type: 'setCharacterInput'; readonly handle: CharacterHandle; readonly input: CharacterInput }
  | { readonly type: 'triggerRagdoll'; readonly handle: CharacterHandle; readonly impulse: Vec3 }
  | { readonly type: 'recoverFromRagdoll'; readonly handle: CharacterHandle }
  | {
      readonly type: 'character:teleport';
      readonly handle: CharacterHandle;
      readonly position: Vec3;
    }
  | {
      readonly type: 'mountCharacter';
      readonly character: CharacterHandle;
      readonly vehicle: VehicleHandle;
      readonly seatIndex: number;
    }
  | { readonly type: 'dismountCharacter'; readonly character: CharacterHandle }
  | {
      readonly type: 'registerChunk';
      readonly chunkKey: string;
      readonly vertices: Float32Array;
      readonly indices: Uint32Array;
      readonly material: PhysicsMaterialType;
    }
  | { readonly type: 'unregisterChunk'; readonly chunkKey: string }
  | { readonly type: 'setRoadWetness'; readonly wetness: number }
  | { readonly type: 'setHeightWaterSAB'; readonly sab: SharedArrayBuffer | null }
  | { readonly type: 'raycast'; readonly requestId: number; readonly query: RaycastQuery }
  | {
      readonly type: 'applyImpulse';
      readonly entityId: EntityId;
      readonly impulse: Vec3;
      readonly worldPoint?: Vec3;
    }
  | { readonly type: 'dispose' };

export interface EntityTransformPacket {
  readonly slotIndex: number;
  readonly entityId: EntityId;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}

export interface PhysicsStepOutput {
  readonly tick: number;
  readonly stepDurationMs: number;
  readonly vehicleTelemetry: readonly VehicleRuntimeTelemetry[];
  readonly characterStates: readonly CharacterStateSnapshot[];
  readonly collisions: readonly CollisionEvent[];
  readonly damagedVehicles: readonly {
    readonly vehicleEntity: EntityId;
    readonly vehicleHandle: VehicleHandle;
    readonly impactSpeedMs: number;
    readonly healthRemaining: number;
  }[];
  readonly transformFallback?: Float32Array;
  readonly activeEntityCount?: number;
  readonly wheelFallback?: Float32Array;
}

export type PhysicsWorkerResponse =
  | { readonly type: 'init:ready'; readonly requestId: number; readonly mode: PhysicsBackendMode }
  | { readonly type: 'init:error'; readonly requestId: number; readonly message: string }
  | {
      readonly type: 'vehicle:created';
      readonly requestId: number;
      readonly handle: VehicleHandle;
      readonly bodyHandle: BodyHandle;
    }
  | {
      readonly type: 'character:created';
      readonly requestId: number;
      readonly handle: CharacterHandle;
      readonly bodyHandle: BodyHandle;
    }
  | { readonly type: 'raycast:result'; readonly requestId: number; readonly hit: RaycastHit }
  | { readonly type: 'vehicle:telemetry'; readonly telemetry: VehicleRuntimeTelemetry }
  | { readonly type: 'character:state'; readonly state: CharacterStateSnapshot }
  | { readonly type: 'step:done'; readonly output: PhysicsStepOutput };
