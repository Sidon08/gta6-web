import type RAPIER_NS from '@dimforge/rapier3d-compat';
import {
  ECS_LIMITS,
  PERFORMANCE_BUDGET,
  TRANSFORM_SAB_LAYOUT,
  type BodyHandle,
  type CharacterHandle,
  type CharacterInput,
  type CharacterStateSnapshot,
  type CollisionEvent,
  type EntityId,
  type PhysicsMaterialType,
  type Quat,
  type RaycastHit,
  type RaycastQuery,
  type Vec3,
  type VehicleHandle,
  type VehicleInput,
  type VehicleRuntimeTelemetry,
  type VehicleSpec,
} from '../core/contracts/index.js';
import { PhysicsCharacterController } from './character-controller.js';
import { clamp, normalizeVec3, rotateVec3ByInvQuat, rotateVec3ByQuat } from './math-utils.js';
import { HeightWaterLookup, PhysicsSABBufferPair } from './sab-sync.js';
import {
  COLLISION_MASK_CHARACTER,
  COLLISION_MASK_DYNAMIC,
  COLLISION_MASK_VEHICLE,
  COLLISION_MASK_WORLD,
  buildInteractionGroups,
  type MutableVec3,
  type PhysicsBackendMode,
} from './types.js';
import { RaycastVehicleController } from './vehicle-controller.js';

interface ChunkEntry {
  readonly chunkKey: string;
  readonly material: PhysicsMaterialType;
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  rapierCollider: RAPIER_NS.Collider | null;
}

interface ColliderMeta {
  readonly entityId: EntityId;
  readonly kind: 'chunk' | 'vehicle' | 'character';
  readonly material: PhysicsMaterialType;
  readonly maskBit: number;
  readonly vehicleHandle?: VehicleHandle;
  readonly characterHandle?: CharacterHandle;
}

export interface SimulationCoreInitOptions {
  readonly transformSAB: SharedArrayBuffer | null;
  readonly wheelSAB: SharedArrayBuffer | null;
  readonly heightWaterSAB: SharedArrayBuffer | null;
  readonly maxEntities?: number;
  readonly maxVehicles?: number;
  readonly fixedStepSeconds?: number;
  readonly getGroundHeightAt?: (x: number, z: number) => number;
  readonly getWaterDepthAt?: (x: number, z: number) => number;
  readonly forceDeterministicFallback?: boolean;
}

const NO_HIT: RaycastHit = {
  hit: false,
  entityId: null,
  bodyHandle: null,
  distanceMeters: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  material: 'asphalt',
};

async function loadRapierModule(): Promise<typeof RAPIER_NS> {
  try {
    const mod = await import('@dimforge/rapier3d-compat');
    const candidate = (mod.default ?? mod) as typeof RAPIER_NS;
    if (typeof candidate.init === 'function') {
      return candidate;
    }
  } catch {
    // Node/Vitest ESM resolves package.json "main" (rapier.cjs.js) under "type": "module";
    // fall back to explicit ESM bundle entry.
  }
  const esmEntry = '@dimforge/rapier3d-compat/rapier.es.js';
  const esmMod = (await import(/* @vite-ignore */ esmEntry)) as {
    readonly default?: typeof RAPIER_NS;
  };
  const candidate = (esmMod.default ?? esmMod) as typeof RAPIER_NS;
  if (typeof candidate.init !== 'function') {
    throw new Error('Rapier3D ESM entry did not expose init()');
  }
  return candidate;
}

export class PhysicsSimulationCore {
  private rapier: typeof RAPIER_NS | null = null;
  private world: RAPIER_NS.World | null = null;
  private eventQueue: RAPIER_NS.EventQueue | null = null;

  private mode: PhysicsBackendMode = 'main-deterministic';
  private initialized = false;

  private readonly sabBuffers: PhysicsSABBufferPair;
  private readonly heightWater: HeightWaterLookup;
  private readonly fixedStepSeconds: number;

  private readonly vehicles = new Map<VehicleHandle, RaycastVehicleController>();
  private readonly characters = new Map<CharacterHandle, PhysicsCharacterController>();
  private readonly entityToVehicle = new Map<EntityId, VehicleHandle>();
  private readonly entityToCharacter = new Map<EntityId, CharacterHandle>();
  private readonly colliderMeta = new Map<number, ColliderMeta>();
  private readonly chunks = new Map<string, ChunkEntry>();

  private readonly freeVehicleSlots: number[] = [];
  private nextVehicleSlot = 0;

  private roadWetness = 0;
  private tick = 0;
  private simTimeSec = 0;
  private disposed = false;

  private readonly scratchNormDir: MutableVec3 = { x: 0, y: 0, z: 1 };
  private readonly scratchRelOrigin: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchLocalOrigin: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchLocalDir: MutableVec3 = { x: 0, y: 0, z: 1 };
  private readonly scratchWorldNormal: MutableVec3 = { x: 0, y: 1, z: 0 };

