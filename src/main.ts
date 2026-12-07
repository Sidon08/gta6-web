import * as THREE from 'three';
import { AISystem } from './ai/index.js';
import { AudioSystem } from './audio/index.js';
import {
  PERFORMANCE_BUDGET,
  type EntityId,
  type GraphicsQuality,
  type GraphicsSettings,
  type ProtagonistId,
  type RadioStationId,
  type TelemetrySnapshot,
  type Vec2,
  type Vec3,
  type WeatherType,
} from './core/contracts/index.js';
import { ECSWorld, EventBus } from './core/ecs/index.js';
import { RenderEngine } from './engine/index.js';
import { GameplaySystem, WEAPON_IDS } from './gameplay/index.js';
import { PhysicsSystem } from './physics/index.js';
import { UISystem } from './ui/index.js';
import type { HudStateSnapshot, MinimapMarker } from './core/contracts/ui.js';
import {
  WorldSystem,
  createProceduralCharacterMesh,
  createProceduralVehicleMesh,
} from './world/index.js';

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsSettings> = {
  low: {
    quality: 'low',
    renderScale: 0.75,
    shadowsEnabled: false,
    shadowMapSize: 512,
    bloomEnabled: false,
    ssrEnabled: false,
    drawDistanceMeters: 500,
    maxTrafficVehicles: 16,
    maxPedestrians: 24,
    targetFps: 60,
  },
  medium: {
    quality: 'medium',
    renderScale: 0.9,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    bloomEnabled: true,
    ssrEnabled: false,
    drawDistanceMeters: 750,
    maxTrafficVehicles: 28,
    maxPedestrians: 48,
    targetFps: 60,
  },
  high: {
    quality: 'high',
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    bloomEnabled: true,
    ssrEnabled: true,
    drawDistanceMeters: 900,
    maxTrafficVehicles: 40,
    maxPedestrians: 72,
    targetFps: 60,
  },
  ultra: {
    quality: 'ultra',
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    bloomEnabled: true,
    ssrEnabled: true,
    drawDistanceMeters: 1200,
    maxTrafficVehicles: 64,
    maxPedestrians: 112,
    targetFps: 120,
  },
};

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  space: boolean;
  cameraYawRad: number;
  cameraPitchRad: number;
  sirenOn: boolean;
}

export interface GameRuntimeOptions {
  readonly canvas?: HTMLCanvasElement;
  readonly preferWebGPU?: boolean;
  readonly preferWorkers?: boolean;
  readonly initialQuality?: GraphicsQuality;
}

const RADIO_CYCLE_ORDER: readonly RadioStationId[] = [
  'off',
  'vice_synthwave',
  'leonida_hiphop',
  'ocean_reggaeton',
  'vice_talk',
];

const WEATHER_HOTKEY_MAP: Record<string, WeatherType> = {
  '6': 'clear',
  '7': 'tropical_clouds',
  '8': 'storm_rain',
  '9': 'neon_fog',
};

