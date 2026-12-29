/**
 * Procedural-First 3D Architectural & Environmental Prop Builders:
 * Art Deco Hotels, Neon Signs, Wind-Animated Palms, Streetlamps, Traffic Lights,
 * Downtown Skyscrapers, Causeway Bridge Spans, and Ocean Beach Lifeguard Towers.
 */

import * as THREE from 'three';
import type { IProceduralAssetFactory } from '../core/contracts/index.js';
import {
  createSeededRng,
  generateNeonSignTexture,
  ProceduralMaterialPalette,
} from './procedural-textures.js';
import type { ProceduralMaterialKind } from './procedural-textures.js';

export interface WindShaderUniforms {
  uWindTime: { value: number };
  uWindStrength: { value: number };
}

export const SHARED_WIND_UNIFORMS: WindShaderUniforms = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 1.0 },
};

const ART_DECO_PASTELS: readonly ProceduralMaterialKind[] = [
  'art_deco_pink',
  'art_deco_turquoise',
  'art_deco_cream',
  'art_deco_coral',
];

const NEON_ACCENT_COLORS = [0xff2e97, 0x00f0ff, 0xffaa00, 0x7a5cff] as const;

const HOTEL_NAMES = [
  'OCEAN VIEW',
  'CARLYLE DECO',
  'STARLIGHT',
  'COLONNADE',
  'PALM ROYALE',
  'SUNSET CLUB',
  'VICE PALACE',
  'CORAL SANDS',
] as const;

/** Applies lightweight vertex wind sway to palm canopy materials (WebGL2 & WebGPU Node-safe fallback). */
export function attachWindSwayToMaterial(
  material: THREE.MeshStandardMaterial,
  uniforms: WindShaderUniforms = SHARED_WIND_UNIFORMS
): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = uniforms.uWindTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.vertexShader =
      `uniform float uWindTime;\nuniform float uWindStrength;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      float swayHeight = max(0.0, position.y - 2.5);
      float swayWave = sin(uWindTime * 1.9 + position.x * 0.35 + position.z * 0.35);
      transformed.x += swayWave * swayHeight * 0.045 * uWindStrength;
      transformed.z += cos(uWindTime * 1.5 + position.z * 0.4) * swayHeight * 0.03 * uWindStrength;
      `
    );
  };
  material.customProgramCacheKey = () => 'vice-palm-wind-v1';
  return material;
}

export interface ArtDecoHotelOptions {
  readonly width?: number;
  readonly depth?: number;
  readonly height?: number;
  readonly seed?: number;
  readonly label?: string;
}

