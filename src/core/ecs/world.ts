import {
  Types,
  addComponent as bitecsAddComponent,
  addEntity as bitecsAddEntity,
  createWorld as bitecsCreateWorld,
  defineComponent,
  entityExists,
  removeComponent as bitecsRemoveComponent,
  removeEntity as bitecsRemoveEntity,
  resetWorld,
  type IWorld,
} from 'bitecs';
import {
  ComponentFlags,
  ECS_LIMITS,
  type ComponentFlagMask,
  type IECSWorld,
} from '../contracts/ecs.js';
import type { EntityId, Quat, Vec3 } from '../contracts/types.js';
import {
  createTransformSABView,
  createWheelSABView,
  type TransformSABView,
  type WheelSABView,
} from './sab-layout.js';

export interface ECSWorldOptions {
  readonly maxEntities?: number;
  readonly maxVehicles?: number;
  readonly transformSAB?: SharedArrayBuffer | ArrayBuffer;
  readonly wheelSAB?: SharedArrayBuffer | ArrayBuffer;
}

/**
 * bitECS-backed Entity-Component-System World with zero-copy SharedArrayBuffer
 * transform double-buffering and wheel suspension state buffers.
 */
export class ECSWorld implements IECSWorld {
  public readonly maxEntities: number;
  public readonly transformView: TransformSABView;
  public readonly wheelView: WheelSABView;
  public readonly bitecsWorld: IWorld;

  private readonly entityMaskComp: { flags: Uint32Array };
  private readonly tagTransform: Record<string, never>;
  private readonly tagRigidBody: Record<string, never>;
  private readonly tagVehicle: Record<string, never>;
  private readonly tagCharacter: Record<string, never>;
  private readonly tagProtagonist: Record<string, never>;
  private readonly tagPedestrianAI: Record<string, never>;
  private readonly tagTrafficAI: Record<string, never>;
  private readonly tagPoliceUnit: Record<string, never>;
  private readonly tagRenderable: Record<string, never>;
  private readonly tagNeonEmissive: Record<string, never>;
  private readonly tagInteriorPortal: Record<string, never>;

  private _activeCount = 0;

  public constructor(options: ECSWorldOptions = {}) {
    this.maxEntities = options.maxEntities ?? ECS_LIMITS.MAX_ENTITIES;
    const maxVehicles = options.maxVehicles ?? ECS_LIMITS.MAX_VEHICLES;

    this.bitecsWorld = bitecsCreateWorld(this.maxEntities);

    this.entityMaskComp = defineComponent({ flags: Types.ui32 }, this.maxEntities);
    this.tagTransform = defineComponent({}, this.maxEntities);
    this.tagRigidBody = defineComponent({}, this.maxEntities);
    this.tagVehicle = defineComponent({}, this.maxEntities);
    this.tagCharacter = defineComponent({}, this.maxEntities);
    this.tagProtagonist = defineComponent({}, this.maxEntities);
    this.tagPedestrianAI = defineComponent({}, this.maxEntities);
    this.tagTrafficAI = defineComponent({}, this.maxEntities);
    this.tagPoliceUnit = defineComponent({}, this.maxEntities);
    this.tagRenderable = defineComponent({}, this.maxEntities);
    this.tagNeonEmissive = defineComponent({}, this.maxEntities);
    this.tagInteriorPortal = defineComponent({}, this.maxEntities);

    this.transformView = createTransformSABView(options.transformSAB, this.maxEntities);
    this.wheelView = createWheelSABView(
      options.wheelSAB,
      maxVehicles,
      ECS_LIMITS.MAX_WHEELS_PER_VEHICLE
    );
  }

  public get activeCount(): number {
    return this._activeCount;
  }

  public get transformSAB(): SharedArrayBuffer | null {
    return this.transformView.sharedBuffer;
  }

  public get wheelSAB(): SharedArrayBuffer | null {
    return this.wheelView.sharedBuffer;
  }

  public createEntity(flags: ComponentFlagMask = ComponentFlags.NONE): EntityId {
    const eid = bitecsAddEntity(this.bitecsWorld) as EntityId;
    if (eid >= this.maxEntities) {
      bitecsRemoveEntity(this.bitecsWorld, eid);
      throw new RangeError(`ECSWorld exceeded maxEntities (${this.maxEntities})`);
    }
    bitecsAddComponent(this.bitecsWorld, this.entityMaskComp, eid);
    this.entityMaskComp.flags[eid] = ComponentFlags.NONE;
    this._activeCount++;
    this.transformView.setActiveCount(this._activeCount);
    this.transformView.writeTransformBothSlots(
      eid,
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0, w: 1 }
    );

