import type { InventoryState, WeaponSpec } from '../core/contracts/gameplay.js';
import type {
  GraphicsQuality,
  GraphicsSettings,
  MissionId,
  ProtagonistId,
  RadioStationId,
  TelemetrySnapshot,
  Vec2,
  WeaponId,
  WeatherType,
} from '../core/contracts/types.js';
import { PERFORMANCE_BUDGET } from '../core/contracts/types.js';
import type { HudStateSnapshot, UIScreenState } from '../core/contracts/ui.js';
import { PauseMapRenderer } from './pause-map.js';
import type {
  PauseTabId,
  UIContractCatalogItem,
  UIRaceCatalogItem,
  UISandboxCallbacks,
  UIShopCallbacks,
  UIStatsData,
} from './types.js';

export interface ModalCallbacks {
  onSwitchProtagonist(target: ProtagonistId): void;
  onSelectRadioStation(stationId: RadioStationId): void;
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
  onStartMission(missionId: MissionId): void;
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

const PAUSE_TABS: readonly { readonly id: PauseTabId; readonly label: string }[] = [
  { id: 'map', label: 'MAP' },
  { id: 'contracts', label: 'CONTRACTS & RACES' },
  { id: 'stats', label: 'STATS & PROFILE' },
  { id: 'shop', label: 'SHOP & GARAGE' },
  { id: 'audio', label: 'AUDIO & RADIO' },
  { id: 'graphics', label: 'GRAPHICS & WORLD' },
  { id: 'controls', label: 'CONTROLS' },
  { id: 'save', label: 'CLOUD SAVE' },
];

const MAP_POIS: readonly { readonly name: string; readonly sub: string; readonly pos: Vec2 }[] = [
  { name: 'Safehouse', sub: 'Ocean View Suite', pos: { x: 245, y: 48 } },
  { name: 'Club Malibu', sub: 'Neon Lounge', pos: { x: 245, y: -96 } },
  { name: 'Ammu-Vice', sub: "Weapons & Pay'n'Spray", pos: { x: 245, y: 124 } },
  { name: 'Ocean Beach Pier', sub: 'Vice Star Ferris Wheel', pos: { x: 332, y: -24 } },
  { name: 'Downtown Plaza', sub: 'Financial District', pos: { x: -240, y: 0 } },
  { name: 'Causeway', sub: 'Biscayne Bridge Span', pos: { x: -40, y: 0 } },
];

const RADIO_CARDS: readonly {
  readonly id: RadioStationId;
  readonly name: string;
  readonly fm: string;
  readonly genre: string;
}[] = [
  { id: 'vice_synthwave', name: 'Flashback 86 FM', fm: '86.4 FM', genre: 'Vice Synthwave' },
  { id: 'leonida_hiphop', name: 'Leonida 101.7', fm: '101.7 FM', genre: 'Southern Hip-Hop' },
  { id: 'ocean_reggaeton', name: 'Sol 94.9 Ocean', fm: '94.9 FM', genre: 'Latin Urban' },
  { id: 'vice_talk', name: 'VCPR Talk Radio', fm: '88.1 FM', genre: 'Late-Night Talk' },
  { id: 'off', name: 'Radio Off', fm: '—', genre: 'Silence' },
];

const PAUSE_CONTROLS: readonly [string, string][] = [
  ['W / A / S / D', 'Move / Steer Vehicle'],
  ['Mouse / Click', 'Camera Look / Lock Pointer'],
  ['Left / Right Click', 'Fire Weapon / Aim Down Sights'],
  ['Space', 'Jump / Handbrake Drift'],
  ['Shift', 'Sprint / Nitro Boost'],
  ['F', 'Steal / Enter / Exit Any Vehicle'],
  ['L', 'Toggle Headlights / Police Siren'],
  ['V', 'Cycle Camera Angle'],
  ['N / G', 'Car Horn'],
  ['Tab', 'Weapon Wheel'],
  ['R', 'Radio Wheel'],
  ['T', 'Switch Protagonist (Lucia ↔ Jason)'],
  ['C', 'Snap to / Exit Cover'],
  ['B', 'Personal Vehicle Trunk Armory'],
  ['E', "Interact / Ammu-Vice / Pay'n'Spray / Save"],
  ['P / ArrowUp', 'Open / Close Smartphone'],
  ['J', 'Start / Cycle Contract'],
  ['M / Esc', 'Pause Menu'],
  ['H', 'Toggle Controls Guide'],
  ['F3 / F5', 'Telemetry Overlay / Quick Save'],
];

function makeButton(
  label: string,
  variant: 'default' | 'accent' | 'teal',
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    variant === 'accent'
      ? 'gta6-btn accent'
      : variant === 'teal'
        ? 'gta6-btn teal'
        : 'gta6-btn';
  btn.textContent = label;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

/**
 * Unified Full-Screen Rockstar Tabbed Pause Menu (8 tabs),
 * standalone Trunk Stash / Shop modals, and compact F3 Telemetry pill.
 */
export class UIModalsController {
  private readonly callbacks: ModalCallbacks;
  private sandboxCallbacks: UISandboxCallbacks = {};

  // Unified Pause Shell
  private readonly pauseShell: HTMLElement;
  private readonly tabButtons = new Map<PauseTabId, HTMLButtonElement>();
  private readonly tabPanels = new Map<PauseTabId, HTMLElement>();
  private activeTab: PauseTabId = 'map';

  // Tab 1: Map
  private readonly pauseMapRenderer: PauseMapRenderer;
  private readonly waypointLabelEl: HTMLElement;
  private selectedPoiPos: Vec2 | null = null;

  // Tab 2: Contracts & Races
  private readonly racesListEl: HTMLElement;
  private readonly contractsListEl: HTMLElement;

  // Tab 3: Stats & Profile
  private readonly profileCardEl: HTMLElement;
  private readonly statsGridEl: HTMLElement;

  // Tab 4: Shop & Garage (Pause tab)
  private readonly pauseShopCashEl: HTMLElement;
  private readonly pauseShopStatusEl: HTMLElement;
  private readonly pauseShopWeaponsEl: HTMLElement;
  private readonly pauseShopGarageEl: HTMLElement;

  // Tab 5: Audio & Radio
  private readonly audioVolumeLabelEl: HTMLElement;
  private readonly audioVolumeInput: HTMLInputElement;
  private readonly radioListEl: HTMLElement;

  // Tab 6: Graphics & World
  private currentQuality: GraphicsQuality = 'high';
  private customSettings: GraphicsSettings = { ...QUALITY_PRESETS.high };
  private readonly qualityBtns = new Map<GraphicsQuality, HTMLButtonElement>();
  private readonly timeBtns = new Map<number, HTMLButtonElement>();
  private readonly weatherBtns = new Map<WeatherType, HTMLButtonElement>();
  private activeTimePreset = 17.42;
  private activeWeatherPreset: WeatherType = 'clear';
  private readonly renderScaleLabelEl: HTMLElement;
  private readonly fovLabelEl: HTMLElement;
  private readonly trafficDensityLabelEl: HTMLElement;
  private readonly pedDensityLabelEl: HTMLElement;
  private readonly shadowsToggleBtn: HTMLButtonElement;
  private readonly bloomToggleBtn: HTMLButtonElement;
  private readonly ssrToggleBtn: HTMLButtonElement;
  private trafficDensity = 1.0;
  private pedDensity = 1.0;

  // Tab 7: Controls
  private readonly mouseSensLabelEl: HTMLElement;

  // Tab 8: Cloud Save
  private readonly saveStatusEl: HTMLElement;

  // Standalone Trunk Stash Modal
  private readonly trunkModal: HTMLElement;
  private readonly carriedListEl: HTMLElement;
  private readonly trunkListEl: HTMLElement;

  // Standalone Ammu-Vice & Pay'n'Spray Shop Modal
  private readonly shopModal: HTMLElement;
  private readonly shopCashEl: HTMLElement;
  private readonly shopStatusEl: HTMLElement;
  private readonly shopWeaponListEl: HTMLElement;
  private readonly shopSprayListEl: HTMLElement;
  private activeShopCallbacks: UIShopCallbacks | null = null;
  private shopCash = 0;
  private shopInventory: InventoryState | null = null;

  // Compact F3 Telemetry Pill
  private readonly telemetryEl: HTMLElement;
  private readonly telLineFps: HTMLElement;
  private readonly telLineSim: HTMLElement;
  private readonly telLineRender: HTMLElement;
  private readonly telLineMem: HTMLElement;
  private prevTelemetrySig = '';

  private volume01 = 0.85;
  private weaponNames = new Map<WeaponId, string>();
  private lastSnapshot: HudStateSnapshot | null = null;
  private lastWaypoint: Vec2 | null = null;

  public constructor(rootEl: HTMLElement, overlayEl: HTMLElement, callbacks: ModalCallbacks) {
    this.callbacks = callbacks;

    // =====================================================
    // 1. UNIFIED ROCKSTAR 8-TAB PAUSE MENU
    // =====================================================
    this.pauseShell = document.createElement('div');
    this.pauseShell.className = 'gta6-glass gta6-pause-shell';
    this.pauseShell.style.display = 'none';

    const topBar = document.createElement('div');
    topBar.className = 'gta6-pause-topbar';

    const brand = document.createElement('div');
    brand.className = 'gta6-pause-brand';
    brand.textContent = 'LEONIDA';

    const tabsRow = document.createElement('div');
    tabsRow.className = 'gta6-pause-tabs';
    for (const tab of PAUSE_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = tab.id === this.activeTab ? 'gta6-pause-tab active' : 'gta6-pause-tab';
      btn.textContent = tab.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setActiveTab(tab.id);
      });
      this.tabButtons.set(tab.id, btn);
      tabsRow.appendChild(btn);
    }

    const resumeBtn = makeButton('RESUME', 'accent', () => this.callbacks.onResumeGame());
    resumeBtn.style.marginBottom = '10px';

    topBar.appendChild(brand);
    topBar.appendChild(tabsRow);
    topBar.appendChild(resumeBtn);

    const body = document.createElement('div');
    body.className = 'gta6-pause-body';

    const createPanel = (id: PauseTabId): HTMLElement => {
      const p = document.createElement('div');
      p.style.display = id === this.activeTab ? 'block' : 'none';
      this.tabPanels.set(id, p);
      body.appendChild(p);
      return p;
    };

    // --- Tab 1: MAP ---
    const mapPanel = createPanel('map');
    const mapLayout = document.createElement('div');
    mapLayout.className = 'gta6-map-layout';
    const pmCanvas = document.createElement('canvas');
    pmCanvas.className = 'gta6-pause-map-canvas';
    this.pauseMapRenderer = new PauseMapRenderer(pmCanvas, {
      onSetWaypoint: (wp) => {
        this.selectedPoiPos = wp;
        this.callbacks.onSetWaypoint(wp);
      },
    });

    const mapSide = document.createElement('div');
    mapSide.className = 'gta6-card';
    const mapSideTitle = document.createElement('div');
    mapSideTitle.className = 'gta6-card-title';
    mapSideTitle.textContent = 'Leonida GPS & Fast Travel';

    this.waypointLabelEl = document.createElement('div');
    this.waypointLabelEl.style.fontSize = '12px';
    this.waypointLabelEl.style.color = '#2dd4bf';
    this.waypointLabelEl.textContent = 'Left-click map to set GPS • Right-click to clear';

    const mapBtnRow = document.createElement('div');
    mapBtnRow.className = 'gta6-btn-row';
    mapBtnRow.appendChild(
      makeButton('Set GPS Waypoint', 'default', () => {
        const target = this.selectedPoiPos ?? this.lastWaypoint ?? { x: 245, y: 48 };
        this.callbacks.onSetWaypoint(target);
      })
    );
    mapBtnRow.appendChild(
      makeButton('Fast Travel', 'accent', () => {
        const target = this.lastWaypoint ?? this.selectedPoiPos ?? { x: 245, y: 48 };
        this.sandboxCallbacks.onFastTravel?.(target);
        this.callbacks.onResumeGame();
      })
    );
    mapBtnRow.appendChild(
      makeButton('Clear GPS', 'default', () => {
        this.selectedPoiPos = null;
        this.callbacks.onSetWaypoint(null);
      })
    );

    const poiHeader = document.createElement('div');
    poiHeader.className = 'gta6-card-title';
    poiHeader.textContent = 'Points of Interest';

    const poiList = document.createElement('div');
    poiList.style.display = 'flex';
    poiList.style.flexDirection = 'column';
    poiList.style.gap = '6px';
    for (const poi of MAP_POIS) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      row.style.cursor = 'pointer';
      const left = document.createElement('div');
      const n = document.createElement('div');
      n.style.fontWeight = '700';
      n.textContent = poi.name;
      const s = document.createElement('div');
      s.style.fontSize = '11px';
      s.style.color = 'rgba(244,245,247,0.6)';
      s.textContent = poi.sub;
      left.appendChild(n);
      left.appendChild(s);
      row.appendChild(left);
      row.appendChild(
        makeButton('Pin', 'teal', () => {
          this.selectedPoiPos = poi.pos;
          this.callbacks.onSetWaypoint(poi.pos);
        })
      );
      poiList.appendChild(row);
    }

