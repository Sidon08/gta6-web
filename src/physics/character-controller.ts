import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type {
  BodyHandle,
  CharacterHandle,
  CharacterInput,
  CharacterLocomotionState,
  CharacterStateSnapshot,
  EntityId,
  Quat,
  Vec3,
  VehicleHandle,
} from '../core/contracts/index.js';
import {
  clamp,
  extractYawFromQuat,
  lerp,
  quatFromYaw,
} from './math-utils.js';
import type { HeightWaterLookup } from './sab-sync.js';
import {
  COLLISION_MASK_CHARACTER,
  COLLISION_MASK_DYNAMIC,
  COLLISION_MASK_VEHICLE,
  COLLISION_MASK_WORLD,
  buildInteractionGroups,
  type MutableQuat,
  type MutableVec3,
} from './types.js';
import type { RaycastFn } from './vehicle-controller.js';

const DEFAULT_CHARACTER_INPUT: CharacterInput = {
  moveX: 0,
  moveZ: 0,
  cameraYawRad: 0,
  sprint: false,
  jump: false,
  crouchOrCover: false,
  interact: false,
};

const WALK_SPEED_MS = 4.2;
const SPRINT_SPEED_MS = 7.4;
const SWIM_SPEED_MS = 3.2;
const COVER_SPEED_MS = 2.6;
const JUMP_SPEED_MS = 6.2;
const GRAVITY_MS2 = 18.0;
const MAX_MANTLE_HEIGHT_METERS = 1.4;
const HIGH_SPEED_RAGDOLL_DELTA_V = 12.0;

export class PhysicsCharacterController {
  readonly handle: CharacterHandle;
  readonly entityId: EntityId;
  readonly slotIndex: number;
  readonly radiusMeters: number;
  readonly heightMeters: number;
  readonly massKg = 78;

  bodyHandle: BodyHandle;

  private rapier: typeof RAPIER_NS | null = null;
  private rapierWorld: RAPIER_NS.World | null = null;
  private rapierBody: RAPIER_NS.RigidBody | null = null;
  private rapierCollider: RAPIER_NS.Collider | null = null;
  private rapierCharCtrl: RAPIER_NS.KinematicCharacterController | null = null;

  private input: CharacterInput = DEFAULT_CHARACTER_INPUT;
  private locomotion: CharacterLocomotionState = 'idle';

  private readonly pos: MutableVec3;
  private readonly vel: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly rot: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly prevVel: MutableVec3 = { x: 0, y: 0, z: 0 };

  private yawRad = 0;
  private isGrounded = true;
  private waterSubmersion = 0;
  private stamina = 100;
  private activeVehicle: VehicleHandle | null = null;
  private activeSeatIndex = 0;

  // Mantle state
  private mantleElapsed = 0;
  private readonly mantleDuration = 0.34;
  private readonly mantleStart: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly mantleTarget: MutableVec3 = { x: 0, y: 0, z: 0 };

  // Cover state
  private readonly coverNormal: MutableVec3 = { x: 0, y: 0, z: 1 };

  // Ragdoll state
  private ragdollElapsed = 0;
  private ragdollSettledTime = 0;

  private prevJumpPressed = false;

  constructor(
    handle: CharacterHandle,
    entityId: EntityId,
    slotIndex: number,
    position: Vec3,
    radiusMeters: number,
    heightMeters: number
  ) {
    this.handle = handle;
    this.entityId = entityId;
    this.slotIndex = slotIndex;
    this.radiusMeters = Math.max(0.2, radiusMeters);
    this.heightMeters = Math.max(this.radiusMeters * 2 + 0.2, heightMeters);
    this.bodyHandle = (handle as number) as BodyHandle;
    this.pos = { x: position.x, y: position.y, z: position.z };
  }

