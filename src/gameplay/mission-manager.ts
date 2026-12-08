/**
 * Vice Strip Missions, Open-World Events, and Local/Cloud Save Persistence.
 * Includes 3 multi-objective missions:
 *  - "Ocean Drive Heat"
 *  - "Causeway Run"
 *  - "Club Malibu Drop"
 */

import type {
  IAISystem,
  IEventBus,
  MissionId,
  MissionObjective,
  MissionState,
  MissionStatus,
  ProtagonistId,
  Vec3,
} from '../core/contracts/index.js';
import type { InventoryManager, SerializedInventoryData } from './inventory-manager.js';
import type { ProtagonistManager, SerializedProtagonistState } from './protagonist-manager.js';

export interface MissionManagerDeps {
  readonly protagonists: ProtagonistManager;
  readonly inventory: InventoryManager;
  readonly eventBus: IEventBus;
  readonly ai: IAISystem;
  readonly saveEndpointUrl?: string | undefined;
}

type ObjectiveTriggerKind =
  | 'reach_point'
  | 'reach_point_wanted_clear'
  | 'reach_point_in_vehicle'
  | 'fire_weapon_at_zone'
  | 'in_vehicle'
  | 'retrieve_trunk_weapon';

interface MutableObjective {
  readonly id: string;
  readonly description: string;
  readonly targetPosition: Vec3 | null;
  readonly triggerKind: ObjectiveTriggerKind;
  readonly radiusMeters: number;
  isCompleted: boolean;
}

interface MutableMission {
  readonly missionId: MissionId;
  readonly title: string;
  status: MissionStatus;
  currentObjectiveIndex: number;
  readonly objectives: MutableObjective[];
  readonly rewardCash: number;
}

export interface OpenWorldEventState {
  readonly id: string;
  readonly title: string;
  readonly position: Vec3;
  readonly rewardCash: number;
  readonly active: boolean;
}

interface SavePayloadV1 {
  readonly version: 1;
  readonly timestamp: number;
  readonly activeProtagonistId: ProtagonistId;
  readonly protagonists: Record<ProtagonistId, SerializedProtagonistState>;
  readonly inventories: Record<ProtagonistId, SerializedInventoryData>;
  readonly missionStatuses: Record<string, MissionStatus>;
  readonly completedStuntJumps?: readonly string[];
}

const LOCAL_SAVE_KEY = 'gta6_vice_save_v1';
const DEFAULT_SAVE_ENDPOINT = '/api/save';
const MISSION_CHAIN_ORDER: readonly string[] = [
  'ocean_drive_heat',
  'causeway_run',
  'club_malibu_drop',
  'bayside_pier_heist',
  'vice_city_finale',
];

function asMissionId(id: string): MissionId {
  return id as MissionId;
}

