/**
 * Inventory & Personal Vehicle Trunk Stash Manager.
 * Tracks per-protagonist carried Weapon Wheel slots and personal vehicle trunk stash,
 * supporting bidirectional transfers when on foot near the personal vehicle's trunk.
 */

import type {
  InventoryState,
  ProtagonistId,
  Quat,
  Vec3,
  WeaponId,
  WeaponSlotState,
} from '../core/contracts/index.js';
import type { ProtagonistManager } from './protagonist-manager.js';
import { getWeaponSpec } from './weapon-catalog.js';

export interface MutableWeaponSlot {
  readonly weaponId: WeaponId;
  ammoInMag: number;
  reserveAmmo: number;
  isReloading: boolean;
  reloadProgress: number;
  reloadElapsedSec: number;
}

interface ProtagonistInventoryData {
  equippedWeapon: WeaponId;
  slots: MutableWeaponSlot[];
  trunkStash: MutableWeaponSlot[];
}

export interface SerializedInventoryData {
  readonly equippedWeapon: WeaponId;
  readonly slots: readonly WeaponSlotState[];
  readonly trunkStash: readonly WeaponSlotState[];
}

const TRUNK_INTERACTION_RADIUS_METERS = 4.2;
const TRUNK_LOCAL_OFFSET_Z = 2.25;

function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

function distSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function createSlot(
  weaponId: WeaponId,
  ammoInMag: number,
  reserveAmmo: number
): MutableWeaponSlot {
  return {
    weaponId,
    ammoInMag,
    reserveAmmo,
    isReloading: false,
    reloadProgress: 0,
    reloadElapsedSec: 0,
  };
}

function toReadonlySlot(slot: MutableWeaponSlot): WeaponSlotState {
  return {
    weaponId: slot.weaponId,
    ammoInMag: slot.ammoInMag,
    reserveAmmo: slot.reserveAmmo,
    isReloading: slot.isReloading,
    reloadProgress: slot.reloadProgress,
  };
}

function createDefaultInventory(id: ProtagonistId): ProtagonistInventoryData {
  if (id === 'lucia') {
    return {
      equippedWeapon: 'pistol_vice9',
      slots: [
        createSlot('unarmed', 0, 0),
        createSlot('pistol_vice9', 15, 90),
        createSlot('rifle_carbine', 30, 120),
        createSlot('bat_neon', 0, 0),
        createSlot('grenade_frag', 1, 4),
      ],
      trunkStash: [createSlot('shotgun_pump', 8, 32)],
    };
  }

  return {
    equippedWeapon: 'pistol_vice9',
    slots: [
      createSlot('unarmed', 0, 0),
      createSlot('pistol_vice9', 15, 90),
      createSlot('shotgun_pump', 8, 32),
      createSlot('bat_neon', 0, 0),
      createSlot('grenade_frag', 1, 4),
    ],
    trunkStash: [createSlot('smg_mp5', 30, 150)],
  };
}

export class InventoryManager {
  private readonly protagonists: ProtagonistManager;
  private readonly luciaInv: ProtagonistInventoryData;
  private readonly jasonInv: ProtagonistInventoryData;
  private onRetrieveListeners: Array<(weaponId: WeaponId) => void> = [];

  public constructor(protagonists: ProtagonistManager) {
    this.protagonists = protagonists;
    this.luciaInv = createDefaultInventory('lucia');
    this.jasonInv = createDefaultInventory('jason');
  }

  private getMutableInventory(id: ProtagonistId): ProtagonistInventoryData {
    return id === 'lucia' ? this.luciaInv : this.jasonInv;
  }

  public onWeaponRetrievedFromTrunk(listener: (weaponId: WeaponId) => void): () => void {
    this.onRetrieveListeners.push(listener);
    return () => {
      this.onRetrieveListeners = this.onRetrieveListeners.filter((l) => l !== listener);
    };
  }

  public getInventory(protagonistId?: ProtagonistId): InventoryState {
    const id = protagonistId ?? this.protagonists.activeProtagonistId;
    const inv = this.getMutableInventory(id);
    return {
      equippedWeapon: inv.equippedWeapon,
      slots: inv.slots.map(toReadonlySlot),
      trunkStash: inv.trunkStash.map(toReadonlySlot),
    };
  }

  public selectWeapon(weaponId: WeaponId): void {
    const activeId = this.protagonists.activeProtagonistId;
    const inv = this.getMutableInventory(activeId);
    const target = inv.slots.find((s) => s.weaponId === weaponId);
    if (target === undefined) {
      return;
    }

    if (inv.equippedWeapon !== weaponId) {
      const current = inv.slots.find((s) => s.weaponId === inv.equippedWeapon);
      if (current !== undefined && current.isReloading) {
        current.isReloading = false;
        current.reloadProgress = 0;
        current.reloadElapsedSec = 0;
      }
      inv.equippedWeapon = weaponId;
    }
  }