    mapSide.appendChild(mapSideTitle);
    mapSide.appendChild(this.waypointLabelEl);
    mapSide.appendChild(mapBtnRow);
    mapSide.appendChild(poiHeader);
    mapSide.appendChild(poiList);
    mapLayout.appendChild(pmCanvas);
    mapLayout.appendChild(mapSide);
    mapPanel.appendChild(mapLayout);

    // --- Tab 2: CONTRACTS & RACES ---
    const contractsPanel = createPanel('contracts');
    const crGrid = document.createElement('div');
    crGrid.className = 'gta6-grid-2';

    const racesCard = document.createElement('div');
    racesCard.className = 'gta6-card';
    const racesTitle = document.createElement('div');
    racesTitle.className = 'gta6-card-title';
    racesTitle.textContent = 'Underground Street Races';
    this.racesListEl = document.createElement('div');
    this.racesListEl.style.display = 'flex';
    this.racesListEl.style.flexDirection = 'column';
    this.racesListEl.style.gap = '8px';
    racesCard.appendChild(racesTitle);
    racesCard.appendChild(this.racesListEl);

    const contractsCard = document.createElement('div');
    contractsCard.className = 'gta6-card';
    const contractsTitle = document.createElement('div');
    contractsTitle.className = 'gta6-card-title';
    contractsTitle.textContent = 'Open-World Contracts';
    this.contractsListEl = document.createElement('div');
    this.contractsListEl.style.display = 'flex';
    this.contractsListEl.style.flexDirection = 'column';
    this.contractsListEl.style.gap = '8px';
    contractsCard.appendChild(contractsTitle);
    contractsCard.appendChild(this.contractsListEl);

