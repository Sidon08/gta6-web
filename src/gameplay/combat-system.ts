/**
 * Combat, Ballistics, Recoil, Reload, Crime Reporting, and Cover System.
 * Uses cached physics raycasts, dynamic spread bloom, camera recoil kick,
 * grenade ballistic arcs, and Vice Strip cover points + dynamic wall cover.
 */

import type {
  CoverPoint,
  EntityId,
  IAISystem,
  IEventBus,
  IPhysicsSystem,
  IRenderEngine,
  ProtagonistId,
  Vec3,
} from '../core/contracts/index.js';
import type { InventoryManager } from './inventory-manager.js';
import type { ProtagonistManager } from './protagonist-manager.js';
import { getWeaponSpec, isFirearmCategory } from './weapon-catalog.js';

export interface CombatSystemDeps {
  readonly protagonists: ProtagonistManager;
  readonly inventory: InventoryManager;
  readonly eventBus: IEventBus;
  readonly physics: IPhysicsSystem;
  readonly ai: IAISystem;
  readonly renderEngine: IRenderEngine;
}

interface ActiveGrenade {
  readonly throwerEntity: EntityId;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  fuseRemainingSec: number;
  readonly damage: number;
  readonly blastRadiusMeters: number;
}

const DEFAULT_COVER_POINTS: readonly CoverPoint[] = [
  {
    id: 'ocean_drive_planter_1',
    position: { x: 256, y: 2.0, z: 18 },
    normal: { x: 0, y: 0, z: 1 },
    heightMeters: 1.15,
    isLowCover: true,
  },
  {
    id: 'ocean_drive_wall_1',
    position: { x: 268, y: 2.0, z: -28 },
    normal: { x: -1, y: 0, z: 0 },
    heightMeters: 1.9,
    isLowCover: false,
  },
  {
    id: 'ocean_drive_wall_2',
    position: { x: 252, y: 2.0, z: -60 },
    normal: { x: 1, y: 0, z: 0 },
    heightMeters: 1.25,
    isLowCover: true,
  },
  {
    id: 'causeway_barrier_east',
    position: { x: 42, y: 3.0, z: -4 },
    normal: { x: 1, y: 0, z: 0 },
    heightMeters: 1.1,
    isLowCover: true,
  },
  {
    id: 'causeway_barrier_west',
    position: { x: -120, y: 3.0, z: 4 },
    normal: { x: -1, y: 0, z: 0 },
    heightMeters: 1.1,
    isLowCover: true,
  },
  {
    id: 'club_malibu_pillar',
    position: { x: 246, y: 2.2, z: -96 },
    normal: { x: 1, y: 0, z: 0 },
    heightMeters: 2.2,
    isLowCover: false,
  },
  {
    id: 'downtown_garage_wall',
    position: { x: -244, y: 2.0, z: -63 },
    normal: { x: 1, y: 0, z: 0 },
    heightMeters: 1.25,
    isLowCover: true,
  },
];

const COVER_PROBE_DIRECTIONS: readonly Vec3[] = [
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0.7071, y: 0, z: 0.7071 },
  { x: -0.7071, y: 0, z: 0.7071 },
  { x: 0.7071, y: 0, z: -0.7071 },
  { x: -0.7071, y: 0, z: -0.7071 },
];

