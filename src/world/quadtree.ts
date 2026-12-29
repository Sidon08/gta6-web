/**
 * Depth-4 Quadtree Chunk Streaming (16x16 = 256 leaf chunks of 96m x 96m),
 * Distance LOD Rings (LOD0 0-180m, LOD1 180-420m GPU InstancedMesh pooling,
 * LOD2 420-900m HLOD merged blocks, > 900m pooled/evicted) staying strictly < 200 draw calls.
 */

import * as THREE from 'three';
import { WORLD_BOUNDS } from '../core/contracts/index.js';
import type {
  AABB,
  ChunkCoord,
  ChunkDescriptor,
  ChunkKey,
  ChunkLOD,
  ChunkState,
  DistrictId,
  EntityId,
  IEventBus,
  IPhysicsSystem,
  Vec2,
  Vec3,
} from '../core/contracts/index.js';
import {
  buildChunkTerrainBuffers,
  type ChunkGenerateResponsePayload,
} from './chunk.worker.js';
import {
  createArtDecoHotelMesh,
  createCausewayBridgeMesh,
  createDowntownSkyscraperMesh,
  createLifeguardTowerMesh,
  createPalmSharedGeometries,
  createStreetlampSharedGeometries,
  createTrafficLightMesh,
  mergeSimpleBufferGeometries,
  setTrafficLightPhase,
} from './procedural-buildings.js';
import { createSeededRng, ProceduralMaterialPalette } from './procedural-textures.js';
import {
  computeCausewayDeckHeight,
  computeDistrictAt,
  LAND_ELEVATION_Y,
  SIDEWALK_STEP_Y,
  VICE_ROAD_LAYOUT,
} from './terrain.js';

export interface QuadtreeNode {
  readonly id: string;
  readonly depth: number;
  readonly bounds: AABB;
  readonly coord: ChunkCoord;
  readonly children: QuadtreeNode[] | null;
  readonly leafKey: ChunkKey | null;
}

interface PlacementTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly scaleZ: number;
}

interface ChunkBlueprint {
  readonly palms: PlacementTransform[];
  readonly streetlamps: PlacementTransform[];
  readonly decoBlocks: PlacementTransform[];
  readonly downtownBlocks: PlacementTransform[];
  readonly yellowStripes: PlacementTransform[];
  readonly whiteDashes: PlacementTransform[];
  readonly crosswalks: PlacementTransform[];
}

const HERO_DETAIL_RADIUS_METERS = 78;
const LOD2_DRAW_RADIUS_METERS = 660;

const HLOD_VICE_TINTS = [0xdcd2c2, 0xcbc2b4, 0xd4b6a7, 0xbfd0cc] as const;
const HLOD_DOWNTOWN_TINTS = [0x586b80, 0x48586a, 0x6f7c8a, 0x63727d] as const;
const DECO_INSTANCE_TINTS = [0xe6dac7, 0xd6cfc4, 0xdcb8aa, 0xbed2ce] as const;

interface ChunkRuntimeEntry {
  descriptor: ChunkDescriptor;
  blueprint: ChunkBlueprint;
  terrainMesh: THREE.Mesh | null;
  detailGroup: THREE.Group | null;
  useHeroDetail: boolean;
  renderHlod: boolean;
  hasCollider: boolean;
}

function makeChunkKey(gridX: number, gridZ: number): ChunkKey {
  return `chunk_${gridX}_${gridZ}` as ChunkKey;
}

function distanceToAABB2D(px: number, pz: number, box: AABB): number {
  const dx = px < box.min.x ? box.min.x - px : px > box.max.x ? px - box.max.x : 0;
  const dz = pz < box.min.z ? box.min.z - pz : pz > box.max.z ? pz - box.max.z : 0;
  return Math.hypot(dx, dz);
}

/** Checks if a spot collides with seamless interior footprints on Ocean Drive. */
function overlapsSeamlessInterior(x: number, z: number): boolean {
  // Ocean View Safehouse footprint
  if (x >= 210 && x <= 250 && z >= 30 && z <= 66) return true;
  // Club Malibu footprint
  if (x >= 205 && x <= 250 && z >= -120 && z <= -72) return true;
  // Ammu-Vice & Pay'n'Spray footprint
  if (x >= 208 && x <= 250 && z >= 102 && z <= 144) return true;
  return false;
}

function nearCrossStreet(z: number, clearance: number): boolean {
  for (const cz of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
    if (Math.abs(z - cz) < clearance) return true;
  }
  return false;
}

