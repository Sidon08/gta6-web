import type {
  EntityId,
  PedestrianBehaviorState,
  RoadEdge,
  RoadEdgeId,
  Vec3,
  WeatherType,
} from '../core/contracts/index.js';
import type { RoadGraph } from './road-graph.js';
import {
  asEntityId,
  clamp,
  distSq3D,
  distSqXZ,
  SeededRng,
  SHELTER_ANCHORS,
} from './shared.js';

export interface PedestrianSnapshot {
  readonly entityId: EntityId;
  readonly state: PedestrianBehaviorState;
  readonly position: Vec3;
}

export interface PedestrianRenderSnapshot {
  readonly entityId: EntityId;
  readonly position: Vec3;
  readonly headingRad: number;
  readonly speedMs: number;
  readonly state: PedestrianBehaviorState;
  readonly styleIndex: number;
}

interface MutablePedestrianRenderSnapshot {
  readonly entityId: EntityId;
  readonly position: Vec3;
  headingRad: number;
  speedMs: number;
  state: PedestrianBehaviorState;
  readonly styleIndex: number;
}

interface PedestrianAgent {
  readonly entityId: EntityId;
  edgeId: RoadEdgeId;
  progressMeters: number;
  sideSign: 1 | -1;
  directionSign: 1 | -1;
  state: PedestrianBehaviorState;
  stateTimer: number;
  decisionTimer: number;
  walkSpeedMs: number;
  headingRad: number;
  currentSpeedMs: number;
  fleeDirX: number;
  fleeDirZ: number;
  shelterTarget: Vec3 | null;
  readonly position: { x: number; y: number; z: number };
  readonly snapshot: {
    readonly entityId: EntityId;
    state: PedestrianBehaviorState;
    readonly position: Vec3;
  };
  readonly renderSnapshot: MutablePedestrianRenderSnapshot;
}

const DEFAULT_MAX_PEDESTRIANS = 72;
const BASE_PED_ENTITY_ID = 20000;

/**
 * Pedestrian Crowd FSM / Behavior Tree simulating sidewalk wandering,
 * phone use, conversations, rain shelter seeking, threat fleeing, and ragdoll recovery.
 */
export class CrowdSystem {
  private readonly roadGraph: RoadGraph;
  private readonly rng: SeededRng;
  private readonly baseMaxPedestrians: number;
  private readonly pool: PedestrianAgent[] = [];
  private readonly agents: PedestrianAgent[] = [];
  private readonly snapshots: PedestrianSnapshot[] = [];
  private readonly renderSnapshots: PedestrianRenderSnapshot[] = [];
  private readonly sidewalkEdges: RoadEdge[] = [];
  private readonly oceanDriveSidewalks: RoadEdge[] = [];
  private densityScale = 1.0;

  private weather: WeatherType = 'clear';
  private playerPos: Vec3 = { x: 262, y: 2, z: 22 };
  private playerVel: Vec3 = { x: 0, y: 0, z: 0 };
  private playerInVehicle = false;

  public constructor(
    roadGraph: RoadGraph,
    maxPedestrians: number = DEFAULT_MAX_PEDESTRIANS,
    seed: number = 0x63726f77
  ) {
    this.roadGraph = roadGraph;
    this.baseMaxPedestrians = Math.max(1, maxPedestrians);
    this.rng = new SeededRng(seed);
  }

  public get activeCount(): number {
    return this.agents.length;
  }

  public setDensityScale(scale: number): void {
    const safeScale = Number.isFinite(scale) ? scale : 1.0;
    this.densityScale = clamp(safeScale, 0.25, 1.5);
    if (this.pool.length > 0) {
      this.applyActiveTargetCount();
    }
  }

