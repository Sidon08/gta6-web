import type {
  GameEventHandler,
  GameEventMap,
  GameEventType,
  IEventBus,
} from '../contracts/ecs.js';
import type {
  BodyHandle,
  ChunkKey,
  EntityId,
  InteriorId,
  MissionId,
  ProtagonistId,
  VehicleHandle,
  WeaponId,
  WeatherType,
} from '../contracts/types.js';

const EVENT_TYPE_LIST: readonly GameEventType[] = [
  'collision',
  'vehicle:entered',
  'vehicle:exited',
  'vehicle:damaged',
  'weapon:fired',
  'entity:damaged',
  'entity:killed',
  'crime:reported',
  'wanted:changed',
  'protagonist:switched',
  'interior:entered',
  'interior:exited',
  'chunk:loaded',
  'chunk:unloaded',
  'weather:changed',
  'mission:updated',
] as const;

const EVENT_TYPE_TO_INDEX: Record<GameEventType, number> = {
  'collision': 0,
  'vehicle:entered': 1,
  'vehicle:exited': 2,
  'vehicle:damaged': 3,
  'weapon:fired': 4,
  'entity:damaged': 5,
  'entity:killed': 6,
  'crime:reported': 7,
  'wanted:changed': 8,
  'protagonist:switched': 9,
  'interior:entered': 10,
  'interior:exited': 11,
  'chunk:loaded': 12,
  'chunk:unloaded': 13,
  'weather:changed': 14,
  'mission:updated': 15,
};

interface MutableVec3 {
  x: number;
  y: number;
  z: number;
}

interface QueuedEventSlot {
  typeIndex: number;
  int0: number;
  int1: number;
  int2: number;
  int3: number;
  num0: number;
  num1: number;
  bool0: boolean;
  nullableInt0: number | null;
  str0: string;
  str1: string;
  str2: string;
  vecA: MutableVec3;
  vecB: MutableVec3;
}

interface MutablePayloads {
  'collision': {
    entityA: EntityId;
    entityB: EntityId;
    bodyA: BodyHandle;
    bodyB: BodyHandle;
    impulse: number;
    point: MutableVec3;
    normal: MutableVec3;
  };
  'vehicle:entered': {
    protagonist: ProtagonistId;
    vehicleEntity: EntityId;
    vehicleHandle: VehicleHandle;
    seatIndex: number;
  };
  'vehicle:exited': {
    protagonist: ProtagonistId;
    vehicleEntity: EntityId;
    vehicleHandle: VehicleHandle;
  };
  'vehicle:damaged': {
    vehicleEntity: EntityId;
    vehicleHandle: VehicleHandle;
    impactSpeedMs: number;
    healthRemaining: number;
  };
  'weapon:fired': {
    shooterEntity: EntityId;
    weaponId: WeaponId;
    origin: MutableVec3;
    direction: MutableVec3;
  };
  'entity:damaged': {
    targetEntity: EntityId;
    attackerEntity: EntityId | null;
    damage: number;
    hitPoint: MutableVec3;
  };
  'entity:killed': {
    targetEntity: EntityId;
    killerEntity: EntityId | null;
  };
  'crime:reported': {
    offenderEntity: EntityId;
    crimeCode: string;
    position: MutableVec3;
    severity: number;
  };
  'wanted:changed': {
    previousLevel: number;
    currentLevel: number;
    isSearching: boolean;
    lastKnownPosition: MutableVec3;
  };
  'protagonist:switched': {
    from: ProtagonistId;
    to: ProtagonistId;
    targetPosition: MutableVec3;
  };
  'interior:entered': {
    interiorId: InteriorId;
    entityId: EntityId;
  };
  'interior:exited': {
    interiorId: InteriorId;
    entityId: EntityId;
  };
  'chunk:loaded': {
    chunkKey: ChunkKey;
    lod: number;
  };
  'chunk:unloaded': {
    chunkKey: ChunkKey;
  };
  'weather:changed': {
    weather: WeatherType;
    rainIntensity: number;
  };
  'mission:updated': {
    missionId: MissionId;
    status: 'active' | 'completed' | 'failed';
    objectiveText: string;
  };
}

