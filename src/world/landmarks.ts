/**
 * Vice City Landmarks, Coastal Life & 5 Neon Stunt Jump Ramps:
 * - Ocean Beach Pier & Rotating Neon "VICE STAR" Ferris Wheel (x: 332..378, z: -24)
 * - Instanced Beach Umbrellas & Loungers, Offshore Cruising Yachts, Circling Seagulls
 * - 5 Neon Stunt Jump Ramps with static wedge colliders for Rapier3D physics
 */

import * as THREE from 'three';
import type { IPhysicsSystem, Vec3 } from '../core/contracts/index.js';
import {
  createNeonSignMesh,
  createPalmSharedGeometries,
  mergeSimpleBufferGeometries,
} from './procedural-buildings.js';
import { createSeededRng, ProceduralMaterialPalette } from './procedural-textures.js';
import { LAND_ELEVATION_Y, SIDEWALK_STEP_Y, VICE_ROAD_LAYOUT } from './terrain.js';

export interface CollectibleSpec {
  readonly id: string;
  readonly name: string;
  readonly position: Vec3;
}

export const COLLECTIBLES: readonly CollectibleSpec[] = [
  { id: 'flamingo_pier_end', name: 'Vice Star Pier Tip', position: { x: 372, y: 2.7, z: -24 } },
  { id: 'flamingo_beach_north', name: 'North Beach Dunes', position: { x: 322, y: 1.5, z: -180 } },
  { id: 'flamingo_beach_south', name: 'South Beach Lifeguard Cove', position: { x: 324, y: 1.5, z: 195 } },
  { id: 'flamingo_safehouse_alley', name: 'Ocean View Alley', position: { x: 235, y: 2.2, z: 72 } },
  { id: 'flamingo_malibu_terrace', name: 'Club Malibu Terrace', position: { x: 236, y: 2.2, z: -122 } },
  { id: 'flamingo_ammu_lot', name: 'Ammu-Vice Garage Corner', position: { x: 234, y: 2.2, z: 148 } },
  { id: 'flamingo_causeway_overlook', name: 'Biscayne Causeway Overlook', position: { x: -40, y: 8.7, z: 14 } },
  { id: 'flamingo_west_strip', name: 'West Strip Palm Plaza', position: { x: 112, y: 2.2, z: -48 } },
  { id: 'flamingo_downtown_plaza', name: 'Downtown Skyscraper Plaza', position: { x: -265, y: 2.2, z: -85 } },
  { id: 'flamingo_marina_dock', name: 'Downtown Marina Seawall', position: { x: -148, y: 2.2, z: 110 } },
] as const;

export interface StuntJumpSpec {
  readonly id: string;
  readonly name: string;
  readonly position: Vec3;
  readonly yawRad: number;
  readonly width: number;
  readonly length: number;
  readonly height: number;
  readonly landingMinDistance: number;
  readonly rewardCash: number;
}

export const STUNT_JUMPS: readonly StuntJumpSpec[] = [
  {
    id: 'stunt_ocean_beach_pier',
    name: 'Boardwalk Surf Launch',
    position: { x: 306, y: 1.4, z: -60 },
    yawRad: Math.PI * 0.5, // Launch east toward Ocean Beach surf
    width: 4.8,
    length: 14.0,
    height: 2.8,
    landingMinDistance: 16,
    rewardCash: 500,
  },
  {
    id: 'stunt_vice_strip_south',
    name: 'Ocean Drive South Gap',
    position: { x: 266, y: 2.0, z: 145 },
    yawRad: 0, // Launch south (+Z) along Ocean Drive
    width: 4.6,
    length: 13.5,
    height: 2.6,
    landingMinDistance: 15,
    rewardCash: 500,
  },
  {
    id: 'stunt_vice_strip_north',
    name: 'Malibu Neon Flight',
    position: { x: 258, y: 2.0, z: -155 },
    yawRad: Math.PI, // Launch north (-Z) along Ocean Drive
    width: 4.6,
    length: 13.5,
    height: 2.6,
    landingMinDistance: 15,
    rewardCash: 500,
  },
  {
    id: 'stunt_causeway_jump',
    name: 'Biscayne Causeway Leap',
    position: { x: -40, y: 8.5, z: -8 },
    yawRad: -Math.PI * 0.5, // Launch west (-X) across Causeway apex
    width: 4.8,
    length: 14.0,
    height: 2.7,
    landingMinDistance: 18,
    rewardCash: 500,
  },
  {
    id: 'stunt_downtown_gap',
    name: 'Downtown Canyon Boost',
    position: { x: -240, y: 2.0, z: 60 },
    yawRad: Math.PI, // Launch north (-Z) down Downtown Ave A
    width: 4.8,
    length: 14.0,
    height: 2.8,
    landingMinDistance: 16,
    rewardCash: 500,
  },
] as const;