  constructor(options: SimulationCoreInitOptions) {
    const maxEntities = options.maxEntities ?? ECS_LIMITS.MAX_ENTITIES;
    const maxVehicles = options.maxVehicles ?? ECS_LIMITS.MAX_VEHICLES;
    this.fixedStepSeconds = options.fixedStepSeconds ?? PERFORMANCE_BUDGET.fixedStepSeconds;
    this.sabBuffers = new PhysicsSABBufferPair(
      options.transformSAB,
      options.wheelSAB,
      maxEntities,
      maxVehicles
    );
    this.heightWater = new HeightWaterLookup(
      options.heightWaterSAB,
      options.getGroundHeightAt,
      options.getWaterDepthAt
    );
  }

  async init(forceDeterministicFallback = false): Promise<PhysicsBackendMode> {
    if (this.initialized) return this.mode;

    if (!forceDeterministicFallback) {
      try {
        const rapier = await loadRapierModule();
        await rapier.init();
        const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
        world.timestep = this.fixedStepSeconds;
        const eventQueue = new rapier.EventQueue(true);

        this.rapier = rapier;
        this.world = world;
        this.eventQueue = eventQueue;
        this.mode = 'main-rapier';
      } catch {
        this.rapier = null;
        this.world = null;
        this.eventQueue = null;
        this.mode = 'main-deterministic';
      }
    } else {
      this.mode = 'main-deterministic';
    }

    this.initialized = true;
    return this.mode;
  }

  getMode(): PhysicsBackendMode {
    return this.mode;
  }

  getSABBuffers(): PhysicsSABBufferPair {
    return this.sabBuffers;
  }

  private allocateVehicleSlot(): number {
    const recycled = this.freeVehicleSlots.pop();
    if (recycled !== undefined) return recycled;
    const slot = this.nextVehicleSlot;
    this.nextVehicleSlot = (this.nextVehicleSlot + 1) % this.sabBuffers.maxVehicles;
    return slot;
  }

  createVehicle(
    entityId: EntityId,
    handle: VehicleHandle,
    spec: VehicleSpec,
    position: Vec3,
    rotation: Quat,
    slotIndex?: number
  ): BodyHandle {
    const assignedSlot = slotIndex ?? this.allocateVehicleSlot();
    const vehicle = new RaycastVehicleController(
      handle,
      entityId,
      assignedSlot,
      spec,
      position,
      rotation
    );

    if (this.rapier !== null && this.world !== null) {
      const { colliderHandle, bodyHandle } = vehicle.attachRapier(this.rapier, this.world);
      this.colliderMeta.set(colliderHandle, {
        entityId,
        kind: 'vehicle',
        material: 'metal',
        maskBit: COLLISION_MASK_VEHICLE,
        vehicleHandle: handle,
      });
      vehicle.bodyHandle = bodyHandle;
    }

    this.vehicles.set(handle, vehicle);
    this.entityToVehicle.set(entityId, handle);
    this.world?.updateSceneQueries();
    return vehicle.bodyHandle;
  }

  destroyVehicle(handle: VehicleHandle): void {
    const vehicle = this.vehicles.get(handle);
    if (!vehicle) return;

    const colHandle = vehicle.getRapierColliderHandle();
    if (colHandle !== null) {
      this.colliderMeta.delete(colHandle);
    }
    if (this.world !== null) {
      vehicle.detachRapier(this.world);
    }

    this.freeVehicleSlots.push(vehicle.slotIndex);
    this.entityToVehicle.delete(vehicle.entityId);
    this.vehicles.delete(handle);
  }

  setVehicleInput(handle: VehicleHandle, input: VehicleInput): void {
    this.vehicles.get(handle)?.setInput(input);
  }

  setVehicleBoost(handle: VehicleHandle, active: boolean): void {
    this.vehicles.get(handle)?.setBoost(active);
  }

  repairVehicle(handle: VehicleHandle): VehicleRuntimeTelemetry | null {
    const vehicle = this.vehicles.get(handle);
    if (!vehicle) return null;
    vehicle.repair();
    return vehicle.getTelemetry();
  }

  teleportVehicle(
    handle: VehicleHandle,
    position: Vec3,
    rotation: Quat = { x: 0, y: 0, z: 0, w: 1 }
  ): VehicleRuntimeTelemetry | null {
    const vehicle = this.vehicles.get(handle);
    if (!vehicle) return null;
    const groundY = this.heightWater.getGroundHeight(position.x, position.z);
    vehicle.teleport(position, rotation, groundY);
    this.world?.updateSceneQueries();
    return vehicle.getTelemetry();
  }

  getVehicleTelemetry(handle: VehicleHandle): VehicleRuntimeTelemetry | null {
    return this.vehicles.get(handle)?.getTelemetry() ?? null;
  }