function createEmptySlot(): QueuedEventSlot {
  return {
    typeIndex: -1,
    int0: 0,
    int1: 0,
    int2: 0,
    int3: 0,
    num0: 0,
    num1: 0,
    bool0: false,
    nullableInt0: null,
    str0: '',
    str1: '',
    str2: '',
    vecA: { x: 0, y: 0, z: 0 },
    vecB: { x: 0, y: 0, z: 0 },
  };
}

function createDispatchPayloads(): MutablePayloads {
  return {
    'collision': {
      entityA: 0 as EntityId,
      entityB: 0 as EntityId,
      bodyA: 0 as BodyHandle,
      bodyB: 0 as BodyHandle,
      impulse: 0,
      point: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 0 },
    },
    'vehicle:entered': {
      protagonist: 'lucia',
      vehicleEntity: 0 as EntityId,
      vehicleHandle: 0 as VehicleHandle,
      seatIndex: 0,
    },
    'vehicle:exited': {
      protagonist: 'lucia',
      vehicleEntity: 0 as EntityId,
      vehicleHandle: 0 as VehicleHandle,
    },
    'vehicle:damaged': {
      vehicleEntity: 0 as EntityId,
      vehicleHandle: 0 as VehicleHandle,
      impactSpeedMs: 0,
      healthRemaining: 100,
    },
    'weapon:fired': {
      shooterEntity: 0 as EntityId,
      weaponId: 'unarmed',
      origin: { x: 0, y: 0, z: 0 },
      direction: { x: 0, y: 0, z: 1 },
    },
    'entity:damaged': {
      targetEntity: 0 as EntityId,
      attackerEntity: null,
      damage: 0,
      hitPoint: { x: 0, y: 0, z: 0 },
    },
    'entity:killed': {
      targetEntity: 0 as EntityId,
      killerEntity: null,
    },
    'crime:reported': {
      offenderEntity: 0 as EntityId,
      crimeCode: '',
      position: { x: 0, y: 0, z: 0 },
      severity: 0,
    },
    'wanted:changed': {
      previousLevel: 0,
      currentLevel: 0,
      isSearching: false,
      lastKnownPosition: { x: 0, y: 0, z: 0 },
    },
    'protagonist:switched': {
      from: 'lucia',
      to: 'jason',
      targetPosition: { x: 0, y: 0, z: 0 },
    },
    'interior:entered': {
      interiorId: '' as InteriorId,
      entityId: 0 as EntityId,
    },
    'interior:exited': {
      interiorId: '' as InteriorId,
      entityId: 0 as EntityId,
    },
    'chunk:loaded': {
      chunkKey: '' as ChunkKey,
      lod: 0,
    },
    'chunk:unloaded': {
      chunkKey: '' as ChunkKey,
    },
    'weather:changed': {
      weather: 'clear',
      rainIntensity: 0,
    },
    'mission:updated': {
      missionId: '' as MissionId,
      status: 'active',
      objectiveText: '',
    },
  };
}

/**
 * Zero-allocation pre-allocated ring-queued EventBus for GameEventMap.
 * Events emitted during fixedUpdate are copied into pre-allocated slots and
 * dispatched via reusable per-event payload structs during flush().
 */
export class EventBus implements IEventBus {
  private readonly capacity: number;
  private readonly queue: QueuedEventSlot[];
  private readonly handlers: Array<Array<(payload: never) => void>>;
  private readonly dispatchPayloads: MutablePayloads;

  private head = 0;
  private tail = 0;
  private count = 0;

