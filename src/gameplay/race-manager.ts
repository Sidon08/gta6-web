/**
 * Checkpoint Street Race Manager for Vice City / Leonida.
 * Provides 3 replayable open-world street races along Ocean Drive,
 * Causeway Bridge, and Downtown Vice Island with par times and best-time records.
 */

import type { Vec3 } from '../core/contracts/index.js';

export interface RaceDefinition {
  readonly raceId: string;
  readonly title: string;
  readonly description: string;
  readonly rewardCash: number;
  readonly parTimeSeconds: number;
  readonly checkpoints: readonly Vec3[];
}

export interface RaceCatalogItem {
  readonly raceId: string;
  readonly title: string;
  readonly description: string;
  readonly rewardCash: number;
  readonly parTimeSeconds: number;
  readonly checkpointCount: number;
  readonly bestTimeSeconds: number | null;
}

export interface ActiveRaceState {
  readonly raceId: string;
  readonly title: string;
  readonly rewardCash: number;
  readonly parTimeSeconds: number;
  readonly currentCheckpointIndex: number;
  readonly totalCheckpoints: number;
  readonly currentCheckpoint: Vec3;
  readonly nextCheckpoint: Vec3 | null;
  readonly elapsedSeconds: number;
  readonly bestTimeSeconds: number | null;
}

export interface RaceStepEvent {
  readonly event: 'checkpoint' | 'completed';
  readonly raceId: string;
  readonly raceTitle: string;
  readonly rewardCash: number;
  readonly elapsedSec: number;
  readonly isNewBest: boolean;
}

const CHECKPOINT_TRIGGER_RADIUS_METERS = 14;

const STREET_RACES: readonly RaceDefinition[] = [
  {
    raceId: 'ocean_drive_sprint',
    title: 'Ocean Drive Neon Sprint',
    description: 'High-speed coastal dash up Ocean Drive and back down Beachfront Promenade.',
    rewardCash: 3500,
    parTimeSeconds: 55,
    checkpoints: [
      { x: 262, y: 2.0, z: -20 },
      { x: 262, y: 2.0, z: -120 },
      { x: 262, y: 2.0, z: -192 },
      { x: 312, y: 2.0, z: -192 },
      { x: 312, y: 2.0, z: 0 },
      { x: 312, y: 2.0, z: 192 },
      { x: 262, y: 2.0, z: 192 },
    ],
  },
  {
    raceId: 'biscayne_causeway_gp',
    title: 'Biscayne Causeway GP',
    description: 'Cross the Main Causeway Bridge to Downtown Bayfront and sprint back over the North Span.',
    rewardCash: 4500,
    parTimeSeconds: 70,
    checkpoints: [
      { x: 192, y: 2.0, z: 0 },
      { x: 122, y: 2.0, z: 0 },
      { x: -40, y: 6.5, z: 0 },
      { x: -240, y: 2.0, z: 0 },
      { x: -240, y: 2.0, z: -192 },
      { x: -240, y: 2.0, z: -384 },
      { x: -40, y: 5.5, z: -384 },
      { x: 122, y: 2.0, z: -384 },
    ],
  },
  {
    raceId: 'downtown_midnight_circuit',
    title: 'Leonida Downtown Circuit',
    description: 'Technical avenue circuit weaving through Downtown towers before blasting across the South Bridge.',
    rewardCash: 6000,
    parTimeSeconds: 85,
    checkpoints: [
      { x: -240, y: 2.0, z: -60 },
      { x: -240, y: 2.0, z: -192 },
      { x: -430, y: 2.0, z: -192 },
      { x: -430, y: 2.0, z: 0 },
      { x: -430, y: 2.0, z: 192 },
      { x: -240, y: 2.0, z: 192 },
      { x: -240, y: 2.0, z: 384 },
      { x: -40, y: 5.5, z: 384 },
      { x: 122, y: 2.0, z: 384 },
    ],
  },
];

function isWithinCheckpointXZ(a: Vec3, b: Vec3, radiusMeters: number): boolean {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz <= radiusMeters * radiusMeters;
}

export class RaceManager {
  private readonly bestTimes = new Map<string, number>();
  private activeRace: RaceDefinition | null = null;
  private checkpointIndex = 0;
  private elapsedSeconds = 0;
  private listeners: Array<(event: RaceStepEvent) => void> = [];

