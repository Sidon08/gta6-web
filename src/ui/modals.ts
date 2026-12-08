import type { InventoryState, WeaponSpec } from '../core/contracts/gameplay.js';
import type {
  GraphicsQuality,
  GraphicsSettings,
  ProtagonistId,
  TelemetrySnapshot,
  Vec2,
  WeaponId,
  WeatherType,
} from '../core/contracts/types.js';
import { PERFORMANCE_BUDGET } from '../core/contracts/types.js';
import type { HudStateSnapshot, UIScreenState } from '../core/contracts/ui.js';
import { PauseMapRenderer } from './pause-map.js';

export interface UIShopCallbacks {
  onBuyWeaponOrAmmo(
    weaponId: WeaponId,
    cost: number
  ): { readonly ok: boolean; readonly message: string };
  onPayAndSpray(cost: number, paintHex?: number): boolean;
  onClose(): void;
}

export interface ModalCallbacks {
  onSwitchProtagonist(target: ProtagonistId): void;
  onSetWaypoint(worldPos: Vec2 | null): void;
  onApplyGraphicsQuality(quality: GraphicsQuality, custom?: Partial<GraphicsSettings>): void;
  onSetMasterVolume(volume01: number): void;
  onTransferToTrunk(weaponId: WeaponId): void;
  onRetrieveFromTrunk(weaponId: WeaponId): void;
  onNavigateScreen(screen: UIScreenState): void;
  onResumeGame(): void;
  onSetTimeOfDay(hour: number): void;
  onSetWeather(weather: WeatherType): void;
  onSaveGame(): void;
}

const QUALITY_PRESETS: Record<GraphicsQuality, GraphicsSettings> = {
  low: {
    quality: 'low',
    renderScale: 0.75,
    shadowsEnabled: false,
    shadowMapSize: 512,
    bloomEnabled: false,
    ssrEnabled: false,
    drawDistanceMeters: 350,
    maxTrafficVehicles: 16,
    maxPedestrians: 24,
    targetFps: 60,
  },
  medium: {
    quality: 'medium',
    renderScale: 0.9,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    bloomEnabled: true,
    ssrEnabled: false,
    drawDistanceMeters: 550,
    maxTrafficVehicles: 32,
    maxPedestrians: 48,
    targetFps: 60,
  },
  high: {
    quality: 'high',
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    bloomEnabled: true,
    ssrEnabled: true,
    drawDistanceMeters: 750,
    maxTrafficVehicles: 48,
    maxPedestrians: 72,
    targetFps: 60,
  },
  ultra: {
    quality: 'ultra',
    renderScale: 1.0,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    bloomEnabled: true,
    ssrEnabled: true,
    drawDistanceMeters: 900,
    maxTrafficVehicles: 64,
    maxPedestrians: 96,
    targetFps: 120,
  },
};

