/**
 * Procedural-First 3D Mesh Factories for Vehicles (Sports, Muscle, Police, Helicopter),
 * Weapons (all 8 WeaponId variants), and Articulated Characters (Lucia, Jason, Pedestrians, Police).
 */

import * as THREE from 'three';
import type {
  IProceduralAssetFactory,
  ProtagonistId,
  VehicleClass,
  VehicleDamageState,
  VehiclePartId,
  WeaponId,
} from '../core/contracts/index.js';
import { mergeSimpleBufferGeometries } from './procedural-buildings.js';
import {
  createGroundContactShadowTexture,
  createLicensePlateTexture,
  createSeededRng,
  generateProceduralPBRTextures,
} from './procedural-textures.js';

export type CharacterArchetype = ProtagonistId | 'pedestrian' | 'police_officer';

const VEHICLE_BODY_COLORS: Record<VehicleClass, number> = {
  supercar: 0xff1e78,
  muscle: 0xff7700,
  sports_classic: 0x00d9e8,
  sedan: 0xd8dfe6,
  suv: 0x2a323b,
  police_cruiser: 0x11161f,
  police_interceptor: 0x0e1420,
  helicopter: 0x1a2639,
};

/** Builds a beveled ExtrudeGeometry side-profile body shell oriented with +Z forward. */
function createExtrudedBodyShell(
  vehicleClass: VehicleClass,
  bodyWidth: number,
  bodyHeight: number,
  bodyLen: number
): THREE.BufferGeometry {
  const halfL = bodyLen * 0.47;
  const baseH = 0.28;
  const beltH = baseH + bodyHeight * 0.72;
  const noseH =
    vehicleClass === 'supercar' || vehicleClass === 'sports_classic' ? beltH - 0.14 : beltH - 0.04;
  const tailH = vehicleClass === 'suv' ? beltH + 0.48 : beltH + 0.04;
  const roofH =
    vehicleClass === 'suv'
      ? beltH + 0.58
      : vehicleClass === 'supercar'
        ? beltH + 0.36
        : beltH + 0.46;

  // Profile drawn in (z_forward, y_up) — after rotateY(-PI/2), X becomes +Z forward
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, baseH);
  shape.lineTo(halfL, baseH);
  shape.lineTo(halfL, noseH);
  shape.lineTo(halfL * 0.46, beltH);
  shape.lineTo(halfL * 0.14, roofH);
  shape.lineTo(-halfL * 0.48, roofH);
  shape.lineTo(-halfL * 0.88, tailH);
  shape.lineTo(-halfL, beltH * 0.92);
  shape.closePath();

  const depth = bodyWidth * 0.84;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.055,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

export interface ProceduralVehicleMeshOptions {
  readonly mergeBodyForTraffic?: boolean;
}

export interface ProceduralCharacterMeshOptions {
  readonly compactForCrowd?: boolean;
}

let cachedContactShadowMat: THREE.MeshBasicMaterial | null = null;
let cachedLicensePlateMat: THREE.MeshStandardMaterial | null = null;
let cachedFlakeNormalMap: THREE.Texture | null = null;