function createInitialMissions(): MutableMission[] {
  return [
    {
      missionId: asMissionId('ocean_drive_heat'),
      title: 'Ocean Drive Heat',
      status: 'available',
      currentObjectiveIndex: 0,
      rewardCash: 2500,
      objectives: [
        {
          id: 'odh_1_strip',
          description: 'Head to the Ocean Drive Neon Strip',
          targetPosition: { x: 262, y: 2.0, z: -30 },
          triggerKind: 'reach_point',
          radiusMeters: 14,
          isCompleted: false,
        },
        {
          id: 'odh_2_engage',
          description: 'Fire warning shots at the rival meet on Ocean Drive',
          targetPosition: { x: 262, y: 2.0, z: -85 },
          triggerKind: 'fire_weapon_at_zone',
          radiusMeters: 28,
          isCompleted: false,
        },
        {
          id: 'odh_3_safehouse',
          description: 'Lose the heat and return to Ocean View Safehouse',
          targetPosition: { x: 245, y: 2.2, z: 48 },
          triggerKind: 'reach_point_wanted_clear',
          radiusMeters: 14,
          isCompleted: false,
        },
      ],
    },
    {
      missionId: asMissionId('causeway_run'),
      title: 'Causeway Run',
      status: 'available',
      currentObjectiveIndex: 0,
      rewardCash: 4000,
      objectives: [
        {
          id: 'cr_1_vehicle',
          description: 'Enter a vehicle for the Causeway sprint',
          targetPosition: null,
          triggerKind: 'in_vehicle',
          radiusMeters: 0,
          isCompleted: false,
        },
        {
          id: 'cr_2_bridge',
          description: 'Cross the Causeway Bridge to Downtown Vice Island',
          targetPosition: { x: -175, y: 2.2, z: 0 },
          triggerKind: 'reach_point_in_vehicle',
          radiusMeters: 18,
          isCompleted: false,
        },
        {
          id: 'cr_3_drop',
          description: 'Deliver the vehicle to the Downtown Drop Garage',
          targetPosition: { x: -240, y: 2.2, z: -90 },
          triggerKind: 'reach_point_in_vehicle',
          radiusMeters: 16,
          isCompleted: false,
        },
      ],
    },
    {
      missionId: asMissionId('club_malibu_drop'),
      title: 'Club Malibu Drop',
      status: 'available',
      currentObjectiveIndex: 0,
      rewardCash: 6500,
      objectives: [
        {
          id: 'cmd_1_arrive',
          description: 'Meet the contact outside Club Malibu on Vice Strip',
          targetPosition: { x: 254, y: 2.2, z: -96 },
          triggerKind: 'reach_point',
          radiusMeters: 14,
          isCompleted: false,
        },
        {
          id: 'cmd_2_trunk',
          description: 'Retrieve a weapon from your personal vehicle trunk',
          targetPosition: null,
          triggerKind: 'retrieve_trunk_weapon',
          radiusMeters: 0,
          isCompleted: false,
        },
        {
          id: 'cmd_3_vip',
          description: 'Secure the VIP drop inside Club Malibu',
          targetPosition: { x: 230, y: 2.2, z: -96 },
          triggerKind: 'reach_point',
          radiusMeters: 12,
          isCompleted: false,
        },
      ],
    },
    {
      missionId: asMissionId('bayside_pier_heist'),
      title: 'Bayside Pier Heist',
      status: 'available',
      currentObjectiveIndex: 0,
      rewardCash: 8500,
      objectives: [
        {
          id: 'bph_1_pier',
          description: 'Head to the Ocean Beach Pier',
          targetPosition: { x: 332, y: 2.0, z: -24 },
          triggerKind: 'reach_point',
          radiusMeters: 16,
          isCompleted: false,
        },
        {
          id: 'bph_2_wheel',
          description: 'Clear any heat and reach the Vice Star Wheel',
          targetPosition: { x: 342, y: 2.0, z: -24 },
          triggerKind: 'reach_point_wanted_clear',
          radiusMeters: 16,
          isCompleted: false,
        },
        {
          id: 'bph_3_safehouse',
          description: 'Return the heist haul to Ocean View Safehouse',
          targetPosition: { x: 245, y: 2.2, z: 48 },
          triggerKind: 'reach_point',
          radiusMeters: 14,
          isCompleted: false,
        },
      ],
    },
    {
      missionId: asMissionId('vice_city_finale'),
      title: 'Vice City Finale',
      status: 'available',
      currentObjectiveIndex: 0,
      rewardCash: 15000,
      objectives: [
        {
          id: 'vcf_1_vehicle',
          description: 'Get inside a getaway vehicle for the final run',
          targetPosition: null,
          triggerKind: 'in_vehicle',
          radiusMeters: 0,
          isCompleted: false,
        },
        {
          id: 'vcf_2_downtown',
          description: 'High-speed run across the Causeway to Downtown',
          targetPosition: { x: -240, y: 2.2, z: 0 },
          triggerKind: 'reach_point_in_vehicle',
          radiusMeters: 18,
          isCompleted: false,
        },
        {
          id: 'vcf_3_club',
          description: 'Make the final drop inside Club Malibu',
          targetPosition: { x: 230, y: 2.2, z: -96 },
          triggerKind: 'reach_point',
          radiusMeters: 14,
          isCompleted: false,
        },
      ],
    },
  ];
}