/** Builds a detailed stepped Art Deco hotel with frieze trim, portico, and glowing neon sign. */
export function createArtDecoHotelMesh(
  palette: ProceduralMaterialPalette,
  options: ArtDecoHotelOptions = {}
): THREE.Group {
  const seed = options.seed ?? 101;
  const rng = createSeededRng(seed);
  const width = options.width ?? 22 + rng() * 10;
  const depth = options.depth ?? 18 + rng() * 8;
  const height = options.height ?? 14 + rng() * 14;

  const group = new THREE.Group();
  group.name = `art_deco_hotel_${seed}`;

  const pastelKind = ART_DECO_PASTELS[Math.floor(rng() * ART_DECO_PASTELS.length)] ?? 'art_deco_pink';
  const neonHex = NEON_ACCENT_COLORS[Math.floor(rng() * NEON_ACCENT_COLORS.length)] ?? 0x00f0ff;
  const wallMat = palette.getStandardMaterial(pastelKind, seed);
  const trimMat = palette.getStandardMaterial('art_deco_cream', seed + 1);
  const glassMat = palette.getStandardMaterial('downtown_glass', seed + 2);

  // Wall body + ziggurat crown merged into 1 draw call
  const wallGeos: THREE.BufferGeometry[] = [];
  const mainGeo = new THREE.BoxGeometry(width, height, depth);
  mainGeo.translate(0, height * 0.5, 0);
  wallGeos.push(mainGeo);

  const crownH = 3.2;
  const crownGeo = new THREE.BoxGeometry(width * 0.72, crownH, depth * 0.78);
  crownGeo.translate(0, height + crownH * 0.5, 0);
  wallGeos.push(crownGeo);

  const wallMesh = new THREE.Mesh(mergeSimpleBufferGeometries(wallGeos), wallMat);
  for (const g of wallGeos) g.dispose();
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  // Trim spire, horizontal floor ledges, and entrance canopy merged into 1 draw call
  const trimGeos: THREE.BufferGeometry[] = [];
  const spireH = height + crownH + 3.4;
  const spireGeo = new THREE.BoxGeometry(1.4, spireH, 1.8);
  spireGeo.translate(width * 0.5 + 0.3, spireH * 0.5, 0);
  trimGeos.push(spireGeo);

  const glassGeos: THREE.BufferGeometry[] = [];
  const floors = Math.max(2, Math.floor(height / 4));
  for (let f = 1; f <= floors; f++) {
    const fy = f * (height / (floors + 0.3));
    const ledgeGeo = new THREE.BoxGeometry(width + 0.9, 0.32, depth + 0.9);
    ledgeGeo.translate(0, fy, 0);
    trimGeos.push(ledgeGeo);

    const winGeo = new THREE.BoxGeometry(0.18, 1.5, depth * 0.74);
    winGeo.translate(width * 0.5 + 0.04, fy - 1.35, 0);
    glassGeos.push(winGeo);
  }

  const canopyGeo = new THREE.BoxGeometry(3.4, 0.42, 7.6);
  canopyGeo.translate(width * 0.5 + 1.6, 3.6, 0);
  trimGeos.push(canopyGeo);

  // Neon sign backing box merged into trimMesh (-1 draw call per hotel)
  const signW = 6.2;
  const signH = 2.1;
  const signBackingGeo = new THREE.BoxGeometry(0.22, signH + 0.28, signW + 0.28);
  signBackingGeo.translate(width * 0.5 + 1.2, 4.9, 0);
  trimGeos.push(signBackingGeo);

  const trimMesh = new THREE.Mesh(mergeSimpleBufferGeometries(trimGeos), trimMat);
  for (const g of trimGeos) g.dispose();
  group.add(trimMesh);

  const glassMesh = new THREE.Mesh(mergeSimpleBufferGeometries(glassGeos), glassMat);
  for (const g of glassGeos) g.dispose();
  group.add(glassMesh);

  // Neon tube border along roof & spire merged into 1 draw call
  const neonMat = new THREE.MeshStandardMaterial({
    color: neonHex,
    emissive: neonHex,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.1,
  });
  const neonGeos: THREE.BufferGeometry[] = [];
  const neonTubeGeo = new THREE.BoxGeometry(0.24, spireH * 0.88, 0.24);
  neonTubeGeo.translate(width * 0.5 + 1.18, spireH * 0.52, 0);
  neonGeos.push(neonTubeGeo);

  const roofNeonGeo = new THREE.BoxGeometry(0.22, 0.22, depth * 0.96);
  roofNeonGeo.translate(width * 0.5 + 0.45, height + 0.15, 0);
  neonGeos.push(roofNeonGeo);

  const neonMesh = new THREE.Mesh(mergeSimpleBufferGeometries(neonGeos), neonMat);
  for (const g of neonGeos) g.dispose();
  group.add(neonMesh);

  // Front neon signboard face (backing already merged into trimMesh)
  const title = options.label ?? HOTEL_NAMES[seed % HOTEL_NAMES.length] ?? 'OCEAN VIEW';
  const signTex = generateNeonSignTexture({
    title,
    subtitle: 'SOUTH BEACH',
    primaryHex: `#${neonHex.toString(16).padStart(6, '0')}`,
    secondaryHex: '#00f0ff',
  });
  const signFace = new THREE.Mesh(
    new THREE.PlaneGeometry(signW, signH),
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 2.4,
      roughness: 0.25,
      metalness: 0.1,
    })
  );
  signFace.position.set(width * 0.5 + 1.32, 4.9, 0);
  signFace.rotation.y = Math.PI * 0.5;
  group.add(signFace);

  return group;
}

