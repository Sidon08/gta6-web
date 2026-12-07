import type {
  ICommandRingBuffer,
  RingCommandRecord,
  RingCommandTypeCode,
} from '../contracts/ecs.js';
import type { EntityId } from '../contracts/types.js';
import {
  COMMAND_RING_LAYOUT,
  calculateCommandRingSABByteLength,
  createSharedOrFallbackBuffer,
  isSharedArrayBufferSupported,
} from './sab-layout.js';

export interface MutableRingCommandRecord {
  type: RingCommandTypeCode;
  entityId: EntityId;
  arg0: number;
  arg1: number;
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
}

export interface CommandRingOptions {
  readonly capacity?: number;
  readonly sharedBuffer?: SharedArrayBuffer;
  readonly byteOffset?: number;
  readonly preferSharedMemory?: boolean;
  readonly postMessagePort?: MessagePort;
}

export function createMutableRingRecord(): MutableRingCommandRecord {
  return {
    type: 0,
    entityId: 0 as EntityId,
    arg0: 0,
    arg1: 0,
    f0: 0,
    f1: 0,
    f2: 0,
    f3: 0,
    f4: 0,
    f5: 0,
  };
}

/**
 * Lock-free Single-Producer Single-Consumer Ring Buffer backed by SharedArrayBuffer + Atomics,
 * with automatic in-memory ArrayBuffer + optional MessagePort fallback when SharedArrayBuffer is unavailable.
 */
export class CommandRingBuffer implements ICommandRingBuffer {
  public readonly capacity: number;
  public readonly isSharedMemory: boolean;
  public readonly sharedBuffer: SharedArrayBuffer | null;

  private readonly twoCapacity: number;
  private readonly headerI32: Int32Array;
  private readonly slotsI32: Int32Array;
  private readonly slotsF32: Float32Array;
  private readonly port: MessagePort | null;

  public constructor(options: CommandRingOptions = {}) {
    const capacity = options.capacity ?? 1024;
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`CommandRingBuffer capacity must be a positive integer, got ${capacity}`);
    }
    this.capacity = capacity;
    this.twoCapacity = capacity * 2;
    this.port = options.postMessagePort ?? null;

    const requiredBytes = calculateCommandRingSABByteLength(capacity);
    const byteOffset = options.byteOffset ?? 0;

    let rawBuffer: ArrayBufferLike;
    if (options.sharedBuffer) {
      if (options.sharedBuffer.byteLength - byteOffset < requiredBytes) {
        throw new RangeError(
          `SharedArrayBuffer slice too small: available ${options.sharedBuffer.byteLength - byteOffset}, need ${requiredBytes}`
        );
      }
      rawBuffer = options.sharedBuffer;
      this.sharedBuffer = options.sharedBuffer;
      this.isSharedMemory = isSharedArrayBufferSupported();
    } else {
      const preferShared = options.preferSharedMemory ?? true;
      const alloc = createSharedOrFallbackBuffer(requiredBytes, preferShared);
      rawBuffer = alloc.buffer;
      this.sharedBuffer = alloc.shared;
      this.isSharedMemory = alloc.shared !== null;
    }

    this.headerI32 = new Int32Array(
      rawBuffer,
      byteOffset,
      COMMAND_RING_LAYOUT.HEADER_BYTES / Int32Array.BYTES_PER_ELEMENT
    );
    const slotsByteLength = capacity * COMMAND_RING_LAYOUT.SLOT_BYTES;
    const slotsByteOffset = byteOffset + COMMAND_RING_LAYOUT.HEADER_BYTES;
    this.slotsI32 = new Int32Array(
      rawBuffer,
      slotsByteOffset,
      slotsByteLength / Int32Array.BYTES_PER_ELEMENT
    );
    this.slotsF32 = new Float32Array(
      rawBuffer,
      slotsByteOffset,
      slotsByteLength / Float32Array.BYTES_PER_ELEMENT
    );
  }

  public push(record: RingCommandRecord): boolean {
    const head = this.loadHead();
    const tail = this.loadTail();
    const used = (head - tail + this.twoCapacity) % this.twoCapacity;
    if (used >= this.capacity) {
      return false;
    }

    const slot = head % this.capacity;
    const base = slot * COMMAND_RING_LAYOUT.SLOT_STRIDE_I32;

    this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_TYPE_I32] = record.type;
    this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ENTITY_ID_I32] = record.entityId;
    this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ARG0_I32] = record.arg0;
    this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ARG1_I32] = record.arg1;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F0_F32] = record.f0;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F1_F32] = record.f1;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F2_F32] = record.f2;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F3_F32] = record.f3;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F4_F32] = record.f4;
    this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F5_F32] = record.f5;

    const nextHead = (head + 1) % this.twoCapacity;
    this.storeHead(nextHead);

    if (!this.isSharedMemory && this.port !== null) {
      this.port.postMessage(record);
    }

    return true;
  }

  public pop(out: MutableRingCommandRecord): boolean {
    const tail = this.loadTail();
    const head = this.loadHead();
    if (head === tail) {
      return false;
    }

    const slot = tail % this.capacity;
    const base = slot * COMMAND_RING_LAYOUT.SLOT_STRIDE_I32;

    out.type = (this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_TYPE_I32] ??
      0) as RingCommandTypeCode;
    out.entityId = (this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ENTITY_ID_I32] ?? 0) as EntityId;
    out.arg0 = this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ARG0_I32] ?? 0;
    out.arg1 = this.slotsI32[base + COMMAND_RING_LAYOUT.OFFSET_ARG1_I32] ?? 0;
    out.f0 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F0_F32] ?? 0;
    out.f1 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F1_F32] ?? 0;
    out.f2 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F2_F32] ?? 0;
    out.f3 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F3_F32] ?? 0;
    out.f4 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F4_F32] ?? 0;
    out.f5 = this.slotsF32[base + COMMAND_RING_LAYOUT.OFFSET_F5_F32] ?? 0;

    const nextTail = (tail + 1) % this.twoCapacity;
    this.storeTail(nextTail);
    return true;
  }

  public availableToRead(): number {
    const head = this.loadHead();
    const tail = this.loadTail();
    return (head - tail + this.twoCapacity) % this.twoCapacity;
  }

  public clear(): void {
    this.storeHead(0);
    this.storeTail(0);
  }

  private loadHead(): number {
    return this.isSharedMemory
      ? Atomics.load(this.headerI32, COMMAND_RING_LAYOUT.HEAD_I32)
      : (this.headerI32[COMMAND_RING_LAYOUT.HEAD_I32] ?? 0);
  }

  private loadTail(): number {
    return this.isSharedMemory
      ? Atomics.load(this.headerI32, COMMAND_RING_LAYOUT.TAIL_I32)
      : (this.headerI32[COMMAND_RING_LAYOUT.TAIL_I32] ?? 0);
  }

  private storeHead(val: number): void {
    if (this.isSharedMemory) {
      Atomics.store(this.headerI32, COMMAND_RING_LAYOUT.HEAD_I32, val);
    } else {
      this.headerI32[COMMAND_RING_LAYOUT.HEAD_I32] = val;
    }
  }

  private storeTail(val: number): void {
    if (this.isSharedMemory) {
      Atomics.store(this.headerI32, COMMAND_RING_LAYOUT.TAIL_I32, val);
    } else {
      this.headerI32[COMMAND_RING_LAYOUT.TAIL_I32] = val;
    }
  }
}