  public init(): void {
    this.pool.length = 0;
    this.agents.length = 0;
    this.snapshots.length = 0;
    this.renderSnapshots.length = 0;
    this.sidewalkEdges.length = 0;
    this.oceanDriveSidewalks.length = 0;

    const allEdges = this.roadGraph.getAllEdges();
    for (let i = 0; i < allEdges.length; i++) {
      const edge = allEdges[i]!;
      if (edge.isBridge) continue;
      this.sidewalkEdges.push(edge);

      const from = this.roadGraph.getNode(edge.fromNodeId);
      const to = this.roadGraph.getNode(edge.toNodeId);
      if (!from || !to) continue;
      const midX = (from.position.x + to.position.x) * 0.5;
      const midZ = (from.position.z + to.position.z) * 0.5;
      if (midX >= 190 && midX <= 280 && Math.abs(midZ) <= 220) {
        this.oceanDriveSidewalks.push(edge);
      }
    }
    if (this.sidewalkEdges.length === 0) return;

    this.applyActiveTargetCount();
  }

  private applyActiveTargetCount(): void {
    if (this.sidewalkEdges.length === 0) return;
    const targetCount = Math.max(1, Math.round(this.baseMaxPedestrians * this.densityScale));
    if (this.pool.length < targetCount) {
      this.populatePoolUpTo(targetCount);
    }

    this.agents.length = 0;
    this.snapshots.length = 0;
    this.renderSnapshots.length = 0;

    const isRaining = this.weather === 'storm_rain';
    for (let i = 0; i < targetCount; i++) {
      const agent = this.pool[i]!;
      if (isRaining && agent.state !== 'fleeing' && agent.state !== 'ragdolled' && agent.state !== 'seeking_shelter') {
        this.enterShelterState(agent);
      }
      this.agents.push(agent);
      this.snapshots.push(agent.snapshot);
      this.renderSnapshots.push(agent.renderSnapshot);
    }
  }

  private populatePoolUpTo(targetCount: number): void {
    const oceanPriorityCount = Math.min(
      18,
      Math.floor(this.baseMaxPedestrians * 0.35),
      this.oceanDriveSidewalks.length > 0 ? this.baseMaxPedestrians : 0
    );

    for (let i = this.pool.length; i < targetCount; i++) {
      const edge =
        i < oceanPriorityCount
          ? this.oceanDriveSidewalks[i % this.oceanDriveSidewalks.length]!
          : this.sidewalkEdges[(i * 7) % this.sidewalkEdges.length]!;
      const entityId = asEntityId(BASE_PED_ENTITY_ID + i);
      const pos = { x: 0, y: 2, z: 0 };

      const initialStateRoll = this.rng.next();
      const initialState: PedestrianBehaviorState =
        initialStateRoll < 0.78 ? 'wandering' : initialStateRoll < 0.9 ? 'using_phone' : 'conversing';

      const walkSpeedMs = this.rng.range(1.2, 1.65);
      const initialSpeedMs = initialState === 'wandering' ? walkSpeedMs : 0;
      const styleIndex = (i + this.rng.int(0, 6)) % 6;

      const renderSnap: MutablePedestrianRenderSnapshot = {
        entityId,
        position: pos,
        headingRad: 0,
        speedMs: initialSpeedMs,
        state: initialState,
        styleIndex,
      };

      const agent: PedestrianAgent = {
        entityId,
        edgeId: edge.id,
        progressMeters:
          i < oceanPriorityCount
            ? 14 + ((i * 23) % Math.max(20, Math.floor(edge.lengthMeters - 20)))
            : this.rng.range(8, Math.max(10, edge.lengthMeters - 8)),
        sideSign: i % 2 === 0 ? 1 : -1,
        directionSign: i % 3 === 0 ? -1 : 1,
        state: initialState,
        stateTimer: initialState === 'wandering' ? 0 : this.rng.range(3.0, 7.0),
        decisionTimer: this.rng.range(4.0, 12.0),
        walkSpeedMs,
        headingRad: 0,
        currentSpeedMs: initialSpeedMs,
        fleeDirX: 0,
        fleeDirZ: 1,
        shelterTarget: null,
        position: pos,
        snapshot: {
          entityId,
          state: initialState,
          position: pos,
        },
        renderSnapshot: renderSnap,
      };

      this.syncSidewalkPosition(agent, edge);
      this.pool.push(agent);
    }
  }

  public syncPlayerContext(position: Vec3, velocity: Vec3, inVehicle: boolean): void {
    this.playerPos = position;
    this.playerVel = velocity;
    this.playerInVehicle = inVehicle;
  }

