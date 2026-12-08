import type {
  CrimeType,
  EntityId,
  IEventBus,
  PoliceUnitType,
  PoliceVisionCone,
  Vec3,
  WantedLevel,
  WantedState,
  WeatherType,
} from '../core/contracts/index.js';
import type { RoadGraph } from './road-graph.js';
import {
  asEntityId,
  CITY_OCCLUDER_BLOCKS,
  clamp,
  dist3D,
  distSq3D,
  SeededRng,
  segmentIntersectsAABB,
} from './shared.js';

export interface PoliceRenderSnapshot {
  readonly entityId: EntityId;
  readonly unitType: PoliceUnitType;
  readonly position: Vec3;
  readonly headingRad: number;
  readonly speedMs: number;
  readonly sirenActive: boolean;
  readonly searchlightTarget: Vec3 | null;
}

interface MutablePoliceRenderSnapshot {
  readonly entityId: EntityId;
  readonly unitType: PoliceUnitType;
  readonly position: Vec3;
  headingRad: number;
  speedMs: number;
  readonly sirenActive: boolean;
  readonly searchlightTarget: { x: number; y: number; z: number } | null;
}

interface PoliceUnitAgent {
  readonly entityId: EntityId;
  readonly unitType: PoliceUnitType;
  readonly isAmbient: boolean;
  readonly position: { x: number; y: number; z: number };
  readonly forward: { x: number; y: number; z: number };
  readonly rangeMeters: number;
  readonly halfAngleRad: number;
  readonly maxSpeedMs: number;
  currentSpeedMs: number;
  hasLineOfSightToPlayer: boolean;
  patrolAngle: number;
  routeWaypoints: readonly Vec3[];
  routeIndex: number;
  repathTimer: number;
  readonly searchlightTarget: { x: number; y: number; z: number } | null;
  readonly renderSnapshot: MutablePoliceRenderSnapshot;
}

const BASE_POLICE_ENTITY_ID = 30000;

const CRIME_HEAT_WEIGHTS: Record<CrimeType, number> = {
  reckless_driving: 18,
  vehicle_theft: 40,
  weapon_discharge: 30,
  destruction_of_property: 35,
  assault_civilian: 55,
  assault_officer: 95,
};

const CRIME_SEVERITY: Record<CrimeType, number> = {
  reckless_driving: 1,
  vehicle_theft: 2,
  weapon_discharge: 2,
  destruction_of_property: 3,
  assault_civilian: 3,
  assault_officer: 5,
};

// SWAT Roadblock anchor positions on Causeway Bridges and key arteries
const ROADBLOCK_ANCHORS: readonly Vec3[] = [
  { x: -50, y: 7.5, z: 0 }, // Main Causeway Bridge center span
  { x: -50, y: 5.5, z: -384 }, // North Causeway Bridge
  { x: -50, y: 5.5, z: 384 }, // South Causeway Bridge
  { x: 192, y: 2.0, z: 0 }, // Vice Strip Ave central artery
  { x: -240, y: 2.0, z: 0 }, // Bayfront Hwy Downtown junction
];

/**
 * 1-5 Star Wanted System with PoliceVisionCone occlusion, LKP search radius,
 * dynamic cooldown decay, and progressive patrol -> PIT -> SWAT -> Helicopter escalation.
 */
export class WantedSystem {
  private readonly roadGraph: RoadGraph;
  private readonly rng: SeededRng;
  private readonly eventBus: IEventBus | null;

  private readonly units: PoliceUnitAgent[] = [];
  private readonly renderSnapshots: PoliceRenderSnapshot[] = [];
  private nextUnitIdSeq = BASE_POLICE_ENTITY_ID;

  private level: WantedLevel = 0;
  private heatScore = 0;
  private isSearching = false;
  private playerInVisionCone = false;
  private cooldownProgress = 0;
  private searchRadiusMeters = 0;
  private lastKnownPosition: { x: number; y: number; z: number } = { x: 262, y: 2, z: 22 };

