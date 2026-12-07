import {
  ECS_LIMITS,
  TRANSFORM_SAB_LAYOUT,
  WHEEL_SAB_LAYOUT,
  calculateTransformSABByteLength,
  calculateWheelSABByteLength,
} from '../contracts/ecs.js';
import type { EntityId, Quat, Vec3 } from '../contracts/types.js';

export const COMMAND_RING_LAYOUT = {
  HEADER_BYTES: 128, // 64 bytes head cache line + 64 bytes tail cache line
  HEAD_I32: 0,
  TAIL_I32: 16, // 64 bytes / 4 = 16 Int32 offset (separate cache line)
  SLOT_BYTES: 64,
  SLOT_STRIDE_I32: 16, // 64 bytes / 4
  OFFSET_TYPE_I32: 0,
  OFFSET_ENTITY_ID_I32: 1,
  OFFSET_ARG0_I32: 2,
  OFFSET_ARG1_I32: 3,
  OFFSET_F0_F32: 4,
  OFFSET_F1_F32: 5,
  OFFSET_F2_F32: 6,
  OFFSET_F3_F32: 7,
  OFFSET_F4_F32: 8,
  OFFSET_F5_F32: 9,
} as const;

export function calculateCommandRingSABByteLength(capacity: number): number {
  return COMMAND_RING_LAYOUT.HEADER_BYTES + capacity * COMMAND_RING_LAYOUT.SLOT_BYTES;
}

export function isSharedArrayBufferSupported(): boolean {
  return typeof SharedArrayBuffer !== 'undefined';
}

export function createSharedOrFallbackBuffer(
  byteLength: number,
  preferShared = true
): { buffer: ArrayBufferLike; shared: SharedArrayBuffer | null } {
  if (preferShared && isSharedArrayBufferSupported()) {
    try {
      const sab = new SharedArrayBuffer(byteLength);
      return { buffer: sab, shared: sab };
    } catch {
      // Fall back to regular ArrayBuffer if SharedArrayBuffer allocation is restricted
    }
  }
  return { buffer: new ArrayBuffer(byteLength), shared: null };
}

export interface TransformSABView {
  readonly maxEntities: number;
  readonly sharedBuffer: SharedArrayBuffer | null;
  readonly headerI32: Int32Array;
  readonly slot0F32: Float32Array;
  readonly slot1F32: Float32Array;
  readonly isShared: boolean;
  getReadSlotIndex(): 0 | 1;
  getWriteSlotIndex(): 0 | 1;
  getPhysicsTick(): number;
  getActiveCount(): number;
  setActiveCount(count: number): void;
  setBusy(busy: boolean): void;
  isBusy(): boolean;
  writeTransformToSlot(
    slotIndex: 0 | 1,
    entityId: EntityId,
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    vx?: number,
    vy?: number,
    vz?: number
  ): void;
  writeTransformBothSlots(entityId: EntityId, position: Vec3, rotation: Quat): void;
  commitWriteSlot(): number;
  readInterpolated(
    entityId: EntityId,
    alpha: number,
    outPosition: { x: number; y: number; z: number },
    outRotation: { x: number; y: number; z: number; w: number }
  ): void;
  readVelocity(entityId: EntityId, outVelocity: { x: number; y: number; z: number }): void;
  reset(): void;
}

