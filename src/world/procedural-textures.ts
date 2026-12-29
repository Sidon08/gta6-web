/**
 * Deterministic Procedural-First PBR Texture Synthesizer.
 * Generates Albedo, Normal, Roughness, Metalness, and Neon Emissive maps
 * via OffscreenCanvas / Canvas2D with automatic Uint8Array DataTexture fallback
 * for Node/headless test environments.
 */

import * as THREE from 'three';
import type { IProceduralAssetFactory } from '../core/contracts/index.js';
import { valueNoise2D } from './terrain.js';

function seamlessNoise2D(u: number, v: number, freq: number, seedOffset: number): number {
  const x0 = u * freq + seedOffset;
  const y0 = v * freq + seedOffset * 0.37;
  const x1 = (u - 1) * freq + seedOffset;
  const y1 = (v - 1) * freq + seedOffset * 0.37;
  const n00 = valueNoise2D(x0, y0);
  const n10 = valueNoise2D(x1, y0);
  const n01 = valueNoise2D(x0, y1);
  const n11 = valueNoise2D(x1, y1);
  const nx0 = n00 * (1 - u) + n10 * u;
  const nx1 = n01 * (1 - u) + n11 * u;
  return nx0 * (1 - v) + nx1 * v;
}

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
  | 'neon_sign'
  | 'fabric_denim'
  | 'fabric_linen'
  | 'fabric_nylon'
  | 'skin_tone';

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
    baseRgb: [37, 40, 46],
    accentRgb: [46, 50, 57],
    baseRoughness: 0.84,
    baseMetalness: 0.04,
    normalStrength: 2.1,
    repeat: 8,
  },
  sidewalk_terrazzo: {
    baseRgb: [126, 122, 115],
    accentRgb: [142, 138, 130],
    baseRoughness: 0.88,
    baseMetalness: 0.01,
    normalStrength: 1.5,
    repeat: 6,
  },
  beach_sand: {
    baseRgb: [224, 204, 166],
    accentRgb: [198, 174, 130],
    baseRoughness: 0.9,
    baseMetalness: 0.0,
    normalStrength: 2.2,
    repeat: 10,
  },
  art_deco_pink: {
    baseRgb: [212, 201, 192],
    accentRgb: [230, 222, 214],
    baseRoughness: 0.72,
    baseMetalness: 0.03,
    normalStrength: 1.1,
    repeat: 2,
  },
  art_deco_turquoise: {
    baseRgb: [169, 196, 191],
    accentRgb: [214, 230, 226],
    baseRoughness: 0.7,
    baseMetalness: 0.04,
    normalStrength: 1.1,
    repeat: 2,
  },
  art_deco_cream: {
    baseRgb: [226, 215, 197],
    accentRgb: [240, 232, 218],
    baseRoughness: 0.72,
    baseMetalness: 0.03,
    normalStrength: 1.0,
    repeat: 2,
  },
  art_deco_coral: {
    baseRgb: [216, 167, 151],
    accentRgb: [236, 205, 192],
    baseRoughness: 0.7,
    baseMetalness: 0.03,
    normalStrength: 1.1,
    repeat: 2,
  },
  downtown_glass: {
    baseRgb: [22, 38, 56],
    accentRgb: [35, 59, 86],
    baseRoughness: 0.14,
    baseMetalness: 0.84,
    normalStrength: 1.5,
    repeat: 2,
  },
  bridge_concrete: {
    baseRgb: [152, 156, 162],
    accentRgb: [122, 126, 132],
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
    baseRoughness: 0.2,
    baseMetalness: 0.65,
    normalStrength: 0.35,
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
  fabric_denim: {
    baseRgb: [42, 62, 92],
    accentRgb: [62, 86, 124],
    baseRoughness: 0.86,
    baseMetalness: 0.0,
    normalStrength: 1.4,
    repeat: 4,
  },
  fabric_linen: {
    baseRgb: [228, 222, 208],
    accentRgb: [244, 238, 226],
    baseRoughness: 0.82,
    baseMetalness: 0.0,
    normalStrength: 1.2,
    repeat: 4,
  },
  fabric_nylon: {
    baseRgb: [36, 44, 58],
    accentRgb: [54, 64, 80],
    baseRoughness: 0.54,
    baseMetalness: 0.12,
    normalStrength: 1.1,
    repeat: 4,
  },
  skin_tone: {
    baseRgb: [217, 158, 122],
    accentRgb: [232, 176, 142],
    baseRoughness: 0.58,
    baseMetalness: 0.0,
    normalStrength: 0.45,
    repeat: 1,
  },
};