function getContactShadowMaterial(): THREE.MeshBasicMaterial {
  if (!cachedContactShadowMat) {
    cachedContactShadowMat = new THREE.MeshBasicMaterial({
      map: createGroundContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  }
  return cachedContactShadowMat;
}

function getLicensePlateMaterial(): THREE.MeshStandardMaterial {
  if (!cachedLicensePlateMat) {
    cachedLicensePlateMat = new THREE.MeshStandardMaterial({
      map: createLicensePlateTexture('VICE 06'),
      roughness: 0.35,
      metalness: 0.15,
    });
  }
  return cachedLicensePlateMat;
}

function getCarFlakeNormalMap(): THREE.Texture {
  if (!cachedFlakeNormalMap) {
    cachedFlakeNormalMap = generateProceduralPBRTextures('vehicle_paint', 404, 128).normalMap;
  }
  return cachedFlakeNormalMap;
}

/** Merges multiple geometries into a single vertex-colored BufferGeometry (1 draw call). */
function mergeColoredBufferGeometries(
  parts: readonly { readonly geo: THREE.BufferGeometry; readonly colorHex: number }[]
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const part of parts) {
    const pos = part.geo.getAttribute('position');
    totalVerts += pos.count;
    totalIndices += part.geo.index ? part.geo.index.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  const tmpColor = new THREE.Color();

  for (const part of parts) {
    const g = part.geo;
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    tmpColor.setHex(part.colorHex);

    for (let i = 0; i < pos.count; i++) {
      const vo3 = (vOffset + i) * 3;
      const vo2 = (vOffset + i) * 2;
      positions[vo3] = pos.getX(i);
      positions[vo3 + 1] = pos.getY(i);
      positions[vo3 + 2] = pos.getZ(i);
      colors[vo3] = tmpColor.r;
      colors[vo3 + 1] = tmpColor.g;
      colors[vo3 + 2] = tmpColor.b;
      if (norm) {
        normals[vo3] = norm.getX(i);
        normals[vo3 + 1] = norm.getY(i);
        normals[vo3 + 2] = norm.getZ(i);
      }
      if (uv) {
        uvs[vo2] = uv.getX(i);
        uvs[vo2 + 1] = uv.getY(i);
      }
    }

    if (g.index) {
      for (let i = 0; i < g.index.count; i++) {
        indices[iOffset + i] = g.index.getX(i) + vOffset;
      }
      iOffset += g.index.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }

    vOffset += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/** Builds a detailed procedural Three.js vehicle mesh with beveled ExtrudeGeometry body, 5-spoke wheels, headlights/taillights, and detachable parts. */
export function createProceduralVehicleMesh(
  vehicleClass: VehicleClass,
  seed = 1,
  options: ProceduralVehicleMeshOptions = {}
): THREE.Group {
  const rng = createSeededRng(seed);
  const group = new THREE.Group();
  group.name = `vehicle_${vehicleClass}_${seed}`;

  if (vehicleClass === 'helicopter') {
    return buildHelicopterMesh(group);
  }

  const mergeTraffic = options.mergeBodyForTraffic === true;
  const isPolice = vehicleClass === 'police_cruiser' || vehicleClass === 'police_interceptor';
  const isSuv = vehicleClass === 'suv';
  const isMuscle = vehicleClass === 'muscle';
  const isSupercar = vehicleClass === 'supercar' || vehicleClass === 'sports_classic';

  const bodyLen = isSuv ? 4.8 : isMuscle ? 4.65 : 4.45;
  const bodyWidth = isSupercar ? 2.02 : 1.92;
  const bodyHeight = isSuv ? 0.88 : isSupercar ? 0.58 : 0.7;

  const paintPalette = [0xff1e78, 0x00e5ff, 0xffaa00, 0x8a2be2, 0xf2f4f8, 0x20d68c];
  const color = isPolice
    ? VEHICLE_BODY_COLORS[vehicleClass]
    : (paintPalette[Math.floor(rng() * paintPalette.length)] ?? VEHICLE_BODY_COLORS[vehicleClass]);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    metalness: 0.65,
    roughness: 0.22,
    normalMap: getCarFlakeNormalMap(),
    normalScale: new THREE.Vector2(0.14, 0.14),
    emissive: new THREE.Color(color).multiplyScalar(0.08),
  });
  group.userData.paintMaterial = paintMat;

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x181a1e,
    roughness: 0.65,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x152536,
    roughness: 0.08,
    metalness: 0.9,
    transparent: true,
    opacity: 0.78,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6eef6,
    roughness: 0.14,
    metalness: 0.94,
  });

  const cabinLen = isSuv ? bodyLen * 0.54 : bodyLen * 0.4;
  const cabinHeight = isSuv ? 0.56 : 0.4;
  const cabinY = 0.66 + bodyHeight * 0.45 + cabinHeight * 0.36;

  const shellGeo = createExtrudedBodyShell(vehicleClass, bodyWidth, bodyHeight, bodyLen);
  const hoodGeo = new THREE.BoxGeometry(bodyWidth * 0.84, bodyHeight * 0.16, bodyLen * 0.32);
  hoodGeo.rotateX(0.095);
  hoodGeo.translate(0, 0.64 + bodyHeight * 0.4, bodyLen * 0.28);

  const trunkGeo = new THREE.BoxGeometry(bodyWidth * 0.84, bodyHeight * 0.16, bodyLen * 0.22);
  trunkGeo.rotateX(-0.05);
  trunkGeo.translate(0, 0.64 + bodyHeight * 0.42, -bodyLen * 0.34);

  const doorFlGeo = new THREE.BoxGeometry(0.08, bodyHeight * 0.72, bodyLen * 0.36);
  doorFlGeo.translate(-bodyWidth * 0.48, 0.64, 0.02);

  const doorFrGeo = new THREE.BoxGeometry(0.08, bodyHeight * 0.72, bodyLen * 0.36);
  doorFrGeo.translate(bodyWidth * 0.48, 0.64, 0.02);

  const trimParts: THREE.BufferGeometry[] = [];
  for (const ax of [-bodyWidth * 0.48, bodyWidth * 0.48]) {
    for (const az of [bodyLen * 0.32, -bodyLen * 0.32]) {
      const arch = new THREE.BoxGeometry(0.14, 0.24, 0.86);
      arch.translate(ax, 0.6, az);
      trimParts.push(arch);
    }
    const mirror = new THREE.BoxGeometry(0.16, 0.09, 0.13);
    mirror.translate(ax * 1.09, 0.76 + bodyHeight * 0.45, bodyLen * 0.12);
    trimParts.push(mirror);
  }
  // Rear lower aerodynamic diffuser
  const diffuser = new THREE.BoxGeometry(bodyWidth * 0.78, 0.14, 0.18);
  diffuser.translate(0, 0.3, -bodyLen * 0.48);
  trimParts.push(diffuser);
  if (isSupercar) {
    for (const px of [-bodyWidth * 0.28, bodyWidth * 0.28]) {
      const pylon = new THREE.BoxGeometry(0.06, 0.22, 0.16);
      pylon.translate(px, 0.66 + bodyHeight * 0.5 + 0.1, -bodyLen * 0.44);
      trimParts.push(pylon);
    }
  }
  if (isMuscle) {
    const louver = new THREE.BoxGeometry(bodyWidth * 0.72, 0.06, 0.68);
    louver.rotateX(0.32);
    louver.translate(0, cabinY + 0.12, -bodyLen * 0.28);
    trimParts.push(louver);
  }

  // Quad chrome exhausts
  const chromeParts: THREE.BufferGeometry[] = [];
  for (const ex of [-bodyWidth * 0.3, -bodyWidth * 0.2, bodyWidth * 0.2, bodyWidth * 0.3]) {
    const pipe = new THREE.CylinderGeometry(0.044, 0.044, 0.18, 8);
    pipe.rotateX(Math.PI * 0.5);
    pipe.translate(ex, 0.31, -bodyLen * 0.52);
    chromeParts.push(pipe);
  }
  if (isMuscle) {
    const scoop = new THREE.BoxGeometry(0.45, 0.2, 0.65);
    scoop.translate(0, 0.64 + bodyHeight * 0.52 + 0.08, bodyLen * 0.26);
    chromeParts.push(scoop);
  }

  const frontBumperGeo = new THREE.BoxGeometry(bodyWidth + 0.06, 0.22, 0.22);
  frontBumperGeo.translate(0, 0.4, bodyLen * 0.5);
  const rearBumperGeo = new THREE.BoxGeometry(bodyWidth + 0.06, 0.22, 0.22);
  rearBumperGeo.translate(0, 0.4, -bodyLen * 0.5);

  const cabinGeo = new THREE.BoxGeometry(bodyWidth * 0.82, cabinHeight, cabinLen * 0.72);
  cabinGeo.translate(0, cabinY, -0.22);
  const windshieldGeo = new THREE.BoxGeometry(bodyWidth * 0.78, cabinHeight * 1.12, 0.08);
  windshieldGeo.rotateX(-0.62);
  windshieldGeo.translate(0, cabinY - 0.02, -0.22 + cabinLen * 0.42);

  // Recessed LED DRL Headlight strips + full-width rear lightbar
  const hlLeftGeo = new THREE.BoxGeometry(0.42, 0.12, 0.08);
  hlLeftGeo.translate(-bodyWidth * 0.32, 0.64, bodyLen * 0.48);
  const hlRightGeo = new THREE.BoxGeometry(0.42, 0.12, 0.08);
  hlRightGeo.translate(bodyWidth * 0.32, 0.64, bodyLen * 0.48);
  const tailGeo = new THREE.BoxGeometry(bodyWidth * 0.88, 0.11, 0.08);
  tailGeo.translate(0, 0.66, -bodyLen * 0.485);

  if (mergeTraffic) {
    // AI Traffic mode: STRICT 4 draw calls total (merged clearcoat body+trim+glass, merged lights, merged 4-wheel mesh, ground contact shadow)
    const coloredBodyEntries: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [
      { geo: shellGeo, colorHex: color },
      { geo: hoodGeo, colorHex: color },
      { geo: trunkGeo, colorHex: color },
      { geo: doorFlGeo, colorHex: isPolice ? 0xf4f6f9 : color },
      { geo: doorFrGeo, colorHex: isPolice ? 0xf4f6f9 : color },
      { geo: frontBumperGeo, colorHex: 0x181a1e },
      { geo: rearBumperGeo, colorHex: 0x181a1e },
      { geo: cabinGeo, colorHex: 0x152536 },
      { geo: windshieldGeo, colorHex: 0x152536 },
    ];
    if (isSupercar) {
      const spoilerGeo = new THREE.BoxGeometry(bodyWidth * 0.94, 0.07, 0.34);
      spoilerGeo.translate(0, 0.66 + bodyHeight * 0.5 + 0.22, -bodyLen * 0.45);
      coloredBodyEntries.push({ geo: spoilerGeo, colorHex: color });
    }
    for (const g of trimParts) coloredBodyEntries.push({ geo: g, colorHex: 0x181a1e });
    for (const g of chromeParts) coloredBodyEntries.push({ geo: g, colorHex: 0xdce4ee });

    const bodyMesh = new THREE.Mesh(
      mergeColoredBufferGeometries(coloredBodyEntries),
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        metalness: 0.55,
        roughness: 0.26,
      })
    );
    bodyMesh.name = 'body_shell';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);
    for (const e of coloredBodyEntries) e.geo.dispose();

    const lightsMesh = new THREE.Mesh(
      mergeColoredBufferGeometries([
        { geo: hlLeftGeo, colorHex: 0xffffff },
        { geo: hlRightGeo, colorHex: 0xffffff },
        { geo: tailGeo, colorHex: 0xff1122 },
      ]),
      new THREE.MeshBasicMaterial({ vertexColors: true })
    );
    hlLeftGeo.dispose();
    hlRightGeo.dispose();
    tailGeo.dispose();
    group.add(lightsMesh);
  } else {
    // Hero / Player / Stolen vehicle mode: keeps all detachable parts + Leonida plates + separate lights
    const paintStaticParts: THREE.BufferGeometry[] = [shellGeo];
    if (isSupercar) {
      const spoilerGeo = new THREE.BoxGeometry(bodyWidth * 0.94, 0.07, 0.34);
      spoilerGeo.translate(0, 0.66 + bodyHeight * 0.5 + 0.22, -bodyLen * 0.45);
      paintStaticParts.push(spoilerGeo);
    }
    const bodyShell = new THREE.Mesh(mergeSimpleBufferGeometries(paintStaticParts), paintMat);
    for (const g of paintStaticParts) g.dispose();
    bodyShell.name = 'body_shell';
    bodyShell.castShadow = true;
    bodyShell.receiveShadow = true;
    group.add(bodyShell);

    const hood = new THREE.Mesh(hoodGeo, paintMat);
    hood.name = 'hood';
    hood.castShadow = true;
    group.add(hood);

    const trunk = new THREE.Mesh(trunkGeo, paintMat);
    trunk.name = 'trunk';
    group.add(trunk);

    const doorColor = isPolice
      ? new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.24, metalness: 0.35 })
      : paintMat;
    const doorFl = new THREE.Mesh(doorFlGeo, doorColor);
    doorFl.name = 'door_fl';
    group.add(doorFl);

    const doorFr = new THREE.Mesh(doorFrGeo, doorColor);
    doorFr.name = 'door_fr';
    group.add(doorFr);

    const mergedTrim = new THREE.Mesh(mergeSimpleBufferGeometries(trimParts), trimMat);
    for (const g of trimParts) g.dispose();
    group.add(mergedTrim);

    const cabin = new THREE.Mesh(cabinGeo, glassMat);
    group.add(cabin);

    const windshield = new THREE.Mesh(windshieldGeo, glassMat);
    windshield.name = 'windshield';
    group.add(windshield);

    const frontBumper = new THREE.Mesh(frontBumperGeo, trimMat);
    frontBumper.name = 'bumper_front';
    group.add(frontBumper);

    const rearBumper = new THREE.Mesh(rearBumperGeo, trimMat);
    rearBumper.name = 'bumper_rear';
    group.add(rearBumper);

    const exhaustMesh = new THREE.Mesh(mergeSimpleBufferGeometries(chromeParts), chromeMat);
    for (const g of chromeParts) g.dispose();
    group.add(exhaustMesh);

    // LEONIDA — VICE front & rear license plates merged into 1 plate mesh
    const rearPlateGeo = new THREE.PlaneGeometry(0.46, 0.22);
    rearPlateGeo.rotateY(Math.PI);
    rearPlateGeo.translate(0, 0.5, -bodyLen * 0.515);
    const frontPlateGeo = new THREE.PlaneGeometry(0.46, 0.22);
    frontPlateGeo.translate(0, 0.48, bodyLen * 0.515);
    const platesMesh = new THREE.Mesh(
      mergeSimpleBufferGeometries([rearPlateGeo, frontPlateGeo]),
      getLicensePlateMaterial()
    );
    rearPlateGeo.dispose();
    frontPlateGeo.dispose();
    group.add(platesMesh);

    const hlLeft = new THREE.Mesh(
      hlLeftGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.5 })
    );
    hlLeft.name = 'headlight_l';
    group.add(hlLeft);

    const hlRight = new THREE.Mesh(
      hlRightGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.5 })
    );
    hlRight.name = 'headlight_r';
    group.add(hlRight);

    const taillights = new THREE.Mesh(
      tailGeo,
      new THREE.MeshStandardMaterial({ color: 0xff1122, emissive: 0xff1122, emissiveIntensity: 1.8 })
    );
    taillights.name = 'taillights';
    group.add(taillights);
  }

  // Police roof lightbar (Red / Blue)
  if (isPolice) {
    const barY = cabinY + cabinHeight * 0.56;
    const redPod = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.14, 0.24),
      new THREE.MeshStandardMaterial({ color: 0xff1133, emissive: 0xff1133, emissiveIntensity: 2.8 })
    );
    redPod.name = 'siren_red';
    redPod.position.set(-0.32, barY, -0.15);
    group.add(redPod);

    const bluePod = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.14, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x0088ff, emissive: 0x0088ff, emissiveIntensity: 2.8 })
    );
    bluePod.name = 'siren_blue';
    bluePod.position.set(0.32, barY, -0.15);
    group.add(bluePod);
  }

  // 4 Distinct Merged 1-Draw-Call Wheel Meshes (wheel_0..wheel_3: tire + 5-spoke alloy + caliper)
  const wheelRadius = isSuv ? 0.42 : 0.36;
  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.28, 14);
  tireGeo.rotateZ(Math.PI * 0.5);

  const hubGeo = new THREE.CylinderGeometry(wheelRadius * 0.56, wheelRadius * 0.56, 0.29, 10);
  hubGeo.rotateZ(Math.PI * 0.5);

  const caliperGeo = new THREE.BoxGeometry(0.24, wheelRadius * 0.36, wheelRadius * 0.42);
  caliperGeo.translate(0, 0.04, -wheelRadius * 0.18);

  const wheelColorParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [
    { geo: tireGeo, colorHex: 0x16181c },
    { geo: hubGeo, colorHex: 0xdce4ee },
    { geo: caliperGeo, colorHex: 0xff2244 },
  ];
  for (let s = 0; s < 5; s++) {
    const ang = (s / 5) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.32, wheelRadius * 0.92, 0.055);
    spoke.rotateX(ang);
    wheelColorParts.push({ geo: spoke, colorHex: 0xdce4ee });
  }
  const mergedWheelGeo = mergeColoredBufferGeometries(wheelColorParts);
  for (const part of wheelColorParts) part.geo.dispose();
  const wheelMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.45,
    metalness: 0.5,
  });

  const wheelOffsets: readonly [number, number][] = [
    [-bodyWidth * 0.48, bodyLen * 0.32],
    [bodyWidth * 0.48, bodyLen * 0.32],
    [-bodyWidth * 0.48, -bodyLen * 0.32],
    [bodyWidth * 0.48, -bodyLen * 0.32],
  ];

  if (mergeTraffic) {
    // Merge all 4 wheels into 1 draw call for AI traffic vehicles
    const allWheelsGeos: THREE.BufferGeometry[] = [];
    for (const [wx, wz] of wheelOffsets) {
      const wg = mergedWheelGeo.clone();
      wg.translate(wx, wheelRadius, wz);
      allWheelsGeos.push(wg);
    }
    const combinedGeo = mergeSimpleBufferGeometries(allWheelsGeos);
    const totalVerts = combinedGeo.getAttribute('position').count;
    const colorArr = new Float32Array(totalVerts * 3);
    const srcColor = mergedWheelGeo.getAttribute('color');
    const perWheelVerts = mergedWheelGeo.getAttribute('position').count;
    if (srcColor) {
      for (let w = 0; w < 4; w++) {
        for (let v = 0; v < perWheelVerts; v++) {
          const dstIdx = (w * perWheelVerts + v) * 3;
          colorArr[dstIdx] = srcColor.getX(v);
          colorArr[dstIdx + 1] = srcColor.getY(v);
          colorArr[dstIdx + 2] = srcColor.getZ(v);
        }
      }
    }
    combinedGeo.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));
    const fourWheelMesh = new THREE.Mesh(combinedGeo, wheelMat);
    for (const wg of allWheelsGeos) wg.dispose();
    mergedWheelGeo.dispose();
    group.add(fourWheelMesh);
    group.userData.wheels = [];
  } else {
    const wheelMeshes: THREE.Object3D[] = [];
    for (let i = 0; i < wheelOffsets.length; i++) {
      const offset = wheelOffsets[i];
      if (!offset) continue;
      const [wx, wz] = offset;
      const wheelMesh = new THREE.Mesh(mergedWheelGeo, wheelMat);
      wheelMesh.name = `wheel_${i}`;
      wheelMesh.position.set(wx, wheelRadius, wz);
      wheelMesh.castShadow = true;
      group.add(wheelMesh);
      wheelMeshes.push(wheelMesh);
    }
    group.userData.wheels = wheelMeshes;
  }

  // Soft radial ground contact shadow decal (1 draw call)
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(bodyWidth * 1.38, bodyLen * 1.18),
    getContactShadowMaterial()
  );
  shadowPlane.name = 'contact_shadow';
  shadowPlane.rotation.x = -Math.PI * 0.5;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  return group;
}

