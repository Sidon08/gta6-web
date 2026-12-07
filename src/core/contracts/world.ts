/**
 * World Streaming (Quadtree 1.5km x 1.5km Ocean Beach & Vice Strip),
 * seamless zero-loading interiors, Procedural-First PBR synthesis,
 * and Drop-in AAA AssetRegistry (.glb, .ktx2, .ogg + IndexedDB cache).
 */

import type {
  AABB,
  AssetId,
  ChunkKey,
  EntityId,
  InteriorId,
  ISystem,
  Transform3D,
  Vec2,
  Vec3,
} from './types.js';

export const WORLD_BOUNDS = {
  SIZE_METERS: 1536,
  HALF_SIZE_METERS: 768,
  QUADTREE_DEPTH: 4,
  LEAF_CHUNK_SIZE_METERS: 96, // 1536 / 2^4 = 96m (16x16 grid = 256 chunks)
  CHUNKS_PER_AXIS: 16,
  OCEAN_SHORELINE_X: 340,
  LOD0_RADIUS_METERS: 180,
  LOD1_RADIUS_METERS: 420,
  LOD2_RADIUS_METERS: 900,
} as const;

export type DistrictId =
  | 'ocean_beach'
  | 'vice_strip'
  | 'causeway_bridge'
  | 'downtown_island'
  | 'atlantic_ocean';

export type ChunkLOD = 0 | 1 | 2;
export type ChunkState = 'unloaded' | 'queued' | 'generating' | 'active' | 'pooled';

export interface ChunkCoord {
  readonly gridX: number;
  readonly gridZ: number;
  readonly depth: number;
}

export interface ChunkDescriptor {
  readonly key: ChunkKey;
  readonly coord: ChunkCoord;
  readonly bounds: AABB;
  readonly district: DistrictId;
  readonly lod: ChunkLOD;
  readonly state: ChunkState;
  readonly entityIds: readonly EntityId[];
  readonly lastAccessTimeMs: number;
}

export type InteriorType = 'safehouse' | 'club_lounge' | 'weapon_shop';

export interface InteriorDescriptor {
  readonly id: InteriorId;
  readonly name: string;
  readonly type: InteriorType;
  readonly entrancePosition: Vec3;
  readonly exitPosition: Vec3;
  readonly bounds: AABB;
  readonly portalNormal: Vec3;
  readonly isLoaded: boolean;
  readonly isPlayerInside: boolean;
}

export type AssetKind = 'mesh_glb' | 'texture_ktx2' | 'audio_ogg' | 'json_data';

export interface AssetManifestEntry {
  readonly id: AssetId;
  readonly kind: AssetKind;
  readonly url: string;
  readonly version: number;
  readonly byteSize: number;
  readonly preloadPriority: 'critical' | 'high' | 'lazy';
  readonly fallbackFactoryId: string;
}

export type AssetLoadSource = 'memory_lru' | 'indexeddb' | 'network_stream' | 'procedural_fallback';

export interface AssetLoadResult<T = unknown> {
  readonly id: AssetId;
  readonly asset: T;
  readonly source: AssetLoadSource;
  readonly byteSize: number;
  readonly isProceduralFallback: boolean;
}

export interface IProceduralAssetFactory<T = unknown> {
  readonly factoryId: string;
  createProcedural(seed: number): T;
}

export interface IAssetRegistry {
  init(): Promise<void>;
  loadManifest(manifestUrl?: string): Promise<number>;
  registerProceduralFactory<T>(factory: IProceduralAssetFactory<T>): void;
  getOrCreate<T>(
    id: AssetId,
    onHotSwap?: (upgradedAsset: AssetLoadResult<T>) => void
  ): Promise<AssetLoadResult<T>>;
  getCachedSync<T>(id: AssetId): AssetLoadResult<T> | null;
  evictMemoryAboveBudget(maxBytes: number): number;
  clearIndexedDBCache(): Promise<void>;
  getStats(): {
    readonly memoryBytes: number;
    readonly cachedCount: number;
    readonly networkHits: number;
    readonly indexedDbHits: number;
    readonly proceduralFallbacks: number;
  };
}

export interface IWorldSystem extends ISystem {
  readonly activeChunkCount: number;
  readonly heightWaterSAB: SharedArrayBuffer | null;

  updateStreamingAnchor(position: Vec3, forward: Vec2): void;
  getDistrictAt(worldX: number, worldZ: number): DistrictId;
  getGroundHeightAt(worldX: number, worldZ: number): number;
  getWaterDepthAt(worldX: number, worldZ: number): number;
  getLoadedChunks(): readonly ChunkDescriptor[];
  getInteriors(): readonly InteriorDescriptor[];
  getActiveInterior(): InteriorDescriptor | null;
  spawnDynamicProp(assetId: AssetId, transform: Transform3D): EntityId;
}