  attachRapier(
    rapier: typeof RAPIER_NS,
    world: RAPIER_NS.World
  ): { colliderHandle: number; bodyHandle: BodyHandle } {
    const capsuleHalfHeight = Math.max(0.1, this.heightMeters * 0.5 - this.radiusMeters);
    const rbDesc = rapier.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(this.pos.x, this.pos.y, this.pos.z)
      .setRotation(this.rot)
      .setCanSleep(false);

    const body = world.createRigidBody(rbDesc);
    const colDesc = rapier.ColliderDesc.capsule(capsuleHalfHeight, this.radiusMeters)
      .setMass(this.massKg)
      .setFriction(0.6)
      .setRestitution(0.05)
      .setCollisionGroups(
        buildInteractionGroups(
          COLLISION_MASK_CHARACTER,
          COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_DYNAMIC
        )
      )
      .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS);

    const collider = world.createCollider(colDesc, body);
    const charCtrl = world.createCharacterController(0.03);
    charCtrl.setUp({ x: 0, y: 1, z: 0 });
    charCtrl.setMaxSlopeClimbAngle((48 * Math.PI) / 180);
    charCtrl.setMinSlopeSlideAngle((52 * Math.PI) / 180);
    charCtrl.enableAutostep(0.38, 0.22, true);
    charCtrl.enableSnapToGround(0.25);
    charCtrl.setApplyImpulsesToDynamicBodies(true);
    charCtrl.setCharacterMass(this.massKg);

    this.rapier = rapier;
    this.rapierWorld = world;
    this.rapierBody = body;
    this.rapierCollider = collider;
    this.rapierCharCtrl = charCtrl;
    this.bodyHandle = body.handle as BodyHandle;