function buildHelicopterMesh(group: THREE.Group): THREE.Group {
  const bodyMat = new THREE.MeshStandardMaterial({
    color: VEHICLE_BODY_COLORS.helicopter,
    roughness: 0.28,
    metalness: 0.5,
    emissive: new THREE.Color(VEHICLE_BODY_COLORS.helicopter).multiplyScalar(0.14),
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1a3852,
    roughness: 0.1,
    metalness: 0.9,
    transparent: true,
    opacity: 0.75,
  });

  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.8, 5.2), bodyMat);
  fuselage.position.y = 1.6;
  group.add(fuselage);

  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), glassMat);
  cockpit.position.set(0, 1.5, 2.2);
  group.add(cockpit);

  const tailBoom = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 5.2), bodyMat);
  tailBoom.position.set(0, 1.8, -4.8);
  group.add(tailBoom);

  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.5 });

  // Main overhead rotor group
  const rotorMain = new THREE.Group();
  rotorMain.name = 'rotor_main';
  rotorMain.position.set(0, 2.9, 0);
  const bladeA = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.06, 0.35), rotorMat);
  const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.06, 10.5), rotorMat);
  rotorMain.add(bladeA, bladeB);
  group.add(rotorMain);

  // Tail rotor group
  const rotorTail = new THREE.Group();
  rotorTail.name = 'rotor_tail';
  rotorTail.position.set(0.32, 1.85, -7.2);
  const tailBladeA = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.8, 0.16), rotorMat);
  const tailBladeB = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 1.8), rotorMat);
  rotorTail.add(tailBladeA, tailBladeB);
  group.add(rotorTail);

  const spotlight = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef8ff, emissiveIntensity: 3.0 })
  );
  spotlight.position.set(0, 0.7, 2.5);
  group.add(spotlight);

  // Semi-transparent aerial searchlight beam cone
  const coneGeo = new THREE.ConeGeometry(4.2, 22, 16, 1, true);
  coneGeo.translate(0, -11, 0);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const searchlightCone = new THREE.Mesh(coneGeo, coneMat);
  searchlightCone.name = 'searchlight_cone';
  searchlightCone.position.set(0, 0.65, 2.5);
  group.add(searchlightCone);

  return group;
}

