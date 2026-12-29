import type {
  CrimeType,
  EntityId,
  IAISystem,
  IEventBus,
  PedestrianBehaviorState,
  PoliceVisionCone,
  TrafficBehaviorState,
  Vec3,
  WantedLevel,
  WantedState,
  WeatherType,
} from '../core/contracts/index.js';
import { CrowdSystem } from './crowd-system.js';
import type { PedestrianRenderSnapshot } from './crowd-system.js';
import { RoadGraph } from './road-graph.js';
import { TrafficSystem } from './traffic-system.js';
import type { TrafficRenderSnapshot } from './traffic-system.js';
import { WantedSystem } from './wanted-system.js';
import type { PoliceRenderSnapshot } from './wanted-system.js';

export interface AISystemOptions {
  readonly eventBus?: IEventBus | undefined;
  readonly maxTraffic?: number | undefined;
  readonly maxPedestrians?: number | undefined;
  readonly seed?: number | undefined;
  readonly useWorker?: boolean | undefined;
}

/**
 * Unified AI Simulation subsystem coordinating the RoadGraph, TrafficSystem,
 * CrowdSystem (pedestrian FSM/BT), and 1-5 Star WantedSystem.
 */
export class AISystem implements IAISystem {
  public readonly name = 'AISystem';
  public readonly roadGraph: RoadGraph;

  private readonly traffic: TrafficSystem;
  private readonly crowd: CrowdSystem;
  private readonly wanted: WantedSystem;
  private readonly useWorker: boolean;

  private worker: Worker | null = null;
  private initialized = false;
  private tickCounter = 0;

  public constructor(options: AISystemOptions = {}) {
    const seed = options.seed ?? 0x56494345;
    this.roadGraph = new RoadGraph();
    this.traffic = new TrafficSystem(this.roadGraph, options.maxTraffic ?? 40, seed ^ 0x1111);
    this.crowd = new CrowdSystem(this.roadGraph, options.maxPedestrians ?? 72, seed ^ 0x2222);
    this.wanted = new WantedSystem(this.roadGraph, options.eventBus ?? null, seed ^ 0x3333);
    this.useWorker = options.useWorker ?? false;
  }

  public get activeTrafficCount(): number {
    return this.traffic.activeCount;
  }

  public get activePedestrianCount(): number {
    return this.crowd.activeCount;
  }

  public get isWorkerActive(): boolean {
    return this.worker !== null;
  }

  public async init(): Promise<void> {
    this.traffic.init();
    this.crowd.init();
    this.wanted.init();
    this.initialized = true;

    if (this.useWorker) {
      this.tryStartWorker();
    }
  }

  public fixedUpdate(fixedDt: number): void {
    if (!this.initialized) {
      this.traffic.init();
      this.crowd.init();
      this.wanted.init();
      this.initialized = true;
    }

    this.tickCounter++;
    this.roadGraph.updateTrafficLights(fixedDt);
    this.traffic.fixedUpdate(fixedDt);
    this.crowd.fixedUpdate(fixedDt);
    this.wanted.fixedUpdate(fixedDt);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'step',
        tick: this.tickCounter,
        payload: { fixedDt },
      });
    }
  }

  public update(_frameDt: number, _alpha: number): void {
    // AI runs on the deterministic fixedUpdate 60Hz cadence.
  }

  public syncPlayerContext(
    _playerEntityId: EntityId,
    position: Vec3,
    velocity: Vec3,
    inVehicle: boolean
  ): void {
    this.traffic.syncPlayerContext(position, velocity, inVehicle);
    this.crowd.syncPlayerContext(position, velocity, inVehicle);
    this.wanted.syncPlayerContext(position, velocity);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'sync_player',
        tick: this.tickCounter,
        payload: { position, velocity, inVehicle },
      });
    }
  }

  public syncEnvironmentContext(weather: WeatherType, isNight: boolean): void {
    this.crowd.syncEnvironmentContext(weather);
    this.wanted.syncEnvironmentContext(weather, isNight);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'sync_env',
        tick: this.tickCounter,
        payload: { weather, isNight },
      });
    }
  }

  public reportCrime(crime: CrimeType, position: Vec3, offenderEntity: EntityId): void {
    this.wanted.reportCrime(crime, position, offenderEntity);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'report_crime',
        tick: this.tickCounter,
        payload: { crime, position, offenderEntity },
      });
    }
  }

  public notifyGunshot(origin: Vec3, radiusMeters: number): void {
    this.traffic.notifyGunshot(origin, radiusMeters);
    this.crowd.notifyGunshot(origin, radiusMeters);
    this.wanted.notifyGunshot(origin, radiusMeters);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'notify_gunshot',
        tick: this.tickCounter,
        payload: { origin, radiusMeters },
      });
    }
  }

  public clearWantedLevel(): void {
    this.wanted.clearWantedLevel();

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'clear_wanted',
        tick: this.tickCounter,
        payload: null,
      });
    }
  }

  public setWantedLevelDebug(level: WantedLevel): void {
    this.wanted.setWantedLevelDebug(level);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'set_wanted_debug',
        tick: this.tickCounter,
        payload: { level },
      });
    }
  }

  public setDensityScales(trafficScale: number, pedestrianScale: number): void {
    this.traffic.setDensityScale(trafficScale);
    this.crowd.setDensityScale(pedestrianScale);

    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'set_density',
        tick: this.tickCounter,
        payload: { trafficScale, pedestrianScale },
      });
    }
  }

  public getWantedState(): WantedState {
    return this.wanted.getWantedState();
  }

  public getPoliceVisionCones(): readonly PoliceVisionCone[] {
    return this.wanted.getPoliceVisionCones();
  }

  public getTrafficStatesSnapshot(): readonly {
    readonly entityId: EntityId;
    readonly state: TrafficBehaviorState;
    readonly position: Vec3;
  }[] {
    return this.traffic.getTrafficStatesSnapshot();
  }

  public getPedestrianStatesSnapshot(): readonly {
    readonly entityId: EntityId;
    readonly state: PedestrianBehaviorState;
    readonly position: Vec3;
  }[] {
    return this.crowd.getPedestrianStatesSnapshot();
  }

  public getTrafficRenderSnapshot(): readonly TrafficRenderSnapshot[] {
    return this.traffic.getTrafficRenderSnapshot();
  }

  public getPedestrianRenderSnapshot(): readonly PedestrianRenderSnapshot[] {
    return this.crowd.getPedestrianRenderSnapshot();
  }

  public getPoliceRenderSnapshot(): readonly PoliceRenderSnapshot[] {
    return this.wanted.getPoliceRenderSnapshot();
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.postMessage({
        channel: 'ai',
        kind: 'dispose',
        tick: this.tickCounter,
        payload: null,
      });
      this.worker.terminate();
      this.worker = null;
    }
    this.traffic.dispose();
    this.crowd.dispose();
    this.wanted.dispose();
    this.initialized = false;
  }

  private tryStartWorker(): void {
    // Safe fallback in Node/Vitest or environments without Web Worker support
    const isBrowserWorkerCapable =
      typeof Worker !== 'undefined' &&
      typeof window !== 'undefined';
    if (!isBrowserWorkerCapable) return;

    try {
      const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onerror = () => {
        // Fallback silently to in-process deterministic simulation
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
        }
      };
      worker.postMessage({
        channel: 'ai',
        kind: 'init',
        tick: this.tickCounter,
        payload: null,
      });
      this.worker = worker;
    } catch {
      this.worker = null;
    }
  }
}