export interface NeonSignMeshOptions {
  readonly title: string;
  readonly subtitle?: string;
  readonly primaryHex: string;
  readonly secondaryHex: string;
  readonly width?: number;
  readonly height?: number;
}

export function createNeonSignMesh(options: NeonSignMeshOptions): THREE.Group {
  const w = options.width ?? 5.4;
  const h = options.height ?? 1.8;
  const group = new THREE.Group();
  group.name = `neon_sign_${options.title}`;

  const tex = generateNeonSignTexture({
    title: options.title,
    ...(options.subtitle !== undefined ? { subtitle: options.subtitle } : {}),
    primaryHex: options.primaryHex,
    secondaryHex: options.secondaryHex,
  });

  const backing = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.28, h + 0.28, 0.22),
    new THREE.MeshStandardMaterial({ color: 0x161224, roughness: 0.4, metalness: 0.7 })
  );
  group.add(backing);

  const faceMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 2.4,
    roughness: 0.25,
    metalness: 0.1,
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMat);
  face.position.z = 0.12;
  group.add(face);

  return group;
}

/** Shared geometry bundle for GPU-instanced or pooled wind-animated palm trees. */
export interface PalmGeometryBundle {
  readonly trunkGeometry: THREE.BufferGeometry;
  readonly canopyGeometry: THREE.BufferGeometry;
  readonly trunkMaterial: THREE.MeshStandardMaterial;
  readonly canopyMaterial: THREE.MeshStandardMaterial;
}

