import { afterEach, describe, expect, it } from 'vitest';
import { ComponentFlags } from '../core/contracts/index.js';
import type { AssetId } from '../core/contracts/index.js';
import { GameRuntime } from '../main.js';

describe('Memory & Entity Leak Soak Test (600+ Ticks)', () => {
  let runtime: GameRuntime | null = null;

  afterEach(() => {
    runtime?.dispose();
    runtime = null;
  });

  it(
    'runs 660 simulated 60Hz ticks across districts, combat, Wanted, and weather with zero leaks',
    { timeout: 20000 },
    async () => {
    runtime = new GameRuntime({
      preferWebGPU: false,
      preferWorkers: false,
      initialQuality: 'high',
    });
    await runtime.init();

    const baselineEntities = runtime.ecsWorld.activeCount;
    const totalTicks = 660;
    const sampleChunkCounts: number[] = [];
    const sampleEntityCounts: number[] = [];

    for (let tick = 0; tick < totalTicks; tick++) {
      // Simulate driving/walking sweep across Vice Strip <-> Causeway <-> Downtown
      if (tick % 12 === 0) {
        const angle = (tick / totalTicks) * Math.PI * 2;
        const anchorX = Math.cos(angle) * 420;
        const anchorZ = Math.sin(angle) * 320;
        runtime.worldSystem.updateStreamingAnchor(
          { x: anchorX, y: 2.0, z: anchorZ },
          { x: -Math.sin(angle), y: Math.cos(angle) }
        );
      }

      // Exercise transient ECS entities (simulating temporary projectiles/particles)
      if (tick % 3 === 0) {
        const temp = runtime.ecsWorld.createEntity(ComponentFlags.TRANSFORM | ComponentFlags.RENDERABLE);
        runtime.ecsWorld.setTransform(temp, { x: 200, y: 1.5, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
        runtime.ecsWorld.destroyEntity(temp);
      }

      // Exercise Wanted escalation & clearing mid-soak
      if (tick === 120) runtime.ai.setWantedLevelDebug(3);
      if (tick === 240) runtime.ai.setWantedLevelDebug(5);
      if (tick === 360) runtime.ai.clearWantedLevel();

      // Exercise weather cycling
      if (tick === 180) runtime.renderEngine.setWeather('storm_rain', 1.0);
      if (tick === 420) runtime.renderEngine.setWeather('neon_fog', 1.0);
      if (tick === 540) runtime.renderEngine.setWeather('clear', 1.0);

      // Exercise weapon fire + reload periodically
      if (tick % 45 === 0) {
        const active = runtime.gameplay.getActiveProtagonist();
        runtime.gameplay.fireActiveWeapon(
          { x: active.position.x, y: active.position.y + 1.4, z: active.position.z },
          { x: 0, y: 0, z: 1 }
        );
      }
      if (tick % 180 === 0) {
        runtime.gameplay.reloadActiveWeapon();
      }

      // Run full frame (1/60s fixed step + render interpolation)
      runtime.stepFrame(1 / 60);

      if (tick % 60 === 0) {
        sampleChunkCounts.push(runtime.worldSystem.activeChunkCount);
        sampleEntityCounts.push(runtime.ecsWorld.activeCount);
      }
    }

    // EventBus must be completely drained after each frame
    expect(runtime.eventBus.pendingCount).toBe(0);

    // Zero entity leak: activeCount matches baseline
    expect(runtime.ecsWorld.activeCount).toBe(baselineEntities);
    for (const count of sampleEntityCounts) {
      expect(count).toBe(baselineEntities);
    }

    // Quadtree active chunk count remains strictly bounded (<= 256 leaf chunks, never grows unbounded)
    const maxChunks = Math.max(...sampleChunkCounts);
    expect(maxChunks).toBeGreaterThan(0);
    expect(maxChunks).toBeLessThanOrEqual(256);

    // AssetRegistry budget eviction holds strictly
    for (let i = 0; i < 6; i++) {
      await runtime.worldSystem.assetRegistry.getOrCreate(
        (i % 2 === 0 ? 'vehicle_supercar' : 'vehicle_muscle') as AssetId
      );
    }
    runtime.worldSystem.assetRegistry.evictMemoryAboveBudget(64 * 1024);
    expect(runtime.worldSystem.assetRegistry.getStats().memoryBytes).toBeLessThanOrEqual(64 * 1024);

    // Dispose cleans up ECS & scene graph cleanly
    runtime.dispose();
    expect(runtime.ecsWorld.activeCount).toBe(0);
    expect(runtime.renderEngine.getScene().children).not.toContain(runtime.worldSystem.rootGroup);
    }
  );
});