    crGrid.appendChild(racesCard);
    crGrid.appendChild(contractsCard);
    contractsPanel.appendChild(crGrid);

    // --- Tab 3: STATS & PROFILE ---
    const statsPanel = createPanel('stats');
    const stLayout = document.createElement('div');
    stLayout.className = 'gta6-grid-2';
    this.profileCardEl = document.createElement('div');
    this.profileCardEl.className = 'gta6-card';
    this.statsGridEl = document.createElement('div');
    this.statsGridEl.className = 'gta6-card';
    stLayout.appendChild(this.profileCardEl);
    stLayout.appendChild(this.statsGridEl);
    statsPanel.appendChild(stLayout);

    // --- Tab 4: SHOP & GARAGE ---
    const shopTabPanel = createPanel('shop');
    const psBar = document.createElement('div');
    psBar.className = 'gta6-shop-bar';
    psBar.style.marginBottom = '12px';
    this.pauseShopCashEl = document.createElement('span');
    this.pauseShopCashEl.className = 'gta6-shop-cash';
    this.pauseShopCashEl.textContent = 'Cash: $0';
    this.pauseShopStatusEl = document.createElement('span');
    this.pauseShopStatusEl.className = 'gta6-shop-status';
    this.pauseShopStatusEl.textContent = 'Ammu-Vice Delivery & Custom Garage';
    psBar.appendChild(this.pauseShopCashEl);
    psBar.appendChild(this.pauseShopStatusEl);

    const psCols = document.createElement('div');
    psCols.className = 'gta6-grid-2';
    const psWeapCard = document.createElement('div');
    psWeapCard.className = 'gta6-card';
    const psWeapTitle = document.createElement('div');
    psWeapTitle.className = 'gta6-card-title';
    psWeapTitle.textContent = 'Ammu-Vice & Body Armor';
    this.pauseShopWeaponsEl = document.createElement('div');
    this.pauseShopWeaponsEl.style.display = 'flex';
    this.pauseShopWeaponsEl.style.flexDirection = 'column';
    this.pauseShopWeaponsEl.style.gap = '8px';
    psWeapCard.appendChild(psWeapTitle);
    psWeapCard.appendChild(this.pauseShopWeaponsEl);

    const psGarCard = document.createElement('div');
    psGarCard.className = 'gta6-card';
    const psGarTitle = document.createElement('div');
    psGarTitle.className = 'gta6-card-title';
    psGarTitle.textContent = "Pay'n'Spray Respray & Repair ($250)";
    this.pauseShopGarageEl = document.createElement('div');
    this.pauseShopGarageEl.style.display = 'flex';
    this.pauseShopGarageEl.style.flexDirection = 'column';
    this.pauseShopGarageEl.style.gap = '8px';
    psGarCard.appendChild(psGarTitle);
    psGarCard.appendChild(this.pauseShopGarageEl);

    psCols.appendChild(psWeapCard);
    psCols.appendChild(psGarCard);
    shopTabPanel.appendChild(psBar);
    shopTabPanel.appendChild(psCols);

    // --- Tab 5: AUDIO & RADIO ---
    const audioPanel = createPanel('audio');
    const audioCard = document.createElement('div');
    audioCard.className = 'gta6-card';
    const audioTitle = document.createElement('div');
    audioTitle.className = 'gta6-card-title';
    audioTitle.textContent = 'Master Volume & Leonida FM Tuner';

    const volRow = document.createElement('div');
    volRow.className = 'gta6-slider-row';
    this.audioVolumeLabelEl = document.createElement('span');
    this.audioVolumeLabelEl.textContent = `Master Volume: ${Math.round(this.volume01 * 100)}%`;
    this.audioVolumeInput = document.createElement('input');
    this.audioVolumeInput.type = 'range';
    this.audioVolumeInput.min = '0';
    this.audioVolumeInput.max = '100';
    this.audioVolumeInput.value = String(Math.round(this.volume01 * 100));
    this.audioVolumeInput.addEventListener('input', () => {
      const next = Number(this.audioVolumeInput.value) / 100;
      this.volume01 = next;
      this.audioVolumeLabelEl.textContent = `Master Volume: ${Math.round(next * 100)}%`;
      this.callbacks.onSetMasterVolume(next);
    });
    volRow.appendChild(this.audioVolumeLabelEl);
    volRow.appendChild(this.audioVolumeInput);

    this.radioListEl = document.createElement('div');
    this.radioListEl.className = 'gta6-grid-2';
    audioCard.appendChild(audioTitle);
    audioCard.appendChild(volRow);
    audioCard.appendChild(this.radioListEl);
    audioPanel.appendChild(audioCard);

    // --- Tab 6: GRAPHICS & WORLD ---
    const gfxPanel = createPanel('graphics');
    const gfxCard = document.createElement('div');
    gfxCard.className = 'gta6-card';

    const gfxTitle = document.createElement('div');
    gfxTitle.className = 'gta6-card-title';
    gfxTitle.textContent = 'Graphics Quality & Rendering';

    const presetRow = document.createElement('div');
    presetRow.className = 'gta6-btn-row';
    const qualities: readonly GraphicsQuality[] = ['low', 'medium', 'high', 'ultra'];
    for (const q of qualities) {
      const btn = makeButton(q.toUpperCase(), q === this.currentQuality ? 'accent' : 'default', () =>
        this.applyQualityPreset(q)
      );
      this.qualityBtns.set(q, btn);
      presetRow.appendChild(btn);
    }

    const slidersGrid = document.createElement('div');
    slidersGrid.className = 'gta6-grid-2';