  public getEquippedSlot(protagonistId?: ProtagonistId): MutableWeaponSlot | null {
    const id = protagonistId ?? this.protagonists.activeProtagonistId;
    const inv = this.getMutableInventory(id);
    return inv.slots.find((s) => s.weaponId === inv.equippedWeapon) ?? null;
  }

  public isNearPersonalVehicleTrunk(): boolean {
    const activeId = this.protagonists.activeProtagonistId;
    if (this.protagonists.getActiveVehicleHandle(activeId) !== null) {
      return false;
    }

    const vehicleTransform = this.protagonists.getPersonalVehicleTransform(activeId);
    if (vehicleTransform === null) {
      return false;
    }

    const playerPos = this.protagonists.getActiveProfile().position;
    const rearOffsetA = rotateVecByQuat({ x: 0, y: 0, z: -TRUNK_LOCAL_OFFSET_Z }, vehicleTransform.rotation);
    const rearOffsetB = rotateVecByQuat({ x: 0, y: 0, z: TRUNK_LOCAL_OFFSET_Z }, vehicleTransform.rotation);

    const anchorA: Vec3 = {
      x: vehicleTransform.position.x + rearOffsetA.x,
      y: vehicleTransform.position.y + rearOffsetA.y,
      z: vehicleTransform.position.z + rearOffsetA.z,
    };
    const anchorB: Vec3 = {
      x: vehicleTransform.position.x + rearOffsetB.x,
      y: vehicleTransform.position.y + rearOffsetB.y,
      z: vehicleTransform.position.z + rearOffsetB.z,
    };

    const minDistSq = Math.min(
      distSq(playerPos, vehicleTransform.position),
      distSq(playerPos, anchorA),
      distSq(playerPos, anchorB)
    );

    return minDistSq <= TRUNK_INTERACTION_RADIUS_METERS * TRUNK_INTERACTION_RADIUS_METERS;
  }

  public transferWeaponToTrunk(weaponId: WeaponId): boolean {
    if (weaponId === 'unarmed' || !this.isNearPersonalVehicleTrunk()) {
      return false;
    }

    const inv = this.getMutableInventory(this.protagonists.activeProtagonistId);
    const idx = inv.slots.findIndex((s) => s.weaponId === weaponId);
    if (idx === -1) {
      return false;
    }

    const [removed] = inv.slots.splice(idx, 1);
    if (removed === undefined) {
      return false;
    }

    removed.isReloading = false;
    removed.reloadProgress = 0;
    removed.reloadElapsedSec = 0;

    const existingTrunk = inv.trunkStash.find((s) => s.weaponId === weaponId);
    if (existingTrunk !== undefined) {
      existingTrunk.reserveAmmo += removed.ammoInMag + removed.reserveAmmo;
    } else {
      inv.trunkStash.push(removed);
    }

    if (inv.equippedWeapon === weaponId) {
      inv.equippedWeapon = 'unarmed';
    }

    return true;
  }

  public retrieveWeaponFromTrunk(weaponId: WeaponId): boolean {
    if (!this.isNearPersonalVehicleTrunk()) {
      return false;
    }

    const inv = this.getMutableInventory(this.protagonists.activeProtagonistId);
    const idx = inv.trunkStash.findIndex((s) => s.weaponId === weaponId);
    if (idx === -1) {
      return false;
    }

    const [removed] = inv.trunkStash.splice(idx, 1);
    if (removed === undefined) {
      return false;
    }

    const existingSlot = inv.slots.find((s) => s.weaponId === weaponId);
    if (existingSlot !== undefined) {
      existingSlot.reserveAmmo += removed.ammoInMag + removed.reserveAmmo;
    } else {
      inv.slots.push(removed);
    }

    for (const listener of this.onRetrieveListeners) {
      listener(weaponId);
    }

    return true;
  }