export function mergeSimpleBufferGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    const pos = g.getAttribute('position');
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of geos) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');

    for (let i = 0; i < pos.count; i++) {
      const vo3 = (vOffset + i) * 3;
      const vo2 = (vOffset + i) * 2;
      positions[vo3] = pos.getX(i);
      positions[vo3 + 1] = pos.getY(i);
      positions[vo3 + 2] = pos.getZ(i);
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
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

export function createPalmSharedGeometries(palette: ProceduralMaterialPalette): PalmGeometryBundle {
  // Gracefully curved ringed Miami palm trunk (10 tapered segments, ~9.2m tall) + coconut cluster
  const segments = 10;
  const trunkParts: THREE.BufferGeometry[] = [];
  const totalH = 9.0;
  const segH = totalH / segments;

  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const rBottom = 0.34 - t0 * 0.16;
    const rTop = 0.34 - t1 * 0.16 + 0.025; // subtle bark ring flare at top of each segment
    const cyl = new THREE.CylinderGeometry(rTop, rBottom, segH * 1.08, 8);
    const curveX = Math.sin(t0 * 1.15) * 1.45;
    const curveZ = Math.cos(t0 * 0.9) * 0.25 - 0.25;
    cyl.rotateZ(-0.14 * Math.cos(t0 * 1.15));
    cyl.translate(curveX, i * segH + segH * 0.5, curveZ);
    trunkParts.push(cyl);
  }

  const crownOriginX = Math.sin(1.15) * 1.45;
  const crownOriginY = totalH;
  const crownOriginZ = Math.cos(0.9) * 0.25 - 0.25;

  // Coconut cluster nestled under crown
  for (let c = 0; c < 3; c++) {
    const a = (c / 3) * Math.PI * 2;
    const nut = new THREE.SphereGeometry(0.18, 7, 6);
    nut.translate(
      crownOriginX + Math.cos(a) * 0.22,
      crownOriginY - 0.22,
      crownOriginZ + Math.sin(a) * 0.22
    );
    trunkParts.push(nut);
  }

  const trunkGeometry = mergeSimpleBufferGeometries(trunkParts);
  for (const p of trunkParts) p.dispose();

  // 12 arched multi-segment feathered fronds (3 drooping segments per frond)
  const frondParts: THREE.BufferGeometry[] = [];
  const crownCount = 12;
  const frondSegPitches = [0.55, 1.18, 1.82];
  const frondSegRadii = [0.55, 0.72, 0.42];
  const frondSegLens = [1.4, 1.55, 1.35];

  for (let i = 0; i < crownCount; i++) {
    const isUpperLayer = i % 2 === 0;
    const yaw = (i / crownCount) * Math.PI * 2 + (isUpperLayer ? 0.08 : -0.05);
    let distOut = 0.12;
    let distUp = isUpperLayer ? 0.18 : -0.05;

    for (let s = 0; s < 3; s++) {
      const pitch = (frondSegPitches[s] ?? 1.0) - (isUpperLayer ? 0.18 : 0.0);
      const len = frondSegLens[s] ?? 1.4;
      const rad = frondSegRadii[s] ?? 0.5;

      const blade = new THREE.ConeGeometry(rad, len, 4, 1);
      blade.scale(1.0, 1.0, 0.14);
      blade.translate(0, len * 0.5, 0);
      blade.rotateX(pitch);
      blade.translate(0, distUp, distOut);
      blade.rotateY(yaw);
      blade.translate(crownOriginX, crownOriginY, crownOriginZ);
      frondParts.push(blade);

      distOut += Math.sin(pitch) * (len * 0.88);
      distUp += Math.cos(pitch) * (len * 0.88);
    }
  }
  const canopyGeometry = mergeSimpleBufferGeometries(frondParts);
  for (const p of frondParts) p.dispose();

  const trunkMaterial = palette.getStandardMaterial('palm_bark', 77);
  const canopyMaterial = attachWindSwayToMaterial(
    palette.getStandardMaterial('palm_frond', 78).clone()
  );
  canopyMaterial.side = THREE.DoubleSide;

  return { trunkGeometry, canopyGeometry, trunkMaterial, canopyMaterial };
}

export function createWindPalmMesh(
  palette: ProceduralMaterialPalette,
  bundle?: PalmGeometryBundle
): THREE.Group {
  const b = bundle ?? createPalmSharedGeometries(palette);
  const group = new THREE.Group();
  group.name = 'vice_palm_tree';

  const trunk = new THREE.Mesh(b.trunkGeometry, b.trunkMaterial);
  trunk.castShadow = true;
  group.add(trunk);

  const canopy = new THREE.Mesh(b.canopyGeometry, b.canopyMaterial);
  canopy.castShadow = true;
  group.add(canopy);

  return group;
}

export interface StreetlampGeometryBundle {
  readonly poleGeometry: THREE.BufferGeometry;
  readonly bulbGeometry: THREE.BufferGeometry;
  readonly poleMaterial: THREE.MeshStandardMaterial;
  readonly bulbMaterial: THREE.MeshStandardMaterial;
}

export function createStreetlampSharedGeometries(): StreetlampGeometryBundle {
  const poleParts: THREE.BufferGeometry[] = [];
  const base = new THREE.CylinderGeometry(0.18, 0.28, 1.0, 8);
  base.translate(0, 0.5, 0);
  poleParts.push(base);

  const mast = new THREE.CylinderGeometry(0.08, 0.12, 6.2, 8);
  mast.translate(0, 4.1, 0);
  poleParts.push(mast);

  const crossArm = new THREE.BoxGeometry(2.0, 0.1, 0.1);
  crossArm.translate(0, 7.1, 0);
  poleParts.push(crossArm);

  const poleGeometry = mergeSimpleBufferGeometries(poleParts);
  for (const p of poleParts) p.dispose();

  const bulbL = new THREE.SphereGeometry(0.24, 8, 6);
  bulbL.translate(-0.95, 7.32, 0);
  const bulbR = new THREE.SphereGeometry(0.24, 8, 6);
  bulbR.translate(0.95, 7.32, 0);
  const bulbGeometry = mergeSimpleBufferGeometries([bulbL, bulbR]);
  bulbL.dispose();
  bulbR.dispose();

  const poleMaterial = new THREE.MeshStandardMaterial({
    color: 0x26343c,
    roughness: 0.35,
    metalness: 0.85,
  });
  const bulbMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0cc,
    emissive: 0xffd28a,
    emissiveIntensity: 2.2,
    roughness: 0.15,
  });

  return { poleGeometry, bulbGeometry, poleMaterial, bulbMaterial };
}