function createDummyCanvas(): HTMLCanvasElement {
  return {
    width: 1280,
    height: 720,
    clientWidth: 1280,
    clientHeight: 720,
    getContext: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;
}

/**
 * Integrated Project Leonida runtime orchestrating ECS, RenderEngine, PhysicsSystem,
 * WorldSystem, AISystem, GameplaySystem, AudioSystem, and UISystem on a 60Hz fixed
 * simulation loop decoupled from variable-rate interpolated rendering.
 */
export class GameRuntime {
  public readonly ecsWorld: ECSWorld;
  public readonly eventBus: EventBus;
  public readonly renderEngine: RenderEngine;
  public readonly physics: PhysicsSystem;
  public readonly worldSystem: WorldSystem;
  public readonly ai: AISystem;
  public readonly gameplay: GameplaySystem;
  public readonly audio: AudioSystem;
  public readonly ui: UISystem;

  public readonly input: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false,
    space: false,
    cameraYawRad: Math.PI,
    cameraPitchRad: 0.14,
    sirenOn: false,
  };

  private readonly preferWorkers: boolean;
  private readonly trackedEntities: EntityId[] = [];
  private readonly tmpPos = { x: 0, y: 0, z: 0 };
  private readonly tmpRot = { x: 0, y: 0, z: 0, w: 1 };
  private readonly tmpMarkers: MinimapMarker[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  private initialized = false;
  private disposed = false;
  private rafId: number | null = null;
  private accumulator = 0;
  private lastFrameTimeMs = 0;
  private lastSimTimeMs = 0;
  private lastFrameDurationMs = 16.6;
  private smoothedFps = 60;
  private cachedGpsRoute: readonly Vec3[] = [];
  private gpsTickCounter = 0;
  private radioIndex = 0;

  private boundKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private boundKeyUp: ((e: KeyboardEvent) => void) | null = null;
  private boundMouseMove: ((e: MouseEvent) => void) | null = null;
  private boundMouseDown: ((e: MouseEvent) => void) | null = null;
  private boundResize: (() => void) | null = null;

  public constructor(options: GameRuntimeOptions = {}) {
    const canvas =
      options.canvas ??
      (typeof document !== 'undefined'
        ? (document.getElementById('game-canvas') as HTMLCanvasElement | null)
        : null) ??
      createDummyCanvas();

    const preferWorkers = options.preferWorkers ?? typeof Worker !== 'undefined';
    this.preferWorkers = preferWorkers;
    const initialQuality = GRAPHICS_PRESETS[options.initialQuality ?? 'high'];

    this.ecsWorld = new ECSWorld();
    this.eventBus = new EventBus(1024);

    this.renderEngine = new RenderEngine({
      canvas,
      preferWebGPU: options.preferWebGPU ?? true,
      initialQuality,
      initialTimeHour: 18.2, // Golden Vice City sunset transitioning into neon night
      initialWeather: 'clear',
    });

    this.physics = new PhysicsSystem({
      transformSAB: this.ecsWorld.transformSAB,
      wheelSAB: this.ecsWorld.wheelSAB,
      eventBus: this.eventBus,
      preferWorker: preferWorkers,
      getGroundHeightAt: (x, z) => this.worldSystem.getGroundHeightAt(x, z),
      getWaterDepthAt: (x, z) => this.worldSystem.getWaterDepthAt(x, z),
    });

    this.worldSystem = new WorldSystem({
      ecs: this.ecsWorld,
      eventBus: this.eventBus,
      renderEngine: this.renderEngine,
      physics: this.physics,
      scene: this.renderEngine.getScene(),
      enableWorker: preferWorkers,
      initialAnchor: { x: 262, y: 2.2, z: 22 },
    });

    this.ai = new AISystem({
      eventBus: this.eventBus,
      maxTraffic: initialQuality.maxTrafficVehicles,
      maxPedestrians: initialQuality.maxPedestrians,
      useWorker: false,
    });

    this.gameplay = new GameplaySystem({
      ecsWorld: this.ecsWorld,
      eventBus: this.eventBus,
      physics: this.physics,
      ai: this.ai,
      renderEngine: this.renderEngine,
      saveEndpointUrl: '/api/save',
    });

    this.audio = new AudioSystem();
    this.ui = new UISystem();
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    await this.renderEngine.init();
    if (typeof window !== 'undefined') {
      this.renderEngine.resize(
        window.innerWidth,
        window.innerHeight,
        window.devicePixelRatio || 1
      );
    }
    await this.physics.init();
    await this.worldSystem.init();
    this.physics.setHeightWaterSAB(this.worldSystem.heightWaterSAB);
    await this.ai.init();
    await this.gameplay.init();
    await this.audio.init();
    await this.ui.init();

    this.registerProtagonistAndVehicleMeshes();
    this.setupUICallbacks();
    this.subscribeEvents();
    this.bindInputListeners();

    this.initialized = true;
  }

  public startLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function') {
      return;
    }
    this.lastFrameTimeMs = performance.now();
    const tick = (now: number): void => {
      if (this.disposed) return;
      const frameDt = Math.min(Math.max(0, (now - this.lastFrameTimeMs) / 1000), 0.1);
      this.lastFrameTimeMs = now;
      this.stepFrame(frameDt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stepFrame(frameDt: number): void {
    if (!this.initialized || this.disposed) return;

    const clampedDt = Math.min(Math.max(0, frameDt), 0.1);
    if (clampedDt > 0) {
      this.lastFrameDurationMs = clampedDt * 1000;
      const instFps = 1 / clampedDt;
      this.smoothedFps = this.smoothedFps * 0.9 + instFps * 0.1;
    }

    const isPaused = this.ui.activeScreen === 'pause_map' || this.ui.activeScreen === 'settings';
    if (!isPaused) {
      this.accumulator += clampedDt;
    }

    const fixedDt = PERFORMANCE_BUDGET.fixedStepSeconds;
    let substeps = 0;
    const simStart = performance.now();
    while (
      this.accumulator >= fixedDt &&
      substeps < PERFORMANCE_BUDGET.maxSubstepsPerFrame
    ) {
      this.stepFixed(fixedDt);
      this.accumulator -= fixedDt;
      substeps++;
    }
    if (substeps > 0) {
      this.lastSimTimeMs = performance.now() - simStart;
    }

    const alpha = this.accumulator / fixedDt;
    this.renderInterpolated(clampedDt, alpha);
  }

  public stepFixed(fixedDt: number): void {
    this.applyPlayerInputToPhysics();

    this.physics.fixedUpdate(fixedDt);
    this.gameplay.fixedUpdate(fixedDt);
    this.worldSystem.fixedUpdate(fixedDt);

    const weatherState = this.renderEngine.weather;
    const todState = this.renderEngine.timeOfDay;
    this.physics.setRoadWetness(weatherState.roadWetness);
    this.ai.syncEnvironmentContext(weatherState.current, todState.isNight);

    const active = this.gameplay.getActiveProtagonist();
    const charHandle = this.gameplay.protagonists.getCharacterHandle();
    const charState = charHandle !== null ? this.physics.getCharacterState(charHandle) : null;
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();

    const velocity: Vec3 = charState?.velocity ?? { x: 0, y: 0, z: 0 };
    this.ai.syncPlayerContext(active.entityId, active.position, velocity, activeVeh !== null);
    this.ai.fixedUpdate(fixedDt);

    const forwardX = Math.sin(this.input.cameraYawRad);
    const forwardZ = Math.cos(this.input.cameraYawRad);
    this.worldSystem.updateStreamingAnchor(active.position, { x: forwardX, y: forwardZ });

    // Periodically refresh A* GPS route when waypoint or active mission target is set
    this.gpsTickCounter++;
    if (this.gpsTickCounter % 15 === 0) {
      this.refreshGpsRoute(active.position);
    }

    this.eventBus.flush();
  }

  public renderInterpolated(frameDt: number, alpha: number): void {
    for (let i = 0; i < this.trackedEntities.length; i++) {
      const eid = this.trackedEntities[i];
      if (eid === undefined) continue;
      if (this.ecsWorld.getInterpolatedTransform(eid, alpha, this.tmpPos, this.tmpRot)) {
        this.renderEngine.setEntityTransform(eid, this.tmpPos, this.tmpRot);
      }
    }

    this.updateCameraFollow();
    this.worldSystem.update(frameDt, alpha);
    this.renderEngine.render(alpha, frameDt);
    this.updateAudioFrame();
    this.pushHudSnapshot();
    this.ui.update(frameDt, alpha);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.unbindInputListeners();
    for (let i = 0; i < this.unsubscribers.length; i++) {
      const unsub = this.unsubscribers[i];
      if (unsub) unsub();
    }
    this.unsubscribers.length = 0;

    this.ui.dispose();
    this.audio.dispose();
    this.gameplay.dispose();
    this.ai.dispose();
    this.worldSystem.dispose();
    this.physics.dispose();
    this.renderEngine.dispose();
    this.eventBus.clear();
    this.ecsWorld.reset();
  }

  private registerProtagonistAndVehicleMeshes(): void {
    const lucia = this.gameplay.getProtagonist('lucia');
    const jason = this.gameplay.getProtagonist('jason');

    const luciaMesh = createProceduralCharacterMesh('lucia');
    const jasonMesh = createProceduralCharacterMesh('jason');
    this.renderEngine.registerEntityMesh(lucia.entityId, luciaMesh);
    this.renderEngine.registerEntityMesh(jason.entityId, jasonMesh);
    this.trackedEntities.push(lucia.entityId, jason.entityId);

    if (lucia.personalVehicleEntityId !== null) {
      const luciaCar = createProceduralVehicleMesh('sports_classic', 0xff2e97);
      this.renderEngine.registerEntityMesh(lucia.personalVehicleEntityId, luciaCar);
      this.trackedEntities.push(lucia.personalVehicleEntityId);
    }

    if (jason.personalVehicleEntityId !== null) {
      const jasonCar = createProceduralVehicleMesh('muscle', 0x00d9ff);
      this.renderEngine.registerEntityMesh(jason.personalVehicleEntityId, jasonCar);
      this.trackedEntities.push(jason.personalVehicleEntityId);
    }
  }

  private applyPlayerInputToPhysics(): void {
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const activeChar = this.gameplay.protagonists.getCharacterHandle();

    const throttle = this.input.forward ? 1 : 0;
    const brake = this.input.backward ? 1 : 0;
    const steer = (this.input.left ? 1 : 0) - (this.input.right ? 1 : 0);

    if (activeVeh !== null) {
      this.physics.setVehicleInput(activeVeh, {
        throttle,
        brake,
        steer,
        handbrake: this.input.space,
        headlightsOn: this.renderEngine.timeOfDay.isNight,
        sirenOn: this.input.sirenOn,
      });
      return;
    }

    if (activeChar !== null) {
      const moveX = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
      const moveZ = (this.input.forward ? 1 : 0) - (this.input.backward ? 1 : 0);
      this.physics.setCharacterInput(activeChar, {
        moveX,
        moveZ,
        cameraYawRad: this.input.cameraYawRad,
        sprint: this.input.sprint,
        jump: this.input.space,
        crouchOrCover: this.gameplay.isInCover,
        interact: false,
      });
    }
  }

  private updateCameraFollow(): void {
    if (this.gameplay.isSwitchingProtagonist) return;

    const active = this.gameplay.getActiveProtagonist();
    const inVehicle = this.gameplay.protagonists.getActiveVehicleHandle() !== null;
    const yaw = this.input.cameraYawRad;
    const pitch = this.input.cameraPitchRad;

    const dist = inVehicle ? 6.8 : this.gameplay.isInCover ? 3.2 : 4.4;
    const heightOffset = inVehicle ? 2.1 : 1.55;

    const camPos: Vec3 = {
      x: active.position.x - Math.sin(yaw) * Math.cos(pitch) * dist,
      y: active.position.y + heightOffset + Math.sin(pitch) * dist,
      z: active.position.z - Math.cos(yaw) * Math.cos(pitch) * dist,
    };

    const target: Vec3 = {
      x: active.position.x,
      y: active.position.y + (inVehicle ? 0.9 : 1.35),
      z: active.position.z,
    };

    this.renderEngine.setCameraState({
      mode: inVehicle ? 'vehicle_chase' : this.gameplay.isInCover ? 'cover' : 'third_person',
      position: camPos,
      target,
      yawRad: yaw,
      pitchRad: pitch,
    });
  }

  private updateAudioFrame(): void {
    const active = this.gameplay.getActiveProtagonist();
    const camState = this.renderEngine.getCameraState();
    const charHandle = this.gameplay.protagonists.getCharacterHandle();
    const charState = charHandle !== null ? this.physics.getCharacterState(charHandle) : null;
    const vel = charState?.velocity ?? { x: 0, y: 0, z: 0 };

    const fwdLen = Math.hypot(
      camState.target.x - camState.position.x,
      camState.target.y - camState.position.y,
      camState.target.z - camState.position.z
    );
    const invLen = fwdLen > 1e-4 ? 1 / fwdLen : 1;
    const forward: Vec3 = {
      x: (camState.target.x - camState.position.x) * invLen,
      y: (camState.target.y - camState.position.y) * invLen,
      z: (camState.target.z - camState.position.z) * invLen,
    };

    this.audio.updateListener(camState.position, forward, { x: 0, y: 1, z: 0 }, vel);

    const district = this.worldSystem.getDistrictAt(active.position.x, active.position.z);
    const insideInterior = this.worldSystem.getActiveInterior() !== null;
    this.audio.updateAmbience(district, this.renderEngine.weather.current, insideInterior);

    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const vehTelemetry = activeVeh !== null ? this.physics.getVehicleTelemetry(activeVeh) : null;
    if (vehTelemetry) {
      this.audio.updatePlayerVehicleAudio(true, {
        rpm: vehTelemetry.rpm,
        maxRpm: 7500,
        throttle: this.input.forward ? 1 : 0,
        speedKmh: vehTelemetry.speedKmh,
        isDrifting: vehTelemetry.isDrifting,
      });
    } else {
      this.audio.updatePlayerVehicleAudio(false, null);
    }
  }

  private refreshGpsRoute(origin: Vec3): void {
    const mission = this.gameplay.getActiveMission();
    const targetPos =
      this.ui.waypoint !== null
        ? { x: this.ui.waypoint.x, y: 0, z: this.ui.waypoint.y }
        : mission?.currentObjective?.targetPosition ?? null;

    if (!targetPos) {
      this.cachedGpsRoute = [];
      return;
    }

    this.cachedGpsRoute = this.ai.roadGraph.findPathAStar(origin, targetPos);
  }

  private pushHudSnapshot(): void {
    const active = this.gameplay.getActiveProtagonist();
    const otherId: ProtagonistId = active.id === 'lucia' ? 'jason' : 'lucia';
    const other = this.gameplay.getProtagonist(otherId);
    const wanted = this.ai.getWantedState();
    const cones = this.ai.getPoliceVisionCones();
    const charHandle = this.gameplay.protagonists.getCharacterHandle();
    const charState = charHandle !== null ? this.physics.getCharacterState(charHandle) : null;
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const vehTelemetry = activeVeh !== null ? this.physics.getVehicleTelemetry(activeVeh) : null;
    const inventory = this.gameplay.getInventory(active.id);
    const activeMission = this.gameplay.getActiveMission();

    this.tmpMarkers.length = 0;
    this.tmpMarkers.push({
      id: `other_${other.id}`,
      type: 'other_protagonist',
      position: other.position,
      headingRad: 0,
      label: other.displayName,
    });

    const vehTransform = this.gameplay.protagonists.getPersonalVehicleTransform(active.id);
    if (vehTransform) {
      this.tmpMarkers.push({
        id: `veh_${active.id}`,
        type: 'personal_vehicle',
        position: vehTransform.position,
        headingRad: 0,
        label: 'Personal Vehicle',
      });
    }

    const interiors = this.worldSystem.getInteriors();
    for (let i = 0; i < interiors.length; i++) {
      const intr = interiors[i];
      if (!intr) continue;
      this.tmpMarkers.push({
        id: intr.id,
        type: intr.type === 'safehouse' ? 'safehouse' : 'club',
        position: intr.entrancePosition,
        headingRad: 0,
        label: intr.name,
      });
    }

    for (let i = 0; i < cones.length; i++) {
      const c = cones[i];
      if (!c) continue;
      this.tmpMarkers.push({
        id: `pol_${c.unitEntityId}`,
        type: c.unitType === 'police_helicopter' ? 'police_helicopter' : 'police_unit',
        position: c.origin,
        headingRad: Math.atan2(c.forward.x, c.forward.z),
      });
    }

    if (this.ui.waypoint) {
      this.tmpMarkers.push({
        id: 'gps_waypoint',
        type: 'waypoint',
        position: { x: this.ui.waypoint.x, y: 0, z: this.ui.waypoint.y },
        headingRad: 0,
        label: 'GPS Waypoint',
      });
    }

    let prompt: string | null = null;
    if (activeVeh === null && this.gameplay.isNearPersonalVehicleTrunk()) {
      prompt = '[F] Enter Vehicle  |  [B] Open Trunk Stash';
    } else if (activeVeh !== null) {
      prompt = '[F] Exit Vehicle  |  [R] Radio';
    } else {
      const activeIntr = this.worldSystem.getActiveInterior();
      if (activeIntr) {
        prompt = `Inside ${activeIntr.name}`;
      }
    }

    const telemetry: TelemetrySnapshot = {
      fps: Math.round(this.smoothedFps),
      frameTimeMs: Number(this.lastFrameDurationMs.toFixed(2)),
      simTimeMs: Number(this.lastSimTimeMs.toFixed(2)),
      physicsTimeMs: Number(this.physics.lastStepDurationMs.toFixed(2)),
      aiTimeMs: 0,
      drawCalls: this.renderEngine.drawCallsLastFrame,
      triangles: this.renderEngine.trianglesLastFrame,
      activeEntities: this.ecsWorld.activeCount,
      loadedChunks: this.worldSystem.activeChunkCount,
      estimatedMemoryMb: this.estimateMemoryMb(),
      crossOriginIsolated:
        typeof globalThis !== 'undefined' &&
        Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated),
      rendererBackend: this.renderEngine.backend,
    };

    const snapshot: HudStateSnapshot = {
      protagonistId: active.id,
      protagonistName: active.displayName,
      health: active.health,
      maxHealth: active.maxHealth,
      armor: active.armor,
      maxArmor: active.maxArmor,
      stamina: charState?.stamina ?? 100,
      cash: active.cash,
      wantedLevel: wanted.level,
      wantedSearching: wanted.isSearching,
      wantedCooldownProgress: wanted.cooldownProgress,
      lastKnownPosition: wanted.lastKnownPosition,
      playerPosition: active.position,
      playerHeadingRad: this.input.cameraYawRad,
      cameraYawRad: this.input.cameraYawRad,
      vehicleTelemetry: vehTelemetry,
      inventory,
      activeMission,
      radioStation: this.audio.activeRadioStation,
      gpsRoute: this.cachedGpsRoute,
      minimapMarkers: this.tmpMarkers,
      policeCones: cones,
      interactionPrompt: prompt,
      telemetry,
    };

    this.ui.pushHudSnapshot(snapshot);
  }

  private estimateMemoryMb(): number {
    const perf = performance as unknown as {
      memory?: { usedJSHeapSize?: number };
    };
    if (perf.memory?.usedJSHeapSize) {
      return Math.round(perf.memory.usedJSHeapSize / (1024 * 1024));
    }
    return Math.round(this.worldSystem.assetRegistry.getStats().memoryBytes / (1024 * 1024) + 64);
  }

  private setupUICallbacks(): void {
    this.ui.setWeaponCatalog(WEAPON_IDS.map((id) => this.gameplay.getWeaponSpec(id)));
    this.ui.bindCallbacks({
      onSelectWeapon: (weaponId) => {
        this.gameplay.selectWeapon(weaponId);
        this.audio.playUiClick('confirm');
      },
      onSelectRadioStation: (stationId) => {
        this.audio.setRadioStation(stationId);
        const idx = RADIO_CYCLE_ORDER.indexOf(stationId);
        if (idx >= 0) this.radioIndex = idx;
        this.audio.playUiClick('confirm');
      },
      onSwitchProtagonist: (target) => {
        void this.gameplay.switchProtagonist(target);
      },
      onSetWaypoint: (worldPos: Vec2 | null) => {
        this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
        if (worldPos) {
          this.ui.showNotification(
            'GPS Waypoint Set',
            `Route calculated (${this.cachedGpsRoute.length} nodes).`,
            2200
          );
        }
      },
      onApplyGraphicsQuality: (quality, custom) => {
        const base = GRAPHICS_PRESETS[quality];
        this.renderEngine.applyGraphicsSettings(custom ? { ...base, ...custom } : base);
        this.audio.playUiClick('confirm');
      },
      onSetMasterVolume: (volume01) => {
        this.audio.setCategoryVolume('master', volume01);
      },
      onTransferToTrunk: (weaponId) => {
        if (this.gameplay.transferWeaponToTrunk(weaponId)) {
          this.audio.playUiClick('confirm');
        }
      },
      onRetrieveFromTrunk: (weaponId) => {
        if (this.gameplay.retrieveWeaponFromTrunk(weaponId)) {
          this.audio.playUiClick('confirm');
        }
      },
      onResumeGame: () => {
        this.ui.setScreen('hud');
      },
    });
  }

  private subscribeEvents(): void {
    this.unsubscribers.push(
      this.eventBus.on('protagonist:switched', (p) => {
        this.ui.showNotification(
          'Protagonist Switch',
          `Now controlling ${p.to === 'lucia' ? 'Lucia Caminos' : 'Jason Duval'}`,
          2500
        );
        this.audio.playUiClick('confirm');
      }),
      this.eventBus.on('wanted:changed', (p) => {
        if (p.currentLevel > p.previousLevel) {
          this.ui.showNotification(
            `Wanted Level ${p.currentLevel}★`,
            p.currentLevel >= 5
              ? 'Air support deployed! Evade the searchlight.'
              : 'Vice City PD in pursuit.',
            3000
          );
        } else if (p.currentLevel === 0 && p.previousLevel > 0) {
          this.ui.showNotification('Wanted Cleared', 'Police lost your trail.', 2400);
        }
      }),
      this.eventBus.on('weapon:fired', (p) => {
        this.audio.playSpatialSound({
          soundId: `gunshot_${p.weaponId}`,
          category: 'sfx',
          position: p.origin,
          volume: 0.85,
          loop: false,
          refDistanceMeters: 8,
          maxDistanceMeters: 160,
          enableDoppler: false,
        });
      }),
      this.eventBus.on('collision', (p) => {
        if (p.impulse > 20) {
          this.audio.playSpatialSound({
            soundId: 'impact_heavy',
            category: 'sfx',
            position: p.point,
            volume: Math.min(1, p.impulse / 120),
            loop: false,
            refDistanceMeters: 6,
            maxDistanceMeters: 90,
            enableDoppler: false,
          });
        }
      }),
      this.eventBus.on('interior:entered', (p) => {
        this.ui.showNotification('Entered Interior', p.interiorId.replace(/_/g, ' '), 2000);
      }),
      this.eventBus.on('mission:updated', (p) => {
        this.ui.showNotification(
          `Mission ${p.status.toUpperCase()}`,
          p.objectiveText,
          3200
        );
      })
    );
  }

  private bindInputListeners(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    this.boundKeyDown = (e: KeyboardEvent) => {
      void this.audio.unlockAudioContext();
      this.handleKeyDown(e);
    };
    this.boundKeyUp = (e: KeyboardEvent) => {
      this.handleKeyUp(e);
    };
    this.boundMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== null || (e.buttons & 1) !== 0) {
        this.input.cameraYawRad -= e.movementX * 0.0032;
        this.input.cameraPitchRad = Math.max(
          -0.35,
          Math.min(0.85, this.input.cameraPitchRad + e.movementY * 0.0028)
        );
      }
    };
    this.boundMouseDown = (e: MouseEvent) => {
      void this.audio.unlockAudioContext();
      if (e.button === 0 && this.ui.activeScreen === 'hud') {
        const cam = this.renderEngine.getCamera();
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
        const active = this.gameplay.getActiveProtagonist();
        this.gameplay.fireActiveWeapon(
          { x: active.position.x, y: active.position.y + 1.45, z: active.position.z },
          { x: dir.x, y: dir.y, z: dir.z }
        );
      }
    };
    this.boundResize = () => {
      this.renderEngine.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('mousemove', this.boundMouseMove);
    window.addEventListener('mousedown', this.boundMouseDown);
    window.addEventListener('resize', this.boundResize);
  }

  private unbindInputListeners(): void {
    if (typeof window === 'undefined') return;
    if (this.boundKeyDown) window.removeEventListener('keydown', this.boundKeyDown);
    if (this.boundKeyUp) window.removeEventListener('keyup', this.boundKeyUp);
    if (this.boundMouseMove) window.removeEventListener('mousemove', this.boundMouseMove);
    if (this.boundMouseDown) window.removeEventListener('mousedown', this.boundMouseDown);
    if (this.boundResize) window.removeEventListener('resize', this.boundResize);
  }

  public handleKeyDown(e: { code: string; key: string; shiftKey?: boolean; preventDefault?: () => void }): void {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.input.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.input.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.input.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.input.right = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.input.sprint = true;
        break;
      case 'Space':
        this.input.space = true;
        break;
      case 'KeyF':
        void this.gameplay.tryEnterOrExitNearestVehicle();
        break;
      case 'Tab':
        e.preventDefault?.();
        this.ui.setScreen(this.ui.activeScreen === 'weapon_wheel' ? 'hud' : 'weapon_wheel');
        break;
      case 'KeyR': {
        if (this.gameplay.protagonists.getActiveVehicleHandle() !== null) {
          this.radioIndex = (this.radioIndex + 1) % RADIO_CYCLE_ORDER.length;
          const nextStation = RADIO_CYCLE_ORDER[this.radioIndex] ?? 'off';
          this.audio.setRadioStation(nextStation);
        } else {
          this.ui.setScreen(this.ui.activeScreen === 'radio_wheel' ? 'hud' : 'radio_wheel');
        }
        break;
      }
      case 'KeyT':
      case 'KeyG': {
        const nextId: ProtagonistId =
          this.gameplay.activeProtagonistId === 'lucia' ? 'jason' : 'lucia';
        void this.gameplay.switchProtagonist(nextId);
        break;
      }
      case 'KeyC':
        this.gameplay.toggleCover();
        break;
      case 'KeyB':
        if (this.ui.activeScreen === 'trunk_stash') {
          this.ui.setScreen('hud');
        } else if (this.gameplay.isNearPersonalVehicleTrunk()) {
          this.ui.setScreen('trunk_stash');
        } else {
          this.ui.showNotification(
            'Vehicle Trunk',
            'Move behind your personal vehicle to access the Trunk Stash.',
            2200
          );
        }
        break;
      case 'KeyM':
      case 'Escape':
        this.ui.setScreen(this.ui.activeScreen === 'pause_map' ? 'hud' : 'pause_map');
        break;
      case 'F3':
        e.preventDefault?.();
        this.ui.toggleDebugTelemetryOverlay();
        break;
      case 'KeyX':
        this.gameplay.reloadActiveWeapon();
        break;
      default:
        break;
    }

    // 1-5 Wanted escalation hotkeys (0 clears Wanted; Shift+1..4 or 6..9 changes Weather)
    if (e.key === '0') {
      this.ai.clearWantedLevel();
    } else if (e.key >= '1' && e.key <= '5') {
      if (e.shiftKey) {
        const weatherList: readonly WeatherType[] = [
          'clear',
          'tropical_clouds',
          'storm_rain',
          'neon_fog',
        ];
        const w = weatherList[Number(e.key) - 1];
        if (w) this.renderEngine.setWeather(w, 2.0);
      } else {
        const level = Number(e.key) as 1 | 2 | 3 | 4 | 5;
        this.ai.setWantedLevelDebug(level);
      }
    } else if (e.key in WEATHER_HOTKEY_MAP) {
      const w = WEATHER_HOTKEY_MAP[e.key];
      if (w) {
        this.renderEngine.setWeather(w, 2.0);
        this.ui.showNotification('Weather Changed', w.replace(/_/g, ' '), 1800);
      }
    }
  }

  public handleKeyUp(e: { code: string }): void {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.input.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.input.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.input.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.input.right = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.input.sprint = false;
        break;
      case 'Space':
        this.input.space = false;
        break;
      default:
        break;
    }
  }

  public getWorkerPreference(): boolean {
    return this.preferWorkers;
  }
}

