/**
 * Deterministic 1536m x 1536m Leonida / Vice City terrain, road layout,
 * Atlantic Ocean & Biscayne Bay bathymetry, Causeway Bridge elevation,
 * and 512x512 SharedArrayBuffer (heightWaterSAB) O(1) grid synthesis.
 */

import { WORLD_BOUNDS } from '../core/contracts/index.js';
import type { DistrictId } from '../core/contracts/index.js';

export const SurfaceFlag = {
  NONE: 0,
  ASPHALT: 1 << 0,
  SAND: 1 << 1,
  SIDEWALK: 1 << 2,
  WATER: 1 << 3,
  BRIDGE: 1 << 4,
  INTERIOR: 1 << 5,
  GRASS: 1 << 6,
} as const;

export const HEIGHT_WATER_GRID = {
  RESOLUTION: 512,
  CELL_SIZE_METERS: WORLD_BOUNDS.SIZE_METERS / 512, // 3.0m per texel
  CELL_COUNT: 512 * 512,
  HEIGHT_OFFSET_BYTES: 0,
  WATER_DEPTH_OFFSET_BYTES: 512 * 512 * Float32Array.BYTES_PER_ELEMENT,
  SURFACE_FLAGS_OFFSET_BYTES: 512 * 512 * Float32Array.BYTES_PER_ELEMENT * 2,
  TOTAL_BYTES:
    512 * 512 * Float32Array.BYTES_PER_ELEMENT * 2 + 512 * 512 * Uint8Array.BYTES_PER_ELEMENT,
} as const;

/** Road corridor centers (meters) shared between meshing and surface flags. */
export const VICE_ROAD_LAYOUT = {
  OCEAN_DRIVE_X: 262,
  WEST_STRIP_X: 122,
  DOWNTOWN_AVE_A_X: -240,
  DOWNTOWN_AVE_B_X: -430,
  DOWNTOWN_AVE_C_X: -620,
  CAUSEWAY_Z: 0,
  CROSS_STREETS_Z: [-576, -384, -192, 0, 192, 384, 576] as readonly number[],
  MAIN_ROAD_HALF_WIDTH: 12,
  SIDE_ROAD_HALF_WIDTH: 9,
  SIDEWALK_EXTRA_WIDTH: 5,
  CAUSEWAY_HALF_WIDTH: 18,
} as const;

