import { describe, expect, it } from 'vitest';
import {
  ComponentFlags,
  ECS_LIMITS,
  RingCommandType,
  TRANSFORM_SAB_LAYOUT,
  WHEEL_SAB_LAYOUT,
  calculateTransformSABByteLength,
  calculateWheelSABByteLength,
} from '../core/contracts/index.js';
import type { EntityId } from '../core/contracts/index.js';
import {
  COMMAND_RING_LAYOUT,
  CommandRingBuffer,
  ECSWorld,
  EventBus,
  calculateCommandRingSABByteLength,
  createMutableRingRecord,
} from '../core/ecs/index.js';

describe('SAB Layout & Byte Lengths', () => {
  it('computes exact cache-line aligned TransformStateSAB and WheelStateSAB byte lengths', () => {
    const transformBytes = calculateTransformSABByteLength(ECS_LIMITS.MAX_ENTITIES);
    expect(transformBytes).toBe(
      TRANSFORM_SAB_LAYOUT.HEADER_BYTES +
        ECS_LIMITS.MAX_ENTITIES * TRANSFORM_SAB_LAYOUT.STRIDE_FLOATS * 4 * 2
    );
    expect(transformBytes).toBe(655_424);

    const wheelBytes = calculateWheelSABByteLength(
      ECS_LIMITS.MAX_VEHICLES,
      ECS_LIMITS.MAX_WHEELS_PER_VEHICLE
    );
    expect(wheelBytes).toBe(
      WHEEL_SAB_LAYOUT.HEADER_BYTES +
        ECS_LIMITS.MAX_VEHICLES *
          ECS_LIMITS.MAX_WHEELS_PER_VEHICLE *
          WHEEL_SAB_LAYOUT.STRIDE_FLOATS *
          4
    );
    expect(wheelBytes).toBe(32_832);

    const ringBytes = calculateCommandRingSABByteLength(1024);
    expect(ringBytes).toBe(
      COMMAND_RING_LAYOUT.HEADER_BYTES + 1024 * COMMAND_RING_LAYOUT.SLOT_BYTES
    );
  });
});