function toMissionState(m: MutableMission): MissionState {
  const current = m.objectives[m.currentObjectiveIndex];
  const currentObjective: MissionObjective | null =
    current !== undefined && m.status === 'active'
      ? {
          id: current.id,
          description: current.description,
          targetPosition: current.targetPosition !== null ? { ...current.targetPosition } : null,
          isCompleted: current.isCompleted,
        }
      : null;

  return {
    missionId: m.missionId,
    title: m.title,
    status: m.status,
    currentObjective,
    rewardCash: m.rewardCash,
  };
}

function isWithinRadius(a: Vec3, b: Vec3, radiusMeters: number): boolean {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz <= radiusMeters * radiusMeters;
}

export class MissionManager {
  private readonly deps: MissionManagerDeps;
  private readonly missions: MutableMission[];
  private readonly saveEndpointUrl: string;
  private readonly unsubscribers: Array<() => void> = [];

  private openWorldEvent: OpenWorldEventState = {
    id: 'vice_strip_courier',
    title: 'Vice Strip Neon Courier',
    position: { x: 262, y: 2.0, z: -12 },
    rewardCash: 850,
    active: true,
  };

  private firedInZoneFlag = false;
  private retrievedFromTrunkFlag = false;
  private readonly completedStuntJumps = new Set<string>();

  public constructor(deps: MissionManagerDeps) {
    this.deps = deps;
    this.missions = createInitialMissions();
    this.saveEndpointUrl = deps.saveEndpointUrl ?? DEFAULT_SAVE_ENDPOINT;

    this.unsubscribers.push(
      deps.eventBus.on('weapon:fired', (payload) => {
        const active = this.getActiveMutableMission();
        if (active === null) {
          return;
        }
        const obj = active.objectives[active.currentObjectiveIndex];
        if (
          obj !== undefined &&
          obj.triggerKind === 'fire_weapon_at_zone' &&
          obj.targetPosition !== null &&
          isWithinRadius(payload.origin, obj.targetPosition, obj.radiusMeters)
        ) {
          this.firedInZoneFlag = true;
        }
      }),
      deps.eventBus.on('wanted:changed', (payload) => {
        if (payload.previousLevel > 0 && payload.currentLevel === 0) {
          this.deps.protagonists.addCash(payload.previousLevel * 400);
        }
      }),
      deps.inventory.onWeaponRetrievedFromTrunk(() => {
        const active = this.getActiveMutableMission();
        if (active === null) {
          return;
        }
        const obj = active.objectives[active.currentObjectiveIndex];
        if (obj !== undefined && obj.triggerKind === 'retrieve_trunk_weapon') {
          this.retrievedFromTrunkFlag = true;
        }
      })
    );
  }

  public init(): void {
    this.loadFromLocalStorage();
  }

  private getActiveMutableMission(): MutableMission | null {
    return this.missions.find((m) => m.status === 'active') ?? null;
  }

  public getActiveMission(): MissionState | null {
    const active = this.getActiveMutableMission();
    return active !== null ? toMissionState(active) : null;
  }

  public getAvailableMissions(): readonly MissionState[] {
    return this.missions.filter((m) => m.status === 'available').map(toMissionState);
  }

  public getAllMissions(): readonly MissionState[] {
    return this.missions.map(toMissionState);
  }

  public isAllMissionsCompleted(): boolean {
    return this.missions.every((m) => m.status === 'completed');
  }

  public awardStuntJump(jumpId: string, rewardCash = 500): boolean {
    if (jumpId.trim().length === 0 || this.completedStuntJumps.has(jumpId)) {
      return false;
    }
    this.completedStuntJumps.add(jumpId);
    if (rewardCash > 0) {
      this.deps.protagonists.addCash(rewardCash);
    }
    void this.saveToLocalOrCloud();
    return true;
  }

  public getCompletedStuntJumps(): readonly string[] {
    return Array.from(this.completedStuntJumps);
  }

  public getActiveOpenWorldEvent(): OpenWorldEventState {
    return this.openWorldEvent;
  }