export const SEA_LEVEL_Y = 0.0;
export const LAND_ELEVATION_Y = 2.0;
export const SIDEWALK_STEP_Y = 0.16;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic 2D hash-based value noise for subtle natural beach/seabed undulation. */
export function hash2D(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Classifies world coordinates into one of the 5 Vice City vertical slice districts:
 * - X < -140: downtown_island
 * - X in [-140, 60]: causeway_bridge (Causeway & Biscayne Bay)
 * - X in (60, 340]: vice_strip (Ocean Drive & Art Deco strip)
 * - X in (340, 420]: ocean_beach (Beachfront & shoreline surf)
 * - X > 420: atlantic_ocean (Open Atlantic Ocean)
 */
export function computeDistrictAt(worldX: number, _worldZ: number): DistrictId {
  if (worldX < -140) {
    return 'downtown_island';
  }
  if (worldX <= 60) {
    return 'causeway_bridge';
  }
  if (worldX <= WORLD_BOUNDS.OCEAN_SHORELINE_X) {
    return 'vice_strip';
  }
  if (worldX <= 420) {
    return 'ocean_beach';
  }
  return 'atlantic_ocean';
}

export function isOnBridgeDeck(worldX: number, worldZ: number): boolean {
  return (
    worldX >= -140 &&
    worldX <= 60 &&
    Math.abs(worldZ - VICE_ROAD_LAYOUT.CAUSEWAY_Z) <= VICE_ROAD_LAYOUT.CAUSEWAY_HALF_WIDTH
  );
}

/** Smooth arched elevation of the Causeway Bridge spanning X in [-140, 60]. */
export function computeCausewayDeckHeight(worldX: number): number {
  const t = clamp((worldX + 140) / 200, 0, 1);
  const arch = Math.sin(t * Math.PI);
  return LAND_ELEVATION_Y + arch * 6.5; // 2.0m at abutments, 8.5m peak clearance for boats
}

function isOnRoadCorridor(worldX: number, worldZ: number): { road: boolean; sidewalk: boolean } {
  // North-South Avenues
  const nsRoads = [
    { x: VICE_ROAD_LAYOUT.OCEAN_DRIVE_X, hw: VICE_ROAD_LAYOUT.MAIN_ROAD_HALF_WIDTH },
    { x: VICE_ROAD_LAYOUT.WEST_STRIP_X, hw: VICE_ROAD_LAYOUT.MAIN_ROAD_HALF_WIDTH },
    { x: VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X, hw: VICE_ROAD_LAYOUT.MAIN_ROAD_HALF_WIDTH },
    { x: VICE_ROAD_LAYOUT.DOWNTOWN_AVE_B_X, hw: VICE_ROAD_LAYOUT.SIDE_ROAD_HALF_WIDTH },
    { x: VICE_ROAD_LAYOUT.DOWNTOWN_AVE_C_X, hw: VICE_ROAD_LAYOUT.SIDE_ROAD_HALF_WIDTH },
  ];

  for (const r of nsRoads) {
    const dist = Math.abs(worldX - r.x);
    if (dist <= r.hw) {
      return { road: true, sidewalk: false };
    }
    if (dist <= r.hw + VICE_ROAD_LAYOUT.SIDEWALK_EXTRA_WIDTH) {
      return { road: false, sidewalk: true };
    }
  }

  // East-West Cross Streets (on land sectors: Downtown X < -140 or Vice Strip X in [60, 290])
  if (worldX < -140 || (worldX >= 60 && worldX <= 290)) {
    for (const cz of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
      const dist = Math.abs(worldZ - cz);
      const hw = cz === 0 ? VICE_ROAD_LAYOUT.MAIN_ROAD_HALF_WIDTH : VICE_ROAD_LAYOUT.SIDE_ROAD_HALF_WIDTH;
      if (dist <= hw) {
        return { road: true, sidewalk: false };
      }
      if (dist <= hw + VICE_ROAD_LAYOUT.SIDEWALK_EXTRA_WIDTH) {
        return { road: false, sidewalk: true };
      }
    }
  }

  return { road: false, sidewalk: false };
}

export interface TerrainSample {
  readonly height: number;
  readonly waterDepth: number;
  readonly surfaceFlags: number;
  readonly district: DistrictId;
}

/** Computes exact terrain/road/bridge elevation, water depth, and surface bitmask at (worldX, worldZ). */
export function sampleTerrainAt(worldX: number, worldZ: number): TerrainSample {
  const district = computeDistrictAt(worldX, worldZ);

  // 1. Causeway Bridge & Biscayne Bay (X in [-140, 60])
  if (worldX >= -140 && worldX <= 60) {
    if (isOnBridgeDeck(worldX, worldZ)) {
      const bridgeY = computeCausewayDeckHeight(worldX);
      const isSidewalk = Math.abs(worldZ) > 13.5;
      return {
        height: bridgeY + (isSidewalk ? SIDEWALK_STEP_Y : 0),
        waterDepth: 0,
        surfaceFlags: SurfaceFlag.BRIDGE | (isSidewalk ? SurfaceFlag.SIDEWALK : SurfaceFlag.ASPHALT),
        district,
      };
    }
    // Biscayne Bay water channel
    const bayNoise = (valueNoise2D(worldX * 0.03, worldZ * 0.03) - 0.5) * 1.4;
    const bayFloor = -5.5 + bayNoise;
    return {
      height: bayFloor,
      waterDepth: Math.max(0, SEA_LEVEL_Y - bayFloor),
      surfaceFlags: SurfaceFlag.WATER | SurfaceFlag.SAND,
      district,
    };
  }

  // 2. Atlantic Ocean & Beachfront (X > 295)
  if (worldX > 295) {
    const duneNoise = (valueNoise2D(worldX * 0.04, worldZ * 0.04) - 0.5) * 0.35;
    if (worldX <= WORLD_BOUNDS.OCEAN_SHORELINE_X) {
      // Sandy beach & boardwalk sloping down from 2.0m at X=295 to 0.0m at X=340
      const t = smoothstep(295, WORLD_BOUNDS.OCEAN_SHORELINE_X, worldX);
      const isBoardwalk = worldX <= 303;
      const groundY = isBoardwalk
        ? LAND_ELEVATION_Y + SIDEWALK_STEP_Y
        : LAND_ELEVATION_Y * (1 - t) + duneNoise * (1 - t * 0.5);
      return {
        height: groundY,
        waterDepth: groundY < SEA_LEVEL_Y ? SEA_LEVEL_Y - groundY : 0,
        surfaceFlags: isBoardwalk ? SurfaceFlag.SIDEWALK : SurfaceFlag.SAND,
        district,
      };
    }

    // X > 340: surf shallows -> deep Atlantic Ocean
    const surfT = smoothstep(WORLD_BOUNDS.OCEAN_SHORELINE_X, 460, worldX);
    const deepT = smoothstep(460, 768, worldX);
    const seabedY = -surfT * 4.5 - deepT * 9.5 + duneNoise * 0.6;
    return {
      height: seabedY,
      waterDepth: Math.max(0.05, SEA_LEVEL_Y - seabedY),
      surfaceFlags: SurfaceFlag.WATER | SurfaceFlag.SAND,
      district,
    };
  }

  // 3. Urban Land Plateaus (Downtown Island X < -140 or Vice Strip X in [60, 295])
  const roadInfo = isOnRoadCorridor(worldX, worldZ);
  let height = LAND_ELEVATION_Y;
  let surfaceFlags: number = SurfaceFlag.GRASS;

  if (roadInfo.road) {
    surfaceFlags = SurfaceFlag.ASPHALT;
  } else if (roadInfo.sidewalk) {
    height += SIDEWALK_STEP_Y;
    surfaceFlags = SurfaceFlag.SIDEWALK;
  } else {
    // City block foundation pad
    height += SIDEWALK_STEP_Y * 0.5;
    surfaceFlags = SurfaceFlag.SIDEWALK;
  }

  return {
    height,
    waterDepth: 0,
    surfaceFlags,
    district,
  };
}

export interface HeightWaterGridViews {
  readonly buffer: ArrayBufferLike;
  readonly heights: Float32Array;
  readonly waterDepths: Float32Array;
  readonly surfaceFlags: Uint8Array;
  readonly isShared: boolean;
}

/** Allocates SharedArrayBuffer (or ArrayBuffer fallback when SAB is unavailable) for 512x512 world queries. */
export function createHeightWaterGridBuffer(): HeightWaterGridViews {
  const canUseSAB = typeof SharedArrayBuffer !== 'undefined';
  const buffer: ArrayBufferLike = canUseSAB
    ? new SharedArrayBuffer(HEIGHT_WATER_GRID.TOTAL_BYTES)
    : new ArrayBuffer(HEIGHT_WATER_GRID.TOTAL_BYTES);

  return createHeightWaterGridViews(buffer);
}

export function createHeightWaterGridViews(buffer: ArrayBufferLike): HeightWaterGridViews {
  const res = HEIGHT_WATER_GRID.CELL_COUNT;
  const heights = new Float32Array(buffer, HEIGHT_WATER_GRID.HEIGHT_OFFSET_BYTES, res);
  const waterDepths = new Float32Array(buffer, HEIGHT_WATER_GRID.WATER_DEPTH_OFFSET_BYTES, res);
  const surfaceFlags = new Uint8Array(buffer, HEIGHT_WATER_GRID.SURFACE_FLAGS_OFFSET_BYTES, res);
  const isShared = typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer;

  return { buffer, heights, waterDepths, surfaceFlags, isShared };
}

/** Populates the entire 512x512 heightWaterSAB deterministically (~262k cells, < 25ms). */
export function populateHeightWaterGrid(views: HeightWaterGridViews): void {
  const res = HEIGHT_WATER_GRID.RESOLUTION;
  const half = WORLD_BOUNDS.HALF_SIZE_METERS;
  const cell = HEIGHT_WATER_GRID.CELL_SIZE_METERS;

  for (let gz = 0; gz < res; gz++) {
    const worldZ = -half + (gz + 0.5) * cell;
    const rowOffset = gz * res;
    for (let gx = 0; gx < res; gx++) {
      const worldX = -half + (gx + 0.5) * cell;
      const sample = sampleTerrainAt(worldX, worldZ);
      const idx = rowOffset + gx;
      views.heights[idx] = sample.height;
      views.waterDepths[idx] = sample.waterDepth;
      views.surfaceFlags[idx] = sample.surfaceFlags;
    }
  }
}

/** O(1) bilinear-interpolated lookup into the 512x512 height grid. */
export function lookupGridHeight(views: HeightWaterGridViews, worldX: number, worldZ: number): number {
  const res = HEIGHT_WATER_GRID.RESOLUTION;
  const half = WORLD_BOUNDS.HALF_SIZE_METERS;
  const invCell = 1 / HEIGHT_WATER_GRID.CELL_SIZE_METERS;

  const fx = clamp((worldX + half) * invCell - 0.5, 0, res - 1.001);
  const fz = clamp((worldZ + half) * invCell - 0.5, 0, res - 1.001);

  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(x0 + 1, res - 1);
  const z1 = Math.min(z0 + 1, res - 1);

  const tx = fx - x0;
  const tz = fz - z0;

  const h00 = views.heights[z0 * res + x0] ?? 0;
  const h10 = views.heights[z0 * res + x1] ?? 0;
  const h01 = views.heights[z1 * res + x0] ?? 0;
  const h11 = views.heights[z1 * res + x1] ?? 0;

  const h0 = h00 + (h10 - h00) * tx;
  const h1 = h01 + (h11 - h01) * tx;
  return h0 + (h1 - h0) * tz;
}

/** O(1) bilinear-interpolated lookup into the 512x512 water depth grid. */
export function lookupGridWaterDepth(views: HeightWaterGridViews, worldX: number, worldZ: number): number {
  const res = HEIGHT_WATER_GRID.RESOLUTION;
  const half = WORLD_BOUNDS.HALF_SIZE_METERS;
  const invCell = 1 / HEIGHT_WATER_GRID.CELL_SIZE_METERS;

  const fx = clamp((worldX + half) * invCell - 0.5, 0, res - 1.001);
  const fz = clamp((worldZ + half) * invCell - 0.5, 0, res - 1.001);

  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(x0 + 1, res - 1);
  const z1 = Math.min(z0 + 1, res - 1);

  const tx = fx - x0;
  const tz = fz - z0;

  const d00 = views.waterDepths[z0 * res + x0] ?? 0;
  const d10 = views.waterDepths[z0 * res + x1] ?? 0;
  const d01 = views.waterDepths[z1 * res + x0] ?? 0;
  const d11 = views.waterDepths[z1 * res + x1] ?? 0;

  const d0 = d00 + (d10 - d00) * tx;
  const d1 = d01 + (d11 - d01) * tx;
  return d0 + (d1 - d0) * tz;
}
