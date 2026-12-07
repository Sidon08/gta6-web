/**
 * HUD & UI contracts:
 * Rotatable 2D Minimap with dynamic A* GPS routing, Wanted stars indicator,
 * health/armor/stamina, Weapon Wheel, Radio Wheel, Interactive Pause Map, and Settings.
 */

import type { PoliceVisionCone, WantedLevel } from './ai.js';
import type { InventoryState, MissionState, WeaponSpec } from './gameplay.js';
import type { VehicleRuntimeTelemetry } from './physics.js';
import type {
  GraphicsQuality,
  GraphicsSettings,
  ISystem,
  ProtagonistId,
  RadioStationId,
  TelemetrySnapshot,
  Vec2,
  Vec3,
  WeaponId,
} from './types.js';

export type MinimapMarkerType =
  | 'player'
  | 'other_protagonist'
  | 'personal_vehicle'
  | 'police_unit'
  | 'police_helicopter'
  | 'safehouse'
  | 'club'
  | 'mission'
  | 'waypoint';

export interface MinimapMarker {
  readonly id: string;
  readonly type: MinimapMarkerType;
  readonly position: Vec3;
  readonly headingRad: number;
  readonly label?: string;
}

export interface HudStateSnapshot {
  readonly protagonistId: ProtagonistId;
  readonly protagonistName: string;
  readonly health: number;
  readonly maxHealth: number;
  readonly armor: number;
  readonly maxArmor: number;
  readonly stamina: number;
  readonly cash: number;
  readonly wantedLevel: WantedLevel;
  readonly wantedSearching: boolean;
  readonly wantedCooldownProgress: number;
  readonly lastKnownPosition: Vec3;
  readonly playerPosition: Vec3;
  readonly playerHeadingRad: number;
  readonly cameraYawRad: number;
  readonly vehicleTelemetry: VehicleRuntimeTelemetry | null;
  readonly inventory: InventoryState;
  readonly activeMission: MissionState | null;
  readonly radioStation: RadioStationId;
  readonly gpsRoute: readonly Vec3[];
  readonly minimapMarkers: readonly MinimapMarker[];
  readonly policeCones: readonly PoliceVisionCone[];
  readonly interactionPrompt: string | null;
  readonly telemetry: TelemetrySnapshot;
}

export type UIScreenState =
  | 'hud'
  | 'weapon_wheel'
  | 'radio_wheel'
  | 'trunk_stash'
  | 'pause_map'
  | 'settings';

export interface UICallbacks {
  onSelectWeapon(weaponId: WeaponId): void;
  onSelectRadioStation(stationId: RadioStationId): void;
  onSwitchProtagonist(target: ProtagonistId): void;
  onSetWaypoint(worldPos: Vec2 | null): void;
  onApplyGraphicsQuality(quality: GraphicsQuality, custom?: Partial<GraphicsSettings>): void;
  onSetMasterVolume(volume01: number): void;
  onTransferToTrunk(weaponId: WeaponId): void;
  onRetrieveFromTrunk(weaponId: WeaponId): void;
  onResumeGame(): void;
}

export interface IUISystem extends ISystem {
  readonly activeScreen: UIScreenState;
  readonly waypoint: Vec2 | null;

  bindCallbacks(callbacks: UICallbacks): void;
  setWeaponCatalog(specs: readonly WeaponSpec[]): void;
  setScreen(screen: UIScreenState): void;
  pushHudSnapshot(snapshot: HudStateSnapshot): void;
  showNotification(title: string, message: string, durationMs?: number): void;
  toggleDebugTelemetryOverlay(visible?: boolean): void;
}
