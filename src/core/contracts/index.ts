/**
 * Frozen Contract Barrel (Phase 1 Output).
 * All Phase 2 Swarm agents code against this surface.
 */

export const CONTRACT_VERSION = '1.0.0' as const;

export type * from './types.js';
export { PERFORMANCE_BUDGET } from './types.js';

export type * from './ecs.js';
export {
  ECS_LIMITS,
  ComponentFlags,
  TRANSFORM_SAB_LAYOUT,
  WHEEL_SAB_LAYOUT,
  RingCommandType,
  calculateTransformSABByteLength,
  calculateWheelSABByteLength,
} from './ecs.js';

export type * from './engine.js';
export type * from './physics.js';
export type * from './world.js';
export { WORLD_BOUNDS } from './world.js';
export type * from './ai.js';
export type * from './gameplay.js';
export type * from './audio.js';
export type * from './ui.js';
