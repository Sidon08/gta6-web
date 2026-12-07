/**
 * Physics simulation contracts executed inside the dedicated Rapier3D WASM Worker:
 * Raycast Vehicle Controller (4 suspensions, weight transfer, drift, gears, damage),
 * Character Controller (walk, sprint, jump, mantle, cover, swim, ragdoll), and raycasts.
 */

import type {
  BodyHandle,
  CharacterHandle,
  EntityId,
  ISystem,
  Quat,
  Vec3,
  VehicleHandle,
} from './types.js';

export type PhysicsMaterialType =
  | 'asphalt'
  | 'wet_asphalt'
  | 'sand'
  | 'concrete'
  | 'water'
  | 'metal'
  | 'glass'
  | 'foliage';

export type VehicleClass =
  | 'supercar'
  | 'muscle'
  | 'sports_classic'
  | 'sedan'
  | 'suv'
  | 'police_cruiser'
  | 'police_interceptor'
  | 'helicopter';

export interface VehicleWheelConfig {
  readonly index: 0 | 1 | 2 | 3;
  readonly localAnchor: Vec3;
  readonly radiusMeters: number;
  readonly suspensionRestLength: number;
  readonly suspensionStiffness: number;
  readonly suspensionDamping: number;
  readonly maxSuspensionTravel: number;
  readonly isSteerable: boolean;
  readonly isDriven: boolean;
}

export interface VehicleSpec {
  readonly vehicleClass: VehicleClass;
  readonly massKg: number;
  readonly halfExtents: Vec3;
  readonly centerOfMassOffset: Vec3;
  readonly maxEngineForceN: number;
  readonly maxBrakeForceN: number;
  readonly maxSteerAngleRad: number;
  readonly maxSpeedKmh: number;
  readonly lateralGripFactor: number;
  readonly driftGripFactor: number;
  readonly gearCount: number;
  readonly wheels: readonly [
    VehicleWheelConfig,
    VehicleWheelConfig,
    VehicleWheelConfig,
    VehicleWheelConfig,
  ];
}

export interface VehicleInput {
  readonly throttle: number; // [0, 1]
  readonly brake: number; // [0, 1]
  readonly steer: number; // [-1, 1]
  readonly handbrake: boolean;
  readonly headlightsOn: boolean;
  readonly sirenOn: boolean;
}

export type VehiclePartId =
  | 'bumper_front'
  | 'bumper_rear'
  | 'hood'
  | 'trunk'
  | 'door_fl'
  | 'door_fr'
  | 'windshield'
  | 'headlight_l'
  | 'headlight_r';

export interface VehicleDamageState {
  readonly chassisHealth: number; // [0, 100]
  readonly engineHealth: number; // [0, 100]
  readonly detachedParts: readonly VehiclePartId[];
  readonly headlightLeftBroken: boolean;
  readonly headlightRightBroken: boolean;
}

export interface VehicleRuntimeTelemetry {
  readonly handle: VehicleHandle;
  readonly entityId: EntityId;
  readonly speedKmh: number;
  readonly rpm: number;
  readonly currentGear: number;
  readonly isDrifting: boolean;
  readonly wheelContacts: readonly [boolean, boolean, boolean, boolean];
  readonly wheelCompressions: readonly [number, number, number, number];
  readonly headlightsOn: boolean;
  readonly damage: VehicleDamageState;
}

export type CharacterLocomotionState =
  | 'idle'
  | 'walking'
  | 'sprinting'
  | 'airborne'
  | 'mantling'
  | 'in_cover'
  | 'swimming'
  | 'ragdoll'
  | 'entering_vehicle'
  | 'in_vehicle';

export interface CharacterInput {
  readonly moveX: number; // [-1, 1]
  readonly moveZ: number; // [-1, 1]
  readonly cameraYawRad: number;
  readonly sprint: boolean;
  readonly jump: boolean;
  readonly crouchOrCover: boolean;
  readonly interact: boolean;
}

export interface CharacterStateSnapshot {
  readonly handle: CharacterHandle;
  readonly entityId: EntityId;
  readonly locomotion: CharacterLocomotionState;
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly rotation: Quat;
  readonly isGrounded: boolean;
  readonly waterSubmersion: number; // [0, 1]
  readonly stamina: number; // [0, 100]
  readonly activeVehicle: VehicleHandle | null;
}

export interface RaycastQuery {
  readonly origin: Vec3;
  readonly direction: Vec3;
  readonly maxDistanceMeters: number;
  readonly collisionMask: number;
  readonly ignoreEntityId?: EntityId;
}

export interface RaycastHit {
  readonly hit: boolean;
  readonly entityId: EntityId | null;
  readonly bodyHandle: BodyHandle | null;
  readonly distanceMeters: number;
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly material: PhysicsMaterialType;
}

export interface CollisionEvent {
  readonly entityA: EntityId;
  readonly entityB: EntityId;
  readonly impulse: number;
  readonly point: Vec3;
  readonly normal: Vec3;
}

export interface IPhysicsSystem extends ISystem {
  readonly isWorkerReady: boolean;
  readonly lastStepDurationMs: number;

  createVehicle(
    entityId: EntityId,
    spec: VehicleSpec,
    position: Vec3,
    rotation: Quat
  ): Promise<VehicleHandle>;
  destroyVehicle(handle: VehicleHandle): void;
  setVehicleInput(handle: VehicleHandle, input: VehicleInput): void;
  getVehicleTelemetry(handle: VehicleHandle): VehicleRuntimeTelemetry | null;

  createCharacter(
    entityId: EntityId,
    position: Vec3,
    radiusMeters: number,
    heightMeters: number
  ): Promise<CharacterHandle>;
  destroyCharacter(handle: CharacterHandle): void;
  setCharacterInput(handle: CharacterHandle, input: CharacterInput): void;
  getCharacterState(handle: CharacterHandle): CharacterStateSnapshot | null;
  triggerRagdoll(handle: CharacterHandle, impulse: Vec3): void;
  recoverFromRagdoll(handle: CharacterHandle): void;

  mountCharacterInVehicle(
    character: CharacterHandle,
    vehicle: VehicleHandle,
    seatIndex: number
  ): void;
  dismountCharacterFromVehicle(character: CharacterHandle): void;

  registerStaticChunkCollider(
    chunkKey: string,
    vertices: Float32Array,
    indices: Uint32Array,
    material: PhysicsMaterialType
  ): void;
  unregisterStaticChunkCollider(chunkKey: string): void;

  setRoadWetness(wetness: number): void;
  raycast(query: RaycastQuery): Promise<RaycastHit>;
  raycastSyncCached(query: RaycastQuery): RaycastHit;
  applyImpulse(entityId: EntityId, impulse: Vec3, worldPoint?: Vec3): void;
}
