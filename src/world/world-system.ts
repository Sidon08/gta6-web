/**
 * WorldSystem: Implements IWorldSystem for Leonida / Vice City (1536m x 1536m).
 * Coordinates Quadtree Chunk Streaming, 512x512 SharedArrayBuffer height/water grid,
 * Procedural-First PBR factories, AssetRegistry hot-swapping, and Seamless Interiors.
 */

import * as THREE from 'three';
import { ComponentFlags } from '../core/contracts/index.js';
import type {
  AssetId,
  ChunkDescriptor,
  DistrictId,
  EntityId,
  IAssetRegistry,
  IECSWorld,
  IEventBus,
  InteriorDescriptor,
  IPhysicsSystem,
  IRenderEngine,
  IWorldSystem,
  Transform3D,
  Vec2,
  Vec3,
  WeaponId,
  VehicleClass,
} from '../core/contracts/index.js';
import { AssetRegistry } from './asset-registry.js';
import { SeamlessInteriorManager } from './interiors.js';
import { ViceLandmarksAndCoast } from './landmarks.js';
import {
  ProceduralBuildingFactory,
  SHARED_WIND_UNIFORMS,
} from './procedural-buildings.js';
import {
  ProceduralMaterialPalette,
  ProceduralNeonSignTextureFactory,
  ProceduralPBRTextureFactory,
} from './procedural-textures.js';
import type { ProceduralMaterialKind } from './procedural-textures.js';
import {
  ProceduralCharacterFactory,
  ProceduralVehicleFactory,
  ProceduralWeaponFactory,
} from './procedural-vehicles.js';
import { QuadtreeChunkStreamer } from './quadtree.js';
import {
  computeDistrictAt,
  createHeightWaterGridBuffer,
  lookupGridHeight,
  lookupGridWaterDepth,
  populateHeightWaterGrid,
  type HeightWaterGridViews,
} from './terrain.js';

export interface WorldSystemDeps {
  readonly ecs?: IECSWorld;
  readonly eventBus?: IEventBus;
  readonly renderEngine?: IRenderEngine;
  readonly physics?: IPhysicsSystem;
  readonly assetRegistry?: IAssetRegistry;
  readonly scene?: THREE.Scene;
  readonly enableWorker?: boolean;
  readonly initialAnchor?: Vec3;
}

export class WorldSystem implements IWorldSystem {
  readonly name = 'WorldSystem';

  readonly rootGroup = new THREE.Group();
  readonly palette = new ProceduralMaterialPalette();
  readonly assetRegistry: IAssetRegistry;

  private readonly ecs: IECSWorld | null;
  private readonly eventBus: IEventBus | null;
  private readonly renderEngine: IRenderEngine | null;
  private readonly physics: IPhysicsSystem | null;
  private readonly targetScene: THREE.Scene | null;
  private readonly enableWorker: boolean;
  private readonly initialAnchor: Vec3;

  private readonly quadtree: QuadtreeChunkStreamer;
  private readonly interiors: SeamlessInteriorManager;
  private readonly landmarks: ViceLandmarksAndCoast;
  private readonly dynamicPropsGroup = new THREE.Group();
  private readonly dynamicPropMeshes = new Map<EntityId, THREE.Object3D>();

  private heightWaterViews: HeightWaterGridViews | null = null;
  private chunkWorker: Worker | null = null;
  private nextFallbackEntityId = 6000;
  private isDisposed = false;

  constructor(deps: WorldSystemDeps = {}) {
    this.ecs = deps.ecs ?? null;
    this.eventBus = deps.eventBus ?? null;
    this.renderEngine = deps.renderEngine ?? null;
    this.physics = deps.physics ?? null;
    this.targetScene = deps.scene ?? null;
    this.enableWorker = deps.enableWorker ?? true;
    this.initialAnchor = deps.initialAnchor ?? { x: 262, y: 2.2, z: 0 };

    this.assetRegistry = deps.assetRegistry ?? new AssetRegistry();
    this.quadtree = new QuadtreeChunkStreamer(this.palette, this.eventBus, this.physics);
    this.interiors = new SeamlessInteriorManager(this.palette, this.eventBus);
    this.landmarks = new ViceLandmarksAndCoast(this.palette);

    this.rootGroup.name = 'vice_city_world_root';
    this.dynamicPropsGroup.name = 'vice_dynamic_props';
    this.rootGroup.add(
      this.quadtree.rootGroup,
      this.interiors.rootGroup,
      this.landmarks.rootGroup,
      this.dynamicPropsGroup
    );

    if (this.targetScene) {
      this.targetScene.add(this.rootGroup);
    }
  }

  get activeChunkCount(): number {
    return this.quadtree.activeChunkCount;
  }