export function createStreetlampMesh(bundle?: StreetlampGeometryBundle): THREE.Group {
  const b = bundle ?? createStreetlampSharedGeometries();
  const group = new THREE.Group();
  group.name = 'vice_streetlamp';
  group.add(new THREE.Mesh(b.poleGeometry, b.poleMaterial));
  group.add(new THREE.Mesh(b.bulbGeometry, b.bulbMaterial));
  return group;
}

/** Builds a Vice City cantilever traffic light with Red / Yellow / Green emissive lenses. */
export function createTrafficLightMesh(activePhase: 'green' | 'yellow' | 'red' = 'green'): THREE.Group {
  const group = new THREE.Group();
  group.name = 'vice_traffic_light';

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x2f353b,
    roughness: 0.4,
    metalness: 0.8,
  });

  const postGeo = new THREE.CylinderGeometry(0.12, 0.16, 6.2, 8);
  postGeo.translate(0, 3.1, 0);
  const armGeo = new THREE.BoxGeometry(5.2, 0.16, 0.16);
  armGeo.translate(2.5, 5.9, 0);
  const housingGeo = new THREE.BoxGeometry(0.55, 1.45, 0.45);
  housingGeo.translate(4.2, 5.4, 0);
  const frameMesh = new THREE.Mesh(
    mergeSimpleBufferGeometries([postGeo, armGeo, housingGeo]),
    steelMat
  );
  postGeo.dispose();
  armGeo.dispose();
  housingGeo.dispose();
  group.add(frameMesh);

  const makeLens = (
    name: 'light_red' | 'light_yellow' | 'light_green',
    color: number,
    active: boolean,
    yOffset: number
  ): THREE.Mesh => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: active ? 3.2 : 0.12,
      roughness: 0.2,
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), mat);
    lens.name = name;
    lens.position.set(4.2, 5.4 + yOffset, 0.23);
    return lens;
  };

  group.add(makeLens('light_red', 0xff2233, activePhase === 'red', 0.42));
  group.add(makeLens('light_yellow', 0xffbb00, activePhase === 'yellow', 0.0));
  group.add(makeLens('light_green', 0x11ff66, activePhase === 'green', -0.42));

  return group;
}

/** Updates the active Red / Yellow / Green lens glow on a procedural traffic light mesh. */
export function setTrafficLightPhase(
  mesh: THREE.Object3D,
  phase: 'green' | 'yellow' | 'red'
): void {
  const red = mesh.getObjectByName('light_red');
  const yellow = mesh.getObjectByName('light_yellow');
  const green = mesh.getObjectByName('light_green');

  if (red instanceof THREE.Mesh && red.material instanceof THREE.MeshStandardMaterial) {
    red.material.emissiveIntensity = phase === 'red' ? 3.2 : 0.12;
  }
  if (yellow instanceof THREE.Mesh && yellow.material instanceof THREE.MeshStandardMaterial) {
    yellow.material.emissiveIntensity = phase === 'yellow' ? 3.2 : 0.12;
  }
  if (green instanceof THREE.Mesh && green.material instanceof THREE.MeshStandardMaterial) {
    green.material.emissiveIntensity = phase === 'green' ? 3.2 : 0.12;
  }
}