    if (flags !== ComponentFlags.NONE) {
      this.addComponent(eid, flags);
    }
    return eid;
  }

  public destroyEntity(entityId: EntityId): void {
    if (!entityExists(this.bitecsWorld, entityId)) {
      return;
    }
    this.entityMaskComp.flags[entityId] = ComponentFlags.NONE;
    bitecsRemoveEntity(this.bitecsWorld, entityId);
    if (this._activeCount > 0) {
      this._activeCount--;
    }
    this.transformView.setActiveCount(this._activeCount);
    this.transformView.writeTransformBothSlots(
      entityId,
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0, w: 1 }
    );
  }

  public hasComponent(entityId: EntityId, flag: ComponentFlagMask): boolean {
    if (!entityExists(this.bitecsWorld, entityId)) {
      return false;
    }
    const mask = this.entityMaskComp.flags[entityId] ?? 0;
    return (mask & flag) === flag && flag !== ComponentFlags.NONE;
  }

  public addComponent(entityId: EntityId, flag: ComponentFlagMask): void {
    if (!entityExists(this.bitecsWorld, entityId) || flag === ComponentFlags.NONE) {
      return;
    }
    const prev = this.entityMaskComp.flags[entityId] ?? 0;
    this.entityMaskComp.flags[entityId] = prev | flag;
    this.syncBitecsTags(entityId, flag, true);
  }

  public removeComponent(entityId: EntityId, flag: ComponentFlagMask): void {
    if (!entityExists(this.bitecsWorld, entityId) || flag === ComponentFlags.NONE) {
      return;
    }
    const prev = this.entityMaskComp.flags[entityId] ?? 0;
    this.entityMaskComp.flags[entityId] = prev & ~flag;
    this.syncBitecsTags(entityId, flag, false);
  }

  public setTransform(entityId: EntityId, position: Vec3, rotation: Quat): void {
    if (!entityExists(this.bitecsWorld, entityId)) {
      return;
    }
    if (!this.hasComponent(entityId, ComponentFlags.TRANSFORM)) {
      this.addComponent(entityId, ComponentFlags.TRANSFORM);
    }
    this.transformView.writeTransformBothSlots(entityId, position, rotation);
  }

  public getInterpolatedTransform(
    entityId: EntityId,
    alpha: number,
    outPosition: { x: number; y: number; z: number },
    outRotation: { x: number; y: number; z: number; w: number }
  ): boolean {
    if (!entityExists(this.bitecsWorld, entityId)) {
      return false;
    }
    this.transformView.readInterpolated(entityId, alpha, outPosition, outRotation);
    return true;
  }

  public reset(): void {
    resetWorld(this.bitecsWorld);
    this.entityMaskComp.flags.fill(0);
    this._activeCount = 0;
    this.transformView.reset();
    this.wheelView.reset();
  }

  private syncBitecsTags(entityId: EntityId, flagMask: ComponentFlagMask, add: boolean): void {
    const toggle = (comp: Record<string, never>, bit: number): void => {
      if ((flagMask & bit) === 0) return;
      if (add) {
        bitecsAddComponent(this.bitecsWorld, comp, entityId);
      } else {
        bitecsRemoveComponent(this.bitecsWorld, comp, entityId);
      }
    };

    toggle(this.tagTransform, ComponentFlags.TRANSFORM);
    toggle(this.tagRigidBody, ComponentFlags.RIGID_BODY);
    toggle(this.tagVehicle, ComponentFlags.VEHICLE);
    toggle(this.tagCharacter, ComponentFlags.CHARACTER);
    toggle(this.tagProtagonist, ComponentFlags.PROTAGONIST);
    toggle(this.tagPedestrianAI, ComponentFlags.PEDESTRIAN_AI);
    toggle(this.tagTrafficAI, ComponentFlags.TRAFFIC_AI);
    toggle(this.tagPoliceUnit, ComponentFlags.POLICE_UNIT);
    toggle(this.tagRenderable, ComponentFlags.RENDERABLE);
    toggle(this.tagNeonEmissive, ComponentFlags.NEON_EMISSIVE);
    toggle(this.tagInteriorPortal, ComponentFlags.INTERIOR_PORTAL);
  }
}