  get heightWaterSAB(): SharedArrayBuffer | null {
    if (!this.heightWaterViews || !this.heightWaterViews.isShared) {
      return null;
    }
    return this.heightWaterViews.buffer as SharedArrayBuffer;
  }

  async init(): Promise<void> {
    // 1. Allocate & populate 512x512 O(1) height/water SharedArrayBuffer
    this.heightWaterViews = createHeightWaterGridBuffer();
    populateHeightWaterGrid(this.heightWaterViews);

    // 2. Register all Procedural-First PBR & Mesh factories + load /assets/manifest.json
    this.registerDefaultProceduralFactories();
    await this.assetRegistry.init();
    await this.assetRegistry.loadManifest('/assets/manifest.json');

    // 3. Spin up optional Chunk Worker for background meshing/SAB updates
    if (this.enableWorker && typeof Worker !== 'undefined') {
      try {
        this.chunkWorker = new Worker(new URL('./chunk.worker.ts', import.meta.url), {
          type: 'module',
        });
        if (this.heightWaterViews.isShared) {
          this.chunkWorker.postMessage({
            channel: 'chunk',
            kind: 'chunk:init_sab',
            tick: 0,
            payload: { heightWaterSAB: this.heightWaterViews.buffer },
          });
        }
      } catch {
        this.chunkWorker = null;
      }
    }

    // 4. Register Stunt Jump wedge colliders & initial chunk streaming around Vice Strip / Ocean Drive
    if (this.physics) {
      this.landmarks.registerStuntJumpColliders(this.physics);
    }
    this.updateStreamingAnchor(this.initialAnchor, { x: 0, y: 1 });
  }

  private registerDefaultProceduralFactories(): void {
    const texKinds: readonly ProceduralMaterialKind[] = [
      'wet_asphalt',
      'sidewalk_terrazzo',
      'beach_sand',
      'art_deco_pink',
      'art_deco_turquoise',
      'art_deco_cream',
      'art_deco_coral',
      'downtown_glass',
      'bridge_concrete',
      'palm_bark',
      'palm_frond',
      'vehicle_paint',
    ];
    for (const kind of texKinds) {
      this.assetRegistry.registerProceduralFactory(
        new ProceduralPBRTextureFactory(`tex_${kind}`, kind)
      );
    }

    this.assetRegistry.registerProceduralFactory(
      new ProceduralNeonSignTextureFactory('neon_ocean_view', {
        title: 'OCEAN VIEW',
        subtitle: 'HOTEL & SUITES',
        primaryHex: '#ff2e97',
        secondaryHex: '#00f0ff',
      })
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralNeonSignTextureFactory('neon_club_malibu', {
        title: 'CLUB MALIBU',
        subtitle: 'VICE STRIP',
        primaryHex: '#00f0ff',
        secondaryHex: '#ff2e97',
      })
    );

    this.assetRegistry.registerProceduralFactory(
      new ProceduralBuildingFactory('art_deco_hotel', 'art_deco_hotel', this.palette)
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralBuildingFactory('downtown_skyscraper', 'downtown_skyscraper', this.palette)
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralBuildingFactory('palm_tree', 'palm', this.palette)
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralBuildingFactory('streetlamp', 'streetlamp', this.palette)
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralBuildingFactory('lifeguard_tower', 'lifeguard', this.palette)
    );

    const vehicleClasses: readonly VehicleClass[] = [
      'supercar',
      'muscle',
      'sports_classic',
      'sedan',
      'suv',
      'police_cruiser',
      'police_interceptor',
      'helicopter',
    ];
    for (const vc of vehicleClasses) {
      this.assetRegistry.registerProceduralFactory(
        new ProceduralVehicleFactory(`vehicle_${vc}`, vc)
      );
    }

    const weaponIds: readonly WeaponId[] = [
      'unarmed',
      'pistol_vice9',
      'smg_mp5',
      'shotgun_pump',
      'rifle_carbine',
      'sniper_bolt',
      'bat_neon',
      'grenade_frag',
    ];
    for (const wid of weaponIds) {
      this.assetRegistry.registerProceduralFactory(
        new ProceduralWeaponFactory(`weapon_${wid}`, wid)
      );
    }

    this.assetRegistry.registerProceduralFactory(new ProceduralCharacterFactory('char_lucia', 'lucia'));
    this.assetRegistry.registerProceduralFactory(new ProceduralCharacterFactory('char_jason', 'jason'));
    this.assetRegistry.registerProceduralFactory(
      new ProceduralCharacterFactory('char_pedestrian', 'pedestrian')
    );
    this.assetRegistry.registerProceduralFactory(
      new ProceduralCharacterFactory('char_police', 'police_officer')
    );
  }