/** Builds a procedural 3D weapon mesh for any of the 8 WeaponId slots. */
export function createProceduralWeaponMesh(weaponId: WeaponId): THREE.Group {
  const group = new THREE.Group();
  group.name = `weapon_${weaponId}`;

  if (weaponId === 'unarmed') {
    return group;
  }

  const gunmetal = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.35, metalness: 0.85 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.75, metalness: 0.15 });

  switch (weaponId) {
    case 'pistol_vice9': {
      const slide = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.22), gunmetal);
      slide.position.set(0, 0.06, 0.04);
      group.add(slide);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.05), polymer);
      grip.position.set(0, 0, -0.04);
      grip.rotation.x = 0.2;
      group.add(grip);
      break;
    }
    case 'smg_mp5': {
      const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.38), gunmetal);
      receiver.position.set(0, 0.06, 0.05);
      group.add(receiver);
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.045), polymer);
      mag.position.set(0, -0.04, 0.08);
      mag.rotation.x = -0.15;
      group.add(mag);
      break;
    }
    case 'shotgun_pump': {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.65, 8), gunmetal);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(0, 0.07, 0.2);
      group.add(barrel);
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.08, 0.34), polymer);
      stock.position.set(0, 0.04, -0.14);
      group.add(stock);
      break;
    }
    case 'rifle_carbine':
    case 'sniper_bolt': {
      const len = weaponId === 'sniper_bolt' ? 0.92 : 0.62;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.08, len), gunmetal);
      body.position.set(0, 0.06, 0.14);
      group.add(body);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, len * 0.6, 8), gunmetal);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(0, 0.07, 0.14 + len * 0.6);
      group.add(barrel);
      if (weaponId === 'sniper_bolt') {
        const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 8), polymer);
        scope.rotation.x = Math.PI * 0.5;
        scope.position.set(0, 0.13, 0.1);
        group.add(scope);
      }
      break;
    }
    case 'bat_neon': {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.02, 0.85, 8), polymer);
      shaft.position.y = 0.42;
      group.add(shaft);
      const neonTip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.034, 0.42, 8),
        new THREE.MeshStandardMaterial({ color: 0xff2e97, emissive: 0xff2e97, emissiveIntensity: 2.5 })
      );
      neonTip.position.y = 0.64;
      group.add(neonTip);
      break;
    }
    case 'grenade_frag': {
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x3b4d36, roughness: 0.6, metalness: 0.3 })
      );
      group.add(body);
      break;
    }
  }

  return group;
}

