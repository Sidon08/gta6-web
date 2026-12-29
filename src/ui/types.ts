import type { MissionId, Vec2, WeaponId, WeatherType } from '../core/contracts/types.js';

export type BannerAccent = 'gold' | 'pink' | 'red' | 'cyan';

export type PauseTabId =
  | 'map'
  | 'contracts'
  | 'stats'
  | 'shop'
  | 'audio'
  | 'graphics'
  | 'controls'
  | 'save';

export interface UIExtendedCallbacks {
  onSetTimeOfDay(hour: number): void;
  onSetWeather(weather: WeatherType): void;
  onSaveGame(): void;
  onStartMission(missionId: MissionId): void;
}

export interface UIShopCallbacks {
  onBuyWeaponOrAmmo(
    weaponId: WeaponId,
    cost: number
  ): { readonly ok: boolean; readonly message: string };
  onPayAndSpray(cost: number, paintHex?: number): boolean;
  onClose(): void;
}

export interface UIRaceHudState {
  readonly raceId: string;
  readonly title: string;
  readonly checkpointIndex: number;
  readonly totalCheckpoints: number;
  readonly elapsedSec: number;
  readonly parSeconds: number;
}

export interface UIRaceCatalogItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly checkpointCount: number;
  readonly rewardCash: number;
  readonly parSeconds: number;
  readonly bestTimeSec: number | null;
}

export interface UIContractCatalogItem {
  readonly id: MissionId;
  readonly title: string;
  readonly status: 'available' | 'active' | 'completed' | 'failed';
  readonly rewardCash: number;
  readonly objectiveText: string;
}

export interface UIStatsData {
  readonly distanceDrivenKm: number;
  readonly carsStolen: number;
  readonly contractsCompleted: number;
  readonly racesWon: number;
  readonly stuntJumpsCompleted: number;
  readonly totalStuntJumps: number;
  readonly collectiblesFound: number;
  readonly totalCollectibles: number;
  readonly highestWantedSurvived: number;
  readonly shotsFired: number;
  readonly bestRaceTimes: Readonly<Record<string, number>>;
}

export interface UISandboxCallbacks {
  onStartFreeRoam?(): void;
  onContinueSave?(): void;
  onReturnToTitle?(): void;
  onFastTravel?(worldPos: Vec2): void;
  onStartRace?(raceId: string): void;
  onCancelRace?(): void;
  onStartContract?(missionId: MissionId): void;
  onBuyWeaponOrAmmo?(
    weaponId: WeaponId,
    cost: number
  ): { readonly ok: boolean; readonly message: string };
  onBuyBodyArmor?(cost: number): { readonly ok: boolean; readonly message: string };
  onPayAndSpray?(cost: number, paintHex?: number): boolean;
  onBribeAuthorities?(cost: number): { readonly ok: boolean; readonly message: string };
  onRequestMechanic?(): { readonly ok: boolean; readonly message: string };
  onLoadCloudSave?(): Promise<boolean> | boolean;
  onSaveCloud?(): Promise<void> | void;
  onSetFovOffset?(deltaDeg: number): void;
  onSetDensityScales?(trafficScale: number, pedestrianScale: number): void;
  onSetMouseSensitivity?(scale: number): void;
  onSetTimeOfDay?(hour: number): void;
  onSetWeather?(weather: WeatherType): void;
  onTogglePhotoMode?(active: boolean): void;
  getRacesCatalog?(): readonly UIRaceCatalogItem[];
  getContractsCatalog?(): readonly UIContractCatalogItem[];
  getStatsData?(): UIStatsData;
}