  updateStreamingAnchor(position: Vec3, forward: Vec2): void {
    if (this.isDisposed) return;
    this.quadtree.updateStreamingAnchor(position, forward);
    this.interiors.updateProximity(position);
  }

  fixedUpdate(_fixedDt: number): void {
    // Streaming decisions happen cleanly on anchor updates; nothing heavy per fixed tick
  }

  update(frameDt: number, _alpha: number): void {
    if (this.isDisposed) return;
    SHARED_WIND_UNIFORMS.uWindTime.value += frameDt;
    this.interiors.update(frameDt);
    this.landmarks.update(frameDt);
  }

  syncTrafficLights(getPhaseAt: (x: number, z: number) => 'green' | 'yellow' | 'red'): void {
    if (this.isDisposed) return;
    this.quadtree.syncTrafficLights(getPhaseAt);
  }

  setCollectedFlamingos(ids: ReadonlySet<string>): void {
    if (this.isDisposed) return;
    this.landmarks.setCollectedFlamingos(ids);
  }

  setRaceCheckpoint(currentPos: Vec3 | null, nextPos: Vec3 | null): void {
    if (this.isDisposed) return;
    this.landmarks.setRaceCheckpoint(currentPos, nextPos);
  }

  getDistrictAt(worldX: number, worldZ: number): DistrictId {
    return computeDistrictAt(worldX, worldZ);
  }

  getGroundHeightAt(worldX: number, worldZ: number): number {
    if (!this.heightWaterViews) {
      this.heightWaterViews = createHeightWaterGridBuffer();
      populateHeightWaterGrid(this.heightWaterViews);
    }
    return lookupGridHeight(this.heightWaterViews, worldX, worldZ);
  }

  getWaterDepthAt(worldX: number, worldZ: number): number {
    if (!this.heightWaterViews) {
      this.heightWaterViews = createHeightWaterGridBuffer();
      populateHeightWaterGrid(this.heightWaterViews);
    }
    return lookupGridWaterDepth(this.heightWaterViews, worldX, worldZ);
  }

  getLoadedChunks(): readonly ChunkDescriptor[] {
    return this.quadtree.getLoadedChunks();
  }

  getInteriors(): readonly InteriorDescriptor[] {
    return this.interiors.getDescriptors();
  }

  getActiveInterior(): InteriorDescriptor | null {
    return this.interiors.getActiveInterior();
  }

  spawnDynamicProp(assetId: AssetId, transform: Transform3D): EntityId {
    const entityId = this.ecs
      ? this.ecs.createEntity(ComponentFlags.TRANSFORM | ComponentFlags.RENDERABLE)
      : (this.nextFallbackEntityId++ as EntityId);

    if (this.ecs) {
      this.ecs.setTransform(entityId, transform.position, transform.rotation);
    }

    const container = new THREE.Group();
    container.name = `prop_${assetId}_${entityId}`;
    container.position.set(transform.position.x, transform.position.y, transform.position.z);
    container.quaternion.set(
      transform.rotation.x,
      transform.rotation.y,
      transform.rotation.z,
      transform.rotation.w
    );
    container.scale.set(transform.scale.x, transform.scale.y, transform.scale.z);

    this.dynamicPropsGroup.add(container);
    this.dynamicPropMeshes.set(entityId, container);
    this.quadtree.attachDynamicEntityToChunk(entityId, transform.position.x, transform.position.z);
    this.renderEngine?.registerEntityMesh(entityId, container);

    // Resolve procedural-first asset and hot-swap seamlessly if AAA asset streams in
    void this.assetRegistry
      .getOrCreate<THREE.Object3D>(assetId, (upgraded) => {
        if (this.isDisposed) return;
        if (upgraded.asset instanceof THREE.Object3D) {
          container.clear();
          container.add(upgraded.asset.clone());
        }
      })
      .then((res) => {
        if (this.isDisposed) return;
        if (res.asset instanceof THREE.Object3D) {
          container.clear();
          container.add(res.asset.clone());
        }
      })
      .catch(() => {
        // Fallback placeholder box if unknown assetId
        const fallbackBox = new THREE.Mesh(
          new THREE.BoxGeometry(1, 1, 1),
          this.palette.getStandardMaterial('art_deco_turquoise', 1)
        );
        container.add(fallbackBox);
      });

    return entityId;
  }

  dispose(): void {
    this.isDisposed = true;
    this.chunkWorker?.terminate();
    this.chunkWorker = null;
    this.quadtree.dispose();
    this.interiors.dispose();
    this.landmarks.dispose();
    this.palette.dispose();
    this.dynamicPropsGroup.clear();
    this.dynamicPropMeshes.clear();
    if (this.targetScene) {
      this.targetScene.remove(this.rootGroup);
    }
  }
}
