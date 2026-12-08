import type { InventoryState, WeaponSpec } from '../core/contracts/gameplay.js';
import type {
  GraphicsQuality,
  GraphicsSettings,
  MissionId,
  ProtagonistId,
  RadioStationId,
  Vec2,
  WeaponId,
  WeatherType,
} from '../core/contracts/types.js';
import type {
  HudStateSnapshot,
  IUISystem,
  UICallbacks,
  UIScreenState,
} from '../core/contracts/ui.js';
import { MinimapRenderer } from './minimap.js';
import { UIModalsController, type UIShopCallbacks } from './modals.js';
import { VICE_UI_STYLES } from './styles.js';
import { RadialWheelController } from './wheels.js';

export type BannerAccent = 'gold' | 'pink' | 'red' | 'cyan';

export interface UIExtendedCallbacks {
  onSetTimeOfDay(hour: number): void;
  onSetWeather(weather: WeatherType): void;
  onSaveGame(): void;
  onStartMission(missionId: MissionId): void;
}

const CONTROL_BINDINGS: readonly [string, string][] = [
  ['W / A / S / D', 'Move / Drive'],
  ['Mouse / Click', 'Camera Look / Lock Pointer'],
  ['Left / Right Click', 'Fire / Aim'],
  ['Space', 'Jump / Handbrake'],
  ['Shift', 'Sprint / Nitro Boost'],
  ['F', 'Steal / Enter / Exit Car'],
  ['L', 'Headlights / Police Siren'],
  ['V', 'Cycle Camera Angle'],
  ['N / G', 'Car Horn'],
  ['Tab', 'Weapon Wheel'],
  ['R', 'Car Radio Wheel'],
  ['T', 'Switch Lucia ↔ Jason'],
  ['C', 'Take / Exit Cover'],
  ['B', 'Personal Vehicle Trunk'],
  ['E', 'Ammu-Vice / Pay\'n\'Spray / Save'],
  ['J', 'Start / Cycle Mission'],
  ['M / Esc', 'Pause Map & GPS'],
  ['F5', 'Quick Save to Cloud'],
  ['H', 'Toggle Controls Guide'],
  ['F3', 'Telemetry Overlay'],
];

interface ToastRecord {
  readonly id: number;
  readonly expiresAtMs: number;
  readonly element: HTMLElement | null;
}

const RADIO_LABELS: Record<RadioStationId, { readonly title: string; readonly sub: string }> = {
  off: { title: 'Radio Off', sub: 'Silence' },
  vice_synthwave: { title: 'Flashback 86 FM', sub: '86.4 FM • Vice Synthwave' },
  leonida_hiphop: { title: 'Leonida 101.7', sub: '101.7 FM • Southern Hip-Hop' },
  ocean_reggaeton: { title: 'Sol 94.9 Ocean', sub: '94.9 FM • Latin Urban' },
  vice_talk: { title: 'VCPR Talk Radio', sub: '88.1 FM • Vice Talk' },
};

function formatCash(amount: number): string {
  return `$${Math.max(0, Math.floor(amount)).toLocaleString('en-US')}`;
}

/**
 * Vice City Neon DOM + Canvas2D HUD & Menu System implementing IUISystem.
 * Uses dirty-checked DOM mutations for zero per-frame DOM thrashing and
 * provides a safe headless fallback when `document` is unavailable.
 */
export class UISystem implements IUISystem {
  public readonly name = 'UISystem';

  private screen: UIScreenState = 'hud';
  private currentWaypoint: Vec2 | null = null;
  private callbacks: UICallbacks | null = null;
  private extendedCallbacks: UIExtendedCallbacks | null = null;
  private weaponCatalog: readonly WeaponSpec[] = [];
  private latestSnapshot: HudStateSnapshot | null = null;
  private telemetryVisible = false;
  private controlsHelpVisible = false;
  private bannerExpiresAtMs = 0;
  private hitmarkerExpiresAtMs = 0;
  private shopOpen = false;

  private rootEl: HTMLElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private overlayEl: HTMLElement | null = null;