function makeButton(label: string, pink: boolean, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = pink ? 'vice-btn pink' : 'vice-btn';
  btn.textContent = label;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

/**
 * Renders the Trunk Stash, Interactive Pause Map, Graphics/Audio Settings modals,
 * and F3 Debug Telemetry Overlay.
 */
export class UIModalsController {
  private readonly callbacks: ModalCallbacks;

  // Pause Map
  private readonly pauseMapModal: HTMLElement;
  private readonly pauseMapRenderer: PauseMapRenderer;
  private readonly waypointLabelEl: HTMLElement;

  // Trunk Stash
  private readonly trunkModal: HTMLElement;
  private readonly carriedListEl: HTMLElement;
  private readonly trunkListEl: HTMLElement;

  // Settings
  private readonly settingsModal: HTMLElement;
  private currentQuality: GraphicsQuality = 'high';
  private customSettings: GraphicsSettings = { ...QUALITY_PRESETS.high };
  private volume01 = 0.85;
  private readonly volumeLabelEl: HTMLElement;
  private readonly shadowsToggleBtn: HTMLButtonElement;
  private readonly bloomToggleBtn: HTMLButtonElement;
  private readonly ssrToggleBtn: HTMLButtonElement;
  private readonly qualityBtns = new Map<GraphicsQuality, HTMLButtonElement>();
  private readonly timeBtns = new Map<number, HTMLButtonElement>();
  private readonly weatherBtns = new Map<WeatherType, HTMLButtonElement>();
  private activeTimePreset = 18.25;
  private activeWeatherPreset: WeatherType = 'clear';

  // Ammu-Vice & Pay'n'Spray Shop Modal
  private readonly shopModal: HTMLElement;
  private readonly shopCashEl: HTMLElement;
  private readonly shopStatusEl: HTMLElement;
  private readonly shopWeaponListEl: HTMLElement;
  private readonly shopSprayListEl: HTMLElement;
  private activeShopCallbacks: UIShopCallbacks | null = null;
  private shopCash = 0;
  private shopInventory: InventoryState | null = null;

  // Telemetry Overlay
  private readonly telemetryEl: HTMLElement;
  private readonly telLineFps: HTMLElement;
  private readonly telLineSim: HTMLElement;
  private readonly telLineRender: HTMLElement;
  private readonly telLineMem: HTMLElement;
  private prevTelemetrySig = '';

  private weaponNames = new Map<WeaponId, string>();

  public constructor(rootEl: HTMLElement, overlayEl: HTMLElement, callbacks: ModalCallbacks) {
    this.callbacks = callbacks;

    // 1. Pause Map Modal
    this.pauseMapModal = document.createElement('div');
    this.pauseMapModal.className = 'vice-panel vice-modal';
    this.pauseMapModal.style.display = 'none';

    const pmHeader = document.createElement('div');
    pmHeader.className = 'vice-modal-header';
    const pmTitle = document.createElement('div');
    pmTitle.className = 'vice-modal-title';
    pmTitle.textContent = 'Vice City GPS & Switch';
    const pmHeaderBtns = document.createElement('div');
    pmHeaderBtns.className = 'vice-btn-row';
    pmHeaderBtns.appendChild(
      makeButton('Switch Lucia', false, () => this.callbacks.onSwitchProtagonist('lucia'))
    );
    pmHeaderBtns.appendChild(
      makeButton('Switch Jason', false, () => this.callbacks.onSwitchProtagonist('jason'))
    );
    pmHeaderBtns.appendChild(
      makeButton('Clear GPS', false, () => this.callbacks.onSetWaypoint(null))
    );
    pmHeaderBtns.appendChild(
      makeButton('Settings', false, () => this.callbacks.onNavigateScreen('settings'))
    );
    pmHeaderBtns.appendChild(
      makeButton('Resume', true, () => this.callbacks.onResumeGame())
    );
    pmHeader.appendChild(pmTitle);
    pmHeader.appendChild(pmHeaderBtns);

    const pmCanvas = document.createElement('canvas');
    pmCanvas.className = 'vice-pause-map-canvas';
    this.pauseMapRenderer = new PauseMapRenderer(pmCanvas, {
      onSetWaypoint: (wp) => this.callbacks.onSetWaypoint(wp),
    });

    this.waypointLabelEl = document.createElement('div');
    this.waypointLabelEl.style.fontSize = '12px';
    this.waypointLabelEl.style.color = '#00f0ff';
    this.waypointLabelEl.textContent =
      'Left-click map to set GPS waypoint • Right-click to clear • Scroll to zoom • Drag to pan';

    this.pauseMapModal.appendChild(pmHeader);
    this.pauseMapModal.appendChild(pmCanvas);
    this.pauseMapModal.appendChild(this.waypointLabelEl);
    overlayEl.appendChild(this.pauseMapModal);

    // 2. Trunk Stash Modal
    this.trunkModal = document.createElement('div');
    this.trunkModal.className = 'vice-panel vice-modal';
    this.trunkModal.style.display = 'none';

    const trHeader = document.createElement('div');
    trHeader.className = 'vice-modal-header';
    const trTitle = document.createElement('div');
    trTitle.className = 'vice-modal-title';
    trTitle.textContent = 'Personal Vehicle Trunk Armory';
    trHeader.appendChild(trTitle);
    trHeader.appendChild(makeButton('Close', true, () => this.callbacks.onResumeGame()));

    const trCols = document.createElement('div');
    trCols.className = 'vice-columns';

    const carriedCard = document.createElement('div');
    carriedCard.className = 'vice-list-card';
    const carriedHdr = document.createElement('div');
    carriedHdr.style.fontWeight = '800';
    carriedHdr.style.color = '#00f0ff';
    carriedHdr.textContent = 'Carried Weapons';
    this.carriedListEl = document.createElement('div');
    this.carriedListEl.className = 'vice-list-card';
    this.carriedListEl.style.padding = '0';
    this.carriedListEl.style.border = 'none';
    carriedCard.appendChild(carriedHdr);
    carriedCard.appendChild(this.carriedListEl);

    const trunkCard = document.createElement('div');
    trunkCard.className = 'vice-list-card';
    const trunkHdr = document.createElement('div');
    trunkHdr.style.fontWeight = '800';
    trunkHdr.style.color = '#ff6ec7';
    trunkHdr.textContent = 'Trunk Stash';
    this.trunkListEl = document.createElement('div');
    this.trunkListEl.className = 'vice-list-card';
    this.trunkListEl.style.padding = '0';
    this.trunkListEl.style.border = 'none';
    trunkCard.appendChild(trunkHdr);
    trunkCard.appendChild(this.trunkListEl);

    trCols.appendChild(carriedCard);
    trCols.appendChild(trunkCard);
    this.trunkModal.appendChild(trHeader);
    this.trunkModal.appendChild(trCols);
    overlayEl.appendChild(this.trunkModal);

    // 3. Settings Modal
    this.settingsModal = document.createElement('div');
    this.settingsModal.className = 'vice-panel vice-modal';
    this.settingsModal.style.display = 'none';

    const stHeader = document.createElement('div');
    stHeader.className = 'vice-modal-header';
    const stTitle = document.createElement('div');
    stTitle.className = 'vice-modal-title';
    stTitle.textContent = 'Graphics & Audio Settings';
    const stBtns = document.createElement('div');
    stBtns.className = 'vice-btn-row';
    stBtns.appendChild(
      makeButton('Save to Cloud', false, () => this.callbacks.onSaveGame())
    );
    stBtns.appendChild(
      makeButton('Map', false, () => this.callbacks.onNavigateScreen('pause_map'))
    );
    stBtns.appendChild(makeButton('Resume', true, () => this.callbacks.onResumeGame()));
    stHeader.appendChild(stTitle);
    stHeader.appendChild(stBtns);

    const presetRow = document.createElement('div');
    presetRow.className = 'vice-btn-row';
    const qualities: readonly GraphicsQuality[] = ['low', 'medium', 'high', 'ultra'];
    for (const q of qualities) {
      const btn = makeButton(`Quality: ${q.toUpperCase()}`, q === this.currentQuality, () =>
        this.applyQualityPreset(q)
      );
      this.qualityBtns.set(q, btn);
      presetRow.appendChild(btn);
    }

    const timeLabel = document.createElement('div');
    timeLabel.className = 'vice-settings-section-label';
    timeLabel.textContent = 'Time of Day';

    const timeRow = document.createElement('div');
    timeRow.className = 'vice-btn-row';
    const timePresets: readonly { readonly label: string; readonly hour: number }[] = [
      { label: 'Dawn 06:15', hour: 6.25 },
      { label: 'Noon 12:30', hour: 12.5 },
      { label: 'Sunset 18:15', hour: 18.25 },
      { label: 'Night 22:30', hour: 22.5 },
    ];
    for (const tp of timePresets) {
      const btn = makeButton(tp.label, tp.hour === this.activeTimePreset, () => {
        this.activeTimePreset = tp.hour;
        this.syncEnvironmentLabels();
        this.callbacks.onSetTimeOfDay(tp.hour);
      });
      this.timeBtns.set(tp.hour, btn);
      timeRow.appendChild(btn);
    }

    const weatherLabel = document.createElement('div');
    weatherLabel.className = 'vice-settings-section-label';
    weatherLabel.textContent = 'Weather';

    const weatherRow = document.createElement('div');
    weatherRow.className = 'vice-btn-row';
    const weatherPresets: readonly { readonly label: string; readonly weather: WeatherType }[] = [
      { label: 'Clear', weather: 'clear' },
      { label: 'Tropical Clouds', weather: 'tropical_clouds' },
      { label: 'Storm Rain', weather: 'storm_rain' },
      { label: 'Neon Fog', weather: 'neon_fog' },
    ];
    for (const wp of weatherPresets) {
      const btn = makeButton(wp.label, wp.weather === this.activeWeatherPreset, () => {
        this.activeWeatherPreset = wp.weather;
        this.syncEnvironmentLabels();
        this.callbacks.onSetWeather(wp.weather);
      });
      this.weatherBtns.set(wp.weather, btn);
      weatherRow.appendChild(btn);
    }

    const stGrid = document.createElement('div');
    stGrid.className = 'vice-settings-grid';

    // Master Volume Slider
    const volRow = document.createElement('div');
    volRow.className = 'vice-setting-row';
    this.volumeLabelEl = document.createElement('span');
    this.volumeLabelEl.textContent = `Master Volume: ${Math.round(this.volume01 * 100)}%`;
    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.min = '0';
    volInput.max = '100';
    volInput.value = String(Math.round(this.volume01 * 100));
    volInput.addEventListener('input', () => {
      const next = Number(volInput.value) / 100;
      this.volume01 = next;
      this.volumeLabelEl.textContent = `Master Volume: ${Math.round(next * 100)}%`;
      this.callbacks.onSetMasterVolume(next);
    });
    volRow.appendChild(this.volumeLabelEl);
    volRow.appendChild(volInput);

    // Shadows Toggle
    const shadowRow = document.createElement('div');
    shadowRow.className = 'vice-setting-row';
    const shadowLbl = document.createElement('span');
    shadowLbl.textContent = 'Dynamic Shadows';
    this.shadowsToggleBtn = makeButton('ON', false, () => {
      this.customSettings = {
        ...this.customSettings,
        shadowsEnabled: !this.customSettings.shadowsEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    shadowRow.appendChild(shadowLbl);
    shadowRow.appendChild(this.shadowsToggleBtn);

    // Bloom Toggle
    const bloomRow = document.createElement('div');
    bloomRow.className = 'vice-setting-row';
    const bloomLbl = document.createElement('span');
    bloomLbl.textContent = 'Neon Selective Bloom';
    this.bloomToggleBtn = makeButton('ON', false, () => {
      this.customSettings = {
        ...this.customSettings,
        bloomEnabled: !this.customSettings.bloomEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    bloomRow.appendChild(bloomLbl);
    bloomRow.appendChild(this.bloomToggleBtn);

    // SSR Toggle
    const ssrRow = document.createElement('div');
    ssrRow.className = 'vice-setting-row';
    const ssrLbl = document.createElement('span');
    ssrLbl.textContent = 'Wet Asphalt SSR';
    this.ssrToggleBtn = makeButton('ON', false, () => {
      this.customSettings = {
        ...this.customSettings,
        ssrEnabled: !this.customSettings.ssrEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    ssrRow.appendChild(ssrLbl);
    ssrRow.appendChild(this.ssrToggleBtn);

    stGrid.appendChild(volRow);
    stGrid.appendChild(shadowRow);
    stGrid.appendChild(bloomRow);
    stGrid.appendChild(ssrRow);

    this.settingsModal.appendChild(stHeader);
    this.settingsModal.appendChild(presetRow);
    this.settingsModal.appendChild(stGrid);
    this.settingsModal.appendChild(timeLabel);
    this.settingsModal.appendChild(timeRow);
    this.settingsModal.appendChild(weatherLabel);
    this.settingsModal.appendChild(weatherRow);
    overlayEl.appendChild(this.settingsModal);

    // 4. Ammu-Vice & Pay'n'Spray Shop Modal
    this.shopModal = document.createElement('div');
    this.shopModal.className = 'vice-panel vice-modal';
    this.shopModal.style.display = 'none';

    const shHeader = document.createElement('div');
    shHeader.className = 'vice-modal-header';
    const shTitle = document.createElement('div');
    shTitle.className = 'vice-modal-title';
    shTitle.textContent = "Ammu-Vice & Pay'n'Spray";
    shHeader.appendChild(shTitle);
    shHeader.appendChild(
      makeButton('Close', true, () => {
        this.activeShopCallbacks?.onClose();
      })
    );

    const shBar = document.createElement('div');
    shBar.className = 'vice-shop-bar';
    this.shopCashEl = document.createElement('span');
    this.shopCashEl.className = 'vice-shop-cash';
    this.shopCashEl.textContent = 'Cash: $0';
    this.shopStatusEl = document.createElement('span');
    this.shopStatusEl.className = 'vice-shop-status';
    this.shopStatusEl.textContent = 'Select a weapon upgrade or vehicle respray';
    shBar.appendChild(this.shopCashEl);
    shBar.appendChild(this.shopStatusEl);

    const shCols = document.createElement('div');
    shCols.className = 'vice-columns';

    const weapCard = document.createElement('div');
    weapCard.className = 'vice-list-card';
    const weapHdr = document.createElement('div');
    weapHdr.style.fontWeight = '800';
    weapHdr.style.color = '#00f0ff';
    weapHdr.textContent = 'Ammu-Vice Arsenal';
    this.shopWeaponListEl = document.createElement('div');
    this.shopWeaponListEl.className = 'vice-list-card';
    this.shopWeaponListEl.style.padding = '0';
    this.shopWeaponListEl.style.border = 'none';
    weapCard.appendChild(weapHdr);
    weapCard.appendChild(this.shopWeaponListEl);

    const sprayCard = document.createElement('div');
    sprayCard.className = 'vice-list-card';
    const sprayHdr = document.createElement('div');
    sprayHdr.style.fontWeight = '800';
    sprayHdr.style.color = '#ff6ec7';
    sprayHdr.textContent = "Pay'n'Spray Garage";
    this.shopSprayListEl = document.createElement('div');
    this.shopSprayListEl.className = 'vice-list-card';
    this.shopSprayListEl.style.padding = '0';
    this.shopSprayListEl.style.border = 'none';
    sprayCard.appendChild(sprayHdr);
    sprayCard.appendChild(this.shopSprayListEl);

    shCols.appendChild(weapCard);
    shCols.appendChild(sprayCard);

    this.shopModal.appendChild(shHeader);
    this.shopModal.appendChild(shBar);
    this.shopModal.appendChild(shCols);
    overlayEl.appendChild(this.shopModal);

    // 5. Telemetry Overlay (F3)
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'vice-panel vice-telemetry hidden';
    this.telLineFps = document.createElement('div');
    this.telLineSim = document.createElement('div');
    this.telLineRender = document.createElement('div');
    this.telLineMem = document.createElement('div');
    this.telemetryEl.appendChild(this.telLineFps);
    this.telemetryEl.appendChild(this.telLineSim);
    this.telemetryEl.appendChild(this.telLineRender);
    this.telemetryEl.appendChild(this.telLineMem);
    rootEl.appendChild(this.telemetryEl);
  }

  public setWeaponCatalog(specs: readonly WeaponSpec[]): void {
    this.weaponNames.clear();
    for (const s of specs) {
      this.weaponNames.set(s.id, s.name);
    }
  }

  public showModal(screen: 'pause_map' | 'trunk_stash' | 'settings' | 'shop' | 'none'): void {
    this.pauseMapModal.style.display = screen === 'pause_map' ? 'flex' : 'none';
    this.trunkModal.style.display = screen === 'trunk_stash' ? 'flex' : 'none';
    this.settingsModal.style.display = screen === 'settings' ? 'flex' : 'none';
    this.shopModal.style.display = screen === 'shop' ? 'flex' : 'none';
  }

  public openShop(
    cash: number,
    inventory: InventoryState,
    callbacks: UIShopCallbacks
  ): void {
    this.shopCash = cash;
    this.shopInventory = inventory;
    this.activeShopCallbacks = callbacks;
    this.shopStatusEl.textContent = 'Select a weapon upgrade or vehicle respray';
    this.renderShopContents();
    this.showModal('shop');
  }

  public closeShop(): void {
    this.activeShopCallbacks = null;
    this.shopModal.style.display = 'none';
  }

  private renderShopContents(): void {
    this.shopCashEl.textContent = `Cash: $${Math.max(0, Math.floor(this.shopCash)).toLocaleString('en-US')}`;
    this.shopWeaponListEl.replaceChildren();
    this.shopSprayListEl.replaceChildren();

    const equipped = this.shopInventory?.equippedWeapon ?? 'pistol_vice9';
    const refillWeapon: WeaponId =
      equipped !== 'unarmed' && equipped !== 'bat_neon' ? equipped : 'pistol_vice9';

    const weaponOffers: readonly {
      readonly label: string;
      readonly weaponId: WeaponId;
      readonly cost: number;
    }[] = [
      { label: 'MP5 Tactical ($1,200)', weaponId: 'smg_mp5', cost: 1200 },
      { label: 'Carbine M4 ($2,200)', weaponId: 'rifle_carbine', cost: 2200 },
      { label: 'Vice Longshot ($3,000)', weaponId: 'sniper_bolt', cost: 3000 },
      { label: 'Ammo Refill ($200)', weaponId: refillWeapon, cost: 200 },
    ];

    for (const offer of weaponOffers) {
      const row = document.createElement('div');
      row.className = 'vice-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = offer.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Buy', true, () => {
          if (!this.activeShopCallbacks) return;
          const res = this.activeShopCallbacks.onBuyWeaponOrAmmo(offer.weaponId, offer.cost);
          this.shopStatusEl.textContent = res.message;
          if (res.ok) {
            this.shopCash = Math.max(0, this.shopCash - offer.cost);
            this.shopCashEl.textContent = `Cash: $${Math.floor(this.shopCash).toLocaleString('en-US')}`;
          }
        })
      );
      this.shopWeaponListEl.appendChild(row);
    }

    const sprayOffers: readonly { readonly label: string; readonly paintHex?: number }[] = [
      { label: "Pay'n'Spray Repair & Respray ($250)" },
      { label: 'Flamingo Pink Respray ($250)', paintHex: 0xff2e93 },
      { label: 'Ocean Cyan Respray ($250)', paintHex: 0x00f0ff },
      { label: 'Sunset Gold Respray ($250)', paintHex: 0xffb84d },
      { label: 'Midnight Violet Respray ($250)', paintHex: 0xb366ff },
    ];

    for (const spray of sprayOffers) {
      const row = document.createElement('div');
      row.className = 'vice-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = spray.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Apply', false, () => {
          if (!this.activeShopCallbacks) return;
          const ok = this.activeShopCallbacks.onPayAndSpray(250, spray.paintHex);
          if (ok) {
            this.shopCash = Math.max(0, this.shopCash - 250);
            this.shopCashEl.textContent = `Cash: $${Math.floor(this.shopCash).toLocaleString('en-US')}`;
            this.shopStatusEl.textContent = 'Vehicle repaired, resprayed & Wanted cleared!';
          } else {
            this.shopStatusEl.textContent = 'Need $250 and an active vehicle!';
          }
        })
      );
      this.shopSprayListEl.appendChild(row);
    }
  }

  public renderPauseMap(snapshot: HudStateSnapshot | null, waypoint: Vec2 | null): void {
    this.pauseMapRenderer.render(snapshot, waypoint);
    this.waypointLabelEl.textContent = waypoint
      ? `GPS Waypoint: (${Math.round(waypoint.x)}m, ${Math.round(waypoint.y)}m) • Right-click to clear`
      : 'Left-click map to set GPS waypoint • Right-click to clear • Scroll to zoom • Drag to pan';
  }

  public renderTrunkStash(inventory: InventoryState | null): void {
    this.carriedListEl.replaceChildren();
    this.trunkListEl.replaceChildren();

    if (!inventory) return;

    for (const slot of inventory.slots) {
      if (slot.weaponId === 'unarmed') continue;
      const row = document.createElement('div');
      row.className = 'vice-list-item';
      const label = document.createElement('span');
      label.textContent = `${this.weaponNames.get(slot.weaponId) ?? slot.weaponId} (${slot.ammoInMag + slot.reserveAmmo})`;
      row.appendChild(label);
      row.appendChild(
        makeButton('Store', false, () => this.callbacks.onTransferToTrunk(slot.weaponId))
      );
      this.carriedListEl.appendChild(row);
    }

    for (const slot of inventory.trunkStash) {
      const row = document.createElement('div');
      row.className = 'vice-list-item';
      const label = document.createElement('span');
      label.textContent = `${this.weaponNames.get(slot.weaponId) ?? slot.weaponId} (${slot.ammoInMag + slot.reserveAmmo})`;
      row.appendChild(label);
      row.appendChild(
        makeButton('Equip', true, () => this.callbacks.onRetrieveFromTrunk(slot.weaponId))
      );
      this.trunkListEl.appendChild(row);
    }
  }

  public setTelemetryVisible(visible: boolean): void {
    this.telemetryEl.classList.toggle('hidden', !visible);
  }

  public updateTelemetry(t: TelemetrySnapshot): void {
    const fpsR = Math.round(t.fps);
    const frameR = t.frameTimeMs.toFixed(1);
    const simR = t.simTimeMs.toFixed(1);
    const physR = t.physicsTimeMs.toFixed(1);
    const aiR = t.aiTimeMs.toFixed(1);
    const memR = Math.round(t.estimatedMemoryMb);

    const sig = `${fpsR}|${frameR}|${simR}|${physR}|${aiR}|${t.drawCalls}|${t.triangles}|${t.activeEntities}|${t.loadedChunks}|${memR}|${t.crossOriginIsolated}|${t.rendererBackend}`;
    if (sig === this.prevTelemetrySig) return;
    this.prevTelemetrySig = sig;

    const frameOver = t.frameTimeMs > PERFORMANCE_BUDGET.maxFrameTimeMs;
    const drawOver = t.drawCalls > PERFORMANCE_BUDGET.maxDrawCalls;

    this.telLineFps.className = frameOver ? 'vice-tel-bad' : 'vice-tel-ok';
    this.telLineFps.textContent = `FPS: ${fpsR} | Frame: ${frameR} ms (budget < ${PERFORMANCE_BUDGET.maxFrameTimeMs} ms) | Backend: ${t.rendererBackend.toUpperCase()}`;

    this.telLineSim.textContent = `Sim: ${simR} ms | Physics: ${physR} ms | AI: ${aiR} ms | COOP/COEP SAB: ${t.crossOriginIsolated ? 'ON' : 'FALLBACK'}`;

    this.telLineRender.className = drawOver ? 'vice-tel-warn' : '';
    this.telLineRender.textContent = `DrawCalls: ${t.drawCalls}/${PERFORMANCE_BUDGET.maxDrawCalls} | Tris: ${t.triangles} | Entities: ${t.activeEntities} | Chunks: ${t.loadedChunks}`;

    this.telLineMem.textContent = `Est. RAM+VRAM: ${memR} / ${PERFORMANCE_BUDGET.maxMemoryMb} MB`;
  }

  public dispose(): void {
    this.pauseMapRenderer.dispose();
  }

  private applyQualityPreset(quality: GraphicsQuality): void {
    this.currentQuality = quality;
    this.customSettings = { ...QUALITY_PRESETS[quality] };
    this.syncSettingsLabels();
    this.callbacks.onApplyGraphicsQuality(quality, this.customSettings);
  }

  private syncSettingsLabels(): void {
    for (const [q, btn] of this.qualityBtns) {
      btn.className = q === this.currentQuality ? 'vice-btn pink' : 'vice-btn';
    }
    this.shadowsToggleBtn.textContent = this.customSettings.shadowsEnabled ? 'ON' : 'OFF';
    this.bloomToggleBtn.textContent = this.customSettings.bloomEnabled ? 'ON' : 'OFF';
    this.ssrToggleBtn.textContent = this.customSettings.ssrEnabled ? 'ON' : 'OFF';
  }

  private syncEnvironmentLabels(): void {
    for (const [hr, btn] of this.timeBtns) {
      btn.className = hr === this.activeTimePreset ? 'vice-btn pink' : 'vice-btn';
    }
    for (const [w, btn] of this.weatherBtns) {
      btn.className = w === this.activeWeatherPreset ? 'vice-btn pink' : 'vice-btn';
    }
  }
}