export function createTransformSABView(
  existingBuffer?: SharedArrayBuffer | ArrayBuffer,
  maxEntities: number = ECS_LIMITS.MAX_ENTITIES
): TransformSABView {
  const requiredBytes = calculateTransformSABByteLength(maxEntities);
  let rawBuffer: ArrayBufferLike;
  let sharedBuffer: SharedArrayBuffer | null = null;

  if (existingBuffer) {
    if (existingBuffer.byteLength < requiredBytes) {
      throw new RangeError(
        `TransformSAB buffer too small: got ${existingBuffer.byteLength}, need ${requiredBytes}`
      );
    }
    rawBuffer = existingBuffer;
    if (isSharedArrayBufferSupported() && existingBuffer instanceof SharedArrayBuffer) {
      sharedBuffer = existingBuffer;
    }
  } else {
    const alloc = createSharedOrFallbackBuffer(requiredBytes, true);
    rawBuffer = alloc.buffer;
    sharedBuffer = alloc.shared;
  }

  const slotFloats = maxEntities * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
  const slotBytes = slotFloats * Float32Array.BYTES_PER_ELEMENT;
  const headerI32 = new Int32Array(
    rawBuffer,
    0,
    TRANSFORM_SAB_LAYOUT.HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT
  );
  const slot0F32 = new Float32Array(rawBuffer, TRANSFORM_SAB_LAYOUT.HEADER_BYTES, slotFloats);
  const slot1F32 = new Float32Array(
    rawBuffer,
    TRANSFORM_SAB_LAYOUT.HEADER_BYTES + slotBytes,
    slotFloats
  );
  const isShared = sharedBuffer !== null;

  const initIdentityQuats = (): void => {
    const stride = TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
    const qwOff = TRANSFORM_SAB_LAYOUT.OFFSET_QW;
    for (let i = 0; i < maxEntities; i++) {
      const base = i * stride;
      slot0F32[base + qwOff] = 1;
      slot1F32[base + qwOff] = 1;
    }
  };

  if (!existingBuffer) {
    headerI32[TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32] = 1;
    headerI32[TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32] = 0;
    headerI32[TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32] = 0;
    headerI32[TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32] = 0;
    headerI32[TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32] = 0;
    initIdentityQuats();
  }

  const getReadSlotIndex = (): 0 | 1 => {
    const val = isShared
      ? Atomics.load(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32)
      : (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32] ?? 0);
    return val === 1 ? 1 : 0;
  };

  const getWriteSlotIndex = (): 0 | 1 => {
    const val = isShared
      ? Atomics.load(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32)
      : (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32] ?? 1);
    return val === 1 ? 1 : 0;
  };

  return {
    maxEntities,
    sharedBuffer,
    headerI32,
    slot0F32,
    slot1F32,
    isShared,
    getReadSlotIndex,
    getWriteSlotIndex,
    getPhysicsTick(): number {
      return isShared
        ? Atomics.load(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32)
        : (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32] ?? 0);
    },
    getActiveCount(): number {
      return isShared
        ? Atomics.load(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32)
        : (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32] ?? 0);
    },
    setActiveCount(count: number): void {
      if (isShared) {
        Atomics.store(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32, count);
      } else {
        headerI32[TRANSFORM_SAB_LAYOUT.HEADER_ACTIVE_COUNT_I32] = count;
      }
    },
    setBusy(busy: boolean): void {
      const val = busy ? 1 : 0;
      if (isShared) {
        Atomics.store(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32, val);
      } else {
        headerI32[TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32] = val;
      }
    },
    isBusy(): boolean {
      const val = isShared
        ? Atomics.load(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32)
        : (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_BUSY_I32] ?? 0);
      return val !== 0;
    },
    writeTransformToSlot(
      slotIndex: 0 | 1,
      entityId: EntityId,
      px: number,
      py: number,
      pz: number,
      qx: number,
      qy: number,
      qz: number,
      qw: number,
      vx = 0,
      vy = 0,
      vz = 0
    ): void {
      if (entityId < 0 || entityId >= maxEntities) return;
      const arr = slotIndex === 0 ? slot0F32 : slot1F32;
      const base = entityId * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PX] = px;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PY] = py;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PZ] = pz;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QX] = qx;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QY] = qy;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QZ] = qz;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QW] = qw;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VX] = vx;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VY] = vy;
      arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VZ] = vz;
    },
    writeTransformBothSlots(entityId: EntityId, position: Vec3, rotation: Quat): void {
      if (entityId < 0 || entityId >= maxEntities) return;
      const base = entityId * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
      for (let s = 0; s < 2; s++) {
        const arr = s === 0 ? slot0F32 : slot1F32;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PX] = position.x;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PY] = position.y;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PZ] = position.z;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QX] = rotation.x;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QY] = rotation.y;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QZ] = rotation.z;
        arr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QW] = rotation.w;
      }
    },
    commitWriteSlot(): number {
      const currentWrite = getWriteSlotIndex();
      const nextWrite: 0 | 1 = currentWrite === 0 ? 1 : 0;
      if (isShared) {
        Atomics.store(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32, currentWrite);
        Atomics.store(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32, nextWrite);
        return Atomics.add(headerI32, TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32, 1) + 1;
      }
      headerI32[TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32] = currentWrite;
      headerI32[TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32] = nextWrite;
      const nextTick = (headerI32[TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32] ?? 0) + 1;
      headerI32[TRANSFORM_SAB_LAYOUT.HEADER_TICK_I32] = nextTick;
      return nextTick;
    },
    readInterpolated(
      entityId: EntityId,
      alpha: number,
      outPosition: { x: number; y: number; z: number },
      outRotation: { x: number; y: number; z: number; w: number }
    ): void {
      const readIdx = getReadSlotIndex();
      const prevIdx: 0 | 1 = readIdx === 0 ? 1 : 0;
      const curr = readIdx === 0 ? slot0F32 : slot1F32;
      const prev = prevIdx === 0 ? slot0F32 : slot1F32;
      const base = entityId * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
      const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;

      const px0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_PX] ?? 0;
      const py0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_PY] ?? 0;
      const pz0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_PZ] ?? 0;
      const px1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PX] ?? 0;
      const py1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PY] ?? 0;
      const pz1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_PZ] ?? 0;

      outPosition.x = px0 + (px1 - px0) * t;
      outPosition.y = py0 + (py1 - py0) * t;
      outPosition.z = pz0 + (pz1 - pz0) * t;

      const qx0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_QX] ?? 0;
      const qy0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_QY] ?? 0;
      const qz0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_QZ] ?? 0;
      const qw0 = prev[base + TRANSFORM_SAB_LAYOUT.OFFSET_QW] ?? 1;

      let qx1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QX] ?? 0;
      let qy1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QY] ?? 0;
      let qz1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QZ] ?? 0;
      let qw1 = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_QW] ?? 1;

      let dot = qx0 * qx1 + qy0 * qy1 + qz0 * qz1 + qw0 * qw1;
      if (dot < 0) {
        dot = -dot;
        qx1 = -qx1;
        qy1 = -qy1;
        qz1 = -qz1;
        qw1 = -qw1;
      }

      let rx: number;
      let ry: number;
      let rz: number;
      let rw: number;

      if (dot > 0.9995) {
        rx = qx0 + (qx1 - qx0) * t;
        ry = qy0 + (qy1 - qy0) * t;
        rz = qz0 + (qz1 - qz0) * t;
        rw = qw0 + (qw1 - qw0) * t;
      } else {
        const clampedDot = dot > 1 ? 1 : dot;
        const theta0 = Math.acos(clampedDot);
        const sinTheta0 = Math.sin(theta0);
        const theta = theta0 * t;
        const sinTheta = Math.sin(theta);
        const s0 = Math.cos(theta) - (clampedDot * sinTheta) / sinTheta0;
        const s1 = sinTheta / sinTheta0;
        rx = s0 * qx0 + s1 * qx1;
        ry = s0 * qy0 + s1 * qy1;
        rz = s0 * qz0 + s1 * qz1;
        rw = s0 * qw0 + s1 * qw1;
      }

      const lenSq = rx * rx + ry * ry + rz * rz + rw * rw;
      if (lenSq > 1e-12) {
        const invLen = 1 / Math.sqrt(lenSq);
        outRotation.x = rx * invLen;
        outRotation.y = ry * invLen;
        outRotation.z = rz * invLen;
        outRotation.w = rw * invLen;
      } else {
        outRotation.x = 0;
        outRotation.y = 0;
        outRotation.z = 0;
        outRotation.w = 1;
      }
    },
    readVelocity(entityId: EntityId, outVelocity: { x: number; y: number; z: number }): void {
      if (entityId < 0 || entityId >= maxEntities) return;
      const readIdx = getReadSlotIndex();
      const curr = readIdx === 0 ? slot0F32 : slot1F32;
      const base = entityId * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS;
      outVelocity.x = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VX] ?? 0;
      outVelocity.y = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VY] ?? 0;
      outVelocity.z = curr[base + TRANSFORM_SAB_LAYOUT.OFFSET_VZ] ?? 0;
    },
    reset(): void {
      headerI32.fill(0);
      headerI32[TRANSFORM_SAB_LAYOUT.HEADER_WRITE_SLOT_I32] = 1;
      headerI32[TRANSFORM_SAB_LAYOUT.HEADER_READ_SLOT_I32] = 0;
      slot0F32.fill(0);
      slot1F32.fill(0);
      initIdentityQuats();
    },
  };
}

