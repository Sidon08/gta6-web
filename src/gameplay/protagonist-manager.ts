/**
 * Dual Protagonist Switch Manager (Lucia Caminos & Jason Duval).
 * Both protagonists exist simultaneously in the world with independent positions,
 * personal vehicles, health/armor/cash, and switch via a 3-step aerial camera transition.
 */

import { ComponentFlags } from '../core/contracts/index.js';
import type {
  CharacterHandle,
  EntityId,
  IAISystem,
  IECSWorld,
  IEventBus,
  IPhysicsSystem,
  IRenderEngine,
  ProtagonistId,
  ProtagonistProfile,
  Quat,
  Vec3,
  VehicleClass,
  VehicleHandle,
  VehicleSpec,
  VehicleWheelConfig,
} from '../core/contracts/index.js';

interface RepairablePhysics {
  repairVehicle(handle: VehicleHandle): void;
}

interface TeleportablePhysics {
  teleportCharacter(handle: CharacterHandle, position: Vec3): void;
  teleportVehicle(handle: VehicleHandle, position: Vec3, rotation?: Quat): void;
}

function hasRepairVehicle(
  physics: IPhysicsSystem
): physics is IPhysicsSystem & RepairablePhysics {
  return (
    'repairVehicle' in physics &&
    typeof (physics as unknown as { repairVehicle?: unknown }).repairVehicle === 'function'
  );
}

function hasTeleportCharacter(
  physics: IPhysicsSystem
): physics is IPhysicsSystem & Pick<TeleportablePhysics, 'teleportCharacter'> {
  return (
    'teleportCharacter' in physics &&
    typeof (physics as unknown as { teleportCharacter?: unknown }).teleportCharacter === 'function'
  );
}

function hasTeleportVehicle(
  physics: IPhysicsSystem
): physics is IPhysicsSystem & Pick<TeleportablePhysics, 'teleportVehicle'> {
  return (
    'teleportVehicle' in physics &&
    typeof (physics as unknown as { teleportVehicle?: unknown }).teleportVehicle === 'function'
  );
}

export interface ProtagonistManagerDeps {
  readonly ecsWorld: IECSWorld;
  readonly eventBus: IEventBus;
  readonly physics: IPhysicsSystem;
  readonly ai: IAISystem;
  readonly renderEngine: IRenderEngine;
}

interface ProtagonistRuntimeState {
  readonly id: ProtagonistId;
  readonly displayName: string;
  entityId: EntityId;
  characterHandle: CharacterHandle | null;
  personalVehicleEntityId: EntityId | null;
  personalVehicleHandle: VehicleHandle | null;
  personalVehiclePosition: Vec3;
  personalVehicleRotation: Quat;
  activeVehicleEntityId: EntityId | null;
  activeVehicleHandle: VehicleHandle | null;
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  cash: number;
  position: Vec3;
  rotation: Quat;
  velocity: Vec3;
}

export interface SerializedProtagonistState {
  readonly health: number;
  readonly armor: number;
  readonly cash: number;
  readonly position: Vec3;
}

const IDENTITY_QUAT: Quat = { x: 0, y: 0, z: 0, w: 1 };
const ZERO_VEC3: Vec3 = { x: 0, y: 0, z: 0 };

const LUCIA_SPAWN: Vec3 = { x: 262, y: 3.1, z: 22 };
const LUCIA_VEHICLE_SPAWN: Vec3 = { x: 265.0, y: 2.75, z: 19.0 };

const JASON_SPAWN: Vec3 = { x: -240, y: 3.1, z: -65 };
const JASON_VEHICLE_SPAWN: Vec3 = { x: -237.0, y: 2.75, z: -68.0 };

const VEHICLE_ENTER_RADIUS_METERS = 5.0;
const SWITCH_TRANSITION_DURATION_SEC = 1.8;
const SWITCH_PEAK_ALTITUDE_METERS = 165;