/** Builds an articulated smooth-capsule Vice City character mesh (Lucia, Jason, Pedestrians, Police). */
export function createProceduralCharacterMesh(
  archetype: CharacterArchetype,
  seed = 1,
  options: ProceduralCharacterMeshOptions = {}
): THREE.Group {
  const rng = createSeededRng(seed);
  const group = new THREE.Group();
  group.name = `character_${archetype}_${seed}`;

  const compactForCrowd = options.compactForCrowd === true;
  const shirtColors = [0xff4f9a, 0x00d9e8, 0xf7f9fc, 0xffb347, 0x7b68ee, 0x2de09c];
  const shirtHex =
    archetype === 'lucia'
      ? 0xff6b5a
      : archetype === 'jason'
        ? 0xe8e2d4
        : archetype === 'police_officer'
          ? 0x1b2b44
          : (shirtColors[Math.floor(rng() * shirtColors.length)] ?? 0xffffff);

  const pantsHex =
    archetype === 'police_officer'
      ? 0x111926
      : archetype === 'lucia'
        ? 0x2c4268
        : archetype === 'jason'
          ? 0x4a453b
          : 0x334054;
  const skinHex = archetype === 'lucia' ? 0xd99b78 : archetype === 'jason' ? 0xe5b293 : 0xd69a76;
  const hairHex = archetype === 'lucia' ? 0x231614 : 0x3b2a1e;

  if (compactForCrowd) {
    // AI crowd / foot police: 2 draw calls total (1 merged vertex-colored body + 1 ground contact shadow)
    const parts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];

    for (const lx of [-0.11, 0.11]) {
      const legGeo = new THREE.CapsuleGeometry(0.078, 0.52, 3, 6);
      legGeo.translate(lx, 0.46, 0);
      parts.push({ geo: legGeo, colorHex: pantsHex });

      const shoeGeo = new THREE.CapsuleGeometry(0.068, 0.1, 3, 6);
      shoeGeo.rotateX(Math.PI * 0.5);
      shoeGeo.translate(lx, 0.06, 0.04);
      parts.push({ geo: shoeGeo, colorHex: 0xf0f4f8 });
    }

    const torsoGeo = new THREE.CapsuleGeometry(0.18, 0.3, 3, 8);
    torsoGeo.scale(1.08, 1.0, 0.72);
    torsoGeo.translate(0, 1.1, 0);
    parts.push({ geo: torsoGeo, colorHex: shirtHex });

    for (const ax of [-0.26, 0.26]) {
      const sleeveGeo = new THREE.CapsuleGeometry(0.064, 0.1, 3, 6);
      sleeveGeo.translate(ax, 1.24, 0);
      parts.push({ geo: sleeveGeo, colorHex: shirtHex });

      const armGeo = new THREE.CapsuleGeometry(0.052, 0.3, 3, 6);
      armGeo.translate(ax, 0.98, 0);
      parts.push({ geo: armGeo, colorHex: skinHex });
    }

    const headGeo = new THREE.SphereGeometry(0.142, 8, 6);
    headGeo.translate(0, 1.54, 0);
    parts.push({ geo: headGeo, colorHex: skinHex });

    if (archetype === 'police_officer') {
      const capGeo = new THREE.CylinderGeometry(0.15, 0.16, 0.1, 8);
      capGeo.translate(0, 1.65, 0);
      parts.push({ geo: capGeo, colorHex: shirtHex });
    } else {
      const hairGeo = new THREE.SphereGeometry(0.15, 8, 6);
      hairGeo.translate(0, 1.58, -0.02);
      parts.push({ geo: hairGeo, colorHex: hairHex });
    }

    const bodyMesh = new THREE.Mesh(
      mergeColoredBufferGeometries(parts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 })
    );
    bodyMesh.name = 'crowd_body';
    bodyMesh.castShadow = true;
    for (const p of parts) p.geo.dispose();
    group.add(bodyMesh);
    group.userData.isCompactCrowd = true;

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      getContactShadowMaterial()
    );
    shadowPlane.name = 'contact_shadow';
    shadowPlane.rotation.x = -Math.PI * 0.5;
    shadowPlane.position.y = 0.03;
    group.add(shadowPlane);

    return group;
  }

  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtHex,
    roughness: 0.58,
    emissive: new THREE.Color(shirtHex).multiplyScalar(0.08),
  });
  const jacketMat = new THREE.MeshStandardMaterial({
    color: archetype === 'jason' ? 0x1d2636 : archetype === 'lucia' ? 0x291a2e : 0x242a34,
    roughness: 0.66,
  });

  const charLimbMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.68,
  });

  // Smooth Capsule Legs pivoted at hip (y = 0.82) — merged 1 draw call per leg
  const legSpecs: readonly [string, number][] = [
    ['leg_l', -0.11],
    ['leg_r', 0.11],
  ];
  for (const [legName, lx] of legSpecs) {
    const legGeo = new THREE.CapsuleGeometry(0.078, 0.52, 4, 8);
    legGeo.translate(0, -0.36, 0);
    const shoeGeo = new THREE.CapsuleGeometry(0.068, 0.1, 4, 8);
    shoeGeo.rotateX(Math.PI * 0.5);
    shoeGeo.translate(0, -0.76, 0.04);

    const legMesh = new THREE.Mesh(
      mergeColoredBufferGeometries([
        { geo: legGeo, colorHex: pantsHex },
        { geo: shoeGeo, colorHex: 0xf0f4f8 },
      ]),
      charLimbMat
    );
    legGeo.dispose();
    shoeGeo.dispose();
    legMesh.name = legName;
    legMesh.position.set(lx, 0.82, 0);
    legMesh.castShadow = true;
    group.add(legMesh);
  }

  // Smooth Capsule Torso + Jacket Collar Accent
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.3, 4, 10), shirtMat);
  torso.scale.set(1.08, 1.0, 0.72);
  torso.position.set(0, 1.1, 0);
  torso.castShadow = true;
  group.add(torso);

  if (archetype === 'jason' || archetype === 'lucia') {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 6, 12), jacketMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.set(0, 1.36, 0);
    group.add(collar);
  }

  // Smooth Capsule Arms pivoted at shoulder (y = 1.34) — merged 1 draw call per arm + weapon_mount on arm_r
  const armSpecs: readonly [string, number][] = [
    ['arm_l', -0.26],
    ['arm_r', 0.26],
  ];
  for (const [armName, ax] of armSpecs) {
    const sleeveGeo = new THREE.CapsuleGeometry(0.064, 0.1, 4, 8);
    sleeveGeo.translate(0, -0.1, 0);
    const forearmGeo = new THREE.CapsuleGeometry(0.052, 0.28, 4, 8);
    forearmGeo.translate(0, -0.32, 0);
    const handGeo = new THREE.SphereGeometry(0.052, 8, 6);
    handGeo.translate(0, -0.5, 0);

    const armMesh = new THREE.Mesh(
      mergeColoredBufferGeometries([
        { geo: sleeveGeo, colorHex: shirtHex },
        { geo: forearmGeo, colorHex: skinHex },
        { geo: handGeo, colorHex: skinHex },
      ]),
      charLimbMat
    );
    sleeveGeo.dispose();
    forearmGeo.dispose();
    handGeo.dispose();
    armMesh.name = armName;
    armMesh.position.set(ax, 1.34, 0);
    armMesh.castShadow = true;

    if (armName === 'arm_r') {
      const weaponMount = new THREE.Group();
      weaponMount.name = 'weapon_mount';
      weaponMount.position.set(0, -0.5, 0.08);
      armMesh.add(weaponMount);
    }

    group.add(armMesh);
  }

  // Smooth Head & sculpted hair / ponytail / police cap + Vice City aviator sunglasses — merged 1 draw call
  const headParts: Array<{ geo: THREE.BufferGeometry; colorHex: number }> = [];
  const headGeo = new THREE.SphereGeometry(0.142, 12, 10);
  headGeo.translate(0, 1.54, 0);
  headParts.push({ geo: headGeo, colorHex: skinHex });

  if (archetype === 'police_officer') {
    const capGeo = new THREE.CylinderGeometry(0.15, 0.16, 0.1, 10);
    capGeo.translate(0, 1.65, 0);
    headParts.push({ geo: capGeo, colorHex: shirtHex });
  } else {
    const hairGeo = new THREE.SphereGeometry(0.152, 12, 10);
    hairGeo.translate(0, 1.58, -0.02);
    headParts.push({ geo: hairGeo, colorHex: hairHex });

    if (archetype === 'lucia') {
      const ponytailGeo = new THREE.CapsuleGeometry(0.055, 0.18, 4, 8);
      ponytailGeo.rotateX(0.45);
      ponytailGeo.translate(0, 1.48, -0.16);
      headParts.push({ geo: ponytailGeo, colorHex: hairHex });
    }

    const glassesGeo = new THREE.BoxGeometry(0.21, 0.05, 0.06);
    glassesGeo.translate(0, 1.55, 0.12);
    headParts.push({ geo: glassesGeo, colorHex: 0x0b0e14 });
  }

  const headMesh = new THREE.Mesh(mergeColoredBufferGeometries(headParts), charLimbMat);
  for (const part of headParts) part.geo.dispose();
  headMesh.castShadow = true;
  group.add(headMesh);

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.95),
    getContactShadowMaterial()
  );
  shadowPlane.name = 'contact_shadow';
  shadowPlane.rotation.x = -Math.PI * 0.5;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  return group;
}