  public onRaceEvent(listener: (event: RaceStepEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  public startRace(raceId: string): boolean {
    const def = STREET_RACES.find((r) => r.raceId === raceId);
    if (def === undefined || def.checkpoints.length === 0) {
      return false;
    }
    this.activeRace = def;
    this.checkpointIndex = 0;
    this.elapsedSeconds = 0;
    return true;
  }

  public cancelRace(): void {
    this.activeRace = null;
    this.checkpointIndex = 0;
    this.elapsedSeconds = 0;
  }

  public getActiveRace(): ActiveRaceState | null {
    if (this.activeRace === null) {
      return null;
    }
    const current = this.activeRace.checkpoints[this.checkpointIndex];
    if (current === undefined) {
      return null;
    }
    const next = this.activeRace.checkpoints[this.checkpointIndex + 1] ?? null;
    return {
      raceId: this.activeRace.raceId,
      title: this.activeRace.title,
      rewardCash: this.activeRace.rewardCash,
      parTimeSeconds: this.activeRace.parTimeSeconds,
      currentCheckpointIndex: this.checkpointIndex,
      totalCheckpoints: this.activeRace.checkpoints.length,
      currentCheckpoint: { ...current },
      nextCheckpoint: next !== null ? { ...next } : null,
      elapsedSeconds: this.elapsedSeconds,
      bestTimeSeconds: this.bestTimes.get(this.activeRace.raceId) ?? null,
    };
  }

  public getAvailableRaces(): readonly RaceCatalogItem[] {
    return STREET_RACES.map((def) => ({
      raceId: def.raceId,
      title: def.title,
      description: def.description,
      rewardCash: def.rewardCash,
      parTimeSeconds: def.parTimeSeconds,
      checkpointCount: def.checkpoints.length,
      bestTimeSeconds: this.bestTimes.get(def.raceId) ?? null,
    }));
  }

  public getBestTimes(): Readonly<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [id, timeSec] of this.bestTimes.entries()) {
      out[id] = timeSec;
    }
    return out;
  }

  public restoreBestTimes(map: Readonly<Record<string, number>>): void {
    this.bestTimes.clear();
    for (const def of STREET_RACES) {
      const val = map[def.raceId];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        this.bestTimes.set(def.raceId, val);
      }
    }
  }

  public fixedUpdate(dt: number, playerPos: Vec3, _inVehicle: boolean): RaceStepEvent | null {
    if (this.activeRace === null) {
      return null;
    }

    this.elapsedSeconds += dt;
    const current = this.activeRace.checkpoints[this.checkpointIndex];
    if (current === undefined) {
      this.cancelRace();
      return null;
    }

    if (!isWithinCheckpointXZ(playerPos, current, CHECKPOINT_TRIGGER_RADIUS_METERS)) {
      return null;
    }

    const nextIndex = this.checkpointIndex + 1;
    if (nextIndex < this.activeRace.checkpoints.length) {
      this.checkpointIndex = nextIndex;
      const stepEvent: RaceStepEvent = {
        event: 'checkpoint',
        raceId: this.activeRace.raceId,
        raceTitle: this.activeRace.title,
        rewardCash: this.activeRace.rewardCash,
        elapsedSec: this.elapsedSeconds,
        isNewBest: false,
      };
      this.notifyListeners(stepEvent);
      return stepEvent;
    }

    const prevBest = this.bestTimes.get(this.activeRace.raceId);
    const isNewBest = prevBest === undefined || this.elapsedSeconds < prevBest;
    if (isNewBest) {
      this.bestTimes.set(this.activeRace.raceId, this.elapsedSeconds);
    }

    const completedEvent: RaceStepEvent = {
      event: 'completed',
      raceId: this.activeRace.raceId,
      raceTitle: this.activeRace.title,
      rewardCash: this.activeRace.rewardCash,
      elapsedSec: this.elapsedSeconds,
      isNewBest,
    };

    this.activeRace = null;
    this.checkpointIndex = 0;
    this.elapsedSeconds = 0;
    this.notifyListeners(completedEvent);
    return completedEvent;
  }

  private notifyListeners(event: RaceStepEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