describe('CommandRingBuffer (Lock-free SPSC)', () => {
  it('pushes and pops records in FIFO order across SharedArrayBuffer', () => {
    const ring = new CommandRingBuffer({ capacity: 4, preferSharedMemory: true });
    expect(ring.capacity).toBe(4);
    expect(ring.isSharedMemory).toBe(typeof SharedArrayBuffer !== 'undefined');

    for (let i = 0; i < 4; i++) {
      const ok = ring.push({
        type: RingCommandType.SET_VEHICLE_INPUT,
        entityId: (10 + i) as EntityId,
        arg0: i,
        arg1: i * 2,
        f0: 0.5 + i,
        f1: -0.25,
        f2: 1.0,
        f3: 0,
        f4: 0,
        f5: 0,
      });
      expect(ok).toBe(true);
    }

    // Full ring rejects additional push
    expect(
      ring.push({
        type: RingCommandType.NOP,
        entityId: 99 as EntityId,
        arg0: 0,
        arg1: 0,
        f0: 0,
        f1: 0,
        f2: 0,
        f3: 0,
        f4: 0,
        f5: 0,
      })
    ).toBe(false);
    expect(ring.availableToRead()).toBe(4);

    const out = createMutableRingRecord();
    expect(ring.pop(out)).toBe(true);
    expect(out.type).toBe(RingCommandType.SET_VEHICLE_INPUT);
    expect(out.entityId).toBe(10);
    expect(out.f0).toBeCloseTo(0.5);

    expect(ring.pop(out)).toBe(true);
    expect(out.entityId).toBe(11);
    expect(ring.availableToRead()).toBe(2);

    // Wrap-around push & pop
    expect(
      ring.push({
        type: RingCommandType.APPLY_IMPULSE,
        entityId: 42 as EntityId,
        arg0: 7,
        arg1: 8,
        f0: 100,
        f1: 200,
        f2: 300,
        f3: 1,
        f4: 2,
        f5: 3,
      })
    ).toBe(true);
    expect(ring.availableToRead()).toBe(3);

    expect(ring.pop(out)).toBe(true);
    expect(out.entityId).toBe(12);
    expect(ring.pop(out)).toBe(true);
    expect(out.entityId).toBe(13);
    expect(ring.pop(out)).toBe(true);
    expect(out.type).toBe(RingCommandType.APPLY_IMPULSE);
    expect(out.entityId).toBe(42);
    expect(out.f2).toBeCloseTo(300);

    expect(ring.pop(out)).toBe(false);
    expect(ring.availableToRead()).toBe(0);
  });

  it('supports in-memory fallback when preferSharedMemory is false and shares state via SAB view', () => {
    const fallbackRing = new CommandRingBuffer({ capacity: 8, preferSharedMemory: false });
    expect(fallbackRing.isSharedMemory).toBe(false);
    expect(fallbackRing.sharedBuffer).toBeNull();

    expect(
      fallbackRing.push({
        type: RingCommandType.TELEPORT_ENTITY,
        entityId: 5 as EntityId,
        arg0: 1,
        arg1: 0,
        f0: 12,
        f1: 34,
        f2: 56,
        f3: 0,
        f4: 0,
        f5: 0,
      })
    ).toBe(true);

    const out = createMutableRingRecord();
    expect(fallbackRing.pop(out)).toBe(true);
    expect(out.f0).toBeCloseTo(12);
    expect(out.f1).toBeCloseTo(34);
    expect(out.f2).toBeCloseTo(56);
    fallbackRing.clear();
    expect(fallbackRing.availableToRead()).toBe(0);

    if (typeof SharedArrayBuffer !== 'undefined') {
      const producer = new CommandRingBuffer({ capacity: 8, preferSharedMemory: true });
      const consumer = new CommandRingBuffer({
        capacity: 8,
        sharedBuffer: producer.sharedBuffer!,
      });
      producer.push({
        type: RingCommandType.RAYCAST_REQUEST,
        entityId: 77 as EntityId,
        arg0: 3,
        arg1: 9,
        f0: 1,
        f1: 2,
        f2: 3,
        f3: 4,
        f4: 5,
        f5: 6,
      });
      expect(consumer.availableToRead()).toBe(1);
      expect(consumer.pop(out)).toBe(true);
      expect(out.entityId).toBe(77);
      expect(out.f5).toBeCloseTo(6);
    }
  });
});

describe('EventBus (Zero-Allocation)', () => {
  it('queues events, copies payloads safely, and dispatches on flush()', () => {
    const bus = new EventBus(16);
    const received: Array<{ level: number; x: number; searching: boolean }> = [];

    const unsub = bus.on('wanted:changed', (payload) => {
      received.push({
        level: payload.currentLevel,
        x: payload.lastKnownPosition.x,
        searching: payload.isSearching,
      });
    });

    const scratchPos = { x: 120, y: 2, z: -40 };
    bus.emit('wanted:changed', {
      previousLevel: 0,
      currentLevel: 3,
      isSearching: false,
      lastKnownPosition: scratchPos,
    });

    // Mutate caller object after emit to prove defensive copy
    scratchPos.x = 999;

    expect(received).toHaveLength(0);
    bus.flush();
    expect(received).toEqual([{ level: 3, x: 120, searching: false }]);

    unsub();
    bus.emit('wanted:changed', {
      previousLevel: 3,
      currentLevel: 4,
      isSearching: true,
      lastKnownPosition: { x: 10, y: 0, z: 10 },
    });
    bus.flush();
    expect(received).toHaveLength(1);
  });

  it('bounds memory on overflow and clears cleanly', () => {
    const bus = new EventBus(4);
    const loaded: string[] = [];
    bus.on('chunk:loaded', (p) => {
      loaded.push(p.chunkKey);
    });

    for (let i = 0; i < 6; i++) {
      bus.emit('chunk:loaded', {
        chunkKey: `chunk_${i}` as unknown as never,
        lod: 0,
      });
    }
    expect(bus.pendingCount).toBe(4);
    bus.flush();
    expect(loaded).toEqual(['chunk_2', 'chunk_3', 'chunk_4', 'chunk_5']);

    bus.emit('chunk:unloaded', { chunkKey: 'chunk_0' as unknown as never });
    bus.clear();
    expect(bus.pendingCount).toBe(0);
    bus.flush();
  });
});