const WEAPON_PROTOTYPE_CACHE = new Map<WeaponId, THREE.Group>();

/** Attaches a procedural 3D weapon mesh to a character's `weapon_mount` node (or clears when unarmed). */
export function attachWeaponToCharacter(charMesh: THREE.Object3D, weaponId: WeaponId): void {
  const mount = charMesh.getObjectByName('weapon_mount');
  if (!mount) return;
  if (mount.userData.equippedWeaponId === weaponId) return;

  mount.clear();
  mount.userData.equippedWeaponId = weaponId;
  if (weaponId === 'unarmed') return;

  let proto = WEAPON_PROTOTYPE_CACHE.get(weaponId);
  if (!proto) {
    proto = createProceduralWeaponMesh(weaponId);
    WEAPON_PROTOTYPE_CACHE.set(weaponId, proto);
  }
  const clone = proto.clone();
  clone.rotation.x = Math.PI * 0.35;
  mount.add(clone);
}

/**
 * Smoothly swings articulated character arms & legs proportional to ground speedMs
 * and resets cleanly to an idle stance when speedMs < 0.1.
 */
export function animateCharacterMesh(
  mesh: THREE.Object3D,
  speedMs: number,
  timeSec: number
): void {
  if (mesh.userData.isCompactCrowd === true) {
    const body = mesh.getObjectByName('crowd_body');
    if (!body) return;
    if (speedMs < 0.1) {
      body.position.y = 0;
      body.rotation.x = 0;
      body.rotation.z = 0;
      return;
    }
    const freq = Math.min(13.0, 5.5 + speedMs * 1.15);
    const phase = timeSec * freq;
    body.position.y = Math.abs(Math.sin(phase)) * 0.048;
    body.rotation.z = Math.sin(phase * 0.5) * 0.042;
    body.rotation.x = Math.min(0.08, speedMs * 0.015);
    return;
  }

  const armL = mesh.getObjectByName('arm_l');
  const armR = mesh.getObjectByName('arm_r');
  const legL = mesh.getObjectByName('leg_l');
  const legR = mesh.getObjectByName('leg_r');

  if (speedMs < 0.1) {
    if (armL) armL.rotation.x = 0;
    if (armR) armR.rotation.x = 0;
    if (legL) legL.rotation.x = 0;
    if (legR) legR.rotation.x = 0;
    return;
  }

  const freq = Math.min(13.0, 5.5 + speedMs * 1.15);
  const amp = Math.min(0.75, 0.18 + speedMs * 0.11);
  const swing = Math.sin(timeSec * freq) * amp;

  if (legL) legL.rotation.x = swing;
  if (legR) legR.rotation.x = -swing;
  if (armL) armL.rotation.x = -swing * 0.85;
  if (armR) armR.rotation.x = swing * 0.85;
}

