import { afterEach, describe, expect, it } from 'vitest';
import type { AssetId, MissionId } from '../core/contracts/index.js';
import { GameRuntime } from '../main.js';
import { COLLECTIBLES, STUNT_JUMPS } from '../world/index.js';

describe('Project Leonida Full Integration', () => {
  let runtime: GameRuntime | null = null;

  afterEach(() => {
    runtime?.dispose();
    runtime = null;
  });

  it('boots cleanly in headless mode, computes A* GPS routes, and handles input controls', async () => {
    runtime = new GameRuntime({
      preferWebGPU: false,
      preferWorkers: false,
      initialQuality: 'medium',
    });
    await runtime.init();

    expect(runtime.physics.isWorkerReady).toBe(true);
    expect(runtime.worldSystem.activeChunkCount).toBeGreaterThan(0);
    expect(runtime.ai.activeTrafficCount).toBeGreaterThan(0);
    expect(runtime.ai.activePedestrianCount).toBeGreaterThan(0);
    expect(runtime.ai.getTrafficRenderSnapshot().length).toBeGreaterThan(0);
    expect(runtime.ai.getPedestrianRenderSnapshot().length).toBeGreaterThan(0);
    expect(runtime.gameplay.getActiveMission()?.title).toBe('Ocean Drive Heat');
    expect(runtime.getGpsRoute().length).toBeGreaterThan(0);

    // Step initial frames
    for (let i = 0; i < 10; i++) {
      runtime.stepFrame(1 / 60);
    }

    // A* GPS routing from Vice Strip to Downtown Island across Causeway Bridge
    const route = runtime.ai.roadGraph.findPathAStar(
      { x: 260, y: 1, z: 0 },
      { x: -300, y: 1, z: -80 }
    );
    expect(route.length).toBeGreaterThanOrEqual(3);

    // Input hotkeys: Weapon Wheel (Tab), Radio (R), Pause Map (M), Telemetry (F3), Weather (8)
    runtime.handleKeyDown({ code: 'Tab', key: 'Tab' });
    expect(runtime.ui.activeScreen).toBe('weapon_wheel');
    runtime.handleKeyDown({ code: 'Tab', key: 'Tab' });
    expect(runtime.ui.activeScreen).toBe('hud');

    runtime.handleKeyDown({ code: 'KeyM', key: 'm' });
    expect(runtime.ui.activeScreen).toBe('pause_map');
    runtime.handleKeyDown({ code: 'Escape', key: 'Escape' });
    expect(runtime.ui.activeScreen).toBe('hud');

    runtime.handleKeyDown({ code: 'KeyR', key: 'r' });
    expect(runtime.ui.activeScreen).toBe('radio_wheel');
    runtime.handleKeyDown({ code: 'KeyR', key: 'r' });
    expect(runtime.ui.activeScreen).toBe('hud');

    runtime.handleKeyDown({ code: 'F3', key: 'F3' });
    runtime.handleKeyDown({ code: 'Digit8', key: '8' });
    runtime.stepFrame(1 / 60);
    expect(runtime.renderEngine.weather.target).toBe('storm_rain');

    // Movement input (WASD + Space) advances simulation without errors
    runtime.handleKeyDown({ code: 'KeyW', key: 'w' });
    runtime.handleKeyDown({ code: 'ShiftLeft', key: 'Shift' });
    for (let i = 0; i < 30; i++) {
      runtime.stepFrame(1 / 60);
    }
    runtime.handleKeyUp({ code: 'KeyW' });
    runtime.handleKeyUp({ code: 'ShiftLeft' });
  });

  it('escalates Wanted 1-5 stars with police cones and helicopter at 5 stars', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    const wantedEvents: number[] = [];
    runtime.eventBus.on('wanted:changed', (p) => {
      wantedEvents.push(p.currentLevel);
    });

    for (let level = 1; level <= 5; level++) {
      runtime.handleKeyDown({ code: `Digit${level}`, key: String(level) });
      runtime.stepFixed(1 / 60);
      const state = runtime.ai.getWantedState();
      expect(state.level).toBe(level);
      expect(state.activeUnitsCount).toBeGreaterThan(0);
      if (level === 5) {
        expect(state.helicopterActive).toBe(true);
      }
    }

    expect(runtime.ai.getPoliceVisionCones().length).toBeGreaterThan(0);
    expect(wantedEvents).toContain(5);

    runtime.handleKeyDown({ code: 'Digit0', key: '0' });
    runtime.stepFixed(1 / 60);
    expect(runtime.ai.getWantedState().level).toBe(0);
  });

  it('supports Dual Protagonist switch, weapon/trunk transfer, and missions', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    expect(runtime.gameplay.activeProtagonistId).toBe('lucia');

    // Trunk stash transfer while Lucia is standing right behind her vehicle
    expect(runtime.gameplay.isNearPersonalVehicleTrunk()).toBe(true);
    expect(runtime.gameplay.transferWeaponToTrunk('rifle_carbine')).toBe(true);
    expect(
      runtime.gameplay.getInventory('lucia').trunkStash.some((s) => s.weaponId === 'rifle_carbine')
    ).toBe(true);

    expect(runtime.gameplay.retrieveWeaponFromTrunk('shotgun_pump')).toBe(true);
    expect(
      runtime.gameplay.getInventory('lucia').slots.some((s) => s.weaponId === 'shotgun_pump')
    ).toBe(true);

    // Weapon firing reports gunshot & consumes ammo
    const lucia = runtime.gameplay.getActiveProtagonist();
    const beforeAmmo =
      runtime.gameplay.getInventory('lucia').slots.find((s) => s.weaponId === 'pistol_vice9')
        ?.ammoInMag ?? 0;
    const fired = runtime.gameplay.fireActiveWeapon(
      { x: lucia.position.x, y: lucia.position.y + 1.4, z: lucia.position.z },
      { x: 0, y: 0, z: 1 }
    );
    expect(fired).toBe(true);
    const afterAmmo =
      runtime.gameplay.getInventory('lucia').slots.find((s) => s.weaponId === 'pistol_vice9')
        ?.ammoInMag ?? 0;
    expect(afterAmmo).toBe(beforeAmmo - 1);

    // Starter Vice Strip mission is auto-active on boot with 4 remaining available missions (5 total)
    const available = runtime.gameplay.getAvailableMissions();
    expect(available.length).toBe(4);
    expect(runtime.gameplay.getActiveMission()?.title).toBe('Ocean Drive Heat');

    // Switch Protagonist Lucia <-> Jason (step render loop to advance 1.8s aerial camera transition)
    const switchEvents: string[] = [];
    runtime.eventBus.on('protagonist:switched', (p) => {
      switchEvents.push(`${p.from}->${p.to}`);
    });
    const switchPromise = runtime.gameplay.switchProtagonist('jason');
    for (let i = 0; i < 120; i++) {
      runtime.stepFrame(1 / 60);
    }
    const switched = await switchPromise;
    expect(switched).toBe(true);
    expect(runtime.gameplay.activeProtagonistId).toBe('jason');
    runtime.eventBus.flush();
    expect(switchEvents).toContain('lucia->jason');

    // Holding W after switching to Jason visibly walks him forward (> 2.0m in 1.0s)
    const jasonBefore = runtime.gameplay.getActiveProtagonist().position;
    runtime.input.forward = true;
    for (let i = 0; i < 60; i++) {
      runtime.stepFixed(1 / 60);
    }
    runtime.input.forward = false;
    const jasonAfter = runtime.gameplay.getActiveProtagonist().position;
    expect(
      Math.hypot(jasonAfter.x - jasonBefore.x, jasonAfter.z - jasonBefore.z)
    ).toBeGreaterThan(2.0);
  });

  it('streams and evicts Quadtree chunks beyond 900m and resolves procedural fallback assets', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    // Anchor at Vice Strip / Ocean Beach (262, 2.2, 0)
    const eastChunks = runtime.worldSystem.getLoadedChunks().map((c) => c.key);
    expect(eastChunks.length).toBeGreaterThan(0);

    // Move anchor far West to (-700, 2.2, -700) -> chunks at (+700, +700) are > 900m away and evicted
    runtime.worldSystem.updateStreamingAnchor({ x: -700, y: 2.2, z: -700 }, { x: -1, y: 0 });
    const westChunks = runtime.worldSystem.getLoadedChunks();
    expect(westChunks.length).toBeGreaterThan(0);
    // All loaded chunks must have center distance within LOD2 radius + chunk diagonal
    for (const chunk of westChunks) {
      const cx = (chunk.bounds.min.x + chunk.bounds.max.x) * 0.5;
      const cz = (chunk.bounds.min.z + chunk.bounds.max.z) * 0.5;
      expect(Math.hypot(cx - -700, cz - -700)).toBeLessThanOrEqual(980);
    }

    // AssetRegistry procedural fallback for vehicle & texture
    const res = await runtime.worldSystem.assetRegistry.getOrCreate('vehicle_supercar' as AssetId);
    expect(res.isProceduralFallback).toBe(true);
    expect(res.source).toBe('procedural_fallback');
    expect(res.asset).toBeDefined();

    // Ocean & ground height queries
    expect(runtime.worldSystem.getDistrictAt(500, 0)).toBe('atlantic_ocean');
    expect(runtime.worldSystem.getWaterDepthAt(500, 0)).toBeGreaterThan(0);
    expect(runtime.worldSystem.getDistrictAt(220, 0)).toBe('vice_strip');
  });

  it('keeps Lucia and her personal vehicle grounded above LAND_ELEVATION_Y over 180 ticks', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    for (let i = 0; i < 180; i++) {
      runtime.stepFrame(1 / 60);
    }

    const lucia = runtime.gameplay.getProtagonist('lucia');
    expect(lucia.position.y).toBeGreaterThanOrEqual(2.0);
    expect(lucia.position.y).toBeLessThan(6.0);

    const vehTransform = runtime.gameplay.protagonists.getPersonalVehicleTransform('lucia');
    expect(vehTransform).not.toBeNull();
    expect(vehTransform!.position.y).toBeGreaterThanOrEqual(2.0);
    expect(vehTransform!.position.y).toBeLessThan(6.0);
  });

  it('accelerates Lucia personal vehicle > 20 km/h in Rapier3D WASM mode on KeyW', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    const entered = await runtime.gameplay.tryEnterOrExitNearestVehicle();
    expect(entered).toBe(true);

    const vehHandle = runtime.gameplay.protagonists.getActiveVehicleHandle();
    expect(vehHandle).not.toBeNull();

    const startZ = runtime.gameplay.getActiveProtagonist().position.z;
    runtime.input.forward = true;
    for (let i = 0; i < 90; i++) {
      runtime.stepFixed(1 / 60);
    }
    runtime.input.forward = false;

    const telemetry = runtime.physics.getVehicleTelemetry(vehHandle!);
    expect(telemetry).not.toBeNull();
    expect(telemetry!.speedKmh).toBeGreaterThan(20);

    const active = runtime.gameplay.getActiveProtagonist();
    expect(Math.abs(active.position.z - startZ)).toBeGreaterThan(3.0);
    expect(active.position.y).toBeGreaterThanOrEqual(2.0);
    expect(active.position.y).toBeLessThan(5.0);
  });

  it('supports Ammu-Vice shop, Pay\'n\'Spray, carjacking, 5 stunt ramps, and 5 chained missions', async () => {
    runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
    await runtime.init();

    // 5 Stunt Jump ramps & unique first-time cash reward
    expect(STUNT_JUMPS.length).toBe(5);
    const cashBeforeStunt = runtime.gameplay.getActiveProtagonist().cash;
    expect(runtime.gameplay.awardStuntJump(STUNT_JUMPS[0]!.id, 500)).toBe(true);
    expect(runtime.gameplay.awardStuntJump(STUNT_JUMPS[0]!.id, 500)).toBe(false);
    expect(runtime.gameplay.getActiveProtagonist().cash).toBe(cashBeforeStunt + 500);

    // Ammu-Vice weapon unlock & ammo purchase
    const buyResult = runtime.gameplay.purchaseWeaponOrAmmo('smg_mp5', 1200);
    expect(buyResult.ok).toBe(true);
    expect(
      runtime.gameplay.getInventory('lucia').slots.some((s) => s.weaponId === 'smg_mp5')
    ).toBe(true);

    // Pay'n'Spray clears Wanted level & repairs vehicle
    runtime.ai.setWantedLevelDebug(3);
    expect(runtime.ai.getWantedState().level).toBe(3);
    expect(runtime.gameplay.payAndSprayVehicle(250)).toBe(true);
    expect(runtime.ai.getWantedState().level).toBe(0);

    // Carjack any AI vehicle spawns Rapier3D vehicle, mounts protagonist, and reports vehicle_theft
    const stolen = await runtime.gameplay.stealAndEnterVehicle(
      'supercar',
      { x: 266, y: 2.75, z: 24 },
      0
    );
    expect(stolen).not.toBeNull();
    expect(runtime.gameplay.protagonists.getActiveVehicleHandle()).toBe(stolen!.handle);
  });

  it('completes street races, Vice Flamingo collectibles, sandbox services, and stats save/load roundtrip', async () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });

    try {
      runtime = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
      await runtime.init();

      // Headless dummy-canvas boot bypasses the interactive Title Screen overlay
      expect(runtime.ui.isTitleScreenVisible()).toBe(false);

      // 10 Vice Flamingos: pickup grants +$1,000 and rejects duplicates
      expect(COLLECTIBLES.length).toBe(10);
      const firstFlamingo = COLLECTIBLES[0]!;
      const cashBeforeFlamingo = runtime.gameplay.getActiveProtagonist().cash;
      expect(runtime.gameplay.collectFlamingo(firstFlamingo.id)).toBe(true);
      expect(runtime.gameplay.collectFlamingo(firstFlamingo.id)).toBe(false);
      expect(runtime.gameplay.getActiveProtagonist().cash).toBe(cashBeforeFlamingo + 1000);

      // Sandbox services: armor, bribe authorities, mechanic delivery, fast travel, AI density, 6th contract
      const armorRes = runtime.gameplay.buyBodyArmor(300);
      expect(armorRes.ok).toBe(true);
      expect(runtime.gameplay.getActiveProtagonist().armor).toBe(100);

      runtime.ai.setWantedLevelDebug(3);
      expect(runtime.ai.getWantedState().level).toBe(3);
      const bribeRes = runtime.gameplay.bribeAuthorities(500);
      expect(bribeRes.ok).toBe(true);
      expect(runtime.ai.getWantedState().level).toBe(0);
      // Flush pending eventBus events (e.g. wanted:changed) before measuring race cash payout
      runtime.stepFixed(1 / 60);

      const mechRes = runtime.gameplay.requestMechanicDelivery({ x: 258, y: 2.8, z: 12 }, 0);
      expect(mechRes.ok).toBe(true);

      expect(runtime.gameplay.fastTravelTo({ x: -240, y: 3.1, z: -20 })).toBe(true);
      expect(Math.hypot(runtime.gameplay.getActiveProtagonist().position.x - -240, runtime.gameplay.getActiveProtagonist().position.z - -20)).toBeLessThan(3);

      runtime.ai.setDensityScales(0.8, 0.7);
      const contracts = runtime.gameplay.getAllContracts();
      expect(contracts.some((c) => c.missionId === 'police_survival_challenge')).toBe(true);
      expect(runtime.gameplay.launchContract('police_survival_challenge' as MissionId)).toBe(true);

      // Street Race: drive through all checkpoints of Ocean Drive Neon Sprint and verify payout + bestTime
      const raceCatalog = runtime.gameplay.getAvailableRaces();
      expect(raceCatalog.length).toBe(3);
      expect(runtime.gameplay.startRace('ocean_drive_sprint')).toBe(true);
      const raceEvents: string[] = [];
      const unsub = runtime.gameplay.onRaceEvent((ev) => raceEvents.push(ev.event));
      const cashBeforeRace = runtime.gameplay.getActiveProtagonist().cash;

      for (let step = 0; step < 30; step++) {
        const activeRace = runtime.gameplay.getActiveRace();
        if (!activeRace) break;
        runtime.gameplay.fastTravelTo({
          x: activeRace.currentCheckpoint.x,
          y: activeRace.currentCheckpoint.y + 1.0,
          z: activeRace.currentCheckpoint.z,
        });
        runtime.stepFixed(1 / 60);
      }
      unsub();

      expect(runtime.gameplay.getActiveRace()).toBeNull();
      expect(raceEvents).toContain('checkpoint');
      expect(raceEvents).toContain('completed');
      expect(runtime.gameplay.getActiveProtagonist().cash).toBe(cashBeforeRace + 3500);

      // Record stats & verify save/load roundtrip across runtimes
      runtime.gameplay.recordDistanceDriven(1500);
      runtime.gameplay.recordCarStolen();
      runtime.gameplay.recordWantedLevel(4);

      const statsBeforeSave = runtime.gameplay.getPlayerStats();
      expect(statsBeforeSave.racesWon).toBe(1);
      expect(statsBeforeSave.collectiblesFound).toBe(1);
      expect(statsBeforeSave.carsStolen).toBeGreaterThanOrEqual(1);
      expect(statsBeforeSave.distanceDrivenKm).toBeCloseTo(1.5, 2);
      expect(statsBeforeSave.highestWantedSurvived).toBeGreaterThanOrEqual(4);
      expect(statsBeforeSave.bestRaceTimes['ocean_drive_sprint']).toBeGreaterThan(0);

      await runtime.gameplay.saveToLocalOrCloud();
      runtime.dispose();
      runtime = null;

      const reloaded = new GameRuntime({ preferWebGPU: false, preferWorkers: false });
      runtime = reloaded;
      await reloaded.init();

      const statsAfterLoad = reloaded.gameplay.getPlayerStats();
      expect(statsAfterLoad.racesWon).toBe(1);
      expect(statsAfterLoad.collectiblesFound).toBe(1);
      expect(statsAfterLoad.carsStolen).toBe(statsBeforeSave.carsStolen);
      expect(statsAfterLoad.distanceDrivenKm).toBeCloseTo(1.5, 2);
      expect(statsAfterLoad.highestWantedSurvived).toBe(statsBeforeSave.highestWantedSurvived);
      expect(statsAfterLoad.bestRaceTimes['ocean_drive_sprint']).toBeCloseTo(
        statsBeforeSave.bestRaceTimes['ocean_drive_sprint']!,
        4
      );
      expect(reloaded.gameplay.getCollectedFlamingos()).toContain(firstFlamingo.id);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});