describe('ECSWorld (bitECS + Double-Buffered TransformSAB)', () => {
  it('manages entity lifecycle, component bitmasks, and resets cleanly', () => {
    const world = new ECSWorld({ maxEntities: 64, maxVehicles: 8 });
    expect(world.maxEntities).toBe(64);
    expect(world.activeCount).toBe(0);

    const e1 = world.createEntity(ComponentFlags.TRANSFORM | ComponentFlags.VEHICLE);
    const e2 = world.createEntity(ComponentFlags.CHARACTER | ComponentFlags.PROTAGONIST);
    expect(world.activeCount).toBe(2);
    expect(world.hasComponent(e1, ComponentFlags.TRANSFORM)).toBe(true);
    expect(world.hasComponent(e1, ComponentFlags.VEHICLE)).toBe(true);
    expect(world.hasComponent(e1, ComponentFlags.POLICE_UNIT)).toBe(false);

    world.addComponent(e1, ComponentFlags.POLICE_UNIT);
    expect(world.hasComponent(e1, ComponentFlags.POLICE_UNIT)).toBe(true);
    world.removeComponent(e1, ComponentFlags.VEHICLE);
    expect(world.hasComponent(e1, ComponentFlags.VEHICLE)).toBe(false);

    world.destroyEntity(e1);
    world.destroyEntity(e1); // idempotent
    expect(world.activeCount).toBe(1);
    expect(world.hasComponent(e1, ComponentFlags.TRANSFORM)).toBe(false);

    const outPos = { x: 0, y: 0, z: 0 };
    const outRot = { x: 0, y: 0, z: 0, w: 1 };
    expect(world.getInterpolatedTransform(e1, 0.5, outPos, outRot)).toBe(false);
    expect(world.getInterpolatedTransform(e2, 0.5, outPos, outRot)).toBe(true);

    world.reset();
    expect(world.activeCount).toBe(0);
    expect(world.getInterpolatedTransform(e2, 0.5, outPos, outRot)).toBe(false);
  });

  it('interpolates position lerp and quaternion slerp across double-buffered SAB slots', () => {
    const world = new ECSWorld({ maxEntities: 32, maxVehicles: 4 });
    const e = world.createEntity(ComponentFlags.TRANSFORM | ComponentFlags.RIGID_BODY);

    // Tick 1: write to writeSlot and commit
    const slotA = world.transformView.getWriteSlotIndex();
    world.transformView.writeTransformToSlot(slotA, e, 0, 0, 0, 0, 0, 0, 1);
    world.transformView.commitWriteSlot();

    // Tick 2: write rotated + translated state (90 deg around Y) to next writeSlot and commit
    const halfAngle = Math.PI / 4; // 90 deg / 2
    const sinH = Math.sin(halfAngle);
    const cosH = Math.cos(halfAngle);
    const slotB = world.transformView.getWriteSlotIndex();
    world.transformView.writeTransformToSlot(slotB, e, 10, 20, -30, 0, sinH, 0, cosH);
    const tick = world.transformView.commitWriteSlot();
    expect(tick).toBe(2);

    const outPos = { x: 0, y: 0, z: 0 };
    const outRot = { x: 0, y: 0, z: 0, w: 1 };

    expect(world.getInterpolatedTransform(e, 0.5, outPos, outRot)).toBe(true);
    expect(outPos.x).toBeCloseTo(5, 4);
    expect(outPos.y).toBeCloseTo(10, 4);
    expect(outPos.z).toBeCloseTo(-15, 4);

    // Halfway between 0 deg and 90 deg around Y is 45 deg around Y
    const quarterAngle = Math.PI / 8;
    expect(outRot.y).toBeCloseTo(Math.sin(quarterAngle), 4);
    expect(outRot.w).toBeCloseTo(Math.cos(quarterAngle), 4);

    // Wheel SAB read/write check
    world.wheelView.writeWheelState(0, 2, 1.1, -0.3, 1.5, 0, 0, 0, 1, 0.42);
    const compression = world.wheelView.readWheelState(0, 2, outPos, outRot);
    expect(outPos.x).toBeCloseTo(1.1, 4);
    expect(compression).toBeCloseTo(0.42, 4);
  });
});