  public purchaseWeaponOrAmmo(
    weaponId: WeaponId,
    cost: number
  ): { readonly ok: boolean; readonly message: string } {
    if (weaponId === 'unarmed') {
      return { ok: false, message: 'Cannot purchase unarmed slot' };
    }
    if (cost < 0) {
      return { ok: false, message: 'Invalid price' };
    }

    const activeId = this.protagonists.activeProtagonistId;
    const profile = this.protagonists.getActiveProfile();
    if (profile.cash < cost) {
      return { ok: false, message: `Insufficient funds ($${cost} needed)` };
    }

    const spec = getWeaponSpec(weaponId);
    const inv = this.getMutableInventory(activeId);
    const existingSlot = inv.slots.find((s) => s.weaponId === weaponId);

    if (existingSlot !== undefined) {
      if (spec.magazineSize <= 0) {
        return { ok: false, message: `${spec.name} already owned` };
      }
      if (!this.protagonists.spendCash(cost, activeId)) {
        return { ok: false, message: `Insufficient funds ($${cost} needed)` };
      }
      const addedAmmo =
        spec.category === 'throwable' ? 4 : Math.max(spec.magazineSize * 3, 15);
      if (existingSlot.ammoInMag === 0) {
        existingSlot.ammoInMag = spec.magazineSize;
        existingSlot.reserveAmmo += Math.max(0, addedAmmo - spec.magazineSize);
      } else {
        existingSlot.reserveAmmo += addedAmmo;
      }
      return { ok: true, message: `${spec.name} ammo refilled (+${addedAmmo})` };
    }

    const trunkIdx = inv.trunkStash.findIndex((s) => s.weaponId === weaponId);
    if (!this.protagonists.spendCash(cost, activeId)) {
      return { ok: false, message: `Insufficient funds ($${cost} needed)` };
    }

    if (trunkIdx !== -1) {
      const [fromTrunk] = inv.trunkStash.splice(trunkIdx, 1);
      if (fromTrunk !== undefined) {
        const bonusAmmo = spec.magazineSize > 0 ? Math.max(spec.magazineSize * 2, 10) : 0;
        fromTrunk.reserveAmmo += bonusAmmo;
        inv.slots.push(fromTrunk);
        inv.equippedWeapon = weaponId;
        return { ok: true, message: `Equipped ${spec.name} (+${bonusAmmo} ammo)` };
      }
    }

    const startingMag = spec.magazineSize;
    const startingReserve =
      spec.category === 'throwable'
        ? 4
        : spec.magazineSize > 0
          ? spec.magazineSize * 4
          : 0;
    inv.slots.push(createSlot(weaponId, startingMag, startingReserve));
    inv.equippedWeapon = weaponId;
    return { ok: true, message: `Unlocked ${spec.name}` };
  }

  public startReload(protagonistId: ProtagonistId = this.protagonists.activeProtagonistId): boolean {
    const slot = this.getEquippedSlot(protagonistId);
    if (slot === null) {
      return false;
    }
    const spec = getWeaponSpec(slot.weaponId);
    if (
      spec.magazineSize <= 0 ||
      spec.reloadTimeSeconds <= 0 ||
      slot.isReloading ||
      slot.ammoInMag >= spec.magazineSize ||
      slot.reserveAmmo <= 0
    ) {
      return false;
    }

    slot.isReloading = true;
    slot.reloadProgress = 0;
    slot.reloadElapsedSec = 0;
    return true;
  }

  public tickReload(fixedDt: number): void {
    for (const id of ['lucia', 'jason'] as const) {
      const inv = this.getMutableInventory(id);
      for (const slot of inv.slots) {
        if (!slot.isReloading) {
          continue;
        }
        const spec = getWeaponSpec(slot.weaponId);
        if (spec.reloadTimeSeconds <= 0) {
          slot.isReloading = false;
          slot.reloadProgress = 0;
          slot.reloadElapsedSec = 0;
          continue;
        }
        slot.reloadElapsedSec += fixedDt;
        slot.reloadProgress = Math.min(1, slot.reloadElapsedSec / spec.reloadTimeSeconds);

        if (slot.reloadElapsedSec >= spec.reloadTimeSeconds) {
          const needed = Math.max(0, spec.magazineSize - slot.ammoInMag);
          const transferred = Math.min(needed, slot.reserveAmmo);
          slot.ammoInMag += transferred;
          slot.reserveAmmo -= transferred;
          slot.isReloading = false;
          slot.reloadProgress = 0;
          slot.reloadElapsedSec = 0;
        }
      }
    }
  }

  public serializeInventories(): Record<ProtagonistId, SerializedInventoryData> {
    return {
      lucia: {
        equippedWeapon: this.luciaInv.equippedWeapon,
        slots: this.luciaInv.slots.map(toReadonlySlot),
        trunkStash: this.luciaInv.trunkStash.map(toReadonlySlot),
      },
      jason: {
        equippedWeapon: this.jasonInv.equippedWeapon,
        slots: this.jasonInv.slots.map(toReadonlySlot),
        trunkStash: this.jasonInv.trunkStash.map(toReadonlySlot),
      },
    };
  }

  public restoreInventories(
    saved: Partial<Record<ProtagonistId, SerializedInventoryData>>
  ): void {
    if (saved.lucia !== undefined) {
      this.applySerializedInventory(this.luciaInv, saved.lucia);
    }
    if (saved.jason !== undefined) {
      this.applySerializedInventory(this.jasonInv, saved.jason);
    }
  }

  private applySerializedInventory(
    target: ProtagonistInventoryData,
    saved: SerializedInventoryData
  ): void {
    target.slots = saved.slots.map((s) => createSlot(s.weaponId, s.ammoInMag, s.reserveAmmo));
    target.trunkStash = saved.trunkStash.map((s) =>
      createSlot(s.weaponId, s.ammoInMag, s.reserveAmmo)
    );
    const hasEquipped = target.slots.some((s) => s.weaponId === saved.equippedWeapon);
    target.equippedWeapon = hasEquipped ? saved.equippedWeapon : 'unarmed';
  }
}