/** Builds a stepped glass & steel Downtown skyscraper. */
export function createDowntownSkyscraperMesh(
  palette: ProceduralMaterialPalette,
  seed = 202
): THREE.Group {
  const rng = createSeededRng(seed);
  const w = 24 + rng() * 14;
  const d = 24 + rng() * 14;
  const h = 42 + rng() * 58;

  const group = new THREE.Group();
  group.name = `downtown_skyscraper_${seed}`;

  const glassMat = palette.getStandardMaterial('downtown_glass', seed);
  const concreteMat = palette.getStandardMaterial('bridge_concrete', seed + 1);

  // Podium + spire merged into 1 concrete mesh
  const podiumH = 8;
  const podiumGeo = new THREE.BoxGeometry(w + 4, podiumH, d + 4);
  podiumGeo.translate(0, podiumH * 0.5, 0);
  const spireGeo = new THREE.CylinderGeometry(0.18, 0.35, 9, 6);
  spireGeo.translate(0, podiumH + h + 4.5, 0);
  const concreteMesh = new THREE.Mesh(
    mergeSimpleBufferGeometries([podiumGeo, spireGeo]),
    concreteMat
  );
  podiumGeo.dispose();
  spireGeo.dispose();
  concreteMesh.castShadow = true;
  concreteMesh.receiveShadow = true;
  group.add(concreteMesh);

  // Lower + upper glass setback tiers merged into 1 glass mesh
  const midH = h * 0.65;
  const lowerGeo = new THREE.BoxGeometry(w, midH, d);
  lowerGeo.translate(0, podiumH + midH * 0.5, 0);
  const topH = h * 0.35;
  const upperGeo = new THREE.BoxGeometry(w * 0.72, topH, d * 0.72);
  upperGeo.translate(0, podiumH + midH + topH * 0.5, 0);
  const glassMesh = new THREE.Mesh(
    mergeSimpleBufferGeometries([lowerGeo, upperGeo]),
    glassMat
  );
  lowerGeo.dispose();
  upperGeo.dispose();
  glassMesh.castShadow = true;
  group.add(glassMesh);

  // Rooftop beacon
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff2244,
    emissiveIntensity: 2.5,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), beaconMat);
  beacon.position.y = podiumH + h + 9.2;
  group.add(beacon);

  return group;
}

/** Builds a Causeway cable-stayed bridge segment with concrete piers and deck. */
export function createCausewayBridgeMesh(
  palette: ProceduralMaterialPalette,
  spanLength = 96
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'causeway_bridge_span';

  const concreteMat = palette.getStandardMaterial('bridge_concrete', 303);
  const roadMat = palette.getStandardMaterial('wet_asphalt', 304);

  // Road deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(spanLength, 1.2, 36), roadMat);
  deck.receiveShadow = true;
  group.add(deck);

  // Side barriers, twin support piers & cable-stayed A-frame pylon merged into 1 concrete draw call
  const concreteParts: THREE.BufferGeometry[] = [];
  const northRailGeo = new THREE.BoxGeometry(spanLength, 1.1, 0.6);
  northRailGeo.translate(0, 1.0, -17.7);
  concreteParts.push(northRailGeo);

  const southRailGeo = new THREE.BoxGeometry(spanLength, 1.1, 0.6);
  southRailGeo.translate(0, 1.0, 17.7);
  concreteParts.push(southRailGeo);

  for (const px of [-spanLength * 0.32, spanLength * 0.32]) {
    for (const pz of [-12, 12]) {
      const pierGeo = new THREE.CylinderGeometry(1.4, 1.8, 16, 10);
      pierGeo.translate(px, -8.5, pz);
      concreteParts.push(pierGeo);
    }
  }

  const pylonLGeo = new THREE.BoxGeometry(1.8, 22, 1.8);
  pylonLGeo.translate(0, 11, -17.5);
  concreteParts.push(pylonLGeo);

  const pylonRGeo = new THREE.BoxGeometry(1.8, 22, 1.8);
  pylonRGeo.translate(0, 11, 17.5);
  concreteParts.push(pylonRGeo);

  const crossBeamGeo = new THREE.BoxGeometry(1.6, 1.6, 36.8);
  crossBeamGeo.translate(0, 21.5, 0);
  concreteParts.push(crossBeamGeo);

  const concreteMesh = new THREE.Mesh(mergeSimpleBufferGeometries(concreteParts), concreteMat);
  for (const g of concreteParts) g.dispose();
  group.add(concreteMesh);

  // Neon cyan architectural strip along bridge edge
  const neonStrip = new THREE.Mesh(
    new THREE.BoxGeometry(spanLength, 0.25, 0.25),
    new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 1.8,
    })
  );
  neonStrip.position.set(0, 0.1, 18.1);
  group.add(neonStrip);

  return group;
}

