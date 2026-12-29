/**
 * src/world/ Barrel Export
 * Exports WorldSystem (IWorldSystem), AssetRegistry (IAssetRegistry),
 * Procedural-First PBR textures/buildings/vehicles/weapons/characters factories,
 * QuadtreeChunkStreamer, SeamlessInteriorManager, and terrain/SAB helpers.
 */

export { WorldSystem } from './world-system.js';
export type { WorldSystemDeps } from './world-system.js';

export { AssetRegistry } from './asset-registry.js';
export type { AssetDecoderHooks, AssetRegistryConfig } from './asset-registry.js';

export { QuadtreeChunkStreamer } from './quadtree.js';
export type { QuadtreeNode } from './quadtree.js';

export { SeamlessInteriorManager } from './interiors.js';

export { COLLECTIBLES, STUNT_JUMPS, ViceLandmarksAndCoast } from './landmarks.js';
export type { CollectibleSpec, StuntJumpSpec } from './landmarks.js';

export {
  HEIGHT_WATER_GRID,
  LAND_ELEVATION_Y,
  SEA_LEVEL_Y,
  SIDEWALK_STEP_Y,
  SurfaceFlag,
  VICE_ROAD_LAYOUT,
  computeCausewayDeckHeight,
  computeDistrictAt,
  createHeightWaterGridBuffer,
  createHeightWaterGridViews,
  isOnBridgeDeck,
  lookupGridHeight,
  lookupGridWaterDepth,
  populateHeightWaterGrid,
  sampleTerrainAt,
} from './terrain.js';
export type { HeightWaterGridViews, TerrainSample } from './terrain.js';

export {
  ProceduralMaterialPalette,
  ProceduralNeonSignTextureFactory,
  ProceduralPBRTextureFactory,
  createGroundContactShadowTexture,
  createLicensePlateTexture,
  createSeededRng,
  generateNeonSignTexture,
  generateProceduralPBRTextures,
} from './procedural-textures.js';
export type {
  NeonSignTextSpec,
  PBRTextureSet,
  ProceduralMaterialKind,
} from './procedural-textures.js';

export {
  ProceduralBuildingFactory,
  SHARED_WIND_UNIFORMS,
  attachWindSwayToMaterial,
  createArtDecoHotelMesh,
  createCausewayBridgeMesh,
  createDowntownSkyscraperMesh,
  createLifeguardTowerMesh,
  createNeonSignMesh,
  createPalmSharedGeometries,
  createStreetlampMesh,
  createStreetlampSharedGeometries,
  createTrafficLightMesh,
  createWindPalmMesh,
  setTrafficLightPhase,
} from './procedural-buildings.js';
export type {
  ArtDecoHotelOptions,
  NeonSignMeshOptions,
  PalmGeometryBundle,
  StreetlampGeometryBundle,
  WindShaderUniforms,
} from './procedural-buildings.js';

export {
  ProceduralCharacterFactory,
  ProceduralVehicleFactory,
  ProceduralWeaponFactory,
  animateCharacterMesh,
  applyVehicleDamageVisuals,
  attachWeaponToCharacter,
  createProceduralCharacterMesh,
  createProceduralVehicleMesh,
  createProceduralWeaponMesh,
  setVehiclePaintColor,
} from './procedural-vehicles.js';
export type {
  CharacterArchetype,
  ProceduralCharacterMeshOptions,
  ProceduralVehicleMeshOptions,
} from './procedural-vehicles.js';

export { buildChunkTerrainBuffers } from './chunk.worker.js';
export type {
  ChunkGenerateRequestPayload,
  ChunkGenerateResponsePayload,
  ChunkInitSabPayload,
} from './chunk.worker.js';
