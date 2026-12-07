/**
 * AI Simulation contracts (AI Web Worker):
 * Directed RoadGraph + A* GPS pathfinding, traffic lights & AI traffic vehicles,
 * pedestrian crowd FSM/Behavior Trees, and 1-5 Star Wanted system with police escalation.
 */

import type {
  EntityId,
  ISystem,
  RoadEdgeId,
  RoadNodeId,
  Vec3,
  WeatherType,
} from './types.js';

export interface RoadNode {
  readonly id: RoadNodeId;
  readonly position: Vec3;
  readonly isIntersection: boolean;
  readonly hasTrafficLight: boolean;
  readonly connectedEdgeIds: readonly RoadEdgeId[];
}

export interface RoadEdge {
  readonly id: RoadEdgeId;
  readonly fromNodeId: RoadNodeId;
  readonly toNodeId: RoadNodeId;
  readonly laneCount: number;
  readonly speedLimitKmh: number;
  readonly lengthMeters: number;
  readonly isBridge: boolean;
  readonly isHighway: boolean;
}

export type TrafficLightPhase = 'green' | 'yellow' | 'red';

export interface TrafficLightState {
  readonly intersectionNodeId: RoadNodeId;
  readonly northSouthPhase: TrafficLightPhase;
  readonly eastWestPhase: TrafficLightPhase;
  readonly remainingPhaseSeconds: number;
}

export interface IRoadGraph {
  getNode(id: RoadNodeId): RoadNode | null;
  getEdge(id: RoadEdgeId): RoadEdge | null;
  getAllNodes(): readonly RoadNode[];
  getAllEdges(): readonly RoadEdge[];
  findNearestNode(position: Vec3, maxDistanceMeters?: number): RoadNode | null;
  /** Computes shortest road route via A* for GPS navigation and police dispatch. */
  findPathAStar(from: Vec3, to: Vec3): readonly Vec3[];
  getTrafficLightState(intersectionNodeId: RoadNodeId): TrafficLightState | null;
}

export type TrafficBehaviorState =
  | 'cruising'
  | 'yielding'
  | 'stopped_at_light'
  | 'overtaking'
  | 'panicked'
  | 'disabled';

export type PedestrianBehaviorState =
  | 'wandering'
  | 'using_phone'
  | 'conversing'
  | 'seeking_shelter'
  | 'fleeing'
  | 'ragdolled';

export type WantedLevel = 0 | 1 | 2 | 3 | 4 | 5;

export type CrimeType =
  | 'reckless_driving'
  | 'vehicle_theft'
  | 'weapon_discharge'
  | 'assault_civilian'
  | 'assault_officer'
  | 'destruction_of_property';

export type PoliceUnitType =
  | 'foot_officer'
  | 'patrol_cruiser'
  | 'tactical_interceptor'
  | 'swat_roadblock'
  | 'police_helicopter';

export interface PoliceVisionCone {
  readonly unitEntityId: EntityId;
  readonly unitType: PoliceUnitType;
  readonly origin: Vec3;
  readonly forward: Vec3;
  readonly rangeMeters: number;
  readonly halfAngleRad: number;
  readonly hasLineOfSightToPlayer: boolean;
}

export interface WantedState {
  readonly level: WantedLevel;
  readonly heatScore: number;
  readonly isSearching: boolean;
  readonly playerInVisionCone: boolean;
  readonly cooldownProgress: number; // [0, 1] -> 1 means evaded
  readonly searchRadiusMeters: number;
  readonly lastKnownPosition: Vec3;
  readonly activeUnitsCount: number;
  readonly helicopterActive: boolean;
}

export interface IAISystem extends ISystem {
  readonly roadGraph: IRoadGraph;
  readonly activeTrafficCount: number;
  readonly activePedestrianCount: number;

  syncPlayerContext(
    playerEntityId: EntityId,
    position: Vec3,
    velocity: Vec3,
    inVehicle: boolean
  ): void;
  syncEnvironmentContext(weather: WeatherType, isNight: boolean): void;

  reportCrime(crime: CrimeType, position: Vec3, offenderEntity: EntityId): void;
  notifyGunshot(origin: Vec3, radiusMeters: number): void;
  clearWantedLevel(): void;
  setWantedLevelDebug(level: WantedLevel): void;

  getWantedState(): WantedState;
  getPoliceVisionCones(): readonly PoliceVisionCone[];
  getTrafficStatesSnapshot(): readonly {
    readonly entityId: EntityId;
    readonly state: TrafficBehaviorState;
    readonly position: Vec3;
  }[];
  getPedestrianStatesSnapshot(): readonly {
    readonly entityId: EntityId;
    readonly state: PedestrianBehaviorState;
    readonly position: Vec3;
  }[];
}