const COVER_SNAP_RADIUS_METERS = 2.6;
const COVER_BREAK_RADIUS_METERS = 3.2;
const SHOTGUN_PELLET_COUNT = 8;
const GRAVITY_MS2 = 9.81;

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-6) {
    return { x: 0, y: 0, z: 1 };
  }
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function applySpread(forward: Vec3, spreadRad: number, seedOffset: number): Vec3 {
  if (spreadRad <= 0) {
    return forward;
  }

  const refUp: Vec3 = Math.abs(forward.y) > 0.95 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  // right = normalize(cross(forward, refUp))
  const rx = forward.y * refUp.z - forward.z * refUp.y;
  const ry = forward.z * refUp.x - forward.x * refUp.z;
  const rz = forward.x * refUp.y - forward.y * refUp.x;
  const right = normalizeVec3({ x: rx, y: ry, z: rz });

  // up = cross(right, forward)
  const ux = right.y * forward.z - right.z * forward.y;
  const uy = right.z * forward.x - right.x * forward.z;
  const uz = right.x * forward.y - right.y * forward.x;

  // Pseudo-random deterministic-friendly spread using Math.random combined with pellet index
  const angle = Math.random() * Math.PI * 2 + seedOffset * 0.785;
  const radius = Math.sqrt(Math.random()) * spreadRad;
  const dx = Math.cos(angle) * radius;
  const dy = Math.sin(angle) * radius;

  return normalizeVec3({
    x: forward.x + right.x * dx + ux * dy,
    y: forward.y + right.y * dx + uy * dy,
    z: forward.z + right.z * dx + uz * dy,
  });
}

export class CombatSystem {
  private readonly deps: CombatSystemDeps;
  private readonly coverPoints: CoverPoint[] = [...DEFAULT_COVER_POINTS];
  private readonly activeGrenades: ActiveGrenade[] = [];

  private readonly fireCooldownByProtagonist: Record<ProtagonistId, number> = {
    lucia: 0,
    jason: 0,
  };
  private readonly bloomByProtagonist: Record<ProtagonistId, number> = {
    lucia: 0,
    jason: 0,
  };

  private _isInCover = false;
  private _activeCoverPoint: CoverPoint | null = null;
  private _dynamicCoverCounter = 0;

  public constructor(deps: CombatSystemDeps) {
    this.deps = deps;
  }

  public get isInCover(): boolean {
    return this._isInCover;
  }

  public get activeCoverPoint(): CoverPoint | null {
    return this._activeCoverPoint;
  }

  public registerCoverPoint(point: CoverPoint): void {
    this.coverPoints.push(point);
  }

  public getCoverPoints(): readonly CoverPoint[] {
    return this.coverPoints;
  }

  public exitCover(): void {
    if (!this._isInCover) {
      return;
    }
    this._isInCover = false;
    this._activeCoverPoint = null;
    if (this.deps.protagonists.getActiveVehicleHandle() === null) {
      this.deps.renderEngine.setCameraState({ mode: 'third_person' });
    }
  }

  public toggleCover(): boolean {
    if (this._isInCover) {
      this.exitCover();
      return false;
    }

    if (this.deps.protagonists.getActiveVehicleHandle() !== null) {
      return false;
    }

    const active = this.deps.protagonists.getActiveProfile();
    const pos = active.position;

    // 1. Check predefined/registered cover points within snap radius
    let nearestCover: CoverPoint | null = null;
    let nearestDistSq = COVER_SNAP_RADIUS_METERS * COVER_SNAP_RADIUS_METERS;

    for (const cp of this.coverPoints) {
      const dx = cp.position.x - pos.x;
      const dy = cp.position.y - pos.y;
      const dz = cp.position.z - pos.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= nearestDistSq) {
        nearestDistSq = dSq;
        nearestCover = cp;
      }
    }

    // 2. Dynamic physics raycast probe around waist height for nearby walls/vehicles
    if (nearestCover === null) {
      const probeOrigin: Vec3 = { x: pos.x, y: pos.y + 0.85, z: pos.z };
      let bestHitDist = COVER_SNAP_RADIUS_METERS;
      let bestHitPoint: Vec3 | null = null;
      let bestHitNormal: Vec3 | null = null;

      for (const dir of COVER_PROBE_DIRECTIONS) {
        const hit = this.deps.physics.raycastSyncCached({
          origin: probeOrigin,
          direction: dir,
          maxDistanceMeters: COVER_SNAP_RADIUS_METERS,
          collisionMask: 0xffffffff,
          ignoreEntityId: active.entityId,
        });
        if (hit.hit && hit.distanceMeters < bestHitDist) {
          bestHitDist = hit.distanceMeters;
          bestHitPoint = hit.point;
          bestHitNormal = hit.normal;
        }
      }

      if (bestHitPoint !== null && bestHitNormal !== null) {
        this._dynamicCoverCounter += 1;
        nearestCover = {
          id: `dynamic_cover_${this._dynamicCoverCounter}`,
          position: { x: bestHitPoint.x, y: pos.y, z: bestHitPoint.z },
          normal: { ...bestHitNormal },
          heightMeters: 1.2,
          isLowCover: true,
        };
      }
    }