  createCharacter(
    entityId: EntityId,
    handle: CharacterHandle,
    position: Vec3,
    radiusMeters: number,
    heightMeters: number,
    slotIndex?: number
  ): BodyHandle {
    const assignedSlot = slotIndex ?? ((entityId as number) % this.sabBuffers.maxEntities);
    const charCtrl = new PhysicsCharacterController(
      handle,
      entityId,
      assignedSlot,
      position,
      radiusMeters,
      heightMeters
    );

    if (this.rapier !== null && this.world !== null) {
      const { colliderHandle, bodyHandle } = charCtrl.attachRapier(this.rapier, this.world);
      this.colliderMeta.set(colliderHandle, {
        entityId,
        kind: 'character',
        material: 'foliage',
        maskBit: COLLISION_MASK_CHARACTER,
        characterHandle: handle,
      });
      charCtrl.bodyHandle = bodyHandle;
    }

    this.characters.set(handle, charCtrl);
    this.entityToCharacter.set(entityId, handle);
    this.world?.updateSceneQueries();
    return charCtrl.bodyHandle;
  }

  destroyCharacter(handle: CharacterHandle): void {
    const charCtrl = this.characters.get(handle);
    if (!charCtrl) return;

    const colHandle = charCtrl.getRapierColliderHandle();
    if (colHandle !== null) {
      this.colliderMeta.delete(colHandle);
    }
    if (this.world !== null) {
      charCtrl.detachRapier(this.world);
    }

    this.entityToCharacter.delete(charCtrl.entityId);
    this.characters.delete(handle);
  }

  setCharacterInput(handle: CharacterHandle, input: CharacterInput): void {
    this.characters.get(handle)?.setInput(input);
  }

  getCharacterState(handle: CharacterHandle): CharacterStateSnapshot | null {
    return this.characters.get(handle)?.getStateSnapshot() ?? null;
  }

  triggerRagdoll(handle: CharacterHandle, impulse: Vec3): void {
    this.characters.get(handle)?.triggerRagdoll(impulse);
  }

  recoverFromRagdoll(handle: CharacterHandle): void {
    this.characters.get(handle)?.recoverFromRagdoll();
  }

  teleportCharacter(handle: CharacterHandle, position: Vec3): CharacterStateSnapshot | null {
    const charCtrl = this.characters.get(handle);
    if (!charCtrl) return null;
    const groundY = this.heightWater.getGroundHeight(position.x, position.z);
    charCtrl.teleport(position, groundY);
    this.world?.updateSceneQueries();
    return charCtrl.getStateSnapshot();
  }

  mountCharacterInVehicle(
    character: CharacterHandle,
    vehicle: VehicleHandle,
    seatIndex: number
  ): void {
    const charCtrl = this.characters.get(character);
    if (!charCtrl || !this.vehicles.has(vehicle)) return;
    charCtrl.mountInVehicle(vehicle, seatIndex);
  }

  dismountCharacterFromVehicle(character: CharacterHandle): void {
    const charCtrl = this.characters.get(character);
    if (!charCtrl) return;
    const vehHandle = charCtrl.getActiveVehicle();
    if (vehHandle === null) return;
    const vehicle = this.vehicles.get(vehHandle);
    const pos = vehicle?.getPosition() ?? charCtrl.getPosition();
    const rot = vehicle?.getRotation() ?? { x: 0, y: 0, z: 0, w: 1 };
    charCtrl.dismountFromVehicle(pos, rot);
  }

  registerStaticChunkCollider(
    chunkKey: string,
    vertices: Float32Array,
    indices: Uint32Array,
    material: PhysicsMaterialType
  ): void {
    if (this.chunks.has(chunkKey)) {
      this.unregisterStaticChunkCollider(chunkKey);
    }
    if (vertices.length < 9 || indices.length < 3) return;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < vertices.length; i += 3) {
      const vx = vertices[i] ?? 0;
      const vy = vertices[i + 1] ?? 0;
      const vz = vertices[i + 2] ?? 0;
      if (vx < minX) minX = vx;
      if (vy < minY) minY = vy;
      if (vz < minZ) minZ = vz;
      if (vx > maxX) maxX = vx;
      if (vy > maxY) maxY = vy;
      if (vz > maxZ) maxZ = vz;
    }

    let rapierCollider: RAPIER_NS.Collider | null = null;
    if (this.rapier !== null && this.world !== null) {
      const colDesc = this.rapier.ColliderDesc.trimesh(vertices, indices)
        .setFriction(material === 'wet_asphalt' ? 0.45 : material === 'sand' ? 0.55 : 0.85)
        .setRestitution(0.02)
        .setCollisionGroups(
          buildInteractionGroups(
            COLLISION_MASK_WORLD,
            COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_CHARACTER | COLLISION_MASK_DYNAMIC
          )
        );
      rapierCollider = this.world.createCollider(colDesc);
      this.colliderMeta.set(rapierCollider.handle, {
        entityId: 0 as EntityId,
        kind: 'chunk',
        material,
        maskBit: COLLISION_MASK_WORLD,
      });
    }