  public constructor(capacity = 1024) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(`EventBus capacity must be positive, got ${capacity}`);
    }
    this.capacity = capacity;
    this.queue = new Array<QueuedEventSlot>(capacity);
    for (let i = 0; i < capacity; i++) {
      this.queue[i] = createEmptySlot();
    }
    this.handlers = new Array<Array<(payload: never) => void>>(EVENT_TYPE_LIST.length);
    for (let i = 0; i < EVENT_TYPE_LIST.length; i++) {
      this.handlers[i] = [];
    }
    this.dispatchPayloads = createDispatchPayloads();
  }

  public get pendingCount(): number {
    return this.count;
  }

  public on<K extends GameEventType>(event: K, handler: GameEventHandler<K>): () => void {
    const typeIdx = EVENT_TYPE_TO_INDEX[event];
    const list = this.handlers[typeIdx];
    if (list) {
      const fn = handler as (payload: never) => void;
      if (!list.includes(fn)) {
        list.push(fn);
      }
    }
    return () => {
      this.off(event, handler);
    };
  }

  public off<K extends GameEventType>(event: K, handler: GameEventHandler<K>): void {
    const typeIdx = EVENT_TYPE_TO_INDEX[event];
    const list = this.handlers[typeIdx];
    if (!list) return;
    const fn = handler as (payload: never) => void;
    const idx = list.indexOf(fn);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  public emit<K extends GameEventType>(event: K, payload: GameEventMap[K]): void {
    if (this.count >= this.capacity) {
      // Overwrite oldest unread event to preserve bounded memory under burst load
      this.tail = (this.tail + 1) % this.capacity;
      this.count--;
    }

    const slot = this.queue[this.head];
    if (!slot) return;

    const typeIdx = EVENT_TYPE_TO_INDEX[event];
    slot.typeIndex = typeIdx;
    this.writePayloadToSlot(event, payload, slot);

    this.head = (this.head + 1) % this.capacity;
    this.count++;
  }

  public flush(): void {
    let toProcess = this.count;
    while (toProcess > 0 && this.count > 0) {
      const slot = this.queue[this.tail];
      this.tail = (this.tail + 1) % this.capacity;
      this.count--;
      toProcess--;

      if (!slot || slot.typeIndex < 0) continue;
      const eventName = EVENT_TYPE_LIST[slot.typeIndex];
      if (!eventName) continue;
      const list = this.handlers[slot.typeIndex];
      if (!list || list.length === 0) continue;

      const dispatchObj = this.populateDispatchPayload(eventName, slot);
      for (let i = 0; i < list.length; i++) {
        const listener = list[i] as ((p: unknown) => void) | undefined;
        if (listener) {
          listener(dispatchObj);
        }
      }
    }
  }

  public clear(): void {
    this.head = 0;
    this.tail = 0;
    this.count = 0;
  }

  private writePayloadToSlot<K extends GameEventType>(
    event: K,
    payload: GameEventMap[K],
    slot: QueuedEventSlot
  ): void {
    switch (event) {
      case 'collision': {
        const p = payload as GameEventMap['collision'];
        slot.int0 = p.entityA;
        slot.int1 = p.entityB;
        slot.int2 = p.bodyA;
        slot.int3 = p.bodyB;
        slot.num0 = p.impulse;
        slot.vecA.x = p.point.x;
        slot.vecA.y = p.point.y;
        slot.vecA.z = p.point.z;
        slot.vecB.x = p.normal.x;
        slot.vecB.y = p.normal.y;
        slot.vecB.z = p.normal.z;
        break;
      }
      case 'vehicle:entered': {
        const p = payload as GameEventMap['vehicle:entered'];
        slot.str0 = p.protagonist;
        slot.int0 = p.vehicleEntity;
        slot.int1 = p.vehicleHandle;
        slot.int2 = p.seatIndex;
        break;
      }
      case 'vehicle:exited': {
        const p = payload as GameEventMap['vehicle:exited'];
        slot.str0 = p.protagonist;
        slot.int0 = p.vehicleEntity;
        slot.int1 = p.vehicleHandle;
        break;
      }
      case 'vehicle:damaged': {
        const p = payload as GameEventMap['vehicle:damaged'];
        slot.int0 = p.vehicleEntity;
        slot.int1 = p.vehicleHandle;
        slot.num0 = p.impactSpeedMs;
        slot.num1 = p.healthRemaining;
        break;
      }
      case 'weapon:fired': {
        const p = payload as GameEventMap['weapon:fired'];
        slot.int0 = p.shooterEntity;
        slot.str0 = p.weaponId;
        slot.vecA.x = p.origin.x;
        slot.vecA.y = p.origin.y;
        slot.vecA.z = p.origin.z;
        slot.vecB.x = p.direction.x;
        slot.vecB.y = p.direction.y;
        slot.vecB.z = p.direction.z;
        break;
      }
      case 'entity:damaged': {
        const p = payload as GameEventMap['entity:damaged'];
        slot.int0 = p.targetEntity;
        slot.nullableInt0 = p.attackerEntity;
        slot.num0 = p.damage;
        slot.vecA.x = p.hitPoint.x;
        slot.vecA.y = p.hitPoint.y;
        slot.vecA.z = p.hitPoint.z;
        break;
      }
      case 'entity:killed': {
        const p = payload as GameEventMap['entity:killed'];
        slot.int0 = p.targetEntity;
        slot.nullableInt0 = p.killerEntity;
        break;
      }
      case 'crime:reported': {
        const p = payload as GameEventMap['crime:reported'];
        slot.int0 = p.offenderEntity;
        slot.str0 = p.crimeCode;
        slot.vecA.x = p.position.x;
        slot.vecA.y = p.position.y;
        slot.vecA.z = p.position.z;
        slot.num0 = p.severity;
        break;
      }
      case 'wanted:changed': {
        const p = payload as GameEventMap['wanted:changed'];
        slot.int0 = p.previousLevel;
        slot.int1 = p.currentLevel;
        slot.bool0 = p.isSearching;
        slot.vecA.x = p.lastKnownPosition.x;
        slot.vecA.y = p.lastKnownPosition.y;
        slot.vecA.z = p.lastKnownPosition.z;
        break;
      }
      case 'protagonist:switched': {
        const p = payload as GameEventMap['protagonist:switched'];
        slot.str0 = p.from;
        slot.str1 = p.to;
        slot.vecA.x = p.targetPosition.x;
        slot.vecA.y = p.targetPosition.y;
        slot.vecA.z = p.targetPosition.z;
        break;
      }
      case 'interior:entered':
      case 'interior:exited': {
        const p = payload as GameEventMap['interior:entered'];
        slot.str0 = p.interiorId;
        slot.int0 = p.entityId;
        break;
      }
      case 'chunk:loaded': {
        const p = payload as GameEventMap['chunk:loaded'];
        slot.str0 = p.chunkKey;
        slot.int0 = p.lod;
        break;
      }
      case 'chunk:unloaded': {
        const p = payload as GameEventMap['chunk:unloaded'];
        slot.str0 = p.chunkKey;
        break;
      }
      case 'weather:changed': {
        const p = payload as GameEventMap['weather:changed'];
        slot.str0 = p.weather;
        slot.num0 = p.rainIntensity;
        break;
      }
      case 'mission:updated': {
        const p = payload as GameEventMap['mission:updated'];
        slot.str0 = p.missionId;
        slot.str1 = p.status;
        slot.str2 = p.objectiveText;
        break;
      }
    }
  }

  private populateDispatchPayload(event: GameEventType, slot: QueuedEventSlot): unknown {
    switch (event) {
      case 'collision': {
        const d = this.dispatchPayloads['collision'];
        d.entityA = slot.int0 as EntityId;
        d.entityB = slot.int1 as EntityId;
        d.bodyA = slot.int2 as BodyHandle;
        d.bodyB = slot.int3 as BodyHandle;
        d.impulse = slot.num0;
        d.point.x = slot.vecA.x;
        d.point.y = slot.vecA.y;
        d.point.z = slot.vecA.z;
        d.normal.x = slot.vecB.x;
        d.normal.y = slot.vecB.y;
        d.normal.z = slot.vecB.z;
        return d;
      }
      case 'vehicle:entered': {
        const d = this.dispatchPayloads['vehicle:entered'];
        d.protagonist = slot.str0 as ProtagonistId;
        d.vehicleEntity = slot.int0 as EntityId;
        d.vehicleHandle = slot.int1 as VehicleHandle;
        d.seatIndex = slot.int2;
        return d;
      }
      case 'vehicle:exited': {
        const d = this.dispatchPayloads['vehicle:exited'];
        d.protagonist = slot.str0 as ProtagonistId;
        d.vehicleEntity = slot.int0 as EntityId;
        d.vehicleHandle = slot.int1 as VehicleHandle;
        return d;
      }
      case 'vehicle:damaged': {
        const d = this.dispatchPayloads['vehicle:damaged'];
        d.vehicleEntity = slot.int0 as EntityId;
        d.vehicleHandle = slot.int1 as VehicleHandle;
        d.impactSpeedMs = slot.num0;
        d.healthRemaining = slot.num1;
        return d;
      }
      case 'weapon:fired': {
        const d = this.dispatchPayloads['weapon:fired'];
        d.shooterEntity = slot.int0 as EntityId;
        d.weaponId = slot.str0 as WeaponId;
        d.origin.x = slot.vecA.x;
        d.origin.y = slot.vecA.y;
        d.origin.z = slot.vecA.z;
        d.direction.x = slot.vecB.x;
        d.direction.y = slot.vecB.y;
        d.direction.z = slot.vecB.z;
        return d;
      }
      case 'entity:damaged': {
        const d = this.dispatchPayloads['entity:damaged'];
        d.targetEntity = slot.int0 as EntityId;
        d.attackerEntity = slot.nullableInt0 as EntityId | null;
        d.damage = slot.num0;
        d.hitPoint.x = slot.vecA.x;
        d.hitPoint.y = slot.vecA.y;
        d.hitPoint.z = slot.vecA.z;
        return d;
      }
      case 'entity:killed': {
        const d = this.dispatchPayloads['entity:killed'];
        d.targetEntity = slot.int0 as EntityId;
        d.killerEntity = slot.nullableInt0 as EntityId | null;
        return d;
      }
      case 'crime:reported': {
        const d = this.dispatchPayloads['crime:reported'];
        d.offenderEntity = slot.int0 as EntityId;
        d.crimeCode = slot.str0;
        d.position.x = slot.vecA.x;
        d.position.y = slot.vecA.y;
        d.position.z = slot.vecA.z;
        d.severity = slot.num0;
        return d;
      }
      case 'wanted:changed': {
        const d = this.dispatchPayloads['wanted:changed'];
        d.previousLevel = slot.int0;
        d.currentLevel = slot.int1;
        d.isSearching = slot.bool0;
        d.lastKnownPosition.x = slot.vecA.x;
        d.lastKnownPosition.y = slot.vecA.y;
        d.lastKnownPosition.z = slot.vecA.z;
        return d;
      }
      case 'protagonist:switched': {
        const d = this.dispatchPayloads['protagonist:switched'];
        d.from = slot.str0 as ProtagonistId;
        d.to = slot.str1 as ProtagonistId;
        d.targetPosition.x = slot.vecA.x;
        d.targetPosition.y = slot.vecA.y;
        d.targetPosition.z = slot.vecA.z;
        return d;
      }
      case 'interior:entered': {
        const d = this.dispatchPayloads['interior:entered'];
        d.interiorId = slot.str0 as InteriorId;
        d.entityId = slot.int0 as EntityId;
        return d;
      }
      case 'interior:exited': {
        const d = this.dispatchPayloads['interior:exited'];
        d.interiorId = slot.str0 as InteriorId;
        d.entityId = slot.int0 as EntityId;
        return d;
      }
      case 'chunk:loaded': {
        const d = this.dispatchPayloads['chunk:loaded'];
        d.chunkKey = slot.str0 as ChunkKey;
        d.lod = slot.int0;
        return d;
      }
      case 'chunk:unloaded': {
        const d = this.dispatchPayloads['chunk:unloaded'];
        d.chunkKey = slot.str0 as ChunkKey;
        return d;
      }
      case 'weather:changed': {
        const d = this.dispatchPayloads['weather:changed'];
        d.weather = slot.str0 as WeatherType;
        d.rainIntensity = slot.num0;
        return d;
      }
      case 'mission:updated': {
        const d = this.dispatchPayloads['mission:updated'];
        d.missionId = slot.str0 as MissionId;
        d.status = slot.str1 as 'active' | 'completed' | 'failed';
        d.objectiveText = slot.str2;
        return d;
      }
    }
  }
}