    if (nearestCover === null) {
      return false;
    }

    this._isInCover = true;
    this._activeCoverPoint = nearestCover;
    this.deps.renderEngine.setCameraState({ mode: 'cover' });
    return true;
  }

  public reloadActiveWeapon(): boolean {
    return this.deps.inventory.startReload(this.deps.protagonists.activeProtagonistId);
  }

  public fireActiveWeapon(aimOrigin: Vec3, aimDirection: Vec3): boolean {
    const activeId = this.deps.protagonists.activeProtagonistId;
    if (this.fireCooldownByProtagonist[activeId] > 0) {
      return false;
    }

    const slot = this.deps.inventory.getEquippedSlot(activeId);
    if (slot === null || slot.isReloading) {
      return false;
    }

    const spec = getWeaponSpec(slot.weaponId);

    // Magazine & ammo gating for weapons with magazines
    if (spec.magazineSize > 0) {
      if (slot.ammoInMag <= 0) {
        if (slot.reserveAmmo > 0) {
          this.deps.inventory.startReload(activeId);
        }
        return false;
      }
      slot.ammoInMag -= 1;
    }

    const activeProfile = this.deps.protagonists.getActiveProfile();
    const normDir = normalizeVec3(aimDirection);
    const totalSpread = spec.spreadRad + this.bloomByProtagonist[activeId];

    // Set fire-rate cooldown and accumulate bloom
    this.fireCooldownByProtagonist[activeId] = spec.fireRateRpm > 0 ? 60 / spec.fireRateRpm : 0.5;
    this.bloomByProtagonist[activeId] = Math.min(
      0.09,
      this.bloomByProtagonist[activeId] + spec.spreadRad * 0.65
    );

    if (spec.category === 'throwable') {
      this.spawnGrenade(activeProfile.entityId, aimOrigin, normDir, spec.muzzleVelocityMs, spec.damage);
      if (slot.ammoInMag === 0 && slot.reserveAmmo > 0) {
        this.deps.inventory.startReload(activeId);
      }
    } else if (spec.id === 'shotgun_pump') {
      const perPelletDamage = spec.damage / SHOTGUN_PELLET_COUNT;
      for (let i = 0; i < SHOTGUN_PELLET_COUNT; i++) {
        const pelletDir = applySpread(normDir, totalSpread, i);
        this.resolveBallisticRay(
          activeProfile.entityId,
          aimOrigin,
          pelletDir,
          spec.rangeMeters,
          perPelletDamage,
          14
        );
      }
    } else if (spec.category === 'melee' || spec.category === 'unarmed') {
      this.resolveBallisticRay(
        activeProfile.entityId,
        aimOrigin,
        normDir,
        spec.rangeMeters,
        spec.damage,
        18
      );
    } else {
      const shotDir = applySpread(normDir, totalSpread, 0);
      const impulse = spec.category === 'sniper' ? 35 : spec.category === 'rifle' ? 20 : 12;
      this.resolveBallisticRay(
        activeProfile.entityId,
        aimOrigin,
        shotDir,
        spec.rangeMeters,
        spec.damage,
        impulse
      );
    }

    // Apply camera recoil kick
    this.applyCameraRecoil(spec.recoilKickPitchRad, spec.recoilKickYawRad);

    // Emit weapon fired event
    this.deps.eventBus.emit('weapon:fired', {
      shooterEntity: activeProfile.entityId,
      weaponId: spec.id,
      origin: { ...aimOrigin },
      direction: normDir,
    });

    // Notify AI & report crime for firearm discharges
    if (isFirearmCategory(spec.category)) {
      const gunshotRadius =
        spec.category === 'sniper'
          ? 180
          : spec.category === 'rifle' || spec.category === 'shotgun'
            ? 125
            : 85;
      this.deps.ai.notifyGunshot(aimOrigin, gunshotRadius);
      this.deps.ai.reportCrime('weapon_discharge', aimOrigin, activeProfile.entityId);
      this.deps.eventBus.emit('crime:reported', {
        offenderEntity: activeProfile.entityId,
        crimeCode: 'weapon_discharge',
        position: { ...aimOrigin },
        severity: spec.category === 'sniper' || spec.category === 'rifle' ? 3 : 2,
      });
    }

    return true;
  }

  private resolveBallisticRay(
    shooterEntity: EntityId,
    origin: Vec3,
    direction: Vec3,
    rangeMeters: number,
    damage: number,
    impulseMagnitude: number
  ): void {
    const hit = this.deps.physics.raycastSyncCached({
      origin,
      direction,
      maxDistanceMeters: rangeMeters,
      collisionMask: 0xffffffff,
      ignoreEntityId: shooterEntity,
    });

    if (!hit.hit || hit.entityId === null) {
      return;
    }

    this.deps.physics.applyImpulse(
      hit.entityId,
      {
        x: direction.x * impulseMagnitude,
        y: direction.y * impulseMagnitude,
        z: direction.z * impulseMagnitude,
      },
      hit.point
    );

    this.deps.eventBus.emit('entity:damaged', {
      targetEntity: hit.entityId,
      attackerEntity: shooterEntity,
      damage,
      hitPoint: { ...hit.point },
    });
  }

  private applyCameraRecoil(kickPitchRad: number, kickYawRad: number): void {
    if (kickPitchRad <= 0 && kickYawRad <= 0) {
      return;
    }
    const cam = this.deps.renderEngine.getCameraState();
    const yawJitter = (Math.random() - 0.5) * 2 * kickYawRad;
    this.deps.renderEngine.setCameraState({
      pitchRad: clamp(cam.pitchRad + kickPitchRad, -1.35, 1.35),
      yawRad: cam.yawRad + yawJitter,
      shakeAmplitude: clamp(cam.shakeAmplitude + kickPitchRad * 2.2, 0, 0.35),
    });
  }

  private spawnGrenade(
    throwerEntity: EntityId,
    origin: Vec3,
    direction: Vec3,
    speedMs: number,
    damage: number
  ): void {
    this.activeGrenades.push({
      throwerEntity,
      position: { x: origin.x + direction.x * 0.6, y: origin.y + 0.2, z: origin.z + direction.z * 0.6 },
      velocity: {
        x: direction.x * speedMs,
        y: direction.y * speedMs + 4.5,
        z: direction.z * speedMs,
      },
      fuseRemainingSec: 2.0,
      damage,
      blastRadiusMeters: 8.5,
    });
  }

  public fixedUpdate(fixedDt: number): void {
    for (const id of ['lucia', 'jason'] as const) {
      if (this.fireCooldownByProtagonist[id] > 0) {
        this.fireCooldownByProtagonist[id] = Math.max(0, this.fireCooldownByProtagonist[id] - fixedDt);
      }
      if (this.bloomByProtagonist[id] > 0) {
        this.bloomByProtagonist[id] = Math.max(0, this.bloomByProtagonist[id] - fixedDt * 0.08);
      }
    }

    this.deps.inventory.tickReload(fixedDt);

    // Break cover if protagonist moved far away or entered a vehicle
    if (this._isInCover && this._activeCoverPoint !== null) {
      if (this.deps.protagonists.getActiveVehicleHandle() !== null) {
        this.exitCover();
      } else {
        const pos = this.deps.protagonists.getActiveProfile().position;
        const cp = this._activeCoverPoint.position;
        const dx = pos.x - cp.x;
        const dz = pos.z - cp.z;
        if (dx * dx + dz * dz > COVER_BREAK_RADIUS_METERS * COVER_BREAK_RADIUS_METERS) {
          this.exitCover();
        }
      }
    }

    // Decay camera shake gradually
    const cam = this.deps.renderEngine.getCameraState();
    if (cam.shakeAmplitude > 0.001) {
      this.deps.renderEngine.setCameraState({
        shakeAmplitude: Math.max(0, cam.shakeAmplitude - fixedDt * 0.45),
      });
    }

    // Step active thrown grenades
    this.updateGrenades(fixedDt);
  }

  private updateGrenades(fixedDt: number): void {
    for (let i = this.activeGrenades.length - 1; i >= 0; i--) {
      const g = this.activeGrenades[i];
      if (g === undefined) {
        continue;
      }

      g.fuseRemainingSec -= fixedDt;
      g.velocity.y -= GRAVITY_MS2 * fixedDt;

      const stepDx = g.velocity.x * fixedDt;
      const stepDy = g.velocity.y * fixedDt;
      const stepDz = g.velocity.z * fixedDt;
      const stepLen = Math.hypot(stepDx, stepDy, stepDz);

      if (stepLen > 1e-4) {
        const inv = 1 / stepLen;
        const hit = this.deps.physics.raycastSyncCached({
          origin: g.position,
          direction: { x: stepDx * inv, y: stepDy * inv, z: stepDz * inv },
          maxDistanceMeters: stepLen,
          collisionMask: 0xffffffff,
          ignoreEntityId: g.throwerEntity,
        });

        if (hit.hit) {
          g.position.x = hit.point.x + hit.normal.x * 0.08;
          g.position.y = hit.point.y + hit.normal.y * 0.08;
          g.position.z = hit.point.z + hit.normal.z * 0.08;
          const vn =
            g.velocity.x * hit.normal.x +
            g.velocity.y * hit.normal.y +
            g.velocity.z * hit.normal.z;
          g.velocity.x = (g.velocity.x - 1.45 * vn * hit.normal.x) * 0.55;
          g.velocity.y = (g.velocity.y - 1.45 * vn * hit.normal.y) * 0.55;
          g.velocity.z = (g.velocity.z - 1.45 * vn * hit.normal.z) * 0.55;
        } else {
          g.position.x += stepDx;
          g.position.y += stepDy;
          g.position.z += stepDz;
        }
      }

      if (g.position.y < 0.05) {
        g.position.y = 0.05;
        g.velocity.y = Math.abs(g.velocity.y) * 0.35;
        g.velocity.x *= 0.7;
        g.velocity.z *= 0.7;
      }

      if (g.fuseRemainingSec <= 0) {
        this.detonateGrenade(g);
        this.activeGrenades.splice(i, 1);
      }
    }
  }

  private detonateGrenade(g: ActiveGrenade): void {
    const detonationPos: Vec3 = { ...g.position };
    this.deps.ai.notifyGunshot(detonationPos, 220);
    this.deps.ai.reportCrime('destruction_of_property', detonationPos, g.throwerEntity);
    this.deps.eventBus.emit('crime:reported', {
      offenderEntity: g.throwerEntity,
      crimeCode: 'destruction_of_property',
      position: detonationPos,
      severity: 4,
    });

    const active = this.deps.protagonists.getActiveProfile();
    const dx = active.position.x - detonationPos.x;
    const dy = active.position.y - detonationPos.y;
    const dz = active.position.z - detonationPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= g.blastRadiusMeters) {
      const falloff = 1 - dist / g.blastRadiusMeters;
      this.deps.protagonists.applyDamage(Math.round(g.damage * falloff * 0.45));
      this.deps.eventBus.emit('entity:damaged', {
        targetEntity: active.entityId,
        attackerEntity: g.throwerEntity,
        damage: Math.round(g.damage * falloff * 0.45),
        hitPoint: detonationPos,
      });
    }

    const cam = this.deps.renderEngine.getCameraState();
    this.deps.renderEngine.setCameraState({
      shakeAmplitude: Math.max(cam.shakeAmplitude, 0.3),
    });
  }

  public dispose(): void {
    this.activeGrenades.length = 0;
    this._isInCover = false;
    this._activeCoverPoint = null;
  }
}