    // Render Scale Slider (60% - 100%)
    const rsRow = document.createElement('div');
    rsRow.className = 'gta6-slider-row';
    this.renderScaleLabelEl = document.createElement('span');
    this.renderScaleLabelEl.textContent = 'Render Scale: 100%';
    const rsInput = document.createElement('input');
    rsInput.type = 'range';
    rsInput.min = '60';
    rsInput.max = '100';
    rsInput.value = '100';
    rsInput.addEventListener('input', () => {
      const scale = Number(rsInput.value) / 100;
      this.renderScaleLabelEl.textContent = `Render Scale: ${rsInput.value}%`;
      this.customSettings = { ...this.customSettings, renderScale: scale };
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    rsRow.appendChild(this.renderScaleLabelEl);
    rsRow.appendChild(rsInput);

    // FOV Slider (55 - 85 deg, base 65)
    const fovRow = document.createElement('div');
    fovRow.className = 'gta6-slider-row';
    this.fovLabelEl = document.createElement('span');
    this.fovLabelEl.textContent = 'Field of View: 65°';
    const fovInput = document.createElement('input');
    fovInput.type = 'range';
    fovInput.min = '55';
    fovInput.max = '85';
    fovInput.value = '65';
    fovInput.addEventListener('input', () => {
      const deg = Number(fovInput.value);
      this.fovLabelEl.textContent = `Field of View: ${deg}°`;
      this.sandboxCallbacks.onSetFovOffset?.(deg - 65);
    });
    fovRow.appendChild(this.fovLabelEl);
    fovRow.appendChild(fovInput);

    // Traffic Density Slider (25% - 150%)
    const tdRow = document.createElement('div');
    tdRow.className = 'gta6-slider-row';
    this.trafficDensityLabelEl = document.createElement('span');
    this.trafficDensityLabelEl.textContent = 'Traffic Density: 100%';
    const tdInput = document.createElement('input');
    tdInput.type = 'range';
    tdInput.min = '25';
    tdInput.max = '150';
    tdInput.value = '100';
    tdInput.addEventListener('input', () => {
      this.trafficDensity = Number(tdInput.value) / 100;
      this.trafficDensityLabelEl.textContent = `Traffic Density: ${tdInput.value}%`;
      this.sandboxCallbacks.onSetDensityScales?.(this.trafficDensity, this.pedDensity);
    });
    tdRow.appendChild(this.trafficDensityLabelEl);
    tdRow.appendChild(tdInput);

    // Pedestrian Density Slider (25% - 150%)
    const pdRow = document.createElement('div');
    pdRow.className = 'gta6-slider-row';
    this.pedDensityLabelEl = document.createElement('span');
    this.pedDensityLabelEl.textContent = 'Pedestrian Density: 100%';
    const pdInput = document.createElement('input');
    pdInput.type = 'range';
    pdInput.min = '25';
    pdInput.max = '150';
    pdInput.value = '100';
    pdInput.addEventListener('input', () => {
      this.pedDensity = Number(pdInput.value) / 100;
      this.pedDensityLabelEl.textContent = `Pedestrian Density: ${pdInput.value}%`;
      this.sandboxCallbacks.onSetDensityScales?.(this.trafficDensity, this.pedDensity);
    });
    pdRow.appendChild(this.pedDensityLabelEl);
    pdRow.appendChild(pdInput);

    // Toggles
    const togglesRow = document.createElement('div');
    togglesRow.className = 'gta6-btn-row';
    this.shadowsToggleBtn = makeButton('Shadows: ON', 'teal', () => {
      this.customSettings = {
        ...this.customSettings,
        shadowsEnabled: !this.customSettings.shadowsEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    this.bloomToggleBtn = makeButton('Bloom: ON', 'teal', () => {
      this.customSettings = {
        ...this.customSettings,
        bloomEnabled: !this.customSettings.bloomEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    this.ssrToggleBtn = makeButton('Reflections: ON', 'teal', () => {
      this.customSettings = {
        ...this.customSettings,
        ssrEnabled: !this.customSettings.ssrEnabled,
      };
      this.syncSettingsLabels();
      this.callbacks.onApplyGraphicsQuality(this.currentQuality, this.customSettings);
    });
    togglesRow.appendChild(this.shadowsToggleBtn);
    togglesRow.appendChild(this.bloomToggleBtn);
    togglesRow.appendChild(this.ssrToggleBtn);

    slidersGrid.appendChild(rsRow);
    slidersGrid.appendChild(fovRow);
    slidersGrid.appendChild(tdRow);
    slidersGrid.appendChild(pdRow);

    const timeTitle = document.createElement('div');
    timeTitle.className = 'gta6-card-title';
    timeTitle.textContent = 'Florida Time of Day';
    const timeRow = document.createElement('div');
    timeRow.className = 'gta6-btn-row';
    const timePresets: readonly { readonly label: string; readonly hour: number }[] = [
      { label: 'Dawn 06:30', hour: 6.5 },
      { label: 'High Noon 12:00', hour: 12.0 },
      { label: 'Golden Hour 17:25', hour: 17.42 },
      { label: 'Sunset 18:45', hour: 18.75 },
      { label: 'Midnight 23:00', hour: 23.0 },
    ];
    for (const tp of timePresets) {
      const btn = makeButton(
        tp.label,
        tp.hour === this.activeTimePreset ? 'accent' : 'default',
        () => {
          this.activeTimePreset = tp.hour;
          this.syncEnvironmentLabels();
          this.callbacks.onSetTimeOfDay(tp.hour);
          this.sandboxCallbacks.onSetTimeOfDay?.(tp.hour);
        }
      );
      this.timeBtns.set(tp.hour, btn);
      timeRow.appendChild(btn);
    }

    const weatherTitle = document.createElement('div');
    weatherTitle.className = 'gta6-card-title';
    weatherTitle.textContent = 'Leonida Weather';
    const weatherRow = document.createElement('div');
    weatherRow.className = 'gta6-btn-row';
    const weatherPresets: readonly { readonly label: string; readonly weather: WeatherType }[] = [
      { label: 'Clear', weather: 'clear' },
      { label: 'Tropical Clouds', weather: 'tropical_clouds' },
      { label: 'Storm Rain', weather: 'storm_rain' },
      { label: 'Neon Fog', weather: 'neon_fog' },
    ];
    for (const wp of weatherPresets) {
      const btn = makeButton(
        wp.label,
        wp.weather === this.activeWeatherPreset ? 'accent' : 'default',
        () => {
          this.activeWeatherPreset = wp.weather;
          this.syncEnvironmentLabels();
          this.callbacks.onSetWeather(wp.weather);
          this.sandboxCallbacks.onSetWeather?.(wp.weather);
        }
      );
      this.weatherBtns.set(wp.weather, btn);
      weatherRow.appendChild(btn);
    }

    gfxCard.appendChild(gfxTitle);
    gfxCard.appendChild(presetRow);
    gfxCard.appendChild(slidersGrid);
    gfxCard.appendChild(togglesRow);
    gfxCard.appendChild(timeTitle);
    gfxCard.appendChild(timeRow);
    gfxCard.appendChild(weatherTitle);
    gfxCard.appendChild(weatherRow);
    gfxPanel.appendChild(gfxCard);

    // --- Tab 7: CONTROLS ---
    const ctrlPanel = createPanel('controls');
    const ctrlCard = document.createElement('div');
    ctrlCard.className = 'gta6-card';
    const ctrlTitle = document.createElement('div');
    ctrlTitle.className = 'gta6-card-title';
    ctrlTitle.textContent = 'Controls & Mouse Sensitivity';

    const sensRow = document.createElement('div');
    sensRow.className = 'gta6-slider-row';
    this.mouseSensLabelEl = document.createElement('span');
    this.mouseSensLabelEl.textContent = 'Mouse Sensitivity: 1.0x';
    const sensInput = document.createElement('input');
    sensInput.type = 'range';
    sensInput.min = '40';
    sensInput.max = '200';
    sensInput.value = '100';
    sensInput.addEventListener('input', () => {
      const scale = Number(sensInput.value) / 100;
      this.mouseSensLabelEl.textContent = `Mouse Sensitivity: ${scale.toFixed(1)}x`;
      this.sandboxCallbacks.onSetMouseSensitivity?.(scale);
    });
    sensRow.appendChild(this.mouseSensLabelEl);
    sensRow.appendChild(sensInput);

    const ctrlGrid = document.createElement('div');
    ctrlGrid.className = 'gta6-grid-2';
    for (const [k, d] of PAUSE_CONTROLS) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const kSpan = document.createElement('span');
      kSpan.style.fontWeight = '700';
      kSpan.style.color = '#2dd4bf';
      kSpan.textContent = k;
      const dSpan = document.createElement('span');
      dSpan.textContent = d;
      row.appendChild(kSpan);
      row.appendChild(dSpan);
      ctrlGrid.appendChild(row);
    }

    ctrlCard.appendChild(ctrlTitle);
    ctrlCard.appendChild(sensRow);
    ctrlCard.appendChild(ctrlGrid);
    ctrlPanel.appendChild(ctrlCard);

    // --- Tab 8: CLOUD SAVE ---
    const savePanel = createPanel('save');
    const saveCard = document.createElement('div');
    saveCard.className = 'gta6-card';
    const saveTitle = document.createElement('div');
    saveTitle.className = 'gta6-card-title';
    saveTitle.textContent = 'Leonida Cloud Persistence & Session';

    this.saveStatusEl = document.createElement('div');
    this.saveStatusEl.style.fontSize = '13px';
    this.saveStatusEl.style.color = 'rgba(244,245,247,0.82)';
    this.saveStatusEl.textContent =
      'Save progress, cash, weapons, stunt jumps, collectibles, and best race times to Cloud API + LocalStorage.';

    const saveBtns = document.createElement('div');
    saveBtns.className = 'gta6-btn-row';
    saveBtns.appendChild(
      makeButton('SAVE TO CLOUD', 'accent', () => {
        this.callbacks.onSaveGame();
        void this.sandboxCallbacks.onSaveCloud?.();
        this.saveStatusEl.textContent = 'Saved progress to Cloud & LocalStorage.';
      })
    );
    saveBtns.appendChild(
      makeButton('LOAD CLOUD SAVE', 'teal', () => {
        const res = this.sandboxCallbacks.onLoadCloudSave?.();
        if (res instanceof Promise) {
          void res.then((ok) => {
            this.saveStatusEl.textContent = ok
              ? 'Cloud Save loaded!'
              : 'No Cloud Save found — continuing current session.';
          });
        } else {
          this.saveStatusEl.textContent = res
            ? 'Cloud Save loaded!'
            : 'No Cloud Save found — continuing current session.';
        }
      })
    );
    saveBtns.appendChild(
      makeButton('RETURN TO TITLE', 'default', () => {
        this.sandboxCallbacks.onReturnToTitle?.();
      })
    );

    saveCard.appendChild(saveTitle);
    saveCard.appendChild(this.saveStatusEl);
    saveCard.appendChild(saveBtns);
    savePanel.appendChild(saveCard);

    this.pauseShell.appendChild(topBar);
    this.pauseShell.appendChild(body);
    overlayEl.appendChild(this.pauseShell);

    // =====================================================
    // 2. STANDALONE TRUNK STASH MODAL (B)
    // =====================================================
    this.trunkModal = document.createElement('div');
    this.trunkModal.className = 'gta6-glass gta6-modal-standalone';
    this.trunkModal.style.display = 'none';

    const trHeader = document.createElement('div');
    trHeader.className = 'gta6-modal-header';
    const trTitle = document.createElement('div');
    trTitle.className = 'gta6-card-title';
    trTitle.style.fontSize = '18px';
    trTitle.textContent = 'Personal Vehicle Trunk Armory';
    trHeader.appendChild(trTitle);
    trHeader.appendChild(makeButton('Close', 'accent', () => this.callbacks.onResumeGame()));

    const trCols = document.createElement('div');
    trCols.className = 'gta6-grid-2';

    const carriedCard = document.createElement('div');
    carriedCard.className = 'gta6-card';
    const carriedHdr = document.createElement('div');
    carriedHdr.className = 'gta6-card-title';
    carriedHdr.textContent = 'Carried Weapons';
    this.carriedListEl = document.createElement('div');
    this.carriedListEl.style.display = 'flex';
    this.carriedListEl.style.flexDirection = 'column';
    this.carriedListEl.style.gap = '6px';
    carriedCard.appendChild(carriedHdr);
    carriedCard.appendChild(this.carriedListEl);

    const trunkCard = document.createElement('div');
    trunkCard.className = 'gta6-card';
    const trunkHdr = document.createElement('div');
    trunkHdr.className = 'gta6-card-title';
    trunkHdr.textContent = 'Trunk Stash';
    this.trunkListEl = document.createElement('div');
    this.trunkListEl.style.display = 'flex';
    this.trunkListEl.style.flexDirection = 'column';
    this.trunkListEl.style.gap = '6px';
    trunkCard.appendChild(trunkHdr);
    trunkCard.appendChild(this.trunkListEl);

    trCols.appendChild(carriedCard);
    trCols.appendChild(trunkCard);
    this.trunkModal.appendChild(trHeader);
    this.trunkModal.appendChild(trCols);
    overlayEl.appendChild(this.trunkModal);

    // =====================================================
    // 3. STANDALONE AMMU-VICE & PAY'N'SPRAY SHOP MODAL (E)
    // =====================================================
    this.shopModal = document.createElement('div');
    this.shopModal.className = 'gta6-glass gta6-modal-standalone';
    this.shopModal.style.display = 'none';

    const shHeader = document.createElement('div');
    shHeader.className = 'gta6-modal-header';
    const shTitle = document.createElement('div');
    shTitle.className = 'gta6-card-title';
    shTitle.style.fontSize = '18px';
    shTitle.textContent = "Ammu-Vice & Pay'n'Spray";
    shHeader.appendChild(shTitle);
    shHeader.appendChild(
      makeButton('Close', 'accent', () => this.activeShopCallbacks?.onClose())
    );

    const shBar = document.createElement('div');
    shBar.className = 'gta6-shop-bar';
    this.shopCashEl = document.createElement('span');
    this.shopCashEl.className = 'gta6-shop-cash';
    this.shopCashEl.textContent = 'Cash: $0';
    this.shopStatusEl = document.createElement('span');
    this.shopStatusEl.className = 'gta6-shop-status';
    this.shopStatusEl.textContent = 'Select a weapon upgrade or vehicle respray';
    shBar.appendChild(this.shopCashEl);
    shBar.appendChild(this.shopStatusEl);

    const shCols = document.createElement('div');
    shCols.className = 'gta6-grid-2';

    const weapCard = document.createElement('div');
    weapCard.className = 'gta6-card';
    const weapHdr = document.createElement('div');
    weapHdr.className = 'gta6-card-title';
    weapHdr.textContent = 'Ammu-Vice Arsenal';
    this.shopWeaponListEl = document.createElement('div');
    this.shopWeaponListEl.style.display = 'flex';
    this.shopWeaponListEl.style.flexDirection = 'column';
    this.shopWeaponListEl.style.gap = '6px';
    weapCard.appendChild(weapHdr);
    weapCard.appendChild(this.shopWeaponListEl);

    const sprayCard = document.createElement('div');
    sprayCard.className = 'gta6-card';
    const sprayHdr = document.createElement('div');
    sprayHdr.className = 'gta6-card-title';
    sprayHdr.textContent = "Pay'n'Spray Garage";
    this.shopSprayListEl = document.createElement('div');
    this.shopSprayListEl.style.display = 'flex';
    this.shopSprayListEl.style.flexDirection = 'column';
    this.shopSprayListEl.style.gap = '6px';
    sprayCard.appendChild(sprayHdr);
    sprayCard.appendChild(this.shopSprayListEl);

    shCols.appendChild(weapCard);
    shCols.appendChild(sprayCard);
    this.shopModal.appendChild(shHeader);
    this.shopModal.appendChild(shBar);
    this.shopModal.appendChild(shCols);
    overlayEl.appendChild(this.shopModal);

    // =====================================================
    // 4. COMPACT F3 TELEMETRY PILL (TOP-LEFT)
    // =====================================================
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'gta6-glass gta6-telemetry hidden';
    this.telLineFps = document.createElement('div');
    this.telLineSim = document.createElement('div');
    this.telLineRender = document.createElement('div');
    this.telLineMem = document.createElement('div');
    this.telemetryEl.appendChild(this.telLineFps);
    this.telemetryEl.appendChild(this.telLineSim);
    this.telemetryEl.appendChild(this.telLineRender);
    this.telemetryEl.appendChild(this.telLineMem);

    const topLeft = rootEl.querySelector('.gta6-top-left');
    if (topLeft) {
      topLeft.prepend(this.telemetryEl);
    } else {
      rootEl.appendChild(this.telemetryEl);
    }
  }

  public setSandboxCallbacks(cbs: UISandboxCallbacks): void {
    this.sandboxCallbacks = cbs;
  }

  public setWeaponCatalog(specs: readonly WeaponSpec[]): void {
    this.weaponNames.clear();
    for (const s of specs) {
      this.weaponNames.set(s.id, s.name);
    }
  }

  public setActiveTab(tab: PauseTabId): void {
    this.activeTab = tab;
    for (const [id, btn] of this.tabButtons) {
      btn.className = id === tab ? 'gta6-pause-tab active' : 'gta6-pause-tab';
    }
    for (const [id, panel] of this.tabPanels) {
      panel.style.display = id === tab ? 'block' : 'none';
    }
    this.refreshActiveTabContents();
  }

  public showModal(
    screen: 'pause_map' | 'trunk_stash' | 'settings' | 'shop' | 'none'
  ): void {
    const showPause = screen === 'pause_map' || screen === 'settings';
    this.pauseShell.style.display = showPause ? 'flex' : 'none';
    this.trunkModal.style.display = screen === 'trunk_stash' ? 'flex' : 'none';
    this.shopModal.style.display = screen === 'shop' ? 'flex' : 'none';

    if (screen === 'settings') {
      this.setActiveTab('graphics');
    } else if (screen === 'pause_map') {
      this.refreshActiveTabContents();
    }
  }

  public renderPauseMap(snapshot: HudStateSnapshot | null, waypoint: Vec2 | null): void {
    this.lastSnapshot = snapshot;
    this.lastWaypoint = waypoint;
    if (this.activeTab !== 'map') return;
    this.pauseMapRenderer.render(snapshot, waypoint);
    this.waypointLabelEl.textContent = waypoint
      ? `GPS Waypoint: (${Math.round(waypoint.x)}m, ${Math.round(waypoint.y)}m) • Right-click to clear`
      : 'Left-click map to set GPS • Right-click to clear • Scroll to zoom';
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

  public renderTrunkStash(inventory: InventoryState | null): void {
    this.carriedListEl.replaceChildren();
    this.trunkListEl.replaceChildren();
    if (!inventory) return;

    for (const slot of inventory.slots) {
      if (slot.weaponId === 'unarmed') continue;
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const label = document.createElement('span');
      label.textContent = `${this.weaponNames.get(slot.weaponId) ?? slot.weaponId} (${slot.ammoInMag + slot.reserveAmmo})`;
      row.appendChild(label);
      row.appendChild(
        makeButton('Store', 'default', () => this.callbacks.onTransferToTrunk(slot.weaponId))
      );
      this.carriedListEl.appendChild(row);
    }

    for (const slot of inventory.trunkStash) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const label = document.createElement('span');
      label.textContent = `${this.weaponNames.get(slot.weaponId) ?? slot.weaponId} (${slot.ammoInMag + slot.reserveAmmo})`;
      row.appendChild(label);
      row.appendChild(
        makeButton('Equip', 'accent', () => this.callbacks.onRetrieveFromTrunk(slot.weaponId))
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

    this.telLineFps.className = frameOver ? 'gta6-tel-bad' : 'gta6-tel-ok';
    this.telLineFps.textContent = `FPS ${fpsR} • ${frameR} ms • ${t.rendererBackend.toUpperCase()}`;

    this.telLineSim.textContent = `Sim ${simR} • Phys ${physR} • AI ${aiR} ms • SAB ${t.crossOriginIsolated ? 'ON' : 'OFF'}`;

    this.telLineRender.className = drawOver ? 'gta6-tel-warn' : '';
    this.telLineRender.textContent = `Draws ${t.drawCalls}/${PERFORMANCE_BUDGET.maxDrawCalls} • Tris ${t.triangles} • Chunks ${t.loadedChunks}`;

    this.telLineMem.textContent = `Mem ${memR}/${PERFORMANCE_BUDGET.maxMemoryMb} MB • Entities ${t.activeEntities}`;
  }

  public dispose(): void {
    this.pauseMapRenderer.dispose();
  }

  private refreshActiveTabContents(): void {
    if (this.activeTab === 'map') {
      this.pauseMapRenderer.render(this.lastSnapshot, this.lastWaypoint);
      return;
    }
    if (this.activeTab === 'contracts') {
      this.renderContractsAndRacesTab();
      return;
    }
    if (this.activeTab === 'stats') {
      this.renderStatsAndProfileTab();
      return;
    }
    if (this.activeTab === 'shop') {
      this.renderPauseShopTab();
      return;
    }
    if (this.activeTab === 'audio') {
      this.renderAudioTab();
    }
  }

  private renderContractsAndRacesTab(): void {
    this.racesListEl.replaceChildren();
    this.contractsListEl.replaceChildren();

    const races: readonly UIRaceCatalogItem[] = this.sandboxCallbacks.getRacesCatalog?.() ?? [
      {
        id: 'ocean_drive_sprint',
        title: 'Ocean Drive Neon Sprint',
        description: 'High-speed coastal sprint along Vice Strip.',
        checkpointCount: 7,
        rewardCash: 3500,
        parSeconds: 55,
        bestTimeSec: null,
      },
      {
        id: 'biscayne_causeway_gp',
        title: 'Biscayne Causeway GP',
        description: 'Bridge dash across Biscayne Bay and back.',
        checkpointCount: 8,
        rewardCash: 4500,
        parSeconds: 70,
        bestTimeSec: null,
      },
      {
        id: 'downtown_midnight_circuit',
        title: 'Leonida Downtown Circuit',
        description: 'Technical downtown avenue circuit.',
        checkpointCount: 9,
        rewardCash: 6000,
        parSeconds: 85,
        bestTimeSec: null,
      },
    ];

    for (const race of races) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const info = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.textContent = race.title;
      const meta = document.createElement('div');
      meta.style.fontSize = '11px';
      meta.style.color = 'rgba(244,245,247,0.68)';
      const best = race.bestTimeSec !== null ? ` • Best ${race.bestTimeSec.toFixed(1)}s` : '';
      meta.textContent = `${race.checkpointCount} CPs • Par ${race.parSeconds}s • $${race.rewardCash.toLocaleString('en-US')}${best}`;
      info.appendChild(title);
      info.appendChild(meta);
      row.appendChild(info);
      row.appendChild(
        makeButton('START RACE', 'accent', () => {
          this.sandboxCallbacks.onStartRace?.(race.id);
          this.callbacks.onResumeGame();
        })
      );
      this.racesListEl.appendChild(row);
    }

    const contracts: readonly UIContractCatalogItem[] =
      this.sandboxCallbacks.getContractsCatalog?.() ?? [];
    if (contracts.length === 0 && this.lastSnapshot?.activeMission) {
      const am = this.lastSnapshot.activeMission;
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const info = document.createElement('div');
      const t = document.createElement('div');
      t.style.fontWeight = '700';
      t.textContent = am.title;
      const sub = document.createElement('div');
      sub.style.fontSize = '11px';
      sub.style.color = '#2dd4bf';
      sub.textContent = `ACTIVE • $${am.rewardCash.toLocaleString('en-US')}`;
      info.appendChild(t);
      info.appendChild(sub);
      row.appendChild(info);
      this.contractsListEl.appendChild(row);
      return;
    }

    for (const c of contracts) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const info = document.createElement('div');
      const t = document.createElement('div');
      t.style.fontWeight = '700';
      t.textContent = c.title;
      const sub = document.createElement('div');
      sub.style.fontSize = '11px';
      sub.style.color = c.status === 'completed' ? '#4ade80' : 'rgba(244,245,247,0.68)';
      sub.textContent = `${c.status.toUpperCase()} • $${c.rewardCash.toLocaleString('en-US')} • ${c.objectiveText}`;
      info.appendChild(t);
      info.appendChild(sub);
      row.appendChild(info);
      row.appendChild(
        makeButton(c.status === 'active' ? 'ACTIVE' : 'LAUNCH CONTRACT', 'teal', () => {
          this.sandboxCallbacks.onStartContract?.(c.id);
          this.callbacks.onStartMission(c.id);
          this.callbacks.onResumeGame();
        })
      );
      this.contractsListEl.appendChild(row);
    }
  }

  private renderStatsAndProfileTab(): void {
    this.profileCardEl.replaceChildren();
    this.statsGridEl.replaceChildren();

    const activeId = this.lastSnapshot?.protagonistId ?? 'lucia';
    const profTitle = document.createElement('div');
    profTitle.className = 'gta6-card-title';
    profTitle.textContent = 'Protagonists — Leonida Duo';
    this.profileCardEl.appendChild(profTitle);

    const characters: readonly {
      readonly id: ProtagonistId;
      readonly name: string;
      readonly role: string;
    }[] = [
      { id: 'lucia', name: 'Lucia Caminos', role: 'Vice Strip • Ocean View Safehouse' },
      { id: 'jason', name: 'Jason Duval', role: 'Downtown Vice • Tactical Muscle' },
    ];

    for (const ch of characters) {
      const card = document.createElement('div');
      card.className = 'gta6-list-item';
      const left = document.createElement('div');
      const nm = document.createElement('div');
      nm.style.fontWeight = '700';
      nm.textContent = ch.name;
      const rl = document.createElement('div');
      rl.style.fontSize = '11px';
      rl.style.color = 'rgba(244,245,247,0.65)';
      rl.textContent = ch.role;
      left.appendChild(nm);
      left.appendChild(rl);
      card.appendChild(left);
      card.appendChild(
        makeButton(
          activeId === ch.id ? 'ACTIVE' : 'SWITCH CHARACTER',
          activeId === ch.id ? 'accent' : 'default',
          () => {
            this.callbacks.onSwitchProtagonist(ch.id);
            this.callbacks.onResumeGame();
          }
        )
      );
      this.profileCardEl.appendChild(card);
    }

    const stats: UIStatsData = this.sandboxCallbacks.getStatsData?.() ?? {
      distanceDrivenKm: 0,
      carsStolen: 0,
      contractsCompleted: 0,
      racesWon: 0,
      stuntJumpsCompleted: 0,
      totalStuntJumps: 5,
      collectiblesFound: 0,
      totalCollectibles: 10,
      highestWantedSurvived: 0,
      shotsFired: 0,
      bestRaceTimes: {},
    };

    const stTitle = document.createElement('div');
    stTitle.className = 'gta6-card-title';
    stTitle.textContent = 'Career Progression & RPG Stats';
    this.statsGridEl.appendChild(stTitle);

    const addProgressStat = (label: string, val: number, max: number): void => {
      const wrap = document.createElement('div');
      wrap.className = 'gta6-list-item';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'stretch';
      const top = document.createElement('div');
      top.style.display = 'flex';
      top.style.justifyContent = 'space-between';
      const l = document.createElement('span');
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'gta6-tabular';
      v.style.color = '#feb47b';
      v.textContent = `${val} / ${max}`;
      top.appendChild(l);
      top.appendChild(v);
      const track = document.createElement('div');
      track.className = 'gta6-stat-bar-track';
      const fill = document.createElement('div');
      fill.className = 'gta6-stat-bar-fill';
      fill.style.width = `${Math.min(100, Math.round((val / Math.max(1, max)) * 100))}%`;
      track.appendChild(fill);
      wrap.appendChild(top);
      wrap.appendChild(track);
      this.statsGridEl.appendChild(wrap);
    };

    addProgressStat('Stunt Jumps', stats.stuntJumpsCompleted, stats.totalStuntJumps);
    addProgressStat('Vice Flamingos', stats.collectiblesFound, stats.totalCollectibles);

    const pairs: readonly [string, string][] = [
      ['Races Won', String(stats.racesWon)],
      ['Contracts Completed', String(stats.contractsCompleted)],
      ['Distance Driven', `${stats.distanceDrivenKm.toFixed(2)} km`],
      ['Cars Stolen', String(stats.carsStolen)],
      ['Highest Heat Survived', `${stats.highestWantedSurvived} ★`],
      ['Shots Fired', String(stats.shotsFired)],
    ];
    for (const [label, val] of pairs) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const l = document.createElement('span');
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'gta6-tabular';
      v.style.fontWeight = '700';
      v.style.color = '#2dd4bf';
      v.textContent = val;
      row.appendChild(l);
      row.appendChild(v);
      this.statsGridEl.appendChild(row);
    }
  }

  private renderPauseShopTab(): void {
    const cash = this.lastSnapshot?.cash ?? this.shopCash;
    this.pauseShopCashEl.textContent = `Cash: $${Math.max(0, Math.floor(cash)).toLocaleString('en-US')}`;
    this.pauseShopWeaponsEl.replaceChildren();
    this.pauseShopGarageEl.replaceChildren();

    const equipped = this.lastSnapshot?.inventory.equippedWeapon ?? 'pistol_vice9';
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
      row.className = 'gta6-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = offer.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Buy', 'accent', () => {
          const res = this.sandboxCallbacks.onBuyWeaponOrAmmo?.(offer.weaponId, offer.cost);
          this.pauseShopStatusEl.textContent =
            res?.message ?? 'Visit Ammu-Vice or wire purchase callback.';
        })
      );
      this.pauseShopWeaponsEl.appendChild(row);
    }

    const armorRow = document.createElement('div');
    armorRow.className = 'gta6-list-item';
    const armorLbl = document.createElement('span');
    armorLbl.textContent = 'BODY ARMOR ($300)';
    armorRow.appendChild(armorLbl);
    armorRow.appendChild(
      makeButton('Equip', 'teal', () => {
        const res = this.sandboxCallbacks.onBuyBodyArmor?.(300);
        this.pauseShopStatusEl.textContent = res?.message ?? 'Body Armor purchased!';
      })
    );
    this.pauseShopWeaponsEl.appendChild(armorRow);

    const swatches: readonly { readonly label: string; readonly paintHex?: number }[] = [
      { label: 'Sunset Coral ($250)', paintHex: 0xff7e5f },
      { label: 'Atlantic Teal ($250)', paintHex: 0x2dd4bf },
      { label: 'Leonida Gold ($250)', paintHex: 0xfeb47b },
      { label: 'Obsidian Metallic ($250)', paintHex: 0x181c24 },
      { label: 'Pearl White ($250)', paintHex: 0xf4f5f7 },
    ];
    for (const sw of swatches) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = sw.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Respray', 'default', () => {
          const ok = this.sandboxCallbacks.onPayAndSpray?.(250, sw.paintHex) ?? false;
          this.pauseShopStatusEl.textContent = ok
            ? 'Vehicle repaired, resprayed & Wanted cleared!'
            : 'Need $250 and an active vehicle!';
        })
      );
      this.pauseShopGarageEl.appendChild(row);
    }
  }

  private renderAudioTab(): void {
    this.radioListEl.replaceChildren();
    const activeStation = this.lastSnapshot?.radioStation ?? 'off';
    for (const st of RADIO_CARDS) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const info = document.createElement('div');
      const name = document.createElement('div');
      name.style.fontWeight = '700';
      name.textContent = st.name;
      const meta = document.createElement('div');
      meta.style.fontSize = '11px';
      meta.style.color = '#2dd4bf';
      meta.textContent = `${st.fm} • ${st.genre}`;
      info.appendChild(name);
      info.appendChild(meta);
      row.appendChild(info);
      row.appendChild(
        makeButton(
          st.id === activeStation ? 'TUNED' : 'TUNE',
          st.id === activeStation ? 'accent' : 'default',
          () => {
            this.callbacks.onSelectRadioStation(st.id);
            this.renderAudioTab();
          }
        )
      );
      this.radioListEl.appendChild(row);
    }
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
      row.className = 'gta6-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = offer.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Buy', 'accent', () => {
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
      { label: 'Sunset Coral ($250)', paintHex: 0xff7e5f },
      { label: 'Atlantic Teal ($250)', paintHex: 0x2dd4bf },
      { label: 'Leonida Gold ($250)', paintHex: 0xfeb47b },
      { label: 'Pearl White ($250)', paintHex: 0xf4f5f7 },
    ];

    for (const spray of sprayOffers) {
      const row = document.createElement('div');
      row.className = 'gta6-list-item';
      const lbl = document.createElement('span');
      lbl.textContent = spray.label;
      row.appendChild(lbl);
      row.appendChild(
        makeButton('Apply', 'teal', () => {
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

  private applyQualityPreset(quality: GraphicsQuality): void {
    this.currentQuality = quality;
    this.customSettings = { ...QUALITY_PRESETS[quality] };
    this.syncSettingsLabels();
    this.callbacks.onApplyGraphicsQuality(quality, this.customSettings);
  }

  private syncSettingsLabels(): void {
    for (const [q, btn] of this.qualityBtns) {
      btn.className = q === this.currentQuality ? 'gta6-btn accent' : 'gta6-btn';
    }
    this.shadowsToggleBtn.textContent = this.customSettings.shadowsEnabled
      ? 'Shadows: ON'
      : 'Shadows: OFF';
    this.bloomToggleBtn.textContent = this.customSettings.bloomEnabled
      ? 'Bloom: ON'
      : 'Bloom: OFF';
    this.ssrToggleBtn.textContent = this.customSettings.ssrEnabled
      ? 'Reflections: ON'
      : 'Reflections: OFF';
  }

  private syncEnvironmentLabels(): void {
    for (const [hr, btn] of this.timeBtns) {
      btn.className = hr === this.activeTimePreset ? 'gta6-btn accent' : 'gta6-btn';
    }
    for (const [w, btn] of this.weatherBtns) {
      btn.className = w === this.activeWeatherPreset ? 'gta6-btn accent' : 'gta6-btn';
    }
  }
}
