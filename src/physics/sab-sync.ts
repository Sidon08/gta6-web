import {
  ECS_LIMITS,
  TRANSFORM_SAB_LAYOUT,
  WHEEL_SAB_LAYOUT,
  WORLD_BOUNDS,
  calculateTransformSABByteLength,
  calculateWheelSABByteLength,
} from '../core/contracts/index.js';
import { clamp } from './math-utils.js';

export const HEIGHT_WATER_GRID_SIZE = 512;
export const HEIGHT_WATER_TEXEL_METERS = WORLD_BOUNDS.SIZE_METERS / HEIGHT_WATER_GRID_SIZE; // 3m

/**
 * Manages double-buffered TransformStateSAB & WheelStateSAB writes according to
 * TRANSFORM_SAB_LAYOUT and WHEEL_SAB_LAYOUT in src/core/contracts/ecs.ts.
 * Falls back cleanly to non-shared ArrayBuffer when SharedArrayBuffer is unavailable.
 */
export class PhysicsSABBufferPair {
  readonly transformBuffer: SharedArrayBuffer | ArrayBuffer;
  readonly wheelBuffer: SharedArrayBuffer | ArrayBuffer;
  readonly isShared: boolean;
  readonly maxEntities: number;
  readonly maxVehicles: number;

  private readonly transformHeader: Int32Array;
  private readonly transformSlot0: Float32Array;
  private readonly transformSlot1: Float32Array;
  private readonly wheelHeader: Int32Array;
  private readonly wheelData: Float32Array;
  private readonly slotFloatCount: number;

