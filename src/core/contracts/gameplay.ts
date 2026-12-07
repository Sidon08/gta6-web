/**
 * Gameplay & Combat contracts:
 * Dual Protagonist Switch (Lucia & Jason with aerial camera transition),
 * Weapon Wheel, ballistics/recoil/reload, cover system, personal vehicle trunk stash,
 * and open-world missions/events.
 */

import type {
  EntityId,
  ISystem,
  MissionId,
  ProtagonistId,
  Vec3,
  VehicleHandle,
  WeaponId,
} from './types.js';

export interface ProtagonistProfile {
  readonly id: ProtagonistId;
  readonly displayName: string;
  readonly entityId: EntityId;
  readonly personalVehicleEntityId: EntityId | null;
  readonly personalVehicleHandle: VehicleHandle | null;
  readonly health: number;
  readonly maxHealth: number;
  readonly armor: number;
  readonly maxArmor: number;
  readonly cash: number;
  readonly position: Vec3;
}

export type WeaponCategory =
  | 'unarmed'
  | 'handgun'
  | 'smg'
  | 'shotgun'
  | 'rifle'
  | 'sniper'
  | 'melee'
  | 'throwable';

export interface WeaponSpec {
  readonly id: WeaponId;
  readonly name: string;
  readonly category: WeaponCategory;
  readonly damage: number;
  readonly fireRateRpm: number;
  readonly magazineSize: number;
  readonly reloadTimeSeconds: number;
  readonly rangeMeters: number;
  readonly spreadRad: number;
  readonly recoilKickPitchRad: number;
  readonly recoilKickYawRad: number;
  readonly muzzleVelocityMs: number;
  readonly automatic: boolean;
}

export interface WeaponSlotState {
  readonly weaponId: WeaponId;
  readonly ammoInMag: number;
  readonly reserveAmmo: number;
  readonly isReloading: boolean;
  readonly reloadProgress: number;
}

export interface InventoryState {
  readonly equippedWeapon: WeaponId;
  readonly slots: readonly WeaponSlotState[];
  readonly trunkStash: readonly WeaponSlotState[];
}

export interface CoverPoint {
  readonly id: string;
  readonly position: Vec3;
  readonly normal: Vec3;
  readonly heightMeters: number;
  readonly isLowCover: boolean;
}

export type MissionStatus = 'available' | 'active' | 'completed' | 'failed';

export interface MissionObjective {
  readonly id: string;
  readonly description: string;
  readonly targetPosition: Vec3 | null;
  readonly isCompleted: boolean;
}

export interface MissionState {
  readonly missionId: MissionId;
  readonly title: string;
  readonly status: MissionStatus;
  readonly currentObjective: MissionObjective | null;
  readonly rewardCash: number;
}

export interface IGameplaySystem extends ISystem {
  readonly activeProtagonistId: ProtagonistId;
  readonly isSwitchingProtagonist: boolean;
  readonly isInCover: boolean;

  getProtagonist(id: ProtagonistId): ProtagonistProfile;
  getActiveProtagonist(): ProtagonistProfile;
  switchProtagonist(targetId: ProtagonistId): Promise<boolean>;

  getWeaponSpec(weaponId: WeaponId): WeaponSpec;
  getInventory(protagonistId?: ProtagonistId): InventoryState;
  selectWeapon(weaponId: WeaponId): void;
  fireActiveWeapon(aimOrigin: Vec3, aimDirection: Vec3): boolean;
  reloadActiveWeapon(): boolean;

  transferWeaponToTrunk(weaponId: WeaponId): boolean;
  retrieveWeaponFromTrunk(weaponId: WeaponId): boolean;
  isNearPersonalVehicleTrunk(): boolean;

  tryEnterOrExitNearestVehicle(): Promise<boolean>;
  toggleCover(): boolean;

  startMission(missionId: MissionId): boolean;
  getActiveMission(): MissionState | null;
  getAvailableMissions(): readonly MissionState[];
  saveToLocalOrCloud(): Promise<void>;
}