/** Builds an Ocean Beach pastel lifeguard tower on wooden stilts. */
export function createLifeguardTowerMesh(palette: ProceduralMaterialPalette, seed = 404): THREE.Group {
  const group = new THREE.Group();
  group.name = `lifeguard_tower_${seed}`;

  const pastel = palette.getStandardMaterial(
    seed % 2 === 0 ? 'art_deco_turquoise' : 'art_deco_pink',
    seed
  );
  const wood = palette.getStandardMaterial('palm_bark', seed + 1);

  const woodParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1.4, 1.4]) {
    for (const sz of [-1.4, 1.4]) {
      const stiltGeo = new THREE.BoxGeometry(0.24, 3.4, 0.24);
      stiltGeo.translate(sx, 1.7, sz);
      woodParts.push(stiltGeo);
    }
  }
  const deckGeo = new THREE.BoxGeometry(3.8, 0.25, 3.8);
  deckGeo.translate(0, 3.4, 0);
  woodParts.push(deckGeo);
  const woodMesh = new THREE.Mesh(mergeSimpleBufferGeometries(woodParts), wood);
  for (const g of woodParts) g.dispose();
  group.add(woodMesh);

  const cabinGeo = new THREE.BoxGeometry(2.6, 2.4, 2.6);
  cabinGeo.translate(0, 4.7, 0);
  const roofGeo = new THREE.ConeGeometry(2.5, 1.2, 4);
  roofGeo.rotateY(Math.PI * 0.25);
  roofGeo.translate(0, 6.5, 0);
  const pastelMesh = new THREE.Mesh(mergeSimpleBufferGeometries([cabinGeo, roofGeo]), pastel);
  cabinGeo.dispose();
  roofGeo.dispose();
  group.add(pastelMesh);

  return group;
}

/** IProceduralAssetFactory implementations for AssetRegistry integration. */
export class ProceduralBuildingFactory implements IProceduralAssetFactory<THREE.Group> {
  readonly factoryId: string;
  private readonly kind: 'art_deco_hotel' | 'downtown_skyscraper' | 'palm' | 'streetlamp' | 'lifeguard';
  private readonly palette: ProceduralMaterialPalette;

  constructor(
    factoryId: string,
    kind: 'art_deco_hotel' | 'downtown_skyscraper' | 'palm' | 'streetlamp' | 'lifeguard',
    palette: ProceduralMaterialPalette
  ) {
    this.factoryId = factoryId;
    this.kind = kind;
    this.palette = palette;
  }

  createProcedural(seed: number): THREE.Group {
    switch (this.kind) {
      case 'art_deco_hotel':
        return createArtDecoHotelMesh(this.palette, { seed });
      case 'downtown_skyscraper':
        return createDowntownSkyscraperMesh(this.palette, seed);
      case 'palm':
        return createWindPalmMesh(this.palette);
      case 'streetlamp':
        return createStreetlampMesh();
      case 'lifeguard':
        return createLifeguardTowerMesh(this.palette, seed);
    }
  }
}
