import type {
  CrimeType,
  EntityId,
  PoliceVisionCone,
  Vec3,
  WantedLevel,
  WantedState,
  WeatherType,
  WorkerMessageEnvelope,
} from '../core/contracts/index.js';
import { AISystem } from './ai-system.js';

export type AIWorkerCommand =
  | WorkerMessageEnvelope<'init', null>
  | WorkerMessageEnvelope<'step', { readonly fixedDt: number }>
  | WorkerMessageEnvelope<
      'sync_player',
      { readonly position: Vec3; readonly velocity: Vec3; readonly inVehicle: boolean }
    >
  | WorkerMessageEnvelope<'sync_env', { readonly weather: WeatherType; readonly isNight: boolean }>
  | WorkerMessageEnvelope<
      'report_crime',
      { readonly crime: CrimeType; readonly position: Vec3; readonly offenderEntity: EntityId }
    >
  | WorkerMessageEnvelope<'notify_gunshot', { readonly origin: Vec3; readonly radiusMeters: number }>
  | WorkerMessageEnvelope<'clear_wanted', null>
  | WorkerMessageEnvelope<'set_wanted_debug', { readonly level: WantedLevel }>
  | WorkerMessageEnvelope<
      'set_density',
      { readonly trafficScale: number; readonly pedestrianScale: number }
    >
  | WorkerMessageEnvelope<'dispose', null>;

export type AIWorkerEvent =
  | WorkerMessageEnvelope<'ready', { readonly nodeCount: number; readonly edgeCount: number }>
  | WorkerMessageEnvelope<
      'snapshot',
      {
        readonly wanted: WantedState;
        readonly policeCones: readonly PoliceVisionCone[];
        readonly activeTrafficCount: number;
        readonly activePedestrianCount: number;
      }
    >;

export interface AIWorkerRuntime {
  readonly system: AISystem;
  handleMessage(message: AIWorkerCommand): Promise<AIWorkerEvent | null>;
}

/**
 * Creates a deterministic AI worker message handler that works identically
 * inside a browser Web Worker and in headless Node / Vitest environments.
 */
export function createAIWorkerRuntime(seed?: number): AIWorkerRuntime {
  const system = new AISystem({
    useWorker: false,
    ...(seed !== undefined ? { seed } : {}),
  });

  return {
    system,
    async handleMessage(message: AIWorkerCommand): Promise<AIWorkerEvent | null> {
      switch (message.kind) {
        case 'init': {
          await system.init();
          return {
            channel: 'ai',
            kind: 'ready',
            tick: message.tick,
            payload: {
              nodeCount: system.roadGraph.getAllNodes().length,
              edgeCount: system.roadGraph.getAllEdges().length,
            },
          };
        }
        case 'step': {
          system.fixedUpdate(message.payload.fixedDt);
          return {
            channel: 'ai',
            kind: 'snapshot',
            tick: message.tick,
            payload: {
              wanted: system.getWantedState(),
              policeCones: system.getPoliceVisionCones(),
              activeTrafficCount: system.activeTrafficCount,
              activePedestrianCount: system.activePedestrianCount,
            },
          };
        }
        case 'sync_player': {
          system.syncPlayerContext(
            0 as EntityId,
            message.payload.position,
            message.payload.velocity,
            message.payload.inVehicle
          );
          return null;
        }
        case 'sync_env': {
          system.syncEnvironmentContext(message.payload.weather, message.payload.isNight);
          return null;
        }
        case 'report_crime': {
          system.reportCrime(
            message.payload.crime,
            message.payload.position,
            message.payload.offenderEntity
          );
          return null;
        }
        case 'notify_gunshot': {
          system.notifyGunshot(message.payload.origin, message.payload.radiusMeters);
          return null;
        }
        case 'clear_wanted': {
          system.clearWantedLevel();
          return null;
        }
        case 'set_wanted_debug': {
          system.setWantedLevelDebug(message.payload.level);
          return null;
        }
        case 'set_density': {
          system.setDensityScales(
            message.payload.trafficScale,
            message.payload.pedestrianScale
          );
          return null;
        }
        case 'dispose': {
          system.dispose();
          return null;
        }
      }
    },
  };
}

// Attach DedicatedWorkerGlobalScope listener only in actual browser Web Worker runtime
interface WorkerScopeLike {
  postMessage(message: unknown): void;
  onmessage: ((event: { readonly data: AIWorkerCommand }) => void) | null;
  document?: unknown;
  window?: unknown;
}

const isDedicatedWorkerScope =
  typeof self !== 'undefined' &&
  typeof (self as unknown as WorkerScopeLike).postMessage === 'function' &&
  typeof (self as unknown as WorkerScopeLike).document === 'undefined' &&
  typeof (self as unknown as WorkerScopeLike).window === 'undefined' &&
  typeof (globalThis as { readonly process?: unknown }).process === 'undefined';

if (isDedicatedWorkerScope) {
  const workerScope = self as unknown as WorkerScopeLike;
  const runtime = createAIWorkerRuntime();
  workerScope.onmessage = (event) => {
    void runtime.handleMessage(event.data).then((reply) => {
      if (reply !== null) {
        workerScope.postMessage(reply);
      }
    });
  };
}