  public syncEnvironmentContext(weather: WeatherType): void {
    const wasRaining = this.weather === 'storm_rain';
    this.weather = weather;
    const isRaining = weather === 'storm_rain';

    if (!wasRaining && isRaining) {
      for (let i = 0; i < this.agents.length; i++) {
        const agent = this.agents[i]!;
        if (agent.state !== 'fleeing' && agent.state !== 'ragdolled') {
          this.enterShelterState(agent);
        }
      }
    } else if (wasRaining && !isRaining) {
      for (let i = 0; i < this.agents.length; i++) {
        const agent = this.agents[i]!;
        if (agent.state === 'seeking_shelter') {
          agent.state = 'wandering';
          agent.shelterTarget = null;
          agent.decisionTimer = this.rng.range(4.0, 10.0);
          agent.currentSpeedMs = agent.walkSpeedMs;
          this.syncRenderSnapshot(agent);
        }
      }
    }
  }

  public notifyGunshot(origin: Vec3, radiusMeters: number): void {
    const effectiveRadius = Math.max(radiusMeters, 65);
    const radiusSq = effectiveRadius * effectiveRadius;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.state === 'ragdolled') continue;
      if (distSq3D(agent.position, origin) <= radiusSq) {
        this.enterFleeState(agent, origin);
      }
    }
  }

  public triggerRagdoll(entityId: EntityId, durationSeconds: number = 3.5): boolean {
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.entityId === entityId) {
        agent.state = 'ragdolled';
        agent.stateTimer = durationSeconds;
        agent.currentSpeedMs = 0;
        this.syncRenderSnapshot(agent);
        return true;
      }
    }
    return false;
  }

  public fixedUpdate(dt: number): void {
    if (dt <= 0) return;

    const playerSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const isRaining = this.weather === 'storm_rain';

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;

      // Player vehicle impact / threat check
      if (this.playerInVehicle && playerSpeed > 12.0) {
        const dSq = distSqXZ(agent.position, this.playerPos);
        if (dSq < 10.24 && agent.state !== 'ragdolled') {
          agent.state = 'ragdolled';
          agent.stateTimer = 3.5;
          agent.currentSpeedMs = 0;
          this.syncRenderSnapshot(agent);
          continue;
        }
        if (dSq < 196 && playerSpeed > 18.0 && agent.state !== 'ragdolled' && agent.state !== 'fleeing') {
          this.enterFleeState(agent, this.playerPos);
        }
      }

      switch (agent.state) {
        case 'ragdolled': {
          agent.currentSpeedMs = 0;
          agent.stateTimer -= dt;
          if (agent.stateTimer <= 0) {
            this.enterFleeState(agent, this.playerPos);
          } else {
            this.syncRenderSnapshot(agent);
          }
          break;
        }

        case 'fleeing': {
          agent.stateTimer -= dt;
          const fleeSpeed = 5.2;
          agent.currentSpeedMs = fleeSpeed;
          agent.headingRad = Math.atan2(agent.fleeDirX, agent.fleeDirZ);
          agent.position.x = clamp(agent.position.x + agent.fleeDirX * fleeSpeed * dt, -720, 330);
          agent.position.z = clamp(agent.position.z + agent.fleeDirZ * fleeSpeed * dt, -600, 600);
          if (agent.stateTimer <= 0) {
            if (isRaining) {
              this.enterShelterState(agent);
            } else {
              this.reattachToNearestSidewalk(agent);
            }
          } else {
            this.syncRenderSnapshot(agent);
          }
          break;
        }

        case 'seeking_shelter': {
          if (!isRaining) {
            this.reattachToNearestSidewalk(agent);
            break;
          }
          if (!agent.shelterTarget) {
            this.enterShelterState(agent);
          }
          const target = agent.shelterTarget!;
          const dx = target.x - agent.position.x;
          const dz = target.z - agent.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 3.5) {
            const moveDist = Math.min(dist - 2.0, 2.9 * dt);
            agent.position.x += (dx / dist) * moveDist;
            agent.position.z += (dz / dist) * moveDist;
            agent.headingRad = Math.atan2(dx, dz);
            agent.currentSpeedMs = 2.9;
          } else {
            agent.currentSpeedMs = 0;
          }
          this.syncRenderSnapshot(agent);
          break;
        }

        case 'using_phone':
        case 'conversing': {
          if (isRaining) {
            this.enterShelterState(agent);
            break;
          }
          agent.currentSpeedMs = 0;
          agent.stateTimer -= dt;
          if (agent.stateTimer <= 0) {
            agent.state = 'wandering';
            agent.decisionTimer = this.rng.range(5.0, 12.0);
            agent.currentSpeedMs = agent.walkSpeedMs;
          }
          this.syncRenderSnapshot(agent);
          break;
        }

        case 'wandering': {
          if (isRaining) {
            this.enterShelterState(agent);
            break;
          }
          agent.currentSpeedMs = agent.walkSpeedMs;
          this.advanceAlongSidewalk(agent, dt);
          agent.decisionTimer -= dt;
          if (agent.decisionTimer <= 0) {
            agent.decisionTimer = this.rng.range(6.0, 14.0);
            const partner = this.findNearbyWanderingPartner(agent, i);
            if (partner !== null) {
              const duration = this.rng.range(4.5, 8.0);
              agent.state = 'conversing';
              agent.stateTimer = duration;
              agent.currentSpeedMs = 0;

              partner.state = 'conversing';
              partner.stateTimer = duration;
              partner.currentSpeedMs = 0;
              this.syncRenderSnapshot(partner);
            } else if (this.rng.next() < 0.35) {
              agent.state = 'using_phone';
              agent.stateTimer = this.rng.range(4.0, 7.5);
              agent.currentSpeedMs = 0;
            }
          }
          this.syncRenderSnapshot(agent);
          break;
        }
      }
    }
  }

  public getPedestrianStatesSnapshot(): readonly PedestrianSnapshot[] {
    return this.snapshots;
  }

  public getPedestrianRenderSnapshot(): readonly PedestrianRenderSnapshot[] {
    return this.renderSnapshots;
  }

  public dispose(): void {
    this.pool.length = 0;
    this.agents.length = 0;
    this.snapshots.length = 0;
    this.renderSnapshots.length = 0;
    this.sidewalkEdges.length = 0;
    this.oceanDriveSidewalks.length = 0;
  }

  private syncRenderSnapshot(agent: PedestrianAgent): void {
    agent.snapshot.state = agent.state;
    agent.renderSnapshot.state = agent.state;
    agent.renderSnapshot.headingRad = agent.headingRad;
    agent.renderSnapshot.speedMs = agent.currentSpeedMs;
  }

  private enterFleeState(agent: PedestrianAgent, threatOrigin: Vec3): void {
    let dx = agent.position.x - threatOrigin.x;
    let dz = agent.position.z - threatOrigin.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) {
      const angle = this.rng.range(0, Math.PI * 2);
      dx = Math.cos(angle);
      dz = Math.sin(angle);
    } else {
      dx /= len;
      dz /= len;
    }
    agent.fleeDirX = dx;
    agent.fleeDirZ = dz;
    agent.headingRad = Math.atan2(dx, dz);
    agent.currentSpeedMs = 5.2;
    agent.state = 'fleeing';
    agent.stateTimer = this.rng.range(7.5, 12.0);
    this.syncRenderSnapshot(agent);
  }

  private enterShelterState(agent: PedestrianAgent): void {
    let bestAnchor = SHELTER_ANCHORS[0]!;
    let bestDistSq = Infinity;
    for (let i = 0; i < SHELTER_ANCHORS.length; i++) {
      const anchor = SHELTER_ANCHORS[i]!;
      const dSq = distSqXZ(agent.position, anchor);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestAnchor = anchor;
      }
    }
    agent.shelterTarget = bestAnchor;
    agent.state = 'seeking_shelter';
    agent.currentSpeedMs = 2.9;
    this.syncRenderSnapshot(agent);
  }

  private reattachToNearestSidewalk(agent: PedestrianAgent): void {
    const nearestNode = this.roadGraph.findNearestNode(agent.position);
    if (nearestNode) {
      const out = this.roadGraph.getOutgoingEdgeIds(nearestNode.id);
      for (let i = 0; i < out.length; i++) {
        const edge = this.roadGraph.getEdge(out[i]!);
        if (edge && !edge.isBridge) {
          agent.edgeId = edge.id;
          agent.progressMeters = 6;
          agent.directionSign = 1;
          this.syncSidewalkPosition(agent, edge);
          break;
        }
      }
    }
    agent.state = 'wandering';
    agent.decisionTimer = this.rng.range(4.0, 10.0);
    agent.currentSpeedMs = agent.walkSpeedMs;
    this.syncRenderSnapshot(agent);
  }

  private findNearbyWanderingPartner(
    selfAgent: PedestrianAgent,
    selfIdx: number
  ): PedestrianAgent | null {
    const checkLimit = Math.min(this.agents.length, selfIdx + 16);
    for (let j = selfIdx + 1; j < checkLimit; j++) {
      const other = this.agents[j]!;
      if (other.state !== 'wandering') continue;
      if (distSqXZ(selfAgent.position, other.position) <= 9.0) {
        return other;
      }
    }
    return null;
  }

  private advanceAlongSidewalk(agent: PedestrianAgent, dt: number): void {
    let edge = this.roadGraph.getEdge(agent.edgeId);
    if (!edge) return;

    agent.progressMeters += agent.walkSpeedMs * agent.directionSign * dt;

    if (agent.progressMeters >= edge.lengthMeters - 4) {
      const next = this.pickNextSidewalkEdge(edge.toNodeId, edge.fromNodeId);
      if (next) {
        edge = next;
        agent.edgeId = edge.id;
        agent.progressMeters = 4;
        agent.directionSign = 1;
      } else {
        agent.progressMeters = edge.lengthMeters - 4;
        agent.directionSign = -1;
      }
    } else if (agent.progressMeters <= 4) {
      const next = this.pickNextSidewalkEdge(edge.fromNodeId, edge.toNodeId);
      if (next) {
        edge = next;
        agent.edgeId = edge.id;
        agent.progressMeters = 4;
        agent.directionSign = 1;
      } else {
        agent.progressMeters = 4;
        agent.directionSign = 1;
      }
    }

    this.syncSidewalkPosition(agent, edge);
  }

  private pickNextSidewalkEdge(
    fromNodeId: RoadEdge['fromNodeId'],
    avoidNodeId: RoadEdge['toNodeId']
  ): RoadEdge | null {
    const outgoing = this.roadGraph.getOutgoingEdgeIds(fromNodeId);
    const valid: RoadEdge[] = [];
    for (let i = 0; i < outgoing.length; i++) {
      const edge = this.roadGraph.getEdge(outgoing[i]!);
      if (edge && !edge.isBridge && edge.toNodeId !== avoidNodeId) {
        valid.push(edge);
      }
    }
    if (valid.length === 0) return null;
    return valid[this.rng.int(0, valid.length)]!;
  }

  private syncSidewalkPosition(agent: PedestrianAgent, edge: RoadEdge): void {
    const fromNode = this.roadGraph.getNode(edge.fromNodeId);
    const toNode = this.roadGraph.getNode(edge.toNodeId);
    if (!fromNode || !toNode) return;

    const t = clamp(agent.progressMeters / Math.max(edge.lengthMeters, 0.001), 0, 1);
    const dx = toNode.position.x - fromNode.position.x;
    const dy = toNode.position.y - fromNode.position.y;
    const dz = toNode.position.z - fromNode.position.z;
    const lenXZ = Math.hypot(dx, dz) || 1;
    const rightX = -dz / lenXZ;
    const rightZ = dx / lenXZ;

    const sidewalkOffset = (edge.laneCount * 3.2 + 2.8) * agent.sideSign;
    agent.position.x = fromNode.position.x + dx * t + rightX * sidewalkOffset;
    agent.position.y = fromNode.position.y + dy * t;
    agent.position.z = fromNode.position.z + dz * t + rightZ * sidewalkOffset;
    agent.headingRad = Math.atan2(dx * agent.directionSign, dz * agent.directionSign);
    agent.renderSnapshot.headingRad = agent.headingRad;
  }
}