  private playerPos: Vec3 = { x: 262, y: 2, z: 22 };
  private playerVel: Vec3 = { x: 0, y: 0, z: 0 };
  private weather: WeatherType = 'clear';
  private isNight = false;

  public constructor(
    roadGraph: RoadGraph,
    eventBus: IEventBus | null = null,
    seed: number = 0x706f6c69
  ) {
    this.roadGraph = roadGraph;
    this.eventBus = eventBus;
    this.rng = new SeededRng(seed);
  }

  public init(): void {
    this.units.length = 0;
    this.renderSnapshots.length = 0;
    this.level = 0;
    this.heatScore = 0;
    this.isSearching = false;
    this.playerInVisionCone = false;
    this.cooldownProgress = 0;
    this.searchRadiusMeters = 0;
    this.spawnAmbientPatrols();
  }

  public syncPlayerContext(position: Vec3, velocity: Vec3): void {
    this.playerPos = position;
    this.playerVel = velocity;
  }

  public syncEnvironmentContext(weather: WeatherType, isNight: boolean): void {
    this.weather = weather;
    this.isNight = isNight;
  }

  public reportCrime(crime: CrimeType, position: Vec3, offenderEntity: EntityId): void {
    const prevLevel = this.level;
    const prevSearching = this.isSearching;

    const heatDelta = CRIME_HEAT_WEIGHTS[crime];
    this.heatScore = Math.min(800, this.heatScore + heatDelta);

    this.lastKnownPosition.x = position.x;
    this.lastKnownPosition.y = position.y;
    this.lastKnownPosition.z = position.z;
    this.cooldownProgress = 0;
    this.isSearching = false;

    const newLevel = this.computeLevelFromHeat(this.heatScore);
    if (newLevel !== this.level) {
      this.level = newLevel;
      this.rebuildUnitsForLevel(this.level);
    } else if (this.level > 0 && this.getActivePursuitUnitCount() === 0) {
      this.rebuildUnitsForLevel(this.level);
    }

    this.searchRadiusMeters = 35 + this.level * 15;

    if (this.eventBus) {
      this.eventBus.emit('crime:reported', {
        offenderEntity,
        crimeCode: crime,
        position: { x: position.x, y: position.y, z: position.z },
        severity: CRIME_SEVERITY[crime],
      });
      if (prevLevel !== this.level || prevSearching !== this.isSearching) {
        this.emitWantedChanged(prevLevel);
      }
    }
  }

