import type { InventoryState, WeaponSpec } from '../core/contracts/gameplay.js';
import type { RadioStationId, WeaponId } from '../core/contracts/types.js';

export interface RadialWheelCallbacks {
  onSelectWeapon(weaponId: WeaponId): void;
  onSelectRadioStation(stationId: RadioStationId): void;
  onClose(): void;
}

const WEAPON_WHEEL_ORDER: readonly WeaponId[] = [
  'unarmed',
  'pistol_vice9',
  'smg_mp5',
  'shotgun_pump',
  'rifle_carbine',
  'sniper_bolt',
  'bat_neon',
  'grenade_frag',
];

const DEFAULT_WEAPON_LABELS: Record<WeaponId, string> = {
  unarmed: 'Fists',
  pistol_vice9: 'Vice-9 Pistol',
  smg_mp5: 'MP5 Submachine',
  shotgun_pump: 'Pump Shotgun',
  rifle_carbine: 'Carbine Rifle',
  sniper_bolt: 'Bolt Sniper',
  bat_neon: 'Neon Bat',
  grenade_frag: 'Frag Grenade',
};

const RADIO_WHEEL_SLOTS: readonly {
  readonly id: RadioStationId;
  readonly name: string;
  readonly meta: string;
}[] = [
  { id: 'vice_synthwave', name: 'Flashback 86 FM', meta: '86.4 • Synthwave' },
  { id: 'leonida_hiphop', name: 'Leonida 101.7', meta: '101.7 • Hip-Hop' },
  { id: 'ocean_reggaeton', name: 'Sol 94.9 Ocean', meta: '94.9 • Reggaeton' },
  { id: 'vice_talk', name: 'VCPR Talk', meta: '88.1 • Talk Radio' },
  { id: 'off', name: 'Radio Off', meta: 'Silence' },
];

/**
 * Manages the radial Weapon Wheel (8 slots) and Radio Wheel (5 slots)
 * using pre-created DOM nodes positioned on a 158px circle.
 */
export class RadialWheelController {
  private readonly container: HTMLElement;
  private readonly centerTitle: HTMLElement;
  private readonly centerSub: HTMLElement;
  private readonly slotElements: HTMLElement[] = [];
  private readonly slotNameEls: HTMLElement[] = [];
  private readonly slotMetaEls: HTMLElement[] = [];

  private mode: 'weapon' | 'radio' = 'weapon';
  private weaponCatalog = new Map<WeaponId, WeaponSpec>();
  private callbacks: RadialWheelCallbacks;

  public constructor(overlayEl: HTMLElement, callbacks: RadialWheelCallbacks) {
    this.callbacks = callbacks;

    this.container = document.createElement('div');
    this.container.className = 'vice-wheel-container';

    const center = document.createElement('div');
    center.className = 'vice-wheel-center';
    this.centerTitle = document.createElement('div');
    this.centerTitle.className = 'vice-wheel-center-title';
    this.centerSub = document.createElement('div');
    this.centerSub.className = 'vice-wheel-center-sub';
    center.appendChild(this.centerTitle);
    center.appendChild(this.centerSub);
    this.container.appendChild(center);

    // Pre-allocate 8 slot nodes (reused for both 8-slot Weapon and 5-slot Radio wheels)
    for (let i = 0; i < 8; i++) {
      const slot = document.createElement('div');
      slot.className = 'vice-wheel-slot';

      const nameEl = document.createElement('div');
      nameEl.className = 'vice-wheel-slot-name';
      const metaEl = document.createElement('div');
      metaEl.className = 'vice-wheel-slot-meta';

      slot.appendChild(nameEl);
      slot.appendChild(metaEl);

      const index = i;
      slot.addEventListener('mouseenter', () => this.handleHover(index));
      slot.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleSelect(index);
      });