const HAS_CANVAS_RUNTIME =
  typeof OffscreenCanvas !== 'undefined' ||
  (typeof document !== 'undefined' && typeof document.createElement === 'function');

/** Generates a complete deterministic 512x512 (128x128 in headless) PBRTextureSet for any Vice City surface kind. */
export function generateProceduralPBRTextures(
  kind: ProceduralMaterialKind,
  seed = 1337,
  size = HAS_CANVAS_RUNTIME ? 512 : 128
): PBRTextureSet {
  const palette = MATERIAL_PALETTES[kind];
  const rng = createSeededRng(hashSeed(kind, seed));
  const scale = size / 128;

  const albedoData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const metalData = new Uint8Array(size * size * 4);
  const needsWindowEmissive = kind === 'downtown_glass' || kind.startsWith('art_deco_');
  const emissiveData = needsWindowEmissive ? new Uint8Array(size * size * 4) : null;
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const sy = y / scale; // Normalized [0..128) coordinate for resolution-independent details
    for (let x = 0; x < size; x++) {
      const sx = x / scale;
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
        const u = sx / 128;
        const v = sy / 128;
        // Seamless multi-octave organic FBM dampness variation (zero periodic grid/polka dots)
        const fbm =
          seamlessNoise2D(u, v, 5, seed * 0.11) * 0.58 +
          seamlessNoise2D(u, v, 11, seed * 0.23 + 7.1) * 0.28 +
          seamlessNoise2D(u, v, 23, seed * 0.37 + 19.3) * 0.14;
        const tireWear =
          Math.exp(-Math.pow((sx - 34) * 0.11, 2)) + Math.exp(-Math.pow((sx - 94) * 0.11, 2));
        const dampStreak = Math.max(0, (fbm - 0.62) / 0.22) * (0.45 + 0.55 * tireWear);
        const crackNoise = seamlessNoise2D(u, v, 8, seed * 0.07 + 3.4);
        const tarCrack = Math.abs(crackNoise - 0.5) < 0.011 && fbm > 0.44;
        const grit = (n - 0.5) * 16 + (seamlessNoise2D(u, v, 31, 41.2) - 0.5) * 8;
        const shadeDelta = grit - tireWear * 5 - dampStreak * 7 - (tarCrack ? 14 : 0);
        r = clampByte(r + shadeDelta);
        g = clampByte(g + shadeDelta);
        b = clampByte(b + shadeDelta + dampStreak * 1.5);
        rough = tarCrack
          ? 0.45
          : Math.max(0.36, Math.min(0.93, 0.85 - tireWear * 0.08 - dampStreak * 0.42 + (n - 0.5) * 0.07));
        h = tarCrack ? 0.24 : 0.5 + (n - 0.5) * 0.34 - dampStreak * 0.05;
      } else if (kind === 'sidewalk_terrazzo') {
        const joint = (sx % 32) < 1.5 || (sy % 32) < 1.5;
        const curbGrime = sy < 6 || sy > 122 ? -12 : 0;
        const fleck = n > 0.92 ? 12 : n < 0.08 ? -12 : (n - 0.5) * 10;
        const mix = (joint ? -26 : fleck) + curbGrime;
        r = clampByte(r + mix);
        g = clampByte(g + mix);
        b = clampByte(b + mix);
        rough = joint ? 0.94 : 0.88 + (n - 0.5) * 0.06;
        h = joint ? 0.24 : 0.56 + (n - 0.5) * 0.12;
      } else if (kind === 'beach_sand') {
        const ripple = Math.sin(sy * 0.24 + Math.sin(sx * 0.08) * 1.5) * 0.5 + 0.5;
        const wetGrad = sx > 96 ? (sx - 96) / 32 : 0;
        const dark = 1 - wetGrad * 0.22;
        r = clampByte((r * (0.9 + ripple * 0.1) + (n - 0.5) * 16) * dark);
        g = clampByte((g * (0.9 + ripple * 0.1) + (n - 0.5) * 16) * dark);
        b = clampByte((b * (0.88 + ripple * 0.1) + (n - 0.5) * 13) * dark);
        rough = 0.9 - wetGrad * 0.52;
        h = 0.4 + ripple * 0.35 + (n - 0.5) * 0.14;
      } else if (kind === 'downtown_glass') {
        const mullionX = (sx % 16) < 1.8;
        const spandrelY = (sy % 32) < 5.5;
        if (mullionX) {
          // Crisp dark anodized aluminum vertical mullion
          r = 16;
          g = 21;
          b = 29;
          rough = 0.42;
          metal = 0.78;
          h = 0.78;
        } else if (spandrelY) {
          // Muted architectural precast spandrel band between floors
          const spGrain = (n - 0.5) * 8;
          r = clampByte(45 + spGrain);
          g = clampByte(53 + spGrain);
          b = clampByte(64 + spGrain);
          rough = 0.68;
          metal = 0.22;
          h = 0.68;
        } else {
          const paneX = Math.floor(sx / 16);
          const paneY = Math.floor(sy / 32);
          const paneHash = ((paneX * 37 + paneY * 73 + seed * 13) >>> 0) % 100;
          const blindSlat = (sy % 4) < 1.2 && paneHash % 3 === 0 ? 0.86 : 1.0;
          const skyGrad = 0.85 + 0.3 * (1 - (sy % 32) / 32);
          const panelTone = (paneHash % 4) * 4;
          r = clampByte((palette.baseRgb[0] + panelTone) * blindSlat * skyGrad);
          g = clampByte((palette.baseRgb[1] + panelTone * 1.3) * blindSlat * skyGrad);
          b = clampByte((palette.baseRgb[2] + panelTone * 1.7) * blindSlat * skyGrad);
          rough = 0.09;
          metal = 0.88;
          h = 0.34;
          // Restrained warm amber & soft cool-white office interiors (~16% of panes, zero neon stripes)
          if (paneHash < 16) {
            const depth = 0.6 + 0.4 * ((sy % 32) / 32);
            const slatDim = blindSlat < 1 ? 0.52 : 1.0;
            if (paneHash < 5) {
              // Soft cool-white fluorescent office bay
              er = clampByte(205 * depth * slatDim);
              eg = clampByte(218 * depth * slatDim);
              eb = clampByte(232 * depth * slatDim);
            } else {
              // Warm amber interior lamp tone
              er = clampByte(228 * depth * slatDim);
              eg = clampByte(188 * depth * slatDim);
              eb = clampByte(126 * depth * slatDim);
            }
          }
        }
      } else if (kind === 'palm_bark') {
        const ring = (sy % 12) / 12;
        const shade = ring < 0.25 ? 0.65 : 1.05;
        r = clampByte(r * shade + (n - 0.5) * 16);
        g = clampByte(g * shade + (n - 0.5) * 14);
        b = clampByte(b * shade + (n - 0.5) * 10);
        h = ring < 0.25 ? 0.2 : 0.7;
      } else if (kind === 'palm_frond') {
        const vein = Math.abs(sx - 64) < 3 || (sy + Math.abs(sx - 64)) % 8 < 2;
        r = clampByte(vein ? palette.accentRgb[0] : palette.baseRgb[0] + (n - 0.5) * 15);
        g = clampByte(vein ? palette.accentRgb[1] : palette.baseRgb[1] + (n - 0.5) * 18);
        b = clampByte(vein ? palette.accentRgb[2] : palette.baseRgb[2] + (n - 0.5) * 12);
        h = vein ? 0.75 : 0.45;
      } else if (kind === 'vehicle_paint') {
        const flake = (n - 0.5) * 18;
        r = clampByte(r + flake);
        g = clampByte(g + flake);
        b = clampByte(b + flake);
        h = 0.5 + (n - 0.5) * 0.42;
      } else if (kind === 'fabric_denim' || kind === 'fabric_linen' || kind === 'fabric_nylon') {
        const weave = (((Math.floor(sx) + Math.floor(sy)) & 1) === 0 ? 1 : -1) * 8;
        r = clampByte(r + weave + (n - 0.5) * 10);
        g = clampByte(g + weave + (n - 0.5) * 10);
        b = clampByte(b + weave + (n - 0.5) * 10);
        h = 0.5 + (weave > 0 ? 0.14 : -0.14) + (n - 0.5) * 0.1;
      } else if (kind === 'skin_tone') {
        const pore = (n - 0.5) * 8;
        r = clampByte(r + pore);
        g = clampByte(g + pore * 0.8);
        b = clampByte(b + pore * 0.7);
        h = 0.5 + (n - 0.5) * 0.08;
      } else {
        // Art Deco stucco with base AO weathering & recessed multi-pane venetian blind windows
        const band = (sy % 32) < 2.6;
        const baseAO = sy > 114 ? 0.84 : 1.0;
        const t = band ? 0.7 : 0;
        const jitter = (n - 0.5) * 10;
        r = clampByte((r * (1 - t) + palette.accentRgb[0] * t + jitter) * baseAO);
        g = clampByte((g * (1 - t) + palette.accentRgb[1] * t + jitter) * baseAO);
        b = clampByte((b * (1 - t) + palette.accentRgb[2] * t + jitter) * baseAO);
        h = band ? 0.72 : 0.5 + (n - 0.5) * 0.14;

        if (kind.startsWith('art_deco_')) {
          const inWinX = (sx % 32) >= 7 && (sx % 32) <= 23;
          const inWinY = (sy % 32) >= 7 && (sy % 32) <= 23;
          if (inWinX && inWinY) {
            const mullion = Math.abs((sx % 32) - 15) < 0.8;
            const blind = ((sy % 32) % 3) < 1.0;
            if (mullion) {
              r = 235;
              g = 235;
              b = 235;
              rough = 0.55;
              h = 0.65;
            } else {
              r = blind ? 52 : 34;
              g = blind ? 68 : 48;
              b = blind ? 82 : 66;
              rough = 0.08; // Glossy glass reflection
              metal = 0.78;
              h = 0.25; // Recessed pane
              const winHash = ((Math.floor(sx / 32) * 29 + Math.floor(sy / 32) * 53 + seed) >>> 0) % 12;
              if (winHash < 2) {
                const dim = blind ? 0.48 : 0.85;
                er = clampByte((winHash === 0 ? 210 : 232) * dim);
                eg = clampByte((winHash === 0 ? 220 : 192) * dim);
                eb = clampByte((winHash === 0 ? 232 : 132) * dim);
              }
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

let cachedLicensePlateTex: THREE.Texture | null = null;
let cachedContactShadowTex: THREE.Texture | null = null;

/** Generates a cached Florida-style "LEONIDA — VICE" license plate texture (with DataTexture fallback). */
export function createLicensePlateTexture(plateNumber = 'VICE 06'): THREE.Texture {
  if (cachedLicensePlateTex && plateNumber === 'VICE 06') {
    return cachedLicensePlateTex;
  }

  const width = 256;
  const height = 128;
  const surface = createCanvas2D(width, height);
  let tex: THREE.Texture;

  if (surface) {
    const { ctx, canvas } = surface;
    ctx.fillStyle = '#f6f3ea';
    ctx.fillRect(0, 0, width, height);

    // Top teal/coral Florida bar
    const grad = ctx.createLinearGradient(0, 0, width, 0);
    grad.addColorStop(0, '#0f766e');
    grad.addColorStop(0.5, '#ff7e5f');
    grad.addColorStop(1, '#0f766e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, 28);
    ctx.fillRect(0, height - 20, width, 20);

    // Sunburst emblem in center
    ctx.fillStyle = 'rgba(255, 138, 76, 0.35)';
    ctx.beginPath();
    ctx.arc(width * 0.5, height * 0.54, 34, 0, Math.PI * 2);
    ctx.fill();

    // Border
    ctx.strokeStyle = '#134e4a';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, width - 8, height - 8);

    // Header "LEONIDA"
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px "Trebuchet MS", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('LEONIDA', width * 0.5, 15);

    // Plate Characters
    ctx.fillStyle = '#0f3f3c';
    ctx.font = 'bold 48px "Impact", "Arial Black", sans-serif';
    ctx.fillText(plateNumber, width * 0.5, height * 0.54);

    // Footer "SUNSHINE STATE"
    ctx.fillStyle = '#fef3c7';
    ctx.font = 'bold 12px "Trebuchet MS", Arial, sans-serif';
    ctx.fillText('SUNSHINE STATE', width * 0.5, height - 10);

    tex = wrapCanvasTexture(canvas, THREE.SRGBColorSpace, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else {
    const size = 32;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const header = y < 6 || y > 26;
        data[idx] = header ? 255 : 246;
        data[idx + 1] = header ? 126 : 243;
        data[idx + 2] = header ? 95 : 234;
        data[idx + 3] = 255;
      }
    }
    tex = makeDataTexture(data, size, THREE.SRGBColorSpace, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }

  if (plateNumber === 'VICE 06') {
    cachedLicensePlateTex = tex;
  }
  return tex;
}

/** Generates a cached 128x128 radial soft alpha contact shadow texture for grounded vehicles & characters. */
export function createGroundContactShadowTexture(): THREE.Texture {
  if (cachedContactShadowTex) {
    return cachedContactShadowTex;
  }

  const size = 128;
  const surface = createCanvas2D(size, size);
  let tex: THREE.Texture;

  if (surface) {
    const { ctx, canvas } = surface;
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.08,
      size * 0.5,
      size * 0.5,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(6, 8, 12, 0.78)');
    grad.addColorStop(0.55, 'rgba(6, 8, 12, 0.42)');
    grad.addColorStop(1, 'rgba(6, 8, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    tex = wrapCanvasTexture(canvas, THREE.SRGBColorSpace, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else {
    const s = 32;
    const data = new Uint8Array(s * s * 4);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const dx = (x - s * 0.5) / (s * 0.5);
        const dy = (y - s * 0.5) / (s * 0.5);
        const d = Math.min(1, Math.hypot(dx, dy));
        const alpha = clampByte((1 - d) * (1 - d) * 200);
        const idx = (y * s + x) * 4;
        data[idx] = 6;
        data[idx + 1] = 8;
        data[idx + 2] = 12;
        data[idx + 3] = alpha;
      }
    }
    tex = makeDataTexture(data, s, THREE.SRGBColorSpace, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }

  cachedContactShadowTex = tex;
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
              emissiveIntensity: 0.72,
            }
          : isArtDeco && tex.emissiveMap
            ? {
                emissiveMap: tex.emissiveMap,
                emissive: pastelTint.clone().lerp(new THREE.Color(0xffe6b8), 0.72),
                emissiveIntensity: 0.46,
              }
            : isArtDeco
              ? { emissive: pastelTint, emissiveIntensity: 0.06 }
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