const DETACHABLE_PART_NAMES: readonly VehiclePartId[] = [
  'hood',
  'trunk',
  'bumper_front',
  'bumper_rear',
  'door_fl',
  'door_fr',
  'windshield',
];

/**
 * Updates detachable vehicle panels, broken headlight states, and braking taillight glow
 * with zero allocations.
 */
export function applyVehicleDamageVisuals(
  mesh: THREE.Object3D,
  damage: VehicleDamageState,
  isBraking: boolean
): void {
  for (const partName of DETACHABLE_PART_NAMES) {
    const part = mesh.getObjectByName(partName);
    if (part) {
      part.visible = !damage.detachedParts.includes(partName);
    }
  }

  const hlLeft = mesh.getObjectByName('headlight_l');
  if (hlLeft instanceof THREE.Mesh && hlLeft.material instanceof THREE.MeshStandardMaterial) {
    hlLeft.material.emissiveIntensity = damage.headlightLeftBroken ? 0.05 : 2.5;
  }

  const hlRight = mesh.getObjectByName('headlight_r');
  if (hlRight instanceof THREE.Mesh && hlRight.material instanceof THREE.MeshStandardMaterial) {
    hlRight.material.emissiveIntensity = damage.headlightRightBroken ? 0.05 : 2.5;
  }

  const taillights = mesh.getObjectByName('taillights');
  if (
    taillights instanceof THREE.Mesh &&
    taillights.material instanceof THREE.MeshStandardMaterial
  ) {
    taillights.material.emissiveIntensity = isBraking ? 4.2 : 1.6;
  }
}