  public notifyGunshot(origin: Vec3, radiusMeters: number): void {
    const radiusSq = Math.max(radiusMeters, 80) ** 2;
    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i]!;
      if (distSq3D(unit.position, origin) <= radiusSq) {
        const dx = origin.x - unit.position.x;
        const dz = origin.z - unit.position.z;
        const len = Math.hypot(dx, dz);
        if (len > 0.01) {
          unit.forward.x = dx / len;
          unit.forward.y = 0;
          unit.forward.z = dz / len;
          unit.renderSnapshot.headingRad = Math.atan2(unit.forward.x, unit.forward.z);
        }
      }
    }

    if (this.level > 0 && distSq3D(origin, this.playerPos) <= 25) {
      this.lastKnownPosition.x = origin.x;
      this.lastKnownPosition.y = origin.y;
      this.lastKnownPosition.z = origin.z;
      this.cooldownProgress = Math.max(0, this.cooldownProgress - 0.25);
    }
  }

  public clearWantedLevel(): void {
    const prevLevel = this.level;
    this.level = 0;
    this.heatScore = 0;
    this.isSearching = false;
    this.playerInVisionCone = false;
    this.cooldownProgress = 0;
    this.searchRadiusMeters = 0;
    this.rebuildUnitsForLevel(0);

    if (prevLevel !== 0) {
      this.emitWantedChanged(prevLevel);
    }
  }

  public setWantedLevelDebug(level: WantedLevel): void {
    const prevLevel = this.level;
    const heatThresholds: Record<WantedLevel, number> = {
      0: 0,
      1: 40,
      2: 140,
      3: 260,
      4: 440,
      5: 650,
    };

    this.level = level;
    this.heatScore = heatThresholds[level];
    this.isSearching = false;
    this.cooldownProgress = 0;
    this.lastKnownPosition.x = this.playerPos.x;
    this.lastKnownPosition.y = this.playerPos.y;
    this.lastKnownPosition.z = this.playerPos.z;
    this.searchRadiusMeters = level === 0 ? 0 : 35 + level * 15;

    this.rebuildUnitsForLevel(level);
    this.evaluateVisionCones();

    if (prevLevel !== this.level) {
      this.emitWantedChanged(prevLevel);
    }
  }

  public fixedUpdate(dt: number): void {
    if (dt <= 0) return;

    this.updateUnitsMovement(dt);
    const anyUnitSeesPlayer = this.evaluateVisionCones();
    this.playerInVisionCone = anyUnitSeesPlayer;

    if (this.level === 0) {
      this.isSearching = false;
      this.cooldownProgress = 0;
      return;
    }

    const prevSearching = this.isSearching;
    const prevLevel = this.level;

    if (anyUnitSeesPlayer) {
      this.lastKnownPosition.x = this.playerPos.x;
      this.lastKnownPosition.y = this.playerPos.y;
      this.lastKnownPosition.z = this.playerPos.z;
      this.isSearching = false;
      this.cooldownProgress = 0;
      this.searchRadiusMeters = 35 + this.level * 15;
    } else {
      this.isSearching = true;
      const evadeDurationSeconds = 10 + this.level * 6;
      this.cooldownProgress = clamp(this.cooldownProgress + dt / evadeDurationSeconds, 0, 1);
      this.searchRadiusMeters = (45 + this.level * 22) * (1 - 0.35 * this.cooldownProgress);

      if (this.cooldownProgress >= 1) {
        this.level = 0;
        this.heatScore = 0;
        this.isSearching = false;
        this.playerInVisionCone = false;
        this.searchRadiusMeters = 0;
        this.rebuildUnitsForLevel(0);
        this.emitWantedChanged(prevLevel);
        return;
      }
    }

    if (prevSearching !== this.isSearching) {
      this.emitWantedChanged(prevLevel);
    }
  }

  public getWantedState(): WantedState {
    let activeUnitsCount = 0;
    let helicopterActive = false;

    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i]!;
      if (!unit.isAmbient) {
        activeUnitsCount++;
        if (unit.unitType === 'police_helicopter') {
          helicopterActive = true;
        }
      }
    }

    return {
      level: this.level,
      heatScore: this.heatScore,
      isSearching: this.isSearching,
      playerInVisionCone: this.playerInVisionCone,
      cooldownProgress: this.cooldownProgress,
      searchRadiusMeters: this.searchRadiusMeters,
      lastKnownPosition: {
        x: this.lastKnownPosition.x,
        y: this.lastKnownPosition.y,
        z: this.lastKnownPosition.z,
      },
      activeUnitsCount,
      helicopterActive,
    };
  }

  public getPoliceVisionCones(): readonly PoliceVisionCone[] {
    const cones: PoliceVisionCone[] = [];
    const rangeScale = this.computeVisionRangeScale();

    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i]!;
      const effectiveRange =
        unit.unitType === 'police_helicopter'
          ? unit.rangeMeters * (this.weather === 'storm_rain' ? 0.88 : 1.0)
          : unit.rangeMeters * rangeScale;

      cones.push({
        unitEntityId: unit.entityId,
        unitType: unit.unitType,
        origin: { x: unit.position.x, y: unit.position.y, z: unit.position.z },
        forward: { x: unit.forward.x, y: unit.forward.y, z: unit.forward.z },
        rangeMeters: effectiveRange,
        halfAngleRad: unit.halfAngleRad,
        hasLineOfSightToPlayer: unit.hasLineOfSightToPlayer,
      });
    }
    return cones;
  }

  public getPoliceRenderSnapshot(): readonly PoliceRenderSnapshot[] {
    return this.renderSnapshots;
  }

  public dispose(): void {
    this.units.length = 0;
    this.renderSnapshots.length = 0;
  }

  private computeLevelFromHeat(heat: number): WantedLevel {
    if (heat <= 0) return 0;
    if (heat < 100) return 1;
    if (heat < 220) return 2;
    if (heat < 380) return 3;
    if (heat < 600) return 4;
    return 5;
  }

  private computeVisionRangeScale(): number {
    const nightScale = this.isNight ? 0.85 : 1.0;
    const weatherScale =
      this.weather === 'storm_rain' ? 0.8 : this.weather === 'neon_fog' ? 0.82 : 1.0;
    return nightScale * weatherScale;
  }

  private getActivePursuitUnitCount(): number {
    let count = 0;
    for (let i = 0; i < this.units.length; i++) {
      if (!this.units[i]!.isAmbient) count++;
    }
    return count;
  }

  private addUnit(unit: PoliceUnitAgent): void {
    this.units.push(unit);
    this.renderSnapshots.push(unit.renderSnapshot);
  }

  private spawnAmbientPatrols(): void {
    this.addUnit(this.createUnit('foot_officer', true, { x: 262, y: 2, z: 80 }));
    this.addUnit(this.createUnit('patrol_cruiser', true, { x: 192, y: 2, z: -120 }));
  }

  private rebuildUnitsForLevel(level: WantedLevel): void {
    this.units.length = 0;
    this.renderSnapshots.length = 0;
    this.spawnAmbientPatrols();
    if (level === 0) return;

    const lkp = this.lastKnownPosition;

    if (level === 1) {
      this.addUnit(this.createUnit('foot_officer', false, this.offsetNearRoad(lkp, 42, 0.3)));
      this.addUnit(this.createUnit('foot_officer', false, this.offsetNearRoad(lkp, 48, 2.4)));
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 75, 4.1)));
    } else if (level === 2) {
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 70, 0.5)));
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 85, 2.6)));
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 95, 4.8)));
      this.addUnit(this.createUnit('foot_officer', false, this.offsetNearRoad(lkp, 45, 1.4)));
      this.addUnit(this.createUnit('foot_officer', false, this.offsetNearRoad(lkp, 45, 3.8)));
    } else if (level === 3) {
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 75, 0.2))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 90, 2.2))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 95, 4.4))
      );
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 110, 1.2)));
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 115, 3.4)));
    } else if (level === 4) {
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[0]!));
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[1]!));
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[3]!));
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 80, 0.4))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 95, 2.5))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 105, 4.6))
      );
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 120, 1.5)));
      this.addUnit(this.createUnit('patrol_cruiser', false, this.offsetNearRoad(lkp, 125, 3.6)));
    } else {
      this.addUnit(
        this.createUnit('police_helicopter', false, {
          x: lkp.x + 65,
          y: 45,
          z: lkp.z - 65,
        })
      );
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[0]!));
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[1]!));
      this.addUnit(this.createUnit('swat_roadblock', false, ROADBLOCK_ANCHORS[4]!));
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 75, 0.3))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 85, 1.9))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 95, 3.5))
      );
      this.addUnit(
        this.createUnit('tactical_interceptor', false, this.offsetNearRoad(lkp, 105, 5.1))
      );
    }
  }

  private offsetNearRoad(anchor: Vec3, radius: number, angleRad: number): Vec3 {
    const raw: Vec3 = {
      x: clamp(anchor.x + Math.cos(angleRad) * radius, -680, 320),
      y: anchor.y,
      z: clamp(anchor.z + Math.sin(angleRad) * radius, -520, 520),
    };
    const nearest = this.roadGraph.findNearestNode(raw);
    if (!nearest) return raw;
    return {
      x: raw.x * 0.35 + nearest.position.x * 0.65,
      y: nearest.position.y,
      z: raw.z * 0.35 + nearest.position.z * 0.65,
    };
  }

  private createUnit(unitType: PoliceUnitType, isAmbient: boolean, pos: Vec3): PoliceUnitAgent {
    const id = asEntityId(this.nextUnitIdSeq++);
    let rangeMeters = 60;
    let halfAngleRad = 0.52;
    let maxSpeedMs = 22;

    switch (unitType) {
      case 'foot_officer':
        rangeMeters = 38;
        halfAngleRad = 0.58;
        maxSpeedMs = 6.2;
        break;
      case 'patrol_cruiser':
        rangeMeters = 62;
        halfAngleRad = 0.52;
        maxSpeedMs = 24;
        break;
      case 'tactical_interceptor':
        rangeMeters = 72;
        halfAngleRad = 0.56;
        maxSpeedMs = 31;
        break;
      case 'swat_roadblock':
        rangeMeters = 58;
        halfAngleRad = 0.7;
        maxSpeedMs = 0;
        break;
      case 'police_helicopter':
        rangeMeters = 140;
        halfAngleRad = 0.48;
        maxSpeedMs = 34;
        break;
    }

    const dx = this.lastKnownPosition.x - pos.x;
    const dz = this.lastKnownPosition.z - pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const position = { x: pos.x, y: pos.y, z: pos.z };
    const forward = { x: dx / len, y: unitType === 'police_helicopter' ? -0.45 : 0, z: dz / len };
    const headingRad = Math.atan2(forward.x, forward.z);
    const sirenActive = !isAmbient && unitType !== 'foot_officer';
    const searchlightTarget =
      unitType === 'police_helicopter'
        ? {
            x: this.lastKnownPosition.x,
            y: this.lastKnownPosition.y,
            z: this.lastKnownPosition.z,
          }
        : null;

    const renderSnapshot: MutablePoliceRenderSnapshot = {
      entityId: id,
      unitType,
      position,
      headingRad,
      speedMs: 0,
      sirenActive,
      searchlightTarget,
    };

    return {
      entityId: id,
      unitType,
      isAmbient,
      position,
      forward,
      rangeMeters,
      halfAngleRad,
      maxSpeedMs,
      currentSpeedMs: 0,
      hasLineOfSightToPlayer: false,
      patrolAngle: this.rng.range(0, Math.PI * 2),
      routeWaypoints: [],
      routeIndex: 0,
      repathTimer: 0,
      searchlightTarget,
      renderSnapshot,
    };
  }

  private updateUnitsMovement(dt: number): void {
    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i]!;
      unit.currentSpeedMs = 0;

      if (unit.unitType === 'swat_roadblock') {
        const dx = this.lastKnownPosition.x - unit.position.x;
        const dz = this.lastKnownPosition.z - unit.position.z;
        const len = Math.hypot(dx, dz);
        if (len > 0.01) {
          unit.forward.x = dx / len;
          unit.forward.y = 0;
          unit.forward.z = dz / len;
          unit.renderSnapshot.headingRad = Math.atan2(unit.forward.x, unit.forward.z);
        }
        unit.renderSnapshot.speedMs = 0;
        continue;
      }

      if (unit.unitType === 'police_helicopter') {
        unit.patrolAngle += dt * 0.45;
        const orbitRadius = this.isSearching ? Math.max(45, this.searchRadiusMeters * 0.6) : 35;
        const targetX = this.lastKnownPosition.x + Math.cos(unit.patrolAngle) * orbitRadius;
        const targetZ = this.lastKnownPosition.z + Math.sin(unit.patrolAngle) * orbitRadius;
        this.steerDirectly(unit, { x: targetX, y: 45, z: targetZ }, unit.maxSpeedMs, dt);

        const aimTarget = this.isSearching
          ? {
              x: this.lastKnownPosition.x + Math.cos(unit.patrolAngle * 1.7) * 18,
              y: 2,
              z: this.lastKnownPosition.z + Math.sin(unit.patrolAngle * 1.7) * 18,
            }
          : this.playerPos;
        const lx = aimTarget.x - unit.position.x;
        const ly = aimTarget.y - unit.position.y;
        const lz = aimTarget.z - unit.position.z;
        const lLen = Math.hypot(lx, ly, lz) || 1;
        unit.forward.x = lx / lLen;
        unit.forward.y = ly / lLen;
        unit.forward.z = lz / lLen;

        if (unit.searchlightTarget) {
          unit.searchlightTarget.x = aimTarget.x;
          unit.searchlightTarget.y = aimTarget.y;
          unit.searchlightTarget.z = aimTarget.z;
        }
        unit.renderSnapshot.headingRad = Math.atan2(unit.forward.x, unit.forward.z);
        unit.renderSnapshot.speedMs = unit.currentSpeedMs;
        continue;
      }

      if (unit.isAmbient) {
        unit.patrolAngle += dt * 0.25;
        const centerX = unit.unitType === 'foot_officer' ? 262 : 192;
        const centerZ = unit.unitType === 'foot_officer' ? 80 : -80;
        const rad = unit.unitType === 'foot_officer' ? 24 : 75;
        const target: Vec3 = {
          x: centerX + Math.cos(unit.patrolAngle) * rad,
          y: 2,
          z: centerZ + Math.sin(unit.patrolAngle) * rad,
        };
        this.steerDirectly(unit, target, unit.maxSpeedMs * 0.4, dt);
        unit.renderSnapshot.speedMs = unit.currentSpeedMs;
        continue;
      }

      let targetPos: Vec3 = this.lastKnownPosition;
      if (unit.unitType === 'tactical_interceptor' && !this.isSearching) {
        targetPos = {
          x: this.playerPos.x + this.playerVel.x * 1.1,
          y: this.playerPos.y,
          z: this.playerPos.z + this.playerVel.z * 1.1,
        };
      } else if (this.isSearching) {
        unit.patrolAngle += dt * 0.55;
        const sweepRad = Math.min(this.searchRadiusMeters * 0.7, 65);
        targetPos = {
          x: this.lastKnownPosition.x + Math.cos(unit.patrolAngle) * sweepRad,
          y: this.lastKnownPosition.y,
          z: this.lastKnownPosition.z + Math.sin(unit.patrolAngle) * sweepRad,
        };
      }

      const distToTarget = dist3D(unit.position, targetPos);
      if (distToTarget > 55 && unit.unitType !== 'foot_officer') {
        unit.repathTimer -= dt;
        if (unit.repathTimer <= 0 || unit.routeWaypoints.length === 0) {
          unit.routeWaypoints = this.roadGraph.findPathAStar(unit.position, targetPos);
          unit.routeIndex = 0;
          unit.repathTimer = 1.5;
        }
        while (
          unit.routeIndex < unit.routeWaypoints.length - 1 &&
          dist3D(unit.position, unit.routeWaypoints[unit.routeIndex]!) < 8.0
        ) {
          unit.routeIndex++;
        }
        const waypoint = unit.routeWaypoints[unit.routeIndex] ?? targetPos;
        this.steerDirectly(unit, waypoint, unit.maxSpeedMs, dt);
      } else {
        const stopDistance = unit.unitType === 'tactical_interceptor' ? 2.5 : 8.0;
        if (distToTarget > stopDistance) {
          this.steerDirectly(unit, targetPos, unit.maxSpeedMs, dt);
        } else {
          const dx = targetPos.x - unit.position.x;
          const dz = targetPos.z - unit.position.z;
          const len = Math.hypot(dx, dz);
          if (len > 0.01) {
            unit.forward.x = dx / len;
            unit.forward.y = 0;
            unit.forward.z = dz / len;
            unit.renderSnapshot.headingRad = Math.atan2(unit.forward.x, unit.forward.z);
          }
        }
      }
      unit.renderSnapshot.speedMs = unit.currentSpeedMs;
    }
  }

  private steerDirectly(
    unit: PoliceUnitAgent,
    target: Vec3,
    speedMs: number,
    dt: number
  ): void {
    const dx = target.x - unit.position.x;
    const dy = target.y - unit.position.y;
    const dz = target.z - unit.position.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.05) {
      unit.currentSpeedMs = 0;
      return;
    }

    const inv = 1 / dist;
    const dirX = dx * inv;
    const dirY = dy * inv;
    const dirZ = dz * inv;

    const step = Math.min(dist, speedMs * dt);
    unit.position.x += dirX * step;
    unit.position.y += dirY * step;
    unit.position.z += dirZ * step;
    unit.currentSpeedMs = step / dt;

    if (unit.unitType !== 'police_helicopter') {
      const lenXZ = Math.hypot(dx, dz) || 1;
      unit.forward.x = dx / lenXZ;
      unit.forward.y = 0;
      unit.forward.z = dz / lenXZ;
      unit.renderSnapshot.headingRad = Math.atan2(unit.forward.x, unit.forward.z);
    }
  }

  private evaluateVisionCones(): boolean {
    let anySeesPlayer = false;
    const rangeScale = this.computeVisionRangeScale();

    const playerEye: Vec3 = {
      x: this.playerPos.x,
      y: this.playerPos.y + 1.4,
      z: this.playerPos.z,
    };

    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i]!;
      const effectiveRange =
        unit.unitType === 'police_helicopter'
          ? unit.rangeMeters * (this.weather === 'storm_rain' ? 0.88 : 1.0)
          : unit.rangeMeters * rangeScale;

      const unitEye: Vec3 = {
        x: unit.position.x,
        y: unit.unitType === 'police_helicopter' ? unit.position.y : unit.position.y + 1.5,
        z: unit.position.z,
      };

      const vx = playerEye.x - unitEye.x;
      const vy = playerEye.y - unitEye.y;
      const vz = playerEye.z - unitEye.z;
      const dist = Math.hypot(vx, vy, vz);

      if (dist > effectiveRange) {
        unit.hasLineOfSightToPlayer = false;
        continue;
      }

      let inCone = true;
      if (dist > 0.5) {
        const dot =
          (vx * unit.forward.x + vy * unit.forward.y + vz * unit.forward.z) / dist;
        if (dot < Math.cos(unit.halfAngleRad)) {
          inCone = false;
        }
      }

      if (!inCone) {
        unit.hasLineOfSightToPlayer = false;
        continue;
      }

      let occluded = false;
      for (let b = 0; b < CITY_OCCLUDER_BLOCKS.length; b++) {
        if (segmentIntersectsAABB(unitEye, playerEye, CITY_OCCLUDER_BLOCKS[b]!)) {
          occluded = true;
          break;
        }
      }

      unit.hasLineOfSightToPlayer = !occluded;
      if (!occluded) {
        anySeesPlayer = true;
      }
    }

    return anySeesPlayer;
  }

  private emitWantedChanged(previousLevel: WantedLevel): void {
    if (!this.eventBus) return;
    this.eventBus.emit('wanted:changed', {
      previousLevel,
      currentLevel: this.level,
      isSearching: this.isSearching,
      lastKnownPosition: {
        x: this.lastKnownPosition.x,
        y: this.lastKnownPosition.y,
        z: this.lastKnownPosition.z,
      },
    });
  }
}
