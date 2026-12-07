import type {
  IRoadGraph,
  RoadEdge,
  RoadEdgeId,
  RoadNode,
  RoadNodeId,
  TrafficLightPhase,
  TrafficLightState,
  Vec3,
} from '../core/contracts/index.js';
import { asRoadEdgeId, asRoadNodeId, dist3D, distSq3D } from './shared.js';

interface MutableRoadNode {
  readonly id: RoadNodeId;
  readonly position: Vec3;
  readonly isIntersection: boolean;
  readonly hasTrafficLight: boolean;
  readonly connectedEdgeIds: RoadEdgeId[];
  readonly outgoingEdgeIds: RoadEdgeId[];
}

interface TrafficLightClock {
  readonly nodeId: RoadNodeId;
  readonly phaseOffsetSeconds: number;
  northSouthPhase: TrafficLightPhase;
  eastWestPhase: TrafficLightPhase;
  remainingPhaseSeconds: number;
}

const GREEN_SECONDS = 10.0;
const YELLOW_SECONDS = 2.5;
const CLEARANCE_SECONDS = 0.5;
const HALF_CYCLE_SECONDS = GREEN_SECONDS + YELLOW_SECONDS + CLEARANCE_SECONDS; // 13s
const FULL_CYCLE_SECONDS = HALF_CYCLE_SECONDS * 2; // 26s
const MAX_GRAPH_SPEED_MS = 95 / 3.6;

class MinHeap {
  private readonly nodes: number[] = [];
  private readonly priorities: number[] = [];

  public get size(): number {
    return this.nodes.length;
  }

  public clear(): void {
    this.nodes.length = 0;
    this.priorities.length = 0;
  }

  public push(nodeIndex: number, priority: number): void {
    const idx = this.nodes.length;
    this.nodes.push(nodeIndex);
    this.priorities.push(priority);
    this.siftUp(idx);
  }

  public pop(): number {
    const top = this.nodes[0]!;
    const lastNode = this.nodes.pop()!;
    const lastPriority = this.priorities.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.priorities[0] = lastPriority;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(index: number): void {
    let idx = index;
    const node = this.nodes[idx]!;
    const priority = this.priorities[idx]!;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parentPriority = this.priorities[parentIdx]!;
      if (priority >= parentPriority) break;
      this.nodes[idx] = this.nodes[parentIdx]!;
      this.priorities[idx] = parentPriority;
      idx = parentIdx;
    }
    this.nodes[idx] = node;
    this.priorities[idx] = priority;
  }

  private siftDown(index: number): void {
    let idx = index;
    const len = this.nodes.length;
    const node = this.nodes[idx]!;
    const priority = this.priorities[idx]!;
    while (true) {
      const left = idx * 2 + 1;
      if (left >= len) break;
      const right = left + 1;
      let smallest = left;
      let smallestPriority = this.priorities[left]!;
      if (right < len && this.priorities[right]! < smallestPriority) {
        smallest = right;
        smallestPriority = this.priorities[right]!;
      }
      if (priority <= smallestPriority) break;
      this.nodes[idx] = this.nodes[smallest]!;
      this.priorities[idx] = smallestPriority;
      idx = smallest;
    }
    this.nodes[idx] = node;
    this.priorities[idx] = priority;
  }
}

/**
 * Directed Vice City / Leonida road graph spanning Ocean Beach, Vice Strip,
 * Causeway Bridges, and Downtown Vice Island with synchronized traffic lights and A* routing.
 */
export class RoadGraph implements IRoadGraph {
  private readonly nodes: MutableRoadNode[] = [];
  private readonly nodeById = new Map<RoadNodeId, MutableRoadNode>();
  private readonly nodeIndexById = new Map<RoadNodeId, number>();

  private readonly edges: RoadEdge[] = [];
  private readonly edgeById = new Map<RoadEdgeId, RoadEdge>();

  private readonly lightClocks = new Map<RoadNodeId, TrafficLightClock>();
  private elapsedSeconds = 0;

  // Pre-allocated A* scratch buffers (single-threaded / worker-local)
  private readonly openHeap = new MinHeap();
  private gScore: Float64Array = new Float64Array(0);
  private fScore: Float64Array = new Float64Array(0);
  private cameFromNode: Int32Array = new Int32Array(0);
  private closedSet: Uint8Array = new Uint8Array(0);

