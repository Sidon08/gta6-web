/**
 * Deterministic Procedural-First PBR Texture Synthesizer.
 * Generates Albedo, Normal, Roughness, Metalness, and Neon Emissive maps
 * via OffscreenCanvas / Canvas2D with automatic Uint8Array DataTexture fallback
 * for Node/headless test environments.
 */

import * as THREE from 'three';
import type { IProceduralAssetFactory } from '../core/contracts/index.js';

export type ProceduralMaterialKind =
  | 'wet_asphalt'
  | 'sidewalk_terrazzo'
  | 'beach_sand'
  | 'art_deco_pink'
  | 'art_deco_turquoise'
  | 'art_deco_cream'
  | 'art_deco_coral'
  | 'downtown_glass'
  | 'bridge_concrete'
  | 'palm_bark'
  | 'palm_frond'
  | 'vehicle_paint'
  | 'neon_sign';

export interface PBRTextureSet {
  readonly kind: ProceduralMaterialKind;
  readonly seed: number;
  readonly map: THREE.Texture;
  readonly normalMap: THREE.Texture;
  readonly roughnessMap: THREE.Texture;
  readonly metalnessMap: THREE.Texture;
  readonly emissiveMap?: THREE.Texture;
}

export interface NeonSignTextSpec {
  readonly title: string;
  readonly subtitle?: string;
  readonly primaryHex: string;
  readonly secondaryHex: string;
  readonly bgHex?: string;
}

/** Deterministic Mulberry32 PRNG. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str: string, seed: number): number {
  let h = seed ^ 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean.padEnd(6, '0').slice(0, 6), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

type CanvasLike = OffscreenCanvas | HTMLCanvasElement;
type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createCanvas2D(width: number, height: number): { canvas: CanvasLike; ctx: Ctx2D } | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return { canvas, ctx };
    }
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return { canvas, ctx };
    }
  }
  return null;
}

function makeDataTexture(
  data: Uint8Array,
  size: number,
  colorSpace: THREE.ColorSpace,
  repeat = 1
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function wrapCanvasTexture(
  canvas: CanvasLike,
  colorSpace: THREE.ColorSpace,
  repeat = 1
): THREE.Texture {
  const tex = new THREE.CanvasTexture(canvas as HTMLCanvasElement);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Synthesizes a tangent-space normal map from a height field buffer [0..1]. */
