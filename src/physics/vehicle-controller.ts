import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type {
  BodyHandle,
  EntityId,
  Quat,
  RaycastHit,
  RaycastQuery,
  Vec3,
  VehicleDamageState,
  VehicleHandle,
  VehicleInput,
  VehiclePartId,
  VehicleRuntimeTelemetry,
  VehicleSpec,
} from '../core/contracts/index.js';
import {
  clamp,
  lerp,
  multiplyQuats,
  normalizeQuat,
  quatFromAxisAngle,
  rotateVec3ByInvQuat,
  rotateVec3ByQuat,
} from './math-utils.js';
import type { HeightWaterLookup, PhysicsSABBufferPair } from './sab-sync.js';
import {
  COLLISION_MASK_CHARACTER,
  COLLISION_MASK_DYNAMIC,
  COLLISION_MASK_VEHICLE,
  COLLISION_MASK_WORLD,
  buildInteractionGroups,
  type MutableQuat,
  type MutableVec3,
} from './types.js';

export type RaycastFn = (query: RaycastQuery) => RaycastHit;

interface PartDamageTracker {
  part: VehiclePartId;
  thresholdImpulse: number;
  accumulatedImpulse: number;
  detached: boolean;
}

const DEFAULT_VEHICLE_INPUT: VehicleInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  headlightsOn: false,
  sirenOn: false,
};

const GEAR_RATIOS_6 = [3.65, 2.38, 1.68, 1.24, 0.96, 0.78] as const;
const GEAR_RATIOS_5 = [3.55, 2.22, 1.52, 1.12, 0.86] as const;

export class RaycastVehicleController {
  readonly handle: VehicleHandle;
  readonly entityId: EntityId;
  readonly slotIndex: number;
  readonly spec: VehicleSpec;

  bodyHandle: BodyHandle;

  private rapierBody: RAPIER_NS.RigidBody | null = null;
  private rapierCollider: RAPIER_NS.Collider | null = null;
  private rapierController: RAPIER_NS.DynamicRayCastVehicleController | null = null;

  private input: VehicleInput = DEFAULT_VEHICLE_INPUT;

  // Deterministic / cached state (authoritative in fallback mode, mirrored in Rapier mode)
  private readonly pos: MutableVec3;
  private readonly rot: MutableQuat;
  private readonly linvel: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly angvel: MutableVec3 = { x: 0, y: 0, z: 0 };

  private prevForwardSpeedMs = 0;
  private prevLateralSpeedMs = 0;
  private currentSteerAngleRad = 0;
  private currentGear = 1;
  private currentRpm = 900;
  private isDrifting = false;
  private boostActive = false;
  private pitchTransfer = 0;
  private rollTransfer = 0;

  private readonly wheelSpinAngles = new Float32Array(4);
  private readonly wheelContacts: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private readonly wheelCompressions: [number, number, number, number] = [0, 0, 0, 0];
  private readonly prevWheelCompression = new Float32Array(4);

  // Damage state
  private chassisHealth = 100;
  private engineHealth = 100;
  private headlightLeftBroken = false;
  private headlightRightBroken = false;
  private readonly detachedParts: VehiclePartId[] = [];
  private readonly partTrackers: Map<VehiclePartId, PartDamageTracker>;

  // Reusable scratch objects (zero hot-loop allocation)
  private readonly scratchForward: MutableVec3 = { x: 0, y: 0, z: 1 };
  private readonly scratchRight: MutableVec3 = { x: -1, y: 0, z: 0 };
  private readonly scratchUp: MutableVec3 = { x: 0, y: 1, z: 0 };
  private readonly scratchLocalVel: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchWorldAnchor: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchRayDir: MutableVec3 = { x: 0, y: -1, z: 0 };
  private readonly scratchLocalImpact: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchSteerQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly scratchSpinQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly scratchWheelLocalQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly scratchWheelWorldQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

  constructor(
    handle: VehicleHandle,
    entityId: EntityId,
    slotIndex: number,
    spec: VehicleSpec,
    position: Vec3,
    rotation: Quat
  ) {
    this.handle = handle;
    this.entityId = entityId;
    this.slotIndex = slotIndex;
    this.spec = spec;
    this.bodyHandle = (handle as number) as BodyHandle;

    this.pos = { x: position.x, y: position.y, z: position.z };
    this.rot = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };
    normalizeQuat(this.rot);