function createWheelTuple(
  trackHalfWidth: number,
  wheelbaseHalf: number,
  radiusMeters: number
): readonly [VehicleWheelConfig, VehicleWheelConfig, VehicleWheelConfig, VehicleWheelConfig] {
  return [
    {
      index: 0,
      localAnchor: { x: -trackHalfWidth, y: -0.15, z: wheelbaseHalf },
      radiusMeters,
      suspensionRestLength: 0.3,
      suspensionStiffness: 46,
      suspensionDamping: 4.8,
      maxSuspensionTravel: 0.24,
      isSteerable: true,
      isDriven: false,
    },
    {
      index: 1,
      localAnchor: { x: trackHalfWidth, y: -0.15, z: wheelbaseHalf },
      radiusMeters,
      suspensionRestLength: 0.3,
      suspensionStiffness: 46,
      suspensionDamping: 4.8,
      maxSuspensionTravel: 0.24,
      isSteerable: true,
      isDriven: false,
    },
    {
      index: 2,
      localAnchor: { x: -trackHalfWidth, y: -0.15, z: -wheelbaseHalf },
      radiusMeters,
      suspensionRestLength: 0.3,
      suspensionStiffness: 46,
      suspensionDamping: 4.8,
      maxSuspensionTravel: 0.24,
      isSteerable: false,
      isDriven: true,
    },
    {
      index: 3,
      localAnchor: { x: trackHalfWidth, y: -0.15, z: -wheelbaseHalf },
      radiusMeters,
      suspensionRestLength: 0.3,
      suspensionStiffness: 46,
      suspensionDamping: 4.8,
      maxSuspensionTravel: 0.24,
      isSteerable: false,
      isDriven: true,
    },
  ];
}

const LUCIA_VEHICLE_SPEC: VehicleSpec = {
  vehicleClass: 'sports_classic',
  massKg: 1380,
  halfExtents: { x: 0.94, y: 0.36, z: 2.22 },
  centerOfMassOffset: { x: 0, y: -0.22, z: -0.08 },
  maxEngineForceN: 9800,
  maxBrakeForceN: 8200,
  maxSteerAngleRad: 0.56,
  maxSpeedKmh: 235,
  lateralGripFactor: 1.05,
  driftGripFactor: 0.62,
  gearCount: 6,
  wheels: createWheelTuple(0.84, 1.38, 0.35),
};

const JASON_VEHICLE_SPEC: VehicleSpec = {
  vehicleClass: 'muscle',
  massKg: 1620,
  halfExtents: { x: 0.98, y: 0.4, z: 2.36 },
  centerOfMassOffset: { x: 0, y: -0.2, z: 0.05 },
  maxEngineForceN: 10800,
  maxBrakeForceN: 7800,
  maxSteerAngleRad: 0.52,
  maxSpeedKmh: 220,
  lateralGripFactor: 0.98,
  driftGripFactor: 0.54,
  gearCount: 5,
  wheels: createWheelTuple(0.88, 1.44, 0.37),
};

const VEHICLE_SPEC_BY_CLASS: Readonly<Record<VehicleClass, VehicleSpec>> = {
  supercar: {
    vehicleClass: 'supercar',
    massKg: 1320,
    halfExtents: { x: 0.96, y: 0.34, z: 2.26 },
    centerOfMassOffset: { x: 0, y: -0.24, z: -0.04 },
    maxEngineForceN: 11800,
    maxBrakeForceN: 9200,
    maxSteerAngleRad: 0.58,
    maxSpeedKmh: 270,
    lateralGripFactor: 1.15,
    driftGripFactor: 0.68,
    gearCount: 6,
    wheels: createWheelTuple(0.86, 1.4, 0.35),
  },
  muscle: JASON_VEHICLE_SPEC,
  sports_classic: LUCIA_VEHICLE_SPEC,
  sedan: {
    vehicleClass: 'sedan',
    massKg: 1480,
    halfExtents: { x: 0.92, y: 0.38, z: 2.24 },
    centerOfMassOffset: { x: 0, y: -0.18, z: 0 },
    maxEngineForceN: 8400,
    maxBrakeForceN: 7200,
    maxSteerAngleRad: 0.52,
    maxSpeedKmh: 195,
    lateralGripFactor: 0.96,
    driftGripFactor: 0.58,
    gearCount: 5,
    wheels: createWheelTuple(0.82, 1.36, 0.34),
  },
  suv: {
    vehicleClass: 'suv',
    massKg: 2150,
    halfExtents: { x: 1.02, y: 0.46, z: 2.42 },
    centerOfMassOffset: { x: 0, y: -0.14, z: 0 },
    maxEngineForceN: 10200,
    maxBrakeForceN: 8400,
    maxSteerAngleRad: 0.48,
    maxSpeedKmh: 185,
    lateralGripFactor: 0.9,
    driftGripFactor: 0.5,
    gearCount: 5,
    wheels: createWheelTuple(0.88, 1.46, 0.4),
  },
  police_cruiser: {
    vehicleClass: 'police_cruiser',
    massKg: 1680,
    halfExtents: { x: 0.96, y: 0.4, z: 2.34 },
    centerOfMassOffset: { x: 0, y: -0.2, z: 0 },
    maxEngineForceN: 10600,
    maxBrakeForceN: 8600,
    maxSteerAngleRad: 0.56,
    maxSpeedKmh: 230,
    lateralGripFactor: 1.04,
    driftGripFactor: 0.62,
    gearCount: 5,
    wheels: createWheelTuple(0.86, 1.42, 0.36),
  },
  police_interceptor: {
    vehicleClass: 'police_interceptor',
    massKg: 1560,
    halfExtents: { x: 0.96, y: 0.38, z: 2.3 },
    centerOfMassOffset: { x: 0, y: -0.22, z: -0.02 },
    maxEngineForceN: 11500,
    maxBrakeForceN: 9000,
    maxSteerAngleRad: 0.58,
    maxSpeedKmh: 255,
    lateralGripFactor: 1.1,
    driftGripFactor: 0.65,
    gearCount: 6,
    wheels: createWheelTuple(0.86, 1.4, 0.36),
  },
  helicopter: {
    vehicleClass: 'helicopter',
    massKg: 2400,
    halfExtents: { x: 1.15, y: 0.65, z: 3.1 },
    centerOfMassOffset: { x: 0, y: -0.2, z: 0 },
    maxEngineForceN: 9000,
    maxBrakeForceN: 7000,
    maxSteerAngleRad: 0.45,
    maxSpeedKmh: 210,
    lateralGripFactor: 0.9,
    driftGripFactor: 0.55,
    gearCount: 4,
    wheels: createWheelTuple(0.95, 1.6, 0.34),
  },
};

function distanceSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export class ProtagonistManager {
  private readonly deps: ProtagonistManagerDeps;
  private readonly lucia: ProtagonistRuntimeState;
  private readonly jason: ProtagonistRuntimeState;
  private readonly extraVehicles = new Map<EntityId, VehicleHandle>();
  private readonly spawnedStolenVehicles = new Map<EntityId, VehicleHandle>();

  private _activeId: ProtagonistId = 'lucia';
  private _isSwitching = false;
  private _initialized = false;

  // Scratch buffers for zero-allocation fixedUpdate transform reads
  private readonly tmpPos = { x: 0, y: 0, z: 0 };
  private readonly tmpRot = { x: 0, y: 0, z: 0, w: 1 };

  public constructor(deps: ProtagonistManagerDeps) {
    this.deps = deps;

    const luciaEntity = deps.ecsWorld.createEntity(
      ComponentFlags.TRANSFORM | ComponentFlags.CHARACTER | ComponentFlags.PROTAGONIST
    );
    const jasonEntity = deps.ecsWorld.createEntity(
      ComponentFlags.TRANSFORM | ComponentFlags.CHARACTER | ComponentFlags.PROTAGONIST
    );

    const luciaVehEntity = deps.ecsWorld.createEntity(
      ComponentFlags.TRANSFORM | ComponentFlags.RIGID_BODY | ComponentFlags.VEHICLE
    );
    const jasonVehEntity = deps.ecsWorld.createEntity(
      ComponentFlags.TRANSFORM | ComponentFlags.RIGID_BODY | ComponentFlags.VEHICLE
    );

    this.lucia = {
      id: 'lucia',
      displayName: 'Lucia Caminos',
      entityId: luciaEntity,
      characterHandle: null,
      personalVehicleEntityId: luciaVehEntity,
      personalVehicleHandle: null,
      personalVehiclePosition: { ...LUCIA_VEHICLE_SPAWN },
      personalVehicleRotation: { ...IDENTITY_QUAT },
      activeVehicleEntityId: null,
      activeVehicleHandle: null,
      health: 100,
      maxHealth: 100,
      armor: 50,
      maxArmor: 100,
      cash: 1500,
      position: { ...LUCIA_SPAWN },
      rotation: { ...IDENTITY_QUAT },
      velocity: { ...ZERO_VEC3 },
    };

    this.jason = {
      id: 'jason',
      displayName: 'Jason Duval',
      entityId: jasonEntity,
      characterHandle: null,
      personalVehicleEntityId: jasonVehEntity,
      personalVehicleHandle: null,
      personalVehiclePosition: { ...JASON_VEHICLE_SPAWN },
      personalVehicleRotation: { ...IDENTITY_QUAT },
      activeVehicleEntityId: null,
      activeVehicleHandle: null,
      health: 100,
      maxHealth: 100,
      armor: 75,
      maxArmor: 100,
      cash: 1200,
      position: { ...JASON_SPAWN },
      rotation: { ...IDENTITY_QUAT },
      velocity: { ...ZERO_VEC3 },
    };

    deps.ecsWorld.setTransform(luciaEntity, this.lucia.position, this.lucia.rotation);
    deps.ecsWorld.setTransform(jasonEntity, this.jason.position, this.jason.rotation);
    deps.ecsWorld.setTransform(
      luciaVehEntity,
      this.lucia.personalVehiclePosition,
      this.lucia.personalVehicleRotation
    );
    deps.ecsWorld.setTransform(
      jasonVehEntity,
      this.jason.personalVehiclePosition,
      this.jason.personalVehicleRotation
    );
  }

  public get activeProtagonistId(): ProtagonistId {
    return this._activeId;
  }

  public get isSwitchingProtagonist(): boolean {
    return this._isSwitching;
  }

  public async init(): Promise<void> {
    if (this._initialized) {
      return;
    }

    await Promise.all([
      this.spawnProtagonistBodies(this.lucia, LUCIA_VEHICLE_SPEC),
      this.spawnProtagonistBodies(this.jason, JASON_VEHICLE_SPEC),
    ]);

    const active = this.getMutableState(this._activeId);
    this.deps.ai.syncPlayerContext(
      active.entityId,
      active.position,
      active.velocity,
      active.activeVehicleHandle !== null
    );
    this.deps.renderEngine.setCameraState({
      mode: 'third_person',
      target: { x: active.position.x, y: active.position.y + 1.4, z: active.position.z },
    });

    this._initialized = true;
  }

  private async spawnProtagonistBodies(
    state: ProtagonistRuntimeState,
    vehicleSpec: VehicleSpec
  ): Promise<void> {
    try {
      state.characterHandle = await this.deps.physics.createCharacter(
        state.entityId,
        state.position,
        0.38,
        1.78
      );
    } catch {
      state.characterHandle = null;
    }

    if (state.personalVehicleEntityId !== null) {
      try {
        state.personalVehicleHandle = await this.deps.physics.createVehicle(
          state.personalVehicleEntityId,
          vehicleSpec,
          state.personalVehiclePosition,
          state.personalVehicleRotation
        );
      } catch {
        state.personalVehicleHandle = null;
      }
    }
  }

  private getMutableState(id: ProtagonistId): ProtagonistRuntimeState {
    return id === 'lucia' ? this.lucia : this.jason;
  }

  public getProfile(id: ProtagonistId): ProtagonistProfile {
    const s = this.getMutableState(id);
    return {
      id: s.id,
      displayName: s.displayName,
      entityId: s.entityId,
      personalVehicleEntityId: s.personalVehicleEntityId,
      personalVehicleHandle: s.personalVehicleHandle,
      health: s.health,
      maxHealth: s.maxHealth,
      armor: s.armor,
      maxArmor: s.maxArmor,
      cash: s.cash,
      position: { x: s.position.x, y: s.position.y, z: s.position.z },
    };
  }

  public getActiveProfile(): ProtagonistProfile {
    return this.getProfile(this._activeId);
  }

  public getCharacterHandle(id: ProtagonistId = this._activeId): CharacterHandle | null {
    return this.getMutableState(id).characterHandle;
  }

  public getActiveVehicleHandle(id: ProtagonistId = this._activeId): VehicleHandle | null {
    return this.getMutableState(id).activeVehicleHandle;
  }

  public getPersonalVehicleTransform(
    id: ProtagonistId = this._activeId
  ): { position: Vec3; rotation: Quat } | null {
    const s = this.getMutableState(id);
    if (s.personalVehicleEntityId === null) {
      return null;
    }
    if (
      this.deps.ecsWorld.getInterpolatedTransform(
        s.personalVehicleEntityId,
        1,
        this.tmpPos,
        this.tmpRot
      )
    ) {
      s.personalVehiclePosition = { x: this.tmpPos.x, y: this.tmpPos.y, z: this.tmpPos.z };
      s.personalVehicleRotation = {
        x: this.tmpRot.x,
        y: this.tmpRot.y,
        z: this.tmpRot.z,
        w: this.tmpRot.w,
      };
    }
    return {
      position: { ...s.personalVehiclePosition },
      rotation: { ...s.personalVehicleRotation },
    };
  }

  public registerVehicle(entityId: EntityId, handle: VehicleHandle): void {
    this.extraVehicles.set(entityId, handle);
  }

  public unregisterVehicle(entityId: EntityId): void {
    this.extraVehicles.delete(entityId);
  }

  public addCash(amount: number, id: ProtagonistId = this._activeId): void {
    const s = this.getMutableState(id);
    s.cash = Math.max(0, s.cash + amount);
  }

  public spendCash(amount: number, id: ProtagonistId = this._activeId): boolean {
    if (amount < 0) {
      return false;
    }
    const s = this.getMutableState(id);
    if (s.cash < amount) {
      return false;
    }
    s.cash -= amount;
    return true;
  }

  public applyDamage(amount: number, id: ProtagonistId = this._activeId): void {
    if (amount <= 0) {
      return;
    }
    const s = this.getMutableState(id);
    let remaining = amount;
    if (s.armor > 0) {
      const absorbed = Math.min(s.armor, remaining);
      s.armor -= absorbed;
      remaining -= absorbed;
    }
    s.health = Math.max(0, s.health - remaining);
  }

  public respawnAtSafehouse(id: ProtagonistId = this._activeId): void {
    const s = this.getMutableState(id);
    const spawn = id === 'lucia' ? LUCIA_SPAWN : JASON_SPAWN;
    s.health = s.maxHealth;
    s.position = { ...spawn };
    s.velocity = { ...ZERO_VEC3 };
    s.activeVehicleEntityId = null;
    s.activeVehicleHandle = null;
    this.deps.ecsWorld.setTransform(s.entityId, s.position, s.rotation);
  }

  public restoreVitals(id: ProtagonistId = this._activeId): void {
    const s = this.getMutableState(id);
    s.health = s.maxHealth;
    s.armor = s.maxArmor;
  }

  public async switchProtagonist(targetId: ProtagonistId): Promise<boolean> {
    if (this._isSwitching || targetId === this._activeId) {
      return false;
    }

    this._isSwitching = true;
    const fromId = this._activeId;
    const fromState = this.getMutableState(fromId);
    const targetState = this.getMutableState(targetId);

    this.syncSingleProtagonistFromSources(fromState);
    this.syncSingleProtagonistFromSources(targetState);

    const fromPosition: Vec3 = { ...fromState.position };
    const toTarget: Vec3 = {
      x: targetState.position.x,
      y: targetState.position.y + 1.4,
      z: targetState.position.z,
    };
    const toPosition: Vec3 = {
      x: targetState.position.x,
      y: targetState.position.y + 2.6,
      z: targetState.position.z - 5.5,
    };

    try {
      this.deps.renderEngine.setCameraState({ mode: 'aerial_switch' });

      await this.deps.renderEngine.startCameraTransition({
        fromPosition,
        toPosition,
        toTarget,
        durationSeconds: SWITCH_TRANSITION_DURATION_SEC,
        peakAltitudeMeters: SWITCH_PEAK_ALTITUDE_METERS,
        kind: 'protagonist_switch',
      });

      this._activeId = targetId;

      this.deps.renderEngine.setCameraState({
        mode: targetState.activeVehicleHandle !== null ? 'vehicle_chase' : 'third_person',
        position: toPosition,
        target: toTarget,
      });

      this.deps.ai.syncPlayerContext(
        targetState.entityId,
        targetState.position,
        targetState.velocity,
        targetState.activeVehicleHandle !== null
      );

      this.deps.eventBus.emit('protagonist:switched', {
        from: fromId,
        to: targetId,
        targetPosition: { ...targetState.position },
      });

      return true;
    } finally {
      this._isSwitching = false;
    }
  }

  public async tryEnterOrExitNearestVehicle(): Promise<boolean> {
    const active = this.getMutableState(this._activeId);
    this.syncSingleProtagonistFromSources(active);

    if (active.activeVehicleHandle !== null && active.activeVehicleEntityId !== null) {
      if (active.characterHandle !== null) {
        this.deps.physics.dismountCharacterFromVehicle(active.characterHandle);
      }
      const exitedEntity = active.activeVehicleEntityId;
      const exitedHandle = active.activeVehicleHandle;
      active.activeVehicleEntityId = null;
      active.activeVehicleHandle = null;

      this.deps.renderEngine.setCameraState({ mode: 'third_person' });
      this.deps.ai.syncPlayerContext(active.entityId, active.position, active.velocity, false);
      this.deps.eventBus.emit('vehicle:exited', {
        protagonist: this._activeId,
        vehicleEntity: exitedEntity,
        vehicleHandle: exitedHandle,
      });
      return true;
    }

    const candidates: Array<{ entityId: EntityId; handle: VehicleHandle; position: Vec3 }> = [];

    this.collectVehicleCandidate(this.lucia, candidates);
    this.collectVehicleCandidate(this.jason, candidates);

    for (const [entityId, handle] of this.extraVehicles.entries()) {
      if (this.deps.ecsWorld.getInterpolatedTransform(entityId, 1, this.tmpPos, this.tmpRot)) {
        candidates.push({
          entityId,
          handle,
          position: { x: this.tmpPos.x, y: this.tmpPos.y, z: this.tmpPos.z },
        });
      }
    }

    const maxDistSq = VEHICLE_ENTER_RADIUS_METERS * VEHICLE_ENTER_RADIUS_METERS;
    let best: { entityId: EntityId; handle: VehicleHandle; distSq: number } | null = null;

    for (const candidate of candidates) {
      const dSq = distanceSq(active.position, candidate.position);
      if (dSq <= maxDistSq && (best === null || dSq < best.distSq)) {
        best = { entityId: candidate.entityId, handle: candidate.handle, distSq: dSq };
      }
    }

    if (best === null) {
      return false;
    }

    if (active.characterHandle !== null) {
      this.deps.physics.mountCharacterInVehicle(active.characterHandle, best.handle, 0);
    }

    active.activeVehicleEntityId = best.entityId;
    active.activeVehicleHandle = best.handle;

    this.deps.renderEngine.setCameraState({ mode: 'vehicle_chase' });
    this.deps.ai.syncPlayerContext(active.entityId, active.position, active.velocity, true);
    this.deps.eventBus.emit('vehicle:entered', {
      protagonist: this._activeId,
      vehicleEntity: best.entityId,
      vehicleHandle: best.handle,
      seatIndex: 0,
    });

    const isPersonalVehicle =
      best.entityId === this.lucia.personalVehicleEntityId ||
      best.entityId === this.jason.personalVehicleEntityId;

    if (!isPersonalVehicle) {
      this.deps.ai.reportCrime('vehicle_theft', active.position, active.entityId);
      this.deps.eventBus.emit('crime:reported', {
        offenderEntity: active.entityId,
        crimeCode: 'vehicle_theft',
        position: { ...active.position },
        severity: 2,
      });
    }

    return true;
  }

  public async stealAndEnterVehicle(
    vehicleClass: VehicleClass,
    position: Vec3,
    headingRad: number
  ): Promise<{ readonly entityId: EntityId; readonly handle: VehicleHandle } | null> {
    const active = this.getMutableState(this._activeId);
    const spec = VEHICLE_SPEC_BY_CLASS[vehicleClass];
    const half = headingRad * 0.5;
    const spawnRot: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    const spawnPos: Vec3 = {
      x: position.x,
      y: position.y <= 2.3 ? position.y + 0.72 : position.y + 0.4,
      z: position.z,
    };

    const entityId = this.deps.ecsWorld.createEntity(
      ComponentFlags.TRANSFORM | ComponentFlags.RIGID_BODY | ComponentFlags.VEHICLE
    );

    let handle: VehicleHandle;
    try {
      handle = await this.deps.physics.createVehicle(entityId, spec, spawnPos, spawnRot);
    } catch {
      this.deps.ecsWorld.destroyEntity(entityId);
      return null;
    }

    this.deps.ecsWorld.setTransform(entityId, spawnPos, spawnRot);
    this.extraVehicles.set(entityId, handle);
    this.spawnedStolenVehicles.set(entityId, handle);

    if (active.activeVehicleHandle !== null && active.activeVehicleEntityId !== null) {
      if (active.characterHandle !== null) {
        this.deps.physics.dismountCharacterFromVehicle(active.characterHandle);
      }
      this.deps.eventBus.emit('vehicle:exited', {
        protagonist: this._activeId,
        vehicleEntity: active.activeVehicleEntityId,
        vehicleHandle: active.activeVehicleHandle,
      });
    }

    if (active.characterHandle !== null) {
      this.deps.physics.mountCharacterInVehicle(active.characterHandle, handle, 0);
    }

    active.activeVehicleEntityId = entityId;
    active.activeVehicleHandle = handle;
    active.position = { ...spawnPos };
    active.rotation = { ...spawnRot };

    this.deps.renderEngine.setCameraState({ mode: 'vehicle_chase' });
    this.deps.ai.syncPlayerContext(active.entityId, active.position, active.velocity, true);
    this.deps.eventBus.emit('vehicle:entered', {
      protagonist: this._activeId,
      vehicleEntity: entityId,
      vehicleHandle: handle,
      seatIndex: 0,
    });
    this.deps.ai.reportCrime('vehicle_theft', spawnPos, active.entityId);
    this.deps.eventBus.emit('crime:reported', {
      offenderEntity: active.entityId,
      crimeCode: 'vehicle_theft',
      position: { ...spawnPos },
      severity: 2,
    });

    return { entityId, handle };
  }

  public payAndSprayVehicle(cost = 250): boolean {
    if (cost < 0) {
      return false;
    }
    const active = this.getMutableState(this._activeId);
    const targetHandle = active.activeVehicleHandle ?? active.personalVehicleHandle;
    if (targetHandle === null) {
      return false;
    }
    if (!this.spendCash(cost, this._activeId)) {
      return false;
    }

    this.deps.ai.clearWantedLevel();
    if (hasRepairVehicle(this.deps.physics)) {
      this.deps.physics.repairVehicle(targetHandle);
    }
    return true;
  }

  public buyBodyArmor(cost = 300): { readonly ok: boolean; readonly message: string } {
    if (cost < 0) {
      return { ok: false, message: 'Invalid price' };
    }
    const active = this.getMutableState(this._activeId);
    if (active.armor >= active.maxArmor) {
      return { ok: false, message: 'Body armor already full' };
    }
    if (!this.spendCash(cost, this._activeId)) {
      return { ok: false, message: `Insufficient funds ($${cost} needed)` };
    }
    active.armor = active.maxArmor;
    return { ok: true, message: 'Body armor equipped (100%)' };
  }

  public bribeAuthorities(cost = 500): { readonly ok: boolean; readonly message: string } {
    if (cost < 0) {
      return { ok: false, message: 'Invalid price' };
    }
    if (this.deps.ai.getWantedState().level === 0) {
      return { ok: false, message: 'No active Wanted level' };
    }
    if (!this.spendCash(cost, this._activeId)) {
      return { ok: false, message: `Insufficient funds ($${cost} needed)` };
    }
    this.deps.ai.clearWantedLevel();
    return { ok: true, message: 'Authorities bribed — Wanted cleared' };
  }

  public requestMechanicDelivery(
    targetPos: Vec3,
    headingRad: number
  ): { readonly ok: boolean; readonly message: string } {
    const active = this.getMutableState(this._activeId);
    if (active.personalVehicleHandle === null || active.personalVehicleEntityId === null) {
      return { ok: false, message: 'Personal vehicle unavailable' };
    }

    const half = headingRad * 0.5;
    const rot: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    const deliveryPos: Vec3 = {
      x: targetPos.x,
      y: Math.max(targetPos.y, 2.75),
      z: targetPos.z,
    };

    if (hasTeleportVehicle(this.deps.physics)) {
      this.deps.physics.teleportVehicle(active.personalVehicleHandle, deliveryPos, rot);
    }
    if (hasRepairVehicle(this.deps.physics)) {
      this.deps.physics.repairVehicle(active.personalVehicleHandle);
    }

    active.personalVehiclePosition = { ...deliveryPos };
    active.personalVehicleRotation = { ...rot };
    this.deps.ecsWorld.setTransform(active.personalVehicleEntityId, deliveryPos, rot);

    return { ok: true, message: 'Personal vehicle delivered & repaired' };
  }

  public fastTravelTo(position: Vec3): boolean {
    const active = this.getMutableState(this._activeId);
    const destPos: Vec3 = {
      x: position.x,
      y: Math.max(position.y, 3.1),
      z: position.z,
    };

    if (active.activeVehicleHandle !== null) {
      const vehPos: Vec3 = { x: destPos.x, y: Math.max(destPos.y, 2.85), z: destPos.z };
      if (hasTeleportVehicle(this.deps.physics)) {
        this.deps.physics.teleportVehicle(active.activeVehicleHandle, vehPos, active.rotation);
      }
      if (active.activeVehicleEntityId !== null) {
        this.deps.ecsWorld.setTransform(active.activeVehicleEntityId, vehPos, active.rotation);
        if (active.activeVehicleEntityId === active.personalVehicleEntityId) {
          active.personalVehiclePosition = { ...vehPos };
        }
      }
      active.position = { ...vehPos };
    } else {
      if (active.characterHandle !== null && hasTeleportCharacter(this.deps.physics)) {
        this.deps.physics.teleportCharacter(active.characterHandle, destPos);
      }
      active.position = { ...destPos };
    }

    active.velocity = { ...ZERO_VEC3 };
    this.deps.ecsWorld.setTransform(active.entityId, active.position, active.rotation);
    this.deps.ai.syncPlayerContext(
      active.entityId,
      active.position,
      active.velocity,
      active.activeVehicleHandle !== null
    );
    return true;
  }

  private collectVehicleCandidate(
    owner: ProtagonistRuntimeState,
    out: Array<{ entityId: EntityId; handle: VehicleHandle; position: Vec3 }>
  ): void {
    if (owner.personalVehicleEntityId === null || owner.personalVehicleHandle === null) {
      return;
    }
    const transform = this.getPersonalVehicleTransform(owner.id);
    if (transform !== null) {
      out.push({
        entityId: owner.personalVehicleEntityId,
        handle: owner.personalVehicleHandle,
        position: transform.position,
      });
    }
  }

  public fixedUpdate(_fixedDt: number): void {
    this.syncSingleProtagonistFromSources(this.lucia);
    this.syncSingleProtagonistFromSources(this.jason);

    this.syncPersonalVehicleTransform(this.lucia);
    this.syncPersonalVehicleTransform(this.jason);

    const active = this.getMutableState(this._activeId);
    this.deps.ai.syncPlayerContext(
      active.entityId,
      active.position,
      active.velocity,
      active.activeVehicleHandle !== null
    );
  }

  private syncSingleProtagonistFromSources(state: ProtagonistRuntimeState): void {
    if (state.characterHandle !== null) {
      const charState = this.deps.physics.getCharacterState(state.characterHandle);
      if (charState !== null) {
        state.position = { ...charState.position };
        state.rotation = { ...charState.rotation };
        state.velocity = { ...charState.velocity };
        state.activeVehicleHandle = charState.activeVehicle;
        if (charState.activeVehicle === null) {
          state.activeVehicleEntityId = null;
        }
        this.deps.ecsWorld.setTransform(state.entityId, state.position, state.rotation);
        return;
      }
    }

    if (this.deps.ecsWorld.getInterpolatedTransform(state.entityId, 1, this.tmpPos, this.tmpRot)) {
      state.position = { x: this.tmpPos.x, y: this.tmpPos.y, z: this.tmpPos.z };
      state.rotation = {
        x: this.tmpRot.x,
        y: this.tmpRot.y,
        z: this.tmpRot.z,
        w: this.tmpRot.w,
      };
    }
  }

  private syncPersonalVehicleTransform(state: ProtagonistRuntimeState): void {
    if (state.personalVehicleEntityId === null) {
      return;
    }
    if (
      this.deps.ecsWorld.getInterpolatedTransform(
        state.personalVehicleEntityId,
        1,
        this.tmpPos,
        this.tmpRot
      )
    ) {
      state.personalVehiclePosition = { x: this.tmpPos.x, y: this.tmpPos.y, z: this.tmpPos.z };
      state.personalVehicleRotation = {
        x: this.tmpRot.x,
        y: this.tmpRot.y,
        z: this.tmpRot.z,
        w: this.tmpRot.w,
      };
    }
  }

  public serializeStates(): Record<ProtagonistId, SerializedProtagonistState> {
    return {
      lucia: {
        health: this.lucia.health,
        armor: this.lucia.armor,
        cash: this.lucia.cash,
        position: { ...this.lucia.position },
      },
      jason: {
        health: this.jason.health,
        armor: this.jason.armor,
        cash: this.jason.cash,
        position: { ...this.jason.position },
      },
    };
  }

  public restoreStates(
    activeId: ProtagonistId,
    saved: Partial<Record<ProtagonistId, SerializedProtagonistState>>
  ): void {
    this._activeId = activeId;
    if (saved.lucia !== undefined) {
      this.applySerializedState(this.lucia, saved.lucia);
    }
    if (saved.jason !== undefined) {
      this.applySerializedState(this.jason, saved.jason);
    }
  }

  private applySerializedState(
    target: ProtagonistRuntimeState,
    saved: SerializedProtagonistState
  ): void {
    target.health = Math.max(1, Math.min(target.maxHealth, saved.health));
    target.armor = Math.max(0, Math.min(target.maxArmor, saved.armor));
    target.cash = Math.max(0, saved.cash);
    target.position = { ...saved.position };
    this.deps.ecsWorld.setTransform(target.entityId, target.position, target.rotation);
  }

  public dispose(): void {
    for (const state of [this.lucia, this.jason]) {
      if (state.characterHandle !== null) {
        this.deps.physics.destroyCharacter(state.characterHandle);
        state.characterHandle = null;
      }
      if (state.personalVehicleHandle !== null) {
        this.deps.physics.destroyVehicle(state.personalVehicleHandle);
        state.personalVehicleHandle = null;
      }
      if (state.personalVehicleEntityId !== null) {
        this.deps.ecsWorld.destroyEntity(state.personalVehicleEntityId);
        state.personalVehicleEntityId = null;
      }
      this.deps.ecsWorld.destroyEntity(state.entityId);
    }
    for (const [entityId, handle] of this.spawnedStolenVehicles.entries()) {
      this.deps.physics.destroyVehicle(handle);
      this.deps.ecsWorld.destroyEntity(entityId);
    }
    this.spawnedStolenVehicles.clear();
    this.extraVehicles.clear();
    this._initialized = false;
  }
}