function buildNormalDataFromHeight(heights: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = heights[y * size + xm] ?? 0.5;
      const hR = heights[y * size + xp] ?? 0.5;
      const hD = heights[ym * size + x] ?? 0.5;
      const hU = heights[yp * size + x] ?? 0.5;

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      out[idx] = clampByte((dx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((dy * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((dz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

interface PaletteConfig {
  readonly baseRgb: [number, number, number];
  readonly accentRgb: [number, number, number];
  readonly baseRoughness: number;
  readonly baseMetalness: number;
  readonly normalStrength: number;
  readonly repeat: number;
}

const MATERIAL_PALETTES: Record<ProceduralMaterialKind, PaletteConfig> = {
  wet_asphalt: {
    baseRgb: [30, 32, 38],
    accentRgb: [46, 50, 58],
    baseRoughness: 0.28,
    baseMetalness: 0.08,
    normalStrength: 2.2,
    repeat: 8,
  },
  sidewalk_terrazzo: {
    baseRgb: [198, 190, 178],
    accentRgb: [222, 214, 200],
    baseRoughness: 0.72,
    baseMetalness: 0.02,
    normalStrength: 1.5,
    repeat: 6,
  },
  beach_sand: {
    baseRgb: [232, 209, 166],
    accentRgb: [212, 184, 138],
    baseRoughness: 0.88,
    baseMetalness: 0.0,
    normalStrength: 2.4,
    repeat: 10,
  },
  art_deco_pink: {
    baseRgb: [244, 174, 192],
    accentRgb: [255, 224, 232],
    baseRoughness: 0.58,
    baseMetalness: 0.05,
    normalStrength: 1.1,
    repeat: 2,
  },
  art_deco_turquoise: {
    baseRgb: [86, 206, 198],
    accentRgb: [218, 250, 246],
    baseRoughness: 0.54,
    baseMetalness: 0.06,
    normalStrength: 1.1,
    repeat: 2,
  },
  art_deco_cream: {
    baseRgb: [244, 235, 214],
    accentRgb: [255, 249, 236],
    baseRoughness: 0.62,
    baseMetalness: 0.04,
    normalStrength: 1.0,
    repeat: 2,
  },
  art_deco_coral: {
    baseRgb: [242, 144, 118],
    accentRgb: [255, 208, 186],
    baseRoughness: 0.56,
    baseMetalness: 0.05,
    normalStrength: 1.1,
    repeat: 2,
  },
  downtown_glass: {
    baseRgb: [36, 62, 86],
    accentRgb: [110, 168, 204],
    baseRoughness: 0.14,
    baseMetalness: 0.85,
    normalStrength: 1.8,
    repeat: 4,
  },
  bridge_concrete: {
    baseRgb: [148, 152, 158],
    accentRgb: [118, 122, 128],
    baseRoughness: 0.82,
    baseMetalness: 0.05,
    normalStrength: 2.0,
    repeat: 6,
  },
  palm_bark: {
    baseRgb: [108, 84, 62],
    accentRgb: [76, 56, 40],
    baseRoughness: 0.9,
    baseMetalness: 0.0,
    normalStrength: 3.0,
    repeat: 2,
  },
  palm_frond: {
    baseRgb: [46, 134, 66],
    accentRgb: [92, 176, 86],
    baseRoughness: 0.65,
    baseMetalness: 0.0,
    normalStrength: 1.6,
    repeat: 1,
  },
  vehicle_paint: {
    baseRgb: [236, 64, 122],
    accentRgb: [255, 128, 171],
    baseRoughness: 0.16,
    baseMetalness: 0.88,
    normalStrength: 0.4,
    repeat: 1,
  },
  neon_sign: {
    baseRgb: [20, 14, 34],
    accentRgb: [0, 245, 255],
    baseRoughness: 0.2,
    baseMetalness: 0.4,
    normalStrength: 0.8,
    repeat: 1,
  },
};

/** Generates a complete deterministic PBRTextureSet for any Vice City surface kind. */
export function generateProceduralPBRTextures(
  kind: ProceduralMaterialKind,
  seed = 1337,
  size = 128
): PBRTextureSet {
  const palette = MATERIAL_PALETTES[kind];
  const rng = createSeededRng(hashSeed(kind, seed));

  const albedoData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const metalData = new Uint8Array(size * size * 4);
  const needsWindowEmissive = kind === 'downtown_glass' || kind.startsWith('art_deco_');
  const emissiveData = needsWindowEmissive ? new Uint8Array(size * size * 4) : null;
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const pIdx = idx * 4;
      const n = rng();

      let h = 0.5 + (n - 0.5) * 0.25;
      let r = palette.baseRgb[0];
      let g = palette.baseRgb[1];
      let b = palette.baseRgb[2];
      let rough = palette.baseRoughness;
      let metal = palette.baseMetalness;
      let er = 0;
      let eg = 0;
      let eb = 0;

      if (kind === 'wet_asphalt') {
        const puddle = Math.sin(x * 0.09 + seed) * Math.cos(y * 0.08) > 0.38;
        const grain = (n - 0.5) * 18;
        r = clampByte(r + grain - (puddle ? 10 : 0));
        g = clampByte(g + grain - (puddle ? 10 : 0));
        b = clampByte(b + grain - (puddle ? 6 : 0));
        rough = puddle ? 0.06 : clampByte((0.42 + (n - 0.5) * 0.14) * 255) / 255;
        h = puddle ? 0.48 : 0.5 + (n - 0.5) * 0.35;
      } else if (kind === 'sidewalk_terrazzo') {
        const tileEdge = x % 32 < 2 || y % 32 < 2;
        const mix = tileEdge ? -26 : (n - 0.5) * 16;
        r = clampByte(r + mix);
        g = clampByte(g + mix);
        b = clampByte(b + mix);
        h = tileEdge ? 0.25 : 0.55 + (n - 0.5) * 0.1;
      } else if (kind === 'beach_sand') {
        const ripple = Math.sin(y * 0.24 + Math.sin(x * 0.08) * 1.5) * 0.5 + 0.5;
        r = clampByte(r * (0.9 + ripple * 0.1) + (n - 0.5) * 14);
        g = clampByte(g * (0.9 + ripple * 0.1) + (n - 0.5) * 14);
        b = clampByte(b * (0.88 + ripple * 0.1) + (n - 0.5) * 12);
        h = 0.4 + ripple * 0.35 + (n - 0.5) * 0.12;
      } else if (kind === 'downtown_glass') {
        const mullionX = x % 16 < 2;
        const mullionY = y % 32 < 3;
        if (mullionX || mullionY) {
          r = 26;
          g = 32;
          b = 40;
          rough = 0.45;
          metal = 0.7;
          h = 0.7;
        } else {
          const paneX = Math.floor(x / 16);
          const paneY = Math.floor(y / 32);
          const paneHash = ((paneX * 37 + paneY * 73 + seed * 13) >>> 0) % 100;
          const panelTone = (paneHash % 5) * 8;
          r = clampByte(palette.baseRgb[0] + panelTone);
          g = clampByte(palette.baseRgb[1] + panelTone * 1.4);
          b = clampByte(palette.baseRgb[2] + panelTone * 1.8);
          rough = 0.08;
          metal = 0.92;
          h = 0.4;
          // Lit office panes: warm gold/amber + Vice cyan/magenta accents
          if (paneHash < 44) {
            if (paneHash < 8) {
              er = 48;
              eg = 232;
              eb = 255;
            } else if (paneHash < 14) {
              er = 255;
              eg = 92;
              eb = 186;
            } else {
              er = 255;
              eg = 204;
              eb = 112;
            }
          }
        }
      } else if (kind === 'palm_bark') {
        const ring = (y % 12) / 12;
        const shade = ring < 0.25 ? 0.65 : 1.05;
        r = clampByte(r * shade + (n - 0.5) * 16);
        g = clampByte(g * shade + (n - 0.5) * 14);
        b = clampByte(b * shade + (n - 0.5) * 10);
        h = ring < 0.25 ? 0.2 : 0.7;
      } else if (kind === 'palm_frond') {
        const vein = Math.abs(x - size * 0.5) < 3 || (y + Math.abs(x - size * 0.5)) % 8 < 2;
        r = clampByte(vein ? palette.accentRgb[0] : palette.baseRgb[0] + (n - 0.5) * 15);
        g = clampByte(vein ? palette.accentRgb[1] : palette.baseRgb[1] + (n - 0.5) * 18);
        b = clampByte(vein ? palette.accentRgb[2] : palette.baseRgb[2] + (n - 0.5) * 12);
        h = vein ? 0.75 : 0.45;
      } else {
        // Art Deco stucco / concrete / paint
        const band = y % 32 < 3;
        const t = band ? 0.7 : 0;
        const jitter = (n - 0.5) * 10;
        r = clampByte(r * (1 - t) + palette.accentRgb[0] * t + jitter);
        g = clampByte(g * (1 - t) + palette.accentRgb[1] * t + jitter);
        b = clampByte(b * (1 - t) + palette.accentRgb[2] * t + jitter);
        h = band ? 0.72 : 0.5 + (n - 0.5) * 0.14;

        if (kind.startsWith('art_deco_')) {
          const inWinX = x % 32 >= 8 && x % 32 <= 22;
          const inWinY = y % 32 >= 8 && y % 32 <= 22;
          if (inWinX && inWinY) {
            const winHash = ((Math.floor(x / 32) * 29 + Math.floor(y / 32) * 53 + seed) >>> 0) % 10;
            if (winHash < 6) {
              er = winHash === 0 ? 72 : 255;
              eg = winHash === 0 ? 236 : 210;
              eb = winHash === 0 ? 248 : 138;
            }
          }
        }
      }

      heightField[idx] = h;
      albedoData[pIdx] = r;
      albedoData[pIdx + 1] = g;
      albedoData[pIdx + 2] = b;
      albedoData[pIdx + 3] = 255;

      if (emissiveData) {
        emissiveData[pIdx] = er;
        emissiveData[pIdx + 1] = eg;
        emissiveData[pIdx + 2] = eb;
        emissiveData[pIdx + 3] = 255;
      }

      const rByte = clampByte(rough * 255);
      roughData[pIdx] = rByte;
      roughData[pIdx + 1] = rByte;
      roughData[pIdx + 2] = rByte;
      roughData[pIdx + 3] = 255;

      const mByte = clampByte(metal * 255);
      metalData[pIdx] = mByte;
      metalData[pIdx + 1] = mByte;
      metalData[pIdx + 2] = mByte;
      metalData[pIdx + 3] = 255;
    }
  }

  const normalData = buildNormalDataFromHeight(heightField, size, palette.normalStrength);

  // Use OffscreenCanvas/Canvas2D for crisp anti-aliased albedo detail when running in browser
  let map: THREE.Texture;
  const surface = createCanvas2D(size, size);
  if (surface) {
    const img = surface.ctx.createImageData(size, size);
    img.data.set(albedoData);
    surface.ctx.putImageData(img, 0, 0);

    // Crisp Art Deco / asphalt markings overlay
    if (kind === 'wet_asphalt') {
      surface.ctx.fillStyle = 'rgba(255, 212, 82, 0.85)';
      surface.ctx.fillRect(size * 0.48, 0, size * 0.04, size);
    } else if (kind.startsWith('art_deco_')) {
      surface.ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      surface.ctx.lineWidth = 2;
      surface.ctx.strokeRect(4, 4, size - 8, size - 8);
    }
    map = wrapCanvasTexture(surface.canvas, THREE.SRGBColorSpace, palette.repeat);
  } else {
    map = makeDataTexture(albedoData, size, THREE.SRGBColorSpace, palette.repeat);
  }

  const normalMap = makeDataTexture(normalData, size, THREE.NoColorSpace, palette.repeat);
  const roughnessMap = makeDataTexture(roughData, size, THREE.NoColorSpace, palette.repeat);
  const metalnessMap = makeDataTexture(metalData, size, THREE.NoColorSpace, palette.repeat);
  const emissiveMap = emissiveData
    ? makeDataTexture(emissiveData, size, THREE.SRGBColorSpace, palette.repeat)
    : undefined;

  return {
    kind,
    seed,
    map,
    normalMap,
    roughnessMap,
    metalnessMap,
    ...(emissiveMap ? { emissiveMap } : {}),
  };
}

/** Generates a crisp Vice City neon sign emissive texture (Canvas2D or DataTexture fallback). */
export function generateNeonSignTexture(spec: NeonSignTextSpec, width = 256, height = 96): THREE.Texture {
  const surface = createCanvas2D(width, height);
  if (surface) {
    const { ctx, canvas } = surface;
    ctx.fillStyle = spec.bgHex ?? '#0e071a';
    ctx.fillRect(0, 0, width, height);

    // Outer neon border
    ctx.strokeStyle = spec.secondaryHex;
    ctx.lineWidth = 5;
    ctx.shadowColor = spec.secondaryHex;
    ctx.shadowBlur = 12;
    ctx.strokeRect(6, 6, width - 12, height - 12);

    // Primary neon title
    ctx.fillStyle = spec.primaryHex;
    ctx.shadowColor = spec.primaryHex;
    ctx.shadowBlur = 14;
    ctx.font = 'bold 28px "Trebuchet MS", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spec.title, width / 2, spec.subtitle ? height * 0.4 : height * 0.5);

    if (spec.subtitle) {
      ctx.fillStyle = spec.secondaryHex;
      ctx.shadowColor = spec.secondaryHex;
      ctx.shadowBlur = 8;
      ctx.font = 'bold 14px "Trebuchet MS", Arial, sans-serif';
      ctx.fillText(spec.subtitle, width / 2, height * 0.72);
    }

    const tex = wrapCanvasTexture(canvas, THREE.SRGBColorSpace, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  // Headless Node fallback
  const [pr, pg, pb] = hexToRgb(spec.primaryHex);
  const [sr, sg, sb] = hexToRgb(spec.secondaryHex);
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const border = x < 3 || x >= size - 3 || y < 3 || y >= size - 3;
      const bar = y > 22 && y < 40 && x > 10 && x < size - 10;
      if (border) {
        data[idx] = sr;
        data[idx + 1] = sg;
        data[idx + 2] = sb;
      } else if (bar) {
        data[idx] = pr;
        data[idx + 1] = pg;
        data[idx + 2] = pb;
      } else {
        data[idx] = 14;
        data[idx + 1] = 8;
        data[idx + 2] = 26;
      }
      data[idx + 3] = 255;
    }
  }
  const tex = makeDataTexture(data, size, THREE.SRGBColorSpace, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Shared material palette cache to prevent redundant texture synthesis & keep draw calls low. */
export class ProceduralMaterialPalette {
  private readonly textures = new Map<string, PBRTextureSet>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();

  getTextureSet(kind: ProceduralMaterialKind, seed = 1337): PBRTextureSet {
    const key = `${kind}:${seed}`;
    let set = this.textures.get(key);
    if (!set) {
      set = generateProceduralPBRTextures(kind, seed);
      this.textures.set(key, set);
    }
    return set;
  }

  getStandardMaterial(kind: ProceduralMaterialKind, seed = 1337): THREE.MeshStandardMaterial {
    const key = `${kind}:${seed}`;
    let mat = this.materials.get(key);
    if (!mat) {
      const tex = this.getTextureSet(kind, seed);
      const isGlass = kind === 'downtown_glass';
      const isArtDeco = kind.startsWith('art_deco_');
      const palette = MATERIAL_PALETTES[kind];
      const pastelTint = new THREE.Color(
        palette.baseRgb[0] / 255,
        palette.baseRgb[1] / 255,
        palette.baseRgb[2] / 255
      );
      mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        roughnessMap: tex.roughnessMap,
        metalnessMap: tex.metalnessMap,
        roughness: isGlass ? 0.14 : isArtDeco ? 0.62 : 0.85,
        metalness: isGlass ? 0.85 : isArtDeco ? 0.08 : 0.15,
        ...(isGlass && tex.emissiveMap
          ? {
              emissiveMap: tex.emissiveMap,
              emissive: new THREE.Color(0xffffff),
              emissiveIntensity: 1.35,
            }
          : isArtDeco && tex.emissiveMap
            ? {
                emissiveMap: tex.emissiveMap,
                emissive: pastelTint.clone().lerp(new THREE.Color(0xffe6b8), 0.72),
                emissiveIntensity: 0.75,
              }
            : isArtDeco
              ? { emissive: pastelTint, emissiveIntensity: 0.14 }
              : {}),
      });
      this.materials.set(key, mat);
    }
    return mat;
  }

  dispose(): void {
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    for (const set of this.textures.values()) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
      set.metalnessMap.dispose();
      set.emissiveMap?.dispose();
    }
    this.materials.clear();
    this.textures.clear();
  }
}

/** IProceduralAssetFactory implementation for procedural PBR texture sets. */
export class ProceduralPBRTextureFactory implements IProceduralAssetFactory<PBRTextureSet> {
  readonly factoryId: string;
  private readonly kind: ProceduralMaterialKind;

  constructor(factoryId: string, kind: ProceduralMaterialKind) {
    this.factoryId = factoryId;
    this.kind = kind;
  }

  createProcedural(seed: number): PBRTextureSet {
    return generateProceduralPBRTextures(this.kind, seed);
  }
}

/** IProceduralAssetFactory implementation for Vice City neon sign textures. */
export class ProceduralNeonSignTextureFactory implements IProceduralAssetFactory<THREE.Texture> {
  readonly factoryId: string;
  private readonly spec: NeonSignTextSpec;

  constructor(factoryId: string, spec: NeonSignTextSpec) {
    this.factoryId = factoryId;
    this.spec = spec;
  }

  createProcedural(_seed: number): THREE.Texture {
    return generateNeonSignTexture(this.spec);
  }
}