function renderBootErrorBanner(err: unknown): void {
  console.error('[Project Leonida] Boot failed:', err);
  if (typeof document === 'undefined') return;
  const root =
    document.getElementById('ui-root') ??
    (() => {
      const el = document.createElement('div');
      el.id = 'ui-root';
      document.body?.appendChild(el);
      return el;
    })();
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const stack = err instanceof Error && err.stack ? err.stack : '';
  const banner = document.createElement('div');
  banner.setAttribute('role', 'alert');
  banner.style.cssText =
    'position:fixed;top:24px;left:50%;transform:translateX(-50%);max-width:min(720px,92vw);' +
    'padding:16px 20px;border-radius:10px;background:rgba(16,8,24,0.94);' +
    'border:1px solid #ff2e97;color:#ffe4f2;font-family:monospace;font-size:13px;' +
    'line-height:1.5;box-shadow:0 0 28px rgba(255,46,151,0.35);pointer-events:auto;z-index:9999;';
  const title = document.createElement('div');
  title.style.cssText = 'font-weight:700;color:#ff5cb3;margin-bottom:6px;font-size:14px;';
  title.textContent = 'PROJECT LEONIDA — INITIALIZATION ERROR';
  const body = document.createElement('div');
  body.textContent = message;
  banner.appendChild(title);
  banner.appendChild(body);
  if (stack) {
    const pre = document.createElement('pre');
    pre.style.cssText =
      'margin:8px 0 0;padding:8px;max-height:180px;overflow:auto;background:rgba(0,0,0,0.45);' +
      'border-radius:6px;font-size:11px;color:#b8c7e0;white-space:pre-wrap;word-break:break-word;';
    pre.textContent = stack;
    banner.appendChild(pre);
  }
  root.appendChild(banner);
}

export async function bootGame(): Promise<GameRuntime> {
  const runtime = new GameRuntime();
  try {
    await runtime.init();
    runtime.startLoop();
    return runtime;
  } catch (err) {
    renderBootErrorBanner(err);
    throw err;
  }
}

const maybeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
const isVitest = Boolean(maybeProcess?.env?.['VITEST']);
if (!isVitest && typeof window !== 'undefined' && typeof document !== 'undefined') {
  const start = (): void => {
    bootGame().catch(() => {
      // Error already logged and surfaced in #ui-root by renderBootErrorBanner
    });
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