  // Cached HUD element references
  private wantedRowEl: HTMLElement | null = null;
  private readonly starEls: HTMLElement[] = [];
  private wantedCooldownFillEl: HTMLElement | null = null;
  private protagonistBadgeEl: HTMLElement | null = null;
  private cashEl: HTMLElement | null = null;
  private weaponNameEl: HTMLElement | null = null;
  private weaponAmmoEl: HTMLElement | null = null;
  private radioBannerEl: HTMLElement | null = null;
  private radioStationEl: HTMLElement | null = null;
  private radioGenreEl: HTMLElement | null = null;
  private missionBoxEl: HTMLElement | null = null;
  private missionTitleEl: HTMLElement | null = null;
  private missionObjEl: HTMLElement | null = null;
  private toastStackEl: HTMLElement | null = null;
  private healthFillEl: HTMLElement | null = null;
  private armorFillEl: HTMLElement | null = null;
  private staminaFillEl: HTMLElement | null = null;
  private speedoBoxEl: HTMLElement | null = null;
  private speedValEl: HTMLElement | null = null;
  private gearBadgeEl: HTMLElement | null = null;
  private rpmFillEl: HTMLElement | null = null;
  private driftFlagEl: HTMLElement | null = null;
  private nitroFillEl: HTMLElement | null = null;
  private hitmarkerEl: HTMLElement | null = null;
  private promptEl: HTMLElement | null = null;
  private controlsHelpEl: HTMLElement | null = null;
  private bannerEl: HTMLElement | null = null;
  private bannerTitleEl: HTMLElement | null = null;
  private bannerSubEl: HTMLElement | null = null;

  private minimap: MinimapRenderer | null = null;
  private wheels: RadialWheelController | null = null;
  private modals: UIModalsController | null = null;

  // Dirty-check cache (prevents per-frame DOM thrashing)
  private prevWantedSig = '';
  private prevWantedCdPct = -1;
  private prevProtagonist = '';
  private prevCash = -1;
  private prevWeaponSig = '';
  private prevRadio: RadioStationId = 'off';
  private prevMissionSig = '';
  private prevHealthPct = -1;
  private prevArmorPct = -1;
  private prevStaminaPct = -1;
  private prevInVehicle: boolean | null = null;
  private prevSpeedKmh = -1;
  private prevGear = -99;
  private prevRpmPct = -1;
  private prevDrift: boolean | null = null;
  private prevNitroPct = -1;
  private prevPrompt: string | null | undefined = undefined;

  private radioBannerTimerSec = 0;
  private nextToastId = 1;
  private readonly toasts: ToastRecord[] = [];
  private readonly weaponNameMap = new Map<WeaponId, string>();

  public get activeScreen(): UIScreenState {
    return this.screen;
  }

  public get waypoint(): Vec2 | null {
    return this.currentWaypoint;
  }

  public async init(): Promise<void> {
    if (typeof document === 'undefined' || !document.body) {
      return;
    }
    if (this.rootEl) {
      return;
    }

    this.injectStyles();
    this.buildDomTree();
    this.applyScreenState(this.screen);
  }

  public bindCallbacks(callbacks: UICallbacks): void {
    this.callbacks = callbacks;
  }

  public bindExtendedCallbacks(ext: UIExtendedCallbacks): void {
    this.extendedCallbacks = ext;
  }

  public setWeaponCatalog(specs: readonly WeaponSpec[]): void {
    this.weaponCatalog = specs;
    this.weaponNameMap.clear();
    for (const spec of specs) {
      this.weaponNameMap.set(spec.id, spec.name);
    }
    this.wheels?.setWeaponCatalog(specs);
    this.modals?.setWeaponCatalog(specs);
  }

  public setScreen(screen: UIScreenState): void {
    this.screen = screen;
    this.applyScreenState(screen);
  }

  public pushHudSnapshot(snapshot: HudStateSnapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.rootEl) return;

    this.syncWantedDom(snapshot);
    this.syncProtagonistAndCashDom(snapshot);
    this.syncVitalsDom(snapshot);
    this.syncWeaponDom(snapshot);
    this.syncRadioDom(snapshot);
    this.syncMissionDom(snapshot);
    this.syncVehicleDom(snapshot);
    this.syncPromptDom(snapshot.interactionPrompt);

