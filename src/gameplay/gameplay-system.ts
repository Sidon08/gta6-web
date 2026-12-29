/**
 * GameplaySystem facade implementing IGameplaySystem.
 * Orchestrates Dual Protagonist Switch, Combat/Ballistics/Cover,
 * Vehicle Trunk Stash Inventory, and Vice Strip Missions & Persistence.
 */

import type {
  CoverPoint,
  EntityId,
  IAISystem,
  IECSWorld,
  IEventBus,
  IGameplaySystem,
  IPhysicsSystem,
  IRenderEngine,
  InventoryState,
  MissionId,
  MissionState,
  ProtagonistId,
  ProtagonistProfile,
  Vec3,
  VehicleClass,
  VehicleHandle,
  WeaponId,
  WeaponSpec,
} from '../core/contracts/index.js';
import { CombatSystem } from './combat-system.js';
import { InventoryManager } from './inventory-manager.js';
import { MissionManager, type PlayerStatsSnapshot } from './mission-manager.js';
import { ProtagonistManager } from './protagonist-manager.js';
import {
  RaceManager,
  type ActiveRaceState,
  type RaceCatalogItem,
  type RaceStepEvent,
} from './race-manager.js';
import { getWeaponSpec } from './weapon-catalog.js';

export interface GameplaySystemDeps {
  readonly ecsWorld: IECSWorld;
  readonly eventBus: IEventBus;
  readonly physics: IPhysicsSystem;
  readonly ai: IAISystem;
  readonly renderEngine: IRenderEngine;
  readonly saveEndpointUrl?: string | undefined;
}

export class GameplaySystem implements IGameplaySystem {
  public readonly name = 'gameplay';

  public readonly protagonists: ProtagonistManager;
  public readonly inventory: InventoryManager;
  public readonly combat: CombatSystem;
  public readonly missions: MissionManager;
  public readonly races: RaceManager;
  private readonly renderEngine: IRenderEngine;
  private readonly unsubRace: () => void;

  public constructor(deps: GameplaySystemDeps) {
    this.renderEngine = deps.renderEngine;
    this.protagonists = new ProtagonistManager({
      ecsWorld: deps.ecsWorld,
      eventBus: deps.eventBus,
      physics: deps.physics,
      ai: deps.ai,
      renderEngine: deps.renderEngine,
    });

    this.inventory = new InventoryManager(this.protagonists);

    this.combat = new CombatSystem({
      protagonists: this.protagonists,
      inventory: this.inventory,
      eventBus: deps.eventBus,
      physics: deps.physics,
      ai: deps.ai,
      renderEngine: deps.renderEngine,
    });

    this.races = new RaceManager();

    this.missions = new MissionManager({
      protagonists: this.protagonists,
      inventory: this.inventory,
      eventBus: deps.eventBus,
      ai: deps.ai,
      races: this.races,
      saveEndpointUrl: deps.saveEndpointUrl,
    });

    this.unsubRace = this.races.onRaceEvent((evt) => {
      if (evt.event === 'completed') {
        this.protagonists.addCash(evt.rewardCash);
        this.missions.recordRaceWin();
        void this.missions.saveToLocalOrCloud();
      }
    });
  }

  public get activeProtagonistId(): ProtagonistId {
    return this.protagonists.activeProtagonistId;
  }

  public get isSwitchingProtagonist(): boolean {
    return this.protagonists.isSwitchingProtagonist;
  }

  public get isInCover(): boolean {
    return this.combat.isInCover;
  }

  public async init(): Promise<void> {
    await this.protagonists.init();
    this.missions.init();
  }

  public fixedUpdate(fixedDt: number): void {
    this.protagonists.fixedUpdate(fixedDt);
    this.combat.fixedUpdate(fixedDt);
    this.missions.fixedUpdate(fixedDt);
    const active = this.protagonists.getActiveProfile();
    this.races.fixedUpdate(
      fixedDt,
      active.position,
      this.protagonists.getActiveVehicleHandle() !== null
    );
  }

  public dispose(): void {
    this.unsubRace();
    this.missions.dispose();
    this.combat.dispose();
    this.protagonists.dispose();
  }

  public getProtagonist(id: ProtagonistId): ProtagonistProfile {
    return this.protagonists.getProfile(id);
  }

  public getActiveProtagonist(): ProtagonistProfile {
    return this.protagonists.getActiveProfile();
  }

  public async switchProtagonist(targetId: ProtagonistId): Promise<boolean> {
    if (this.combat.isInCover) {
      this.combat.exitCover();
    }
    return this.protagonists.switchProtagonist(targetId);
  }

  public getWeaponSpec(weaponId: WeaponId): WeaponSpec {
    return getWeaponSpec(weaponId);
  }

  public getInventory(protagonistId?: ProtagonistId): InventoryState {
    return this.inventory.getInventory(protagonistId);
  }

  public selectWeapon(weaponId: WeaponId): void {
    this.inventory.selectWeapon(weaponId);
  }

  public fireActiveWeapon(aimOrigin: Vec3, aimDirection: Vec3): boolean {
    return this.combat.fireActiveWeapon(aimOrigin, aimDirection);
  }

  public reloadActiveWeapon(): boolean {
    return this.combat.reloadActiveWeapon();
  }