    this.chunks.set(chunkKey, {
      chunkKey,
      material,
      vertices,
      indices,
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      rapierCollider,
    });
    this.world?.updateSceneQueries();
  }

  unregisterStaticChunkCollider(chunkKey: string): void {
    const existing = this.chunks.get(chunkKey);
    if (!existing) return;

    if (existing.rapierCollider !== null && this.world !== null) {
      this.colliderMeta.delete(existing.rapierCollider.handle);
      this.world.removeCollider(existing.rapierCollider, false);
    }
    this.chunks.delete(chunkKey);
    this.world?.updateSceneQueries();
  }

  setRoadWetness(wetness: number): void {
    this.roadWetness = clamp(wetness, 0, 1);
  }

  setHeightWaterSAB(sab: SharedArrayBuffer | null): void {
    this.heightWater.setHeightWaterSAB(sab);
  }

  applyImpulse(entityId: EntityId, impulse: Vec3, worldPoint?: Vec3): void {
    const vehHandle = this.entityToVehicle.get(entityId);
    if (vehHandle !== undefined) {
      this.vehicles.get(vehHandle)?.applyImpulse(impulse, worldPoint);
      return;
    }
    const charHandle = this.entityToCharacter.get(entityId);
    if (charHandle !== undefined) {
      this.characters.get(charHandle)?.applyImpulse(impulse);
    }
  }

  readonly raycastSync = (query: RaycastQuery): RaycastHit => {
    normalizeVec3(query.direction, this.scratchNormDir);
    const maxDist = Math.max(0.001, query.maxDistanceMeters);
    const mask = query.collisionMask === 0 ? 0xffff : query.collisionMask;

    if (this.rapier !== null && this.world !== null) {
      const ray = new this.rapier.Ray(
        { x: query.origin.x, y: query.origin.y, z: query.origin.z },
        { x: this.scratchNormDir.x, y: this.scratchNormDir.y, z: this.scratchNormDir.z }
      );
      const filterGroups = buildInteractionGroups(0xffff, mask);
      const hit = this.world.castRayAndGetNormal(
        ray,
        maxDist,
        true,
        undefined,
        filterGroups,
        undefined,
        undefined,
        (col) => {
          const meta = this.colliderMeta.get(col.handle);
          if (meta !== undefined && query.ignoreEntityId !== undefined) {
            if (meta.entityId === query.ignoreEntityId) return false;
          }
          if (meta !== undefined && (meta.maskBit & mask) === 0) {
            return false;
          }
          return true;
        }
      );

      if (hit !== null) {
        const meta = this.colliderMeta.get(hit.collider.handle);
        const toi = hit.timeOfImpact;
        let bodyHandle: BodyHandle | null = null;
        if (meta?.vehicleHandle !== undefined) {
          bodyHandle = this.vehicles.get(meta.vehicleHandle)?.bodyHandle ?? null;
        } else if (meta?.characterHandle !== undefined) {
          bodyHandle = this.characters.get(meta.characterHandle)?.bodyHandle ?? null;
        }

        return {
          hit: true,
          entityId: meta?.entityId ?? null,
          bodyHandle,
          distanceMeters: toi,
          point: {
            x: query.origin.x + this.scratchNormDir.x * toi,
            y: query.origin.y + this.scratchNormDir.y * toi,
            z: query.origin.z + this.scratchNormDir.z * toi,
          },
          normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
          material: meta?.material ?? 'asphalt',
        };
      }
      return NO_HIT;
    }

    // Deterministic fallback raycast against registered static chunk trimeshes + vehicles + characters
    return this.raycastFallback(query, this.scratchNormDir, maxDist, mask);
  };

  private raycastFallback(
    query: RaycastQuery,
    dir: Vec3,
    maxDist: number,
    mask: number
  ): RaycastHit {
    let bestT = maxDist + 1;
    let bestHit: RaycastHit = NO_HIT;

    // 1. Static chunk trimeshes
    if ((mask & COLLISION_MASK_WORLD) !== 0) {
      for (const chunk of this.chunks.values()) {
        if (!rayIntersectsAabb(query.origin, dir, maxDist, chunk)) continue;
        const { vertices, indices } = chunk;
        for (let i = 0; i < indices.length; i += 3) {
          const i0 = (indices[i] ?? 0) * 3;
          const i1 = (indices[i + 1] ?? 0) * 3;
          const i2 = (indices[i + 2] ?? 0) * 3;

          const hitRes = intersectRayTriangle(
            query.origin,
            dir,
            vertices[i0] ?? 0,
            vertices[i0 + 1] ?? 0,
            vertices[i0 + 2] ?? 0,
            vertices[i1] ?? 0,
            vertices[i1 + 1] ?? 0,
            vertices[i1 + 2] ?? 0,
            vertices[i2] ?? 0,
            vertices[i2 + 1] ?? 0,
            vertices[i2 + 2] ?? 0
          );

          if (hitRes !== null && hitRes.t >= 0 && hitRes.t < bestT) {
            bestT = hitRes.t;
            bestHit = {
              hit: true,
              entityId: 0 as EntityId,
              bodyHandle: null,
              distanceMeters: hitRes.t,
              point: {
                x: query.origin.x + dir.x * hitRes.t,
                y: query.origin.y + dir.y * hitRes.t,
                z: query.origin.z + dir.z * hitRes.t,
              },
              normal: { x: hitRes.nx, y: hitRes.ny, z: hitRes.nz },
              material: chunk.material,
            };
          }
        }
      }
    }

    // 2. Vehicles (OBB intersection)
    if ((mask & COLLISION_MASK_VEHICLE) !== 0) {
      for (const vehicle of this.vehicles.values()) {
        if (query.ignoreEntityId !== undefined && vehicle.entityId === query.ignoreEntityId) {
          continue;
        }
        const vPos = vehicle.getPosition();
        const vRot = vehicle.getRotation();
        this.scratchRelOrigin.x = query.origin.x - vPos.x;
        this.scratchRelOrigin.y = query.origin.y - vPos.y;
        this.scratchRelOrigin.z = query.origin.z - vPos.z;
        rotateVec3ByInvQuat(this.scratchRelOrigin, vRot, this.scratchLocalOrigin);
        rotateVec3ByInvQuat(dir, vRot, this.scratchLocalDir);

        const he = vehicle.spec.halfExtents;
        const boxHit = intersectRayLocalBox(
          this.scratchLocalOrigin,
          this.scratchLocalDir,
          he.x,
          he.y,
          he.z
        );
        if (boxHit !== null && boxHit.t >= 0 && boxHit.t < bestT) {
          bestT = boxHit.t;
          rotateVec3ByQuat(
            { x: boxHit.nx, y: boxHit.ny, z: boxHit.nz },
            vRot,
            this.scratchWorldNormal
          );
          bestHit = {
            hit: true,
            entityId: vehicle.entityId,
            bodyHandle: vehicle.bodyHandle,
            distanceMeters: boxHit.t,
            point: {
              x: query.origin.x + dir.x * boxHit.t,
              y: query.origin.y + dir.y * boxHit.t,
              z: query.origin.z + dir.z * boxHit.t,
            },
            normal: {
              x: this.scratchWorldNormal.x,
              y: this.scratchWorldNormal.y,
              z: this.scratchWorldNormal.z,
            },
            material: 'metal',
          };
        }
      }
    }

    // 3. Characters (capsule AABB approximation)
    if ((mask & COLLISION_MASK_CHARACTER) !== 0) {
      for (const charCtrl of this.characters.values()) {
        if (query.ignoreEntityId !== undefined && charCtrl.entityId === query.ignoreEntityId) {
          continue;
        }
        if (charCtrl.getActiveVehicle() !== null) continue;
        const cPos = charCtrl.getPosition();
        const relOrigin: Vec3 = {
          x: query.origin.x - cPos.x,
          y: query.origin.y - cPos.y,
          z: query.origin.z - cPos.z,
        };
        const boxHit = intersectRayLocalBox(
          relOrigin,
          dir,
          charCtrl.radiusMeters,
          charCtrl.heightMeters * 0.5,
          charCtrl.radiusMeters
        );
        if (boxHit !== null && boxHit.t >= 0 && boxHit.t < bestT) {
          bestT = boxHit.t;
          bestHit = {
            hit: true,
            entityId: charCtrl.entityId,
            bodyHandle: charCtrl.bodyHandle,
            distanceMeters: boxHit.t,
            point: {
              x: query.origin.x + dir.x * boxHit.t,
              y: query.origin.y + dir.y * boxHit.t,
              z: query.origin.z + dir.z * boxHit.t,
            },
            normal: { x: boxHit.nx, y: boxHit.ny, z: boxHit.nz },
            material: 'foliage',
          };
        }
      }
    }

    return bestHit;
  }

  step(dtInput: number): {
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
    readonly activeEntityCount: number;
  } {
    if (this.disposed) {
      return {
        tick: this.tick,
        stepDurationMs: 0,
        vehicleTelemetry: [],
        characterStates: [],
        collisions: [],
        damagedVehicles: [],
        activeEntityCount: 0,
      };
    }

    const startMs = performance.now();
    const dt = clamp(dtInput, 1 / 240, 0.05);
    this.simTimeSec += dt;
    this.tick++;

    // 1. Step vehicles
    for (const vehicle of this.vehicles.values()) {
      vehicle.step(dt, this.roadWetness, this.raycastSync, this.sabBuffers, this.heightWater);
    }

    // 2. Step characters
    for (const charCtrl of this.characters.values()) {
      const vehHandle = charCtrl.getActiveVehicle();
      if (vehHandle !== null) {
        const veh = this.vehicles.get(vehHandle);
        const mountedState =
          veh !== undefined
            ? { pos: veh.getPosition(), rot: veh.getRotation(), vel: veh.getVelocity() }
            : undefined;
        charCtrl.step(dt, this.simTimeSec, this.heightWater, this.raycastSync, mountedState);
      } else {
        charCtrl.step(dt, this.simTimeSec, this.heightWater, this.raycastSync);
      }
    }

    // 3. Step Rapier world & collect collision events
    const collisions: CollisionEvent[] = [];
    const damagedVehicles: {
      readonly vehicleEntity: EntityId;
      readonly vehicleHandle: VehicleHandle;
      readonly impactSpeedMs: number;
      readonly healthRemaining: number;
    }[] = [];

    if (this.world !== null && this.eventQueue !== null) {
      this.world.timestep = dt;
      this.world.step(this.eventQueue);

      this.eventQueue.drainContactForceEvents((ev) => {
        const metaA = this.colliderMeta.get(ev.collider1());
        const metaB = this.colliderMeta.get(ev.collider2());
        if (!metaA || !metaB) return;

        const forceDir = ev.maxForceDirection();
        const impulseNs = ev.totalForceMagnitude() * dt;
        const contactPoint = this.estimateContactPoint(metaA, metaB);

        collisions.push({
          entityA: metaA.entityId,
          entityB: metaB.entityId,
          impulse: impulseNs,
          point: contactPoint,
          normal: { x: forceDir.x, y: forceDir.y, z: forceDir.z },
        });

        this.processVehicleImpact(metaA, impulseNs, contactPoint, damagedVehicles);
        this.processVehicleImpact(metaB, impulseNs, contactPoint, damagedVehicles);
      });

      this.eventQueue.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const metaA = this.colliderMeta.get(h1);
        const metaB = this.colliderMeta.get(h2);
        if (!metaA || !metaB) return;

        // High-speed vehicle -> pedestrian/character impact check
        if (metaA.kind === 'vehicle' && metaB.kind === 'character') {
          this.handleVehicleCharacterCollision(metaA, metaB, collisions);
        } else if (metaB.kind === 'vehicle' && metaA.kind === 'character') {
          this.handleVehicleCharacterCollision(metaB, metaA, collisions);
        }
      });
    } else {
      // Deterministic fallback vehicle-vehicle and vehicle-character collision resolution
      this.resolveDeterministicCollisions(dt, collisions, damagedVehicles);
    }

    // 4. Write double-buffered TransformStateSAB
    const slotBuffer = this.sabBuffers.beginStep();
    let activeCount = 0;

    const vehicleTelemetry: VehicleRuntimeTelemetry[] = [];
    for (const vehicle of this.vehicles.values()) {
      const p = vehicle.getPosition();
      const r = vehicle.getRotation();
      const v = vehicle.getVelocity();
      const entitySlot = (vehicle.entityId as number) % this.sabBuffers.maxEntities;
      this.sabBuffers.writeEntityTransform(
        slotBuffer,
        entitySlot,
        p.x,
        p.y,
        p.z,
        r.x,
        r.y,
        r.z,
        r.w,
        v.x,
        v.y,
        v.z
      );
      activeCount++;
      vehicleTelemetry.push(vehicle.getTelemetry());
    }

    const characterStates: CharacterStateSnapshot[] = [];
    for (const charCtrl of this.characters.values()) {
      const p = charCtrl.getPosition();
      const r = charCtrl.getRotation();
      const v = charCtrl.getVelocity();
      const entitySlot = (charCtrl.entityId as number) % this.sabBuffers.maxEntities;
      this.sabBuffers.writeEntityTransform(
        slotBuffer,
        entitySlot,
        p.x,
        p.y,
        p.z,
        r.x,
        r.y,
        r.z,
        r.w,
        v.x,
        v.y,
        v.z
      );
      activeCount++;
      characterStates.push(charCtrl.getStateSnapshot());
    }

    this.sabBuffers.commitStep(activeCount, this.tick);
    const stepDurationMs = performance.now() - startMs;

    return {
      tick: this.tick,
      stepDurationMs,
      vehicleTelemetry,
      characterStates,
      collisions,
      damagedVehicles,
      activeEntityCount: activeCount,
    };
  }

  private estimateContactPoint(metaA: ColliderMeta, metaB: ColliderMeta): Vec3 {
    const posA = this.getMetaPosition(metaA);
    const posB = this.getMetaPosition(metaB);
    if (posA !== null && posB !== null) {
      return {
        x: (posA.x + posB.x) * 0.5,
        y: (posA.y + posB.y) * 0.5,
        z: (posA.z + posB.z) * 0.5,
      };
    }
    return posA ?? posB ?? { x: 0, y: 0, z: 0 };
  }

  private getMetaPosition(meta: ColliderMeta): Vec3 | null {
    if (meta.vehicleHandle !== undefined) {
      return this.vehicles.get(meta.vehicleHandle)?.getPosition() ?? null;
    }
    if (meta.characterHandle !== undefined) {
      return this.characters.get(meta.characterHandle)?.getPosition() ?? null;
    }
    return null;
  }

  private processVehicleImpact(
    meta: ColliderMeta,
    impulseNs: number,
    contactPoint: Vec3,
    outDamaged: {
      readonly vehicleEntity: EntityId;
      readonly vehicleHandle: VehicleHandle;
      readonly impactSpeedMs: number;
      readonly healthRemaining: number;
    }[]
  ): void {
    if (meta.kind !== 'vehicle' || meta.vehicleHandle === undefined) return;
    const vehicle = this.vehicles.get(meta.vehicleHandle);
    if (!vehicle) return;

    const res = vehicle.applyCollisionImpact(impulseNs, contactPoint);
    if (res.damaged) {
      outDamaged.push({
        vehicleEntity: vehicle.entityId,
        vehicleHandle: vehicle.handle,
        impactSpeedMs: res.impactSpeedMs,
        healthRemaining: vehicle.getDamageState().chassisHealth,
      });
    }
  }

  private handleVehicleCharacterCollision(
    vehMeta: ColliderMeta,
    charMeta: ColliderMeta,
    outCollisions: CollisionEvent[]
  ): void {
    if (vehMeta.vehicleHandle === undefined || charMeta.characterHandle === undefined) return;
    const vehicle = this.vehicles.get(vehMeta.vehicleHandle);
    const charCtrl = this.characters.get(charMeta.characterHandle);
    if (!vehicle || !charCtrl) return;

    const vv = vehicle.getVelocity();
    const cv = charCtrl.getVelocity();
    const relVx = vv.x - cv.x;
    const relVy = vv.y - cv.y;
    const relVz = vv.z - cv.z;
    const relSpeed = Math.hypot(relVx, relVy, relVz);
    if (relSpeed < 2.0) return;

    const invS = 1 / relSpeed;
    const normal: Vec3 = { x: relVx * invS, y: 0.25, z: relVz * invS };
    const impulse = relSpeed * charCtrl.massKg;
    const cPos = charCtrl.getPosition();

    outCollisions.push({
      entityA: vehicle.entityId,
      entityB: charCtrl.entityId,
      impulse,
      point: cPos,
      normal,
    });

    charCtrl.onImpactSpeedDelta(relSpeed, normal);
  }

  private resolveDeterministicCollisions(
    _dt: number,
    outCollisions: CollisionEvent[],
    outDamaged: {
      readonly vehicleEntity: EntityId;
      readonly vehicleHandle: VehicleHandle;
      readonly impactSpeedMs: number;
      readonly healthRemaining: number;
    }[]
  ): void {
    const vehList = Array.from(this.vehicles.values());
    for (let i = 0; i < vehList.length; i++) {
      const a = vehList[i];
      if (!a) continue;
      const pa = a.getPosition();
      const va = a.getVelocity();
      const ra = Math.max(a.spec.halfExtents.x, a.spec.halfExtents.z) * 0.85;

      // Vehicle-Vehicle
      for (let j = i + 1; j < vehList.length; j++) {
        const b = vehList[j];
        if (!b) continue;
        const pb = b.getPosition();
        const vb = b.getVelocity();
        const rb = Math.max(b.spec.halfExtents.x, b.spec.halfExtents.z) * 0.85;
        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const dist = Math.hypot(dx, dz);
        const minDist = ra + rb;
        if (dist < minDist && dist > 1e-4) {
          const nx = dx / dist;
          const nz = dz / dist;
          const relSpeed = Math.max(0, (va.x - vb.x) * nx + (va.z - vb.z) * nz);
          if (relSpeed > 0.5) {
            const reducedMass = (a.spec.massKg * b.spec.massKg) / (a.spec.massKg + b.spec.massKg);
            const impulse = relSpeed * reducedMass * 1.2;
            const point: Vec3 = {
              x: (pa.x + pb.x) * 0.5,
              y: (pa.y + pb.y) * 0.5,
              z: (pa.z + pb.z) * 0.5,
            };
            a.applyImpulse({ x: -nx * impulse, y: 0, z: -nz * impulse });
            b.applyImpulse({ x: nx * impulse, y: 0, z: nz * impulse });

            outCollisions.push({
              entityA: a.entityId,
              entityB: b.entityId,
              impulse,
              point,
              normal: { x: nx, y: 0, z: nz },
            });

            const da = a.applyCollisionImpact(impulse, point);
            if (da.damaged) {
              outDamaged.push({
                vehicleEntity: a.entityId,
                vehicleHandle: a.handle,
                impactSpeedMs: da.impactSpeedMs,
                healthRemaining: a.getDamageState().chassisHealth,
              });
            }
            const db = b.applyCollisionImpact(impulse, point);
            if (db.damaged) {
              outDamaged.push({
                vehicleEntity: b.entityId,
                vehicleHandle: b.handle,
                impactSpeedMs: db.impactSpeedMs,
                healthRemaining: b.getDamageState().chassisHealth,
              });
            }
          }
        }
      }

      // Vehicle-Character
      for (const charCtrl of this.characters.values()) {
        if (charCtrl.getActiveVehicle() !== null) continue;
        const pc = charCtrl.getPosition();
        const dx = pc.x - pa.x;
        const dy = Math.abs(pc.y - pa.y);
        const dz = pc.z - pa.z;
        if (dy > a.spec.halfExtents.y + charCtrl.heightMeters * 0.6) continue;
        const dist = Math.hypot(dx, dz);
        const minDist = ra + charCtrl.radiusMeters;
        if (dist < minDist && dist > 1e-4) {
          const cv = charCtrl.getVelocity();
          const relSpeed = Math.hypot(va.x - cv.x, va.z - cv.z);
          if (relSpeed > 1.5) {
            const nx = dx / dist;
            const nz = dz / dist;
            const normal: Vec3 = { x: nx, y: 0.3, z: nz };
            const impulse = relSpeed * charCtrl.massKg;
            outCollisions.push({
              entityA: a.entityId,
              entityB: charCtrl.entityId,
              impulse,
              point: pc,
              normal,
            });
            charCtrl.onImpactSpeedDelta(relSpeed, normal);
          }
        }
      }
    }
  }

  getActiveReadTransformBuffer(): Float32Array {
    return this.sabBuffers.getActiveReadBuffer();
  }

  getWheelBufferView(): Float32Array {
    return this.sabBuffers.getWheelDataView();
  }

  getTransformStride(): number {
    return TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const handle of Array.from(this.vehicles.keys())) {
      this.destroyVehicle(handle);
    }
    for (const handle of Array.from(this.characters.keys())) {
      this.destroyCharacter(handle);
    }
    for (const key of Array.from(this.chunks.keys())) {
      this.unregisterStaticChunkCollider(key);
    }

    if (this.eventQueue !== null) {
      this.eventQueue.free();
      this.eventQueue = null;
    }
    if (this.world !== null) {
      this.world.free();
      this.world = null;
    }
    this.rapier = null;
  }
}