/** Deterministic prop/building blueprint generator for a 96m x 96m leaf chunk. */
function generateChunkBlueprint(coord: ChunkCoord, bounds: AABB, district: DistrictId): ChunkBlueprint {
  const palms: PlacementTransform[] = [];
  const streetlamps: PlacementTransform[] = [];
  const decoBlocks: PlacementTransform[] = [];
  const downtownBlocks: PlacementTransform[] = [];
  const yellowStripes: PlacementTransform[] = [];
  const whiteDashes: PlacementTransform[] = [];
  const crosswalks: PlacementTransform[] = [];

  const seed = coord.gridX * 73856093 ^ coord.gridZ * 19349663;
  const rng = createSeededRng(seed);

  const cx = (bounds.min.x + bounds.max.x) * 0.5;
  const cz = (bounds.min.z + bounds.max.z) * 0.5;

  // Road lane markings (double-yellow centerlines + white dashed lane dividers)
  if (district === 'vice_strip' || district === 'downtown_island') {
    const nsRoadXs =
      district === 'vice_strip'
        ? [VICE_ROAD_LAYOUT.OCEAN_DRIVE_X, VICE_ROAD_LAYOUT.WEST_STRIP_X]
        : [
            VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X,
            VICE_ROAD_LAYOUT.DOWNTOWN_AVE_B_X,
            VICE_ROAD_LAYOUT.DOWNTOWN_AVE_C_X,
          ];

    for (const rx of nsRoadXs) {
      if (bounds.min.x <= rx + 2 && bounds.max.x >= rx - 2) {
        for (let z = bounds.min.z + 6; z < bounds.max.z; z += 12) {
          if (nearCrossStreet(z, 13)) continue;
          // Double-yellow centerline
          yellowStripes.push(
            {
              x: rx - 0.16,
              y: LAND_ELEVATION_Y + 0.03,
              z,
              rotY: 0,
              scaleX: 0.14,
              scaleY: 0.02,
              scaleZ: 11.8,
            },
            {
              x: rx + 0.16,
              y: LAND_ELEVATION_Y + 0.03,
              z,
              rotY: 0,
              scaleX: 0.14,
              scaleY: 0.02,
              scaleZ: 11.8,
            }
          );
          // White dashed lane dividers on 4-lane main boulevards
          if (rx === VICE_ROAD_LAYOUT.OCEAN_DRIVE_X || rx === VICE_ROAD_LAYOUT.WEST_STRIP_X || rx === VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X) {
            whiteDashes.push(
              {
                x: rx - 5.5,
                y: LAND_ELEVATION_Y + 0.03,
                z,
                rotY: 0,
                scaleX: 0.14,
                scaleY: 0.02,
                scaleZ: 4.4,
              },
              {
                x: rx + 5.5,
                y: LAND_ELEVATION_Y + 0.03,
                z,
                rotY: 0,
                scaleX: 0.14,
                scaleY: 0.02,
                scaleZ: 4.4,
              }
            );
          }
        }
      }
    }

    // East-West cross-street yellow centerlines
    for (const czRoad of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
      if (bounds.min.z <= czRoad + 2 && bounds.max.z >= czRoad - 2) {
        const minLandX = Math.max(bounds.min.x, district === 'vice_strip' ? 60 : -768);
        const maxLandX = Math.min(bounds.max.x, district === 'vice_strip' ? 290 : -140);
        for (let x = minLandX + 6; x < maxLandX; x += 12) {
          let nearNs = false;
          for (const rx of nsRoadXs) {
            if (Math.abs(x - rx) < 13) {
              nearNs = true;
              break;
            }
          }
          if (nearNs) continue;
          yellowStripes.push({
            x,
            y: LAND_ELEVATION_Y + 0.03,
            z: czRoad,
            rotY: Math.PI * 0.5,
            scaleX: 0.22,
            scaleY: 0.02,
            scaleZ: 11.5,
          });
        }
      }
    }

    // Zebra crosswalks at avenue & cross-street intersections
    for (const rx of nsRoadXs) {
      if (rx < bounds.min.x || rx >= bounds.max.x) continue;
      for (const czRoad of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
        if (czRoad < bounds.min.z || czRoad >= bounds.max.z) continue;
        // 5 zebra bars across North & South edges of intersection
        for (const zOff of [-11.5, 11.5]) {
          for (let bx = -7.5; bx <= 7.5; bx += 3.0) {
            crosswalks.push({
              x: rx + bx,
              y: LAND_ELEVATION_Y + 0.035,
              z: czRoad + zOff,
              rotY: 0,
              scaleX: 1.1,
              scaleY: 0.02,
              scaleZ: 3.2,
            });
          }
        }
      }
    }
  }

  if (district === 'vice_strip') {
    // Palms & Art Deco streetlamps lining Ocean Drive (X ~ 246 / 278) & West Strip (X ~ 106 / 138)
    for (let z = bounds.min.z + 12; z < bounds.max.z; z += 24) {
      if (nearCrossStreet(z, 18)) continue;
      if (bounds.min.x <= 282 && bounds.max.x >= 242) {
        if (!overlapsSeamlessInterior(246, z)) {
          palms.push({
            x: 245.5,
            y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y,
            z,
            rotY: rng() * Math.PI * 2,
            scaleX: 1,
            scaleY: 0.9 + rng() * 0.3,
            scaleZ: 1,
          });
        }
        palms.push({
          x: 278.5,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y,
          z: z + 8,
          rotY: rng() * Math.PI * 2,
          scaleX: 1,
          scaleY: 0.9 + rng() * 0.3,
          scaleZ: 1,
        });
        streetlamps.push({
          x: 248.5,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y,
          z: z + 12,
          rotY: 0,
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
        });
      }

      if (bounds.min.x <= 140 && bounds.max.x >= 104) {
        streetlamps.push({
          x: 108,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y,
          z,
          rotY: Math.PI * 0.5,
          scaleX: 1,
          scaleY: 1,
          scaleZ: 1,
        });
      }
    }

    // Art Deco Hotels along Vice Strip blocks (X in [155, 240] and [72, 104])
    if (bounds.min.x <= 240 && bounds.max.x >= 165) {
      for (const bz of [bounds.min.z + 28, bounds.min.z + 68]) {
        if (nearCrossStreet(bz, 24) || overlapsSeamlessInterior(222, bz)) continue;
        decoBlocks.push({
          x: 222,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y * 0.5,
          z: bz,
          rotY: 0,
          scaleX: 22,
          scaleY: 16 + rng() * 14,
          scaleZ: 24,
        });
      }
    }
    if (bounds.min.x <= 112 && bounds.max.x >= 68) {
      for (const bz of [bounds.min.z + 32, bounds.min.z + 72]) {
        if (nearCrossStreet(bz, 24)) continue;
        decoBlocks.push({
          x: 88,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y * 0.5,
          z: bz,
          rotY: 0,
          scaleX: 20,
          scaleY: 14 + rng() * 10,
          scaleZ: 22,
        });
      }
    }
  } else if (district === 'ocean_beach') {
    // Beachfront palms along boardwalk edge X ~ 305-315
    if (bounds.min.x <= 325 && bounds.max.x >= 295) {
      for (let z = bounds.min.z + 18; z < bounds.max.z; z += 32) {
        palms.push({
          x: 306 + rng() * 4,
          y: LAND_ELEVATION_Y * 0.7,
          z,
          rotY: rng() * Math.PI * 2,
          scaleX: 1,
          scaleY: 1.0 + rng() * 0.25,
          scaleZ: 1,
        });
      }
    }
  } else if (district === 'downtown_island') {
    // Skyscrapers & avenue streetlamps on Downtown blocks
    const blockXs = [cx - 22, cx + 22];
    const blockZs = [cz - 22, cz + 22];
    for (const bx of blockXs) {
      if (
        Math.abs(bx - VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X) <= 27 ||
        Math.abs(bx - VICE_ROAD_LAYOUT.DOWNTOWN_AVE_B_X) <= 27 ||
        Math.abs(bx - VICE_ROAD_LAYOUT.DOWNTOWN_AVE_C_X) <= 27
      ) {
        continue;
      }
      for (const bz of blockZs) {
        if (nearCrossStreet(bz, 22)) continue;
        downtownBlocks.push({
          x: bx,
          y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y * 0.5,
          z: bz,
          rotY: 0,
          scaleX: 26,
          scaleY: 38 + rng() * 54,
          scaleZ: 26,
        });
      }
    }
    if (!nearCrossStreet(cz, 18)) {
      streetlamps.push({
        x: cx - 14.5,
        y: LAND_ELEVATION_Y + SIDEWALK_STEP_Y,
        z: cz,
        rotY: 0,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      });
    }
  }

  return { palms, streetlamps, decoBlocks, downtownBlocks, yellowStripes, whiteDashes, crosswalks };
}