  public startMission(missionId: MissionId): boolean {
    if (this.getActiveMutableMission() !== null) {
      return false;
    }

    const mission = this.missions.find((m) => m.missionId === missionId);
    if (mission === undefined || mission.status !== 'available') {
      return false;
    }

    mission.status = 'active';
    mission.currentObjectiveIndex = 0;
    for (const obj of mission.objectives) {
      obj.isCompleted = false;
    }
    this.firedInZoneFlag = false;
    this.retrievedFromTrunkFlag = false;

    const firstObj = mission.objectives[0];
    this.deps.eventBus.emit('mission:updated', {
      missionId: mission.missionId,
      status: 'active',
      objectiveText: firstObj?.description ?? mission.title,
    });

    return true;
  }

  public fixedUpdate(_fixedDt: number): void {
    const activeProfile = this.deps.protagonists.getActiveProfile();

    // Open-world courier pickup event
    if (
      this.openWorldEvent.active &&
      isWithinRadius(activeProfile.position, this.openWorldEvent.position, 6.0)
    ) {
      this.deps.protagonists.addCash(this.openWorldEvent.rewardCash);
      this.openWorldEvent = { ...this.openWorldEvent, active: false };
    }

    const mission = this.getActiveMutableMission();
    if (mission === null) {
      return;
    }

    // Fail mission if active protagonist loses all health
    if (activeProfile.health <= 0) {
      mission.status = 'failed';
      this.deps.eventBus.emit('mission:updated', {
        missionId: mission.missionId,
        status: 'failed',
        objectiveText: `${mission.title} failed — Wasted`,
      });
      this.deps.protagonists.respawnAtSafehouse();
      return;
    }

    const currentObj = mission.objectives[mission.currentObjectiveIndex];
    if (currentObj === undefined) {
      return;
    }

    const inVehicle = this.deps.protagonists.getActiveVehicleHandle() !== null;
    const wantedLevel = this.deps.ai.getWantedState().level;

    let completed = false;
    switch (currentObj.triggerKind) {
      case 'reach_point':
        completed =
          currentObj.targetPosition !== null &&
          isWithinRadius(activeProfile.position, currentObj.targetPosition, currentObj.radiusMeters);
        break;
      case 'reach_point_wanted_clear':
        completed =
          wantedLevel === 0 &&
          currentObj.targetPosition !== null &&
          isWithinRadius(activeProfile.position, currentObj.targetPosition, currentObj.radiusMeters);
        break;
      case 'reach_point_in_vehicle':
        completed =
          inVehicle &&
          currentObj.targetPosition !== null &&
          isWithinRadius(activeProfile.position, currentObj.targetPosition, currentObj.radiusMeters);
        break;
      case 'fire_weapon_at_zone':
        completed = this.firedInZoneFlag;
        break;
      case 'in_vehicle':
        completed = inVehicle;
        break;
      case 'retrieve_trunk_weapon':
        completed = this.retrievedFromTrunkFlag;
        break;
    }

    if (!completed) {
      return;
    }

    currentObj.isCompleted = true;
    this.firedInZoneFlag = false;
    this.retrievedFromTrunkFlag = false;

    const nextIndex = mission.currentObjectiveIndex + 1;
    if (nextIndex < mission.objectives.length) {
      mission.currentObjectiveIndex = nextIndex;
      const nextObj = mission.objectives[nextIndex];
      this.deps.eventBus.emit('mission:updated', {
        missionId: mission.missionId,
        status: 'active',
        objectiveText: nextObj?.description ?? mission.title,
      });
      return;
    }

    // Mission complete!
    mission.status = 'completed';
    this.deps.protagonists.addCash(mission.rewardCash);
    this.deps.eventBus.emit('mission:updated', {
      missionId: mission.missionId,
      status: 'completed',
      objectiveText: `${mission.title} Complete (+$${mission.rewardCash})`,
    });

    // Auto-chain to the next story mission in Vice Strip order
    const currentOrderIdx = MISSION_CHAIN_ORDER.indexOf(mission.missionId);
    const startSearchIdx = currentOrderIdx >= 0 ? currentOrderIdx + 1 : 0;
    for (let i = startSearchIdx; i < MISSION_CHAIN_ORDER.length; i++) {
      const candidateId = MISSION_CHAIN_ORDER[i];
      if (candidateId === undefined) {
        continue;
      }
      const nextMission = this.missions.find(
        (m) => m.missionId === candidateId && m.status === 'available'
      );
      if (nextMission !== undefined) {
        this.startMission(nextMission.missionId);
        break;
      }
    }

    void this.saveToLocalOrCloud();
  }