function rayIntersectsAabb(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  box: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
): boolean {
  let tmin = 0;
  let tmax = maxDist;

  const axes: readonly [number, number, number, number][] = [
    [origin.x, dir.x, box.minX, box.maxX],
    [origin.y, dir.y, box.minY, box.maxY],
    [origin.z, dir.z, box.minZ, box.maxZ],
  ];

  for (let i = 0; i < 3; i++) {
    const axis = axes[i];
    if (!axis) continue;
    const [o, d, minB, maxB] = axis;
    if (Math.abs(d) < 1e-8) {
      if (o < minB || o > maxB) return false;
    } else {
      const invD = 1 / d;
      let t1 = (minB - o) * invD;
      let t2 = (maxB - o) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  return true;
}

function intersectRayTriangle(
  origin: Vec3,
  dir: Vec3,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): { readonly t: number; readonly nx: number; readonly ny: number; readonly nz: number } | null {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  const px = dir.y * e2z - dir.z * e2y;
  const py = dir.z * e2x - dir.x * e2z;
  const pz = dir.x * e2y - dir.y * e2x;

  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-7) return null;

  const invDet = 1 / det;
  const tx = origin.x - ax;
  const ty = origin.y - ay;
  const tz = origin.z - az;

  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < 0 || u > 1) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;

  const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
  if (v < 0 || u + v > 1) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  if (t < 0) return null;

  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-8) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }
  if (nx * dir.x + ny * dir.y + nz * dir.z > 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }

  return { t, nx, ny, nz };
}

