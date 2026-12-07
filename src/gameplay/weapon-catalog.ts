/**
 * Complete Weapon Catalog for all 8 WeaponId values used by the Weapon Wheel,
 * ballistic solver, recoil model, and trunk stash system.
 */

import type { WeaponCategory, WeaponSpec } from '../core/contracts/index.js';
import type { WeaponId } from '../core/contracts/index.js';

export const WEAPON_IDS: readonly WeaponId[] = [
  'unarmed',
  'pistol_vice9',
  'smg_mp5',
  'shotgun_pump',
  'rifle_carbine',
  'sniper_bolt',
  'bat_neon',
  'grenade_frag',
] as const;

export const WEAPON_CATALOG: Readonly<Record<WeaponId, WeaponSpec>> = {
  unarmed: {
    id: 'unarmed',
    name: 'Unarmed',
    category: 'unarmed',
    damage: 14,
    fireRateRpm: 100,
    magazineSize: 0,
    reloadTimeSeconds: 0,
    rangeMeters: 1.8,
    spreadRad: 0,
    recoilKickPitchRad: 0.004,
    recoilKickYawRad: 0.004,
    muzzleVelocityMs: 0,
    automatic: false,
  },
  pistol_vice9: {
    id: 'pistol_vice9',
    name: 'Vice-9 Pistol',
    category: 'handgun',
    damage: 28,
    fireRateRpm: 340,
    magazineSize: 15,
    reloadTimeSeconds: 1.35,
    rangeMeters: 60,
    spreadRad: 0.014,
    recoilKickPitchRad: 0.025,
    recoilKickYawRad: 0.01,
    muzzleVelocityMs: 390,
    automatic: false,
  },
  smg_mp5: {
    id: 'smg_mp5',
    name: 'MP5 Tactical',
    category: 'smg',
    damage: 22,
    fireRateRpm: 780,
    magazineSize: 30,
    reloadTimeSeconds: 1.75,
    rangeMeters: 75,
    spreadRad: 0.028,
    recoilKickPitchRad: 0.018,
    recoilKickYawRad: 0.014,
    muzzleVelocityMs: 420,
    automatic: true,
  },
  shotgun_pump: {
    id: 'shotgun_pump',
    name: 'Leonida Pump',
    category: 'shotgun',
    damage: 96,
    fireRateRpm: 75,
    magazineSize: 8,
    reloadTimeSeconds: 2.4,
    rangeMeters: 34,
    spreadRad: 0.075,
    recoilKickPitchRad: 0.065,
    recoilKickYawRad: 0.024,
    muzzleVelocityMs: 340,
    automatic: false,
  },
  rifle_carbine: {
    id: 'rifle_carbine',
    name: 'Carbine M4',
    category: 'rifle',
    damage: 34,
    fireRateRpm: 650,
    magazineSize: 30,
    reloadTimeSeconds: 2.0,
    rangeMeters: 145,
    spreadRad: 0.012,
    recoilKickPitchRad: 0.024,
    recoilKickYawRad: 0.012,
    muzzleVelocityMs: 880,
    automatic: true,
  },
  sniper_bolt: {
    id: 'sniper_bolt',
    name: 'Vice Longshot',
    category: 'sniper',
    damage: 135,
    fireRateRpm: 42,
    magazineSize: 5,
    reloadTimeSeconds: 2.7,
    rangeMeters: 380,
    spreadRad: 0.0015,
    recoilKickPitchRad: 0.085,
    recoilKickYawRad: 0.015,
    muzzleVelocityMs: 1100,
    automatic: false,
  },
  bat_neon: {
    id: 'bat_neon',
    name: 'Neon Bat',
    category: 'melee',
    damage: 45,
    fireRateRpm: 85,
    magazineSize: 0,
    reloadTimeSeconds: 0,
    rangeMeters: 2.3,
    spreadRad: 0,
    recoilKickPitchRad: 0.01,
    recoilKickYawRad: 0.015,
    muzzleVelocityMs: 0,
    automatic: false,
  },
  grenade_frag: {
    id: 'grenade_frag',
    name: 'Frag Grenade',
    category: 'throwable',
    damage: 180,
    fireRateRpm: 45,
    magazineSize: 1,
    reloadTimeSeconds: 0.9,
    rangeMeters: 35,
    spreadRad: 0.02,
    recoilKickPitchRad: 0.02,
    recoilKickYawRad: 0.005,
    muzzleVelocityMs: 22,
    automatic: false,
  },
};

export function getWeaponSpec(weaponId: WeaponId): WeaponSpec {
  return WEAPON_CATALOG[weaponId];
}

export function isFirearmCategory(category: WeaponCategory): boolean {
  return (
    category === 'handgun' ||
    category === 'smg' ||
    category === 'shotgun' ||
    category === 'rifle' ||
    category === 'sniper'
  );
}