    return {
      colliderHandle: collider.handle,
      bodyHandle: this.bodyHandle,
    };
  }

  detachRapier(world: RAPIER_NS.World): void {
    if (this.rapierCharCtrl !== null) {
      world.removeCharacterController(this.rapierCharCtrl);
      this.rapierCharCtrl = null;
    }
    if (this.rapierBody !== null) {
      world.removeRigidBody(this.rapierBody);
      this.rapierBody = null;
      this.rapierCollider = null;
    }
    this.rapier = null;
    this.rapierWorld = null;
  }

  getRapierColliderHandle(): number | null {
    return this.rapierCollider !== null ? this.rapierCollider.handle : null;
  }

  setInput(input: CharacterInput): void {
    this.input = input;
  }

  getPosition(): Vec3 {
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z };
  }

  getRotation(): Quat {
    return { x: this.rot.x, y: this.rot.y, z: this.rot.z, w: this.rot.w };
  }

  getVelocity(): Vec3 {
    return { x: this.vel.x, y: this.vel.y, z: this.vel.z };
  }

  getActiveVehicle(): VehicleHandle | null {
    return this.activeVehicle;
  }

  applyImpulse(impulse: Vec3): void {
    const dv = Math.hypot(impulse.x, impulse.y, impulse.z) / this.massKg;
    if (this.locomotion !== 'ragdoll' && this.locomotion !== 'in_vehicle' && dv >= HIGH_SPEED_RAGDOLL_DELTA_V) {
      this.triggerRagdoll(impulse);
      return;
    }

    if (this.locomotion === 'ragdoll' && this.rapierBody !== null) {
      this.rapierBody.applyImpulse(impulse, true);
      return;
    }

    this.vel.x += impulse.x / this.massKg;
    this.vel.y += impulse.y / this.massKg;
    this.vel.z += impulse.z / this.massKg;
  }

  onImpactSpeedDelta(deltaSpeedMs: number, normal: Vec3): void {
    if (
      this.locomotion !== 'ragdoll' &&
      this.locomotion !== 'in_vehicle' &&
      deltaSpeedMs >= HIGH_SPEED_RAGDOLL_DELTA_V
    ) {
      const mag = deltaSpeedMs * this.massKg;
      this.triggerRagdoll({
        x: normal.x * mag,
        y: Math.max(normal.y * mag, 3.5 * this.massKg),
        z: normal.z * mag,
      });
    }
  }

  triggerRagdoll(impulse: Vec3): void {
    if (this.locomotion === 'in_vehicle') {
      this.activeVehicle = null;
      if (this.rapierCollider !== null) {
        this.rapierCollider.setEnabled(true);
      }
    }
    this.locomotion = 'ragdoll';
    this.isGrounded = false;
    this.ragdollElapsed = 0;
    this.ragdollSettledTime = 0;

    if (this.rapier !== null && this.rapierBody !== null) {
      this.rapierBody.setBodyType(this.rapier.RigidBodyType.Dynamic, true);
      this.rapierBody.setEnabledRotations(true, true, true, true);
      this.rapierBody.setGravityScale(1.0, true);
      this.rapierBody.setLinearDamping(0.35);
      this.rapierBody.setAngularDamping(0.65);
      this.rapierBody.setLinvel(this.vel, true);
      this.rapierBody.applyImpulse(impulse, true);
      this.rapierBody.applyTorqueImpulse(
        {
          x: (impulse.z / this.massKg) * 4,
          y: 0.5,
          z: (-impulse.x / this.massKg) * 4,
        },
        true
      );
    } else {
      this.vel.x += impulse.x / this.massKg;
      this.vel.y += Math.max(impulse.y / this.massKg, 2.5);
      this.vel.z += impulse.z / this.massKg;
    }
  }

  recoverFromRagdoll(): void {
    if (this.locomotion !== 'ragdoll') return;

    if (this.rapier !== null && this.rapierBody !== null) {
      const t = this.rapierBody.translation();
      const r = this.rapierBody.rotation();
      this.pos.x = t.x;
      this.pos.y = t.y + 0.12;
      this.pos.z = t.z;
      this.yawRad = extractYawFromQuat(r);
      quatFromYaw(this.yawRad, this.rot);

      this.rapierBody.setBodyType(this.rapier.RigidBodyType.KinematicPositionBased, true);
      this.rapierBody.setEnabledRotations(false, false, false, true);
      this.rapierBody.setTranslation(this.pos, true);
      this.rapierBody.setRotation(this.rot, true);
    } else {
      quatFromYaw(this.yawRad, this.rot);
    }

    this.vel.x = 0;
    this.vel.y = 0;
    this.vel.z = 0;
    this.locomotion = this.waterSubmersion > 0.5 ? 'swimming' : 'idle';
  }

  teleport(position: Vec3, groundY: number): void {
    if (this.locomotion === 'ragdoll' && this.rapier !== null && this.rapierBody !== null) {
      this.rapierBody.setBodyType(this.rapier.RigidBodyType.KinematicPositionBased, true);
      this.rapierBody.setEnabledRotations(false, false, false, true);
      quatFromYaw(this.yawRad, this.rot);
      this.rapierBody.setRotation(this.rot, true);
    }

    this.pos.x = position.x;
    this.pos.y = Math.max(position.y, groundY + 1.15);
    this.pos.z = position.z;
    this.vel.x = 0;
    this.vel.y = 0;
    this.vel.z = 0;
    this.prevVel.x = 0;
    this.prevVel.y = 0;
    this.prevVel.z = 0;
    this.isGrounded = false;
    this.mantleElapsed = 0;
    this.ragdollElapsed = 0;
    this.ragdollSettledTime = 0;
    if (this.locomotion !== 'in_vehicle') {
      this.locomotion = 'idle';
    }

    if (this.rapierBody !== null) {
      this.rapierBody.setTranslation(this.pos, true);
      this.rapierBody.setNextKinematicTranslation(this.pos);
      this.rapierBody.setLinvel(this.vel, true);
      this.rapierBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  mountInVehicle(vehicle: VehicleHandle, seatIndex: number): void {
    this.activeVehicle = vehicle;
    this.activeSeatIndex = seatIndex;
    this.locomotion = 'in_vehicle';
    this.isGrounded = false;
    this.vel.x = 0;
    this.vel.y = 0;
    this.vel.z = 0;
    if (this.rapierCollider !== null) {
      this.rapierCollider.setEnabled(false);
    }
  }

  dismountFromVehicle(vehiclePos: Vec3, vehicleRot: Quat): void {
    if (this.activeVehicle === null) return;
    const isLeftSide = this.activeSeatIndex % 2 === 0;
    const sideOffset = isLeftSide ? -1.45 : 1.45;
    // Rotate side offset by vehicle yaw
    const yaw = extractYawFromQuat(vehicleRot);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    this.pos.x = vehiclePos.x + sideOffset * cosY;
    this.pos.y = vehiclePos.y + this.heightMeters * 0.5;
    this.pos.z = vehiclePos.z - sideOffset * sinY;
    this.yawRad = yaw;
    quatFromYaw(this.yawRad, this.rot);

    this.activeVehicle = null;
    this.locomotion = 'idle';
    this.vel.x = 0;
    this.vel.y = 0;
    this.vel.z = 0;

    if (this.rapierBody !== null) {
      this.rapierBody.setTranslation(this.pos, true);
      this.rapierBody.setRotation(this.rot, true);
    }
    if (this.rapierCollider !== null) {
      this.rapierCollider.setEnabled(true);
    }
  }

  step(
    dt: number,
    simTimeSec: number,
    heightWater: HeightWaterLookup,
    raycastFn: RaycastFn,
    mountedVehicleState?: { readonly pos: Vec3; readonly rot: Quat; readonly vel: Vec3 }
  ): void {
    if (this.locomotion === 'in_vehicle') {
      if (mountedVehicleState !== undefined) {
        this.pos.x = mountedVehicleState.pos.x;
        this.pos.y = mountedVehicleState.pos.y + 0.35;
        this.pos.z = mountedVehicleState.pos.z;
        this.rot.x = mountedVehicleState.rot.x;
        this.rot.y = mountedVehicleState.rot.y;
        this.rot.z = mountedVehicleState.rot.z;
        this.rot.w = mountedVehicleState.rot.w;
        this.vel.x = mountedVehicleState.vel.x;
        this.vel.y = mountedVehicleState.vel.y;
        this.vel.z = mountedVehicleState.vel.z;
        if (this.rapierBody !== null) {
          this.rapierBody.setNextKinematicTranslation(this.pos);
          this.rapierBody.setNextKinematicRotation(this.rot);
        }
      }
      return;
    }

    // Water submersion query
    const footY = this.pos.y - this.heightMeters * 0.5;
    const groundY = heightWater.getGroundHeight(this.pos.x, this.pos.z);
    const waterDepth = heightWater.getWaterDepth(this.pos.x, this.pos.z, simTimeSec);
    const waterSurfaceY = groundY + waterDepth;
    this.waterSubmersion =
      waterDepth > 0.05 ? clamp((waterSurfaceY - footY) / this.heightMeters, 0, 1) : 0;

    // Ragdoll state
    if (this.locomotion === 'ragdoll') {
      this.stepRagdoll(dt, groundY, waterSurfaceY);
      return;
    }

    // Mantle interpolation
    if (this.locomotion === 'mantling') {
      this.stepMantle(dt);
      return;
    }

    // Compute world-space desired horizontal move direction from cameraYawRad
    const inX = clamp(this.input.moveX, -1, 1);
    const inZ = clamp(this.input.moveZ, -1, 1);
    const inputMag = Math.min(1, Math.hypot(inX, inZ));
    const cosYaw = Math.cos(this.input.cameraYawRad);
    const sinYaw = Math.sin(this.input.cameraYawRad);

    // Camera forward = (sin(yaw), 0, cos(yaw)), right = (-cos(yaw), 0, sin(yaw)) or standard
    let moveDirX = inX * cosYaw + inZ * sinYaw;
    let moveDirZ = -inX * sinYaw + inZ * cosYaw;
    const dirLen = Math.hypot(moveDirX, moveDirZ);
    if (dirLen > 1e-5) {
      moveDirX /= dirLen;
      moveDirZ /= dirLen;
    } else {
      moveDirX = 0;
      moveDirZ = 0;
    }

    // Ocean swimming transition when waterSubmersion > 0.5
    if (this.waterSubmersion > 0.5) {
      this.stepSwimming(dt, moveDirX, moveDirZ, inputMag, waterSurfaceY, groundY);
      return;
    }

    // Stamina update
    const wantsSprint = this.input.sprint && inputMag > 0.1 && this.isGrounded && !this.input.crouchOrCover;
    const canSprint = wantsSprint && this.stamina > 2;
    if (canSprint) {
      this.stamina = clamp(this.stamina - 18 * dt, 0, 100);
    } else {
      this.stamina = clamp(this.stamina + 14 * dt, 0, 100);
    }

    // Cover snap check
    if (this.input.crouchOrCover && this.isGrounded) {
      const probeYaw = inputMag > 0.1 ? Math.atan2(moveDirX, moveDirZ) : this.yawRad;
      const probeHit = raycastFn({
        origin: { x: this.pos.x, y: footY + 0.65, z: this.pos.z },
        direction: { x: Math.sin(probeYaw), y: 0, z: Math.cos(probeYaw) },
        maxDistanceMeters: this.radiusMeters + 1.15,
        collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_DYNAMIC,
        ignoreEntityId: this.entityId,
      });

      if (probeHit.hit && Math.abs(probeHit.normal.y) < 0.35) {
        this.locomotion = 'in_cover';
        this.coverNormal.x = probeHit.normal.x;
        this.coverNormal.y = 0;
        this.coverNormal.z = probeHit.normal.z;
        // Snap lightly to cover wall
        const snapDist = probeHit.distanceMeters - (this.radiusMeters + 0.08);
        if (Math.abs(snapDist) > 0.02 && snapDist > -0.25) {
          this.pos.x += Math.sin(probeYaw) * snapDist * 0.5;
          this.pos.z += Math.cos(probeYaw) * snapDist * 0.5;
        }
      } else if (this.locomotion === 'in_cover') {
        this.locomotion = 'idle';
      }
    } else if (this.locomotion === 'in_cover') {
      this.locomotion = 'idle';
    }

    // Check mantle when pressing jump or moving into a <= 1.4m obstacle
    const jumpTriggered = this.input.jump && !this.prevJumpPressed;
    this.prevJumpPressed = this.input.jump;

    if (
      (jumpTriggered || inputMag > 0.4) &&
      this.locomotion !== 'in_cover' &&
      dirLen > 0.2
    ) {
      if (this.tryStartMantle(moveDirX, moveDirZ, footY, raycastFn)) {
        return;
      }
    }

    // Horizontal target speed
    let targetSpeed = 0;
    if (this.locomotion === 'in_cover') {
      // Restrict movement to wall tangent
      const tangentX = -this.coverNormal.z;
      const tangentZ = this.coverNormal.x;
      const tangentProj = moveDirX * tangentX + moveDirZ * tangentZ;
      moveDirX = tangentX * Math.sign(tangentProj);
      moveDirZ = tangentZ * Math.sign(tangentProj);
      targetSpeed = Math.abs(tangentProj) * inputMag * COVER_SPEED_MS;
      this.yawRad = Math.atan2(this.coverNormal.x, this.coverNormal.z);
    } else {
      targetSpeed = (canSprint ? SPRINT_SPEED_MS : WALK_SPEED_MS) * inputMag;
      if (inputMag > 0.08) {
        this.yawRad = Math.atan2(moveDirX, moveDirZ);
      }
    }
    quatFromYaw(this.yawRad, this.rot);

    this.vel.x = lerp(this.vel.x, moveDirX * targetSpeed, clamp(dt * 14, 0, 1));
    this.vel.z = lerp(this.vel.z, moveDirZ * targetSpeed, clamp(dt * 14, 0, 1));

    // Jump & gravity
    if (jumpTriggered && this.isGrounded && this.locomotion !== 'in_cover') {
      this.vel.y = JUMP_SPEED_MS;
      this.isGrounded = false;
    } else if (!this.isGrounded) {
      this.vel.y -= GRAVITY_MS2 * dt;
    } else {
      this.vel.y = Math.min(this.vel.y, -0.5);
    }

    const desiredDx = this.vel.x * dt;
    const desiredDy = this.vel.y * dt;
    const desiredDz = this.vel.z * dt;

    if (
      this.rapierCharCtrl !== null &&
      this.rapierCollider !== null &&
      this.rapierBody !== null
    ) {
      this.rapierCharCtrl.computeColliderMovement(
        this.rapierCollider,
        { x: desiredDx, y: desiredDy, z: desiredDz },
        undefined,
        undefined,
        (col) => col.handle !== this.rapierCollider?.handle
      );
      const computed = this.rapierCharCtrl.computedMovement();
      this.pos.x += computed.x;
      this.pos.y += computed.y;
      this.pos.z += computed.z;
      this.isGrounded = this.rapierCharCtrl.computedGrounded();
      if (this.isGrounded && this.vel.y < 0) {
        this.vel.y = 0;
      }

      // Check high-speed impact delta-V from dynamic collisions
      const actualVx = computed.x / Math.max(dt, 1e-4);
      const actualVz = computed.z / Math.max(dt, 1e-4);
      const dv = Math.hypot(actualVx - this.prevVel.x, actualVz - this.prevVel.z);
      if (dv > HIGH_SPEED_RAGDOLL_DELTA_V && this.rapierCharCtrl.numComputedCollisions() > 0) {
        const col = this.rapierCharCtrl.computedCollision(0);
        const normal = col?.normal1 ?? { x: 0, y: 1, z: 0 };
        this.onImpactSpeedDelta(dv, normal);
        return;
      }

      // Terrain floor safety net: prevent falling below HeightWaterLookup terrain
      // when crossing chunk seams or before static colliders arrive
      const minCenterY = groundY + this.heightMeters * 0.5;
      if (
        this.pos.y < minCenterY - 0.08 ||
        (this.pos.y <= minCenterY + 0.02 && this.vel.y <= 0)
      ) {
        this.pos.y = minCenterY;
        this.vel.y = 0;
        this.isGrounded = true;
        this.rapierBody.setTranslation(this.pos, true);
      }

      this.rapierBody.setNextKinematicTranslation(this.pos);
      this.rapierBody.setNextKinematicRotation(this.rot);
    } else {
      // Deterministic fallback integration + raycast ground check
      this.pos.x += desiredDx;
      this.pos.y += desiredDy;
      this.pos.z += desiredDz;

      const groundHit = raycastFn({
        origin: { x: this.pos.x, y: this.pos.y + 0.3, z: this.pos.z },
        direction: { x: 0, y: -1, z: 0 },
        maxDistanceMeters: this.heightMeters * 0.5 + 0.6,
        collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_DYNAMIC,
        ignoreEntityId: this.entityId,
      });

      const supportY = groundHit.hit ? Math.max(groundHit.point.y, groundY) : groundY;
      const minCenterY = supportY + this.heightMeters * 0.5;
      if (this.pos.y <= minCenterY + 0.03 && this.vel.y <= 0) {
        this.pos.y = minCenterY;
        this.vel.y = 0;
        this.isGrounded = true;
      } else {
        this.isGrounded = false;
      }
    }

    this.prevVel.x = this.vel.x;
    this.prevVel.y = this.vel.y;
    this.prevVel.z = this.vel.z;

    if (this.locomotion !== 'in_cover') {
      if (!this.isGrounded) {
        this.locomotion = 'airborne';
      } else if (inputMag > 0.08) {
        this.locomotion = canSprint ? 'sprinting' : 'walking';
      } else {
        this.locomotion = 'idle';
      }
    }
  }

  private tryStartMantle(
    dirX: number,
    dirZ: number,
    footY: number,
    raycastFn: RaycastFn
  ): boolean {
    const chestOrigin: Vec3 = { x: this.pos.x, y: footY + 0.55, z: this.pos.z };
    const chestHit = raycastFn({
      origin: chestOrigin,
      direction: { x: dirX, y: 0, z: dirZ },
      maxDistanceMeters: this.radiusMeters + 0.65,
      collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_DYNAMIC,
      ignoreEntityId: this.entityId,
    });
    if (!chestHit.hit || Math.abs(chestHit.normal.y) > 0.45) {
      return false;
    }

    // Check head clearance above max mantle height
    const headOrigin: Vec3 = { x: this.pos.x, y: footY + MAX_MANTLE_HEIGHT_METERS + 0.25, z: this.pos.z };
    const headHit = raycastFn({
      origin: headOrigin,
      direction: { x: dirX, y: 0, z: dirZ },
      maxDistanceMeters: this.radiusMeters + 0.85,
      collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_DYNAMIC,
      ignoreEntityId: this.entityId,
    });
    if (headHit.hit) {
      return false;
    }

    // Probe downward onto the ledge top
    const ledgeProbeX = this.pos.x + dirX * (this.radiusMeters + 0.52);
    const ledgeProbeZ = this.pos.z + dirZ * (this.radiusMeters + 0.52);
    const ledgeHit = raycastFn({
      origin: { x: ledgeProbeX, y: footY + MAX_MANTLE_HEIGHT_METERS + 0.15, z: ledgeProbeZ },
      direction: { x: 0, y: -1, z: 0 },
      maxDistanceMeters: MAX_MANTLE_HEIGHT_METERS + 0.2,
      collisionMask: COLLISION_MASK_WORLD | COLLISION_MASK_VEHICLE | COLLISION_MASK_DYNAMIC,
      ignoreEntityId: this.entityId,
    });

    if (!ledgeHit.hit) {
      return false;
    }

    const climbHeight = ledgeHit.point.y - footY;
    if (climbHeight < 0.35 || climbHeight > MAX_MANTLE_HEIGHT_METERS) {
      return false;
    }

    this.locomotion = 'mantling';
    this.isGrounded = false;
    this.mantleElapsed = 0;
    this.mantleStart.x = this.pos.x;
    this.mantleStart.y = this.pos.y;
    this.mantleStart.z = this.pos.z;
    this.mantleTarget.x = ledgeProbeX;
    this.mantleTarget.y = ledgeHit.point.y + this.heightMeters * 0.5;
    this.mantleTarget.z = ledgeProbeZ;
    this.vel.x = 0;
    this.vel.y = 0;
    this.vel.z = 0;
    this.yawRad = Math.atan2(dirX, dirZ);
    quatFromYaw(this.yawRad, this.rot);
    return true;
  }

  private stepMantle(dt: number): void {
    this.mantleElapsed += dt;
    const t = clamp(this.mantleElapsed / this.mantleDuration, 0, 1);
    const smoothT = t * t * (3 - 2 * t);

    // Climb vertically first, then step forward onto ledge
    const vertT = clamp(smoothT * 1.35, 0, 1);
    const horizT = clamp((smoothT - 0.2) / 0.8, 0, 1);

    this.pos.x = lerp(this.mantleStart.x, this.mantleTarget.x, horizT);
    this.pos.y = lerp(this.mantleStart.y, this.mantleTarget.y, vertT);
    this.pos.z = lerp(this.mantleStart.z, this.mantleTarget.z, horizT);

    if (this.rapierBody !== null) {
      this.rapierBody.setNextKinematicTranslation(this.pos);
      this.rapierBody.setNextKinematicRotation(this.rot);
    }

    if (t >= 1) {
      this.locomotion = 'idle';
      this.isGrounded = true;
    }
  }

  private stepSwimming(
    dt: number,
    moveDirX: number,
    moveDirZ: number,
    inputMag: number,
    waterSurfaceY: number,
    groundY: number
  ): void {
    this.locomotion = 'swimming';
    this.isGrounded = false;

    const swimSpeed = SWIM_SPEED_MS * (this.input.sprint ? 1.35 : 1.0) * inputMag;
    if (inputMag > 0.08) {
      this.yawRad = Math.atan2(moveDirX, moveDirZ);
      quatFromYaw(this.yawRad, this.rot);
    }

    this.vel.x = lerp(this.vel.x, moveDirX * swimSpeed, clamp(dt * 6, 0, 1));
    this.vel.z = lerp(this.vel.z, moveDirZ * swimSpeed, clamp(dt * 6, 0, 1));

    // Archimedes buoyancy restoring character toward chest-level float height
    const floatTargetY = waterSurfaceY - this.heightMeters * 0.22;
    const depthError = floatTargetY - this.pos.y;
    const buoyancyAccel = depthError * 14.0 - this.vel.y * 4.5;
    const diveInput = this.input.jump ? 3.5 : this.input.crouchOrCover ? -3.0 : 0;
    this.vel.y += (buoyancyAccel + diveInput) * dt;
    this.vel.y = clamp(this.vel.y, -4.5, 4.5);

    const dx = this.vel.x * dt;
    const dy = this.vel.y * dt;
    const dz = this.vel.z * dt;

    if (
      this.rapierCharCtrl !== null &&
      this.rapierCollider !== null &&
      this.rapierBody !== null
    ) {
      this.rapierCharCtrl.computeColliderMovement(
        this.rapierCollider,
        { x: dx, y: dy, z: dz },
        undefined,
        undefined,
        (col) => col.handle !== this.rapierCollider?.handle
      );
      const computed = this.rapierCharCtrl.computedMovement();
      this.pos.x += computed.x;
      this.pos.y += computed.y;
      this.pos.z += computed.z;
      const minCenterY = groundY + this.heightMeters * 0.5;
      if (this.pos.y < minCenterY) {
        this.pos.y = minCenterY;
        if (this.vel.y < 0) this.vel.y = 0;
        this.rapierBody.setTranslation(this.pos, true);
      }
      this.rapierBody.setNextKinematicTranslation(this.pos);
      this.rapierBody.setNextKinematicRotation(this.rot);
    } else {
      this.pos.x += dx;
      this.pos.y += dy;
      this.pos.z += dz;
      const minCenterY = groundY + this.heightMeters * 0.5;
      if (this.pos.y < minCenterY) {
        this.pos.y = minCenterY;
        if (this.vel.y < 0) this.vel.y = 0;
      }
    }
  }

  private stepRagdoll(dt: number, groundY: number, waterSurfaceY: number): void {
    this.ragdollElapsed += dt;

    if (this.rapierBody !== null && this.rapierWorld !== null) {
      const t = this.rapierBody.translation();
      const r = this.rapierBody.rotation();
      const v = this.rapierBody.linvel();
      this.pos.x = t.x;
      this.pos.y = t.y;
      this.pos.z = t.z;
      this.rot.x = r.x;
      this.rot.y = r.y;
      this.rot.z = r.z;
      this.rot.w = r.w;
      this.vel.x = v.x;
      this.vel.y = v.y;
      this.vel.z = v.z;

      if (this.waterSubmersion > 0.5) {
        const floatY = waterSurfaceY - this.heightMeters * 0.25;
        const buoyForce = (floatY - this.pos.y) * this.massKg * 12;
        this.rapierBody.addForce({ x: 0, y: buoyForce, z: 0 }, true);
      }

      const minRagdollY = groundY + this.radiusMeters;
      if (this.pos.y < minRagdollY) {
        this.pos.y = minRagdollY;
        if (this.vel.y < 0) {
          this.vel.y = -this.vel.y * 0.2;
        }
        this.rapierBody.setTranslation(this.pos, true);
        this.rapierBody.setLinvel(this.vel, true);
      }
    } else {
      // Deterministic ragdoll ballistic integration
      this.vel.y -= GRAVITY_MS2 * dt;
      if (this.waterSubmersion > 0.5) {
        this.vel.y += 26 * dt;
        this.vel.x *= Math.max(0, 1 - 2.5 * dt);
        this.vel.z *= Math.max(0, 1 - 2.5 * dt);
      }
      this.pos.x += this.vel.x * dt;
      this.pos.y += this.vel.y * dt;
      this.pos.z += this.vel.z * dt;

      const minY = groundY + this.radiusMeters;
      if (this.pos.y <= minY) {
        this.pos.y = minY;
        if (this.vel.y < -1.5) {
          this.vel.y = -this.vel.y * 0.25;
        } else {
          this.vel.y = 0;
        }
        this.vel.x *= Math.max(0, 1 - 6.0 * dt);
        this.vel.z *= Math.max(0, 1 - 6.0 * dt);
      }
    }

    const speed = Math.hypot(this.vel.x, this.vel.y, this.vel.z);
    if (speed < 0.7 && this.ragdollElapsed > 1.2) {
      this.ragdollSettledTime += dt;
      if (this.ragdollSettledTime >= 1.0) {
        this.recoverFromRagdoll();
      }
    } else {
      this.ragdollSettledTime = 0;
    }
  }

  getStateSnapshot(): CharacterStateSnapshot {
    return {
      handle: this.handle,
      entityId: this.entityId,
      locomotion: this.locomotion,
      position: { x: this.pos.x, y: this.pos.y, z: this.pos.z },
      velocity: { x: this.vel.x, y: this.vel.y, z: this.vel.z },
      rotation: { x: this.rot.x, y: this.rot.y, z: this.rot.z, w: this.rot.w },
      isGrounded: this.isGrounded,
      waterSubmersion: this.waterSubmersion,
      stamina: this.stamina,
      activeVehicle: this.activeVehicle,
    };
  }
}
