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
import { MissionManager } from './mission-manager.js';
import { ProtagonistManager } from './protagonist-manager.js';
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
  private readonly renderEngine: IRenderEngine;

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

    this.missions = new MissionManager({
      protagonists: this.protagonists,
      inventory: this.inventory,
      eventBus: deps.eventBus,
      ai: deps.ai,
      saveEndpointUrl: deps.saveEndpointUrl,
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
  }

  public dispose(): void {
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
    return this.protagonists.stealAndEnterVehicle(vehicleClass, position, headingRad);
  }

  public awardStuntJump(jumpId: string, rewardCash = 500): boolean {
    return this.missions.awardStuntJump(jumpId, rewardCash);
  }

  public getCompletedStuntJumps(): readonly string[] {
    return this.missions.getCompletedStuntJumps();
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