/** Resprays a procedural vehicle's metallic body paint color in-place (used by Pay'n'Spray). */
export function setVehiclePaintColor(mesh: THREE.Object3D, hexColor: number): void {
  const userPaint = mesh.userData.paintMaterial;
  if (userPaint instanceof THREE.MeshStandardMaterial) {
    userPaint.color.setHex(hexColor);
    userPaint.emissive.setHex(hexColor).multiplyScalar(0.12);
    return;
  }

  const paintPartNames = new Set(['body_shell', 'hood', 'trunk', 'door_fl', 'door_fr']);
  mesh.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh &&
      paintPartNames.has(obj.name) &&
      obj.material instanceof THREE.MeshStandardMaterial
    ) {
      obj.material.color.setHex(hexColor);
      obj.material.emissive.setHex(hexColor).multiplyScalar(0.12);
    }
  });
}

export class ProceduralVehicleFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly vehicleClass: VehicleClass;

  constructor(factoryId: string, vehicleClass: VehicleClass) {
    this.factoryId = factoryId;
    this.vehicleClass = vehicleClass;
  }

  createProcedural(seed: number): THREE.Group {
    return createProceduralVehicleMesh(this.vehicleClass, seed);
  }
}

export class ProceduralWeaponFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly weaponId: WeaponId;

  constructor(factoryId: string, weaponId: WeaponId) {
    this.factoryId = factoryId;
    this.weaponId = weaponId;
  }

  createProcedural(_seed: number): THREE.Group {
    return createProceduralWeaponMesh(this.weaponId);
  }
}

export class ProceduralCharacterFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly archetype: CharacterArchetype;

  constructor(factoryId: string, archetype: CharacterArchetype) {
    this.factoryId = factoryId;
    this.archetype = archetype;
  }

  createProcedural(seed: number): THREE.Group {
    return createProceduralCharacterMesh(this.archetype, seed);
  }
}
