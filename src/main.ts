import * as THREE from 'three';
import {
  AISystem,
  type PedestrianRenderSnapshot,
  type PoliceRenderSnapshot,
  type TrafficRenderSnapshot,
} from './ai/index.js';
import { AudioSystem } from './audio/index.js';
import {
  PERFORMANCE_BUDGET,
  type DistrictId,
  type EntityId,
  type GraphicsQuality,
  type GraphicsSettings,
  type ProtagonistId,
  type RadioStationId,
  type SoundHandle,
  type TelemetrySnapshot,
  type Vec2,
  type Vec3,
  type VehicleClass,
  type VehicleHandle,
  type WeaponId,
  type WeatherType,
} from './core/contracts/index.js';
import { ECSWorld, EventBus } from './core/ecs/index.js';
import { RenderEngine } from './engine/index.js';
import { GameplaySystem, WEAPON_IDS } from './gameplay/index.js';
import { PhysicsSystem } from './physics/index.js';
import {
  UISystem,
  type UIContractCatalogItem,
  type UIRaceCatalogItem,
} from './ui/index.js';
import type { HudStateSnapshot, MinimapMarker } from './core/contracts/ui.js';
import {
  COLLECTIBLES,
  STUNT_JUMPS,
  WorldSystem,
  animateCharacterMesh,
  applyVehicleDamageVisuals,
  attachWeaponToCharacter,
  computeDistrictAt,
  createProceduralCharacterMesh,
  createProceduralVehicleMesh,
  setVehiclePaintColor,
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

const MAX_VISIBLE_TRAFFIC = 12;
const MAX_VISIBLE_PEDESTRIANS = 16;
const MAX_VISIBLE_POLICE_VEHICLES = 10;
const MAX_VISIBLE_POLICE_FOOT = 6;

const TRAFFIC_POOL_CLASSES: readonly VehicleClass[] = [
  'sports_classic',
  'supercar',
  'muscle',
  'sedan',
  'suv',
];

function yawFromQuat(q: { x: number; y: number; z: number; w: number }): number {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
}

function normalizeAngleDiff(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

interface TrafficPoolEntry {
  readonly mesh: THREE.Group;
  readonly wheels: readonly THREE.Object3D[];
}

interface PoliceVehiclePoolEntry {
  readonly mesh: THREE.Group;
  readonly wheels: readonly THREE.Object3D[];
  readonly sirenRed: THREE.Object3D | null;
  readonly sirenBlue: THREE.Object3D | null;
  soundHandle: SoundHandle | null;
}

interface PoliceFootPoolEntry {
  readonly mesh: THREE.Group;
  soundHandle: SoundHandle | null;
}

interface PoliceHelicopterPoolEntry {
  readonly mesh: THREE.Group;
  readonly rotorMain: THREE.Object3D | null;
  readonly rotorTail: THREE.Object3D | null;
  readonly searchlightCone: THREE.Object3D | null;
  soundHandle: SoundHandle | null;
}

interface StolenVehicleEntry {
  readonly entityId: EntityId;
  readonly handle: VehicleHandle;
  readonly vehicleClass: VehicleClass;
  readonly pivot: THREE.Group;
  readonly innerMesh: THREE.Group;
  readonly wheels: readonly THREE.Object3D[];
}

type CameraDistancePreset = 'close' | 'far' | 'hood';

const CAMERA_PRESET_ORDER: readonly CameraDistancePreset[] = ['close', 'far', 'hood'];

const TITLE_ORBIT_ANCHOR: Vec3 = { x: 255, y: 14, z: -20 };

const DISTRICT_LABELS: Record<DistrictId, string> = {
  ocean_beach: 'OCEAN BEACH',
  vice_strip: 'VICE STRIP • OCEAN DRIVE',
  causeway_bridge: 'BISCAYNE CAUSEWAY',
  downtown_island: 'DOWNTOWN VICE ISLAND',
  atlantic_ocean: 'ATLANTIC OCEAN',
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

  private readonly canvas: HTMLCanvasElement;
  private readonly preferWorkers: boolean;
  private readonly trackedEntities: EntityId[] = [];
  private readonly tmpPos = { x: 0, y: 0, z: 0 };
  private readonly tmpRot = { x: 0, y: 0, z: 0, w: 1 };
  private readonly tmpVehPos = { x: 0, y: 0, z: 0 };
  private readonly tmpVehRot = { x: 0, y: 0, z: 0, w: 1 };
  private readonly tmpMarkers: MinimapMarker[] = [];
  private readonly unsubscribers: Array<() => void> = [];

  private readonly livingWorldGroup = new THREE.Group();
  private readonly trafficPool: TrafficPoolEntry[] = [];
  private readonly pedPool: THREE.Group[] = [];
  private readonly policeVehiclePool: PoliceVehiclePoolEntry[] = [];
  private readonly policeFootPool: PoliceFootPoolEntry[] = [];
  private policeHelicopter: PoliceHelicopterPoolEntry | null = null;
  private waypointPillar: THREE.Group | null = null;
  private waypointPillarMat: THREE.MeshBasicMaterial | null = null;

  private readonly selectedTrafficIdx = new Int32Array(MAX_VISIBLE_TRAFFIC);
  private readonly selectedTrafficDist = new Float64Array(MAX_VISIBLE_TRAFFIC);
  private readonly selectedPedIdx = new Int32Array(MAX_VISIBLE_PEDESTRIANS);
  private readonly selectedPedDist = new Float64Array(MAX_VISIBLE_PEDESTRIANS);
  private readonly tmpRayDir = new THREE.Vector3();

  private luciaPivotGroup: THREE.Group | null = null;
  private jasonPivotGroup: THREE.Group | null = null;
  private luciaCharMesh: THREE.Group | null = null;
  private jasonCharMesh: THREE.Group | null = null;
  private luciaCarMesh: THREE.Group | null = null;
  private jasonCarMesh: THREE.Group | null = null;
  private luciaCarWheels: THREE.Object3D[] = [];
  private jasonCarWheels: THREE.Object3D[] = [];
  private readonly stolenVehicles = new Map<VehicleHandle, StolenVehicleEntry>();

  private initialized = false;
  private disposed = false;
  private rafId: number | null = null;
  private accumulator = 0;
  private elapsedSec = 0;
  private lastPointerMoveSec = -10;
  private lastFrameTimeMs = 0;
  private lastSimTimeMs = 0;
  private lastFrameDurationMs = 16.6;
  private smoothedFps = 60;
  private cachedGpsRoute: readonly Vec3[] = [];
  private gpsTickCounter = 0;
  private radioIndex = 0;
  private wastedPending = false;
  private wastedTimerSec = 0;

  private nitroFuel = 1.0;
  private nitroWasActive = false;
  private headlightsManualOn = true;
  private cameraPresetIndex = 0;
  private lastLuciaWeapon: WeaponId | null = null;
  private lastJasonWeapon: WeaponId | null = null;
  private activeStuntJumpIdx: number | null = null;
  private stuntPeakAirMeters = 0;
  private mouseSensitivity = 1.0;
  private wasTitleVisible = false;
  private lastDistrictId: DistrictId | null = null;
  private prevActiveRaceSig = '';
  private prevRaceCheckpointKey = '';
  private prevMotionPos: Vec3 | null = null;
  private shopModalOpen = false;

  private readonly resolveTrafficLightPhaseAt = (
    x: number,
    z: number
  ): 'green' | 'yellow' | 'red' => {
    const node = this.ai.roadGraph.findNearestNode({ x, y: 2, z }, 45);
    const state = node ? this.ai.roadGraph.getTrafficLightState(node.id) : null;
    return state ? state.northSouthPhase : 'green';
  };

  private boundKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private boundKeyUp: ((e: KeyboardEvent) => void) | null = null;
  private boundMouseMove: ((e: MouseEvent) => void) | null = null;
  private boundMouseDown: ((e: MouseEvent) => void) | null = null;
  private boundContextMenu: ((e: MouseEvent) => void) | null = null;
  private boundResize: (() => void) | null = null;

  public constructor(options: GameRuntimeOptions = {}) {
    const canvas =
      options.canvas ??
      (typeof document !== 'undefined'
        ? (document.getElementById('game-canvas') as HTMLCanvasElement | null)
        : null) ??
      createDummyCanvas();
    this.canvas = canvas;

    const preferWorkers = options.preferWorkers ?? typeof Worker !== 'undefined';
    this.preferWorkers = preferWorkers;
    const initialQuality = GRAPHICS_PRESETS[options.initialQuality ?? 'high'];

    this.ecsWorld = new ECSWorld();
    this.eventBus = new EventBus(1024);

    this.renderEngine = new RenderEngine({
      canvas,
      preferWebGPU: options.preferWebGPU ?? true,
      initialQuality,
      initialTimeHour: 17.5, // Florida Golden Hour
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
    this.initLivingWorldPools();
    this.setupUICallbacks();
    this.subscribeEvents();
    this.bindInputListeners();

    const hasRealDomCanvas =
      typeof document !== 'undefined' &&
      typeof (this.canvas as { getBoundingClientRect?: unknown }).getBoundingClientRect === 'function';

    if (hasRealDomCanvas) {
      const hasLocalSave =
        typeof globalThis.localStorage !== 'undefined' &&
        globalThis.localStorage.getItem('gta6_vice_save_v1') !== null;
      this.ui.setTitleHasSave(hasLocalSave);
    } else {
      const loadedSave = await this.gameplay.loadFromLocalOrCloud().catch(() => false);
      this.ui.setTitleHasSave(loadedSave);
      this.worldSystem.setCollectedFlamingos(new Set(this.gameplay.getCollectedFlamingos()));
    }

    const availableMissions = this.gameplay.getAvailableMissions();
    const starterMission = availableMissions[0];
    if (
      starterMission &&
      this.gameplay.getActiveMission() === null &&
      !this.gameplay.isAllMissionsCompleted()
    ) {
      this.gameplay.startMission(starterMission.missionId);
    }
    const activeProfile = this.gameplay.getActiveProtagonist();
    this.prevMotionPos = { ...activeProfile.position };
    this.lastDistrictId = computeDistrictAt(activeProfile.position.x, activeProfile.position.z);
    this.refreshGpsRoute(activeProfile.position);

    if (hasRealDomCanvas) {
      this.ui.showTitleScreen();
      this.wasTitleVisible = true;
      this.renderEngine.setTitleOrbitMode(true, TITLE_ORBIT_ANCHOR);
    } else {
      this.ui.showNotification(
        'Welcome to Vice City',
        'WASD Move/Drive • Click Look • F Car • P Phone • H Controls • M Map',
        6000
      );
    }

    this.initialized = true;
  }

  public getGpsRoute(): readonly Vec3[] {
    return this.cachedGpsRoute;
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

    const isPaused =
      this.ui.activeScreen === 'pause_map' ||
      this.ui.activeScreen === 'settings' ||
      this.ui.isPhotoModeActive();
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

    // WASTED detection & automatic Ocean View Safehouse respawn after 2.5s
    if (active.health <= 0 && !this.wastedPending) {
      this.wastedPending = true;
      this.wastedTimerSec = 2.5;
      this.ui.showBanner('WASTED', 'Respawning at Ocean View Safehouse...', 'red', 2500);
    }
    if (this.wastedPending) {
      this.wastedTimerSec -= fixedDt;
      if (this.wastedTimerSec <= 0) {
        this.wastedPending = false;
        this.gameplay.protagonists.respawnAtSafehouse();
        this.ai.clearWantedLevel();
        this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
      }
    }

    // Nitro fuel drain/recharge & physics boost
    const drivingActive = activeVeh !== null;
    const nitroActive = drivingActive && this.input.sprint && this.input.forward && this.nitroFuel > 0.02;
    if (nitroActive) {
      this.nitroFuel = Math.max(0, this.nitroFuel - 0.28 * fixedDt);
      this.physics.setVehicleBoost(activeVeh, true);
      if (!this.nitroWasActive) {
        this.audio.playNitroWhoosh();
      }
    } else {
      if (activeVeh !== null) {
        this.physics.setVehicleBoost(activeVeh, false);
      }
      this.nitroFuel = Math.min(1, this.nitroFuel + 0.14 * fixedDt);
    }
    this.nitroWasActive = nitroActive;

    // 5 Stunt Jump Ramps detection while driving
    if (activeVeh !== null) {
      const vehTel = this.physics.getVehicleTelemetry(activeVeh);
      const speedKmh = vehTel?.speedKmh ?? 0;
      const groundY = this.worldSystem.getGroundHeightAt(active.position.x, active.position.z);

      if (this.activeStuntJumpIdx === null) {
        if (speedKmh > 25) {
          for (let i = 0; i < STUNT_JUMPS.length; i++) {
            const jump = STUNT_JUMPS[i];
            if (!jump) continue;
            const dist = Math.hypot(active.position.x - jump.position.x, active.position.z - jump.position.z);
            const heightAboveBase = active.position.y - jump.position.y;
            if (dist < 18 && heightAboveBase > 1.6) {
              this.activeStuntJumpIdx = i;
              this.stuntPeakAirMeters = heightAboveBase;
              break;
            }
          }
        }
      } else {
        const jump = STUNT_JUMPS[this.activeStuntJumpIdx];
        if (jump) {
          const heightAboveBase = active.position.y - jump.position.y;
          if (heightAboveBase > this.stuntPeakAirMeters) {
            this.stuntPeakAirMeters = heightAboveBase;
          }
          const nearGround = active.position.y - groundY < 1.15;
          if (nearGround) {
            const travelDist = Math.hypot(
              active.position.x - jump.position.x,
              active.position.z - jump.position.z
            );
            if (this.stuntPeakAirMeters > 1.6 && travelDist >= jump.landingMinDistance * 0.5) {
              if (this.gameplay.awardStuntJump(jump.id, jump.rewardCash)) {
                this.ui.showBanner(
                  'STUNT JUMP COMPLETED!',
                  `${jump.name} (+$${jump.rewardCash})`,
                  'cyan',
                  3200
                );
                this.audio.playFanfare('stunt');
                this.audio.playCashChime();
              }
            }
            this.activeStuntJumpIdx = null;
            this.stuntPeakAirMeters = 0;
          }
        } else {
          this.activeStuntJumpIdx = null;
          this.stuntPeakAirMeters = 0;
        }
      }
    } else {
      this.activeStuntJumpIdx = null;
      this.stuntPeakAirMeters = 0;
    }

    const wantedState = this.ai.getWantedState();
    if (wantedState.level > 0) {
      this.gameplay.recordWantedLevel(wantedState.level);
    }

    if (activeVeh !== null && this.prevMotionPos !== null) {
      const dx = active.position.x - this.prevMotionPos.x;
      const dz = active.position.z - this.prevMotionPos.z;
      const movedMeters = Math.hypot(dx, dz);
      if (movedMeters > 0.01 && movedMeters < 80) {
        this.gameplay.recordDistanceDriven(movedMeters);
      }
    }
    this.prevMotionPos = { ...active.position };

    // 10 Vice Flamingo Collectibles pickup detection
    for (let i = 0; i < COLLECTIBLES.length; i++) {
      const c = COLLECTIBLES[i];
      if (!c) continue;
      const dx = active.position.x - c.position.x;
      const dz = active.position.z - c.position.z;
      const dy = Math.abs(active.position.y - c.position.y);
      if (dx * dx + dz * dz < 3.5 * 3.5 && dy < 3.0) {
        if (this.gameplay.collectFlamingo(c.id)) {
          const collected = new Set(this.gameplay.getCollectedFlamingos());
          this.worldSystem.setCollectedFlamingos(collected);
          this.audio.playCollectibleChime();
          this.audio.playCashChime();
          this.ui.showBanner(
            'VICE FLAMINGO FOUND',
            `${c.name} • ${collected.size}/${COLLECTIBLES.length} (+$1,000)`,
            'pink',
            3600
          );
        }
      }
    }

    // Street Races 3D checkpoint beacon & HUD sync (gameplay.fixedUpdate steps races)
    const activeRace = this.gameplay.getActiveRace();
    const cpKey = activeRace ? `${activeRace.raceId}:${activeRace.currentCheckpointIndex}` : '';
    if (cpKey !== this.prevRaceCheckpointKey) {
      this.prevRaceCheckpointKey = cpKey;
      this.worldSystem.setRaceCheckpoint(
        activeRace?.currentCheckpoint ?? null,
        activeRace?.nextCheckpoint ?? null
      );
      this.refreshGpsRoute(active.position);
    }
    if (activeRace) {
      this.ui.setRaceHudState({
        raceId: activeRace.raceId,
        title: activeRace.title,
        checkpointIndex: activeRace.currentCheckpointIndex,
        totalCheckpoints: activeRace.totalCheckpoints,
        elapsedSec: activeRace.elapsedSeconds,
        parSeconds: activeRace.parTimeSeconds,
      });
      this.prevActiveRaceSig = activeRace.raceId;
    } else if (this.prevActiveRaceSig !== '') {
      this.prevActiveRaceSig = '';
      this.ui.setRaceHudState(null);
    }

    this.eventBus.flush();
  }

  public renderInterpolated(frameDt: number, alpha: number): void {
    this.elapsedSec += Math.min(Math.max(0, frameDt), 0.1);

    const titleVisible = this.ui.isTitleScreenVisible();
    if (titleVisible !== this.wasTitleVisible) {
      this.wasTitleVisible = titleVisible;
      this.renderEngine.setTitleOrbitMode(titleVisible, TITLE_ORBIT_ANCHOR);
    }

    for (let i = 0; i < this.trackedEntities.length; i++) {
      const eid = this.trackedEntities[i];
      if (eid === undefined) continue;
      if (this.ecsWorld.getInterpolatedTransform(eid, alpha, this.tmpPos, this.tmpRot)) {
        this.renderEngine.setEntityTransform(eid, this.tmpPos, this.tmpRot);
      }
    }

    for (const stolen of this.stolenVehicles.values()) {
      if (this.ecsWorld.getInterpolatedTransform(stolen.entityId, alpha, this.tmpPos, this.tmpRot)) {
        this.renderEngine.setEntityTransform(stolen.entityId, this.tmpPos, this.tmpRot);
      }
    }

    this.syncProtagonistVisuals(frameDt, alpha);
    this.syncLivingWorldPools(frameDt);
    this.worldSystem.syncTrafficLights(this.resolveTrafficLightPhaseAt);
    if (!titleVisible) {
      this.updateCameraFollow(frameDt, alpha);
    }

    const active = this.gameplay.getActiveProtagonist();
    const district = computeDistrictAt(active.position.x, active.position.z);
    const districtLabel = DISTRICT_LABELS[district] ?? 'Vice City';
    this.ui.setClockAndDistrict(this.renderEngine.timeOfDay.hour, districtLabel);
    if (!titleVisible && district !== this.lastDistrictId) {
      this.lastDistrictId = district;
      this.ui.showDistrictBanner(districtLabel.toUpperCase(), 'VICE CITY • LEONIDA', 2800);
    } else if (titleVisible) {
      this.lastDistrictId = district;
    }

    this.worldSystem.update(frameDt, alpha);
    this.renderEngine.render(alpha, frameDt);
    this.updateAudioFrame();
    this.pushHudSnapshot(alpha);
    this.ui.setNitroLevel(this.nitroFuel);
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
    this.disposeLivingWorldPools();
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

    const luciaPivot = new THREE.Group();
    const luciaMesh = createProceduralCharacterMesh('lucia');
    luciaMesh.position.y = -0.89;
    luciaPivot.add(luciaMesh);
    this.luciaPivotGroup = luciaPivot;
    this.luciaCharMesh = luciaMesh;
    this.renderEngine.registerEntityMesh(lucia.entityId, luciaPivot);
    this.trackedEntities.push(lucia.entityId);

    const jasonPivot = new THREE.Group();
    const jasonMesh = createProceduralCharacterMesh('jason');
    jasonMesh.position.y = -0.89;
    jasonPivot.add(jasonMesh);
    this.jasonPivotGroup = jasonPivot;
    this.jasonCharMesh = jasonMesh;
    this.renderEngine.registerEntityMesh(jason.entityId, jasonPivot);
    this.trackedEntities.push(jason.entityId);

    if (lucia.personalVehicleEntityId !== null) {
      const carPivot = new THREE.Group();
      const luciaCar = createProceduralVehicleMesh('sports_classic', 0xff2e97);
      luciaCar.position.y = -0.72;
      carPivot.add(luciaCar);
      this.luciaCarMesh = luciaCar;
      this.luciaCarWheels = this.extractWheels(luciaCar);
      this.renderEngine.registerEntityMesh(lucia.personalVehicleEntityId, carPivot);
      this.trackedEntities.push(lucia.personalVehicleEntityId);
    }

    if (jason.personalVehicleEntityId !== null) {
      const carPivot = new THREE.Group();
      const jasonCar = createProceduralVehicleMesh('muscle', 0x00d9ff);
      jasonCar.position.y = -0.72;
      carPivot.add(jasonCar);
      this.jasonCarMesh = jasonCar;
      this.jasonCarWheels = this.extractWheels(jasonCar);
      this.renderEngine.registerEntityMesh(jason.personalVehicleEntityId, carPivot);
      this.trackedEntities.push(jason.personalVehicleEntityId);
    }
  }

  private extractWheels(vehicleMesh: THREE.Object3D): THREE.Object3D[] {
    const wheels: THREE.Object3D[] = [];
    for (let i = 0; i < 4; i++) {
      const w = vehicleMesh.getObjectByName(`wheel_${i}`);
      if (w) wheels.push(w);
    }
    return wheels;
  }

  private initLivingWorldPools(): void {
    this.livingWorldGroup.name = 'living_world_pools';

    for (let i = 0; i < MAX_VISIBLE_TRAFFIC; i++) {
      const vc = TRAFFIC_POOL_CLASSES[i % TRAFFIC_POOL_CLASSES.length] ?? 'sedan';
      const mesh = createProceduralVehicleMesh(vc, 100 + i * 37, { mergeBodyForTraffic: true });
      mesh.visible = false;
      this.livingWorldGroup.add(mesh);
      this.trafficPool.push({ mesh, wheels: this.extractWheels(mesh) });
    }

    for (let i = 0; i < MAX_VISIBLE_PEDESTRIANS; i++) {
      const mesh = createProceduralCharacterMesh('pedestrian', 1000 + i * 29, {
        compactForCrowd: true,
      });
      mesh.visible = false;
      this.livingWorldGroup.add(mesh);
      this.pedPool.push(mesh);
    }

    for (let i = 0; i < MAX_VISIBLE_POLICE_VEHICLES; i++) {
      const vc = i % 3 === 0 ? 'police_interceptor' : 'police_cruiser';
      const mesh = createProceduralVehicleMesh(vc, 500 + i, { mergeBodyForTraffic: true });
      mesh.visible = false;
      this.livingWorldGroup.add(mesh);
      this.policeVehiclePool.push({
        mesh,
        wheels: this.extractWheels(mesh),
        sirenRed: mesh.getObjectByName('siren_red') ?? null,
        sirenBlue: mesh.getObjectByName('siren_blue') ?? null,
        soundHandle: null,
      });
    }

    for (let i = 0; i < MAX_VISIBLE_POLICE_FOOT; i++) {
      const mesh = createProceduralCharacterMesh('police_officer', 700 + i, {
        compactForCrowd: true,
      });
      mesh.visible = false;
      this.livingWorldGroup.add(mesh);
      this.policeFootPool.push({ mesh, soundHandle: null });
    }

    const heliMesh = createProceduralVehicleMesh('helicopter', 900);
    heliMesh.visible = false;
    this.livingWorldGroup.add(heliMesh);
    this.policeHelicopter = {
      mesh: heliMesh,
      rotorMain: heliMesh.getObjectByName('rotor_main') ?? null,
      rotorTail: heliMesh.getObjectByName('rotor_tail') ?? null,
      searchlightCone: heliMesh.getObjectByName('searchlight_cone') ?? null,
      soundHandle: null,
    };

    const pillar = new THREE.Group();
    pillar.name = 'gps_waypoint_pillar';
    const pillarMat = new THREE.MeshBasicMaterial({
      color: 0xff2e97,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.75, 28, 12, 1, true), pillarMat);
    beam.position.y = 14;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.55, 24),
      new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.08;
    pillar.add(beam, ring);
    pillar.visible = false;
    this.livingWorldGroup.add(pillar);
    this.waypointPillar = pillar;
    this.waypointPillarMat = pillarMat;

    this.renderEngine.getScene().add(this.livingWorldGroup);
  }

  private disposeLivingWorldPools(): void {
    for (let i = 0; i < this.policeVehiclePool.length; i++) {
      const slot = this.policeVehiclePool[i];
      if (slot && slot.soundHandle !== null) {
        this.audio.stopSound(slot.soundHandle);
        slot.soundHandle = null;
      }
    }
    for (let i = 0; i < this.policeFootPool.length; i++) {
      const slot = this.policeFootPool[i];
      if (slot && slot.soundHandle !== null) {
        this.audio.stopSound(slot.soundHandle);
        slot.soundHandle = null;
      }
    }
    if (this.policeHelicopter && this.policeHelicopter.soundHandle !== null) {
      this.audio.stopSound(this.policeHelicopter.soundHandle);
      this.policeHelicopter.soundHandle = null;
    }
    for (const stolen of this.stolenVehicles.values()) {
      this.renderEngine.unregisterEntityMesh(stolen.entityId);
    }
    this.stolenVehicles.clear();
    this.renderEngine.getScene().remove(this.livingWorldGroup);
    this.livingWorldGroup.clear();
    this.trafficPool.length = 0;
    this.pedPool.length = 0;
    this.policeVehiclePool.length = 0;
    this.policeFootPool.length = 0;
    this.policeHelicopter = null;
    this.waypointPillar = null;
    this.waypointPillarMat = null;
  }

  private syncProtagonistVisuals(frameDt: number, alpha: number): void {
    const activeId = this.gameplay.activeProtagonistId;
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const inVehicle = activeVeh !== null;

    if (this.luciaPivotGroup) {
      this.luciaPivotGroup.visible = !(activeId === 'lucia' && inVehicle);
    }
    if (this.jasonPivotGroup) {
      this.jasonPivotGroup.visible = !(activeId === 'jason' && inVehicle);
    }

    const luciaHandle = this.gameplay.protagonists.getCharacterHandle('lucia');
    const luciaState = luciaHandle !== null ? this.physics.getCharacterState(luciaHandle) : null;
    if (this.luciaCharMesh) {
      const speed = luciaState ? Math.hypot(luciaState.velocity.x, luciaState.velocity.z) : 0;
      animateCharacterMesh(this.luciaCharMesh, speed, this.elapsedSec);
      const luciaWeapon = this.gameplay.getInventory('lucia').equippedWeapon;
      if (luciaWeapon !== this.lastLuciaWeapon) {
        this.lastLuciaWeapon = luciaWeapon;
        attachWeaponToCharacter(this.luciaCharMesh, luciaWeapon);
      }
    }

    const jasonHandle = this.gameplay.protagonists.getCharacterHandle('jason');
    const jasonState = jasonHandle !== null ? this.physics.getCharacterState(jasonHandle) : null;
    if (this.jasonCharMesh) {
      const speed = jasonState ? Math.hypot(jasonState.velocity.x, jasonState.velocity.z) : 0;
      animateCharacterMesh(this.jasonCharMesh, speed, this.elapsedSec);
      const jasonWeapon = this.gameplay.getInventory('jason').equippedWeapon;
      if (jasonWeapon !== this.lastJasonWeapon) {
        this.lastJasonWeapon = jasonWeapon;
        attachWeaponToCharacter(this.jasonCharMesh, jasonWeapon);
      }
    }

    const luciaProfile = this.gameplay.getProtagonist('lucia');
    const luciaVehHandle = luciaProfile.personalVehicleHandle;
    const luciaVehTel = luciaVehHandle !== null ? this.physics.getVehicleTelemetry(luciaVehHandle) : null;
    if (luciaVehTel) {
      const spin = ((luciaVehTel.speedKmh / 3.6) / 0.35) * frameDt;
      for (let i = 0; i < this.luciaCarWheels.length; i++) {
        const w = this.luciaCarWheels[i];
        if (w) w.rotation.x += spin;
      }
      if (this.luciaCarMesh) {
        applyVehicleDamageVisuals(
          this.luciaCarMesh,
          luciaVehTel.damage,
          activeVeh === luciaVehHandle && this.input.backward
        );
      }
    }

    const jasonProfile = this.gameplay.getProtagonist('jason');
    const jasonVehHandle = jasonProfile.personalVehicleHandle;
    const jasonVehTel = jasonVehHandle !== null ? this.physics.getVehicleTelemetry(jasonVehHandle) : null;
    if (jasonVehTel) {
      const spin = ((jasonVehTel.speedKmh / 3.6) / 0.37) * frameDt;
      for (let i = 0; i < this.jasonCarWheels.length; i++) {
        const w = this.jasonCarWheels[i];
        if (w) w.rotation.x += spin;
      }
      if (this.jasonCarMesh) {
        applyVehicleDamageVisuals(
          this.jasonCarMesh,
          jasonVehTel.damage,
          activeVeh === jasonVehHandle && this.input.backward
        );
      }
    }

    // Update wheels & damage visuals for any carjacked vehicles
    for (const stolen of this.stolenVehicles.values()) {
      const tel = this.physics.getVehicleTelemetry(stolen.handle);
      if (!tel) continue;
      const spin = ((tel.speedKmh / 3.6) / 0.36) * frameDt;
      for (let i = 0; i < stolen.wheels.length; i++) {
        const w = stolen.wheels[i];
        if (w) w.rotation.x += spin;
      }
      applyVehicleDamageVisuals(
        stolen.innerMesh,
        tel.damage,
        activeVeh === stolen.handle && this.input.backward
      );
    }

    // Engine smoke, headlights & nitro flame VFX for active vehicle (personal or stolen)
    const activeProfile = activeId === 'lucia' ? luciaProfile : jasonProfile;
    const stolenActive = activeVeh !== null ? this.stolenVehicles.get(activeVeh) : undefined;
    const activeVehEntityId = stolenActive?.entityId ?? activeProfile.personalVehicleEntityId;
    const activeVehTel =
      activeVeh !== null
        ? this.physics.getVehicleTelemetry(activeVeh)
        : activeId === 'lucia'
          ? luciaVehTel
          : jasonVehTel;

    if (
      activeVehEntityId !== null &&
      this.ecsWorld.getInterpolatedTransform(
        activeVehEntityId,
        alpha,
        this.tmpVehPos,
        this.tmpVehRot
      )
    ) {
      const yaw = yawFromQuat(this.tmpVehRot);
      const fwdX = Math.sin(yaw);
      const fwdZ = Math.cos(yaw);
      const forwardVec: Vec3 = { x: fwdX, y: 0, z: fwdZ };

      if (activeVehTel && activeVehTel.damage.engineHealth < 65) {
        const hoodPos: Vec3 = {
          x: this.tmpVehPos.x + fwdX * 1.45,
          y: this.tmpVehPos.y + 0.45,
          z: this.tmpVehPos.z + fwdZ * 1.45,
        };
        const intensity = Math.min(1, (65 - activeVehTel.damage.engineHealth) / 65);
        this.renderEngine.setVehicleSmoke(hoodPos, intensity);
      } else {
        this.renderEngine.setVehicleSmoke(null, 0);
      }

      if (activeVeh !== null) {
        const lightsOn = this.headlightsManualOn || this.renderEngine.timeOfDay.isNight;
        const bumperPos: Vec3 = {
          x: this.tmpVehPos.x + fwdX * 2.1,
          y: this.tmpVehPos.y + 0.25,
          z: this.tmpVehPos.z + fwdZ * 2.1,
        };
        this.renderEngine.setVehicleHeadlights(bumperPos, forwardVec, lightsOn);

        const tailPos: Vec3 = {
          x: this.tmpVehPos.x - fwdX * 2.25,
          y: this.tmpVehPos.y - 0.15,
          z: this.tmpVehPos.z - fwdZ * 2.25,
        };
        this.renderEngine.setNitroFlame(tailPos, forwardVec, this.nitroWasActive);
      } else {
        this.renderEngine.setVehicleHeadlights(null, forwardVec, false);
        this.renderEngine.setNitroFlame(null, forwardVec, false);
      }
    } else {
      this.renderEngine.setVehicleSmoke(null, 0);
      this.renderEngine.setVehicleHeadlights(null, { x: 0, y: 0, z: 1 }, false);
      this.renderEngine.setNitroFlame(null, { x: 0, y: 0, z: 1 }, false);
    }
  }

  private selectNearestTraffic(
    snapshots: readonly TrafficRenderSnapshot[],
    px: number,
    pz: number
  ): number {
    let count = 0;
    const maxCount = MAX_VISIBLE_TRAFFIC;
    for (let i = 0; i < snapshots.length; i++) {
      const s = snapshots[i];
      if (!s) continue;
      const dx = s.position.x - px;
      const dz = s.position.z - pz;
      const distSq = dx * dx + dz * dz;
      if (count < maxCount) {
        this.selectedTrafficIdx[count] = i;
        this.selectedTrafficDist[count] = distSq;
        count++;
      } else {
        let worstPos = 0;
        let worstDist = this.selectedTrafficDist[0] ?? 0;
        for (let k = 1; k < maxCount; k++) {
          const d = this.selectedTrafficDist[k] ?? 0;
          if (d > worstDist) {
            worstDist = d;
            worstPos = k;
          }
        }
        if (distSq < worstDist) {
          this.selectedTrafficIdx[worstPos] = i;
          this.selectedTrafficDist[worstPos] = distSq;
        }
      }
    }
    return count;
  }

  private selectNearestPedestrians(
    snapshots: readonly PedestrianRenderSnapshot[],
    px: number,
    pz: number
  ): number {
    let count = 0;
    const maxCount = MAX_VISIBLE_PEDESTRIANS;
    for (let i = 0; i < snapshots.length; i++) {
      const s = snapshots[i];
      if (!s) continue;
      const dx = s.position.x - px;
      const dz = s.position.z - pz;
      const distSq = dx * dx + dz * dz;
      if (count < maxCount) {
        this.selectedPedIdx[count] = i;
        this.selectedPedDist[count] = distSq;
        count++;
      } else {
        let worstPos = 0;
        let worstDist = this.selectedPedDist[0] ?? 0;
        for (let k = 1; k < maxCount; k++) {
          const d = this.selectedPedDist[k] ?? 0;
          if (d > worstDist) {
            worstDist = d;
            worstPos = k;
          }
        }
        if (distSq < worstDist) {
          this.selectedPedIdx[worstPos] = i;
          this.selectedPedDist[worstPos] = distSq;
        }
      }
    }
    return count;
  }

  private syncLivingWorldPools(frameDt: number): void {
    const active = this.gameplay.getActiveProtagonist();
    const px = active.position.x;
    const pz = active.position.z;

    // 1. Traffic pool
    const trafficSnaps = this.ai.getTrafficRenderSnapshot();
    const trafficCount = this.selectNearestTraffic(trafficSnaps, px, pz);
    for (let i = 0; i < this.trafficPool.length; i++) {
      const slot = this.trafficPool[i];
      if (!slot) continue;
      if (i < trafficCount) {
        const snap = trafficSnaps[this.selectedTrafficIdx[i] ?? 0];
        if (!snap) {
          slot.mesh.visible = false;
          continue;
        }
        const groundY = this.worldSystem.getGroundHeightAt(snap.position.x, snap.position.z);
        slot.mesh.visible = true;
        slot.mesh.position.set(snap.position.x, groundY, snap.position.z);
        slot.mesh.rotation.set(0, snap.headingRad, 0);
        const wheelSpin = (snap.speedMs / 0.36) * frameDt;
        for (let w = 0; w < slot.wheels.length; w++) {
          const wheel = slot.wheels[w];
          if (wheel) wheel.rotation.x += wheelSpin;
        }
      } else {
        slot.mesh.visible = false;
      }
    }

    // 2. Pedestrian pool
    const pedSnaps = this.ai.getPedestrianRenderSnapshot();
    const pedCount = this.selectNearestPedestrians(pedSnaps, px, pz);
    for (let i = 0; i < this.pedPool.length; i++) {
      const mesh = this.pedPool[i];
      if (!mesh) continue;
      if (i < pedCount) {
        const snap = pedSnaps[this.selectedPedIdx[i] ?? 0];
        if (!snap) {
          mesh.visible = false;
          continue;
        }
        const groundY = this.worldSystem.getGroundHeightAt(snap.position.x, snap.position.z);
        mesh.visible = true;
        mesh.position.set(snap.position.x, groundY, snap.position.z);
        mesh.rotation.set(0, snap.headingRad, 0);
        animateCharacterMesh(mesh, snap.speedMs, this.elapsedSec);
      } else {
        mesh.visible = false;
      }
    }

    // 3. Police units (cruisers, interceptors, foot officers, 5* helicopter + Doppler sirens)
    const policeSnaps = this.ai.getPoliceRenderSnapshot();
    let vehIdx = 0;
    let footIdx = 0;
    let heliSnap: PoliceRenderSnapshot | null = null;
    const flashPhase = Math.floor(this.elapsedSec * 12) % 2 === 0;

    for (let i = 0; i < policeSnaps.length; i++) {
      const snap = policeSnaps[i];
      if (!snap) continue;
      if (snap.unitType === 'police_helicopter') {
        heliSnap = snap;
      } else if (snap.unitType === 'foot_officer') {
        const slot = this.policeFootPool[footIdx];
        if (slot) {
          const groundY = this.worldSystem.getGroundHeightAt(snap.position.x, snap.position.z);
          slot.mesh.visible = true;
          slot.mesh.position.set(snap.position.x, groundY, snap.position.z);
          slot.mesh.rotation.set(0, snap.headingRad, 0);
          animateCharacterMesh(slot.mesh, snap.speedMs, this.elapsedSec);
          footIdx++;
        }
      } else {
        const slot = this.policeVehiclePool[vehIdx];
        if (slot) {
          const groundY = this.worldSystem.getGroundHeightAt(snap.position.x, snap.position.z);
          slot.mesh.visible = true;
          slot.mesh.position.set(snap.position.x, groundY, snap.position.z);
          slot.mesh.rotation.set(0, snap.headingRad, 0);
          const wheelSpin = (snap.speedMs / 0.36) * frameDt;
          for (let w = 0; w < slot.wheels.length; w++) {
            const wheel = slot.wheels[w];
            if (wheel) wheel.rotation.x += wheelSpin;
          }
          if (slot.sirenRed) slot.sirenRed.visible = !snap.sirenActive || flashPhase;
          if (slot.sirenBlue) slot.sirenBlue.visible = !snap.sirenActive || !flashPhase;

          if (snap.sirenActive) {
            const vel: Vec3 = {
              x: Math.sin(snap.headingRad) * snap.speedMs,
              y: 0,
              z: Math.cos(snap.headingRad) * snap.speedMs,
            };
            if (slot.soundHandle === null) {
              slot.soundHandle = this.audio.playSpatialSound({
                soundId: 'police_siren',
                category: 'sfx',
                position: snap.position,
                velocity: vel,
                volume: 0.45,
                loop: true,
                refDistanceMeters: 12,
                maxDistanceMeters: 180,
                enableDoppler: true,
              });
            } else {
              this.audio.updateSpatialSound(slot.soundHandle, snap.position, vel);
            }
          } else if (slot.soundHandle !== null) {
            this.audio.stopSound(slot.soundHandle);
            slot.soundHandle = null;
          }
          vehIdx++;
        }
      }
    }

    for (let i = vehIdx; i < this.policeVehiclePool.length; i++) {
      const slot = this.policeVehiclePool[i];
      if (!slot) continue;
      slot.mesh.visible = false;
      if (slot.soundHandle !== null) {
        this.audio.stopSound(slot.soundHandle);
        slot.soundHandle = null;
      }
    }
    for (let i = footIdx; i < this.policeFootPool.length; i++) {
      const slot = this.policeFootPool[i];
      if (!slot) continue;
      slot.mesh.visible = false;
      if (slot.soundHandle !== null) {
        this.audio.stopSound(slot.soundHandle);
        slot.soundHandle = null;
      }
    }

    if (this.policeHelicopter) {
      const heli = this.policeHelicopter;
      if (heliSnap) {
        heli.mesh.visible = true;
        heli.mesh.position.set(heliSnap.position.x, heliSnap.position.y, heliSnap.position.z);
        heli.mesh.rotation.set(0, heliSnap.headingRad, 0);
        if (heli.rotorMain) heli.rotorMain.rotation.y += frameDt * 24;
        if (heli.rotorTail) heli.rotorTail.rotation.x += frameDt * 32;
        if (heli.searchlightCone && heliSnap.searchlightTarget) {
          const dx = heliSnap.searchlightTarget.x - heliSnap.position.x;
          const dy = heliSnap.searchlightTarget.y - heliSnap.position.y;
          const dz = heliSnap.searchlightTarget.z - heliSnap.position.z;
          const horiz = Math.hypot(dx, dz) || 1;
          heli.searchlightCone.rotation.x = Math.atan2(horiz, -dy) * 0.45;
        }
        if (heli.soundHandle === null) {
          heli.soundHandle = this.audio.playSpatialSound({
            soundId: 'helicopter_rotor',
            category: 'sfx',
            position: heliSnap.position,
            volume: 0.5,
            loop: true,
            refDistanceMeters: 20,
            maxDistanceMeters: 240,
            enableDoppler: true,
          });
        } else {
          this.audio.updateSpatialSound(heli.soundHandle, heliSnap.position);
        }
      } else {
        heli.mesh.visible = false;
        if (heli.soundHandle !== null) {
          this.audio.stopSound(heli.soundHandle);
          heli.soundHandle = null;
        }
      }
    }

    // 4. Waypoint / Mission target glowing 3D pillar
    if (this.waypointPillar) {
      if (this.ui.isTitleScreenVisible()) {
        this.waypointPillar.visible = false;
      } else {
        const mission = this.gameplay.getActiveMission();
        const targetPos =
          this.ui.waypoint !== null
            ? { x: this.ui.waypoint.x, y: 0, z: this.ui.waypoint.y }
            : mission?.currentObjective?.targetPosition ?? null;
        if (targetPos) {
          const groundY = this.worldSystem.getGroundHeightAt(targetPos.x, targetPos.z);
          this.waypointPillar.visible = true;
          this.waypointPillar.position.set(targetPos.x, groundY, targetPos.z);
          const pulse = 1 + Math.sin(this.elapsedSec * 4.5) * 0.14;
          this.waypointPillar.scale.set(pulse, 1, pulse);
          if (this.waypointPillarMat) {
            this.waypointPillarMat.opacity = 0.34 + Math.sin(this.elapsedSec * 4.5) * 0.12;
          }
        } else {
          this.waypointPillar.visible = false;
        }
      }
    }
  }

  private applyPlayerInputToPhysics(): void {
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const activeChar = this.gameplay.protagonists.getCharacterHandle();

    const controlsLocked =
      this.ui.isTitleScreenVisible() ||
      this.ui.activeScreen !== 'hud' ||
      this.shopModalOpen ||
      this.ui.isPhotoModeActive();

    const throttle = !controlsLocked && this.input.forward ? 1 : 0;
    const brake = !controlsLocked && this.input.backward ? 1 : 0;
    const steer = controlsLocked ? 0 : (this.input.left ? 1 : 0) - (this.input.right ? 1 : 0);

    if (activeVeh !== null) {
      this.physics.setVehicleInput(activeVeh, {
        throttle,
        brake,
        steer,
        handbrake: !controlsLocked && this.input.space,
        headlightsOn: this.headlightsManualOn || this.renderEngine.timeOfDay.isNight,
        sirenOn: this.input.sirenOn,
      });
      return;
    }

    if (activeChar !== null) {
      const moveX = controlsLocked ? 0 : (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
      const moveZ = controlsLocked ? 0 : (this.input.forward ? 1 : 0) - (this.input.backward ? 1 : 0);
      this.physics.setCharacterInput(activeChar, {
        moveX,
        moveZ,
        cameraYawRad: this.input.cameraYawRad,
        sprint: !controlsLocked && this.input.sprint,
        jump: !controlsLocked && this.input.space,
        crouchOrCover: !controlsLocked && this.gameplay.isInCover,
        interact: false,
      });
    }
  }

  private updateCameraFollow(frameDt: number, alpha: number): void {
    if (this.gameplay.isSwitchingProtagonist) return;

    const active = this.gameplay.getActiveProtagonist();
    const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
    const inVehicle = activeVeh !== null;

    const activeVehEntityId =
      (activeVeh !== null ? this.stolenVehicles.get(activeVeh)?.entityId : undefined) ??
      active.personalVehicleEntityId;

    // Smooth GTA-style vehicle chase camera alignment when pointer has been idle > 0.4s
    if (
      inVehicle &&
      activeVehEntityId !== null &&
      this.elapsedSec - this.lastPointerMoveSec > 0.4
    ) {
      if (
        this.ecsWorld.getInterpolatedTransform(
          activeVehEntityId,
          alpha,
          this.tmpVehPos,
          this.tmpVehRot
        )
      ) {
        const vehYaw = yawFromQuat(this.tmpVehRot);
        const diff = normalizeAngleDiff(vehYaw, this.input.cameraYawRad);
        const blend = 1 - Math.exp(-3.4 * Math.min(frameDt, 0.1));
        this.input.cameraYawRad += diff * blend;
      }
    }

    const yaw = this.input.cameraYawRad;
    const pitch = this.input.cameraPitchRad;
    const preset = CAMERA_PRESET_ORDER[this.cameraPresetIndex] ?? 'close';

    let dist: number;
    let heightOffset: number;
    if (preset === 'hood') {
      dist = inVehicle ? 0.55 : 1.9;
      heightOffset = inVehicle ? 1.25 : 1.55;
    } else if (preset === 'far') {
      dist = inVehicle ? 9.4 : this.gameplay.isInCover ? 3.8 : 6.0;
      heightOffset = inVehicle ? 2.8 : 1.85;
    } else {
      dist = inVehicle ? 6.8 : this.gameplay.isInCover ? 3.2 : 4.4;
      heightOffset = inVehicle ? 2.1 : 1.55;
    }

    const camPos: Vec3 =
      preset === 'hood' && inVehicle
        ? {
            x: active.position.x + Math.sin(yaw) * 0.45,
            y: active.position.y + 1.25,
            z: active.position.z + Math.cos(yaw) * 0.45,
          }
        : {
            x: active.position.x - Math.sin(yaw) * Math.cos(pitch) * dist,
            y: active.position.y + heightOffset + Math.sin(pitch) * dist,
            z: active.position.z - Math.cos(yaw) * Math.cos(pitch) * dist,
          };

    const target: Vec3 =
      preset === 'hood' && inVehicle
        ? {
            x: active.position.x + Math.sin(yaw) * 18,
            y: active.position.y + 1.15 - Math.sin(pitch) * 4,
            z: active.position.z + Math.cos(yaw) * 18,
          }
        : {
            x: active.position.x,
            y: active.position.y + (inVehicle ? 0.9 : 1.35),
            z: active.position.z,
          };

    this.renderEngine.setCameraState({
      mode:
        preset === 'hood' && inVehicle
          ? 'vehicle_hood'
          : inVehicle
            ? 'vehicle_chase'
            : this.gameplay.isInCover
              ? 'cover'
              : 'third_person',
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
    const activeRace = this.gameplay.getActiveRace();
    const targetPos =
      this.ui.waypoint !== null
        ? { x: this.ui.waypoint.x, y: 0, z: this.ui.waypoint.y }
        : activeRace?.currentCheckpoint ?? mission?.currentObjective?.targetPosition ?? null;

    if (!targetPos) {
      this.cachedGpsRoute = [];
      return;
    }

    this.cachedGpsRoute = this.ai.roadGraph.findPathAStar(origin, targetPos);
  }

  private pushHudSnapshot(alpha: number): void {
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
    const activeIntr = this.worldSystem.getActiveInterior();
    const nearShop =
      activeIntr?.type === 'weapon_shop' ||
      Math.hypot(active.position.x - 245, active.position.z - 124) < 10;
    if (nearShop) {
      prompt = "[E] Ammu-Vice Shop & Pay'n'Spray";
    } else if (activeIntr && activeIntr.type === 'safehouse') {
      prompt = '[E] Rest & Save at Safehouse';
    } else if (activeVeh === null && this.gameplay.isNearPersonalVehicleTrunk()) {
      prompt = '[F] Enter Vehicle  |  [B] Open Trunk Stash';
    } else if (activeVeh !== null) {
      prompt = '[F] Exit  |  [Shift] Nitro  |  [L] Lights  |  [V] Cam';
    } else if (activeIntr) {
      prompt = `Inside ${activeIntr.name}`;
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

    const activeVehEntityId =
      (activeVeh !== null ? this.stolenVehicles.get(activeVeh)?.entityId : undefined) ??
      active.personalVehicleEntityId;
    let playerHeadingRad = this.input.cameraYawRad;
    if (activeVeh !== null && activeVehEntityId !== null) {
      if (
        this.ecsWorld.getInterpolatedTransform(
          activeVehEntityId,
          alpha,
          this.tmpVehPos,
          this.tmpVehRot
        )
      ) {
        playerHeadingRad = yawFromQuat(this.tmpVehRot);
      }
    } else if (charState) {
      const speedXZ = Math.hypot(charState.velocity.x, charState.velocity.z);
      if (speedXZ > 0.25) {
        playerHeadingRad = Math.atan2(charState.velocity.x, charState.velocity.z);
      } else {
        playerHeadingRad = yawFromQuat(charState.rotation);
      }
    }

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
      playerHeadingRad,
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
    this.ui.bindExtendedCallbacks({
      onSetTimeOfDay: (hour) => {
        this.renderEngine.setTimeOfDay(hour);
        this.audio.playUiClick('confirm');
      },
      onSetWeather: (weather) => {
        this.renderEngine.setWeather(weather, 0.4);
        this.audio.playUiClick('confirm');
      },
      onSaveGame: () => {
        void this.gameplay.saveToLocalOrCloud().then(() => {
          this.ui.setTitleHasSave(true);
          this.ui.showNotification('Cloud Save', 'Progress saved to server & local storage.', 2400);
          this.audio.playUiClick('confirm');
        });
      },
      onStartMission: (missionId) => {
        if (this.gameplay.startMission(missionId)) {
          this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
          this.audio.playUiClick('confirm');
        }
      },
    });
    this.ui.setExtendedUICallbacks({
      onStartFreeRoam: () => {
        this.renderEngine.setTitleOrbitMode(false);
        this.ui.setScreen('hud');
        this.audio.playUiClick('confirm');
      },
      onContinueSave: () => {
        void this.gameplay.loadFromLocalOrCloud().then((ok) => {
          this.renderEngine.setTitleOrbitMode(false);
          this.ui.setScreen('hud');
          this.worldSystem.setCollectedFlamingos(new Set(this.gameplay.getCollectedFlamingos()));
          const active = this.gameplay.getActiveProtagonist();
          this.prevMotionPos = { ...active.position };
          this.lastDistrictId = computeDistrictAt(active.position.x, active.position.z);
          this.refreshGpsRoute(active.position);
          if (ok) {
            this.ui.showNotification('Save Loaded', 'Welcome back to Vice City.', 2600);
          }
          this.audio.playUiClick('confirm');
        });
      },
      onReturnToTitle: () => {
        this.ui.setScreen('hud');
        this.ui.showTitleScreen();
        this.renderEngine.setTitleOrbitMode(true, TITLE_ORBIT_ANCHOR);
      },
      onFastTravel: (worldPos: Vec2) => {
        const y = this.worldSystem.getGroundHeightAt(worldPos.x, worldPos.y) + 1.1;
        const target: Vec3 = { x: worldPos.x, y, z: worldPos.y };
        if (this.gameplay.fastTravelTo(target)) {
          this.prevMotionPos = { ...target };
          this.lastDistrictId = computeDistrictAt(target.x, target.z);
          this.refreshGpsRoute(target);
          this.ui.setScreen('hud');
          this.audio.playUiClick('confirm');
          this.ui.showNotification(
            'Fast Travel',
            `Arrived at ${DISTRICT_LABELS[this.lastDistrictId] ?? 'Vice City'}.`,
            2200
          );
        }
      },
      onStartRace: (raceId: string) => {
        if (this.gameplay.startRace(raceId)) {
          this.ui.setScreen('hud');
          const race = this.gameplay.getActiveRace();
          if (race) {
            const cp1 = race.currentCheckpoint;
            const cp2 = race.nextCheckpoint;
            let dx = 0;
            let dz = -1;
            if (cp2) {
              const vx = cp2.x - cp1.x;
              const vz = cp2.z - cp1.z;
              const len = Math.hypot(vx, vz);
              if (len > 0.01) {
                dx = vx / len;
                dz = vz / len;
              }
            }
            const gx = cp1.x - dx * 16;
            const gz = cp1.z - dz * 16;
            const gy = this.worldSystem.getGroundHeightAt(gx, gz) + 0.9;
            const headingRad = Math.atan2(dx, dz);
            const gridPos: Vec3 = { x: gx, y: gy, z: gz };

            const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
            if (activeVeh !== null) {
              this.gameplay.fastTravelTo(gridPos);
              const half = headingRad * 0.5;
              const rot = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
              this.physics.teleportVehicle(activeVeh, gridPos, rot);
              const activeProf = this.gameplay.getActiveProtagonist();
              const vehEid =
                this.stolenVehicles.get(activeVeh)?.entityId ?? activeProf.personalVehicleEntityId;
              if (vehEid !== null) {
                this.ecsWorld.setTransform(vehEid, gridPos, rot);
              }
            } else {
              this.gameplay.requestMechanicDelivery(gridPos, headingRad);
              this.gameplay.fastTravelTo({ x: gx + 2.2, y: gy + 0.3, z: gz });
              void this.gameplay.tryEnterOrExitNearestVehicle();
            }

            this.input.cameraYawRad = headingRad;
            this.lastPointerMoveSec = -10;
            this.prevMotionPos = { ...gridPos };
            this.lastDistrictId = computeDistrictAt(gridPos.x, gridPos.z);
            this.worldSystem.updateStreamingAnchor(gridPos, { x: dx, y: dz });
            this.worldSystem.setRaceCheckpoint(race.currentCheckpoint, race.nextCheckpoint);
            this.refreshGpsRoute(gridPos);
            this.ui.showBanner('STREET RACE', race.title, 'pink', 2800);
          }
          this.audio.playUiClick('confirm');
        }
      },
      onCancelRace: () => {
        this.gameplay.cancelRace();
        this.worldSystem.setRaceCheckpoint(null, null);
        this.ui.setRaceHudState(null);
        this.prevActiveRaceSig = '';
        this.prevRaceCheckpointKey = '';
        this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
      },
      onStartContract: (missionId) => {
        if (this.gameplay.launchContract(missionId)) {
          this.ui.setScreen('hud');
          this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
          this.audio.playUiClick('confirm');
        }
      },
      onBuyWeaponOrAmmo: (weaponId, cost) => {
        const res = this.gameplay.purchaseWeaponOrAmmo(weaponId, cost);
        if (res.ok) {
          this.audio.playCashChime();
          this.ui.showNotification('Ammu-Vice', res.message, 2200);
        } else {
          this.audio.playUiClick('error');
        }
        return res;
      },
      onBuyBodyArmor: (cost) => {
        const res = this.gameplay.buyBodyArmor(cost);
        if (res.ok) {
          this.audio.playCashChime();
        } else {
          this.audio.playUiClick('error');
        }
        return res;
      },
      onPayAndSpray: (cost, paintHex) => {
        const ok = this.gameplay.payAndSprayVehicle(cost);
        if (ok) {
          this.audio.playCashChime();
          const active = this.gameplay.getActiveProtagonist();
          const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
          const stolenMesh =
            activeVeh !== null ? this.stolenVehicles.get(activeVeh)?.innerMesh : undefined;
          const personalMesh = active.id === 'lucia' ? this.luciaCarMesh : this.jasonCarMesh;
          const targetMesh = stolenMesh ?? personalMesh;
          if (targetMesh && paintHex !== undefined) {
            setVehiclePaintColor(targetMesh, paintHex);
          }
          this.ui.showNotification(
            "Pay'n'Spray",
            'Vehicle repaired, resprayed & Wanted cleared!',
            2600
          );
        } else {
          this.audio.playUiClick('error');
        }
        return ok;
      },
      onBribeAuthorities: (cost) => {
        const res = this.gameplay.bribeAuthorities(cost);
        if (res.ok) {
          this.audio.playCashChime();
        } else {
          this.audio.playUiClick('error');
        }
        return res;
      },
      onRequestMechanic: () => {
        const active = this.gameplay.getActiveProtagonist();
        const fwdX = Math.sin(this.input.cameraYawRad);
        const fwdZ = Math.cos(this.input.cameraYawRad);
        const x = active.position.x + fwdX * 6.5;
        const z = active.position.z + fwdZ * 6.5;
        const y = this.worldSystem.getGroundHeightAt(x, z) + 0.85;
        const res = this.gameplay.requestMechanicDelivery({ x, y, z }, this.input.cameraYawRad);
        if (res.ok) {
          this.audio.playUiClick('confirm');
        } else {
          this.audio.playUiClick('error');
        }
        return res;
      },
      onLoadCloudSave: async () => {
        const ok = await this.gameplay.loadFromLocalOrCloud();
        if (ok) {
          this.worldSystem.setCollectedFlamingos(new Set(this.gameplay.getCollectedFlamingos()));
          const active = this.gameplay.getActiveProtagonist();
          this.prevMotionPos = { ...active.position };
          this.lastDistrictId = computeDistrictAt(active.position.x, active.position.z);
          this.refreshGpsRoute(active.position);
          this.ui.setTitleHasSave(true);
          this.audio.playUiClick('confirm');
        }
        return ok;
      },
      onSaveCloud: async () => {
        await this.gameplay.saveToLocalOrCloud();
        this.ui.setTitleHasSave(true);
        this.audio.playUiClick('confirm');
      },
      onSetFovOffset: (deltaDeg) => {
        this.renderEngine.setBaseFovOffset(deltaDeg);
      },
      onSetDensityScales: (trafficScale, pedestrianScale) => {
        this.ai.setDensityScales(trafficScale, pedestrianScale);
      },
      onSetMouseSensitivity: (scale) => {
        this.mouseSensitivity = Math.max(0.2, Math.min(3.0, scale));
      },
      onSetTimeOfDay: (hour) => {
        this.renderEngine.setTimeOfDay(hour);
        this.audio.playUiClick('confirm');
      },
      onSetWeather: (weather) => {
        this.renderEngine.setWeather(weather, 0.4);
        this.audio.playUiClick('confirm');
      },
      onTogglePhotoMode: (active) => {
        if (active) {
          this.audio.playUiClick('confirm');
        }
      },
      getRacesCatalog: (): readonly UIRaceCatalogItem[] =>
        this.gameplay.getAvailableRaces().map((r) => ({
          id: r.raceId,
          title: r.title,
          description: r.description,
          checkpointCount: r.checkpointCount,
          rewardCash: r.rewardCash,
          parSeconds: r.parTimeSeconds,
          bestTimeSec: r.bestTimeSeconds,
        })),
      getContractsCatalog: (): readonly UIContractCatalogItem[] =>
        this.gameplay.getAllContracts().map((m) => ({
          id: m.missionId,
          title: m.title,
          status: m.status,
          rewardCash: m.rewardCash,
          objectiveText: m.currentObjective?.description ?? m.title,
        })),
      getStatsData: () => this.gameplay.getPlayerStats(),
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
        if (p.weaponId === 'grenade_frag') {
          this.renderEngine.spawnImpactSparks(p.origin, true);
        }
      }),
      this.eventBus.on('collision', (p) => {
        if (p.impulse > 20) {
          this.renderEngine.spawnImpactSparks(p.point, p.impulse > 90);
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
        this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
        if (p.status === 'completed') {
          this.audio.playFanfare('mission');
          this.audio.playCashChime();
          if (this.gameplay.isAllMissionsCompleted()) {
            this.ui.showBanner(
              'VICE CITY COMPLETE',
              'All 5 Vice City story missions finished!',
              'cyan',
              5500
            );
          } else {
            this.ui.showBanner('MISSION PASSED', p.objectiveText, 'gold', 4200);
          }
        } else if (p.status === 'failed') {
          this.ui.showBanner('MISSION FAILED', p.objectiveText, 'red', 3500);
        } else {
          this.ui.showNotification('Mission Active', p.objectiveText, 3200);
        }
      }),
      this.gameplay.onRaceEvent((ev) => {
        if (ev.event === 'checkpoint') {
          this.audio.playCheckpointChime();
        } else if (ev.event === 'completed') {
          this.audio.playFanfare('mission');
          this.audio.playCashChime();
          const bestTag = ev.isNewBest ? ' ★ NEW BEST!' : '';
          this.ui.showBanner(
            'RACE COMPLETED',
            `${ev.raceTitle} • ${ev.elapsedSec.toFixed(1)}s (+$${ev.rewardCash.toLocaleString()})${bestTag}`,
            'gold',
            4500
          );
        }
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
      if (
        this.ui.isTitleScreenVisible() ||
        (this.ui.activeScreen !== 'hud' && !this.ui.isPhotoModeActive()) ||
        this.shopModalOpen
      ) {
        return;
      }
      if (document.pointerLockElement !== null || (e.buttons & 1) !== 0 || (e.buttons & 2) !== 0) {
        this.lastPointerMoveSec = this.elapsedSec;
        this.input.cameraYawRad -= e.movementX * 0.0032 * this.mouseSensitivity;
        this.input.cameraPitchRad = Math.max(
          -0.35,
          Math.min(0.85, this.input.cameraPitchRad + e.movementY * 0.0028 * this.mouseSensitivity)
        );
      }
    };
    this.boundMouseDown = (e: MouseEvent) => {
      void this.audio.unlockAudioContext();
      if (
        e.button !== 0 ||
        this.ui.activeScreen !== 'hud' ||
        this.ui.isTitleScreenVisible() ||
        this.ui.isSmartphoneVisible() ||
        this.ui.isPhotoModeActive() ||
        this.shopModalOpen
      ) {
        return;
      }
      // First click on canvas engages pointer lock without firing an accidental shot
      const targetEl = e.target as Node | null;
      if (
        document.pointerLockElement !== this.canvas &&
        (e.buttons & 2) === 0 &&
        (targetEl === this.canvas || targetEl === document.body)
      ) {
        try {
          Promise.resolve(this.canvas.requestPointerLock?.()).catch(() => {
            // Ignore pointer lock rejection in sandboxed frames
          });
        } catch {
          // Ignore synchronous pointer lock errors
        }
        return;
      }

      if (document.pointerLockElement === this.canvas || (e.buttons & 2) !== 0) {
        const cam = this.renderEngine.getCamera();
        this.tmpRayDir.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
        const active = this.gameplay.getActiveProtagonist();
        const muzzlePos: Vec3 = {
          x: active.position.x + this.tmpRayDir.x * 0.65,
          y: active.position.y + 1.45,
          z: active.position.z + this.tmpRayDir.z * 0.65,
        };
        const dirVec: Vec3 = {
          x: this.tmpRayDir.x,
          y: this.tmpRayDir.y,
          z: this.tmpRayDir.z,
        };
        if (this.gameplay.fireActiveWeapon(muzzlePos, dirVec)) {
          const hit = this.physics.raycastSyncCached({
            origin: muzzlePos,
            direction: dirVec,
            maxDistanceMeters: 85,
            collisionMask: 0xffffffff,
            ignoreEntityId: active.entityId,
          });
          const endPoint: Vec3 = hit.hit
            ? hit.point
            : {
                x: muzzlePos.x + dirVec.x * 75,
                y: muzzlePos.y + dirVec.y * 75,
                z: muzzlePos.z + dirVec.z * 75,
              };
          this.renderEngine.spawnTracer(muzzlePos, endPoint);
          this.renderEngine.spawnMuzzleFlash(muzzlePos);
          if (hit.hit) {
            this.renderEngine.spawnImpactSparks(hit.point, false);
            if (hit.entityId !== null) {
              this.ui.flashHitmarker();
            }
          } else {
            // Also check proximity to AI police / pedestrian render snapshots for instant feedback
            const police = this.ai.getPoliceRenderSnapshot();
            for (let i = 0; i < police.length; i++) {
              const p = police[i];
              if (!p) continue;
              const toPx = p.position.x - muzzlePos.x;
              const toPy = p.position.y + 0.9 - muzzlePos.y;
              const toPz = p.position.z - muzzlePos.z;
              const proj = toPx * dirVec.x + toPy * dirVec.y + toPz * dirVec.z;
              if (proj > 0 && proj < 75) {
                const perpSq =
                  toPx * toPx + toPy * toPy + toPz * toPz - proj * proj;
                if (perpSq < 2.25) {
                  this.ui.flashHitmarker();
                  this.renderEngine.spawnImpactSparks(p.position, false);
                  break;
                }
              }
            }
          }
        }
      }
    };
    this.boundContextMenu = (e: MouseEvent) => {
      if (this.ui.activeScreen === 'hud') {
        e.preventDefault();
      }
    };
    this.boundResize = () => {
      this.renderEngine.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('mousemove', this.boundMouseMove);
    window.addEventListener('mousedown', this.boundMouseDown);
    window.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('resize', this.boundResize);
  }

  private unbindInputListeners(): void {
    if (typeof window === 'undefined') return;
    if (this.boundKeyDown) window.removeEventListener('keydown', this.boundKeyDown);
    if (this.boundKeyUp) window.removeEventListener('keyup', this.boundKeyUp);
    if (this.boundMouseMove) window.removeEventListener('mousemove', this.boundMouseMove);
    if (this.boundMouseDown) window.removeEventListener('mousedown', this.boundMouseDown);
    if (this.boundContextMenu) window.removeEventListener('contextmenu', this.boundContextMenu);
    if (this.boundResize) window.removeEventListener('resize', this.boundResize);
  }

  public handleKeyDown(e: { code: string; key: string; shiftKey?: boolean; preventDefault?: () => void }): void {
    if (e.code === 'Escape') {
      if (this.ui.isTitleScreenVisible()) return;
      if (this.ui.isPhotoModeActive()) {
        this.ui.setPhotoMode(false);
        return;
      }
      if (this.ui.isSmartphoneVisible()) {
        this.ui.closeSmartphone();
        return;
      }
      if (this.shopModalOpen) {
        this.shopModalOpen = false;
        this.ui.closeShopModal();
        return;
      }
      if (this.ui.activeScreen !== 'hud') {
        this.ui.setScreen('hud');
        return;
      }
      this.ui.setScreen('pause_map');
      return;
    }

    if (this.ui.isTitleScreenVisible()) {
      return;
    }

    switch (e.code) {
      case 'KeyW':
        this.input.forward = true;
        break;
      case 'KeyP':
      case 'ArrowUp':
        e.preventDefault?.();
        this.ui.toggleSmartphone();
        this.audio.playPhoneBeep();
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
        void this.handleVehicleEnterExitOrCarjack();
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
      case 'KeyT': {
        const nextId: ProtagonistId =
          this.gameplay.activeProtagonistId === 'lucia' ? 'jason' : 'lucia';
        void this.gameplay.switchProtagonist(nextId);
        break;
      }
      case 'KeyG': {
        if (this.gameplay.protagonists.getActiveVehicleHandle() !== null) {
          this.soundCarHorn();
        } else {
          const nextId: ProtagonistId =
            this.gameplay.activeProtagonistId === 'lucia' ? 'jason' : 'lucia';
          void this.gameplay.switchProtagonist(nextId);
        }
        break;
      }
      case 'KeyN':
        if (this.gameplay.protagonists.getActiveVehicleHandle() !== null) {
          this.soundCarHorn();
        }
        break;
      case 'KeyL':
        this.headlightsManualOn = !this.headlightsManualOn;
        if (this.gameplay.protagonists.getActiveVehicleHandle() !== null) {
          const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle()!;
          const stolen = this.stolenVehicles.get(activeVeh);
          if (
            stolen &&
            (stolen.vehicleClass === 'police_cruiser' ||
              stolen.vehicleClass === 'police_interceptor')
          ) {
            this.input.sirenOn = !this.input.sirenOn;
          }
        }
        this.ui.showNotification(
          'Vehicle Lights',
          `Headlights ${this.headlightsManualOn ? 'ON' : 'OFF'}${this.input.sirenOn ? ' • Siren ON' : ''}`,
          1600
        );
        break;
      case 'KeyV': {
        this.cameraPresetIndex = (this.cameraPresetIndex + 1) % CAMERA_PRESET_ORDER.length;
        const label = CAMERA_PRESET_ORDER[this.cameraPresetIndex] ?? 'close';
        this.ui.showNotification(
          'Camera Angle',
          label === 'hood' ? 'Hood / First-Person' : label === 'far' ? 'Far Chase' : 'Close Chase',
          1500
        );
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
        this.ui.setScreen(this.ui.activeScreen === 'pause_map' ? 'hud' : 'pause_map');
        break;
      case 'F3':
        e.preventDefault?.();
        this.ui.toggleDebugTelemetryOverlay();
        break;
      case 'F5':
        e.preventDefault?.();
        void this.gameplay.saveToLocalOrCloud().then(() => {
          this.ui.showNotification('Quick Save', 'Saved to cloud & local storage.', 2200);
        });
        break;
      case 'KeyE': {
        const activeIntr = this.worldSystem.getActiveInterior();
        const activePos = this.gameplay.getActiveProtagonist().position;
        const nearShop =
          activeIntr?.type === 'weapon_shop' ||
          Math.hypot(activePos.x - 245, activePos.z - 124) < 10;
        if (nearShop) {
          this.openAmmuViceShop();
          break;
        }
        const nearSafehouse =
          activeIntr?.type === 'safehouse' ||
          Math.hypot(activePos.x - 245, activePos.z - 48) < 10;
        if (nearSafehouse) {
          void this.gameplay.restAndSaveAtSafehouse().then(() => {
            this.ui.showNotification(
              'Safehouse Rest & Save',
              'Health & armor restored, Wanted cleared (+6h).',
              2800
            );
          });
        }
        break;
      }
      case 'KeyH':
        this.ui.toggleControlsHelp();
        break;
      case 'KeyJ': {
        const avail = this.gameplay.getAvailableMissions();
        const nextMission = avail[0];
        if (nextMission && this.gameplay.startMission(nextMission.missionId)) {
          this.refreshGpsRoute(this.gameplay.getActiveProtagonist().position);
        } else {
          const cur = this.gameplay.getActiveMission();
          this.ui.showNotification(
            'Missions',
            cur ? `Active: ${cur.title}` : 'All Vice Strip missions complete!',
            2200
          );
        }
        break;
      }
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

  private async handleVehicleEnterExitOrCarjack(): Promise<void> {
    const handled = await this.gameplay.tryEnterOrExitNearestVehicle();
    if (handled) {
      return;
    }

    if (this.gameplay.protagonists.getActiveVehicleHandle() !== null) {
      return;
    }

    const active = this.gameplay.getActiveProtagonist();
    const px = active.position.x;
    const pz = active.position.z;
    const maxDistSq = 6.5 * 6.5;

    let bestDistSq = maxDistSq;
    let bestClass: VehicleClass | null = null;
    let bestPos: Vec3 | null = null;
    let bestHeading = 0;
    let bestSeed = 101;

    const traffic = this.ai.getTrafficRenderSnapshot();
    for (let i = 0; i < traffic.length; i++) {
      const t = traffic[i];
      if (!t) continue;
      const dx = t.position.x - px;
      const dz = t.position.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestClass = t.vehicleClass;
        bestPos = {
          x: t.position.x,
          y: this.worldSystem.getGroundHeightAt(t.position.x, t.position.z) + 0.75,
          z: t.position.z,
        };
        bestHeading = t.headingRad;
        bestSeed = 100 + t.colorIndex * 37;
      }
    }

    const police = this.ai.getPoliceRenderSnapshot();
    for (let i = 0; i < police.length; i++) {
      const p = police[i];
      if (!p || (p.unitType !== 'patrol_cruiser' && p.unitType !== 'tactical_interceptor')) {
        continue;
      }
      const dx = p.position.x - px;
      const dz = p.position.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestClass = p.unitType === 'tactical_interceptor' ? 'police_interceptor' : 'police_cruiser';
        bestPos = {
          x: p.position.x,
          y: this.worldSystem.getGroundHeightAt(p.position.x, p.position.z) + 0.75,
          z: p.position.z,
        };
        bestHeading = p.headingRad;
        bestSeed = 500 + i;
      }
    }

    if (bestClass !== null && bestPos !== null) {
      const stolen = await this.gameplay.stealAndEnterVehicle(bestClass, bestPos, bestHeading);
      if (stolen) {
        const pivot = new THREE.Group();
        const innerMesh = createProceduralVehicleMesh(bestClass, bestSeed);
        innerMesh.position.y = -0.68;
        pivot.add(innerMesh);
        this.renderEngine.registerEntityMesh(stolen.entityId, pivot);
        this.stolenVehicles.set(stolen.handle, {
          entityId: stolen.entityId,
          handle: stolen.handle,
          vehicleClass: bestClass,
          pivot,
          innerMesh,
          wheels: this.extractWheels(innerMesh),
        });
        this.ui.showNotification(
          'Vehicle Carjacked',
          `Entered ${bestClass.replace(/_/g, ' ')}`,
          2200
        );
      }
    }
  }

  private soundCarHorn(): void {
    this.audio.playCarHorn();
    const active = this.gameplay.getActiveProtagonist();
    this.ai.notifyGunshot(active.position, 22);
  }

  private openAmmuViceShop(): void {
    const active = this.gameplay.getActiveProtagonist();
    this.shopModalOpen = true;
    this.ui.openShopModal(active.cash, this.gameplay.getInventory(active.id), {
      onBuyWeaponOrAmmo: (weaponId, cost) => {
        const res = this.gameplay.purchaseWeaponOrAmmo(weaponId, cost);
        if (res.ok) {
          this.audio.playCashChime();
          this.ui.showNotification('Ammu-Vice', res.message, 2200);
        } else {
          this.audio.playUiClick('error');
        }
        return res;
      },
      onPayAndSpray: (cost, paintHex) => {
        const ok = this.gameplay.payAndSprayVehicle(cost);
        if (ok) {
          this.audio.playCashChime();
          const activeVeh = this.gameplay.protagonists.getActiveVehicleHandle();
          const stolenMesh =
            activeVeh !== null ? this.stolenVehicles.get(activeVeh)?.innerMesh : undefined;
          const personalMesh = active.id === 'lucia' ? this.luciaCarMesh : this.jasonCarMesh;
          const targetMesh = stolenMesh ?? personalMesh;
          if (targetMesh && paintHex !== undefined) {
            setVehiclePaintColor(targetMesh, paintHex);
          }
          this.ui.showNotification(
            "Pay'n'Spray",
            'Vehicle repaired, resprayed & Wanted cleared!',
            2600
          );
        } else {
          this.audio.playUiClick('error');
        }
        return ok;
      },
      onClose: () => {
        this.shopModalOpen = false;
      },
    });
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
