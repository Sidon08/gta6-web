/**
 * Vice City Landmarks, Coastal Life & 5 Neon Stunt Jump Ramps:
 * - Ocean Beach Pier & Rotating Neon "VICE STAR" Ferris Wheel (x: 332..378, z: -24)
 * - Instanced Beach Umbrellas & Loungers, Offshore Cruising Yachts, Circling Seagulls
 * - 5 Neon Stunt Jump Ramps with static wedge colliders for Rapier3D physics
 */

import * as THREE from 'three';
import type { IPhysicsSystem, Vec3 } from '../core/contracts/index.js';
import { createNeonSignMesh, mergeSimpleBufferGeometries } from './procedural-buildings.js';
import { createSeededRng, ProceduralMaterialPalette } from './procedural-textures.js';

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

    this.rootGroup.add(
      this.umbrellaInstanced,
      this.loungerInstanced,
      this.yachtInstanced,
      this.seagullInstanced,
      this.rampBodyInstanced,
      this.rampNeonInstanced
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
    this.rootGroup.clear();
  }
}