      this.container.appendChild(slot);
      this.slotElements.push(slot);
      this.slotNameEls.push(nameEl);
      this.slotMetaEls.push(metaEl);
    }

    overlayEl.appendChild(this.container);
  }

  public setWeaponCatalog(specs: readonly WeaponSpec[]): void {
    this.weaponCatalog.clear();
    for (const s of specs) {
      this.weaponCatalog.set(s.id, s);
    }
  }

  public renderWeaponWheel(inventory: InventoryState | null): void {
    this.mode = 'weapon';
    this.centerTitle.textContent = 'Weapon Wheel';
    const equipped = inventory?.equippedWeapon ?? 'unarmed';
    this.centerSub.textContent =
      this.weaponCatalog.get(equipped)?.name ?? DEFAULT_WEAPON_LABELS[equipped];

    const count = WEAPON_WHEEL_ORDER.length;
    const radius = 158;
    const center = 220;

    for (let i = 0; i < this.slotElements.length; i++) {
      const el = this.slotElements[i]!;
      const nameEl = this.slotNameEls[i]!;
      const metaEl = this.slotMetaEls[i]!;
      const weaponId = WEAPON_WHEEL_ORDER[i];
      if (!weaponId) {
        el.style.display = 'none';
        continue;
      }

      el.style.display = '';
      const angle = (i / count) * Math.PI * 2 - Math.PI * 0.5;
      el.style.left = `${center + Math.cos(angle) * radius}px`;
      el.style.top = `${center + Math.sin(angle) * radius}px`;

      const spec = this.weaponCatalog.get(weaponId);
      const slotState = inventory?.slots.find((s) => s.weaponId === weaponId);
      nameEl.textContent = spec?.name ?? DEFAULT_WEAPON_LABELS[weaponId];

      if (weaponId === 'unarmed' || weaponId === 'bat_neon') {
        metaEl.textContent = 'Melee';
      } else if (slotState) {
        metaEl.textContent = `${slotState.ammoInMag} / ${slotState.reserveAmmo}`;
      } else {
        metaEl.textContent = 'Locked';
      }

      el.classList.toggle('selected', weaponId === equipped);
    }
  }

  public renderRadioWheel(activeStation: RadioStationId): void {
    this.mode = 'radio';
    this.centerTitle.textContent = 'Vice Radio';
    const activeSpec = RADIO_WHEEL_SLOTS.find((s) => s.id === activeStation);
    this.centerSub.textContent = activeSpec ? activeSpec.name : 'Radio Off';

    const count = RADIO_WHEEL_SLOTS.length;
    const radius = 154;
    const center = 220;

    for (let i = 0; i < this.slotElements.length; i++) {
      const el = this.slotElements[i]!;
      const nameEl = this.slotNameEls[i]!;
      const metaEl = this.slotMetaEls[i]!;
      const station = RADIO_WHEEL_SLOTS[i];

      if (!station) {
        el.style.display = 'none';
        continue;
      }

      el.style.display = '';
      const angle = (i / count) * Math.PI * 2 - Math.PI * 0.5;
      el.style.left = `${center + Math.cos(angle) * radius}px`;
      el.style.top = `${center + Math.sin(angle) * radius}px`;

      nameEl.textContent = station.name;
      metaEl.textContent = station.meta;
      el.classList.toggle('selected', station.id === activeStation);
    }
  }

  private handleHover(index: number): void {
    if (this.mode === 'weapon') {
      const weaponId = WEAPON_WHEEL_ORDER[index];
      if (!weaponId) return;
      this.centerSub.textContent =
        this.weaponCatalog.get(weaponId)?.name ?? DEFAULT_WEAPON_LABELS[weaponId];
    } else {
      const station = RADIO_WHEEL_SLOTS[index];
      if (!station) return;
      this.centerSub.textContent = `${station.name} (${station.meta})`;
    }
  }

  private handleSelect(index: number): void {
    if (this.mode === 'weapon') {
      const weaponId = WEAPON_WHEEL_ORDER[index];
      if (weaponId) {
        this.callbacks.onSelectWeapon(weaponId);
        this.callbacks.onClose();
      }
    } else {
      const station = RADIO_WHEEL_SLOTS[index];
      if (station) {
        this.callbacks.onSelectRadioStation(station.id);
        this.callbacks.onClose();
      }
    }
  }
}