interface TrackedTrafficLight {
  readonly mesh: THREE.Group;
  readonly worldX: number;
  readonly worldZ: number;
}

function createClusteredSkylineHlodGeometry(): THREE.BufferGeometry {
  const towerA = new THREE.BoxGeometry(18, 1.0, 18);
  towerA.translate(-18, 0.5, -14);
  const towerB = new THREE.BoxGeometry(16, 0.72, 20);
  towerB.translate(20, 0.36, -12);
  const towerC = new THREE.BoxGeometry(20, 0.54, 16);
  towerC.translate(4, 0.27, 22);
  const merged = mergeSimpleBufferGeometries([towerA, towerB, towerC]);
  towerA.dispose();
  towerB.dispose();
  towerC.dispose();
  return merged;
}

export class QuadtreeChunkStreamer {
  readonly rootGroup = new THREE.Group();
  readonly rootNode: QuadtreeNode;

  private readonly palette: ProceduralMaterialPalette;
  private readonly eventBus: IEventBus | null;
  private readonly physics: IPhysicsSystem | null;

  private readonly chunks = new Map<ChunkKey, ChunkRuntimeEntry>();
  private readonly terrainMeshPool: THREE.Mesh[] = [];
  private readonly trafficLights: TrackedTrafficLight[] = [];

  // Shared GPU InstancedMesh pools for LOD0/LOD1/LOD2 props (keeps total draw calls strictly < 200)
  private readonly palmTrunkInstanced: THREE.InstancedMesh;
  private readonly palmCanopyInstanced: THREE.InstancedMesh;
  private readonly lampPoleInstanced: THREE.InstancedMesh;
  private readonly lampBulbInstanced: THREE.InstancedMesh;
  private readonly decoBuildingInstanced: THREE.InstancedMesh;
  private readonly downtownTowerInstanced: THREE.InstancedMesh;
  private readonly yellowStripeInstanced: THREE.InstancedMesh;
  private readonly whiteDashInstanced: THREE.InstancedMesh;
  private readonly crosswalkInstanced: THREE.InstancedMesh;
  private readonly hlodSkylineInstanced: THREE.InstancedMesh;
  private readonly lod1LandTerrainInstanced: THREE.InstancedMesh;

  private readonly sharedTerrainMaterial: THREE.MeshStandardMaterial;
  private readonly sharedHlodSkylineMaterial: THREE.MeshStandardMaterial;
  private readonly hlodSkylineGeometry: THREE.BufferGeometry;
  private readonly dummyMatrix = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  private activeCount = 0;
  private instancedDirty = true;