  constructor(
    transformSAB: SharedArrayBuffer | null,
    wheelSAB: SharedArrayBuffer | null,
    maxEntities: number = ECS_LIMITS.MAX_ENTITIES,
    maxVehicles: number = ECS_LIMITS.MAX_VEHICLES
  ) {
    this.maxEntities = maxEntities;
    this.maxVehicles = maxVehicles;
    this.slotFloatCount = maxEntities * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;

    const transformBytes = calculateTransformSABByteLength(maxEntities);
    const wheelBytes = calculateWheelSABByteLength(maxVehicles, ECS_LIMITS.MAX_WHEELS_PER_VEHICLE);

    const canUseSAB = typeof SharedArrayBuffer !== 'undefined';
    if (transformSAB !== null && wheelSAB !== null) {
      this.transformBuffer = transformSAB;
      this.wheelBuffer = wheelSAB;
      this.isShared = true;
    } else if (canUseSAB) {
      this.transformBuffer = transformSAB ?? new SharedArrayBuffer(transformBytes);
      this.wheelBuffer = wheelSAB ?? new SharedArrayBuffer(wheelBytes);
      this.isShared = true;
    } else {
      this.transformBuffer = new ArrayBuffer(transformBytes);
      this.wheelBuffer = new ArrayBuffer(wheelBytes);
      this.isShared = false;
    }

    this.transformHeader = new Int32Array(
      this.transformBuffer,
      0,
      TRANSFORM_SAB_LAYOUT.HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT
    );
    const slotBytes = this.slotFloatCount * Float32Array.BYTES_PER_ELEMENT;
    this.transformSlot0 = new Float32Array(
      this.transformBuffer,
      TRANSFORM_SAB_LAYOUT.HEADER_BYTES,
      this.slotFloatCount
    );
    this.transformSlot1 = new Float32Array(
      this.transformBuffer,
      TRANSFORM_SAB_LAYOUT.HEADER_BYTES + slotBytes,
      this.slotFloatCount
    );

    this.wheelHeader = new Int32Array(
      this.wheelBuffer,
      0,
      WHEEL_SAB_LAYOUT.HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT
    );
    const wheelFloatCount =
      maxVehicles * ECS_LIMITS.MAX_WHEELS_PER_VEHICLE * WHEEL_SAB_LAYOUT.STRIDE_FLOATS;
    this.wheelData = new Float32Array(
      this.wheelBuffer,
      WHEEL_SAB_LAYOUT.HEADER_BYTES,
      wheelFloatCount
    );

    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32, 1);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32, 0);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32, 0);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32, 0);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32, 0);
  }

  private storeHeader(index: number, value: number): void {
    if (this.isShared && typeof Atomics !== 'undefined') {
      Atomics.store(this.transformHeader, index, value);
    } else {
      this.transformHeader[index] = value;
    }
  }

  private loadHeader(index: number): number {
    if (this.isShared && typeof Atomics !== 'undefined') {
      return Atomics.load(this.transformHeader, index);
    }
    return this.transformHeader[index] ?? 0;
  }

  beginStep(): Float32Array {
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32, 1);
    const readSlot = this.loadHeader(TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32);
    const writeSlot = readSlot === 0 ? 1 : 0;
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32, writeSlot);
    return writeSlot === 0 ? this.transformSlot0 : this.transformSlot1;
  }

  writeEntityTransform(
    slotBuffer: Float32Array,
    entitySlot: number,
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    if (entitySlot < 0 || entitySlot >= this.maxEntities) return;
    const base = entitySlot * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_PX] = px;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_PY] = py;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_PZ] = pz;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_QX] = qx;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_QY] = qy;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_QZ] = qz;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_QW] = qw;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_VX] = vx;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_VY] = vy;
    slotBuffer[base + TRANSFORM_SAB_LAYOUT.OFFSET_VZ] = vz;
  }

  writeWheelTransform(
    vehicleSlot: number,
    wheelIndex: number,
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    compression: number
  ): void {
    if (
      vehicleSlot < 0 ||
      vehicleSlot >= this.maxVehicles ||
      wheelIndex < 0 ||
      wheelIndex >= ECS_LIMITS.MAX_WHEELS_PER_VEHICLE
    ) {
      return;
    }
    const base =
      (vehicleSlot * ECS_LIMITS.MAX_WHEELS_PER_VEHICLE + wheelIndex) *
      WHEEL_SAB_LAYOUT.STRIDE_FLOATS;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_PX] = px;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_PY] = py;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_PZ] = pz;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_QX] = qx;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_QY] = qy;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_QZ] = qz;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_QW] = qw;
    this.wheelData[base + WHEEL_SAB_LAYOUT.OFFSET_COMPRESSION] = compression;
  }

  commitStep(activeCount: number, tick: number): void {
    const writeSlot = this.loadHeader(TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32, activeCount);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32, tick);
    if (this.isShared && typeof Atomics !== 'undefined') {
      Atomics.store(this.wheelHeader, 0, tick);
    } else {
      this.wheelHeader[0] = tick;
    }
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32, writeSlot);
    this.storeHeader(TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32, 0);
  }

  applyFallbackStepBuffers(
    transformSnapshot: Float32Array,
    activeCount: number,
    wheelSnapshot: Float32Array,
    tick: number
  ): void {
    const target = this.beginStep();
    const copyLen = Math.min(target.length, transformSnapshot.length);
    target.set(transformSnapshot.subarray(0, copyLen));
    const wheelLen = Math.min(this.wheelData.length, wheelSnapshot.length);
    this.wheelData.set(wheelSnapshot.subarray(0, wheelLen));
    this.commitStep(activeCount, tick);
  }

  getActiveReadBuffer(): Float32Array {
    const readSlot = this.loadHeader(TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32);
    return readSlot === 0 ? this.transformSlot0 : this.transformSlot1;
  }

  getWheelDataView(): Float32Array {
    return this.wheelData;
  }

  getTick(): number {
    return this.loadHeader(TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32);
  }
}

/**
 * Reads ground height and water depth from WorldHeightWaterSAB (512x512 over 1536m x 1536m)
 * or uses explicit callbacks / procedural Ocean Beach shoreline defaults when unpopulated.
 */
export class HeightWaterLookup {
  private heights: Float32Array | null;
  private waterDepths: Float32Array | null;
  private readonly getGroundCallback: ((x: number, z: number) => number) | undefined;
  private readonly getWaterCallback: ((x: number, z: number) => number) | undefined;