  public async saveToLocalOrCloud(): Promise<void> {
    const missionStatuses: Record<string, MissionStatus> = {};
    for (const m of this.missions) {
      missionStatuses[m.missionId] = m.status === 'active' ? 'available' : m.status;
    }

    const payload: SavePayloadV1 = {
      version: 1,
      timestamp: Date.now(),
      activeProtagonistId: this.deps.protagonists.activeProtagonistId,
      protagonists: this.deps.protagonists.serializeStates(),
      inventories: this.deps.inventory.serializeInventories(),
      missionStatuses,
      completedStuntJumps: Array.from(this.completedStuntJumps),
    };

    const json = JSON.stringify(payload);

    if (typeof globalThis.localStorage !== 'undefined') {
      try {
        globalThis.localStorage.setItem(LOCAL_SAVE_KEY, json);
      } catch {
        // Ignore quota/sandboxed storage errors
      }
    }

    if (typeof window !== 'undefined' && typeof globalThis.fetch === 'function') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        await globalThis.fetch(this.saveEndpointUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: json,
          signal: controller.signal,
        });
      } catch {
        // Cloud save endpoint is optional when running client-only
      } finally {
        clearTimeout(timer);
      }
    }
  }

  public async loadFromLocalOrCloud(): Promise<boolean> {
    if (typeof window !== 'undefined' && typeof globalThis.fetch === 'function') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const res = await globalThis.fetch(this.saveEndpointUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (res.ok) {
          const text = await res.text();
          const parsed = JSON.parse(text) as
            | Partial<SavePayloadV1>
            | { readonly save?: Partial<SavePayloadV1> | null };
          if (parsed !== null && typeof parsed === 'object') {
            const candidate =
              'save' in parsed ? (parsed.save ?? null) : (parsed as Partial<SavePayloadV1>);
            if (candidate !== null && this.applySavePayload(candidate)) {
              return true;
            }
          }
        }
      } catch {
        // Cloud save endpoint is optional or returned non-JSON; fall back to localStorage
      } finally {
        clearTimeout(timer);
      }
    }

    return this.loadFromLocalStorage();
  }

  public async restAndSaveAtSafehouse(onAdvanceTime?: () => void): Promise<void> {
    this.deps.protagonists.restoreVitals();
    this.deps.ai.clearWantedLevel();
    if (onAdvanceTime !== undefined) {
      onAdvanceTime();
    }
    await this.saveToLocalOrCloud();
  }

  public loadFromLocalStorage(): boolean {
    if (typeof globalThis.localStorage === 'undefined') {
      return false;
    }

    try {
      const raw = globalThis.localStorage.getItem(LOCAL_SAVE_KEY);
      if (raw === null) {
        return false;
      }

      const parsed = JSON.parse(raw) as Partial<SavePayloadV1>;
      return this.applySavePayload(parsed);
    } catch {
      return false;
    }
  }

  private applySavePayload(parsed: Partial<SavePayloadV1>): boolean {
    if (parsed.version !== 1) {
      return false;
    }

    if (parsed.protagonists !== undefined && parsed.activeProtagonistId !== undefined) {
      this.deps.protagonists.restoreStates(parsed.activeProtagonistId, parsed.protagonists);
    }
    if (parsed.inventories !== undefined) {
      this.deps.inventory.restoreInventories(parsed.inventories);
    }
    if (parsed.missionStatuses !== undefined) {
      for (const m of this.missions) {
        const savedStatus = parsed.missionStatuses[m.missionId];
        if (savedStatus === 'completed' || savedStatus === 'available' || savedStatus === 'failed') {
          m.status = savedStatus;
        }
      }
    }
    if (Array.isArray(parsed.completedStuntJumps)) {
      for (const jumpId of parsed.completedStuntJumps) {
        if (typeof jumpId === 'string' && jumpId.length > 0) {
          this.completedStuntJumps.add(jumpId);
        }
      }
    }
    return true;
  }

  public dispose(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
  }
}