export interface WheelSABView {
  readonly maxVehicles: number;
  readonly wheelsPerVehicle: number;
  readonly sharedBuffer: SharedArrayBuffer | null;
  readonly headerI32: Int32Array;
  readonly wheelsF32: Float32Array;
  writeWheelState(
    vehicleSlot: number,
    wheelIndex: 0 | 1 | 2 | 3,
    px: number,
    py: number,
    pz: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    compression: number
  ): void;
  readWheelState(
    vehicleSlot: number,
    wheelIndex: 0 | 1 | 2 | 3,
    outPosition: { x: number; y: number; z: number },
    outRotation: { x: number; y: number; z: number; w: number }
  ): number;
  reset(): void;
}

export function createWheelSABView(
  existingBuffer?: SharedArrayBuffer | ArrayBuffer,
  maxVehicles: number = ECS_LIMITS.MAX_VEHICLES,
  wheelsPerVehicle: number = ECS_LIMITS.MAX_WHEELS_PER_VEHICLE
): WheelSABView {
  const requiredBytes = calculateWheelSABByteLength(maxVehicles, wheelsPerVehicle);
  let rawBuffer: ArrayBufferLike;
  let sharedBuffer: SharedArrayBuffer | null = null;

  if (existingBuffer) {
    if (existingBuffer.byteLength < requiredBytes) {
      throw new RangeError(
        `WheelSAB buffer too small: got ${existingBuffer.byteLength}, need ${requiredBytes}`
      );
    }
    rawBuffer = existingBuffer;
    if (isSharedArrayBufferSupported() && existingBuffer instanceof SharedArrayBuffer) {
      sharedBuffer = existingBuffer;
    }
  } else {
    const alloc = createSharedOrFallbackBuffer(requiredBytes, true);
    rawBuffer = alloc.buffer;
    sharedBuffer = alloc.shared;
  }

  const headerI32 = new Int32Array(
    rawBuffer,
    0,
    WHEEL_SAB_LAYOUT.HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT
  );
  const wheelFloats = maxVehicles * wheelsPerVehicle * WHEEL_SAB_LAYOUT.STRIDE_FLOATS;
  const wheelsF32 = new Float32Array(rawBuffer, WHEEL_SAB_LAYOUT.HEADER_BYTES, wheelFloats);

  const initIdentityQuats = (): void => {
    const totalWheels = maxVehicles * wheelsPerVehicle;
    for (let i = 0; i < totalWheels; i++) {
      wheelsF32[i * WHEEL_SAB_LAYOUT.STRIDE_FLOATS + WHEEL_SAB_LAYOUT.OFFSET_QW] = 1;
    }
  };

  if (!existingBuffer) {
    initIdentityQuats();
  }

  return {
    maxVehicles,
    wheelsPerVehicle,
    sharedBuffer,
    headerI32,
    wheelsF32,
    writeWheelState(
      vehicleSlot: number,
      wheelIndex: 0 | 1 | 2 | 3,
      px: number,
      py: number,
      pz: number,
      qx: number,
      qy: number,
      qz: number,
      qw: number,
      compression: number
    ): void {
      if (vehicleSlot < 0 || vehicleSlot >= maxVehicles || wheelIndex >= wheelsPerVehicle) return;
      const flatWheel = vehicleSlot * wheelsPerVehicle + wheelIndex;
      const base = flatWheel * WHEEL_SAB_LAYOUT.STRIDE_FLOATS;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PX] = px;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PY] = py;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PZ] = pz;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QX] = qx;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QY] = qy;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QZ] = qz;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QW] = qw;
      wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_COMPRESSION] = compression;
    },
    readWheelState(
      vehicleSlot: number,
      wheelIndex: 0 | 1 | 2 | 3,
      outPosition: { x: number; y: number; z: number },
      outRotation: { x: number; y: number; z: number; w: number }
    ): number {
      if (vehicleSlot < 0 || vehicleSlot >= maxVehicles || wheelIndex >= wheelsPerVehicle) {
        return 0;
      }
      const flatWheel = vehicleSlot * wheelsPerVehicle + wheelIndex;
      const base = flatWheel * WHEEL_SAB_LAYOUT.STRIDE_FLOATS;
      outPosition.x = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PX] ?? 0;
      outPosition.y = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PY] ?? 0;
      outPosition.z = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_PZ] ?? 0;
      outRotation.x = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QX] ?? 0;
      outRotation.y = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QY] ?? 0;
      outRotation.z = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QZ] ?? 0;
      outRotation.w = wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_QW] ?? 1;
      return wheelsF32[base + WHEEL_SAB_LAYOUT.OFFSET_COMPRESSION] ?? 0;
    },
    reset(): void {
      headerI32.fill(0);
      wheelsF32.fill(0);
      initIdentityQuats();
    },
  };
}