    if (this.telemetryVisible) {
      this.modals?.updateTelemetry(snapshot.telemetry);
    }
  }

  public showNotification(title: string, message: string, durationMs = 4000): void {
    const id = this.nextToastId++;
    const expiresAtMs = Date.now() + Math.max(500, durationMs);

    let element: HTMLElement | null = null;
    if (this.toastStackEl && typeof document !== 'undefined') {
      const card = document.createElement('div');
      card.className = 'vice-panel vice-toast';

      const titleEl = document.createElement('div');
      titleEl.className = 'vice-toast-title';
      titleEl.textContent = title;

      const msgEl = document.createElement('div');
      msgEl.className = 'vice-toast-msg';
      msgEl.textContent = message;

      card.appendChild(titleEl);
      card.appendChild(msgEl);
      this.toastStackEl.appendChild(card);
      element = card;

      // Keep stack bounded to 4 visible toasts
      while (this.toasts.length >= 4) {
        const oldest = this.toasts.shift();
        oldest?.element?.remove();
      }
    }

    this.toasts.push({ id, expiresAtMs, element });
  }

  public toggleDebugTelemetryOverlay(visible?: boolean): void {
    this.telemetryVisible = visible !== undefined ? visible : !this.telemetryVisible;
    this.modals?.setTelemetryVisible(this.telemetryVisible);
    if (this.telemetryVisible && this.latestSnapshot) {
      this.modals?.updateTelemetry(this.latestSnapshot.telemetry);
    }
  }

  public toggleControlsHelp(visible?: boolean): void {
    this.controlsHelpVisible = visible !== undefined ? visible : !this.controlsHelpVisible;
    this.controlsHelpEl?.classList.toggle('hidden', !this.controlsHelpVisible);
  }

  public showBanner(
    title: string,
    subtitle: string,
    accent: BannerAccent = 'gold',
    durationMs = 3500
  ): void {
    this.bannerExpiresAtMs = Date.now() + Math.max(500, durationMs);
    if (!this.bannerEl || !this.bannerTitleEl || !this.bannerSubEl) return;

    this.bannerTitleEl.textContent = title;
    this.bannerSubEl.textContent = subtitle;
    this.bannerEl.className = `vice-banner accent-${accent}`;
  }

  public setNitroLevel(level01: number): void {
    const pct = Math.round(Math.min(1, Math.max(0, Number.isFinite(level01) ? level01 : 0)) * 100);
    if (this.nitroFillEl && pct !== this.prevNitroPct) {
      this.prevNitroPct = pct;
      this.nitroFillEl.style.width = `${pct}%`;
    }
  }

  public flashHitmarker(): void {
    this.hitmarkerExpiresAtMs = Date.now() + 140;
    this.hitmarkerEl?.classList.add('active');
  }

  public openShopModal(
    cash: number,
    inventory: InventoryState,
    callbacks: UIShopCallbacks
  ): void {
    this.shopOpen = true;
    if (!this.overlayEl || !this.modals) return;

    const wheelEl = this.overlayEl.querySelector('.vice-wheel-container') as HTMLElement | null;
    if (wheelEl) {
      wheelEl.style.display = 'none';
    }
    this.overlayEl.classList.remove('hidden');
    this.modals.openShop(cash, inventory, {
      onBuyWeaponOrAmmo: (w, c) => callbacks.onBuyWeaponOrAmmo(w, c),
      onPayAndSpray: (c, paintHex) => callbacks.onPayAndSpray(c, paintHex),
      onClose: () => {
        this.closeShopModal();
        callbacks.onClose();
      },
    });
  }

  public closeShopModal(): void {
    this.shopOpen = false;
    this.modals?.closeShop();
    if (this.screen === 'hud') {
      this.overlayEl?.classList.add('hidden');
    }
  }

  public fixedUpdate(_fixedDt: number): void {
    // UI rendering runs on frame update
  }

  public update(frameDt: number, _alpha: number): void {
    const nowMs = Date.now();
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const toast = this.toasts[i];
      if (toast && nowMs >= toast.expiresAtMs) {
        toast.element?.remove();
        this.toasts.splice(i, 1);
      }
    }

    if (this.bannerExpiresAtMs > 0 && nowMs >= this.bannerExpiresAtMs) {
      this.bannerExpiresAtMs = 0;
      this.bannerEl?.classList.add('hidden');
    }

    if (this.hitmarkerExpiresAtMs > 0 && nowMs >= this.hitmarkerExpiresAtMs) {
      this.hitmarkerExpiresAtMs = 0;
      this.hitmarkerEl?.classList.remove('active');
    }

    if (this.radioBannerTimerSec > 0) {
      this.radioBannerTimerSec = Math.max(0, this.radioBannerTimerSec - frameDt);
      if (this.radioBannerTimerSec === 0 && this.radioBannerEl) {
        this.radioBannerEl.classList.add('hidden');
      }
    }

    if (!this.rootEl) return;

    if (this.latestSnapshot && this.screen === 'hud' && !this.shopOpen) {
      this.minimap?.render(this.latestSnapshot, this.currentWaypoint);
    } else if (this.screen === 'pause_map') {
      this.modals?.renderPauseMap(this.latestSnapshot, this.currentWaypoint);
    }
  }

  public dispose(): void {
    for (const toast of this.toasts) {
      toast.element?.remove();
    }
    this.toasts.length = 0;

    this.modals?.dispose();
    this.rootEl?.remove();
    this.styleEl?.remove();

    this.rootEl = null;
    this.styleEl = null;
    this.overlayEl = null;
    this.minimap = null;
    this.wheels = null;
    this.modals = null;
    this.controlsHelpEl = null;
    this.bannerEl = null;
    this.bannerTitleEl = null;
    this.bannerSubEl = null;
    this.nitroFillEl = null;
    this.hitmarkerEl = null;
    this.shopOpen = false;
    this.starEls.length = 0;
  }

  private injectStyles(): void {
    const existing = document.getElementById('gta6-vice-ui-styles');
    if (existing instanceof HTMLStyleElement) {
      this.styleEl = existing;
      return;
    }
    const style = document.createElement('style');
    style.id = 'gta6-vice-ui-styles';
    style.textContent = VICE_UI_STYLES;
    document.head.appendChild(style);
    this.styleEl = style;
  }

  private buildDomTree(): void {
    const root = document.createElement('div');
    root.id = 'gta6-ui-root';

    // Crosshair & Hitmarker
    const crosshair = document.createElement('div');
    crosshair.className = 'vice-crosshair';
    root.appendChild(crosshair);

    this.hitmarkerEl = document.createElement('div');
    this.hitmarkerEl.className = 'vice-hitmarker';
    root.appendChild(this.hitmarkerEl);

    // Top-left: Mission + Toasts
    const topLeft = document.createElement('div');
    topLeft.className = 'vice-top-left';
    this.missionBoxEl = document.createElement('div');
    this.missionBoxEl.className = 'vice-panel vice-mission-box hidden';
    this.missionTitleEl = document.createElement('div');
    this.missionTitleEl.className = 'vice-mission-title';
    this.missionObjEl = document.createElement('div');
    this.missionObjEl.className = 'vice-mission-obj';
    this.missionBoxEl.appendChild(this.missionTitleEl);
    this.missionBoxEl.appendChild(this.missionObjEl);
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'vice-toast-stack';
    topLeft.appendChild(this.missionBoxEl);
    topLeft.appendChild(this.toastStackEl);
    root.appendChild(topLeft);

    // Top-right: Wanted + Protagonist/Cash + Weapon + Radio
    const topRight = document.createElement('div');
    topRight.className = 'vice-top-right';

    this.wantedRowEl = document.createElement('div');
    this.wantedRowEl.className = 'vice-wanted-row hidden';
    for (let i = 0; i < 5; i++) {
      const star = document.createElement('span');
      star.className = 'vice-star';
      star.textContent = '★';
      this.wantedRowEl.appendChild(star);
      this.starEls.push(star);
    }
    const cdTrack = document.createElement('div');
    cdTrack.className = 'vice-wanted-cooldown';
    this.wantedCooldownFillEl = document.createElement('div');
    this.wantedCooldownFillEl.className = 'vice-wanted-cooldown-fill';
    cdTrack.appendChild(this.wantedCooldownFillEl);
    this.wantedRowEl.appendChild(cdTrack);

    const protRow = document.createElement('div');
    protRow.className = 'vice-panel vice-protagonist-row';
    this.protagonistBadgeEl = document.createElement('span');
    this.protagonistBadgeEl.className = 'vice-protagonist-badge';
    this.protagonistBadgeEl.textContent = 'LUCIA';
    this.cashEl = document.createElement('span');
    this.cashEl.className = 'vice-cash';
    this.cashEl.textContent = '$0';
    protRow.appendChild(this.protagonistBadgeEl);
    protRow.appendChild(this.cashEl);

    const weaponRow = document.createElement('div');
    weaponRow.className = 'vice-panel vice-weapon-hud';
    this.weaponNameEl = document.createElement('span');
    this.weaponNameEl.className = 'vice-weapon-name';
    this.weaponNameEl.textContent = 'Unarmed';
    this.weaponAmmoEl = document.createElement('span');
    this.weaponAmmoEl.className = 'vice-weapon-ammo';
    this.weaponAmmoEl.textContent = '—';
    weaponRow.appendChild(this.weaponNameEl);
    weaponRow.appendChild(this.weaponAmmoEl);

    this.radioBannerEl = document.createElement('div');
    this.radioBannerEl.className = 'vice-panel vice-radio-banner hidden';
    this.radioStationEl = document.createElement('div');
    this.radioStationEl.className = 'vice-radio-station';
    this.radioGenreEl = document.createElement('div');
    this.radioGenreEl.className = 'vice-radio-genre';
    this.radioBannerEl.appendChild(this.radioStationEl);
    this.radioBannerEl.appendChild(this.radioGenreEl);

    topRight.appendChild(this.wantedRowEl);
    topRight.appendChild(protRow);
    topRight.appendChild(weaponRow);
    topRight.appendChild(this.radioBannerEl);
    root.appendChild(topRight);

    // Bottom-left: Minimap + Health/Armor/Stamina
    const bottomLeft = document.createElement('div');
    bottomLeft.className = 'vice-bottom-left';
    const mapFrame = document.createElement('div');
    mapFrame.className = 'vice-minimap-frame';
    const mapCanvas = document.createElement('canvas');
    mapCanvas.className = 'vice-minimap-canvas';
    mapFrame.appendChild(mapCanvas);
    this.minimap = new MinimapRenderer(mapCanvas);

    const vitals = document.createElement('div');
    vitals.className = 'vice-panel vice-vitals';
    this.healthFillEl = this.createVitalBar(vitals, 'vice-bar-health');
    this.armorFillEl = this.createVitalBar(vitals, 'vice-bar-armor');
    this.staminaFillEl = this.createVitalBar(vitals, 'vice-bar-stamina');

    bottomLeft.appendChild(mapFrame);
    bottomLeft.appendChild(vitals);
    root.appendChild(bottomLeft);

    // Bottom-right: Vehicle Speedometer
    const bottomRight = document.createElement('div');
    bottomRight.className = 'vice-bottom-right';
    this.speedoBoxEl = document.createElement('div');
    this.speedoBoxEl.className = 'vice-panel vice-speedo hidden';

    const spTop = document.createElement('div');
    spTop.className = 'vice-speedo-top';
    const spLeft = document.createElement('div');
    this.speedValEl = document.createElement('span');
    this.speedValEl.className = 'vice-speed-val';
    this.speedValEl.textContent = '0';
    const spUnit = document.createElement('span');
    spUnit.className = 'vice-speed-unit';
    spUnit.textContent = 'KM/H';
    spLeft.appendChild(this.speedValEl);
    spLeft.appendChild(spUnit);

    this.gearBadgeEl = document.createElement('span');
    this.gearBadgeEl.className = 'vice-gear-badge';
    this.gearBadgeEl.textContent = '1';
    spTop.appendChild(spLeft);
    spTop.appendChild(this.gearBadgeEl);

    const rpmTrack = document.createElement('div');
    rpmTrack.className = 'vice-rpm-track';
    this.rpmFillEl = document.createElement('div');
    this.rpmFillEl.className = 'vice-rpm-fill';
    rpmTrack.appendChild(this.rpmFillEl);

    const spFlags = document.createElement('div');
    spFlags.className = 'vice-speedo-flags';
    const rpmLbl = document.createElement('span');
    rpmLbl.textContent = 'RPM';
    this.driftFlagEl = document.createElement('span');
    this.driftFlagEl.className = 'vice-flag-drift';
    this.driftFlagEl.textContent = 'DRIFT';
    spFlags.appendChild(rpmLbl);
    spFlags.appendChild(this.driftFlagEl);

    const nitroRow = document.createElement('div');
    nitroRow.className = 'vice-nitro-row';
    const nitroLbl = document.createElement('span');
    nitroLbl.className = 'vice-nitro-label';
    nitroLbl.textContent = 'NITRO';
    const nitroTrack = document.createElement('div');
    nitroTrack.className = 'vice-nitro-track';
    this.nitroFillEl = document.createElement('div');
    this.nitroFillEl.className = 'vice-nitro-fill';
    nitroTrack.appendChild(this.nitroFillEl);
    nitroRow.appendChild(nitroLbl);
    nitroRow.appendChild(nitroTrack);

    this.speedoBoxEl.appendChild(spTop);
    this.speedoBoxEl.appendChild(rpmTrack);
    this.speedoBoxEl.appendChild(spFlags);
    this.speedoBoxEl.appendChild(nitroRow);
    bottomRight.appendChild(this.speedoBoxEl);
    root.appendChild(bottomRight);

    // Bottom-center Interaction Prompt
    this.promptEl = document.createElement('div');
    this.promptEl.className = 'vice-panel vice-interaction-prompt hidden';
    root.appendChild(this.promptEl);

    // Controls Guide (H)
    this.controlsHelpEl = document.createElement('div');
    this.controlsHelpEl.className = 'vice-panel vice-controls-help hidden';
    const chTitle = document.createElement('div');
    chTitle.className = 'vice-controls-title';
    chTitle.textContent = 'Vice City Controls (H)';
    const chList = document.createElement('div');
    chList.className = 'vice-controls-list';
    for (const [key, desc] of CONTROL_BINDINGS) {
      const row = document.createElement('div');
      row.className = 'vice-controls-item';
      const kEl = document.createElement('span');
      kEl.className = 'vice-controls-key';
      kEl.textContent = key;
      const dEl = document.createElement('span');
      dEl.className = 'vice-controls-desc';
      dEl.textContent = desc;
      row.appendChild(kEl);
      row.appendChild(dEl);
      chList.appendChild(row);
    }
    this.controlsHelpEl.appendChild(chTitle);
    this.controlsHelpEl.appendChild(chList);
    root.appendChild(this.controlsHelpEl);

    // Cinematic Center Banner
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'vice-banner accent-gold hidden';
    this.bannerTitleEl = document.createElement('div');
    this.bannerTitleEl.className = 'vice-banner-title';
    this.bannerSubEl = document.createElement('div');
    this.bannerSubEl.className = 'vice-banner-sub';
    this.bannerEl.appendChild(this.bannerTitleEl);
    this.bannerEl.appendChild(this.bannerSubEl);
    root.appendChild(this.bannerEl);

    // Modal / Wheel Overlay Backdrop
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vice-overlay hidden';
    root.appendChild(this.overlayEl);

    this.wheels = new RadialWheelController(this.overlayEl, {
      onSelectWeapon: (weaponId: WeaponId) => this.callbacks?.onSelectWeapon(weaponId),
      onSelectRadioStation: (stationId: RadioStationId) =>
        this.callbacks?.onSelectRadioStation(stationId),
      onClose: () => {
        this.setScreen('hud');
        this.callbacks?.onResumeGame();
      },
    });
    if (this.weaponCatalog.length > 0) {
      this.wheels.setWeaponCatalog(this.weaponCatalog);
    }

    this.modals = new UIModalsController(root, this.overlayEl, {
      onSwitchProtagonist: (target: ProtagonistId) => this.callbacks?.onSwitchProtagonist(target),
      onSetWaypoint: (wp: Vec2 | null) => {
        this.currentWaypoint = wp;
        this.callbacks?.onSetWaypoint(wp);
        if (this.screen === 'pause_map') {
          this.modals?.renderPauseMap(this.latestSnapshot, this.currentWaypoint);
        }
      },
      onApplyGraphicsQuality: (q: GraphicsQuality, custom?: Partial<GraphicsSettings>) =>
        this.callbacks?.onApplyGraphicsQuality(q, custom),
      onSetMasterVolume: (vol: number) => this.callbacks?.onSetMasterVolume(vol),
      onTransferToTrunk: (w: WeaponId) => {
        this.callbacks?.onTransferToTrunk(w);
        if (this.latestSnapshot) {
          this.modals?.renderTrunkStash(this.latestSnapshot.inventory);
        }
      },
      onRetrieveFromTrunk: (w: WeaponId) => {
        this.callbacks?.onRetrieveFromTrunk(w);
        if (this.latestSnapshot) {
          this.modals?.renderTrunkStash(this.latestSnapshot.inventory);
        }
      },
      onNavigateScreen: (screen: UIScreenState) => this.setScreen(screen),
      onResumeGame: () => {
        this.setScreen('hud');
        this.callbacks?.onResumeGame();
      },
      onSetTimeOfDay: (hour: number) => this.extendedCallbacks?.onSetTimeOfDay(hour),
      onSetWeather: (weather: WeatherType) => this.extendedCallbacks?.onSetWeather(weather),
      onSaveGame: () => this.extendedCallbacks?.onSaveGame(),
    });
    if (this.weaponCatalog.length > 0) {
      this.modals.setWeaponCatalog(this.weaponCatalog);
    }

    document.body.appendChild(root);
    this.rootEl = root;
  }

  private createVitalBar(parent: HTMLElement, fillClass: string): HTMLElement {
    const track = document.createElement('div');
    track.className = 'vice-bar-track';
    const fill = document.createElement('div');
    fill.className = `vice-bar-fill ${fillClass}`;
    track.appendChild(fill);
    parent.appendChild(track);
    return fill;
  }

  private applyScreenState(screen: UIScreenState): void {
    this.shopOpen = false;
    if (!this.overlayEl || !this.wheels || !this.modals) return;

    if (screen === 'hud') {
      this.overlayEl.classList.add('hidden');
      this.modals.showModal('none');
      return;
    }

    this.overlayEl.classList.remove('hidden');

    const wheelEl = this.overlayEl.querySelector('.vice-wheel-container') as HTMLElement | null;
    const isWheel = screen === 'weapon_wheel' || screen === 'radio_wheel';
    if (wheelEl) {
      wheelEl.style.display = isWheel ? 'block' : 'none';
    }

    if (screen === 'weapon_wheel') {
      this.modals.showModal('none');
      this.wheels.renderWeaponWheel(this.latestSnapshot?.inventory ?? null);
    } else if (screen === 'radio_wheel') {
      this.modals.showModal('none');
      this.wheels.renderRadioWheel(this.latestSnapshot?.radioStation ?? 'off');
    } else if (screen === 'pause_map') {
      this.modals.showModal('pause_map');
      this.modals.renderPauseMap(this.latestSnapshot, this.currentWaypoint);
    } else if (screen === 'trunk_stash') {
      this.modals.showModal('trunk_stash');
      this.modals.renderTrunkStash(this.latestSnapshot?.inventory ?? null);
    } else if (screen === 'settings') {
      this.modals.showModal('settings');
    }
  }

  private syncWantedDom(snapshot: HudStateSnapshot): void {
    if (!this.wantedRowEl || !this.wantedCooldownFillEl) return;

    const sig = `${snapshot.wantedLevel}|${snapshot.wantedSearching}`;
    if (sig !== this.prevWantedSig) {
      this.prevWantedSig = sig;
      if (snapshot.wantedLevel === 0) {
        this.wantedRowEl.className = 'vice-wanted-row hidden';
      } else {
        const modeClass = snapshot.wantedSearching ? 'searching' : 'pursuit';
        this.wantedRowEl.className = `vice-wanted-row ${modeClass}`;
      }
      for (let i = 0; i < this.starEls.length; i++) {
        this.starEls[i]!.classList.toggle('active', i < snapshot.wantedLevel);
      }
    }

    const cdPct = Math.round(Math.min(1, Math.max(0, snapshot.wantedCooldownProgress)) * 100);
    if (cdPct !== this.prevWantedCdPct) {
      this.prevWantedCdPct = cdPct;
      this.wantedCooldownFillEl.style.width = `${cdPct}%`;
    }
  }

  private syncProtagonistAndCashDom(snapshot: HudStateSnapshot): void {
    if (this.protagonistBadgeEl && snapshot.protagonistName !== this.prevProtagonist) {
      this.prevProtagonist = snapshot.protagonistName;
      this.protagonistBadgeEl.textContent = snapshot.protagonistName;
    }
    const roundedCash = Math.floor(snapshot.cash);
    if (this.cashEl && roundedCash !== this.prevCash) {
      this.prevCash = roundedCash;
      this.cashEl.textContent = formatCash(roundedCash);
    }
  }

  private syncVitalsDom(snapshot: HudStateSnapshot): void {
    const hPct = Math.round(
      (Math.max(0, snapshot.health) / Math.max(1, snapshot.maxHealth)) * 100
    );
    const aPct = Math.round(
      (Math.max(0, snapshot.armor) / Math.max(1, snapshot.maxArmor)) * 100
    );
    const sPct = Math.round(Math.min(100, Math.max(0, snapshot.stamina)));

    if (this.healthFillEl && hPct !== this.prevHealthPct) {
      this.prevHealthPct = hPct;
      this.healthFillEl.style.width = `${hPct}%`;
    }
    if (this.armorFillEl && aPct !== this.prevArmorPct) {
      this.prevArmorPct = aPct;
      this.armorFillEl.style.width = `${aPct}%`;
    }
    if (this.staminaFillEl && sPct !== this.prevStaminaPct) {
      this.prevStaminaPct = sPct;
      this.staminaFillEl.style.width = `${sPct}%`;
    }
  }

  private syncWeaponDom(snapshot: HudStateSnapshot): void {
    if (!this.weaponNameEl || !this.weaponAmmoEl) return;
    const eq = snapshot.inventory.equippedWeapon;
    const slot = snapshot.inventory.slots.find((s) => s.weaponId === eq);
    const ammoText =
      eq === 'unarmed' || eq === 'bat_neon'
        ? 'MELEE'
        : slot?.isReloading
          ? 'RELOAD'
          : slot
            ? `${slot.ammoInMag} / ${slot.reserveAmmo}`
            : '0 / 0';

    const sig = `${eq}|${ammoText}`;
    if (sig === this.prevWeaponSig) return;
    this.prevWeaponSig = sig;

    this.weaponNameEl.textContent = this.weaponNameMap.get(eq) ?? eq.replace('_', ' ');
    this.weaponAmmoEl.textContent = ammoText;
  }

  private syncRadioDom(snapshot: HudStateSnapshot): void {
    if (!this.radioBannerEl || !this.radioStationEl || !this.radioGenreEl) return;
    if (snapshot.radioStation === this.prevRadio) return;
    this.prevRadio = snapshot.radioStation;

    const info = RADIO_LABELS[snapshot.radioStation];
    this.radioStationEl.textContent = info.title;
    this.radioGenreEl.textContent = info.sub;

    if (snapshot.radioStation !== 'off') {
      this.radioBannerEl.classList.remove('hidden');
      this.radioBannerTimerSec = 4.5;
    } else {
      this.radioBannerEl.classList.add('hidden');
      this.radioBannerTimerSec = 0;
    }
  }

  private syncMissionDom(snapshot: HudStateSnapshot): void {
    if (!this.missionBoxEl || !this.missionTitleEl || !this.missionObjEl) return;
    const m = snapshot.activeMission;
    const sig = m ? `${m.missionId}|${m.title}|${m.currentObjective?.description ?? ''}` : 'none';
    if (sig === this.prevMissionSig) return;
    this.prevMissionSig = sig;

    if (!m) {
      this.missionBoxEl.classList.add('hidden');
      return;
    }

    this.missionBoxEl.classList.remove('hidden');
    this.missionTitleEl.textContent = m.title;
    this.missionObjEl.textContent = m.currentObjective?.description ?? 'Complete mission';
  }

  private syncVehicleDom(snapshot: HudStateSnapshot): void {
    if (
      !this.speedoBoxEl ||
      !this.speedValEl ||
      !this.gearBadgeEl ||
      !this.rpmFillEl ||
      !this.driftFlagEl
    ) {
      return;
    }

    const vt = snapshot.vehicleTelemetry;
    const inVeh = vt !== null;
    if (inVeh !== this.prevInVehicle) {
      this.prevInVehicle = inVeh;
      this.speedoBoxEl.classList.toggle('hidden', !inVeh);
    }
    if (!vt) return;

    const spd = Math.max(0, Math.round(vt.speedKmh));
    if (spd !== this.prevSpeedKmh) {
      this.prevSpeedKmh = spd;
      this.speedValEl.textContent = String(spd);
    }

    if (vt.currentGear !== this.prevGear) {
      this.prevGear = vt.currentGear;
      this.gearBadgeEl.textContent =
        vt.currentGear < 0 ? 'R' : vt.currentGear === 0 ? 'N' : String(vt.currentGear);
    }

    const rpmPct = Math.round(Math.min(100, Math.max(0, (vt.rpm / 8000) * 100)));
    if (rpmPct !== this.prevRpmPct) {
      this.prevRpmPct = rpmPct;
      this.rpmFillEl.style.width = `${rpmPct}%`;
    }

    if (vt.isDrifting !== this.prevDrift) {
      this.prevDrift = vt.isDrifting;
      this.driftFlagEl.classList.toggle('active', vt.isDrifting);
    }
  }

  private syncPromptDom(prompt: string | null): void {
    if (!this.promptEl || prompt === this.prevPrompt) return;
    this.prevPrompt = prompt;
    if (!prompt) {
      this.promptEl.classList.add('hidden');
      return;
    }
    this.promptEl.classList.remove('hidden');
    this.promptEl.textContent = prompt;
  }
}