interface BoatTrack {
  readonly baseX: number;
  readonly baseZ: number;
  readonly speedMs: number;
  readonly rangeZ: number;
  readonly phase: number;
}

interface GullTrack {
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly angularSpeed: number;
  readonly phase: number;
}

function buildWedgeBufferGeometry(width: number, height: number, length: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hl = length * 0.5;
  // Wedge slopes upward from z = -hl (y = -0.05) to z = +hl (y = height)
  const verts = new Float32Array([
    // Bottom
    -hw, -0.05, -hl,
    hw, -0.05, -hl,
    hw, -0.05, hl,
    -hw, -0.05, hl,
    // Top lip
    -hw, height, hl,
    hw, height, hl,
  ]);
  const indices = new Uint32Array([
    // Sloped ramp deck
    0, 1, 5,
    0, 5, 4,
    // Back vertical face (+Z)
    4, 5, 2,
    4, 2, 3,
    // Left side
    0, 4, 3,
    // Right side
    1, 2, 5,
    // Bottom
    0, 3, 2,
    0, 2, 1,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class ViceLandmarksAndCoast {
  readonly rootGroup = new THREE.Group();

  private readonly wheelRotor = new THREE.Group();
  private readonly gondolaInstanced: THREE.InstancedMesh;
  private readonly wheelRadius = 13.5;
  private readonly spokeCount = 12;

  private readonly umbrellaInstanced: THREE.InstancedMesh;
  private readonly loungerInstanced: THREE.InstancedMesh;
  private readonly yachtInstanced: THREE.InstancedMesh;
  private readonly seagullInstanced: THREE.InstancedMesh;
  private readonly rampBodyInstanced: THREE.InstancedMesh;
  private readonly rampNeonInstanced: THREE.InstancedMesh;

  // South Beach street furniture (3 InstancedMesh draw calls) & 10 Glowing Vice Flamingos (1 draw call)
  private readonly cafeUmbrellaInstanced: THREE.InstancedMesh;
  private readonly cafeTableInstanced: THREE.InstancedMesh;
  private readonly streetFurnitureInstanced: THREE.InstancedMesh;
  private readonly flamingoInstanced: THREE.InstancedMesh;
  private readonly downtownPalmTrunkInstanced: THREE.InstancedMesh;
  private readonly downtownPalmCanopyInstanced: THREE.InstancedMesh;
  private readonly downtownPlanterInstanced: THREE.InstancedMesh;
  private readonly collectedFlamingos = new Set<string>();

  // Active Street Race Checkpoint visuals (hidden when currentPos === null)
  private readonly raceRingMesh: THREE.Mesh;
  private readonly raceColumnMesh: THREE.Mesh;
  private readonly raceArrowMesh: THREE.Mesh;
  private raceCheckpointPos: Vec3 | null = null;

  private readonly boatTracks: BoatTrack[] = [];
  private readonly gullTracks: GullTrack[] = [];
  private readonly dummy = new THREE.Object3D();
  private elapsedTime = 0;

  constructor(palette: ProceduralMaterialPalette) {
    this.rootGroup.name = 'vice_landmarks_and_coast';

    const gondolaGeo = new THREE.BoxGeometry(1.5, 1.6, 2.2);
    gondolaGeo.translate(0, -0.8, 0);
    this.gondolaInstanced = new THREE.InstancedMesh(
      gondolaGeo,
      new THREE.MeshStandardMaterial({
        color: 0xff77c8,
        emissive: 0xff2e97,
        emissiveIntensity: 0.55,
        roughness: 0.35,
      }),
      this.spokeCount
    );
    this.gondolaInstanced.frustumCulled = false;

    // 1. Ocean Beach Pier & Rotating Neon "VICE STAR" Ferris Wheel
    this.buildPierAndFerrisWheel(palette);

    // 2. Beach Umbrellas & Loungers (2 InstancedMesh draw calls)
    const umbrellaGeo = new THREE.ConeGeometry(1.55, 0.72, 7);
    umbrellaGeo.translate(0, 2.15, 0);
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.1, 6);
    poleGeo.translate(0, 1.05, 0);
    const mergedUmbrella = mergeSimpleBufferGeometries([umbrellaGeo, poleGeo]);
    umbrellaGeo.dispose();
    poleGeo.dispose();

    this.umbrellaInstanced = new THREE.InstancedMesh(
      mergedUmbrella,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 }),
      64
    );
    this.umbrellaInstanced.frustumCulled = false;

    const loungerGeo = new THREE.BoxGeometry(0.85, 0.24, 2.05);
    loungerGeo.translate(0, 0.2, 0);
    this.loungerInstanced = new THREE.InstancedMesh(
      loungerGeo,
      new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.7 }),
      64
    );
    this.loungerInstanced.frustumCulled = false;

    const rng = createSeededRng(707);
    const umbrellaPalette = [0xff4f9a, 0x00d9e8, 0xffb347, 0x9b6bff, 0x2de09c];
    const tmpColor = new THREE.Color();
    let beachCount = 0;
    for (let z = -220; z <= 220; z += 22) {
      if (z >= -42 && z <= -6) continue; // Keep Ocean Beach Pier clear
      for (const bx of [318, 330]) {
        if (beachCount >= 64) break;
        const jx = bx + (rng() - 0.5) * 3.2;
        const jz = z + (rng() - 0.5) * 4.0;
        const groundY = bx < 325 ? 1.15 : 0.52;

        this.dummy.position.set(jx, groundY, jz);
        this.dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.umbrellaInstanced.setMatrixAt(beachCount, this.dummy.matrix);
        tmpColor.setHex(umbrellaPalette[beachCount % umbrellaPalette.length] ?? 0xff4f9a);
        this.umbrellaInstanced.setColorAt(beachCount, tmpColor);

        this.dummy.position.set(jx + 1.4, groundY, jz + 0.4);
        this.dummy.rotation.set(0, Math.PI * 0.5 + (rng() - 0.5) * 0.25, 0);
        this.dummy.updateMatrix();
        this.loungerInstanced.setMatrixAt(beachCount, this.dummy.matrix);
        beachCount++;
      }
    }
    this.umbrellaInstanced.count = beachCount;
    this.loungerInstanced.count = beachCount;
    this.umbrellaInstanced.instanceMatrix.needsUpdate = true;
    if (this.umbrellaInstanced.instanceColor) this.umbrellaInstanced.instanceColor.needsUpdate = true;
    this.loungerInstanced.instanceMatrix.needsUpdate = true;

    // 3. Offshore Ocean Yachts / Speedboats (1 InstancedMesh draw call)
    const hullGeo = new THREE.BoxGeometry(3.6, 1.4, 11.5);
    hullGeo.translate(0, 0.6, 0);
    const cabinGeo = new THREE.BoxGeometry(2.6, 1.3, 5.2);
    cabinGeo.translate(0, 1.85, -0.8);
    const yachtGeo = mergeSimpleBufferGeometries([hullGeo, cabinGeo]);
    hullGeo.dispose();
    cabinGeo.dispose();

    this.yachtInstanced = new THREE.InstancedMesh(
      yachtGeo,
      new THREE.MeshStandardMaterial({ color: 0xf4f7fc, roughness: 0.22, metalness: 0.35 }),
      12
    );
    this.yachtInstanced.frustumCulled = false;

    for (let i = 0; i < 8; i++) {
      this.boatTracks.push({
        baseX: 415 + (i % 4) * 42 + rng() * 14,
        baseZ: -260 + i * 70,
        speedMs: 6.5 + rng() * 5.0,
        rangeZ: 240,
        phase: rng() * Math.PI * 2,
      });
    }
    this.yachtInstanced.count = this.boatTracks.length;

    // 4. Circling Seagulls above Ocean Beach (1 InstancedMesh draw call)
    const wingL = new THREE.BoxGeometry(0.65, 0.04, 0.22);
    wingL.rotateZ(0.28);
    wingL.translate(-0.28, 0.06, 0);
    const wingR = new THREE.BoxGeometry(0.65, 0.04, 0.22);
    wingR.rotateZ(-0.28);
    wingR.translate(0.28, 0.06, 0);
    const gullBody = new THREE.BoxGeometry(0.14, 0.12, 0.48);
    const gullGeo = mergeSimpleBufferGeometries([wingL, wingR, gullBody]);
    wingL.dispose();
    wingR.dispose();
    gullBody.dispose();

    this.seagullInstanced = new THREE.InstancedMesh(
      gullGeo,
      new THREE.MeshStandardMaterial({ color: 0xf7f9fc, roughness: 0.6 }),
      32
    );
    this.seagullInstanced.frustumCulled = false;

    for (let i = 0; i < 24; i++) {
      this.gullTracks.push({
        centerX: 325 + rng() * 55,
        centerY: 14 + rng() * 14,
        centerZ: -180 + rng() * 360,
        radius: 12 + rng() * 18,
        angularSpeed: 0.45 + rng() * 0.45,
        phase: rng() * Math.PI * 2,
      });
    }
    this.seagullInstanced.count = this.gullTracks.length;

    // 5. 5 Neon Stunt Jump Ramps (2 InstancedMesh draw calls)
    const rampUnitGeo = buildWedgeBufferGeometry(1, 1, 1);
    this.rampBodyInstanced = new THREE.InstancedMesh(
      rampUnitGeo,
      new THREE.MeshStandardMaterial({
        color: 0x222634,
        roughness: 0.45,
        metalness: 0.4,
      }),
      STUNT_JUMPS.length
    );
    this.rampBodyInstanced.frustumCulled = false;

    const chevronGeo = new THREE.BoxGeometry(0.85, 0.08, 0.92);
    chevronGeo.translate(0, 0.56, 0);
    this.rampNeonInstanced = new THREE.InstancedMesh(
      chevronGeo,
      new THREE.MeshStandardMaterial({
        color: 0x00f0ff,
        emissive: 0x00f0ff,
        emissiveIntensity: 2.6,
        roughness: 0.2,
      }),
      STUNT_JUMPS.length
    );
    this.rampNeonInstanced.frustumCulled = false;

    for (let i = 0; i < STUNT_JUMPS.length; i++) {
      const jump = STUNT_JUMPS[i];
      if (!jump) continue;
      this.dummy.position.set(jump.position.x, jump.position.y, jump.position.z);
      this.dummy.rotation.set(0, jump.yawRad, 0);
      this.dummy.scale.set(jump.width, jump.height, jump.length);
      this.dummy.updateMatrix();
      this.rampBodyInstanced.setMatrixAt(i, this.dummy.matrix);

      // Tilted glowing neon strip on the ramp slope
      const slopeAngle = Math.atan2(jump.height, jump.length);
      this.dummy.position.set(jump.position.x, jump.position.y + jump.height * 0.48, jump.position.z);
      this.dummy.rotation.set(-slopeAngle, jump.yawRad, 0, 'YXZ');
      this.dummy.scale.set(jump.width * 0.72, 1, jump.length * 0.9);
      this.dummy.updateMatrix();
      this.rampNeonInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.rampBodyInstanced.count = STUNT_JUMPS.length;
    this.rampNeonInstanced.count = STUNT_JUMPS.length;
    this.rampBodyInstanced.instanceMatrix.needsUpdate = true;
    this.rampNeonInstanced.instanceMatrix.needsUpdate = true;

    // 6. South Beach Sidewalk Street Furniture (3 InstancedMesh draw calls: cafe umbrellas, tables, hydrants/planters)
    const cafeUmbrellaTop = new THREE.ConeGeometry(1.35, 0.55, 8);
    cafeUmbrellaTop.translate(0, 2.35, 0);
    const cafePole = new THREE.CylinderGeometry(0.04, 0.04, 2.3, 6);
    cafePole.translate(0, 1.15, 0);
    this.cafeUmbrellaInstanced = new THREE.InstancedMesh(
      mergeSimpleBufferGeometries([cafeUmbrellaTop, cafePole]),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }),
      32
    );
    cafeUmbrellaTop.dispose();
    cafePole.dispose();
    this.cafeUmbrellaInstanced.frustumCulled = false;

    const tableTop = new THREE.CylinderGeometry(0.55, 0.55, 0.08, 10);
    tableTop.translate(0, 0.78, 0);
    const tableLeg = new THREE.CylinderGeometry(0.05, 0.25, 0.78, 8);
    tableLeg.translate(0, 0.39, 0);
    this.cafeTableInstanced = new THREE.InstancedMesh(
      mergeSimpleBufferGeometries([tableTop, tableLeg]),
      new THREE.MeshStandardMaterial({ color: 0xe6dfd3, roughness: 0.5, metalness: 0.2 }),
      32
    );
    tableTop.dispose();
    tableLeg.dispose();
    this.cafeTableInstanced.frustumCulled = false;

    // Concrete palm planters + fire hydrants merged into 1 instanced street-furniture mesh
    const planterBox = new THREE.BoxGeometry(1.4, 0.55, 1.4);
    planterBox.translate(0, 0.275, 0);
    const hydrantBody = new THREE.CylinderGeometry(0.14, 0.17, 0.72, 8);
    hydrantBody.translate(1.2, 0.36, 0);
    this.streetFurnitureInstanced = new THREE.InstancedMesh(
      mergeSimpleBufferGeometries([planterBox, hydrantBody]),
      new THREE.MeshStandardMaterial({ color: 0xc2b8aa, roughness: 0.75 }),
      32
    );
    planterBox.dispose();
    hydrantBody.dispose();
    this.streetFurnitureInstanced.frustumCulled = false;

    let cafeCount = 0;
    let furnCount = 0;
    const cafeColors = [0xff7e5f, 0x2dd4bf, 0xfbbf24, 0xf472b6];
    for (let z = -170; z <= 170; z += 28) {
      if (Math.abs(z) < 16 || Math.abs(z - 48) < 16 || Math.abs(z + 96) < 16 || Math.abs(z - 124) < 16) {
        continue;
      }
      if (cafeCount < 32) {
        this.dummy.position.set(245.5, 2.16, z);
        this.dummy.rotation.set(0, z * 0.2, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.cafeUmbrellaInstanced.setMatrixAt(cafeCount, this.dummy.matrix);
        tmpColor.setHex(cafeColors[cafeCount % cafeColors.length] ?? 0xff7e5f);
        this.cafeUmbrellaInstanced.setColorAt(cafeCount, tmpColor);
        this.cafeTableInstanced.setMatrixAt(cafeCount, this.dummy.matrix);
        cafeCount++;
      }
      if (furnCount < 32) {
        this.dummy.position.set(249.2, 2.16, z + 10);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.streetFurnitureInstanced.setMatrixAt(furnCount, this.dummy.matrix);
        furnCount++;
      }
    }
    this.cafeUmbrellaInstanced.count = cafeCount;
    this.cafeTableInstanced.count = cafeCount;
    this.streetFurnitureInstanced.count = furnCount;
    this.cafeUmbrellaInstanced.instanceMatrix.needsUpdate = true;
    if (this.cafeUmbrellaInstanced.instanceColor) {
      this.cafeUmbrellaInstanced.instanceColor.needsUpdate = true;
    }
    this.cafeTableInstanced.instanceMatrix.needsUpdate = true;
    this.streetFurnitureInstanced.instanceMatrix.needsUpdate = true;

    // 7. 10 Hidden Glowing Vice Flamingos (1 animated InstancedMesh draw call)
    const flamLegL = new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6);
    flamLegL.translate(-0.08, 0.4, 0);
    const flamLegR = new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6);
    flamLegR.translate(0.08, 0.4, 0);
    const flamBody = new THREE.SphereGeometry(0.26, 10, 8);
    flamBody.scale(0.85, 0.72, 1.35);
    flamBody.translate(0, 0.88, 0);
    const flamNeck = new THREE.CylinderGeometry(0.045, 0.06, 0.65, 6);
    flamNeck.rotateX(0.32);
    flamNeck.translate(0, 1.24, 0.24);
    const flamHead = new THREE.SphereGeometry(0.11, 8, 6);
    flamHead.translate(0, 1.54, 0.34);
    const flamBeak = new THREE.ConeGeometry(0.055, 0.18, 6);
    flamBeak.rotateX(Math.PI * 0.65);
    flamBeak.translate(0, 1.5, 0.48);

    const flamingoGeo = mergeSimpleBufferGeometries([
      flamLegL,
      flamLegR,
      flamBody,
      flamNeck,
      flamHead,
      flamBeak,
    ]);
    flamLegL.dispose();
    flamLegR.dispose();
    flamBody.dispose();
    flamNeck.dispose();
    flamHead.dispose();
    flamBeak.dispose();

    this.flamingoInstanced = new THREE.InstancedMesh(
      flamingoGeo,
      new THREE.MeshStandardMaterial({
        color: 0xff3b9a,
        emissive: 0xff2e97,
        emissiveIntensity: 2.2,
        roughness: 0.25,
      }),
      COLLECTIBLES.length
    );
    this.flamingoInstanced.count = COLLECTIBLES.length;
    this.flamingoInstanced.frustumCulled = false;

    // 7b. Downtown Ave A Royal Palms + Concrete Planters (3 InstancedMesh draw calls)
    const downtownPalmBundle = createPalmSharedGeometries(palette);
    const downtownPalmPositions: { x: number; z: number; rotY: number; scale: number }[] = [];
    for (let z = -160; z <= 160; z += 28) {
      let nearCross = false;
      for (const cz of VICE_ROAD_LAYOUT.CROSS_STREETS_Z) {
        if (Math.abs(z - cz) < 18) {
          nearCross = true;
          break;
        }
      }
      if (nearCross) continue;
      for (const px of [
        VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X - 15.2,
        VICE_ROAD_LAYOUT.DOWNTOWN_AVE_A_X + 15.2,
      ]) {
        const hVar = 0.94 + Math.abs(Math.sin(z * 0.17 + px * 0.11)) * 0.22;
        downtownPalmPositions.push({
          x: px,
          z,
          rotY: Math.abs(Math.sin(z * 0.31 + px)) * Math.PI * 2,
          scale: hVar,
        });
      }
    }
    const dtPalmCount = Math.max(1, downtownPalmPositions.length);
    this.downtownPalmTrunkInstanced = new THREE.InstancedMesh(
      downtownPalmBundle.trunkGeometry,
      downtownPalmBundle.trunkMaterial,
      dtPalmCount
    );
    this.downtownPalmCanopyInstanced = new THREE.InstancedMesh(
      downtownPalmBundle.canopyGeometry,
      downtownPalmBundle.canopyMaterial,
      dtPalmCount
    );
    const planterGeo = new THREE.CylinderGeometry(0.95, 1.05, 0.52, 8);
    planterGeo.translate(0, 0.26, 0);
    const planterMat = new THREE.MeshStandardMaterial({
      color: 0x8a857d,
      roughness: 0.88,
      metalness: 0.05,
    });
    this.downtownPlanterInstanced = new THREE.InstancedMesh(planterGeo, planterMat, dtPalmCount);
    this.downtownPalmTrunkInstanced.frustumCulled = false;
    this.downtownPalmCanopyInstanced.frustumCulled = false;
    this.downtownPlanterInstanced.frustumCulled = false;
    this.downtownPalmTrunkInstanced.castShadow = true;
    this.downtownPalmCanopyInstanced.castShadow = true;

    const dtPalmBaseY = LAND_ELEVATION_Y + SIDEWALK_STEP_Y;
    for (let i = 0; i < downtownPalmPositions.length; i++) {
      const p = downtownPalmPositions[i];
      if (!p) continue;
      this.dummy.position.set(p.x, dtPalmBaseY + 0.35, p.z);
      this.dummy.rotation.set(0, p.rotY, 0);
      this.dummy.scale.set(p.scale, p.scale * 1.15, p.scale);
      this.dummy.updateMatrix();
      this.downtownPalmTrunkInstanced.setMatrixAt(i, this.dummy.matrix);
      this.downtownPalmCanopyInstanced.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(p.x, dtPalmBaseY, p.z);
      this.dummy.rotation.set(0, p.rotY, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.downtownPlanterInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.downtownPalmTrunkInstanced.count = downtownPalmPositions.length;
    this.downtownPalmCanopyInstanced.count = downtownPalmPositions.length;
    this.downtownPlanterInstanced.count = downtownPalmPositions.length;
    this.downtownPalmTrunkInstanced.instanceMatrix.needsUpdate = true;
    this.downtownPalmCanopyInstanced.instanceMatrix.needsUpdate = true;
    this.downtownPlanterInstanced.instanceMatrix.needsUpdate = true;

    // 8. Street Race Checkpoint Ring + Light Column + Directional Arrow (hidden when inactive)
    this.raceRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(6.5, 0.26, 12, 32),
      new THREE.MeshBasicMaterial({ color: 0xff9e5e, transparent: true, opacity: 0.9 })
    );
    this.raceRingMesh.rotation.x = Math.PI * 0.5;
    this.raceRingMesh.visible = false;

    this.raceColumnMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(6.2, 6.2, 9.0, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.raceColumnMesh.visible = false;

    this.raceArrowMesh = new THREE.Mesh(
      new THREE.ConeGeometry(1.1, 2.6, 8),
      new THREE.MeshBasicMaterial({ color: 0xffb347 })
    );
    this.raceArrowMesh.visible = false;

    this.rootGroup.add(
      this.umbrellaInstanced,
      this.loungerInstanced,
      this.yachtInstanced,
      this.seagullInstanced,
      this.rampBodyInstanced,
      this.rampNeonInstanced,
      this.cafeUmbrellaInstanced,
      this.cafeTableInstanced,
      this.streetFurnitureInstanced,
      this.flamingoInstanced,
      this.downtownPalmTrunkInstanced,
      this.downtownPalmCanopyInstanced,
      this.downtownPlanterInstanced,
      this.raceRingMesh,
      this.raceColumnMesh,
      this.raceArrowMesh
    );

    this.update(0);
  }

  private buildPierAndFerrisWheel(palette: ProceduralMaterialPalette): void {
    const pierGroup = new THREE.Group();
    pierGroup.name = 'ocean_beach_pier';

    const woodMat = palette.getStandardMaterial('palm_bark', 808);

    // Merged Pier deck + pilings extending from X=308 out into Atlantic surf X=378 at Z=-24
    const pierParts: THREE.BufferGeometry[] = [];
    const deckGeo = new THREE.BoxGeometry(70, 0.55, 13);
    deckGeo.translate(343, 2.35, -24);
    pierParts.push(deckGeo);

    for (let px = 312; px <= 376; px += 8) {
      for (const pz of [-29.5, -18.5]) {
        const piling = new THREE.CylinderGeometry(0.28, 0.34, 7.5, 7);
        piling.translate(px, -1.2, pz);
        pierParts.push(piling);
      }
    }

    const pierMesh = new THREE.Mesh(mergeSimpleBufferGeometries(pierParts), woodMat);
    for (const g of pierParts) g.dispose();
    pierMesh.receiveShadow = true;
    pierGroup.add(pierMesh);

    // Pier entrance neon sign
    const pierSign = createNeonSignMesh({
      title: 'VICE STAR',
      subtitle: 'OCEAN PIER',
      primaryHex: '#ff2e97',
      secondaryHex: '#00f0ff',
      width: 6.2,
      height: 2.0,
    });
    pierSign.position.set(312, 6.2, -24);
    pierSign.rotation.y = Math.PI * 0.5;
    pierGroup.add(pierSign);

    // Rotating Ferris Wheel ("VICE STAR") centered at (x: 344, y: 17.5, z: -24)
    const wheelX = 344;
    const wheelY = 17.5;
    const wheelZ = -24;
    const radius = 13.5;

    const supportParts: THREE.BufferGeometry[] = [];
    for (const sz of [wheelZ - 2.6, wheelZ + 2.6]) {
      const legF = new THREE.CylinderGeometry(0.26, 0.36, 16.5, 8);
      legF.rotateZ(-0.28);
      legF.translate(wheelX - 2.2, 10.2, sz);
      supportParts.push(legF);

      const legB = new THREE.CylinderGeometry(0.26, 0.36, 16.5, 8);
      legB.rotateZ(0.28);
      legB.translate(wheelX + 2.2, 10.2, sz);
      supportParts.push(legB);
    }
    const supportMesh = new THREE.Mesh(
      mergeSimpleBufferGeometries(supportParts),
      new THREE.MeshStandardMaterial({ color: 0x263244, roughness: 0.4, metalness: 0.85 })
    );
    for (const g of supportParts) g.dispose();
    pierGroup.add(supportMesh);

    // Wheel Rotor (merged neon torus rims + spokes = 1 draw call!)
    this.wheelRotor.position.set(wheelX, wheelY, wheelZ);
    const rimParts: THREE.BufferGeometry[] = [];
    for (const rz of [-1.4, 1.4]) {
      const rim = new THREE.TorusGeometry(radius, 0.24, 8, 28);
      rim.translate(0, 0, rz);
      rimParts.push(rim);
    }
    const spokeCount = 12;
    for (let i = 0; i < spokeCount; i++) {
      const ang = (i / spokeCount) * Math.PI * 2;
      const spoke = new THREE.CylinderGeometry(0.08, 0.08, radius * 2, 6);
      spoke.rotateZ(ang);
      rimParts.push(spoke);
    }
    const rotorMesh = new THREE.Mesh(
      mergeSimpleBufferGeometries(rimParts),
      new THREE.MeshStandardMaterial({
        color: 0xff2e97,
        emissive: 0x00f0ff,
        emissiveIntensity: 2.1,
        roughness: 0.25,
      })
    );
    for (const g of rimParts) g.dispose();
    this.wheelRotor.add(rotorMesh);

    // 12 Gondola cabins batched into 1 InstancedMesh draw call (counter-rotated upright in update())
    this.wheelRotor.add(this.gondolaInstanced);

    pierGroup.add(this.wheelRotor);
    this.rootGroup.add(pierGroup);
  }

  /** Registers static Rapier wedge colliders for all 5 Stunt Jump ramps. */
  registerStuntJumpColliders(physics: IPhysicsSystem): void {
    const unitGeo = buildWedgeBufferGeometry(1, 1, 1);
    const unitPos = unitGeo.getAttribute('position');
    const unitIdx = unitGeo.index;
    if (!unitPos || !unitIdx) {
      unitGeo.dispose();
      return;
    }

    const q = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const v = new THREE.Vector3();

    for (const jump of STUNT_JUMPS) {
      euler.set(0, jump.yawRad, 0);
      q.setFromEuler(euler);

      const verts = new Float32Array(unitPos.count * 3);
      for (let i = 0; i < unitPos.count; i++) {
        v.set(
          unitPos.getX(i) * jump.width,
          unitPos.getY(i) * jump.height,
          unitPos.getZ(i) * jump.length
        );
        v.applyQuaternion(q);
        verts[i * 3] = v.x + jump.position.x;
        verts[i * 3 + 1] = v.y + jump.position.y;
        verts[i * 3 + 2] = v.z + jump.position.z;
      }

      const indices = new Uint32Array(unitIdx.count);
      for (let i = 0; i < unitIdx.count; i++) {
        indices[i] = unitIdx.getX(i);
      }

      physics.registerStaticChunkCollider(`stunt_ramp_${jump.id}`, verts, indices, 'asphalt');
    }

    unitGeo.dispose();
  }

  /** Hides collected Vice Flamingos via zero-scale without altering InstancedMesh.count (WebGPU safe). */
  setCollectedFlamingos(ids: ReadonlySet<string>): void {
    this.collectedFlamingos.clear();
    for (const id of ids) {
      this.collectedFlamingos.add(id);
    }
    this.updateFlamingoMatrices();
  }

  /** Displays or hides the glowing Street Race checkpoint ring & directional arrow. */
  setRaceCheckpoint(currentPos: Vec3 | null, nextPos: Vec3 | null): void {
    this.raceCheckpointPos = currentPos;
    if (!currentPos) {
      this.raceRingMesh.visible = false;
      this.raceColumnMesh.visible = false;
      this.raceArrowMesh.visible = false;
      return;
    }

    this.raceRingMesh.visible = true;
    this.raceColumnMesh.visible = true;
    this.raceArrowMesh.visible = true;

    this.raceRingMesh.position.set(currentPos.x, currentPos.y + 0.35, currentPos.z);
    this.raceColumnMesh.position.set(currentPos.x, currentPos.y + 4.5, currentPos.z);
    this.raceArrowMesh.position.set(currentPos.x, currentPos.y + 5.2, currentPos.z);

    if (nextPos) {
      const dx = nextPos.x - currentPos.x;
      const dz = nextPos.z - currentPos.z;
      const yaw = Math.atan2(dx, dz);
      // ConeGeometry points +Y by default; rotate X by +PI/2 so tip points toward +Z, then rotate Y
      this.raceArrowMesh.rotation.set(Math.PI * 0.5, yaw, 0, 'YXZ');
    } else {
      // Final finish checkpoint: point straight down
      this.raceArrowMesh.rotation.set(Math.PI, 0, 0);
    }
  }

  private updateFlamingoMatrices(): void {
    for (let i = 0; i < COLLECTIBLES.length; i++) {
      const item = COLLECTIBLES[i];
      if (!item) continue;
      if (this.collectedFlamingos.has(item.id)) {
        this.dummy.position.set(item.position.x, item.position.y, item.position.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(0, 0, 0);
      } else {
        const bob = Math.sin(this.elapsedTime * 2.4 + i * 0.9) * 0.16;
        this.dummy.position.set(item.position.x, item.position.y + bob, item.position.z);
        this.dummy.rotation.set(0, this.elapsedTime * 1.4 + i * 0.7, 0);
        this.dummy.scale.set(1.15, 1.15, 1.15);
      }
      this.dummy.updateMatrix();
      this.flamingoInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.flamingoInstanced.instanceMatrix.needsUpdate = true;
  }

  update(frameDt: number): void {
    this.elapsedTime += frameDt;

    // 1. Rotate Vice Star Ferris Wheel & counter-rotate gondolas to stay upright
    const wheelAngle = this.elapsedTime * 0.22;
    this.wheelRotor.rotation.z = wheelAngle;
    for (let i = 0; i < this.spokeCount; i++) {
      const ang = (i / this.spokeCount) * Math.PI * 2;
      this.dummy.position.set(
        Math.cos(ang) * this.wheelRadius,
        Math.sin(ang) * this.wheelRadius,
        0
      );
      this.dummy.rotation.set(0, 0, -wheelAngle);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.gondolaInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.gondolaInstanced.instanceMatrix.needsUpdate = true;

    // 2. Cruise Offshore Ocean Yachts
    for (let i = 0; i < this.boatTracks.length; i++) {
      const b = this.boatTracks[i];
      if (!b) continue;
      const z = b.baseZ + Math.sin(this.elapsedTime * (b.speedMs / b.rangeZ) + b.phase) * b.rangeZ;
      const dir = Math.cos(this.elapsedTime * (b.speedMs / b.rangeZ) + b.phase) >= 0 ? 0 : Math.PI;
      const bobY = Math.sin(this.elapsedTime * 1.6 + b.phase) * 0.22;
      this.dummy.position.set(b.baseX, bobY, z);
      this.dummy.rotation.set(0, dir, Math.sin(this.elapsedTime * 1.2 + b.phase) * 0.04);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.yachtInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.yachtInstanced.instanceMatrix.needsUpdate = true;

    // 3. Circle Seagulls above Ocean Beach
    for (let i = 0; i < this.gullTracks.length; i++) {
      const g = this.gullTracks[i];
      if (!g) continue;
      const ang = this.elapsedTime * g.angularSpeed + g.phase;
      const x = g.centerX + Math.cos(ang) * g.radius;
      const z = g.centerZ + Math.sin(ang) * g.radius;
      const y = g.centerY + Math.sin(this.elapsedTime * 2.2 + g.phase) * 1.1;
      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(0, -ang, 0.18);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.seagullInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.seagullInstanced.instanceMatrix.needsUpdate = true;

    // 4. Bob/Spin uncollected Vice Flamingos + pulse active race checkpoint
    this.updateFlamingoMatrices();
    if (this.raceCheckpointPos) {
      this.raceArrowMesh.position.y =
        this.raceCheckpointPos.y + 5.2 + Math.sin(this.elapsedTime * 3.5) * 0.4;
      const pulse = 1 + Math.sin(this.elapsedTime * 4.0) * 0.04;
      this.raceRingMesh.scale.set(pulse, pulse, 1);
    }
  }

  dispose(): void {
    this.rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.gondolaInstanced.dispose();
    this.umbrellaInstanced.dispose();
    this.loungerInstanced.dispose();
    this.yachtInstanced.dispose();
    this.seagullInstanced.dispose();
    this.rampBodyInstanced.dispose();
    this.rampNeonInstanced.dispose();
    this.cafeUmbrellaInstanced.dispose();
    this.cafeTableInstanced.dispose();
    this.streetFurnitureInstanced.dispose();
    this.flamingoInstanced.dispose();
    this.downtownPalmTrunkInstanced.dispose();
    this.downtownPalmCanopyInstanced.dispose();
    this.downtownPlanterInstanced.dispose();
    this.rootGroup.clear();
  }
}
