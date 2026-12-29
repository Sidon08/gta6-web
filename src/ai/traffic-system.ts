import type {
  EntityId,
  RoadEdge,
  RoadEdgeId,
  RoadNodeId,
  TrafficBehaviorState,
  Vec3,
  VehicleClass,
} from '../core/contracts/index.js';
import type { RoadGraph } from './road-graph.js';
import { asEntityId, clamp, distSq3D, SeededRng } from './shared.js';

export interface TrafficVehicleSnapshot {
  readonly entityId: EntityId;
  readonly state: TrafficBehaviorState;
  readonly position: Vec3;
}

export interface TrafficRenderSnapshot {
  readonly entityId: EntityId;
  readonly position: Vec3;
  readonly headingRad: number;
  readonly speedMs: number;
  readonly vehicleClass: VehicleClass;
  readonly colorIndex: number;
  readonly state: TrafficBehaviorState;
}

interface MutableTrafficRenderSnapshot {
  readonly entityId: EntityId;
  readonly position: Vec3;
  headingRad: number;
  speedMs: number;
  readonly vehicleClass: VehicleClass;
  readonly colorIndex: number;
  state: TrafficBehaviorState;
}

interface TrafficAgent {
  readonly entityId: EntityId;
  edgeId: RoadEdgeId;
  progressMeters: number;
  laneIndex: number;
  targetLaneIndex: number;
  laneOffsetMeters: number;
  speedMs: number;
  state: TrafficBehaviorState;
  panicTimer: number;
  overtakeTimer: number;
  panicFactor: number;
  headingRad: number;
  readonly position: { x: number; y: number; z: number };
  readonly snapshot: {
    readonly entityId: EntityId;
    state: TrafficBehaviorState;
    readonly position: Vec3;
  };
  readonly renderSnapshot: MutableTrafficRenderSnapshot;
}

const LANE_WIDTH_METERS = 3.2;
const STOP_LINE_OFFSET_METERS = 6.5;
const DEFAULT_MAX_TRAFFIC = 40;
const BASE_ENTITY_ID = 10000;

const CIVILIAN_VEHICLE_CLASSES: readonly VehicleClass[] = [
  'supercar',
  'muscle',
  'sports_classic',
  'sedan',
  'suv',
];

/**
 * Lane-following traffic AI with traffic light compliance, IDM-style car following,
 * multi-lane overtaking, and panic reactions to gunshots and crashes.
 */
export class TrafficSystem {
  private readonly roadGraph: RoadGraph;
  private readonly rng: SeededRng;
  private readonly baseMaxVehicles: number;
  private readonly pool: TrafficAgent[] = [];
  private readonly agents: TrafficAgent[] = [];
  private readonly snapshots: TrafficVehicleSnapshot[] = [];
  private readonly renderSnapshots: TrafficRenderSnapshot[] = [];
  private densityScale = 1.0;

  private playerPos: Vec3 = { x: 262, y: 2, z: 22 };
  private playerVel: Vec3 = { x: 0, y: 0, z: 0 };
  private playerInVehicle = false;
  private lastThreatOrigin: Vec3 = { x: 0, y: 2, z: 0 };

  public constructor(
    roadGraph: RoadGraph,
    maxVehicles: number = DEFAULT_MAX_TRAFFIC,
    seed: number = 0x74726166
  ) {
    this.roadGraph = roadGraph;
    this.baseMaxVehicles = Math.max(1, maxVehicles);
    this.rng = new SeededRng(seed);
  }