  constructor(
    heightWaterSAB: SharedArrayBuffer | null,
    getGroundHeightAt?: (x: number, z: number) => number,
    getWaterDepthAt?: (x: number, z: number) => number
  ) {
    this.getGroundCallback = getGroundHeightAt;
    this.getWaterCallback = getWaterDepthAt;
    this.heights = null;
    this.waterDepths = null;
    this.setHeightWaterSAB(heightWaterSAB);
  }

  setHeightWaterSAB(heightWaterSAB: SharedArrayBuffer | null): void {
    const cells = HEIGHT_WATER_GRID_SIZE * HEIGHT_WATER_GRID_SIZE;
    const expectedMinBytes = cells * Float32Array.BYTES_PER_ELEMENT * 2;
    if (heightWaterSAB !== null && heightWaterSAB.byteLength >= expectedMinBytes) {
      this.heights = new Float32Array(heightWaterSAB, 0, cells);
      this.waterDepths = new Float32Array(
        heightWaterSAB,
        cells * Float32Array.BYTES_PER_ELEMENT,
        cells
      );
    } else {
      this.heights = null;
      this.waterDepths = null;
    }
  }

  private worldToGridIndex(worldX: number, worldZ: number): number {
    const u = clamp(
      (worldX + WORLD_BOUNDS.HALF_SIZE_METERS) / WORLD_BOUNDS.SIZE_METERS,
      0,
      0.999999
    );
    const v = clamp(
      (worldZ + WORLD_BOUNDS.HALF_SIZE_METERS) / WORLD_BOUNDS.SIZE_METERS,
      0,
      0.999999
    );
    const gx = Math.floor(u * HEIGHT_WATER_GRID_SIZE);
    const gz = Math.floor(v * HEIGHT_WATER_GRID_SIZE);
    return gz * HEIGHT_WATER_GRID_SIZE + gx;
  }

  getGroundHeight(worldX: number, worldZ: number): number {
    if (this.getGroundCallback !== undefined) {
      return this.getGroundCallback(worldX, worldZ);
    }
    if (this.heights !== null) {
      const idx = this.worldToGridIndex(worldX, worldZ);
      return this.heights[idx] ?? 2.0;
    }
    // Vice City fallback terrain matching src/world/terrain.ts
    if (worldX < -140) {
      return 2.0;
    }
    if (worldX <= 60) {
      if (Math.abs(worldZ) <= 18) {
        return 2.0 + Math.sin(((worldX + 140) / 200) * Math.PI) * 6.5;
      }
      return -4.0;
    }
    if (worldX <= WORLD_BOUNDS.OCEAN_SHORELINE_X) {
      return 2.0;
    }
    const distOffshore = worldX - WORLD_BOUNDS.OCEAN_SHORELINE_X;
    return Math.max(-18, 2.0 - distOffshore * 0.08);
  }

  getWaterDepth(worldX: number, worldZ: number, simTimeSec: number): number {
    if (this.getWaterCallback !== undefined) {
      return this.getWaterCallback(worldX, worldZ);
    }
    if (this.waterDepths !== null) {
      const idx = this.worldToGridIndex(worldX, worldZ);
      return this.waterDepths[idx] ?? 0;
    }
    if (worldX >= -140 && worldX <= 60 && Math.abs(worldZ) > 18) {
      return 4.0;
    }
    if (worldX > WORLD_BOUNDS.OCEAN_SHORELINE_X) {
      const distOffshore = worldX - WORLD_BOUNDS.OCEAN_SHORELINE_X;
      const groundY = Math.max(-18, 2.0 - distOffshore * 0.08);
      if (groundY >= 0) return 0;
      const waveHeight =
        0.18 * Math.sin(worldX * 0.12 + simTimeSec * 1.4) +
        0.1 * Math.cos(worldZ * 0.16 - simTimeSec * 1.1);
      return Math.max(0, -groundY + waveHeight);
    }
    return 0;
  }
}
