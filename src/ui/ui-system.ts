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
import { UIModalsController } from './modals.js';
import { SmartphoneController } from './smartphone.js';
import { VICE_UI_STYLES } from './styles.js';
import { TitleScreenController } from './title-screen.js';
import type {
  BannerAccent,
  PauseTabId,
  UIExtendedCallbacks,
  UIRaceHudState,
  UISandboxCallbacks,
  UIShopCallbacks,
} from './types.js';
import { RadialWheelController } from './wheels.js';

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
  ['E', "Ammu-Vice / Pay'n'Spray / Save"],
  ['P / ↑', 'Smartphone'],
  ['J', 'Start / Cycle Contract'],
  ['M / Esc', 'Pause Menu'],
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

const WEATHER_CYCLE: readonly WeatherType[] = [
  'clear',
  'tropical_clouds',
  'storm_rain',
  'neon_fog',
];

function formatCash(amount: number): string {
  return `$${Math.max(0, Math.floor(amount)).toLocaleString('en-US')}`;
}

function formatRaceTimer(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

/**
 * Rockstar GTA VI / Leonida DOM + Canvas2D HUD, Title Screen, Smartphone & Tabbed Pause System.
 * Uses dirty-checked DOM mutations for zero per-frame DOM thrashing and
 * provides a safe headless fallback when `document` is unavailable.
 */
export class UISystem implements IUISystem {
  public readonly name = 'UISystem';

  private screen: UIScreenState = 'hud';
  private currentWaypoint: Vec2 | null = null;
  private callbacks: UICallbacks | null = null;
  private extendedCallbacks: UIExtendedCallbacks | null = null;
  private sandboxCallbacks: UISandboxCallbacks = {};
  private weaponCatalog: readonly WeaponSpec[] = [];
  private latestSnapshot: HudStateSnapshot | null = null;

  private telemetryVisible = false;
  private controlsHelpVisible = false;
  private photoModeActive = false;
  private bannerExpiresAtMs = 0;
  private districtBannerExpiresAtMs = 0;
  private hitmarkerExpiresAtMs = 0;
  private shopOpen = false;
  private weatherCycleIdx = 0;

  private rootEl: HTMLElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private hudLayerEl: HTMLElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private photoHintEl: HTMLElement | null = null;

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
  private districtBannerEl: HTMLElement | null = null;
  private districtNameEl: HTMLElement | null = null;
  private districtSubEl: HTMLElement | null = null;
  private raceHudEl: HTMLElement | null = null;
  private raceTitleEl: HTMLElement | null = null;
  private raceCpEl: HTMLElement | null = null;
  private raceTimeEl: HTMLElement | null = null;

  private minimap: MinimapRenderer | null = null;
  private wheels: RadialWheelController | null = null;
  private modals: UIModalsController | null = null;
  private readonly titleScreen: TitleScreenController;
  private readonly smartphone: SmartphoneController;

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
  private prevRaceSig = '';

  private radioBannerTimerSec = 0;
  private nextToastId = 1;
  private readonly toasts: ToastRecord[] = [];
  private readonly weaponNameMap = new Map<WeaponId, string>();

  public constructor() {
    this.titleScreen = new TitleScreenController({
      onPlayFreeRoam: () => {
        this.hideTitleScreen();
        this.sandboxCallbacks.onStartFreeRoam?.();
      },
      onContinueSave: () => {
        this.hideTitleScreen();
        this.sandboxCallbacks.onContinueSave?.();
      },
      onOpenPauseTab: (tab: PauseTabId) => {
        this.hideTitleScreen();
        this.openPauseTab(tab);
      },
    });

    this.smartphone = new SmartphoneController({
      onQuickJobs: () => {
        this.closeSmartphone();
        this.openPauseTab('contracts');
      },
      onMechanic: () => {
        const res = this.sandboxCallbacks.onRequestMechanic?.();
        this.smartphone.setStatusMessage(res?.message ?? 'Personal vehicle delivered!');
        this.showNotification('Mechanic', res?.message ?? 'Vehicle delivered nearby.');
      },
      onFixer: () => {
        const res = this.sandboxCallbacks.onBribeAuthorities?.(500);
        this.smartphone.setStatusMessage(res?.message ?? 'Wanted level cleared ($500)');
        this.showNotification('Fixer', res?.message ?? 'Heat cleared.');
      },
      onArmor: () => {
        const res = this.sandboxCallbacks.onBuyBodyArmor?.(300);
        this.smartphone.setStatusMessage(res?.message ?? 'Body Armor equipped ($300)');
        this.showNotification('Ammu-Vice Express', res?.message ?? 'Armor equipped.');
      },
      onCloudSave: () => {
        this.extendedCallbacks?.onSaveGame();
        void this.sandboxCallbacks.onSaveCloud?.();
        this.smartphone.setStatusMessage('Cloud Save synced!');
        this.showNotification('Cloud Save', 'Progress saved to Leonida Cloud.');
      },
      onPhotoMode: () => {
        this.closeSmartphone();
        this.setPhotoMode(true);
      },
      onRadio: () => {
        this.closeSmartphone();
        this.setScreen('radio_wheel');
      },
      onCycleWeather: () => {
        this.weatherCycleIdx = (this.weatherCycleIdx + 1) % WEATHER_CYCLE.length;
        const w = WEATHER_CYCLE[this.weatherCycleIdx] ?? 'clear';
        this.extendedCallbacks?.onSetWeather(w);
        this.sandboxCallbacks.onSetWeather?.(w);
        this.smartphone.setStatusMessage(`Weather: ${w.replace('_', ' ')}`);
      },
      onMap: () => {
        this.closeSmartphone();
        this.openPauseTab('map');
      },
    });
  }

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
    this.syncHudVisibility();
  }

  public bindCallbacks(callbacks: UICallbacks): void {
    this.callbacks = callbacks;
  }

  public bindExtendedCallbacks(ext: UIExtendedCallbacks): void {
    this.extendedCallbacks = ext;
  }

  public setExtendedUICallbacks(cbs: UISandboxCallbacks): void {
    this.sandboxCallbacks = cbs;
    this.modals?.setSandboxCallbacks(cbs);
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
    if (screen !== 'hud') {
      this.closeSmartphone();
    }
    this.applyScreenState(screen);
  }

  public openPauseTab(tab: PauseTabId): void {
    this.screen = tab === 'graphics' ? 'settings' : 'pause_map';
    this.closeSmartphone();
    this.applyScreenState('pause_map');
    this.modals?.setActiveTab(tab);
  }

  public showTitleScreen(): void {
    this.closeSmartphone();
    this.setPhotoMode(false);
    this.titleScreen.show();
    this.syncHudVisibility();
  }

  public hideTitleScreen(): void {
    this.titleScreen.hide();
    this.syncHudVisibility();
  }

  public isTitleScreenVisible(): boolean {
    return this.titleScreen.isVisible();
  }

  public setTitleHasSave(hasSave: boolean): void {
    this.titleScreen.setHasSave(hasSave);
  }

  public toggleSmartphone(): void {
    if (this.titleScreen.isVisible()) return;
    if (this.screen !== 'hud') return;
    this.smartphone.toggle();
  }

  public isSmartphoneVisible(): boolean {
    return this.smartphone.isVisible();
  }

  public closeSmartphone(): void {
    this.smartphone.close();
  }

  public setClockAndDistrict(hour24: number, districtName: string): void {
    this.smartphone.setClockAndDistrict(hour24, districtName);
  }

  public setPhotoMode(active: boolean): void {
    this.photoModeActive = active;
    this.sandboxCallbacks.onTogglePhotoMode?.(active);
    this.photoHintEl?.classList.toggle('hidden', !active);
    this.syncHudVisibility();
  }

  public isPhotoModeActive(): boolean {
    return this.photoModeActive;
  }

  public showDistrictBanner(name: string, subtitle = 'VICE CITY • LEONIDA', durationMs = 3000): void {
    this.districtBannerExpiresAtMs = Date.now() + Math.max(500, durationMs);
    if (!this.districtBannerEl || !this.districtNameEl || !this.districtSubEl) return;
    this.districtNameEl.textContent = name;
    this.districtSubEl.textContent = subtitle;
    this.districtBannerEl.classList.remove('hidden');
  }

  public setRaceHudState(state: UIRaceHudState | null): void {
    if (!this.raceHudEl || !this.raceTitleEl || !this.raceCpEl || !this.raceTimeEl) return;
    if (!state) {
      if (this.prevRaceSig !== 'none') {
        this.prevRaceSig = 'none';
        this.raceHudEl.classList.add('hidden');
      }
      return;
    }

    const timeStr = formatRaceTimer(state.elapsedSec);
    const sig = `${state.raceId}|${state.checkpointIndex}|${state.totalCheckpoints}|${timeStr}`;
    if (sig === this.prevRaceSig) return;
    this.prevRaceSig = sig;

    this.raceHudEl.classList.remove('hidden');
    this.raceTitleEl.textContent = state.title;
    this.raceCpEl.textContent = `CP ${state.checkpointIndex + 1} / ${state.totalCheckpoints}`;
    this.raceTimeEl.textContent = `${timeStr} / ${state.parSeconds}s`;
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
      card.className = 'gta6-glass gta6-toast';

      const titleEl = document.createElement('div');
      titleEl.className = 'gta6-toast-title';
      titleEl.textContent = title;

      const msgEl = document.createElement('div');
      msgEl.className = 'gta6-toast-msg';
      msgEl.textContent = message;

      card.appendChild(titleEl);
      card.appendChild(msgEl);
      this.toastStackEl.appendChild(card);
      element = card;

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
    this.bannerEl.className = `gta6-banner accent-${accent}`;
  }

  public setNitroLevel(level01: number): void {
    const pct = Math.round(
      Math.min(1, Math.max(0, Number.isFinite(level01) ? level01 : 0)) * 100
    );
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
    this.closeSmartphone();
    if (!this.overlayEl || !this.modals) return;

    const wheelEl = this.overlayEl.querySelector('.gta6-wheel-container') as HTMLElement | null;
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

    if (this.districtBannerExpiresAtMs > 0 && nowMs >= this.districtBannerExpiresAtMs) {
      this.districtBannerExpiresAtMs = 0;
      this.districtBannerEl?.classList.add('hidden');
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

    if (
      this.latestSnapshot &&
      this.screen === 'hud' &&
      !this.shopOpen &&
      !this.titleScreen.isVisible() &&
      !this.photoModeActive
    ) {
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
    this.hudLayerEl = null;
    this.overlayEl = null;
    this.photoHintEl = null;
    this.minimap = null;
    this.wheels = null;
    this.modals = null;
    this.controlsHelpEl = null;
    this.bannerEl = null;
    this.bannerTitleEl = null;
    this.bannerSubEl = null;
    this.districtBannerEl = null;
    this.districtNameEl = null;
    this.districtSubEl = null;
    this.raceHudEl = null;
    this.raceTitleEl = null;
    this.raceCpEl = null;
    this.raceTimeEl = null;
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

    const hudLayer = document.createElement('div');
    hudLayer.className = 'gta6-hud-layer';
    this.hudLayerEl = hudLayer;

    // Crosshair & Hitmarker
    const crosshair = document.createElement('div');
    crosshair.className = 'gta6-crosshair';
    hudLayer.appendChild(crosshair);

    this.hitmarkerEl = document.createElement('div');
    this.hitmarkerEl.className = 'gta6-hitmarker';
    hudLayer.appendChild(this.hitmarkerEl);

    // Top-left: Compact F3 Telemetry + Toasts
    const topLeft = document.createElement('div');
    topLeft.className = 'gta6-top-left';
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'gta6-toast-stack';
    topLeft.appendChild(this.toastStackEl);
    hudLayer.appendChild(topLeft);

    // Top-center: Live Street Race HUD
    this.raceHudEl = document.createElement('div');
    this.raceHudEl.className = 'gta6-glass gta6-race-hud hidden';
    this.raceTitleEl = document.createElement('span');
    this.raceTitleEl.className = 'gta6-race-title';
    this.raceCpEl = document.createElement('span');
    this.raceCpEl.className = 'gta6-race-cp';
    this.raceTimeEl = document.createElement('span');
    this.raceTimeEl.className = 'gta6-race-time';
    this.raceHudEl.appendChild(this.raceTitleEl);
    this.raceHudEl.appendChild(this.raceCpEl);
    this.raceHudEl.appendChild(this.raceTimeEl);
    hudLayer.appendChild(this.raceHudEl);

    // Top-right: Wanted + Protagonist/Cash + Weapon + Mission + Radio
    const topRight = document.createElement('div');
    topRight.className = 'gta6-top-right';

    this.wantedRowEl = document.createElement('div');
    this.wantedRowEl.className = 'gta6-wanted-row hidden';
    for (let i = 0; i < 5; i++) {
      const star = document.createElement('span');
      star.className = 'gta6-star';
      star.textContent = '★';
      this.wantedRowEl.appendChild(star);
      this.starEls.push(star);
    }
    const cdTrack = document.createElement('div');
    cdTrack.className = 'gta6-wanted-cooldown';
    this.wantedCooldownFillEl = document.createElement('div');
    this.wantedCooldownFillEl.className = 'gta6-wanted-cooldown-fill';
    cdTrack.appendChild(this.wantedCooldownFillEl);
    this.wantedRowEl.appendChild(cdTrack);

    const cashRow = document.createElement('div');
    cashRow.className = 'gta6-glass gta6-cash-row';
    this.protagonistBadgeEl = document.createElement('span');
    this.protagonistBadgeEl.className = 'gta6-protagonist-tag';
    this.protagonistBadgeEl.textContent = 'LUCIA';
    this.cashEl = document.createElement('span');
    this.cashEl.className = 'gta6-cash-val';
    this.cashEl.textContent = '$0';
    cashRow.appendChild(this.protagonistBadgeEl);
    cashRow.appendChild(this.cashEl);

    const weaponRow = document.createElement('div');
    weaponRow.className = 'gta6-glass gta6-weapon-pill';
    this.weaponNameEl = document.createElement('span');
    this.weaponNameEl.className = 'gta6-weapon-name';
    this.weaponNameEl.textContent = 'Unarmed';
    this.weaponAmmoEl = document.createElement('span');
    this.weaponAmmoEl.className = 'gta6-weapon-ammo';
    this.weaponAmmoEl.textContent = '—';
    weaponRow.appendChild(this.weaponNameEl);
    weaponRow.appendChild(this.weaponAmmoEl);

    this.missionBoxEl = document.createElement('div');
    this.missionBoxEl.className = 'gta6-glass gta6-mission-pill hidden';
    this.missionTitleEl = document.createElement('div');
    this.missionTitleEl.className = 'gta6-mission-title';
    this.missionObjEl = document.createElement('div');
    this.missionObjEl.className = 'gta6-mission-obj';
    this.missionBoxEl.appendChild(this.missionTitleEl);
    this.missionBoxEl.appendChild(this.missionObjEl);

    this.radioBannerEl = document.createElement('div');
    this.radioBannerEl.className = 'gta6-glass gta6-radio-banner hidden';
    this.radioStationEl = document.createElement('div');
    this.radioStationEl.className = 'gta6-radio-station';
    this.radioGenreEl = document.createElement('div');
    this.radioGenreEl.className = 'gta6-radio-genre';
    this.radioBannerEl.appendChild(this.radioStationEl);
    this.radioBannerEl.appendChild(this.radioGenreEl);

    topRight.appendChild(this.wantedRowEl);
    topRight.appendChild(cashRow);
    topRight.appendChild(weaponRow);
    topRight.appendChild(this.missionBoxEl);
    topRight.appendChild(this.radioBannerEl);
    hudLayer.appendChild(topRight);

    // Bottom-left: Angled Rockstar Minimap + 3 Segmented Flush Bars
    const bottomLeft = document.createElement('div');
    bottomLeft.className = 'gta6-bottom-left';
    const mapFrame = document.createElement('div');
    mapFrame.className = 'gta6-minimap-frame';
    const mapCanvas = document.createElement('canvas');
    mapCanvas.className = 'gta6-minimap-canvas';
    mapFrame.appendChild(mapCanvas);
    this.minimap = new MinimapRenderer(mapCanvas);

    const vitals = document.createElement('div');
    vitals.className = 'gta6-vitals-strip';
    this.healthFillEl = this.createVitalBar(vitals, 'gta6-bar-health');
    this.armorFillEl = this.createVitalBar(vitals, 'gta6-bar-armor');
    this.staminaFillEl = this.createVitalBar(vitals, 'gta6-bar-stamina');

    bottomLeft.appendChild(mapFrame);
    bottomLeft.appendChild(vitals);
    hudLayer.appendChild(bottomLeft);

    // Bottom-right: Vehicle Speedometer
    const bottomRight = document.createElement('div');
    bottomRight.className = 'gta6-bottom-right';
    this.speedoBoxEl = document.createElement('div');
    this.speedoBoxEl.className = 'gta6-glass gta6-speedo hidden';

    const spTop = document.createElement('div');
    spTop.className = 'gta6-speedo-top';
    const spLeft = document.createElement('div');
    this.speedValEl = document.createElement('span');
    this.speedValEl.className = 'gta6-speed-val';
    this.speedValEl.textContent = '0';
    const spUnit = document.createElement('span');
    spUnit.className = 'gta6-speed-unit';
    spUnit.textContent = 'KM/H';
    spLeft.appendChild(this.speedValEl);
    spLeft.appendChild(spUnit);

    this.gearBadgeEl = document.createElement('span');
    this.gearBadgeEl.className = 'gta6-gear-badge';
    this.gearBadgeEl.textContent = '1';
    spTop.appendChild(spLeft);
    spTop.appendChild(this.gearBadgeEl);

    const rpmTrack = document.createElement('div');
    rpmTrack.className = 'gta6-rpm-track';
    this.rpmFillEl = document.createElement('div');
    this.rpmFillEl.className = 'gta6-rpm-fill';
    rpmTrack.appendChild(this.rpmFillEl);

    const spFlags = document.createElement('div');
    spFlags.className = 'gta6-speedo-flags';
    const rpmLbl = document.createElement('span');
    rpmLbl.textContent = 'RPM';
    this.driftFlagEl = document.createElement('span');
    this.driftFlagEl.className = 'gta6-flag-drift';
    this.driftFlagEl.textContent = 'DRIFT';
    spFlags.appendChild(rpmLbl);
    spFlags.appendChild(this.driftFlagEl);

    const nitroRow = document.createElement('div');
    nitroRow.className = 'gta6-nitro-row';
    const nitroLbl = document.createElement('span');
    nitroLbl.className = 'gta6-nitro-label';
    nitroLbl.textContent = 'NITRO';
    const nitroTrack = document.createElement('div');
    nitroTrack.className = 'gta6-nitro-track';
    this.nitroFillEl = document.createElement('div');
    this.nitroFillEl.className = 'gta6-nitro-fill';
    nitroTrack.appendChild(this.nitroFillEl);
    nitroRow.appendChild(nitroLbl);
    nitroRow.appendChild(nitroTrack);

    this.speedoBoxEl.appendChild(spTop);
    this.speedoBoxEl.appendChild(rpmTrack);
    this.speedoBoxEl.appendChild(spFlags);
    this.speedoBoxEl.appendChild(nitroRow);
    bottomRight.appendChild(this.speedoBoxEl);
    hudLayer.appendChild(bottomRight);

    // Dynamic District Banner
    this.districtBannerEl = document.createElement('div');
    this.districtBannerEl.className = 'gta6-district-banner hidden';
    this.districtNameEl = document.createElement('div');
    this.districtNameEl.className = 'gta6-district-name';
    this.districtSubEl = document.createElement('div');
    this.districtSubEl.className = 'gta6-district-sub';
    this.districtBannerEl.appendChild(this.districtNameEl);
    this.districtBannerEl.appendChild(this.districtSubEl);
    hudLayer.appendChild(this.districtBannerEl);

    // Bottom-center Interaction Prompt
    this.promptEl = document.createElement('div');
    this.promptEl.className = 'gta6-glass gta6-interaction-prompt hidden';
    hudLayer.appendChild(this.promptEl);

    // Controls Guide (H)
    this.controlsHelpEl = document.createElement('div');
    this.controlsHelpEl.className = 'gta6-glass gta6-controls-help hidden';
    const chTitle = document.createElement('div');
    chTitle.className = 'gta6-controls-title';
    chTitle.textContent = 'Leonida Controls (H)';
    const chList = document.createElement('div');
    chList.className = 'gta6-controls-list';
    for (const [key, desc] of CONTROL_BINDINGS) {
      const row = document.createElement('div');
      row.className = 'gta6-controls-item';
      const kEl = document.createElement('span');
      kEl.className = 'gta6-controls-key';
      kEl.textContent = key;
      const dEl = document.createElement('span');
      dEl.className = 'gta6-controls-desc';
      dEl.textContent = desc;
      row.appendChild(kEl);
      row.appendChild(dEl);
      chList.appendChild(row);
    }
    this.controlsHelpEl.appendChild(chTitle);
    this.controlsHelpEl.appendChild(chList);
    hudLayer.appendChild(this.controlsHelpEl);

    // Cinematic Center Banner
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'gta6-banner accent-gold hidden';
    this.bannerTitleEl = document.createElement('div');
    this.bannerTitleEl.className = 'gta6-banner-title';
    this.bannerSubEl = document.createElement('div');
    this.bannerSubEl.className = 'gta6-banner-sub';
    this.bannerEl.appendChild(this.bannerTitleEl);
    this.bannerEl.appendChild(this.bannerSubEl);
    hudLayer.appendChild(this.bannerEl);

    root.appendChild(hudLayer);

    // Photo Mode Exit Hint (visible even when HUD hidden)
    this.photoHintEl = document.createElement('div');
    this.photoHintEl.className = 'gta6-glass gta6-photo-hint hidden';
    this.photoHintEl.textContent = '[P / Esc] Exit Photo Mode';
    root.appendChild(this.photoHintEl);

    // Smartphone (P / ArrowUp)
    this.smartphone.mount(root);

    // Modal / Wheel Overlay Backdrop
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'gta6-overlay hidden';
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
      onSelectRadioStation: (stationId: RadioStationId) =>
        this.callbacks?.onSelectRadioStation(stationId),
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
      onStartMission: (missionId: MissionId) => this.extendedCallbacks?.onStartMission(missionId),
    });
    this.modals.setSandboxCallbacks(this.sandboxCallbacks);
    if (this.weaponCatalog.length > 0) {
      this.modals.setWeaponCatalog(this.weaponCatalog);
    }

    // Cinematic Title Screen (top z-index)
    this.titleScreen.mount(root);

    document.body.appendChild(root);
    this.rootEl = root;
  }

  private createVitalBar(parent: HTMLElement, fillClass: string): HTMLElement {
    const track = document.createElement('div');
    track.className = 'gta6-bar-track';
    const fill = document.createElement('div');
    fill.className = `gta6-bar-fill ${fillClass}`;
    track.appendChild(fill);
    parent.appendChild(track);
    return fill;
  }

  private syncHudVisibility(): void {
    const hideHud = this.titleScreen.isVisible() || this.photoModeActive;
    this.hudLayerEl?.classList.toggle('hidden', hideHud);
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

    const wheelEl = this.overlayEl.querySelector('.gta6-wheel-container') as HTMLElement | null;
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
        this.wantedRowEl.className = 'gta6-wanted-row hidden';
      } else {
        const modeClass = snapshot.wantedSearching ? 'searching' : 'pursuit';
        this.wantedRowEl.className = `gta6-wanted-row ${modeClass}`;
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
    this.missionObjEl.textContent = m.currentObjective?.description ?? 'Complete contract';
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