  public get activeCount(): number {
    let count = 0;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i]!.state !== 'disabled') {
        count++;
      }
    }
    return count;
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

    const allEdges = this.roadGraph.getAllEdges();
    if (allEdges.length === 0) return;

    this.applyActiveTargetCount();
  }

  private applyActiveTargetCount(): void {
    const allEdges = this.roadGraph.getAllEdges();
    if (allEdges.length === 0) return;

    const targetCount = Math.min(
      allEdges.length,
      Math.max(1, Math.round(this.baseMaxVehicles * this.densityScale))
    );

    if (this.pool.length < targetCount) {
      this.populatePoolUpTo(targetCount, allEdges);
    }

    this.agents.length = 0;
    this.snapshots.length = 0;
    this.renderSnapshots.length = 0;

    for (let i = 0; i < targetCount; i++) {
      const agent = this.pool[i]!;
      this.agents.push(agent);
      this.snapshots.push(agent.snapshot);
      this.renderSnapshots.push(agent.renderSnapshot);
    }
  }

  private populatePoolUpTo(targetCount: number, allEdges: readonly RoadEdge[]): void {
    // Prioritize Ocean Drive / Vice Strip edges near spawn (X ~ 262, Z in [-192, +192])
    const oceanDriveEdges: RoadEdge[] = [];
    for (let i = 0; i < allEdges.length; i++) {
      const edge = allEdges[i]!;
      const from = this.roadGraph.getNode(edge.fromNodeId);
      const to = this.roadGraph.getNode(edge.toNodeId);
      if (!from || !to) continue;
      const midX = (from.position.x + to.position.x) * 0.5;
      const midZ = (from.position.z + to.position.z) * 0.5;
      if (midX >= 180 && midX <= 280 && Math.abs(midZ) <= 220) {
        oceanDriveEdges.push(edge);
      }
    }

    const viceStripPriorityCount = Math.min(
      10,
      Math.floor(this.baseMaxVehicles * 0.3),
      oceanDriveEdges.length
    );

    for (let i = this.pool.length; i < targetCount; i++) {
      const edge =
        i < viceStripPriorityCount
          ? oceanDriveEdges[i % oceanDriveEdges.length]!
          : allEdges[Math.floor((i * allEdges.length) / targetCount)]!;

      const laneIndex = i % Math.max(1, edge.laneCount);
      const progressMeters =
        i < viceStripPriorityCount
          ? 20 + ((i * 37) % Math.max(25, Math.floor(edge.lengthMeters - 28)))
          : this.rng.range(12, Math.max(14, edge.lengthMeters - 16));
      const entityId = asEntityId(BASE_ENTITY_ID + i);
      const vehicleClass = CIVILIAN_VEHICLE_CLASSES[i % CIVILIAN_VEHICLE_CLASSES.length]!;
      const colorIndex = (i * 3 + this.rng.int(0, 8)) % 8;

      const pos = { x: 0, y: 2, z: 0 };
      const initialSpeed = (edge.speedLimitKmh / 3.6) * this.rng.range(0.65, 0.95);
      const renderSnap: MutableTrafficRenderSnapshot = {
        entityId,
        position: pos,
        headingRad: 0,
        speedMs: initialSpeed,
        vehicleClass,
        colorIndex,
        state: 'cruising',
      };

      const agent: TrafficAgent = {
        entityId,
        edgeId: edge.id,
        progressMeters,
        laneIndex,
        targetLaneIndex: laneIndex,
        laneOffsetMeters: (laneIndex + 0.5) * LANE_WIDTH_METERS,
        speedMs: initialSpeed,
        state: 'cruising',
        panicTimer: 0,
        overtakeTimer: 0,
        panicFactor: this.rng.range(1.35, 1.55),
        headingRad: 0,
        position: pos,
        snapshot: {
          entityId,
          state: 'cruising',
          position: pos,
        },
        renderSnapshot: renderSnap,
      };
      this.syncAgentTransform(agent, edge);
      this.pool.push(agent);
    }
  }

  public syncPlayerContext(position: Vec3, velocity: Vec3, inVehicle: boolean): void {
    this.playerPos = position;
    this.playerVel = velocity;
    this.playerInVehicle = inVehicle;
  }

  public notifyGunshot(origin: Vec3, radiusMeters: number): void {
    const effectiveRadius = Math.max(radiusMeters, 60);
    const radiusSq = effectiveRadius * effectiveRadius;
    this.lastThreatOrigin = origin;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.state === 'disabled') continue;
      if (distSq3D(agent.position, origin) <= radiusSq) {
        agent.state = 'panicked';
        agent.panicTimer = this.rng.range(6.5, 10.0);
        agent.snapshot.state = 'panicked';
        agent.renderSnapshot.state = 'panicked';
      }
    }
  }

  public notifyCrash(origin: Vec3, radiusMeters: number = 40): void {
    const radiusSq = radiusMeters * radiusMeters;
    this.lastThreatOrigin = origin;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.state === 'disabled') continue;
      if (distSq3D(agent.position, origin) <= radiusSq) {
        agent.state = 'panicked';
        agent.panicTimer = this.rng.range(5.0, 8.0);
        agent.snapshot.state = 'panicked';
        agent.renderSnapshot.state = 'panicked';
      }
    }
  }

  public disableVehicle(entityId: EntityId): boolean {
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.entityId === entityId) {
        agent.state = 'disabled';
        agent.speedMs = 0;
        agent.snapshot.state = 'disabled';
        agent.renderSnapshot.state = 'disabled';
        agent.renderSnapshot.speedMs = 0;
        return true;
      }
    }
    return false;
  }

  public fixedUpdate(dt: number): void {
    if (dt <= 0) return;

    const playerSpeedSq =
      this.playerVel.x * this.playerVel.x +
      this.playerVel.y * this.playerVel.y +
      this.playerVel.z * this.playerVel.z;

    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i]!;
      if (agent.state === 'disabled') continue;

      let edge = this.roadGraph.getEdge(agent.edgeId);
      if (!edge) continue;

      // Update timers
      if (agent.panicTimer > 0) {
        agent.panicTimer -= dt;
        if (agent.panicTimer <= 0) {
          agent.panicTimer = 0;
          agent.state = 'cruising';
        }
      }
      if (agent.overtakeTimer > 0) {
        agent.overtakeTimer -= dt;
        if (agent.overtakeTimer <= 0) {
          agent.overtakeTimer = 0;
          if (agent.state === 'overtaking') {
            agent.state = 'cruising';
          }
        }
      }

      const isPanicked = agent.panicTimer > 0;
      const baseSpeedLimitMs = edge.speedLimitKmh / 3.6;
      let desiredSpeedMs = isPanicked ? baseSpeedLimitMs * agent.panicFactor : baseSpeedLimitMs;
      let nextState: TrafficBehaviorState = isPanicked
        ? 'panicked'
        : agent.overtakeTimer > 0
          ? 'overtaking'
          : 'cruising';

      const remainingMeters = edge.lengthMeters - agent.progressMeters;

      // 1. Traffic light compliance (ignored when panicked)
      let stoppedForLight = false;
      if (!isPanicked) {
        const toNode = this.roadGraph.getNode(edge.toNodeId);
        if (toNode && toNode.hasTrafficLight && remainingMeters > 3.0 && remainingMeters <= 28.0) {
          const lightState = this.roadGraph.getTrafficLightState(edge.toNodeId);
          const fromNode = this.roadGraph.getNode(edge.fromNodeId);
          if (lightState && fromNode) {
            const dx = toNode.position.x - fromNode.position.x;
            const dz = toNode.position.z - fromNode.position.z;
            const phase =
              Math.abs(dz) >= Math.abs(dx)
                ? lightState.northSouthPhase
                : lightState.eastWestPhase;

            if (phase === 'red' || (phase === 'yellow' && remainingMeters > 8.5)) {
              stoppedForLight = true;
              const distToStopLine = Math.max(0, remainingMeters - STOP_LINE_OFFSET_METERS);
              if (distToStopLine <= 1.2) {
                desiredSpeedMs = 0;
                nextState = 'stopped_at_light';
              } else {
                const brakeSpeed = Math.sqrt(2 * 6.5 * distToStopLine);
                desiredSpeedMs = Math.min(desiredSpeedMs, brakeSpeed);
                nextState = desiredSpeedMs < 1.5 ? 'stopped_at_light' : 'yielding';
              }
            }
          }
        }
      }

      // 2. Lead vehicle spacing & overtaking
      const leadInfo = this.findLeadVehicleOnEdge(agent, edge.id);
      if (leadInfo.lead !== null) {
        const safeGap = 7.0 + agent.speedMs * 0.7;
        if (leadInfo.gapMeters < safeGap) {
          const canOvertake =
            !isPanicked &&
            !stoppedForLight &&
            edge.laneCount >= 2 &&
            leadInfo.lead.speedMs < baseSpeedLimitMs * 0.85 &&
            leadInfo.lead.state !== 'stopped_at_light';

          if (canOvertake) {
            const altLane = agent.laneIndex === 0 ? 1 : 0;
            if (this.isLaneClear(agent, edge.id, altLane)) {
              agent.targetLaneIndex = altLane;
              agent.laneIndex = altLane;
              agent.overtakeTimer = 2.2;
              nextState = 'overtaking';
            }
          }

          if (nextState !== 'overtaking') {
            if (leadInfo.gapMeters < 5.5) {
              desiredSpeedMs = 0;
            } else {
              const factor = clamp((leadInfo.gapMeters - 5.5) / (safeGap - 5.5), 0, 1);
              desiredSpeedMs = Math.min(
                desiredSpeedMs,
                leadInfo.lead.speedMs * 0.9 + factor * 3.0
              );
            }
            if (!isPanicked && nextState !== 'stopped_at_light') {
              nextState = 'yielding';
            }
          }
        }
      }

      // 3. Player proximity interaction (yield or panic on high-speed near-miss)
      const playerDistSq = distSq3D(agent.position, this.playerPos);
      if (playerDistSq < 196 && !isPanicked) {
        if (this.playerInVehicle && playerSpeedSq > 324) {
          agent.panicTimer = 6.5;
          nextState = 'panicked';
          desiredSpeedMs = baseSpeedLimitMs * agent.panicFactor;
        } else if (playerDistSq < 100 && nextState !== 'stopped_at_light') {
          desiredSpeedMs = Math.min(desiredSpeedMs, 2.0);
          nextState = 'yielding';
        }
      }

      // Smooth longitudinal acceleration / braking
      const accel = desiredSpeedMs > agent.speedMs ? 7.5 : 14.0;
      const deltaV = desiredSpeedMs - agent.speedMs;
      const maxStep = accel * dt;
      if (Math.abs(deltaV) <= maxStep) {
        agent.speedMs = desiredSpeedMs;
      } else {
        agent.speedMs += Math.sign(deltaV) * maxStep;
      }
      agent.speedMs = Math.max(0, agent.speedMs);

      // Smooth lateral lane transition
      const targetOffset = (agent.targetLaneIndex + 0.5) * LANE_WIDTH_METERS;
      const laneDiff = targetOffset - agent.laneOffsetMeters;
      const maxLatStep = 3.0 * dt;
      if (Math.abs(laneDiff) <= maxLatStep) {
        agent.laneOffsetMeters = targetOffset;
      } else {
        agent.laneOffsetMeters += Math.sign(laneDiff) * maxLatStep;
      }

      // Advance along edge
      agent.progressMeters += agent.speedMs * dt;
      while (agent.progressMeters >= edge.lengthMeters) {
        const overflow = agent.progressMeters - edge.lengthMeters;
        const nextEdge = this.pickNextEdge(edge, isPanicked);
        if (!nextEdge) {
          agent.progressMeters = edge.lengthMeters;
          agent.speedMs = 0;
          break;
        }
        edge = nextEdge;
        agent.edgeId = edge.id;
        agent.progressMeters = overflow;
        agent.laneIndex = Math.min(agent.laneIndex, Math.max(0, edge.laneCount - 1));
        agent.targetLaneIndex = agent.laneIndex;
      }

      agent.state = nextState;
      agent.snapshot.state = nextState;
      agent.renderSnapshot.state = nextState;
      this.syncAgentTransform(agent, edge);
    }
  }

  public getTrafficStatesSnapshot(): readonly TrafficVehicleSnapshot[] {
    return this.snapshots;
  }

  public getTrafficRenderSnapshot(): readonly TrafficRenderSnapshot[] {
    return this.renderSnapshots;
  }

  public dispose(): void {
    this.pool.length = 0;
    this.agents.length = 0;
    this.snapshots.length = 0;
    this.renderSnapshots.length = 0;
  }

  private findLeadVehicleOnEdge(
    selfAgent: TrafficAgent,
    edgeId: RoadEdgeId
  ): { lead: TrafficAgent | null; gapMeters: number } {
    let lead: TrafficAgent | null = null;
    let minGap = Infinity;

    for (let i = 0; i < this.agents.length; i++) {
      const other = this.agents[i]!;
      if (other === selfAgent || other.state === 'disabled') continue;
      if (other.edgeId !== edgeId || other.laneIndex !== selfAgent.laneIndex) continue;
      const gap = other.progressMeters - selfAgent.progressMeters;
      if (gap > 0 && gap < minGap) {
        minGap = gap;
        lead = other;
      }
    }
    return { lead, gapMeters: minGap };
  }

  private isLaneClear(selfAgent: TrafficAgent, edgeId: RoadEdgeId, laneIndex: number): boolean {
    for (let i = 0; i < this.agents.length; i++) {
      const other = this.agents[i]!;
      if (other === selfAgent || other.state === 'disabled') continue;
      if (other.edgeId !== edgeId || other.laneIndex !== laneIndex) continue;
      if (Math.abs(other.progressMeters - selfAgent.progressMeters) < 16.0) {
        return false;
      }
    }
    return true;
  }

  private pickNextEdge(currentEdge: RoadEdge, fleeThreat: boolean): RoadEdge | null {
    const outgoingIds = this.roadGraph.getOutgoingEdgeIds(currentEdge.toNodeId);
    if (outgoingIds.length === 0) return null;

    const candidates: RoadEdge[] = [];
    for (let i = 0; i < outgoingIds.length; i++) {
      const edge = this.roadGraph.getEdge(outgoingIds[i]!);
      if (edge && edge.toNodeId !== currentEdge.fromNodeId) {
        candidates.push(edge);
      }
    }
    if (candidates.length === 0) {
      return this.roadGraph.getEdge(outgoingIds[0]!);
    }

    if (fleeThreat) {
      let bestEdge = candidates[0]!;
      let bestDistSq = -1;
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i]!;
        const toNode = this.roadGraph.getNode(cand.toNodeId);
        if (!toNode) continue;
        const dSq = distSq3D(toNode.position, this.lastThreatOrigin);
        if (dSq > bestDistSq) {
          bestDistSq = dSq;
          bestEdge = cand;
        }
      }
      return bestEdge;
    }

    return candidates[this.rng.int(0, candidates.length)]!;
  }

  private syncAgentTransform(agent: TrafficAgent, edge: RoadEdge): void {
    const fromNode = this.roadGraph.getNode(edge.fromNodeId);
    const toNode = this.roadGraph.getNode(edge.toNodeId);
    if (!fromNode || !toNode) return;

    const t = clamp(agent.progressMeters / Math.max(edge.lengthMeters, 0.001), 0, 1);
    const dx = toNode.position.x - fromNode.position.x;
    const dy = toNode.position.y - fromNode.position.y;
    const dz = toNode.position.z - fromNode.position.z;
    const lenXZ = Math.hypot(dx, dz) || 1;
    const dirX = dx / lenXZ;
    const dirZ = dz / lenXZ;

    const rightX = -dirZ;
    const rightZ = dirX;

    agent.position.x = fromNode.position.x + dx * t + rightX * agent.laneOffsetMeters;
    agent.position.y = fromNode.position.y + dy * t;
    agent.position.z = fromNode.position.z + dz * t + rightZ * agent.laneOffsetMeters;
    agent.headingRad = Math.atan2(dirX, dirZ);

    agent.renderSnapshot.headingRad = agent.headingRad;
    agent.renderSnapshot.speedMs = agent.speedMs;
  }
}

export type { RoadNodeId };