  constructor(
    palette: ProceduralMaterialPalette,
    eventBus: IEventBus | null = null,
    physics: IPhysicsSystem | null = null
  ) {
    this.rootGroup.name = 'vice_quadtree_world';
    this.palette = palette;
    this.eventBus = eventBus;
    this.physics = physics;

    const roadTex = palette.getTextureSet('wet_asphalt', 1337);
    this.sharedTerrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      normalMap: roadTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: roadTex.roughnessMap,
      roughness: 0.62,
      metalness: 0.14,
    });
    const hlodCreamTex = palette.getTextureSet('art_deco_cream', 905);
    this.sharedHlodSkylineMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hlodCreamTex.map,
      normalMap: hlodCreamTex.normalMap,
      roughness: 0.78,
      metalness: 0.16,
    });
    this.hlodSkylineGeometry = createClusteredSkylineHlodGeometry();

    // Pre-allocate GPU InstancedMesh pools (6 draw calls total for hundreds of objects)
    const palmBundle = createPalmSharedGeometries(palette);
    this.palmTrunkInstanced = new THREE.InstancedMesh(
      palmBundle.trunkGeometry,
      palmBundle.trunkMaterial,
      512
    );
    this.palmCanopyInstanced = new THREE.InstancedMesh(
      palmBundle.canopyGeometry,
      palmBundle.canopyMaterial,
      512
    );
    this.palmTrunkInstanced.frustumCulled = false;
    this.palmCanopyInstanced.frustumCulled = false;

    const lampBundle = createStreetlampSharedGeometries();
    this.lampPoleInstanced = new THREE.InstancedMesh(
      lampBundle.poleGeometry,
      lampBundle.poleMaterial,
      512
    );
    this.lampBulbInstanced = new THREE.InstancedMesh(
      lampBundle.bulbGeometry,
      lampBundle.bulbMaterial,
      512
    );
    this.lampPoleInstanced.frustumCulled = false;
    this.lampBulbInstanced.frustumCulled = false;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);
    this.decoBuildingInstanced = new THREE.InstancedMesh(
      unitBox,
      palette.getStandardMaterial('art_deco_cream', 901),
      256
    );
    this.downtownTowerInstanced = new THREE.InstancedMesh(
      unitBox,
      palette.getStandardMaterial('downtown_glass', 902),
      256
    );
    this.decoBuildingInstanced.frustumCulled = false;
    this.downtownTowerInstanced.frustumCulled = false;
    // Pre-allocate instanceColor buffer for all 256 slots before first WebGPU render
    this.tmpColor.setHex(0xe6dac7);
    for (let i = 0; i < 256; i++) {
      this.decoBuildingInstanced.setColorAt(i, this.tmpColor);
    }

    const stripeGeo = new THREE.BoxGeometry(1, 1, 1);
    this.yellowStripeInstanced = new THREE.InstancedMesh(
      stripeGeo,
      new THREE.MeshStandardMaterial({
        color: 0xffd028,
        emissive: 0xffb800,
        emissiveIntensity: 0.25,
        roughness: 0.5,
      }),
      1024
    );
    this.whiteDashInstanced = new THREE.InstancedMesh(
      stripeGeo,
      new THREE.MeshStandardMaterial({
        color: 0xf4f7fc,
        emissive: 0xdce6f5,
        emissiveIntensity: 0.22,
        roughness: 0.48,
      }),
      1024
    );
    this.yellowStripeInstanced.frustumCulled = false;
    this.whiteDashInstanced.frustumCulled = false;

    this.crosswalkInstanced = new THREE.InstancedMesh(
      stripeGeo,
      new THREE.MeshStandardMaterial({
        color: 0xf7faff,
        emissive: 0xdce6f5,
        emissiveIntensity: 0.24,
        roughness: 0.48,
      }),
      1024
    );
    this.crosswalkInstanced.frustumCulled = false;

    this.hlodSkylineInstanced = new THREE.InstancedMesh(
      this.hlodSkylineGeometry,
      this.sharedHlodSkylineMaterial,
      256
    );
    this.hlodSkylineInstanced.frustumCulled = false;
    // Pre-allocate instanceColor buffer for all 256 slots before first WebGPU render
    this.tmpColor.setHex(0xdcd2c2);
    for (let i = 0; i < 256; i++) {
      this.hlodSkylineInstanced.setColorAt(i, this.tmpColor);
    }

    const lod1TileGeo = new THREE.BoxGeometry(96, 0.4, 96);
    this.lod1LandTerrainInstanced = new THREE.InstancedMesh(
      lod1TileGeo,
      new THREE.MeshStandardMaterial({
        color: 0x3a3e46,
        normalMap: roadTex.normalMap,
        roughness: 0.68,
        metalness: 0.12,
      }),
      256
    );
    this.lod1LandTerrainInstanced.receiveShadow = true;
    this.lod1LandTerrainInstanced.frustumCulled = false;

    this.rootGroup.add(
      this.palmTrunkInstanced,
      this.palmCanopyInstanced,
      this.lampPoleInstanced,
      this.lampBulbInstanced,
      this.decoBuildingInstanced,
      this.downtownTowerInstanced,
      this.yellowStripeInstanced,
      this.whiteDashInstanced,
      this.crosswalkInstanced,
      this.hlodSkylineInstanced,
      this.lod1LandTerrainInstanced
    );

    // Build Depth-4 Quadtree (16x16 = 256 leaf chunks of 96m x 96m)
    const half = WORLD_BOUNDS.HALF_SIZE_METERS;
    this.rootNode = this.buildQuadtreeNode(0, 0, 0, {
      min: { x: -half, y: -20, z: -half },
      max: { x: half, y: 150, z: half },
    });
  }

  private buildQuadtreeNode(depth: number, gx: number, gz: number, bounds: AABB): QuadtreeNode {
    if (depth === WORLD_BOUNDS.QUADTREE_DEPTH) {
      const key = makeChunkKey(gx, gz);
      const cx = (bounds.min.x + bounds.max.x) * 0.5;
      const cz = (bounds.min.z + bounds.max.z) * 0.5;
      const district = computeDistrictAt(cx, cz);
      const coord: ChunkCoord = { gridX: gx, gridZ: gz, depth };

      const descriptor: ChunkDescriptor = {
        key,
        coord,
        bounds,
        district,
        lod: 2,
        state: 'unloaded',
        entityIds: [],
        lastAccessTimeMs: 0,
      };

      this.chunks.set(key, {
        descriptor,
        blueprint: generateChunkBlueprint(coord, bounds, district),
        terrainMesh: null,
        detailGroup: null,
        useHeroDetail: false,
        renderHlod: false,
        hasCollider: false,
      });

      return {
        id: `q_${depth}_${gx}_${gz}`,
        depth,
        bounds,
        coord,
        children: null,
        leafKey: key,
      };
    }

    const midX = (bounds.min.x + bounds.max.x) * 0.5;
    const midZ = (bounds.min.z + bounds.max.z) * 0.5;
    const nextDepth = depth + 1;

    const children: QuadtreeNode[] = [
      this.buildQuadtreeNode(nextDepth, gx * 2, gz * 2, {
        min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z },
        max: { x: midX, y: bounds.max.y, z: midZ },
      }),
      this.buildQuadtreeNode(nextDepth, gx * 2 + 1, gz * 2, {
        min: { x: midX, y: bounds.min.y, z: bounds.min.z },
        max: { x: bounds.max.x, y: bounds.max.y, z: midZ },
      }),
      this.buildQuadtreeNode(nextDepth, gx * 2, gz * 2 + 1, {
        min: { x: bounds.min.x, y: bounds.min.y, z: midZ },
        max: { x: midX, y: bounds.max.y, z: bounds.max.z },
      }),
      this.buildQuadtreeNode(nextDepth, gx * 2 + 1, gz * 2 + 1, {
        min: { x: midX, y: bounds.min.y, z: midZ },
        max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z },
      }),
    ];

    return {
      id: `q_${depth}_${gx}_${gz}`,
      depth,
      bounds,
      coord: { gridX: gx, gridZ: gz, depth },
      children,
      leafKey: null,
    };
  }

  get activeChunkCount(): number {
    return this.activeCount;
  }

  getLoadedChunks(): readonly ChunkDescriptor[] {
    const out: ChunkDescriptor[] = [];
    for (const entry of this.chunks.values()) {
      if (entry.descriptor.state === 'active') {
        out.push(entry.descriptor);
      }
    }
    return out;
  }

  getAllChunkDescriptors(): readonly ChunkDescriptor[] {
    return Array.from(this.chunks.values(), (e) => e.descriptor);
  }

  /** Evaluates all 256 leaf chunks against distance rings & updates pools / LODs. */
  updateStreamingAnchor(position: Vec3, _forward: Vec2, nowMs = Date.now()): void {
    let activeTotal = 0;

    for (const entry of this.chunks.values()) {
      const dist = distanceToAABB2D(position.x, position.z, entry.descriptor.bounds);
      let targetLod: ChunkLOD | null = null;

      if (dist <= WORLD_BOUNDS.LOD0_RADIUS_METERS) {
        targetLod = 0;
      } else if (dist <= WORLD_BOUNDS.LOD1_RADIUS_METERS) {
        targetLod = 1;
      } else if (dist <= WORLD_BOUNDS.LOD2_RADIUS_METERS) {
        targetLod = 2;
      }

      const prevState = entry.descriptor.state;
      const prevLod = entry.descriptor.lod;

      if (targetLod === null) {
        if (prevState === 'active') {
          this.evictChunkToPool(entry, nowMs);
        }
        continue;
      }

      activeTotal++;
      const wantHeroDetail =
        targetLod === 0 &&
        (dist <= HERO_DETAIL_RADIUS_METERS || entry.descriptor.district === 'causeway_bridge');
      const isSkylineLand =
        entry.descriptor.district === 'vice_strip' ||
        entry.descriptor.district === 'downtown_island';
      const chunkCenterX =
        (entry.descriptor.bounds.min.x + entry.descriptor.bounds.max.x) * 0.5;
      // Keep beach, boardwalk, pier & Ferris wheel area (X >= 260) free of HLOD skyline silhouettes
      const wantRenderHlod =
        targetLod === 2 &&
        isSkylineLand &&
        chunkCenterX < 260 &&
        dist <= LOD2_DRAW_RADIUS_METERS;

      if (
        prevState !== 'active' ||
        prevLod !== targetLod ||
        entry.useHeroDetail !== wantHeroDetail ||
        entry.renderHlod !== wantRenderHlod
      ) {
        this.activateChunk(entry, targetLod, wantHeroDetail, wantRenderHlod, nowMs);
      } else {
        entry.descriptor = { ...entry.descriptor, lastAccessTimeMs: nowMs };
      }
    }

    this.activeCount = activeTotal;
    if (this.instancedDirty) {
      this.rebuildInstancedBatches();
      this.instancedDirty = false;
    }
  }

  private activateChunk(
    entry: ChunkRuntimeEntry,
    lod: ChunkLOD,
    wantHeroDetail: boolean,
    wantRenderHlod: boolean,
    nowMs: number
  ): void {
    const prevState = entry.descriptor.state;
    const prevLod = entry.descriptor.lod;
    const prevHeroDetail = entry.useHeroDetail;
    const prevRenderHlod = entry.renderHlod;
    const isOcean = entry.descriptor.district === 'atlantic_ocean';

    // 1. LOD0 uses detailed vertex-colored terrainMesh (except atlantic_ocean); LOD1 land uses 1 InstancedMesh batch
    if (lod === 0) {
      if (!entry.terrainMesh || prevLod !== lod) {
        if (!isOcean || this.physics) {
          const buffers = buildChunkTerrainBuffers(
            entry.descriptor.key,
            entry.descriptor.bounds,
            lod
          );
          this.applyTerrainBuffers(entry, buffers, !isOcean);
        }
      }
    } else if (lod === 1) {
      // Return LOD0 terrainMesh to pool; register physics collider if needed, render land via lod1LandTerrainInstanced
      if (entry.terrainMesh) {
        entry.terrainMesh.visible = false;
        this.terrainMeshPool.push(entry.terrainMesh);
        entry.terrainMesh = null;
      }
      if (this.physics && (!entry.hasCollider || prevLod !== lod)) {
        const buffers = buildChunkTerrainBuffers(
          entry.descriptor.key,
          entry.descriptor.bounds,
          lod
        );
        this.applyTerrainBuffers(entry, buffers, false);
      }
    } else {
      // LOD2: Return terrainMesh to pool; distant skyline renders via 1 shared hlodSkylineInstanced batch
      if (entry.terrainMesh) {
        entry.terrainMesh.visible = false;
        this.terrainMeshPool.push(entry.terrainMesh);
        entry.terrainMesh = null;
      }
    }

    // 2. Hero detailGroup only within 110m (or Causeway bridge in LOD0); beyond 110m buildings use InstancedMesh
    if (wantHeroDetail) {
      if (!entry.detailGroup) {
        entry.detailGroup = this.buildChunkDetailGroup(entry);
        this.rootGroup.add(entry.detailGroup);
      }
      entry.detailGroup.visible = true;
    } else if (entry.detailGroup) {
      entry.detailGroup.visible = false;
    }

    entry.useHeroDetail = wantHeroDetail;
    entry.renderHlod = wantRenderHlod;
    entry.descriptor = {
      ...entry.descriptor,
      lod,
      state: 'active',
      lastAccessTimeMs: nowMs,
    };

    if (
      prevState !== 'active' ||
      prevLod !== lod ||
      prevHeroDetail !== wantHeroDetail ||
      prevRenderHlod !== wantRenderHlod
    ) {
      this.instancedDirty = true;
      if (prevState !== 'active' || prevLod !== lod) {
        this.eventBus?.emit('chunk:loaded', {
          chunkKey: entry.descriptor.key,
          lod,
        });
      }
    }
  }

  /** Applies worker or synchronous chunk buffers to a pooled terrain mesh & registers physics collider. */
  applyTerrainBuffers(
    entry: ChunkRuntimeEntry,
    payload: ChunkGenerateResponsePayload,
    createRenderMesh = true
  ): void {
    if (createRenderMesh) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(payload.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(payload.normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(payload.uvs, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(payload.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(payload.indices, 1));
      geo.computeBoundingSphere();

      let mesh = entry.terrainMesh;
      if (!mesh) {
        const pooled = this.terrainMeshPool.pop();
        if (pooled) {
          mesh = pooled;
          mesh.geometry.dispose();
          mesh.geometry = geo;
          mesh.visible = true;
        } else {
          mesh = new THREE.Mesh(geo, this.sharedTerrainMaterial);
          mesh.receiveShadow = true;
          this.rootGroup.add(mesh);
        }
        entry.terrainMesh = mesh;
      } else {
        mesh.geometry.dispose();
        mesh.geometry = geo;
      }
    }

    if (this.physics && payload.lod <= 1) {
      const material =
        entry.descriptor.district === 'ocean_beach' || entry.descriptor.district === 'atlantic_ocean'
          ? 'sand'
          : 'asphalt';
      this.physics.registerStaticChunkCollider(
        entry.descriptor.key,
        payload.colliderVertices,
        payload.colliderIndices,
        material
      );
      entry.hasCollider = true;
    }
  }

  private buildChunkDetailGroup(entry: ChunkRuntimeEntry): THREE.Group {
    const group = new THREE.Group();
    group.name = `detail_${entry.descriptor.key}`;
    const b = entry.descriptor.bounds;
    const cx = (b.min.x + b.max.x) * 0.5;
    const cz = (b.min.z + b.max.z) * 0.5;

    // Causeway Bridge spans
    if (entry.descriptor.district === 'causeway_bridge' && b.min.z <= 24 && b.max.z >= -24) {
      const bridge = createCausewayBridgeMesh(this.palette, WORLD_BOUNDS.LEAF_CHUNK_SIZE_METERS);
      bridge.position.set(cx, computeCausewayDeckHeight(cx), 0);
      group.add(bridge);
    }

    // Art Deco Hotels (LOD0 detailed meshes)
    for (let i = 0; i < entry.blueprint.decoBlocks.length; i++) {
      const spec = entry.blueprint.decoBlocks[i];
      if (!spec) continue;
      const hotel = createArtDecoHotelMesh(this.palette, {
        width: spec.scaleX,
        height: spec.scaleY,
        depth: spec.scaleZ,
        seed: entry.descriptor.coord.gridX * 31 + entry.descriptor.coord.gridZ * 17 + i,
      });
      hotel.position.set(spec.x, spec.y, spec.z);
      group.add(hotel);
    }

    // Downtown Skyscrapers (LOD0 detailed meshes)
    for (let i = 0; i < entry.blueprint.downtownBlocks.length; i++) {
      const spec = entry.blueprint.downtownBlocks[i];
      if (!spec) continue;
      const tower = createDowntownSkyscraperMesh(
        this.palette,
        entry.descriptor.coord.gridX * 53 + entry.descriptor.coord.gridZ * 29 + i
      );
      tower.position.set(spec.x, spec.y, spec.z);
      group.add(tower);
    }

    // Ocean Beach Lifeguard Towers
    if (entry.descriptor.district === 'ocean_beach' && b.min.x <= 338 && b.max.x >= 300) {
      const tower = createLifeguardTowerMesh(this.palette, entry.descriptor.coord.gridZ + 10);
      tower.position.set(324, 0.9, cz);
      group.add(tower);
    }

    // Traffic lights at Ocean Drive intersections
    if (entry.descriptor.district === 'vice_strip' && b.min.x <= 275 && b.max.x >= 245) {
      for (const crossZ of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
        if (crossZ >= b.min.z && crossZ < b.max.z) {
          const lx = 248;
          const lz = crossZ - 14;
          const light = createTrafficLightMesh('green');
          light.position.set(lx, LAND_ELEVATION_Y + SIDEWALK_STEP_Y, lz);
          group.add(light);
          this.trafficLights.push({ mesh: light, worldX: lx, worldZ: lz });
        }
      }
    }

    return group;
  }

  private evictChunkToPool(entry: ChunkRuntimeEntry, nowMs: number): void {
    if (entry.terrainMesh) {
      entry.terrainMesh.visible = false;
      this.terrainMeshPool.push(entry.terrainMesh);
      entry.terrainMesh = null;
    }
    if (entry.detailGroup) {
      entry.detailGroup.visible = false;
    }
    entry.useHeroDetail = false;
    entry.renderHlod = false;
    if (entry.hasCollider && this.physics) {
      this.physics.unregisterStaticChunkCollider(entry.descriptor.key);
      entry.hasCollider = false;
    }

    const nextState: ChunkState = 'pooled';
    entry.descriptor = {
      ...entry.descriptor,
      state: nextState,
      lastAccessTimeMs: nowMs,
    };
    this.instancedDirty = true;
    this.eventBus?.emit('chunk:unloaded', { chunkKey: entry.descriptor.key });
  }

  /** Packs all active LOD0/LOD1/LOD2 palms, lamps, road stripes, crosswalks, instanced buildings, LOD1 land tiles, and HLOD skyline into 11 InstancedMesh draw calls. */
  private rebuildInstancedBatches(): void {
    let palmCount = 0;
    let lampCount = 0;
    let decoCount = 0;
    let downtownCount = 0;
    let yellowCount = 0;
    let whiteCount = 0;
    let crosswalkCount = 0;
    let hlodCount = 0;
    let lod1LandCount = 0;

    for (const entry of this.chunks.values()) {
      if (entry.descriptor.state !== 'active') continue;

      if (entry.descriptor.lod === 2) {
        if (entry.renderHlod && hlodCount < 256) {
          const b = entry.descriptor.bounds;
          const cx = (b.min.x + b.max.x) * 0.5;
          const cz = (b.min.z + b.max.z) * 0.5;
          const blockHeight = entry.descriptor.district === 'downtown_island' ? 54 : 22;
          this.dummyMatrix.position.set(cx, LAND_ELEVATION_Y, cz);
          this.dummyMatrix.rotation.set(0, 0, 0);
          this.dummyMatrix.scale.set(1, blockHeight, 1);
          this.dummyMatrix.updateMatrix();
          this.hlodSkylineInstanced.setMatrixAt(hlodCount, this.dummyMatrix.matrix);
          const tintPool =
            entry.descriptor.district === 'downtown_island'
              ? HLOD_DOWNTOWN_TINTS
              : HLOD_VICE_TINTS;
          const tintIdx = Math.abs(Math.round(cx * 0.13 + cz * 0.29)) % tintPool.length;
          this.tmpColor.setHex(tintPool[tintIdx] ?? 0xdcd2c2);
          this.hlodSkylineInstanced.setColorAt(hlodCount, this.tmpColor);
          hlodCount++;
        }
        continue;
      }

      if (
        entry.descriptor.lod === 1 &&
        (entry.descriptor.district === 'vice_strip' ||
          entry.descriptor.district === 'downtown_island') &&
        lod1LandCount < 256
      ) {
        const b = entry.descriptor.bounds;
        const cx = (b.min.x + b.max.x) * 0.5;
        const cz = (b.min.z + b.max.z) * 0.5;
        this.dummyMatrix.position.set(cx, LAND_ELEVATION_Y - 0.2, cz);
        this.dummyMatrix.rotation.set(0, 0, 0);
        this.dummyMatrix.scale.set(1, 1, 1);
        this.dummyMatrix.updateMatrix();
        this.lod1LandTerrainInstanced.setMatrixAt(lod1LandCount, this.dummyMatrix.matrix);
        lod1LandCount++;
      }

      const bp = entry.blueprint;
      for (const s of bp.yellowStripes) {
        if (yellowCount >= 1024) break;
        this.dummyMatrix.position.set(s.x, s.y, s.z);
        this.dummyMatrix.rotation.set(0, s.rotY, 0);
        this.dummyMatrix.scale.set(s.scaleX, s.scaleY, s.scaleZ);
        this.dummyMatrix.updateMatrix();
        this.yellowStripeInstanced.setMatrixAt(yellowCount, this.dummyMatrix.matrix);
        yellowCount++;
      }

      for (const w of bp.whiteDashes) {
        if (whiteCount >= 1024) break;
        this.dummyMatrix.position.set(w.x, w.y, w.z);
        this.dummyMatrix.rotation.set(0, w.rotY, 0);
        this.dummyMatrix.scale.set(w.scaleX, w.scaleY, w.scaleZ);
        this.dummyMatrix.updateMatrix();
        this.whiteDashInstanced.setMatrixAt(whiteCount, this.dummyMatrix.matrix);
        whiteCount++;
      }

      for (const cw of bp.crosswalks) {
        if (crosswalkCount >= 1024) break;
        this.dummyMatrix.position.set(cw.x, cw.y, cw.z);
        this.dummyMatrix.rotation.set(0, cw.rotY, 0);
        this.dummyMatrix.scale.set(cw.scaleX, cw.scaleY, cw.scaleZ);
        this.dummyMatrix.updateMatrix();
        this.crosswalkInstanced.setMatrixAt(crosswalkCount, this.dummyMatrix.matrix);
        crosswalkCount++;
      }

      for (const p of bp.palms) {
        if (palmCount >= 512) break;
        this.dummyMatrix.position.set(p.x, p.y, p.z);
        this.dummyMatrix.rotation.set(0, p.rotY, 0);
        this.dummyMatrix.scale.set(p.scaleX, p.scaleY, p.scaleZ);
        this.dummyMatrix.updateMatrix();
        this.palmTrunkInstanced.setMatrixAt(palmCount, this.dummyMatrix.matrix);
        this.palmCanopyInstanced.setMatrixAt(palmCount, this.dummyMatrix.matrix);
        palmCount++;
      }

      for (const l of bp.streetlamps) {
        if (lampCount >= 512) break;
        this.dummyMatrix.position.set(l.x, l.y, l.z);
        this.dummyMatrix.rotation.set(0, l.rotY, 0);
        this.dummyMatrix.scale.set(l.scaleX, l.scaleY, l.scaleZ);
        this.dummyMatrix.updateMatrix();
        this.lampPoleInstanced.setMatrixAt(lampCount, this.dummyMatrix.matrix);
        this.lampBulbInstanced.setMatrixAt(lampCount, this.dummyMatrix.matrix);
        lampCount++;
      }

      // Buildings beyond 110m (non-hero LOD0 and all LOD1) use InstancedMesh blocks
      if (!entry.useHeroDetail) {
        for (const d of bp.decoBlocks) {
          if (decoCount >= 256) break;
          this.dummyMatrix.position.set(d.x, d.y, d.z);
          this.dummyMatrix.rotation.set(0, d.rotY, 0);
          this.dummyMatrix.scale.set(d.scaleX, d.scaleY, d.scaleZ);
          this.dummyMatrix.updateMatrix();
          this.decoBuildingInstanced.setMatrixAt(decoCount, this.dummyMatrix.matrix);
          const decoTintIdx = Math.abs(Math.round(d.x * 0.17 + d.z * 0.31)) % DECO_INSTANCE_TINTS.length;
          this.tmpColor.setHex(DECO_INSTANCE_TINTS[decoTintIdx] ?? 0xe6dac7);
          this.decoBuildingInstanced.setColorAt(decoCount, this.tmpColor);
          decoCount++;
        }
        for (const t of bp.downtownBlocks) {
          if (downtownCount >= 256) break;
          this.dummyMatrix.position.set(t.x, t.y, t.z);
          this.dummyMatrix.rotation.set(0, t.rotY, 0);
          this.dummyMatrix.scale.set(t.scaleX, t.scaleY, t.scaleZ);
          this.dummyMatrix.updateMatrix();
          this.downtownTowerInstanced.setMatrixAt(downtownCount, this.dummyMatrix.matrix);
          downtownCount++;
        }
      }
    }

    this.palmTrunkInstanced.count = palmCount;
    this.palmCanopyInstanced.count = palmCount;
    this.lampPoleInstanced.count = lampCount;
    this.lampBulbInstanced.count = lampCount;
    this.decoBuildingInstanced.count = decoCount;
    this.downtownTowerInstanced.count = downtownCount;
    this.yellowStripeInstanced.count = yellowCount;
    this.whiteDashInstanced.count = whiteCount;
    this.crosswalkInstanced.count = crosswalkCount;
    this.hlodSkylineInstanced.count = hlodCount;
    this.lod1LandTerrainInstanced.count = lod1LandCount;

    this.palmTrunkInstanced.instanceMatrix.needsUpdate = true;
    this.palmCanopyInstanced.instanceMatrix.needsUpdate = true;
    this.lampPoleInstanced.instanceMatrix.needsUpdate = true;
    this.lampBulbInstanced.instanceMatrix.needsUpdate = true;
    this.decoBuildingInstanced.instanceMatrix.needsUpdate = true;
    if (this.decoBuildingInstanced.instanceColor) {
      this.decoBuildingInstanced.instanceColor.needsUpdate = true;
    }
    this.downtownTowerInstanced.instanceMatrix.needsUpdate = true;
    this.yellowStripeInstanced.instanceMatrix.needsUpdate = true;
    this.whiteDashInstanced.instanceMatrix.needsUpdate = true;
    this.crosswalkInstanced.instanceMatrix.needsUpdate = true;
    this.hlodSkylineInstanced.instanceMatrix.needsUpdate = true;
    if (this.hlodSkylineInstanced.instanceColor) {
      this.hlodSkylineInstanced.instanceColor.needsUpdate = true;
    }
    this.lod1LandTerrainInstanced.instanceMatrix.needsUpdate = true;
  }

  /** Synchronizes all loaded traffic light lenses with the AI RoadGraph signal phases. */
  syncTrafficLights(getPhaseAt: (x: number, z: number) => 'green' | 'yellow' | 'red'): void {
    for (const entry of this.trafficLights) {
      if (entry.mesh.parent && !entry.mesh.parent.visible) continue;
      setTrafficLightPhase(entry.mesh, getPhaseAt(entry.worldX, entry.worldZ));
    }
  }

  attachDynamicEntityToChunk(_entityId: EntityId, _worldX: number, _worldZ: number): void {
    // Reserved for dynamic prop tracking across chunks
  }

  dispose(): void {
    for (const mesh of this.terrainMeshPool) mesh.geometry.dispose();
    for (const entry of this.chunks.values()) {
      entry.terrainMesh?.geometry.dispose();
      entry.detailGroup?.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    this.trafficLights.length = 0;
    this.hlodSkylineGeometry.dispose();
    this.palmTrunkInstanced.dispose();
    this.palmCanopyInstanced.dispose();
    this.lampPoleInstanced.dispose();
    this.lampBulbInstanced.dispose();
    this.decoBuildingInstanced.dispose();
    this.downtownTowerInstanced.dispose();
    this.yellowStripeInstanced.dispose();
    this.whiteDashInstanced.dispose();
    this.crosswalkInstanced.dispose();
    this.hlodSkylineInstanced.dispose();
    this.lod1LandTerrainInstanced.dispose();
    this.sharedTerrainMaterial.dispose();
    this.sharedHlodSkylineMaterial.dispose();
    this.rootGroup.clear();
  }
}
