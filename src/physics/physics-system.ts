import {
  ECS_LIMITS,
  PERFORMANCE_BUDGET,
  type BodyHandle,
  type CharacterHandle,
  type CharacterInput,
  type CharacterStateSnapshot,
  type CollisionEvent,
  type EntityId,
  type IEventBus,
  type IPhysicsSystem,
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
import { PhysicsSABBufferPair } from './sab-sync.js';
import { PhysicsSimulationCore } from './simulation-core.js';
import type {
  PhysicsBackendMode,
  PhysicsStepOutput,
  PhysicsSystemOptions,
  PhysicsWorkerRequest,
  PhysicsWorkerResponse,
} from './types.js';

interface CachedRaycastEntry {
  readonly hit: RaycastHit;
  readonly tick: number;
}

const DEFAULT_NO_HIT: RaycastHit = {
  hit: false,
  entityId: null,
  bodyHandle: null,
  distanceMeters: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  material: 'asphalt',
};

export class PhysicsSystem implements IPhysicsSystem {
  readonly name = 'PhysicsSystem';

  isWorkerReady = false;
  lastStepDurationMs = 0;

  private readonly options: PhysicsSystemOptions;
  private readonly maxEntities: number;
  private readonly maxVehicles: number;
  private readonly fixedStepSeconds: number;
  private readonly eventBus: IEventBus | null;

  private readonly sabBuffers: PhysicsSABBufferPair;
  private heightWaterSAB: SharedArrayBuffer | null;
  private backendMode: PhysicsBackendMode = 'main-deterministic';

  private worker: Worker | null = null;
  private fallbackCore: PhysicsSimulationCore | null = null;
  // Mirror core used solely for synchronous raycast fallback when running in worker mode
  private syncQueryMirror: PhysicsSimulationCore | null = null;

  private nextRequestId = 1;
  private nextVehicleHandle = 1;
  private nextCharacterHandle = 1;
  private nextVehicleSlot = 0;
  private readonly freeVehicleSlots: number[] = [];
  private readonly vehicleSlotByHandle = new Map<VehicleHandle, number>();

  private pendingStepMessages = 0;
  private currentTick = 0;
  private disposed = false;

  private readonly pendingVehicleCreations = new Map<
    number,
    (handle: VehicleHandle) => void
  >();
  private readonly pendingCharacterCreations = new Map<
    number,
    (handle: CharacterHandle) => void
  >();
  private readonly pendingRaycasts = new Map<number, (hit: RaycastHit) => void>();

  private readonly vehicleTelemetryCache = new Map<VehicleHandle, VehicleRuntimeTelemetry>();
  private readonly characterStateCache = new Map<CharacterHandle, CharacterStateSnapshot>();
  private readonly raycastCache = new Map<string, CachedRaycastEntry>();

  constructor(options: PhysicsSystemOptions = {}) {
    this.options = options;
    this.maxEntities = options.maxEntities ?? ECS_LIMITS.MAX_ENTITIES;
    this.maxVehicles = options.maxVehicles ?? ECS_LIMITS.MAX_VEHICLES;
    this.fixedStepSeconds = options.fixedStepSeconds ?? PERFORMANCE_BUDGET.fixedStepSeconds;
    this.eventBus = options.eventBus ?? null;
    this.heightWaterSAB = options.heightWaterSAB ?? null;

    this.sabBuffers = new PhysicsSABBufferPair(
      options.transformSAB ?? null,
      options.wheelSAB ?? null,
      this.maxEntities,
      this.maxVehicles
    );
  }

  get mode(): PhysicsBackendMode {
    return this.backendMode;
  }

  get transformBuffer(): SharedArrayBuffer | ArrayBuffer {
    return this.sabBuffers.transformBuffer;
  }

  get wheelBuffer(): SharedArrayBuffer | ArrayBuffer {
    return this.sabBuffers.wheelBuffer;
  }

  get isUsingSharedBuffers(): boolean {
    return this.sabBuffers.isShared;
  }

  async init(): Promise<void> {
    if (this.isWorkerReady) return;
    this.disposed = false;

    const canTryWorker =
      (this.options.preferWorker ?? true) && typeof Worker !== 'undefined';

    if (canTryWorker) {
      const booted = await this.tryBootWorker();
      if (booted) {
        // Lightweight deterministic mirror for synchronous raycastSyncCached misses
        this.syncQueryMirror = new PhysicsSimulationCore({
          transformSAB: null,
          wheelSAB: null,
          heightWaterSAB: this.heightWaterSAB,
          maxEntities: this.maxEntities,
          maxVehicles: this.maxVehicles,
          fixedStepSeconds: this.fixedStepSeconds,
          ...(this.options.getGroundHeightAt !== undefined
            ? { getGroundHeightAt: this.options.getGroundHeightAt }
            : {}),
          ...(this.options.getWaterDepthAt !== undefined
            ? { getWaterDepthAt: this.options.getWaterDepthAt }
            : {}),
          forceDeterministicFallback: true,
        });
        await this.syncQueryMirror.init(true);
        this.isWorkerReady = true;
        return;
      }
    }

    // Automatic main-thread fallback (Rapier WASM if supported, else deterministic TS)
    await this.bootMainThreadFallback();
    this.isWorkerReady = true;
  }

  private async tryBootWorker(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const timeoutMs = this.options.workerBootTimeoutMs ?? 2500;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        if (!ok && this.worker !== null) {
          this.worker.terminate();
          this.worker = null;
        }
        resolve(ok);
      };

      try {
        const worker = new Worker(new URL('./physics.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker = worker;

        const initReqId = this.nextRequestId++;

        worker.onmessage = (event: MessageEvent<PhysicsWorkerResponse>) => {
          const msg = event.data;
          if (!settled) {
            if (msg.type === 'init:ready' && msg.requestId === initReqId) {
              this.backendMode = msg.mode;
              finish(true);
              return;
            }
            if (msg.type === 'init:error' && msg.requestId === initReqId) {
              finish(false);
              return;
            }
          }
          this.handleWorkerResponse(msg);
        };

        worker.onerror = () => {
          finish(false);
        };

        timerId = setTimeout(() => {
          finish(false);
        }, timeoutMs);

        const initMsg: PhysicsWorkerRequest = {
          type: 'init',
          requestId: initReqId,
          payload: {
            transformSAB: this.sabBuffers.isShared
              ? (this.sabBuffers.transformBuffer as SharedArrayBuffer)
              : null,
            wheelSAB: this.sabBuffers.isShared
              ? (this.sabBuffers.wheelBuffer as SharedArrayBuffer)
              : null,
            heightWaterSAB: this.heightWaterSAB,
            maxEntities: this.maxEntities,
            maxVehicles: this.maxVehicles,
            fixedStepSeconds: this.fixedStepSeconds,
          },
        };
        worker.postMessage(initMsg);
      } catch {
        finish(false);
      }
    });
  }

  private async bootMainThreadFallback(): Promise<void> {
    this.fallbackCore = new PhysicsSimulationCore({
      transformSAB: this.sabBuffers.isShared
        ? (this.sabBuffers.transformBuffer as SharedArrayBuffer)
        : null,
      wheelSAB: this.sabBuffers.isShared
        ? (this.sabBuffers.wheelBuffer as SharedArrayBuffer)
        : null,
      heightWaterSAB: this.heightWaterSAB,
      maxEntities: this.maxEntities,
      maxVehicles: this.maxVehicles,
      fixedStepSeconds: this.fixedStepSeconds,
      ...(this.options.getGroundHeightAt !== undefined
        ? { getGroundHeightAt: this.options.getGroundHeightAt }
        : {}),
      ...(this.options.getWaterDepthAt !== undefined
        ? { getWaterDepthAt: this.options.getWaterDepthAt }
        : {}),
    });

    this.backendMode = await this.fallbackCore.init(false);
  }

  private postToWorker(msg: PhysicsWorkerRequest): void {
    this.worker?.postMessage(msg);
  }

  private handleWorkerResponse(msg: PhysicsWorkerResponse): void {
    switch (msg.type) {
      case 'vehicle:created': {
        const cb = this.pendingVehicleCreations.get(msg.requestId);
        if (cb !== undefined) {
          this.pendingVehicleCreations.delete(msg.requestId);
          cb(msg.handle);
        }
        break;
      }

      case 'character:created': {
        const cb = this.pendingCharacterCreations.get(msg.requestId);
        if (cb !== undefined) {
          this.pendingCharacterCreations.delete(msg.requestId);
          cb(msg.handle);
        }
        break;
      }

      case 'raycast:result': {
        const cb = this.pendingRaycasts.get(msg.requestId);
        if (cb !== undefined) {
          this.pendingRaycasts.delete(msg.requestId);
          cb(msg.hit);
        }
        break;
      }

      case 'vehicle:telemetry': {
        this.vehicleTelemetryCache.set(msg.telemetry.handle, msg.telemetry);
        break;
      }

      case 'character:state': {
        this.characterStateCache.set(msg.state.handle, msg.state);
        break;
      }

      case 'step:done': {
        this.pendingStepMessages = Math.max(0, this.pendingStepMessages - 1);
        this.ingestStepOutput(msg.output);
        break;
      }

      case 'init:ready':
      case 'init:error':
        break;
    }
  }

  private ingestStepOutput(output: PhysicsStepOutput): void {
    this.currentTick = output.tick;
    this.lastStepDurationMs = output.stepDurationMs;

    if (
      !this.sabBuffers.isShared &&
      output.transformFallback !== undefined &&
      output.wheelFallback !== undefined
    ) {
      this.sabBuffers.applyFallbackStepBuffers(
        output.transformFallback,
        output.activeEntityCount ?? 0,
        output.wheelFallback,
        output.tick
      );
    }

    for (let i = 0; i < output.vehicleTelemetry.length; i++) {
      const t = output.vehicleTelemetry[i];
      if (t !== undefined) {
        this.vehicleTelemetryCache.set(t.handle, t);
      }
    }

    for (let i = 0; i < output.characterStates.length; i++) {
      const c = output.characterStates[i];
      if (c !== undefined) {
        this.characterStateCache.set(c.handle, c);
      }
    }

    if (this.eventBus !== null) {
      for (let i = 0; i < output.collisions.length; i++) {
        const col = output.collisions[i];
        if (col !== undefined) {
          this.emitCollisionEvent(col);
        }
      }
      for (let i = 0; i < output.damagedVehicles.length; i++) {
        const dmg = output.damagedVehicles[i];
        if (dmg !== undefined) {
          this.eventBus.emit('vehicle:damaged', dmg);
        }
      }
    }

    // Periodically prune stale raycast cache entries
    if (this.currentTick % 30 === 0 && this.raycastCache.size > 256) {
      this.raycastCache.clear();
    }
  }

  private emitCollisionEvent(col: CollisionEvent): void {
    this.eventBus?.emit('collision', {
      entityA: col.entityA,
      entityB: col.entityB,
      bodyA: (col.entityA as number) as BodyHandle,
      bodyB: (col.entityB as number) as BodyHandle,
      impulse: col.impulse,
      point: col.point,
      normal: col.normal,
    });
  }

  fixedUpdate(fixedDt: number): void {
    if (!this.isWorkerReady || this.disposed) return;

    if (this.worker !== null) {
      if (this.pendingStepMessages < 2) {
        this.pendingStepMessages++;
        this.postToWorker({ type: 'step', dt: fixedDt });
      }
      return;
    }

    if (this.fallbackCore !== null) {
      const output = this.fallbackCore.step(fixedDt);
      if (!this.sabBuffers.isShared) {
        // Mirror fallback buffers into PhysicsSystem's buffer pair if separate
        const coreSab = this.fallbackCore.getSABBuffers();
        if (coreSab !== this.sabBuffers) {
          this.sabBuffers.applyFallbackStepBuffers(
            coreSab.getActiveReadBuffer(),
            output.activeEntityCount,
            coreSab.getWheelDataView(),
            output.tick
          );
        }
      }
      this.ingestStepOutput(output);
    }
  }

  private allocateVehicleSlot(): number {
    const recycled = this.freeVehicleSlots.pop();
    if (recycled !== undefined) return recycled;
    const slot = this.nextVehicleSlot;
    this.nextVehicleSlot = (this.nextVehicleSlot + 1) % this.maxVehicles;
    return slot;
  }

  async createVehicle(
    entityId: EntityId,
    spec: VehicleSpec,
    position: Vec3,
    rotation: Quat
  ): Promise<VehicleHandle> {
    if (!this.isWorkerReady) {
      await this.init();
    }

    const handle = (this.nextVehicleHandle++) as VehicleHandle;
    const slotIndex = this.allocateVehicleSlot();
    this.vehicleSlotByHandle.set(handle, slotIndex);

    if (this.worker !== null) {
      const requestId = this.nextRequestId++;
      this.syncQueryMirror?.createVehicle(entityId, handle, spec, position, rotation, slotIndex);
      return new Promise<VehicleHandle>((resolve) => {
        this.pendingVehicleCreations.set(requestId, resolve);
        this.postToWorker({
          type: 'createVehicle',
          requestId,
          entityId,
          handle,
          slotIndex,
          spec,
          position,
          rotation,
        });
      });
    }

    if (this.fallbackCore !== null) {
      this.fallbackCore.createVehicle(entityId, handle, spec, position, rotation, slotIndex);
      const initialTelemetry = this.fallbackCore.getVehicleTelemetry(handle);
      if (initialTelemetry !== null) {
        this.vehicleTelemetryCache.set(handle, initialTelemetry);
      }
    }
    return handle;
  }

  destroyVehicle(handle: VehicleHandle): void {
    this.vehicleTelemetryCache.delete(handle);
    const slotIndex = this.vehicleSlotByHandle.get(handle);
    if (slotIndex !== undefined) {
      this.vehicleSlotByHandle.delete(handle);
      this.freeVehicleSlots.push(slotIndex);
    }
    if (this.worker !== null) {
      this.syncQueryMirror?.destroyVehicle(handle);
      this.postToWorker({ type: 'destroyVehicle', handle });
      return;
    }
    this.fallbackCore?.destroyVehicle(handle);
  }

  setVehicleInput(handle: VehicleHandle, input: VehicleInput): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'setVehicleInput', handle, input });
      return;
    }
    this.fallbackCore?.setVehicleInput(handle, input);
  }

  setVehicleBoost(handle: VehicleHandle, active: boolean): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'setVehicleBoost', handle, active });
      return;
    }
    this.fallbackCore?.setVehicleBoost(handle, active);
  }

  repairVehicle(handle: VehicleHandle): void {
    if (this.worker !== null) {
      const cached = this.vehicleTelemetryCache.get(handle);
      if (cached !== undefined) {
        this.vehicleTelemetryCache.set(handle, {
          ...cached,
          damage: {
            chassisHealth: 100,
            engineHealth: 100,
            detachedParts: [],
            headlightLeftBroken: false,
            headlightRightBroken: false,
          },
        });
      }
      this.postToWorker({ type: 'repairVehicle', handle });
      return;
    }
    if (this.fallbackCore !== null) {
      const updated = this.fallbackCore.repairVehicle(handle);
      if (updated !== null) {
        this.vehicleTelemetryCache.set(handle, updated);
      }
    }
  }

  teleportVehicle(
    handle: VehicleHandle,
    position: Vec3,
    rotation: Quat = { x: 0, y: 0, z: 0, w: 1 }
  ): void {
    if (this.worker !== null) {
      const mirrorTel = this.syncQueryMirror?.teleportVehicle(handle, position, rotation);
      const cached = mirrorTel ?? this.vehicleTelemetryCache.get(handle);
      if (cached !== undefined) {
        this.vehicleTelemetryCache.set(handle, {
          ...cached,
          speedKmh: 0,
          rpm: 900,
          currentGear: 1,
          isDrifting: false,
          wheelContacts: [false, false, false, false],
          wheelCompressions: [0, 0, 0, 0],
        });
      }
      this.postToWorker({ type: 'vehicle:teleport', handle, position, rotation });
      return;
    }
    if (this.fallbackCore !== null) {
      const updated = this.fallbackCore.teleportVehicle(handle, position, rotation);
      if (updated !== null) {
        this.vehicleTelemetryCache.set(handle, updated);
      }
    }
  }

  getVehicleTelemetry(handle: VehicleHandle): VehicleRuntimeTelemetry | null {
    if (this.fallbackCore !== null) {
      return this.fallbackCore.getVehicleTelemetry(handle);
    }
    return this.vehicleTelemetryCache.get(handle) ?? null;
  }

  async createCharacter(
    entityId: EntityId,
    position: Vec3,
    radiusMeters: number,
    heightMeters: number
  ): Promise<CharacterHandle> {
    if (!this.isWorkerReady) {
      await this.init();
    }

    const handle = (this.nextCharacterHandle++) as CharacterHandle;
    const slotIndex = (entityId as number) % this.maxEntities;

    if (this.worker !== null) {
      const requestId = this.nextRequestId++;
      this.syncQueryMirror?.createCharacter(
        entityId,
        handle,
        position,
        radiusMeters,
        heightMeters,
        slotIndex
      );
      return new Promise<CharacterHandle>((resolve) => {
        this.pendingCharacterCreations.set(requestId, resolve);
        this.postToWorker({
          type: 'createCharacter',
          requestId,
          entityId,
          handle,
          slotIndex,
          position,
          radiusMeters,
          heightMeters,
        });
      });
    }

    if (this.fallbackCore !== null) {
      this.fallbackCore.createCharacter(
        entityId,
        handle,
        position,
        radiusMeters,
        heightMeters,
        slotIndex
      );
      const initialState = this.fallbackCore.getCharacterState(handle);
      if (initialState !== null) {
        this.characterStateCache.set(handle, initialState);
      }
    }
    return handle;
  }

  destroyCharacter(handle: CharacterHandle): void {
    this.characterStateCache.delete(handle);
    if (this.worker !== null) {
      this.syncQueryMirror?.destroyCharacter(handle);
      this.postToWorker({ type: 'destroyCharacter', handle });
      return;
    }
    this.fallbackCore?.destroyCharacter(handle);
  }

  setCharacterInput(handle: CharacterHandle, input: CharacterInput): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'setCharacterInput', handle, input });
      return;
    }
    this.fallbackCore?.setCharacterInput(handle, input);
  }

  getCharacterState(handle: CharacterHandle): CharacterStateSnapshot | null {
    if (this.fallbackCore !== null) {
      return this.fallbackCore.getCharacterState(handle);
    }
    return this.characterStateCache.get(handle) ?? null;
  }

  triggerRagdoll(handle: CharacterHandle, impulse: Vec3): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'triggerRagdoll', handle, impulse });
      return;
    }
    this.fallbackCore?.triggerRagdoll(handle, impulse);
  }

  recoverFromRagdoll(handle: CharacterHandle): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'recoverFromRagdoll', handle });
      return;
    }
    this.fallbackCore?.recoverFromRagdoll(handle);
  }

  teleportCharacter(handle: CharacterHandle, position: Vec3): void {
    if (this.worker !== null) {
      const mirrorState = this.syncQueryMirror?.teleportCharacter(handle, position);
      if (mirrorState !== null && mirrorState !== undefined) {
        this.characterStateCache.set(handle, mirrorState);
      } else {
        const cached = this.characterStateCache.get(handle);
        if (cached !== undefined) {
          this.characterStateCache.set(handle, {
            ...cached,
            position: { x: position.x, y: position.y, z: position.z },
            velocity: { x: 0, y: 0, z: 0 },
            isGrounded: false,
          });
        }
      }
      this.postToWorker({ type: 'character:teleport', handle, position });
      return;
    }
    if (this.fallbackCore !== null) {
      const updated = this.fallbackCore.teleportCharacter(handle, position);
      if (updated !== null) {
        this.characterStateCache.set(handle, updated);
      }
    }
  }

  mountCharacterInVehicle(
    character: CharacterHandle,
    vehicle: VehicleHandle,
    seatIndex: number
  ): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'mountCharacter', character, vehicle, seatIndex });
      return;
    }
    this.fallbackCore?.mountCharacterInVehicle(character, vehicle, seatIndex);
  }

  dismountCharacterFromVehicle(character: CharacterHandle): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'dismountCharacter', character });
      return;
    }
    this.fallbackCore?.dismountCharacterFromVehicle(character);
  }

  registerStaticChunkCollider(
    chunkKey: string,
    vertices: Float32Array,
    indices: Uint32Array,
    material: PhysicsMaterialType
  ): void {
    this.raycastCache.clear();
    if (this.worker !== null) {
      this.syncQueryMirror?.registerStaticChunkCollider(chunkKey, vertices, indices, material);
      // Copy buffers when posting to worker so main-thread callers keep ownership
      const vCopy = new Float32Array(vertices);
      const iCopy = new Uint32Array(indices);
      this.worker.postMessage(
        {
          type: 'registerChunk',
          chunkKey,
          vertices: vCopy,
          indices: iCopy,
          material,
        } satisfies PhysicsWorkerRequest,
        [vCopy.buffer, iCopy.buffer]
      );
      return;
    }
    this.fallbackCore?.registerStaticChunkCollider(chunkKey, vertices, indices, material);
  }

  unregisterStaticChunkCollider(chunkKey: string): void {
    this.raycastCache.clear();
    if (this.worker !== null) {
      this.syncQueryMirror?.unregisterStaticChunkCollider(chunkKey);
      this.postToWorker({ type: 'unregisterChunk', chunkKey });
      return;
    }
    this.fallbackCore?.unregisterStaticChunkCollider(chunkKey);
  }

  setRoadWetness(wetness: number): void {
    if (this.worker !== null) {
      this.postToWorker({ type: 'setRoadWetness', wetness });
      return;
    }
    this.fallbackCore?.setRoadWetness(wetness);
  }

  setHeightWaterSAB(sab: SharedArrayBuffer | null): void {
    this.heightWaterSAB = sab;
    this.syncQueryMirror?.setHeightWaterSAB(sab);
    if (this.worker !== null) {
      this.postToWorker({ type: 'setHeightWaterSAB', sab });
      return;
    }
    this.fallbackCore?.setHeightWaterSAB(sab);
  }

  async raycast(query: RaycastQuery): Promise<RaycastHit> {
    if (!this.isWorkerReady || this.disposed) {
      return DEFAULT_NO_HIT;
    }

    if (this.worker !== null) {
      const requestId = this.nextRequestId++;
      return new Promise<RaycastHit>((resolve) => {
        this.pendingRaycasts.set(requestId, (hit) => {
          this.raycastCache.set(makeRaycastCacheKey(query), {
            hit,
            tick: this.currentTick,
          });
          resolve(hit);
        });
        this.postToWorker({ type: 'raycast', requestId, query });
      });
    }

    if (this.fallbackCore !== null) {
      const hit = this.fallbackCore.raycastSync(query);
      this.raycastCache.set(makeRaycastCacheKey(query), {
        hit,
        tick: this.currentTick,
      });
      return hit;
    }

    return DEFAULT_NO_HIT;
  }

  raycastSyncCached(query: RaycastQuery): RaycastHit {
    if (!this.isWorkerReady || this.disposed) {
      return DEFAULT_NO_HIT;
    }

    if (this.fallbackCore !== null) {
      return this.fallbackCore.raycastSync(query);
    }

    const key = makeRaycastCacheKey(query);
    const cached = this.raycastCache.get(key);
    if (cached !== undefined && this.currentTick - cached.tick <= 2) {
      return cached.hit;
    }

    // Prime async worker cache and return immediate synchronous chunk/entity query from mirror
    void this.raycast(query);
    if (this.syncQueryMirror !== null) {
      const mirrorHit = this.syncQueryMirror.raycastSync(query);
      this.raycastCache.set(key, { hit: mirrorHit, tick: this.currentTick });
      return mirrorHit;
    }

    return cached?.hit ?? DEFAULT_NO_HIT;
  }

  applyImpulse(entityId: EntityId, impulse: Vec3, worldPoint?: Vec3): void {
    if (this.worker !== null) {
      this.postToWorker(
        worldPoint !== undefined
          ? { type: 'applyImpulse', entityId, impulse, worldPoint }
          : { type: 'applyImpulse', entityId, impulse }
      );
      return;
    }
    this.fallbackCore?.applyImpulse(entityId, impulse, worldPoint);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.isWorkerReady = false;

    for (const resolve of this.pendingRaycasts.values()) {
      resolve(DEFAULT_NO_HIT);
    }
    this.pendingRaycasts.clear();
    this.pendingVehicleCreations.clear();
    this.pendingCharacterCreations.clear();

    if (this.worker !== null) {
      this.postToWorker({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }

    this.syncQueryMirror?.dispose();
    this.syncQueryMirror = null;

    this.fallbackCore?.dispose();
    this.fallbackCore = null;

    this.vehicleTelemetryCache.clear();
    this.characterStateCache.clear();
    this.raycastCache.clear();
  }
}

function makeRaycastCacheKey(query: RaycastQuery): string {
  const ox = Math.round(query.origin.x * 10);
  const oy = Math.round(query.origin.y * 10);
  const oz = Math.round(query.origin.z * 10);
  const dx = Math.round(query.direction.x * 100);
  const dy = Math.round(query.direction.y * 100);
  const dz = Math.round(query.direction.z * 100);
  const dist = Math.round(query.maxDistanceMeters * 10);
  const ig = query.ignoreEntityId ?? -1;
  return `${ox},${oy},${oz}|${dx},${dy},${dz}|${dist}|${query.collisionMask}|${ig}`;
}