    this.partTrackers = new Map<VehiclePartId, PartDamageTracker>([
      ['bumper_front', { part: 'bumper_front', thresholdImpulse: 4200, accumulatedImpulse: 0, detached: false }],
      ['bumper_rear', { part: 'bumper_rear', thresholdImpulse: 4500, accumulatedImpulse: 0, detached: false }],
      ['hood', { part: 'hood', thresholdImpulse: 7500, accumulatedImpulse: 0, detached: false }],
      ['trunk', { part: 'trunk', thresholdImpulse: 7800, accumulatedImpulse: 0, detached: false }],
      ['door_fl', { part: 'door_fl', thresholdImpulse: 6200, accumulatedImpulse: 0, detached: false }],
      ['door_fr', { part: 'door_fr', thresholdImpulse: 6200, accumulatedImpulse: 0, detached: false }],
      ['windshield', { part: 'windshield', thresholdImpulse: 8800, accumulatedImpulse: 0, detached: false }],
      ['headlight_l', { part: 'headlight_l', thresholdImpulse: 2800, accumulatedImpulse: 0, detached: false }],
      ['headlight_r', { part: 'headlight_r', thresholdImpulse: 2800, accumulatedImpulse: 0, detached: false }],
    ]);
  }

  attachRapier(rapier: typeof RAPIER_NS, world: RAPIER_NS.World): { colliderHandle: number; bodyHandle: BodyHandle } {
    const rbDesc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(this.pos.x, this.pos.y, this.pos.z)
      .setRotation(this.rot)
      .setLinearDamping(0.08)
      .setAngularDamping(0.45)
      .setCanSleep(false)
      .setCcdEnabled(true);

    const body = world.createRigidBody(rbDesc);
    const colDesc = rapier.ColliderDesc.cuboid(
      this.spec.halfExtents.x,
      this.spec.halfExtents.y,
      this.spec.halfExtents.z
    )
      .setMass(this.spec.massKg)
      .setFriction(0.32)
      .setRestitution(0.05)
      .setCollisionGroups(
        buildInteractionGroups(
          COLLISION_MASK_VEHICLE,
          COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_CHARACTER | COLLISION_MASK_DYNAMIC
        )
      )
      .setActiveEvents(
        rapier.ActiveEvents.COLLISION_EVENTS | rapier.ActiveEvents.CONTACT_FORCE_EVENTS
      )
      .setContactForceEventThreshold(1200);

    const collider = world.createCollider(colDesc, body);
    const controller = world.createVehicleController(body);
    controller.indexUpAxis = 1;
    controller.setIndexForwardAxis = 2;

    const dirCs = { x: 0, y: -1, z: 0 };
    const axleCs = { x: -1, y: 0, z: 0 };
    for (let i = 0; i < 4; i++) {
      const wheel = this.spec.wheels[i];
      if (!wheel) continue;
      controller.addWheel(
        { x: wheel.localAnchor.x, y: wheel.localAnchor.y, z: wheel.localAnchor.z },
        dirCs,
        axleCs,
        wheel.suspensionRestLength,
        wheel.radiusMeters
      );
      controller.setWheelSuspensionStiffness(i, wheel.suspensionStiffness);
      controller.setWheelSuspensionCompression(i, wheel.suspensionDamping * 0.9);
      controller.setWheelSuspensionRelaxation(i, wheel.suspensionDamping * 1.15);
      controller.setWheelMaxSuspensionTravel(i, wheel.maxSuspensionTravel);
      controller.setWheelMaxSuspensionForce(i, this.spec.massKg * 28);
      controller.setWheelFrictionSlip(i, 2.2 * this.spec.lateralGripFactor);
      controller.setWheelSideFrictionStiffness(i, this.spec.lateralGripFactor);
    }

    this.rapierBody = body;
    this.rapierCollider = collider;
    this.rapierController = controller;
    this.bodyHandle = body.handle as BodyHandle;

    return {
      colliderHandle: collider.handle,
      bodyHandle: this.bodyHandle,
    };
  }

  detachRapier(world: RAPIER_NS.World): void {
    if (this.rapierController !== null) {
      world.removeVehicleController(this.rapierController);
      this.rapierController = null;
    }
    if (this.rapierBody !== null) {
      world.removeRigidBody(this.rapierBody);
      this.rapierBody = null;
      this.rapierCollider = null;
    }
  }

  getRapierBody(): RAPIER_NS.RigidBody | null {
    return this.rapierBody;
  }

  getRapierColliderHandle(): number | null {
    return this.rapierCollider !== null ? this.rapierCollider.handle : null;
  }

  setInput(input: VehicleInput): void {
    this.input = {
      throttle: clamp(input.throttle, 0, 1),
      brake: clamp(input.brake, 0, 1),
      steer: clamp(input.steer, -1, 1),
      handbrake: input.handbrake,
      headlightsOn: input.headlightsOn,
      sirenOn: input.sirenOn,
    };
  }

  setBoost(active: boolean): void {
    this.boostActive = active;
  }

  repair(): void {
    this.chassisHealth = 100;
    this.engineHealth = 100;
    this.headlightLeftBroken = false;
    this.headlightRightBroken = false;
    this.detachedParts.length = 0;
    for (const tracker of this.partTrackers.values()) {
      tracker.accumulatedImpulse = 0;
      tracker.detached = false;
    }
  }

  teleport(position: Vec3, rotation: Quat, groundY: number): void {
    this.pos.x = position.x;
    this.pos.y = Math.max(position.y, groundY + 0.85);
    this.pos.z = position.z;
    this.rot.x = rotation.x;
    this.rot.y = rotation.y;
    this.rot.z = rotation.z;
    this.rot.w = rotation.w;
    normalizeQuat(this.rot);

    this.linvel.x = 0;
    this.linvel.y = 0;
    this.linvel.z = 0;
    this.angvel.x = 0;
    this.angvel.y = 0;
    this.angvel.z = 0;
    this.prevForwardSpeedMs = 0;
    this.prevLateralSpeedMs = 0;
    this.currentSteerAngleRad = 0;
    this.currentGear = 1;
    this.currentRpm = 900;
    this.isDrifting = false;
    this.pitchTransfer = 0;
    this.rollTransfer = 0;
    this.wheelContacts.fill(false);
    this.wheelCompressions.fill(0);
    this.prevWheelCompression.fill(0);

    if (this.rapierBody !== null) {
      this.rapierBody.setTranslation(this.pos, true);
      this.rapierBody.setRotation(this.rot, true);
      this.rapierBody.setLinvel(this.linvel, true);
      this.rapierBody.setAngvel(this.angvel, true);
      this.rapierBody.resetForces(true);
      this.rapierBody.resetTorques(true);
    }
  }

  getPosition(): Vec3 {
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z };
  }

  getRotation(): Quat {
    return { x: this.rot.x, y: this.rot.y, z: this.rot.z, w: this.rot.w };
  }

  getVelocity(): Vec3 {
    return { x: this.linvel.x, y: this.linvel.y, z: this.linvel.z };
  }

  applyImpulse(impulse: Vec3, worldPoint?: Vec3): void {
    if (this.rapierBody !== null) {
      if (worldPoint !== undefined) {
        this.rapierBody.applyImpulseAtPoint(impulse, worldPoint, true);
      } else {
        this.rapierBody.applyImpulse(impulse, true);
      }
      return;
    }
    const invMass = 1 / this.spec.massKg;
    this.linvel.x += impulse.x * invMass;
    this.linvel.y += impulse.y * invMass;
    this.linvel.z += impulse.z * invMass;

    if (worldPoint !== undefined) {
      const rx = worldPoint.x - this.pos.x;
      const ry = worldPoint.y - this.pos.y;
      const rz = worldPoint.z - this.pos.z;
      const invInertia = invMass * 0.6;
      this.angvel.x += (ry * impulse.z - rz * impulse.y) * invInertia;
      this.angvel.y += (rz * impulse.x - rx * impulse.z) * invInertia;
      this.angvel.z += (rx * impulse.y - ry * impulse.x) * invInertia;
    }
  }

  /**
   * Applies collision impulse damage mapped to VehiclePartId zones.
   * Returns true if new damage was applied.
   */
  applyCollisionImpact(
    impulseMagnitudeNs: number,
    worldImpactPoint: Vec3
  ): { readonly damaged: boolean; readonly impactSpeedMs: number } {
    if (impulseMagnitudeNs < 1600) {
      return { damaged: false, impactSpeedMs: 0 };
    }

    const impactSpeedMs = impulseMagnitudeNs / this.spec.massKg;
    if (impactSpeedMs < 1.2) {
      return { damaged: false, impactSpeedMs };
    }

    const relPoint = {
      x: worldImpactPoint.x - this.pos.x,
      y: worldImpactPoint.y - this.pos.y,
      z: worldImpactPoint.z - this.pos.z,
    };
    rotateVec3ByInvQuat(relPoint, this.rot, this.scratchLocalImpact);

    const chassisDmg = clamp((impactSpeedMs - 1.2) * 2.1, 0.5, 45);
    this.chassisHealth = clamp(this.chassisHealth - chassisDmg, 0, 100);

    const isFrontHit = this.scratchLocalImpact.z > this.spec.halfExtents.z * 0.35;
    const isRearHit = this.scratchLocalImpact.z < -this.spec.halfExtents.z * 0.35;
    const isLeftHit = this.scratchLocalImpact.x < -this.spec.halfExtents.x * 0.3;
    const isRightHit = this.scratchLocalImpact.x > this.spec.halfExtents.x * 0.3;

    if (isFrontHit) {
      const engineDmg = clamp((impactSpeedMs - 1.5) * 2.5, 0, 50);
      this.engineHealth = clamp(this.engineHealth - engineDmg, 0, 100);
      this.accumulatePartImpulse('bumper_front', impulseMagnitudeNs);
      this.accumulatePartImpulse('hood', impulseMagnitudeNs * 0.72);
      if (this.scratchLocalImpact.x <= 0.15) {
        this.accumulatePartImpulse('headlight_l', impulseMagnitudeNs);
      }
      if (this.scratchLocalImpact.x >= -0.15) {
        this.accumulatePartImpulse('headlight_r', impulseMagnitudeNs);
      }
      if (this.scratchLocalImpact.y > 0.1) {
        this.accumulatePartImpulse('windshield', impulseMagnitudeNs * 0.65);
      }
    } else if (isRearHit) {
      this.accumulatePartImpulse('bumper_rear', impulseMagnitudeNs);
      this.accumulatePartImpulse('trunk', impulseMagnitudeNs * 0.75);
    }

    if (isLeftHit && !isFrontHit && !isRearHit) {
      this.accumulatePartImpulse('door_fl', impulseMagnitudeNs);
    } else if (isRightHit && !isFrontHit && !isRearHit) {
      this.accumulatePartImpulse('door_fr', impulseMagnitudeNs);
    }

    return { damaged: true, impactSpeedMs };
  }

  private accumulatePartImpulse(part: VehiclePartId, impulse: number): void {
    const tracker = this.partTrackers.get(part);
    if (!tracker || tracker.detached) return;
    tracker.accumulatedImpulse += impulse;
    if (tracker.accumulatedImpulse >= tracker.thresholdImpulse) {
      tracker.detached = true;
      if (part === 'headlight_l') {
        this.headlightLeftBroken = true;
      } else if (part === 'headlight_r') {
        this.headlightRightBroken = true;
      }
      this.detachedParts.push(part);
    }
  }

  step(
    dt: number,
    roadWetness: number,
    raycastFn: RaycastFn,
    sabBuffers: PhysicsSABBufferPair,
    heightWater?: HeightWaterLookup
  ): void {
    const wetness = clamp(roadWetness, 0, 1);

    if (this.rapierBody !== null && this.rapierController !== null) {
      const t = this.rapierBody.translation();
      const r = this.rapierBody.rotation();
      const v = this.rapierBody.linvel();
      const w = this.rapierBody.angvel();
      this.pos.x = t.x;
      this.pos.y = t.y;
      this.pos.z = t.z;
      this.rot.x = r.x;
      this.rot.y = r.y;
      this.rot.z = r.z;
      this.rot.w = r.w;
      this.linvel.x = v.x;
      this.linvel.y = v.y;
      this.linvel.z = v.z;
      this.angvel.x = w.x;
      this.angvel.y = w.y;
      this.angvel.z = w.z;
    }

    // Transform world velocity into local chassis frame (+Z forward, +Y up, -X right)
    rotateVec3ByInvQuat(this.linvel, this.rot, this.scratchLocalVel);
    const forwardSpeedMs = this.scratchLocalVel.z;
    const lateralSpeedMs = this.scratchLocalVel.x;
    const speedKmh = Math.abs(forwardSpeedMs) * 3.6;

    // Weight transfer (longitudinal pitch & lateral roll accelerations)
    const longAccelG = clamp((forwardSpeedMs - this.prevForwardSpeedMs) / (dt * 9.81), -1.8, 1.8);
    const latAccelG = clamp((lateralSpeedMs - this.prevLateralSpeedMs) / (dt * 9.81), -1.8, 1.8);
    this.prevForwardSpeedMs = forwardSpeedMs;
    this.prevLateralSpeedMs = lateralSpeedMs;

    this.pitchTransfer = lerp(this.pitchTransfer, longAccelG * 0.14, clamp(dt * 8, 0, 1));
    this.rollTransfer = lerp(this.rollTransfer, latAccelG * 0.16, clamp(dt * 8, 0, 1));

    // Steering smoothing (speed-sensitive steering angle reduction)
    const speedSteerScale = clamp(1 - (speedKmh / Math.max(this.spec.maxSpeedKmh, 120)) * 0.55, 0.35, 1);
    const targetSteer = this.input.steer * this.spec.maxSteerAngleRad * speedSteerScale;
    this.currentSteerAngleRad = lerp(this.currentSteerAngleRad, targetSteer, clamp(dt * 10, 0, 1));

    // Transmission & RPM curve
    const boostForceScale = this.boostActive ? 1.65 : 1.0;
    const boostSpeedScale = this.boostActive ? 1.28 : 1.0;
    this.updateTransmission(dt, forwardSpeedMs, boostSpeedScale);

    // Grip & Drift modulation (roadWetness + handbrake)
    const surfaceGripScale = 1 - 0.42 * wetness;
    const driftActive =
      (this.input.handbrake && Math.abs(forwardSpeedMs) > 3.5) ||
      (Math.abs(lateralSpeedMs) > 2.8 && Math.abs(forwardSpeedMs) > 4.5);
    this.isDrifting = driftActive;

    const frontGrip = this.spec.lateralGripFactor * surfaceGripScale;
    const rearGrip =
      (this.input.handbrake ? this.spec.driftGripFactor : this.spec.lateralGripFactor) *
      surfaceGripScale;

    // Drive & Brake forces
    const healthScale = this.engineHealth > 5 ? lerp(0.35, 1, this.engineHealth / 100) : 0;
    const maxSpeedMs = (this.spec.maxSpeedKmh * boostSpeedScale) / 3.6;
    const gearRatios = this.spec.gearCount >= 6 ? GEAR_RATIOS_6 : GEAR_RATIOS_5;
    const gearRatio =
      this.currentGear >= 1
        ? (gearRatios[Math.min(this.currentGear - 1, gearRatios.length - 1)] ?? 1)
        : 3.4;

    let engineForce = 0;
    let brakeForce = 0;

    const effectiveThrottle = this.boostActive
      ? Math.max(this.input.throttle, 0.85)
      : this.input.throttle;
    if (effectiveThrottle > 0.01) {
      if (forwardSpeedMs < maxSpeedMs) {
        const torqueFactor = clamp(gearRatio / 2.2, 0.72, 1.45);
        engineForce =
          effectiveThrottle *
          this.spec.maxEngineForceN *
          torqueFactor *
          healthScale *
          boostForceScale;
      }
    }

    if (this.input.brake > 0.01) {
      if (forwardSpeedMs > 1.2) {
        brakeForce = this.input.brake * this.spec.maxBrakeForceN;
      } else {
        // Reverse gear
        if (forwardSpeedMs > -maxSpeedMs * 0.35) {
          engineForce = -this.input.brake * this.spec.maxEngineForceN * 0.65 * healthScale;
        }
      }
    }

    const drivenCount = this.spec.wheels.reduce((acc, w) => acc + (w.isDriven ? 1 : 0), 0) || 2;
    const forcePerDrivenWheel = engineForce / drivenCount;

    if (this.rapierBody !== null && this.rapierController !== null) {
      this.stepRapierVehicle(
        dt,
        forcePerDrivenWheel,
        brakeForce,
        frontGrip,
        rearGrip,
        heightWater
      );
    } else {
      this.stepDeterministicVehicle(
        dt,
        forcePerDrivenWheel,
        brakeForce,
        frontGrip,
        rearGrip,
        raycastFn
      );
    }

    if (heightWater !== undefined) {
      const groundY = heightWater.getGroundHeight(this.pos.x, this.pos.z);
      const minVehicleY = groundY + this.spec.halfExtents.y + 0.01;
      if (this.pos.y < minVehicleY) {
        this.pos.y = groundY + this.spec.halfExtents.y + 0.05;
        if (this.linvel.y < 0) {
          this.linvel.y = 0;
        }
        if (this.rapierBody !== null) {
          this.rapierBody.setTranslation(this.pos, true);
          this.rapierBody.setLinvel(this.linvel, true);
        }
      }
    }

    this.syncWheelSAB(dt, forwardSpeedMs, sabBuffers);
  }

  private updateTransmission(dt: number, forwardSpeedMs: number, boostSpeedScale = 1.0): void {
    const absSpeedMs = Math.abs(forwardSpeedMs);
    const maxSpeedMs = Math.max((this.spec.maxSpeedKmh * boostSpeedScale) / 3.6, 20);
    const gearCount = clamp(this.spec.gearCount, 5, 6);

    if (forwardSpeedMs < -0.8 && this.input.brake > 0.1) {
      this.currentGear = -1;
      const revNorm = clamp(absSpeedMs / (maxSpeedMs * 0.35), 0, 1);
      const targetRpm = 1000 + revNorm * 4500 + this.input.brake * 800;
      this.currentRpm = lerp(this.currentRpm, targetRpm, clamp(dt * 12, 0, 1));
      return;
    }

    if (this.currentGear < 1) {
      this.currentGear = 1;
    }

    const speedRatio = clamp(absSpeedMs / maxSpeedMs, 0, 1.05);
    const gearSpan = 1 / gearCount;
    const upshiftPoint = this.currentGear * gearSpan * 0.92;
    const downshiftPoint = (this.currentGear - 1) * gearSpan * 0.72;

    if (this.currentGear < gearCount && speedRatio > upshiftPoint && this.input.throttle > 0.15) {
      this.currentGear++;
    } else if (this.currentGear > 1 && speedRatio < downshiftPoint) {
      this.currentGear--;
    }

    const gearLow = (this.currentGear - 1) * gearSpan * 0.7;
    const gearHigh = this.currentGear * gearSpan;
    const inGearFrac = clamp((speedRatio - gearLow) / Math.max(gearHigh - gearLow, 0.08), 0, 1);
    const redline = this.spec.vehicleClass === 'supercar' || this.spec.vehicleClass === 'police_interceptor' ? 7800 : 6800;
    const targetRpm = clamp(900 + inGearFrac * (redline - 1200) + this.input.throttle * 650, 900, redline);
    this.currentRpm = lerp(this.currentRpm, targetRpm, clamp(dt * 14, 0, 1));
  }

  private stepRapierVehicle(
    dt: number,
    forcePerDrivenWheel: number,
    brakeForce: number,
    frontGrip: number,
    rearGrip: number,
    heightWater?: HeightWaterLookup
  ): void {
    const controller = this.rapierController!;
    const body = this.rapierBody!;
    const ownHandle = this.rapierCollider?.handle ?? -1;

    for (let i = 0; i < 4; i++) {
      const wheel = this.spec.wheels[i];
      if (!wheel) continue;

      controller.setWheelSteering(i, wheel.isSteerable ? this.currentSteerAngleRad : 0);
      controller.setWheelEngineForce(i, wheel.isDriven ? forcePerDrivenWheel : 0);

      const isRear = i >= 2;
      const wheelBrake =
        this.input.handbrake && isRear
          ? this.spec.maxBrakeForceN * 0.85
          : brakeForce * 0.25;
      controller.setWheelBrake(i, wheelBrake);

      const grip = isRear ? rearGrip : frontGrip;
      controller.setWheelSideFrictionStiffness(i, grip);
      controller.setWheelFrictionSlip(i, 2.2 * grip);
    }

    // Exclude vehicle's own chassis collider from wheel raycasts
    controller.updateVehicle(dt, undefined, undefined, (col) => col.handle !== ownHandle);

    // Subtle pitch/roll weight transfer & anti-roll stabilization torque
    rotateVec3ByQuat({ x: 1, y: 0, z: 0 }, this.rot, this.scratchRight);
    rotateVec3ByQuat({ x: 0, y: 0, z: 1 }, this.rot, this.scratchForward);
    const transferScale = this.spec.massKg * 0.25;
    body.addTorque(
      {
        x: this.scratchRight.x * -this.pitchTransfer * transferScale + this.scratchForward.x * this.rollTransfer * transferScale,
        y: 0,
        z: this.scratchRight.z * -this.pitchTransfer * transferScale + this.scratchForward.z * this.rollTransfer * transferScale,
      },
      true
    );

    // Refresh wheel telemetry from Rapier
    let anyRapierContact = false;
    for (let i = 0; i < 4; i++) {
      const wheel = this.spec.wheels[i];
      const inContact = controller.wheelIsInContact(i);
      if (inContact) anyRapierContact = true;
      this.wheelContacts[i] = inContact;
      if (wheel && inContact) {
        const len = controller.wheelSuspensionLength(i) ?? wheel.suspensionRestLength;
        const maxLen = wheel.suspensionRestLength + wheel.maxSuspensionTravel;
        const minLen = Math.max(0.02, wheel.suspensionRestLength - wheel.maxSuspensionTravel);
        const comp = clamp(1 - (len - minLen) / Math.max(maxLen - minLen, 0.05), 0, 1);
        this.wheelCompressions[i] = comp;
      } else {
        this.wheelCompressions[i] = 0;
      }
    }

    // Mirror updated body transform back for immediate reads
    const t = body.translation();
    const r = body.rotation();
    const v = body.linvel();
    const w = body.angvel();
    this.pos.x = t.x;
    this.pos.y = t.y;
    this.pos.z = t.z;
    this.rot.x = r.x;
    this.rot.y = r.y;
    this.rot.z = r.z;
    this.rot.w = r.w;
    this.linvel.x = v.x;
    this.linvel.y = v.y;
    this.linvel.z = v.z;
    this.angvel.x = w.x;
    this.angvel.y = w.y;
    this.angvel.z = w.z;

    // Heightfield-ground drive/steer/suspension fallback when chunk trimesh colliders
    // are not yet present under the wheels (e.g. during streaming or across chunk seams)
    if (!anyRapierContact && heightWater !== undefined) {
      const groundY = heightWater.getGroundHeight(this.pos.x, this.pos.z);
      if (this.pos.y <= groundY + 1.1) {
        const w0 = this.spec.wheels[0];
        const rideHeight = Math.max(
          this.spec.halfExtents.y + 0.14,
          -w0.localAnchor.y + w0.suspensionRestLength * 0.72 + w0.radiusMeters
        );
        const targetY = groundY + rideHeight;

        rotateVec3ByQuat({ x: 0, y: 0, z: 1 }, this.rot, this.scratchForward);
        rotateVec3ByQuat({ x: -1, y: 0, z: 0 }, this.rot, this.scratchRight);
        rotateVec3ByInvQuat(this.linvel, this.rot, this.scratchLocalVel);

        let forwardV = this.scratchLocalVel.z;
        let lateralV = this.scratchLocalVel.x;
        const invMass = 1 / this.spec.massKg;
        const drivenWheels = this.spec.wheels.reduce((acc, wh) => acc + (wh.isDriven ? 1 : 0), 0) || 2;
        const driveAccel = forcePerDrivenWheel * drivenWheels * invMass;
        forwardV += driveAccel * dt;

        const brakeDecel = (brakeForce * invMass + (this.input.handbrake ? 8.5 : 0)) * dt;
        if (Math.abs(forwardV) <= brakeDecel) {
          forwardV = 0;
        } else {
          forwardV -= Math.sign(forwardV) * brakeDecel;
        }
        forwardV *= Math.max(0, 1 - 0.14 * dt);

        const avgGrip = (frontGrip + rearGrip) * 0.5;
        lateralV *= Math.exp(-avgGrip * (this.input.handbrake ? 2.4 : 6.2) * dt);

        const wheelbase = Math.max(
          Math.abs(this.spec.wheels[0].localAnchor.z - this.spec.wheels[2].localAnchor.z),
          2.0
        );
        const driftYawBoost = this.input.handbrake ? 1.38 : 1.0;
        const yawRate =
          (forwardV / wheelbase) * Math.tan(this.currentSteerAngleRad) * driftYawBoost;

        this.linvel.x = this.scratchForward.x * forwardV + this.scratchRight.x * -lateralV;
        this.linvel.z = this.scratchForward.z * forwardV + this.scratchRight.z * -lateralV;

        if (this.pos.y <= targetY) {
          this.pos.y = targetY;
          this.linvel.y = Math.max(0, this.linvel.y);
          body.setTranslation(this.pos, true);
        } else {
          // Smooth spring damping toward target ride height
          this.linvel.y = lerp(this.linvel.y, (targetY - this.pos.y) * 10, clamp(dt * 12, 0, 1));
        }

        body.setLinvel(this.linvel, true);
        body.setAngvel({ x: this.angvel.x * 0.5, y: yawRate, z: this.angvel.z * 0.5 }, true);

        const baseComp = clamp(1 - (this.pos.y - groundY - this.spec.halfExtents.y) / 0.6, 0.25, 0.85);
        for (let i = 0; i < 4; i++) {
          this.wheelContacts[i] = true;
          this.wheelCompressions[i] = baseComp;
        }
      }
    }
  }

  private stepDeterministicVehicle(
    dt: number,
    forcePerDrivenWheel: number,
    brakeForce: number,
    frontGrip: number,
    rearGrip: number,
    raycastFn: RaycastFn
  ): void {
    rotateVec3ByQuat({ x: 0, y: -1, z: 0 }, this.rot, this.scratchRayDir);
    rotateVec3ByQuat({ x: 0, y: 0, z: 1 }, this.rot, this.scratchForward);
    rotateVec3ByQuat({ x: -1, y: 0, z: 0 }, this.rot, this.scratchRight);
    rotateVec3ByQuat({ x: 0, y: 1, z: 0 }, this.rot, this.scratchUp);

    let totalFy = -9.81 * this.spec.massKg;
    let groundedCount = 0;

    for (let i = 0; i < 4; i++) {
      const wheel = this.spec.wheels[i];
      if (!wheel) continue;

      rotateVec3ByQuat(wheel.localAnchor, this.rot, this.scratchWorldAnchor);
      const originX = this.pos.x + this.scratchWorldAnchor.x;
      const originY = this.pos.y + this.scratchWorldAnchor.y;
      const originZ = this.pos.z + this.scratchWorldAnchor.z;

      const maxRayLen = wheel.suspensionRestLength + wheel.maxSuspensionTravel + wheel.radiusMeters;
      const hit = raycastFn({
        origin: { x: originX, y: originY, z: originZ },
        direction: this.scratchRayDir,
        maxDistanceMeters: maxRayLen,
        collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_DYNAMIC,
        ignoreEntityId: this.entityId,
      });

      if (hit.hit) {
        groundedCount++;
        this.wheelContacts[i] = true;
        const currentLen = clamp(hit.distanceMeters - wheel.radiusMeters, 0, wheel.suspensionRestLength + wheel.maxSuspensionTravel);
        const compressionRatio = clamp(
          1 - currentLen / Math.max(wheel.suspensionRestLength, 0.05),
          0,
          1
        );
        // Weight transfer bias (front/rear pitch, left/right roll)
        const isFront = i < 2;
        const isLeft = i === 0 || i === 2;
        const transferBias =
          (isFront ? -this.pitchTransfer : this.pitchTransfer) +
          (isLeft ? -this.rollTransfer : this.rollTransfer);
        this.wheelCompressions[i] = clamp(compressionRatio + transferBias * 0.4, 0, 1);

        const springForce =
          (wheel.suspensionRestLength - currentLen) * wheel.suspensionStiffness * (this.spec.massKg * 0.025);
        const prevComp = this.prevWheelCompression[i] ?? compressionRatio;
        const damperForce = ((compressionRatio - prevComp) / Math.max(dt, 1e-4)) * wheel.suspensionDamping * 140;
        this.prevWheelCompression[i] = compressionRatio;

        totalFy += Math.max(0, springForce + damperForce);
      } else {
        this.wheelContacts[i] = false;
        this.wheelCompressions[i] = 0;
        this.prevWheelCompression[i] = 0;
      }
    }

    const invMass = 1 / this.spec.massKg;
    if (groundedCount > 0) {
      rotateVec3ByInvQuat(this.linvel, this.rot, this.scratchLocalVel);
      let forwardV = this.scratchLocalVel.z;
      let lateralV = this.scratchLocalVel.x;

      const drivenWheels = this.spec.wheels.reduce((acc, w) => acc + (w.isDriven ? 1 : 0), 0) || 2;
      const driveAccel = (forcePerDrivenWheel * drivenWheels * (groundedCount / 4)) * invMass;
      forwardV += driveAccel * dt;

      // Aerodynamic + rolling drag + braking
      const brakeDecel =
        (brakeForce * invMass + (this.input.handbrake ? 8.5 : 0)) * dt;
      if (Math.abs(forwardV) <= brakeDecel) {
        forwardV = 0;
      } else {
        forwardV -= Math.sign(forwardV) * brakeDecel;
      }
      forwardV *= Math.max(0, 1 - 0.14 * dt);

      // Lateral tire grip / drift damping
      const avgGrip = (frontGrip + rearGrip) * 0.5;
      const lateralDamp = Math.exp(-avgGrip * (this.input.handbrake ? 2.4 : 6.2) * dt);
      lateralV *= lateralDamp;

      // Steering yaw rate based on bicycle model
      const wheelbase = Math.max(
        Math.abs(this.spec.wheels[0].localAnchor.z - this.spec.wheels[2].localAnchor.z),
        2.0
      );
      const driftYawBoost = this.input.handbrake ? 1.38 : 1.0;
      const yawRate =
        (forwardV / wheelbase) * Math.tan(this.currentSteerAngleRad) * driftYawBoost;
      this.angvel.y = lerp(this.angvel.y, yawRate, clamp(dt * 12, 0, 1));

      // Reconstruct world velocity
      const newWorldVx = this.scratchForward.x * forwardV + this.scratchRight.x * -lateralV;
      const newWorldVz = this.scratchForward.z * forwardV + this.scratchRight.z * -lateralV;
      this.linvel.x = newWorldVx;
      this.linvel.z = newWorldVz;
    }

    this.linvel.y += totalFy * invMass * dt;
    this.linvel.y *= Math.max(0, 1 - 0.35 * dt);

    this.pos.x += this.linvel.x * dt;
    this.pos.y += this.linvel.y * dt;
    this.pos.z += this.linvel.z * dt;

    // Ground penetration prevention in fallback mode
    const centerGroundHit = raycastFn({
      origin: { x: this.pos.x, y: this.pos.y + 1.2, z: this.pos.z },
      direction: { x: 0, y: -1, z: 0 },
      maxDistanceMeters: 3.5,
      collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_DYNAMIC,
      ignoreEntityId: this.entityId,
    });
    const avgRest = this.spec.wheels[0].suspensionRestLength + this.spec.wheels[0].radiusMeters;
    const minChassisY = centerGroundHit.hit ? centerGroundHit.point.y + avgRest * 0.72 : avgRest * 0.72;
    if (this.pos.y < minChassisY) {
      this.pos.y = minChassisY;
      if (this.linvel.y < 0) this.linvel.y = 0;
    }

    // Integrate yaw rotation
    const yawDelta = this.angvel.y * dt;
    if (Math.abs(yawDelta) > 1e-6) {
      quatFromAxisAngle(0, 1, 0, yawDelta, this.scratchSteerQuat);
      multiplyQuats(this.scratchSteerQuat, this.rot, this.scratchWheelWorldQuat);
      this.rot.x = this.scratchWheelWorldQuat.x;
      this.rot.y = this.scratchWheelWorldQuat.y;
      this.rot.z = this.scratchWheelWorldQuat.z;
      this.rot.w = this.scratchWheelWorldQuat.w;
      normalizeQuat(this.rot);
    }
  }

  private syncWheelSAB(dt: number, forwardSpeedMs: number, sabBuffers: PhysicsSABBufferPair): void {
    for (let i = 0; i < 4; i++) {
      const wheel = this.spec.wheels[i];
      if (!wheel) continue;

      const compression = this.wheelCompressions[i] ?? 0;
      const travelOffset =
        wheel.suspensionRestLength * (1 - compression) -
        wheel.suspensionRestLength * 0.5;

      const localWheelPos: Vec3 = {
        x: wheel.localAnchor.x,
        y: wheel.localAnchor.y - travelOffset,
        z: wheel.localAnchor.z,
      };
      rotateVec3ByQuat(localWheelPos, this.rot, this.scratchWorldAnchor);

      const spinDelta = (forwardSpeedMs / Math.max(wheel.radiusMeters, 0.1)) * dt;
      const prevSpin = this.wheelSpinAngles[i] ?? 0;
      const newSpin = prevSpin + spinDelta;
      this.wheelSpinAngles[i] = newSpin;

      const steerAngle = wheel.isSteerable ? this.currentSteerAngleRad : 0;
      quatFromAxisAngle(0, 1, 0, steerAngle, this.scratchSteerQuat);
      quatFromAxisAngle(1, 0, 0, newSpin, this.scratchSpinQuat);
      multiplyQuats(this.scratchSteerQuat, this.scratchSpinQuat, this.scratchWheelLocalQuat);
      multiplyQuats(this.rot, this.scratchWheelLocalQuat, this.scratchWheelWorldQuat);
      normalizeQuat(this.scratchWheelWorldQuat);

      sabBuffers.writeWheelTransform(
        this.slotIndex,
        i,
        this.pos.x + this.scratchWorldAnchor.x,
        this.pos.y + this.scratchWorldAnchor.y,
        this.pos.z + this.scratchWorldAnchor.z,
        this.scratchWheelWorldQuat.x,
        this.scratchWheelWorldQuat.y,
        this.scratchWheelWorldQuat.z,
        this.scratchWheelWorldQuat.w,
        compression
      );
    }
  }

  getDamageState(): VehicleDamageState {
    return {
      chassisHealth: this.chassisHealth,
      engineHealth: this.engineHealth,
      detachedParts: [...this.detachedParts],
      headlightLeftBroken: this.headlightLeftBroken,
      headlightRightBroken: this.headlightRightBroken,
    };
  }

  getTelemetry(): VehicleRuntimeTelemetry {
    const speedKmh = Math.hypot(this.linvel.x, this.linvel.z) * 3.6;
    return {
      handle: this.handle,
      entityId: this.entityId,
      speedKmh,
      rpm: this.currentRpm,
      currentGear: this.currentGear,
      isDrifting: this.isDrifting,
      wheelContacts: [
        this.wheelContacts[0],
        this.wheelContacts[1],
        this.wheelContacts[2],
        this.wheelContacts[3],
      ],
      wheelCompressions: [
        this.wheelCompressions[0],
        this.wheelCompressions[1],
        this.wheelCompressions[2],
        this.wheelCompressions[3],
      ],
      headlightsOn:
        this.input.headlightsOn && !(this.headlightLeftBroken && this.headlightRightBroken),
      damage: this.getDamageState(),
    };
  }
}
