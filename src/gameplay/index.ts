/**
 * Gameplay domain barrel export.
 */

export { GameplaySystem, createGameplaySystem } from './gameplay-system.js';
export type { GameplaySystemDeps } from './gameplay-system.js';

export { ProtagonistManager } from './protagonist-manager.js';
export type {
  ProtagonistManagerDeps,
  SerializedProtagonistState,
} from './protagonist-manager.js';

export { InventoryManager } from './inventory-manager.js';
export type { MutableWeaponSlot, SerializedInventoryData } from './inventory-manager.js';

export { CombatSystem } from './combat-system.js';
export type { CombatSystemDeps } from './combat-system.js';

export { MissionManager } from './mission-manager.js';
export type {
  MissionManagerDeps,
  OpenWorldEventState,
  PlayerStatsSnapshot,
} from './mission-manager.js';

export { RaceManager } from './race-manager.js';
export type {
  ActiveRaceState,
  RaceCatalogItem,
  RaceDefinition,
  RaceStepEvent,
} from './race-manager.js';

export { WEAPON_CATALOG, WEAPON_IDS, getWeaponSpec, isFirearmCategory } from './weapon-catalog.js';