function intersectRayLocalBox(
  origin: Vec3,
  dir: Vec3,
  hx: number,
  hy: number,
  hz: number
): { readonly t: number; readonly nx: number; readonly ny: number; readonly nz: number } | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  let hitNx = 0;
  let hitNy = 1;
  let hitNz = 0;

  const axes: readonly [number, number, number, number, number, number][] = [
    [origin.x, dir.x, -hx, hx, 1, 0],
    [origin.y, dir.y, -hy, hy, 0, 1],
    [origin.z, dir.z, -hz, hz, 0, 0],
  ];

  for (let i = 0; i < 3; i++) {
    const axis = axes[i];
    if (!axis) continue;
    const [o, d, minB, maxB] = axis;
    if (Math.abs(d) < 1e-8) {
      if (o < minB || o > maxB) return null;
    } else {
      const invD = 1 / d;
      let t1 = (minB - o) * invD;
      let t2 = (maxB - o) * invD;
      let sign = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        sign = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        hitNx = i === 0 ? sign : 0;
        hitNy = i === 1 ? sign : 0;
        hitNz = i === 2 ? sign : 0;
      }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax || tmax < 0) return null;
    }
  }

  if (tmin < 0) return null;
  return { t: tmin, nx: hitNx, ny: hitNy, nz: hitNz };
}
