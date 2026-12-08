import type {
  AABB,
  EntityId,
  RoadEdgeId,
  RoadNodeId,
  Vec3,
} from '../core/contracts/index.js';

export function asEntityId(id: number): EntityId {
  return id as EntityId;
}

export function asRoadNodeId(id: number): RoadNodeId {
  return id as RoadNodeId;
}

export function asRoadEdgeId(id: number): RoadEdgeId {
  return id as RoadEdgeId;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible traffic, crowd, and police behavior.
 */
export class SeededRng {
  private state: number;

  public constructor(seed: number = 0x56494345) {
    this.state = seed >>> 0;
  }

  public next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  public int(minInclusive: number, maxExclusive: number): number {
    return Math.floor(this.range(minInclusive, maxExclusive));
  }
}

export function distSqXZ(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

export function distSq3D(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function dist3D(a: Vec3, b: Vec3): number {
  return Math.sqrt(distSq3D(a, b));
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Ray-AABB intersection test (slab method) for line-of-sight occlusion against city blocks.
 * Returns true if segment [origin -> target] intersects the AABB.
 */
export function segmentIntersectsAABB(origin: Vec3, target: Vec3, box: AABB): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;

  let tMin = 0;
  let tMax = 1;

  // X slab
  if (Math.abs(dx) < 1e-8) {
    if (origin.x < box.min.x || origin.x > box.max.x) return false;
  } else {
    const invD = 1 / dx;
    let t1 = (box.min.x - origin.x) * invD;
    let t2 = (box.max.x - origin.x) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  // Y slab
  if (Math.abs(dy) < 1e-8) {
    if (origin.y < box.min.y || origin.y > box.max.y) return false;
  } else {
    const invD = 1 / dy;
    let t1 = (box.min.y - origin.y) * invD;
    let t2 = (box.max.y - origin.y) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  // Z slab
  if (Math.abs(dz) < 1e-8) {
    if (origin.z < box.min.z || origin.z > box.max.z) return false;
  } else {
    const invD = 1 / dz;
    let t1 = (box.min.z - origin.z) * invD;
    let t2 = (box.max.z - origin.z) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  return tMax >= tMin && tMin <= 1 && tMax >= 0;
}

/**
 * Representative Art Deco & Downtown city block AABBs placed cleanly inside
 * street blocks (avoiding Ocean Drive X=262, West Strip X=122, and Downtown avenues)
 * for real police Line-of-Sight occlusion.
 */
export const CITY_OCCLUDER_BLOCKS: readonly AABB[] = [
  // Vice Strip Art Deco blocks between X=122 and X=262
  { min: { x: 142, y: 0, z: -360 }, max: { x: 242, y: 26, z: -214 } },
  { min: { x: 142, y: 0, z: -168 }, max: { x: 242, y: 30, z: -24 } },
  { min: { x: 142, y: 0, z: 24 }, max: { x: 242, y: 28, z: 168 } },
  { min: { x: 142, y: 0, z: 214 }, max: { x: 242, y: 24, z: 360 } },
  // Downtown Vice Island skyscraper blocks between X=-620, -430, -240
  { min: { x: -405, y: 0, z: -360 }, max: { x: -265, y: 55, z: -214 } },
  { min: { x: -405, y: 0, z: -168 }, max: { x: -265, y: 65, z: -24 } },
  { min: { x: -405, y: 0, z: 24 }, max: { x: -265, y: 60, z: 168 } },
  { min: { x: -405, y: 0, z: 214 }, max: { x: -265, y: 50, z: 360 } },
  { min: { x: -595, y: 0, z: -360 }, max: { x: -455, y: 72, z: -214 } },
  { min: { x: -595, y: 0, z: -168 }, max: { x: -455, y: 80, z: -24 } },
  { min: { x: -595, y: 0, z: 24 }, max: { x: -455, y: 75, z: 168 } },
  { min: { x: -595, y: 0, z: 214 }, max: { x: -455, y: 62, z: 360 } },
];

/**
 * Covered arcades, safehouse portico, Club Malibu entrance, and Downtown overhangs
 * where pedestrians seek shelter during storm_rain.
 */
export const SHELTER_ANCHORS: readonly Vec3[] = [
  { x: 248, y: 2, z: -240 },
  { x: 248, y: 2, z: -80 },
  { x: 248, y: 2, z: 80 }, // Ocean View Safehouse / Vice Strip arcade
  { x: 248, y: 2, z: 240 },
  { x: 136, y: 2, z: -80 }, // Club Malibu portico
  { x: 136, y: 2, z: 80 },
  { x: -226, y: 2, z: -80 },
  { x: -226, y: 2, z: 80 },
  { x: -416, y: 2, z: -80 },
  { x: -416, y: 2, z: 80 },
  { x: -606, y: 2, z: 0 },
];
