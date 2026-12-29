import { PhysicsSimulationCore } from './simulation-core.js';
import type {
  PhysicsWorkerRequest,
  PhysicsWorkerResponse,
} from './types.js';

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<PhysicsWorkerRequest>) => void) | null;
  postMessage(message: PhysicsWorkerResponse, transfer?: Transferable[]): void;
}

const isWorkerContext =
  typeof globalThis !== 'undefined' &&
  typeof (globalThis as { document?: unknown }).document === 'undefined' &&
  typeof (globalThis as { postMessage?: unknown }).postMessage === 'function';

let core: PhysicsSimulationCore | null = null;

function sendResponse(
  scope: WorkerScopeLike,
  response: PhysicsWorkerResponse,
  transfer?: Transferable[]
): void {
  if (transfer !== undefined && transfer.length > 0) {
    scope.postMessage(response, transfer);
  } else {
    scope.postMessage(response);
  }
}

async function handleMessage(
  scope: WorkerScopeLike,
  msg: PhysicsWorkerRequest
): Promise<void> {
  switch (msg.type) {
    case 'init': {
      try {
        core = new PhysicsSimulationCore({
          transformSAB: msg.payload.transformSAB,
          wheelSAB: msg.payload.wheelSAB,
          heightWaterSAB: msg.payload.heightWaterSAB,
          maxEntities: msg.payload.maxEntities,
          maxVehicles: msg.payload.maxVehicles,
          fixedStepSeconds: msg.payload.fixedStepSeconds,
        });
        const innerMode = await core.init(false);
        const mode = innerMode === 'main-rapier' ? 'worker-rapier' : innerMode;
        sendResponse(scope, {
          type: 'init:ready',
          requestId: msg.requestId,
          mode,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        sendResponse(scope, {
          type: 'init:error',
          requestId: msg.requestId,
          message,
        });
      }
      break;
    }

    case 'step': {
      if (core === null) return;
      const result = core.step(msg.dt);
      const sabBuffers = core.getSABBuffers();

      if (sabBuffers.isShared) {
        sendResponse(scope, {
          type: 'step:done',
          output: {
            tick: result.tick,
            stepDurationMs: result.stepDurationMs,
            vehicleTelemetry: result.vehicleTelemetry,
            characterStates: result.characterStates,
            collisions: result.collisions,
            damagedVehicles: result.damagedVehicles,
          },
        });
      } else {
        const transformCopy = new Float32Array(core.getActiveReadTransformBuffer());
        const wheelCopy = new Float32Array(core.getWheelBufferView());
        sendResponse(
          scope,
          {
            type: 'step:done',
            output: {
              tick: result.tick,
              stepDurationMs: result.stepDurationMs,
              vehicleTelemetry: result.vehicleTelemetry,
              characterStates: result.characterStates,
              collisions: result.collisions,
              damagedVehicles: result.damagedVehicles,
              transformFallback: transformCopy,
              activeEntityCount: result.activeEntityCount,
              wheelFallback: wheelCopy,
            },
          },
          [transformCopy.buffer, wheelCopy.buffer]
        );
      }
      break;
    }

    case 'createVehicle': {
      if (core === null) return;
      const bodyHandle = core.createVehicle(
        msg.entityId,
        msg.handle,
        msg.spec,
        msg.position,
        msg.rotation,
        msg.slotIndex
      );
      sendResponse(scope, {
        type: 'vehicle:created',
        requestId: msg.requestId,
        handle: msg.handle,
        bodyHandle,
      });
      break;
    }

    case 'destroyVehicle': {
      core?.destroyVehicle(msg.handle);
      break;
    }

    case 'setVehicleInput': {
      core?.setVehicleInput(msg.handle, msg.input);
      break;
    }

    case 'setVehicleBoost': {
      core?.setVehicleBoost(msg.handle, msg.active);
      break;
    }

    case 'repairVehicle': {
      if (core === null) return;
      const telemetry = core.repairVehicle(msg.handle);
      if (telemetry !== null) {
        sendResponse(scope, {
          type: 'vehicle:telemetry',
          telemetry,
        });
      }
      break;
    }

    case 'vehicle:teleport': {
      if (core === null) return;
      const telemetry = core.teleportVehicle(msg.handle, msg.position, msg.rotation);
      if (telemetry !== null) {
        sendResponse(scope, {
          type: 'vehicle:telemetry',
          telemetry,
        });
      }
      break;
    }

    case 'createCharacter': {
      if (core === null) return;
      const bodyHandle = core.createCharacter(
        msg.entityId,
        msg.handle,
        msg.position,
        msg.radiusMeters,
        msg.heightMeters,
        msg.slotIndex
      );
      sendResponse(scope, {
        type: 'character:created',
        requestId: msg.requestId,
        handle: msg.handle,
        bodyHandle,
      });
      break;
    }

    case 'destroyCharacter': {
      core?.destroyCharacter(msg.handle);
      break;
    }

    case 'setCharacterInput': {
      core?.setCharacterInput(msg.handle, msg.input);
      break;
    }

    case 'triggerRagdoll': {
      core?.triggerRagdoll(msg.handle, msg.impulse);
      break;
    }

    case 'recoverFromRagdoll': {
      core?.recoverFromRagdoll(msg.handle);
      break;
    }

    case 'character:teleport': {
      if (core === null) return;
      const state = core.teleportCharacter(msg.handle, msg.position);
      if (state !== null) {
        sendResponse(scope, {
          type: 'character:state',
          state,
        });
      }
      break;
    }

    case 'mountCharacter': {
      core?.mountCharacterInVehicle(msg.character, msg.vehicle, msg.seatIndex);
      break;
    }

    case 'dismountCharacter': {
      core?.dismountCharacterFromVehicle(msg.character);
      break;
    }

    case 'registerChunk': {
      core?.registerStaticChunkCollider(
        msg.chunkKey,
        msg.vertices,
        msg.indices,
        msg.material
      );
      break;
    }

    case 'unregisterChunk': {
      core?.unregisterStaticChunkCollider(msg.chunkKey);
      break;
    }

    case 'setRoadWetness': {
      core?.setRoadWetness(msg.wetness);
      break;
    }

    case 'setHeightWaterSAB': {
      core?.setHeightWaterSAB(msg.sab);
      break;
    }

    case 'raycast': {
      if (core === null) return;
      const hit = core.raycastSync(msg.query);
      sendResponse(scope, {
        type: 'raycast:result',
        requestId: msg.requestId,
        hit,
      });
      break;
    }

    case 'applyImpulse': {
      core?.applyImpulse(msg.entityId, msg.impulse, msg.worldPoint);
      break;
    }

    case 'dispose': {
      core?.dispose();
      core = null;
      break;
    }
  }
}

if (isWorkerContext) {
  const scope = globalThis as unknown as WorkerScopeLike;
  scope.onmessage = (event: MessageEvent<PhysicsWorkerRequest>) => {
    void handleMessage(scope, event.data);
  };
}