  public transferWeaponToTrunk(weaponId: WeaponId): boolean {
    return this.inventory.transferWeaponToTrunk(weaponId);
  }

  public retrieveWeaponFromTrunk(weaponId: WeaponId): boolean {
    return this.inventory.retrieveWeaponFromTrunk(weaponId);
  }

  public isNearPersonalVehicleTrunk(): boolean {
    return this.inventory.isNearPersonalVehicleTrunk();
  }

  public async tryEnterOrExitNearestVehicle(): Promise<boolean> {
    if (this.combat.isInCover) {
      this.combat.exitCover();
    }
    return this.protagonists.tryEnterOrExitNearestVehicle();
  }

  public toggleCover(): boolean {
    return this.combat.toggleCover();
  }

  public startMission(missionId: MissionId): boolean {
    return this.missions.startMission(missionId);
  }

  public getActiveMission(): MissionState | null {
    return this.missions.getActiveMission();
  }

  public getAvailableMissions(): readonly MissionState[] {
    return this.missions.getAvailableMissions();
  }

  public async saveToLocalOrCloud(): Promise<void> {
    return this.missions.saveToLocalOrCloud();
  }

  public isAllMissionsCompleted(): boolean {
    return this.missions.isAllMissionsCompleted();
  }

  public async loadFromLocalOrCloud(): Promise<boolean> {
    return this.missions.loadFromLocalOrCloud();
  }

  public async restAndSaveAtSafehouse(): Promise<void> {
    return this.missions.restAndSaveAtSafehouse(() => {
      const tod = this.renderEngine.timeOfDay;
      this.renderEngine.setTimeOfDay((tod.hour + 6) % 24, tod.timeScale);
    });
  }

  public purchaseWeaponOrAmmo(
    weaponId: WeaponId,
    cost: number
  ): { readonly ok: boolean; readonly message: string } {
    return this.inventory.purchaseWeaponOrAmmo(weaponId, cost);
  }

  public payAndSprayVehicle(cost = 250): boolean {
    return this.protagonists.payAndSprayVehicle(cost);
  }

  public async stealAndEnterVehicle(
    vehicleClass: VehicleClass,
    position: Vec3,
    headingRad: number
  ): Promise<{ readonly entityId: EntityId; readonly handle: VehicleHandle } | null> {
    if (this.combat.isInCover) {
      this.combat.exitCover();
    }
    const result = await this.protagonists.stealAndEnterVehicle(vehicleClass, position, headingRad);
    if (result !== null) {
      this.missions.recordCarStolen();
    }
    return result;
  }

  public awardStuntJump(jumpId: string, rewardCash = 500): boolean {
    return this.missions.awardStuntJump(jumpId, rewardCash);
  }

  public getCompletedStuntJumps(): readonly string[] {
    return this.missions.getCompletedStuntJumps();
  }

  public getAllContracts(): readonly MissionState[] {
    return this.missions.getAllContracts();
  }

  public launchContract(missionId: MissionId): boolean {
    return this.missions.launchContract(missionId);
  }

  public startRace(raceId: string): boolean {
    return this.races.startRace(raceId);
  }

  public cancelRace(): void {
    this.races.cancelRace();
  }

  public getActiveRace(): ActiveRaceState | null {
    return this.races.getActiveRace();
  }

  public getAvailableRaces(): readonly RaceCatalogItem[] {
    return this.races.getAvailableRaces();
  }

  public onRaceEvent(listener: (event: RaceStepEvent) => void): () => void {
    return this.races.onRaceEvent(listener);
  }

  public collectFlamingo(id: string): boolean {
    return this.missions.collectFlamingo(id);
  }

  public getCollectedFlamingos(): readonly string[] {
    return this.missions.getCollectedFlamingos();
  }

  public getPlayerStats(): PlayerStatsSnapshot {
    return this.missions.getPlayerStats();
  }

  public recordDistanceDriven(meters: number): void {
    this.missions.recordDistanceDriven(meters);
  }

  public recordCarStolen(): void {
    this.missions.recordCarStolen();
  }

  public recordWantedLevel(stars: number): void {
    this.missions.recordWantedLevel(stars);
  }

  public buyBodyArmor(cost = 300): { readonly ok: boolean; readonly message: string } {
    return this.protagonists.buyBodyArmor(cost);
  }

  public bribeAuthorities(cost = 500): { readonly ok: boolean; readonly message: string } {
    return this.protagonists.bribeAuthorities(cost);
  }

  public requestMechanicDelivery(
    targetPos: Vec3,
    headingRad: number
  ): { readonly ok: boolean; readonly message: string } {
    return this.protagonists.requestMechanicDelivery(targetPos, headingRad);
  }

  public fastTravelTo(position: Vec3): boolean {
    if (this.combat.isInCover) {
      this.combat.exitCover();
    }
    return this.protagonists.fastTravelTo(position);
  }

  public registerVehicle(entityId: EntityId, handle: VehicleHandle): void {
    this.protagonists.registerVehicle(entityId, handle);
  }

  public unregisterVehicle(entityId: EntityId): void {
    this.protagonists.unregisterVehicle(entityId);
  }

  public registerCoverPoint(point: CoverPoint): void {
    this.combat.registerCoverPoint(point);
  }
}

export function createGameplaySystem(deps: GameplaySystemDeps): GameplaySystem {
  return new GameplaySystem(deps);
}