  public constructor() {
    this.buildViceCityNetwork();
    const count = this.nodes.length;
    this.gScore = new Float64Array(count);
    this.fScore = new Float64Array(count);
    this.cameFromNode = new Int32Array(count);
    this.closedSet = new Uint8Array(count);
    this.updateTrafficLights(0);
  }

  public getNode(id: RoadNodeId): RoadNode | null {
    return this.nodeById.get(id) ?? null;
  }

  public getEdge(id: RoadEdgeId): RoadEdge | null {
    return this.edgeById.get(id) ?? null;
  }

  public getAllNodes(): readonly RoadNode[] {
    return this.nodes;
  }

  public getAllEdges(): readonly RoadEdge[] {
    return this.edges;
  }

  public getOutgoingEdgeIds(nodeId: RoadNodeId): readonly RoadEdgeId[] {
    const node = this.nodeById.get(nodeId);
    return node ? node.outgoingEdgeIds : [];
  }

  public getBridgeEdges(): readonly RoadEdge[] {
    return this.edges.filter((edge) => edge.isBridge);
  }

  public findNearestNode(position: Vec3, maxDistanceMeters: number = Infinity): RoadNode | null {
    let best: MutableRoadNode | null = null;
    let bestDistSq = maxDistanceMeters === Infinity ? Infinity : maxDistanceMeters * maxDistanceMeters;

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i]!;
      const dSq = distSq3D(position, node.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = node;
      }
    }
    return best;
  }

  public findPathAStar(from: Vec3, to: Vec3): readonly Vec3[] {
    const startNode = this.findNearestNode(from);
    const goalNode = this.findNearestNode(to);
    if (!startNode || !goalNode) return [];

    const nodePath = this.findNodePathAStar(startNode.id, goalNode.id);
    if (nodePath.length === 0) return [];

    const waypoints: Vec3[] = [];
    if (distSq3D(from, startNode.position) > 1.0) {
      waypoints.push({ x: from.x, y: from.y, z: from.z });
    }
    for (let i = 0; i < nodePath.length; i++) {
      const n = this.nodeById.get(nodePath[i]!);
      if (n) {
        waypoints.push(n.position);
      }
    }
    if (distSq3D(to, goalNode.position) > 1.0) {
      waypoints.push({ x: to.x, y: to.y, z: to.z });
    }
    return waypoints;
  }

  /**
   * Computes shortest directed node path via A* (travel-time weighted).
   */
  public findNodePathAStar(fromNodeId: RoadNodeId, toNodeId: RoadNodeId): readonly RoadNodeId[] {
    const startIdx = this.nodeIndexById.get(fromNodeId);
    const goalIdx = this.nodeIndexById.get(toNodeId);
    if (startIdx === undefined || goalIdx === undefined) return [];
    if (startIdx === goalIdx) return [fromNodeId];

    const goalPos = this.nodes[goalIdx]!.position;
    const count = this.nodes.length;
    for (let i = 0; i < count; i++) {
      this.gScore[i] = Infinity;
      this.fScore[i] = Infinity;
      this.cameFromNode[i] = -1;
      this.closedSet[i] = 0;
    }

    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = dist3D(this.nodes[startIdx]!.position, goalPos) / MAX_GRAPH_SPEED_MS;
    this.openHeap.clear();
    this.openHeap.push(startIdx, this.fScore[startIdx]!);

    while (this.openHeap.size > 0) {
      const currentIdx = this.openHeap.pop();
      if (currentIdx === goalIdx) {
        return this.reconstructNodePath(currentIdx);
      }
      if (this.closedSet[currentIdx] === 1) continue;
      this.closedSet[currentIdx] = 1;

      const currentNode = this.nodes[currentIdx]!;
      const currentG = this.gScore[currentIdx]!;

      for (let i = 0; i < currentNode.outgoingEdgeIds.length; i++) {
        const edge = this.edgeById.get(currentNode.outgoingEdgeIds[i]!);
        if (!edge) continue;

        const neighborIdx = this.nodeIndexById.get(edge.toNodeId);
        if (neighborIdx === undefined || this.closedSet[neighborIdx] === 1) continue;

        const speedMs = Math.max(edge.speedLimitKmh / 3.6, 5);
        const roadWeight = edge.isHighway ? 0.92 : 1.0;
        const tentativeG = currentG + (edge.lengthMeters / speedMs) * roadWeight;

        if (tentativeG < this.gScore[neighborIdx]!) {
          this.cameFromNode[neighborIdx] = currentIdx;
          this.gScore[neighborIdx] = tentativeG;
          const h = dist3D(this.nodes[neighborIdx]!.position, goalPos) / MAX_GRAPH_SPEED_MS;
          const f = tentativeG + h;
          this.fScore[neighborIdx] = f;
          this.openHeap.push(neighborIdx, f);
        }
      }
    }

    return [];
  }

  public getTrafficLightState(intersectionNodeId: RoadNodeId): TrafficLightState | null {
    const clock = this.lightClocks.get(intersectionNodeId);
    if (!clock) return null;
    return {
      intersectionNodeId: clock.nodeId,
      northSouthPhase: clock.northSouthPhase,
      eastWestPhase: clock.eastWestPhase,
      remainingPhaseSeconds: clock.remainingPhaseSeconds,
    };
  }

  public updateTrafficLights(dtSeconds: number): void {
    if (dtSeconds > 0) {
      this.elapsedSeconds += dtSeconds;
    }

    for (const clock of this.lightClocks.values()) {
      const cyclePos =
        ((this.elapsedSeconds + clock.phaseOffsetSeconds) % FULL_CYCLE_SECONDS + FULL_CYCLE_SECONDS) %
        FULL_CYCLE_SECONDS;

      if (cyclePos < GREEN_SECONDS) {
        clock.northSouthPhase = 'green';
        clock.eastWestPhase = 'red';
        clock.remainingPhaseSeconds = GREEN_SECONDS - cyclePos;
      } else if (cyclePos < GREEN_SECONDS + YELLOW_SECONDS) {
        clock.northSouthPhase = 'yellow';
        clock.eastWestPhase = 'red';
        clock.remainingPhaseSeconds = GREEN_SECONDS + YELLOW_SECONDS - cyclePos;
      } else if (cyclePos < HALF_CYCLE_SECONDS) {
        clock.northSouthPhase = 'red';
        clock.eastWestPhase = 'red';
        clock.remainingPhaseSeconds = HALF_CYCLE_SECONDS - cyclePos;
      } else if (cyclePos < HALF_CYCLE_SECONDS + GREEN_SECONDS) {
        clock.northSouthPhase = 'red';
        clock.eastWestPhase = 'green';
        clock.remainingPhaseSeconds = HALF_CYCLE_SECONDS + GREEN_SECONDS - cyclePos;
      } else if (cyclePos < HALF_CYCLE_SECONDS + GREEN_SECONDS + YELLOW_SECONDS) {
        clock.northSouthPhase = 'red';
        clock.eastWestPhase = 'yellow';
        clock.remainingPhaseSeconds = HALF_CYCLE_SECONDS + GREEN_SECONDS + YELLOW_SECONDS - cyclePos;
      } else {
        clock.northSouthPhase = 'red';
        clock.eastWestPhase = 'red';
        clock.remainingPhaseSeconds = FULL_CYCLE_SECONDS - cyclePos;
      }
    }
  }

  private reconstructNodePath(goalIdx: number): readonly RoadNodeId[] {
    const reversed: RoadNodeId[] = [];
    let curr = goalIdx;
    while (curr !== -1) {
      reversed.push(this.nodes[curr]!.id);
      curr = this.cameFromNode[curr]!;
    }
    reversed.reverse();
    return reversed;
  }

  private addNode(
    idNum: number,
    position: Vec3,
    isIntersection: boolean,
    hasTrafficLight: boolean,
    phaseOffsetSeconds: number = 0
  ): MutableRoadNode {
    const id = asRoadNodeId(idNum);
    const node: MutableRoadNode = {
      id,
      position,
      isIntersection,
      hasTrafficLight,
      connectedEdgeIds: [],
      outgoingEdgeIds: [],
    };
    const idx = this.nodes.length;
    this.nodes.push(node);
    this.nodeById.set(id, node);
    this.nodeIndexById.set(id, idx);

    if (hasTrafficLight) {
      this.lightClocks.set(id, {
        nodeId: id,
        phaseOffsetSeconds,
        northSouthPhase: 'green',
        eastWestPhase: 'red',
        remainingPhaseSeconds: GREEN_SECONDS,
      });
    }
    return node;
  }

  private addDirectedEdge(
    edgeIdNum: number,
    fromId: RoadNodeId,
    toId: RoadNodeId,
    laneCount: number,
    speedLimitKmh: number,
    isBridge: boolean,
    isHighway: boolean
  ): void {
    const fromNode = this.nodeById.get(fromId);
    const toNode = this.nodeById.get(toId);
    if (!fromNode || !toNode) return;

    const lengthMeters = dist3D(fromNode.position, toNode.position);
    const id = asRoadEdgeId(edgeIdNum);
    const edge: RoadEdge = {
      id,
      fromNodeId: fromId,
      toNodeId: toId,
      laneCount,
      speedLimitKmh,
      lengthMeters,
      isBridge,
      isHighway,
    };

    this.edges.push(edge);
    this.edgeById.set(id, edge);
    fromNode.outgoingEdgeIds.push(id);
    fromNode.connectedEdgeIds.push(id);
    toNode.connectedEdgeIds.push(id);
  }

  private addTwoWayRoad(
    nextEdgeId: { value: number },
    a: RoadNodeId,
    b: RoadNodeId,
    laneCount: number,
    speedLimitKmh: number,
    isBridge: boolean,
    isHighway: boolean
  ): void {
    this.addDirectedEdge(nextEdgeId.value++, a, b, laneCount, speedLimitKmh, isBridge, isHighway);
    this.addDirectedEdge(nextEdgeId.value++, b, a, laneCount, speedLimitKmh, isBridge, isHighway);
  }

  private buildViceCityNetwork(): void {
    let nextNodeId = 1;
    const nextEdgeId = { value: 1 };

    const zRows = [-480, -320, -160, 0, 160, 320, 480] as const;

    // 1. Downtown Vice Island Grid (X in [-640, -160])
    const downtownXs = [-640, -480, -320, -160] as const;
    const downtownGrid: RoadNodeId[][] = [];

    for (let xi = 0; xi < downtownXs.length; xi++) {
      const x = downtownXs[xi]!;
      const col: RoadNodeId[] = [];
      for (let zi = 0; zi < zRows.length; zi++) {
        const z = zRows[zi]!;
        const isInteriorIntersection = zi > 0 && zi < zRows.length - 1 && xi > 0;
        const isCornerOrT = true;
        const hasLight =
          isInteriorIntersection || (x === -160 && (z === -320 || z === 0 || z === 320));
        const phaseOffset = ((xi * 4.5 + zi * 3.0) % FULL_CYCLE_SECONDS);
        const node = this.addNode(
          nextNodeId++,
          { x, y: 0, z },
          isCornerOrT,
          hasLight,
          phaseOffset
        );
        col.push(node.id);
      }
      downtownGrid.push(col);
    }

    // Downtown N-S avenues & E-W cross-streets
    for (let xi = 0; xi < downtownXs.length; xi++) {
      const x = downtownXs[xi]!;
      const isBayfrontHwy = x === -160;
      const isWestRing = x === -640;
      const lanes = isBayfrontHwy || x === -320 ? 2 : 1;
      const speed = isBayfrontHwy ? 80 : isWestRing ? 75 : 55;
      for (let zi = 0; zi < zRows.length - 1; zi++) {
        this.addTwoWayRoad(
          nextEdgeId,
          downtownGrid[xi]![zi]!,
          downtownGrid[xi]![zi + 1]!,
          lanes,
          speed,
          false,
          isBayfrontHwy || isWestRing
        );
      }
    }

    for (let zi = 0; zi < zRows.length; zi++) {
      const z = zRows[zi]!;
      const isArtery = z === -320 || z === 0 || z === 320;
      const lanes = isArtery ? 2 : 1;
      const speed = isArtery ? 65 : 50;
      for (let xi = 0; xi < downtownXs.length - 1; xi++) {
        this.addTwoWayRoad(
          nextEdgeId,
          downtownGrid[xi]![zi]!,
          downtownGrid[xi + 1]![zi]!,
          lanes,
          speed,
          false,
          isArtery
        );
      }
    }

    // 2. Vice Strip / Ocean Drive Grid (X in [95, 280])
    const stripXs = [95, 180, 280] as const;
    const stripGrid: RoadNodeId[][] = [];

    for (let xi = 0; xi < stripXs.length; xi++) {
      const x = stripXs[xi]!;
      const col: RoadNodeId[] = [];
      for (let zi = 0; zi < zRows.length; zi++) {
        const z = zRows[zi]!;
        const hasLight = zi > 0 && zi < zRows.length - 1;
        const phaseOffset = ((xi * 5.0 + zi * 3.5) % FULL_CYCLE_SECONDS);
        const node = this.addNode(
          nextNodeId++,
          { x, y: 0, z },
          true,
          hasLight,
          phaseOffset
        );
        col.push(node.id);
      }
      stripGrid.push(col);
    }

    // Vice Strip N-S boulevards
    for (let xi = 0; xi < stripXs.length; xi++) {
      const x = stripXs[xi]!;
      const isBayshore = x === 95;
      const isOceanDrive = x === 280;
      const lanes = isOceanDrive || isBayshore ? 2 : 2;
      const speed = isBayshore ? 70 : isOceanDrive ? 60 : 55;
      for (let zi = 0; zi < zRows.length - 1; zi++) {
        this.addTwoWayRoad(
          nextEdgeId,
          stripGrid[xi]![zi]!,
          stripGrid[xi]![zi + 1]!,
          lanes,
          speed,
          false,
          isBayshore
        );
      }
    }

    // Vice Strip E-W streets
    for (let zi = 0; zi < zRows.length; zi++) {
      const z = zRows[zi]!;
      const isMainCross = z === -320 || z === 0 || z === 320;
      for (let xi = 0; xi < stripXs.length - 1; xi++) {
        this.addTwoWayRoad(
          nextEdgeId,
          stripGrid[xi]![zi]!,
          stripGrid[xi + 1]![zi]!,
          isMainCross ? 2 : 1,
          isMainCross ? 60 : 45,
          false,
          false
        );
      }
    }

    // 3. Ocean Beach Promenade (X = 312, Z in [-320, 320]) - one-way northbound scenic loop + connector
    const beachZRows = [-320, -160, 0, 160, 320] as const;
    const beachNodes: RoadNodeId[] = [];
    for (let zi = 0; zi < beachZRows.length; zi++) {
      const z = beachZRows[zi]!;
      const node = this.addNode(nextNodeId++, { x: 312, y: 0, z }, true, false, 0);
      beachNodes.push(node.id);
      // Connect to Ocean Drive (X = 280) at matching Z row (index zi + 1 in zRows)
      const oceanDriveNode = stripGrid[2]![zi + 1]!;
      this.addTwoWayRoad(nextEdgeId, oceanDriveNode, node.id, 1, 35, false, false);
    }
    for (let zi = 0; zi < beachNodes.length - 1; zi++) {
      // Directed two-way coastal service road along the beach
      this.addTwoWayRoad(nextEdgeId, beachNodes[zi]!, beachNodes[zi + 1]!, 1, 40, false, false);
    }

    // 4. Causeway Bridges spanning the Bay (X in [-160, 95]) at North (-320), Main (0), South (+320)
    const bridgeConfigs: readonly { readonly zRowIndex: number; readonly z: number; readonly elevation: number; readonly speed: number; readonly lanes: number }[] = [
      { zRowIndex: 1, z: -320, elevation: 5.0, speed: 85, lanes: 2 },
      { zRowIndex: 3, z: 0, elevation: 6.5, speed: 95, lanes: 2 },
      { zRowIndex: 5, z: 320, elevation: 5.0, speed: 85, lanes: 2 },
    ];

    for (let bi = 0; bi < bridgeConfigs.length; bi++) {
      const cfg = bridgeConfigs[bi]!;
      const westEndId = downtownGrid[3]![cfg.zRowIndex]!; // X = -160
      const eastEndId = stripGrid[0]![cfg.zRowIndex]!; // X = 95

      const spanWest = this.addNode(
        nextNodeId++,
        { x: -60, y: cfg.elevation, z: cfg.z },
        false,
        false
      );
      const spanEast = this.addNode(
        nextNodeId++,
        { x: 40, y: cfg.elevation, z: cfg.z },
        false,
        false
      );

      this.addTwoWayRoad(nextEdgeId, westEndId, spanWest.id, cfg.lanes, cfg.speed, true, true);
      this.addTwoWayRoad(nextEdgeId, spanWest.id, spanEast.id, cfg.lanes, cfg.speed, true, true);
      this.addTwoWayRoad(nextEdgeId, spanEast.id, eastEndId, cfg.lanes, cfg.speed, true, true);
    }
  }
}
