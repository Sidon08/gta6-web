import * as THREE from 'three';
import type {
  ColorRGB,
  DynamicLightDescriptor,
  NeonSignDescriptor,
  TimeOfDayState,
  Vec2,
  WeatherState,
  WeatherType,
} from '../core/contracts/index.js';

interface SkyKeyframe {
  readonly hour: number;
  readonly zenith: THREE.Color;
  readonly mid: THREE.Color;
  readonly horizon: THREE.Color;
  readonly sunColor: THREE.Color;
  readonly sunIntensity: number;
  readonly hemiSky: THREE.Color;
  readonly hemiGround: THREE.Color;
  readonly hemiIntensity: number;
  readonly fogColor: THREE.Color;
  readonly waterShallow: THREE.Color;
  readonly waterDeep: THREE.Color;
}

const SKY_KEYFRAMES: readonly SkyKeyframe[] = [
  {
    hour: 0,
    zenith: new THREE.Color(0x060b1c),
    mid: new THREE.Color(0x0b1430),
    horizon: new THREE.Color(0x16213d),
    sunColor: new THREE.Color(0x8eb0ff),
    sunIntensity: 0.5,
    hemiSky: new THREE.Color(0x1b294a),
    hemiGround: new THREE.Color(0x0d111a),
    hemiIntensity: 0.55,
    fogColor: new THREE.Color(0x0e1629),
    waterShallow: new THREE.Color(0x0b405e),
    waterDeep: new THREE.Color(0x031126),
  },
  {
    hour: 4.5,
    zenith: new THREE.Color(0x060b1c),
    mid: new THREE.Color(0x0b1430),
    horizon: new THREE.Color(0x16213d),
    sunColor: new THREE.Color(0x8eb0ff),
    sunIntensity: 0.5,
    hemiSky: new THREE.Color(0x1b294a),
    hemiGround: new THREE.Color(0x0d111a),
    hemiIntensity: 0.55,
    fogColor: new THREE.Color(0x0e1629),
    waterShallow: new THREE.Color(0x0b405e),
    waterDeep: new THREE.Color(0x031126),
  },
  {
    hour: 6.5,
    zenith: new THREE.Color(0x2b63a3),
    mid: new THREE.Color(0x8ca1c4),
    horizon: new THREE.Color(0xffca8e),
    sunColor: new THREE.Color(0xffd199),
    sunIntensity: 2.1,
    hemiSky: new THREE.Color(0x9eb8db),
    hemiGround: new THREE.Color(0x23262e),
    hemiIntensity: 0.85,
    fogColor: new THREE.Color(0xd6b89c),
    waterShallow: new THREE.Color(0x1799ab),
    waterDeep: new THREE.Color(0x063052),
  },
  {
    hour: 12,
    zenith: new THREE.Color(0x1165b8),
    mid: new THREE.Color(0x3d8fd4),
    horizon: new THREE.Color(0xa8d9ee),
    sunColor: new THREE.Color(0xfff7e8),
    sunIntensity: 3.3,
    hemiSky: new THREE.Color(0x82c7f0),
    hemiGround: new THREE.Color(0x3d3a34),
    hemiIntensity: 1.0,
    fogColor: new THREE.Color(0x99cde3),
    waterShallow: new THREE.Color(0x14b8c8),
    waterDeep: new THREE.Color(0x053861),
  },
  {
    hour: 17.5,
    zenith: new THREE.Color(0x1d5ea8),
    mid: new THREE.Color(0x5d92c9),
    horizon: new THREE.Color(0xffba78),
    sunColor: new THREE.Color(0xffd7a3),
    sunIntensity: 2.85,
    hemiSky: new THREE.Color(0x8fbce8),
    hemiGround: new THREE.Color(0x25262b),
    hemiIntensity: 0.95,
    fogColor: new THREE.Color(0xd4b596),
    waterShallow: new THREE.Color(0x16a8b8),
    waterDeep: new THREE.Color(0x073459),
  },
  {
    hour: 18.75,
    zenith: new THREE.Color(0x192754),
    mid: new THREE.Color(0x5c3b64),
    horizon: new THREE.Color(0xf27c54),
    sunColor: new THREE.Color(0xffab70),
    sunIntensity: 1.55,
    hemiSky: new THREE.Color(0x7b698f),
    hemiGround: new THREE.Color(0x1a1d24),
    hemiIntensity: 0.75,
    fogColor: new THREE.Color(0x87646c),
    waterShallow: new THREE.Color(0x157794),
    waterDeep: new THREE.Color(0x052242),
  },
  {
    hour: 20.5,
    zenith: new THREE.Color(0x060b1c),
    mid: new THREE.Color(0x0b1430),
    horizon: new THREE.Color(0x16213d),
    sunColor: new THREE.Color(0x8eb0ff),
    sunIntensity: 0.5,
    hemiSky: new THREE.Color(0x1b294a),
    hemiGround: new THREE.Color(0x0d111a),
    hemiIntensity: 0.55,
    fogColor: new THREE.Color(0x0e1629),
    waterShallow: new THREE.Color(0x0b405e),
    waterDeep: new THREE.Color(0x031126),
  },
  {
    hour: 24,
    zenith: new THREE.Color(0x060b1c),
    mid: new THREE.Color(0x0b1430),
    horizon: new THREE.Color(0x16213d),
    sunColor: new THREE.Color(0x8eb0ff),
    sunIntensity: 0.5,
    hemiSky: new THREE.Color(0x1b294a),
    hemiGround: new THREE.Color(0x0d111a),
    hemiIntensity: 0.55,
    fogColor: new THREE.Color(0x0e1629),
    waterShallow: new THREE.Color(0x0b405e),
    waterDeep: new THREE.Color(0x031126),
  },
];

interface WeatherPreset {
  readonly rainIntensity: number;
  readonly targetWetness: number;
  readonly fogDensity: number;
  readonly windSpeedMs: number;
  readonly windDir: Vec2;
  readonly sunDimFactor: number;
  readonly skyDesaturation: number;
}

const WEATHER_PRESETS: Readonly<Record<WeatherType, WeatherPreset>> = {
  clear: {
    rainIntensity: 0,
    targetWetness: 0,
    fogDensity: 0.00038,
    windSpeedMs: 4.2,
    windDir: { x: -0.85, y: 0.52 },
    sunDimFactor: 1.0,
    skyDesaturation: 0.0,
  },
  tropical_clouds: {
    rainIntensity: 0,
    targetWetness: 0.05,
    fogDensity: 0.00082,
    windSpeedMs: 6.8,
    windDir: { x: -0.92, y: 0.39 },
    sunDimFactor: 0.72,
    skyDesaturation: 0.18,
  },
  storm_rain: {
    rainIntensity: 1.0,
    targetWetness: 1.0,
    fogDensity: 0.00185,
    windSpeedMs: 14.5,
    windDir: { x: -0.78, y: -0.62 },
    sunDimFactor: 0.34,
    skyDesaturation: 0.55,
  },
  neon_fog: {
    rainIntensity: 0.06,
    targetWetness: 0.35,
    fogDensity: 0.0038,
    windSpeedMs: 2.6,
    windDir: { x: -0.45, y: 0.89 },
    sunDimFactor: 0.48,
    skyDesaturation: 0.2,
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalDir;
  void main() {
    vLocalDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uNightFactor;

  varying vec3 vLocalDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 dir = normalize(vLocalDir);
    float h = clamp(dir.y, 0.0, 1.0);

    vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
    col = mix(col, uZenithColor, smoothstep(0.22, 0.88, h));

    // Sun / Moon disc + atmospheric halo
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float halo = pow(sunDot, 12.0) * 0.38;
    float disc = smoothstep(0.9985, 0.9996, sunDot) * 2.2;
    col += uSunColor * (halo + disc);

    // Subtle Miami night starfield
    if (uNightFactor > 0.05 && dir.y > 0.05) {
      vec3 grid = floor(dir * 260.0);
      float star = step(0.9965, hash31(grid));
      col += vec3(0.85, 0.92, 1.0) * star * uNightFactor * smoothstep(0.05, 0.45, dir.y) * 0.9;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

interface WetBaseline {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

interface NeonSignEntry {
  readonly descriptor: NeonSignDescriptor;
  readonly group: THREE.Group;
  readonly material: THREE.MeshStandardMaterial;
  readonly baseColor: THREE.Color;
  readonly pointLight: THREE.PointLight | null;
}

interface DynamicLightEntry {
  readonly id: string;
  readonly light: THREE.PointLight | THREE.SpotLight;
  readonly target: THREE.Object3D | null;
}

const RAIN_PARTICLE_COUNT = 2200;
const RAIN_VOLUME_XZ = 30;
const RAIN_VOLUME_Y = 20;

const CLOUD_COUNT = 64;
const CLOUD_WRAP_XZ = 950;
const ENV_WIDTH = 512;
const ENV_HEIGHT = 256;

function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < 4; i++) {
    val += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function createCumulusCloudTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const ny = (y / size) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const nx = (x / size) * 2 - 1;
        // Multi-lobe Florida cumulus envelope
        const lobeA = Math.hypot(nx * 0.95, (ny + 0.1) * 1.35);
        const lobeB = Math.hypot((nx - 0.34) * 1.35, (ny - 0.02) * 1.45);
        const lobeC = Math.hypot((nx + 0.32) * 1.3, (ny - 0.04) * 1.5);
        const dist = Math.min(lobeA, lobeB, lobeC);
        const envelope = Math.max(0, 1 - Math.min(1, dist));
        const softEnv = envelope * envelope * (3 - 2 * envelope);

        const n = fbm2D((nx + 1) * 3.1 + 4.2, (ny + 1) * 3.1 + 1.7);
        const density = Math.max(0, Math.min(1, softEnv * (0.55 + n * 0.95) - 0.12));
        const alpha = Math.pow(density, 1.15);

        // Subtle sunlit top vs cool shadowed cloud belly
        const shade = Math.max(0.76, Math.min(1.0, 0.94 - ny * 0.16 + (n - 0.45) * 0.12));
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(255 * shade);
        data[idx + 1] = Math.round(254 * shade);
        data[idx + 2] = Math.round(252 * shade);
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function normalizeHour(hour: number): number {
  const mod = hour % 24;
  return mod < 0 ? mod + 24 : mod;
}

function toThreeColor(rgb: ColorRGB, target: THREE.Color): THREE.Color {
  return target.setRGB(rgb.r, rgb.g, rgb.b);
}

export class AtmosphereController {
  private readonly scene: THREE.Scene;
  private readonly isWebGPU: boolean;

  // Lights
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly ambientLight: THREE.AmbientLight;
  private readonly lightningLight: THREE.DirectionalLight;

  // Fog
  public readonly fog: THREE.FogExp2;

  // SkyDome & Sun/Moon Disc
  private skyMesh: THREE.Mesh;
  private readonly sunDiscMesh: THREE.Mesh;
  private readonly sunDiscMaterial: THREE.MeshBasicMaterial;
  private skyShaderUniforms: {
    uZenithColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uNightFactor: { value: number };
  } | null = null;
  private skyVertexMaterial: THREE.MeshBasicMaterial | null = null;
  private skyColorAttr: THREE.BufferAttribute | null = null;

  // Rain InstancedMesh
  private readonly rainMesh: THREE.InstancedMesh;
  private readonly rainMaterial: THREE.MeshBasicMaterial;
  private readonly rainOffsets: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly rainDummy = new THREE.Object3D();

  // Drifting FBM Cumulus Cloud Billboards (1 InstancedMesh draw call)
  private readonly cloudMesh: THREE.InstancedMesh;
  private readonly cloudMaterial: THREE.MeshBasicMaterial;
  private readonly cloudTexture: THREE.CanvasTexture | null;
  private readonly cloudPositions: Float32Array;
  private readonly cloudScales: Float32Array;
  private readonly cloudSpeedFactors: Float32Array;
  private readonly cloudDummy = new THREE.Object3D();

  // Procedural Equirectangular Environment Map (WebGPU + WebGL2)
  private readonly envData: Uint8Array;
  private readonly envTexture: THREE.DataTexture;
  private lastEnvUpdateHour = -999;
  private lastEnvUpdateRain = -999;

  // Dynamic lights & neon signs
  private readonly neonSigns = new Map<string, NeonSignEntry>();
  private readonly dynamicLights = new Map<string, DynamicLightEntry>();
  private readonly wetMaterials = new Map<THREE.Material, WetBaseline>();

  // State
  private timeOfDayState: TimeOfDayState;
  private weatherState: WeatherState;
  private weatherFrom: WeatherType;
  private weatherTransitionDuration = 0;
  private weatherTransitionElapsed = 0;
  private currentRainIntensity = 0;
  private currentRoadWetness = 0;
  private currentFogDensity = WEATHER_PRESETS.clear.fogDensity;
  private currentWindSpeed = WEATHER_PRESETS.clear.windSpeedMs;
  private currentWindDir: Vec2 = { ...WEATHER_PRESETS.clear.windDir };

  // Lightning state
  private nextLightningCountdown = 3.5;
  private lightningIntensity = 0;

  // Computed colors for ocean & sky sharing
  public readonly sunDirection = new THREE.Vector3(0.4, 0.8, 0.3);
  public readonly currentZenithColor = new THREE.Color();
  public readonly currentMidColor = new THREE.Color();
  public readonly currentHorizonColor = new THREE.Color();
  public readonly currentSunColor = new THREE.Color();
  public readonly currentFogColor = new THREE.Color();
  public readonly currentWaterShallowColor = new THREE.Color();
  public readonly currentWaterDeepColor = new THREE.Color();

  // Scratch vectors/colors
  private readonly stormGrayColor = new THREE.Color(0x3a4759);
  private readonly neonFogTint = new THREE.Color(0x351754);
  private readonly tempColor = new THREE.Color();
  private lastSkyVertexUpdateHour = -999;
  private lastWetScanChildCount = -1;

  constructor(
    scene: THREE.Scene,
    isWebGPU: boolean,
    initialHour: number,
    initialWeather: WeatherType
  ) {
    this.scene = scene;
    this.isWebGPU = isWebGPU;

    const normalizedHour = normalizeHour(initialHour);
    this.timeOfDayState = {
      hour: normalizedHour,
      timeScale: 1.0,
      sunElevationRad: 0,
      sunAzimuthRad: 0,
      isNight: normalizedHour < 6.0 || normalizedHour >= 19.5,
      neonIntensity: 0.2,
    };

    const preset = WEATHER_PRESETS[initialWeather];
    this.weatherFrom = initialWeather;
    this.currentRainIntensity = preset.rainIntensity;
    this.currentRoadWetness = preset.targetWetness;
    this.currentFogDensity = preset.fogDensity;
    this.currentWindSpeed = preset.windSpeedMs;
    this.currentWindDir = { ...preset.windDir };

    this.weatherState = {
      current: initialWeather,
      target: initialWeather,
      transitionProgress: 1,
      rainIntensity: this.currentRainIntensity,
      roadWetness: this.currentRoadWetness,
      windDirection: this.currentWindDir,
      windSpeedMs: this.currentWindSpeed,
      fogDensity: this.currentFogDensity,
    };

    // Scene Fog
    this.fog = new THREE.FogExp2(0x84d9e8, this.currentFogDensity);
    this.scene.fog = this.fog;

    // Primary Sun/Moon directional light
    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 2.8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 260;
    const shadowExtent = 95;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Lightning flash directional light
    this.lightningLight = new THREE.DirectionalLight(0xd9ebff, 0);
    this.lightningLight.position.set(40, 120, -30);
    this.scene.add(this.lightningLight);

    // Hemisphere + ambient fill (brightened for vibrant WebGPU PBR materials)
    this.hemiLight = new THREE.HemisphereLight(0x72dfee, 0x6b5c4d, 1.32);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0x6b5a7a, 0.58);
    this.scene.add(this.ambientLight);

    // SkyDome & glowing Sun/Moon disc
    this.skyMesh = this.createSkyDome();
    this.scene.add(this.skyMesh);

    const discGeo = new THREE.CircleGeometry(85, 32);
    this.sunDiscMaterial = new THREE.MeshBasicMaterial({
      color: 0xffc87a,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.sunDiscMesh = new THREE.Mesh(discGeo, this.sunDiscMaterial);
    this.sunDiscMesh.name = 'vice_city_sun_disc';
    this.sunDiscMesh.frustumCulled = false;
    this.sunDiscMesh.renderOrder = -9;
    this.scene.add(this.sunDiscMesh);

    // GPU-Instanced Rain Particles
    const rainGeo = new THREE.BoxGeometry(0.055, 1.45, 0.055);
    this.rainMaterial = new THREE.MeshBasicMaterial({
      color: 0xd8f0ff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMaterial, RAIN_PARTICLE_COUNT);
    this.rainMesh.name = 'weather_rain_instanced';
    this.rainMesh.frustumCulled = false;
    this.rainMesh.count = RAIN_PARTICLE_COUNT;
    this.rainMesh.visible = this.currentRainIntensity > 0.01;

    this.rainOffsets = new Float32Array(RAIN_PARTICLE_COUNT * 3);
    this.rainSpeeds = new Float32Array(RAIN_PARTICLE_COUNT);
    const initActive = this.currentRainIntensity > 0.02;
    this.rainDummy.rotation.set(0, 0, 0);
    for (let i = 0; i < RAIN_PARTICLE_COUNT; i++) {
      const idx = i * 3;
      const ox = (Math.random() - 0.5) * RAIN_VOLUME_XZ;
      const oy = Math.random() * RAIN_VOLUME_Y;
      const oz = (Math.random() - 0.5) * RAIN_VOLUME_XZ;
      this.rainOffsets[idx] = ox;
      this.rainOffsets[idx + 1] = oy;
      this.rainOffsets[idx + 2] = oz;
      this.rainSpeeds[i] = 22 + Math.random() * 12;

      this.rainDummy.position.set(ox, oy, oz);
      if (initActive) {
        this.rainDummy.scale.set(1, 1, 1);
      } else {
        this.rainDummy.scale.set(0, 0, 0);
      }
      this.rainDummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.rainDummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.rainMesh);

    // Drifting FBM Cumulus Cloud Billboards (64 soft billboards, 1 draw call)
    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    this.cloudTexture = createCumulusCloudTexture();
    this.cloudMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.cloudTexture,
      transparent: true,
      opacity: this.cloudTexture ? 0.86 : 0.35,
      depthWrite: false,
      fog: true,
      toneMapped: true,
    });
    this.cloudMesh = new THREE.InstancedMesh(cloudGeo, this.cloudMaterial, CLOUD_COUNT);
    this.cloudMesh.name = 'vice_city_clouds';
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = -5;

    this.cloudPositions = new Float32Array(CLOUD_COUNT * 3);
    this.cloudScales = new Float32Array(CLOUD_COUNT * 3);
    this.cloudSpeedFactors = new Float32Array(CLOUD_COUNT);
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const idx = i * 3;
      const h1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
      const h2 = Math.sin(i * 78.233 + 4.56) * 24634.6345;
      const h3 = Math.sin(i * 39.425 + 7.89) * 18394.2917;
      const r1 = h1 - Math.floor(h1);
      const r2 = h2 - Math.floor(h2);
      const r3 = h3 - Math.floor(h3);

      const cx = (r1 * 2 - 1) * 880;
      const cy = 180 + r2 * 65;
      const cz = (r3 * 2 - 1) * 880;
      this.cloudPositions[idx] = cx;
      this.cloudPositions[idx + 1] = cy;
      this.cloudPositions[idx + 2] = cz;

      const sx = 64 + r2 * 82;
      const sy = 24 + r3 * 26;
      this.cloudScales[idx] = sx;
      this.cloudScales[idx + 1] = sy;
      this.cloudScales[idx + 2] = 1;
      this.cloudSpeedFactors[i] = 0.72 + r1 * 0.56;

      this.cloudDummy.position.set(cx, cy, cz);
      this.cloudDummy.scale.set(sx, sy, 1);
      this.cloudDummy.lookAt(0, 14, 0);
      this.cloudDummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, this.cloudDummy.matrix);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.cloudMesh);

    // Procedural 512x256 Equirectangular Environment Map for WebGPU & WebGL2 IBL
    this.envData = new Uint8Array(ENV_WIDTH * ENV_HEIGHT * 4);
    this.envTexture = new THREE.DataTexture(
      this.envData,
      ENV_WIDTH,
      ENV_HEIGHT,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.envTexture.mapping = THREE.EquirectangularReflectionMapping;
    this.envTexture.colorSpace = THREE.SRGBColorSpace;
    this.envTexture.magFilter = THREE.LinearFilter;
    this.envTexture.minFilter = THREE.LinearFilter;
    this.envTexture.generateMipmaps = false;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 1.55;

    this.evaluateDayNightLighting(new THREE.Vector3(0, 0, 0));
    this.updateEnvironmentTexture(true);
  }

  private createSkyDome(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(1750, 48, 32);
    if (!this.isWebGPU) {
      this.skyShaderUniforms = {
        uZenithColor: { value: new THREE.Color(0x0077b6) },
        uMidColor: { value: new THREE.Color(0x00b4d8) },
        uHorizonColor: { value: new THREE.Color(0x90e0ef) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(0xfff5e4) },
        uNightFactor: { value: 0 },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.skyShaderUniforms,
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.name = 'vice_city_skydome';
      mesh.frustumCulled = false;
      mesh.renderOrder = -10;
      return mesh;
    }

    // WebGPU-compatible vertex-colored sky dome (zero custom ShaderMaterial)
    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    this.skyColorAttr = new THREE.BufferAttribute(colors, 3);
    geometry.setAttribute('color', this.skyColorAttr);
    this.skyVertexMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(geometry, this.skyVertexMaterial);
    mesh.name = 'vice_city_skydome_webgpu';
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    return mesh;
  }

  public getTimeOfDay(): TimeOfDayState {
    return this.timeOfDayState;
  }

  public getWeather(): WeatherState {
    return this.weatherState;
  }

  public getTargetExposure(): number {
    return this.timeOfDayState.isNight ? 1.04 : 1.12;
  }

  public setTimeOfDay(hour: number, timeScale?: number): void {
    const normalized = normalizeHour(hour);
    const nextScale = timeScale !== undefined ? Math.max(0, timeScale) : this.timeOfDayState.timeScale;
    this.timeOfDayState = {
      ...this.timeOfDayState,
      hour: normalized,
      timeScale: nextScale,
    };
    this.lastSkyVertexUpdateHour = -999;
  }

  public setWeather(weather: WeatherType, transitionSeconds = 4.0): void {
    if (weather === this.weatherState.target && this.weatherState.transitionProgress >= 1) {
      return;
    }
    this.weatherFrom = this.weatherState.current;
    this.weatherTransitionDuration = Math.max(0.05, transitionSeconds);
    this.weatherTransitionElapsed = 0;
    this.weatherState = {
      ...this.weatherState,
      target: weather,
      transitionProgress: transitionSeconds <= 0.05 ? 1 : 0,
    };
    if (transitionSeconds <= 0.05) {
      const preset = WEATHER_PRESETS[weather];
      this.currentRainIntensity = preset.rainIntensity;
      this.currentRoadWetness = preset.targetWetness;
      this.currentFogDensity = preset.fogDensity;
      this.currentWindSpeed = preset.windSpeedMs;
      this.currentWindDir = { ...preset.windDir };
      this.weatherState = {
        current: weather,
        target: weather,
        transitionProgress: 1,
        rainIntensity: this.currentRainIntensity,
        roadWetness: this.currentRoadWetness,
        windDirection: this.currentWindDir,
        windSpeedMs: this.currentWindSpeed,
        fogDensity: this.currentFogDensity,
      };
    }
  }

  public setShadowMapSize(size: 512 | 1024 | 2048 | 4096, enabled: boolean): void {
    this.sunLight.castShadow = enabled;
    if (this.sunLight.shadow.mapSize.x !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
  }

  public registerNeonSign(sign: NeonSignDescriptor): void {
    if (this.neonSigns.has(sign.id)) {
      this.unregisterNeonSign(sign.id);
    }

    const group = new THREE.Group();
    group.name = `neon_sign_${sign.id}`;
    group.position.set(sign.position.x, sign.position.y, sign.position.z);
    group.quaternion.set(sign.rotation.x, sign.rotation.y, sign.rotation.z, sign.rotation.w);

    const baseColor = toThreeColor(sign.color, new THREE.Color());
    // Emissive intensity > 1.0 triggers selective bloom (luminanceThreshold > 1.0)
    const hdrStrength = Math.max(1.25, sign.emissiveStrength * 2.2);
    const material = new THREE.MeshStandardMaterial({
      color: baseColor.clone().multiplyScalar(0.2),
      emissive: baseColor.clone(),
      emissiveIntensity: hdrStrength,
      roughness: 0.25,
      metalness: 0.1,
      toneMapped: false,
    });

    const tubeGeo = new THREE.BoxGeometry(sign.dimensions.x, sign.dimensions.y, 0.14);
    const tubeMesh = new THREE.Mesh(tubeGeo, material);
    group.add(tubeMesh);

    // Subtle local light bounce for Vice City night reflections
    let pointLight: THREE.PointLight | null = null;
    if (this.neonSigns.size < 24) {
      pointLight = new THREE.PointLight(baseColor, sign.emissiveStrength * 1.4, 18, 2);
      pointLight.position.set(0, 0, 0.45);
      group.add(pointLight);
    }

    this.scene.add(group);
    this.neonSigns.set(sign.id, {
      descriptor: sign,
      group,
      material,
      baseColor,
      pointLight,
    });
  }

  public unregisterNeonSign(signId: string): void {
    const entry = this.neonSigns.get(signId);
    if (!entry) return;
    this.scene.remove(entry.group);
    for (const child of entry.group.children) {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    }
    entry.material.dispose();
    this.neonSigns.delete(signId);
  }

  public setDynamicLight(lightDesc: DynamicLightDescriptor): void {
    const existing = this.dynamicLights.get(lightDesc.id);
    if (existing) {
      toThreeColor(lightDesc.color, existing.light.color);
      existing.light.intensity = lightDesc.intensity;
      existing.light.distance = lightDesc.rangeMeters;
      existing.light.position.set(lightDesc.position.x, lightDesc.position.y, lightDesc.position.z);

      if (existing.light instanceof THREE.SpotLight && existing.target) {
        const dir = lightDesc.direction ?? { x: 0, y: -1, z: 0 };
        existing.target.position.set(
          lightDesc.position.x + dir.x * 10,
          lightDesc.position.y + dir.y * 10,
          lightDesc.position.z + dir.z * 10
        );
        if (lightDesc.spotAngleRad !== undefined) {
          existing.light.angle = lightDesc.spotAngleRad;
        }
      }
      return;
    }

    const threeColor = toThreeColor(lightDesc.color, new THREE.Color());
    if (lightDesc.kind === 'spot') {
      const spot = new THREE.SpotLight(
        threeColor,
        lightDesc.intensity,
        lightDesc.rangeMeters,
        lightDesc.spotAngleRad ?? Math.PI / 5,
        0.35,
        2
      );
      spot.position.set(lightDesc.position.x, lightDesc.position.y, lightDesc.position.z);
      const target = new THREE.Object3D();
      const dir = lightDesc.direction ?? { x: 0, y: -1, z: 0 };
      target.position.set(
        lightDesc.position.x + dir.x * 10,
        lightDesc.position.y + dir.y * 10,
        lightDesc.position.z + dir.z * 10
      );
      spot.target = target;
      this.scene.add(spot);
      this.scene.add(target);
      this.dynamicLights.set(lightDesc.id, { id: lightDesc.id, light: spot, target });
    } else {
      const point = new THREE.PointLight(threeColor, lightDesc.intensity, lightDesc.rangeMeters, 2);
      point.position.set(lightDesc.position.x, lightDesc.position.y, lightDesc.position.z);
      this.scene.add(point);
      this.dynamicLights.set(lightDesc.id, { id: lightDesc.id, light: point, target: null });
    }
  }

  public removeDynamicLight(lightId: string): void {
    const entry = this.dynamicLights.get(lightId);
    if (!entry) return;
    this.scene.remove(entry.light);
    if (entry.target) {
      this.scene.remove(entry.target);
    }
    entry.light.dispose();
    this.dynamicLights.delete(lightId);
  }

  /**
   * Registers an asphalt/road material so its roughness, clearcoat, and envMapIntensity
   * modulate dynamically with weather.roadWetness.
   */
  public registerWetSurfaceMaterial(material: THREE.Material): void {
    if (this.wetMaterials.has(material)) return;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;

    const physical = material instanceof THREE.MeshPhysicalMaterial ? material : null;
    this.wetMaterials.set(material, {
      roughness: material.roughness,
      metalness: material.metalness,
      envMapIntensity: material.envMapIntensity,
      clearcoat: physical ? physical.clearcoat : 0,
      clearcoatRoughness: physical ? physical.clearcoatRoughness : 0.4,
    });
  }

  /**
   * Automatically discovers wet-road materials inside a newly attached World/Entity Object3D.
   */
  public inspectObjectForWetMaterials(object: THREE.Object3D): void {
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const matField = node.material;
      const mats = Array.isArray(matField) ? matField : [matField];
      for (const mat of mats) {
        if (!mat) continue;
        const isWetTagged =
          mat.userData['isAsphalt'] === true ||
          mat.userData['wetSurface'] === true ||
          node.userData['isAsphalt'] === true ||
          /asphalt|road|street|pavement/i.test(mat.name) ||
          /asphalt|road|street|pavement/i.test(node.name);
        if (isWetTagged) {
          this.registerWetSurfaceMaterial(mat);
        }
      }
    });
  }

  public update(frameDt: number, elapsedSeconds: number, cameraPos: THREE.Vector3): void {
    // 1. Advance time-of-day clock (1 real sec * timeScale = in-game seconds)
    if (this.timeOfDayState.timeScale > 0 && frameDt > 0) {
      const deltaHours = (frameDt * this.timeOfDayState.timeScale) / 3600;
      const nextHour = normalizeHour(this.timeOfDayState.hour + deltaHours);
      this.timeOfDayState = {
        ...this.timeOfDayState,
        hour: nextHour,
      };
    }

    // 2. Update weather interpolation & road wetness inertia
    this.updateWeather(frameDt);

    // 3. Evaluate day/night palette & sun/moon/fog
    this.evaluateDayNightLighting(cameraPos);

    // 4. Update lightning flashes during storm_rain
    this.updateLightning(frameDt);

    // 5. Update instanced rain particles around camera
    this.updateRainParticles(frameDt, cameraPos);

    // 6. Update drifting FBM cumulus clouds
    this.updateClouds(frameDt, cameraPos);

    // 7. Update procedural equirectangular environment map on hour/weather shifts
    this.updateEnvironmentTexture(false);

    // 8. Update wet asphalt materials
    this.updateWetAsphaltMaterials();

    // 9. Update neon sign flicker & intensity
    this.updateNeonSigns(elapsedSeconds);
  }

  private updateWeather(frameDt: number): void {
    const fromPreset = WEATHER_PRESETS[this.weatherFrom];
    const targetPreset = WEATHER_PRESETS[this.weatherState.target];

    let progress = this.weatherState.transitionProgress;
    if (progress < 1 && this.weatherTransitionDuration > 0) {
      this.weatherTransitionElapsed += frameDt;
      progress = clamp01(this.weatherTransitionElapsed / this.weatherTransitionDuration);
    }

    const smoothT = progress * progress * (3 - 2 * progress);
    this.currentRainIntensity = lerp(fromPreset.rainIntensity, targetPreset.rainIntensity, smoothT);
    this.currentFogDensity = lerp(fromPreset.fogDensity, targetPreset.fogDensity, smoothT);
    this.currentWindSpeed = lerp(fromPreset.windSpeedMs, targetPreset.windSpeedMs, smoothT);
    const wx = lerp(fromPreset.windDir.x, targetPreset.windDir.x, smoothT);
    const wy = lerp(fromPreset.windDir.y, targetPreset.windDir.y, smoothT);
    const wLen = Math.hypot(wx, wy) || 1;
    this.currentWindDir = { x: wx / wLen, y: wy / wLen };

    // Wetness wets briskly in rain, dries gradually once clear
    const targetWet = targetPreset.targetWetness;
    const rate = targetWet > this.currentRoadWetness ? 0.45 : 0.06;
    const step = 1 - Math.exp(-rate * Math.max(frameDt, 0));
    this.currentRoadWetness = lerp(this.currentRoadWetness, targetWet, step);

    const resolvedCurrent = progress >= 0.5 ? this.weatherState.target : this.weatherFrom;
    this.weatherState = {
      current: resolvedCurrent,
      target: this.weatherState.target,
      transitionProgress: progress,
      rainIntensity: this.currentRainIntensity,
      roadWetness: this.currentRoadWetness,
      windDirection: this.currentWindDir,
      windSpeedMs: this.currentWindSpeed,
      fogDensity: this.currentFogDensity,
    };
  }

  private evaluateDayNightLighting(cameraPos: THREE.Vector3): void {
    const hour = this.timeOfDayState.hour;

    // Locate bracketing keyframes
    let prev = SKY_KEYFRAMES[0]!;
    let next = SKY_KEYFRAMES[SKY_KEYFRAMES.length - 1]!;
    for (let i = 0; i < SKY_KEYFRAMES.length - 1; i++) {
      const a = SKY_KEYFRAMES[i]!;
      const b = SKY_KEYFRAMES[i + 1]!;
      if (hour >= a.hour && hour <= b.hour) {
        prev = a;
        next = b;
        break;
      }
    }

    const span = Math.max(0.0001, next.hour - prev.hour);
    const t = clamp01((hour - prev.hour) / span);
    const st = t * t * (3 - 2 * t);

    this.currentZenithColor.copy(prev.zenith).lerp(next.zenith, st);
    this.currentMidColor.copy(prev.mid).lerp(next.mid, st);
    this.currentHorizonColor.copy(prev.horizon).lerp(next.horizon, st);
    this.currentSunColor.copy(prev.sunColor).lerp(next.sunColor, st);
    this.currentFogColor.copy(prev.fogColor).lerp(next.fogColor, st);
    this.currentWaterShallowColor.copy(prev.waterShallow).lerp(next.waterShallow, st);
    this.currentWaterDeepColor.copy(prev.waterDeep).lerp(next.waterDeep, st);

    // Modulate sky/fog by weather
    const stormBlend = clamp01(this.currentRainIntensity * 0.78);
    if (stormBlend > 0.001) {
      this.currentZenithColor.lerp(this.stormGrayColor, stormBlend * 0.75);
      this.currentMidColor.lerp(this.stormGrayColor, stormBlend * 0.7);
      this.currentHorizonColor.lerp(this.stormGrayColor, stormBlend * 0.65);
      this.currentFogColor.lerp(this.stormGrayColor, stormBlend * 0.72);
    }

    if (this.weatherState.target === 'neon_fog' || this.weatherState.current === 'neon_fog') {
      const fogBlend = clamp01((this.currentFogDensity - 0.0008) / 0.003) * 0.65;
      this.currentFogColor.lerp(this.neonFogTint, fogBlend);
      this.currentHorizonColor.lerp(this.neonFogTint, fogBlend * 0.7);
    }

    // Sun/Moon orbital trajectory (East at 6h -> Zenith at 12h -> West at 18h)
    const dayAngle = ((hour - 6) / 24) * Math.PI * 2;
    const sunElev = Math.sin(dayAngle) * 1.18;
    const sunAzim = Math.cos(dayAngle);
    const isNight = hour < 6.0 || hour >= 19.25;

    // During night, flip light vector to Moon high arc so shadows still render cleanly
    const lightY = isNight ? Math.max(0.32, Math.abs(Math.sin(dayAngle)) * 0.85) : Math.max(0.14, Math.sin(dayAngle));
    const lightX = isNight ? -sunAzim * 0.65 : sunAzim * 0.85;
    const lightZ = 0.32;
    this.sunDirection.set(lightX, lightY, lightZ).normalize();

    // Neon intensity: full brightness at night/sunset/dawn, dimmed during tropical noon
    let neonIntensity = 0.14;
    if (hour >= 17.5 && hour < 19.5) {
      neonIntensity = lerp(0.14, 1.0, (hour - 17.5) / 2.0);
    } else if (hour >= 19.5 || hour < 5.5) {
      neonIntensity = 1.0;
    } else if (hour >= 5.5 && hour < 7.5) {
      neonIntensity = lerp(1.0, 0.14, (hour - 5.5) / 2.0);
    }
    if (this.weatherState.target === 'neon_fog' || this.weatherState.current === 'neon_fog') {
      neonIntensity = Math.max(neonIntensity, 0.85);
    }
    if (this.currentRainIntensity > 0.2) {
      neonIntensity = Math.max(neonIntensity, 0.72);
    }

    this.timeOfDayState = {
      ...this.timeOfDayState,
      sunElevationRad: sunElev,
      sunAzimuthRad: Math.atan2(lightZ, lightX),
      isNight,
      neonIntensity,
    };

    const weatherSunScale = lerp(1.0, 0.36, this.currentRainIntensity);
    const sunIntensity = lerp(prev.sunIntensity, next.sunIntensity, st) * weatherSunScale;
    const hemiIntensity = lerp(prev.hemiIntensity, next.hemiIntensity, st);

    // Snap directional shadow camera near player/camera to keep crisp shadows
    const snapX = Math.round(cameraPos.x / 4) * 4;
    const snapZ = Math.round(cameraPos.z / 4) * 4;
    this.sunLight.position.set(
      snapX + this.sunDirection.x * 110,
      this.sunDirection.y * 110,
      snapZ + this.sunDirection.z * 110
    );
    this.sunLight.target.position.set(snapX, 0, snapZ);
    this.sunLight.color.copy(this.currentSunColor);
    this.sunLight.intensity = sunIntensity;

    this.hemiLight.color.copy(prev.hemiSky).lerp(next.hemiSky, st);
    this.hemiLight.groundColor.copy(prev.hemiGround).lerp(next.hemiGround, st);
    this.hemiLight.intensity = hemiIntensity;

    // Keep ambient fill neutral so asphalt stays charcoal-grey without pink wash
    this.ambientLight.color
      .copy(this.hemiLight.groundColor)
      .lerp(this.hemiLight.color, 0.35);
    this.ambientLight.intensity = isNight ? 0.36 : 0.44;

    this.fog.color.copy(this.currentFogColor);
    this.fog.density = this.currentFogDensity;
    this.scene.background = this.currentFogColor;

    // Sync SkyDome & Sun/Moon Disc
    this.skyMesh.position.copy(cameraPos);
    this.sunDiscMesh.position.copy(cameraPos).addScaledVector(this.sunDirection, 1600);
    this.sunDiscMesh.lookAt(cameraPos);
    const discScale = isNight ? 0.62 : lerp(1.16, 0.94, clamp01(this.sunDirection.y));
    this.sunDiscMesh.scale.setScalar(discScale);
    if (isNight) {
      this.sunDiscMaterial.color.setHex(0xcfe0ff);
    } else {
      this.sunDiscMaterial.color.copy(this.currentSunColor).lerp(this.currentHorizonColor, 0.25);
    }
    this.sunDiscMaterial.opacity = 0.95 * (1 - this.currentRainIntensity * 0.85);

    const nightFactor = isNight ? 1.0 : clamp01(1.0 - (sunElev + 0.1) * 3.0);
    if (this.skyShaderUniforms) {
      this.skyShaderUniforms.uZenithColor.value.copy(this.currentZenithColor);
      this.skyShaderUniforms.uMidColor.value.copy(this.currentMidColor);
      this.skyShaderUniforms.uHorizonColor.value.copy(this.currentHorizonColor);
      this.skyShaderUniforms.uSunDir.value.copy(this.sunDirection);
      this.skyShaderUniforms.uSunColor.value.copy(this.currentSunColor);
      this.skyShaderUniforms.uNightFactor.value = nightFactor;
    } else if (this.skyColorAttr && Math.abs(hour - this.lastSkyVertexUpdateHour) > 0.02) {
      this.lastSkyVertexUpdateHour = hour;
      const posAttr = this.skyMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const yNorm = clamp01(posAttr.getY(i) / 1750);
        this.tempColor.copy(this.currentHorizonColor);
        if (yNorm < 0.28) {
          this.tempColor.lerp(this.currentMidColor, yNorm / 0.28);
        } else {
          this.tempColor.copy(this.currentMidColor).lerp(this.currentZenithColor, (yNorm - 0.28) / 0.72);
        }
        this.skyColorAttr.setXYZ(i, this.tempColor.r, this.tempColor.g, this.tempColor.b);
      }
      this.skyColorAttr.needsUpdate = true;
    }
  }

  private updateLightning(frameDt: number): void {
    if (this.currentRainIntensity < 0.55) {
      this.lightningIntensity = Math.max(0, this.lightningIntensity - frameDt * 14);
      this.lightningLight.intensity = this.lightningIntensity;
      return;
    }

    this.nextLightningCountdown -= frameDt;
    if (this.nextLightningCountdown <= 0) {
      this.lightningIntensity = 6.5 + Math.random() * 4.5;
      this.lightningLight.position.set(
        (Math.random() - 0.5) * 240,
        140,
        (Math.random() - 0.5) * 240
      );
      this.nextLightningCountdown = 3.2 + Math.random() * 6.5;
    } else {
      this.lightningIntensity = Math.max(0, this.lightningIntensity - frameDt * 22);
    }
    this.lightningLight.intensity = this.lightningIntensity;
  }

  private updateRainParticles(frameDt: number, cameraPos: THREE.Vector3): void {
    if (this.currentRainIntensity <= 0.02) {
      this.rainMesh.visible = false;
      return;
    }

    this.rainMesh.visible = true;
    this.rainMaterial.opacity = 0.78 * this.currentRainIntensity;
    this.rainMesh.count = RAIN_PARTICLE_COUNT;
    const activeDrops = Math.max(100, Math.floor(RAIN_PARTICLE_COUNT * this.currentRainIntensity));

    const windX = this.currentWindDir.x * this.currentWindSpeed * 0.35;
    const windZ = this.currentWindDir.y * this.currentWindSpeed * 0.35;
    const slantZ = Math.atan2(windX, 24);
    const slantX = -Math.atan2(windZ, 24);

    const halfXZ = RAIN_VOLUME_XZ * 0.5;
    const minY = Math.max(-2, cameraPos.y - 4);

    for (let i = 0; i < RAIN_PARTICLE_COUNT; i++) {
      if (i >= activeDrops) {
        this.rainDummy.scale.set(0, 0, 0);
        this.rainDummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, this.rainDummy.matrix);
        continue;
      }

      const idx = i * 3;
      const speed = this.rainSpeeds[i] ?? 26;

      let ox = (this.rainOffsets[idx] ?? 0) + windX * frameDt;
      let oy = (this.rainOffsets[idx + 1] ?? 0) - speed * frameDt;
      let oz = (this.rainOffsets[idx + 2] ?? 0) + windZ * frameDt;

      if (oy < 0) oy += RAIN_VOLUME_Y;
      if (ox > halfXZ) ox -= RAIN_VOLUME_XZ;
      else if (ox < -halfXZ) ox += RAIN_VOLUME_XZ;
      if (oz > halfXZ) oz -= RAIN_VOLUME_XZ;
      else if (oz < -halfXZ) oz += RAIN_VOLUME_XZ;

      this.rainOffsets[idx] = ox;
      this.rainOffsets[idx + 1] = oy;
      this.rainOffsets[idx + 2] = oz;

      this.rainDummy.position.set(cameraPos.x + ox, minY + oy, cameraPos.z + oz);
      this.rainDummy.rotation.set(slantX, 0, slantZ);
      this.rainDummy.scale.set(1, 1, 1);
      this.rainDummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.rainDummy.matrix);
    }

    this.rainMesh.instanceMatrix.needsUpdate = true;
  }

  private updateClouds(frameDt: number, cameraPos: THREE.Vector3): void {
    const dt = Math.max(0, Math.min(frameDt, 0.1));
    const hour = this.timeOfDayState.hour;
    const isNight = this.timeOfDayState.isNight;
    const isDawnOrGoldenSunset =
      (hour >= 5.5 && hour <= 7.8) || (hour >= 16.5 && hour <= 19.6);

    if (this.currentRainIntensity > 0.25) {
      this.cloudMaterial.color.setHex(0x6c7582).lerp(this.stormGrayColor, 0.65);
      this.cloudMaterial.opacity = this.cloudTexture ? lerp(0.84, 0.94, this.currentRainIntensity) : 0.42;
    } else if (isDawnOrGoldenSunset) {
      this.cloudMaterial.color
        .setHex(0xffffff)
        .lerp(this.currentHorizonColor, 0.55)
        .lerp(new THREE.Color(0xffb57d), 0.25);
      this.cloudMaterial.opacity = this.cloudTexture ? 0.88 : 0.35;
    } else if (isNight) {
      this.cloudMaterial.color.setHex(0x283252);
      this.cloudMaterial.opacity = this.cloudTexture ? 0.72 : 0.28;
    } else {
      this.cloudMaterial.color.setHex(0xf8fcff);
      this.cloudMaterial.opacity = this.cloudTexture ? 0.84 : 0.32;
    }

    const vx = this.currentWindDir.x * this.currentWindSpeed * 0.65;
    const vz = this.currentWindDir.y * this.currentWindSpeed * 0.65;

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const idx = i * 3;
      const speedMul = this.cloudSpeedFactors[i] ?? 1.0;
      let cx = (this.cloudPositions[idx] ?? 0) + vx * speedMul * dt;
      const cy = this.cloudPositions[idx + 1] ?? 195;
      let cz = (this.cloudPositions[idx + 2] ?? 0) + vz * speedMul * dt;

      if (cx > CLOUD_WRAP_XZ) cx -= CLOUD_WRAP_XZ * 2;
      else if (cx < -CLOUD_WRAP_XZ) cx += CLOUD_WRAP_XZ * 2;
      if (cz > CLOUD_WRAP_XZ) cz -= CLOUD_WRAP_XZ * 2;
      else if (cz < -CLOUD_WRAP_XZ) cz += CLOUD_WRAP_XZ * 2;

      this.cloudPositions[idx] = cx;
      this.cloudPositions[idx + 2] = cz;

      this.cloudDummy.position.set(cx, cy, cz);
      this.cloudDummy.scale.set(
        this.cloudScales[idx] ?? 80,
        this.cloudScales[idx + 1] ?? 32,
        1
      );
      this.cloudDummy.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
      this.cloudDummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, this.cloudDummy.matrix);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
  }

  private updateEnvironmentTexture(force: boolean): void {
    const hour = this.timeOfDayState.hour;
    const rain = this.currentRainIntensity;
    if (
      !force &&
      Math.abs(hour - this.lastEnvUpdateHour) < 0.25 &&
      Math.abs(rain - this.lastEnvUpdateRain) < 0.25
    ) {
      return;
    }
    this.lastEnvUpdateHour = hour;
    this.lastEnvUpdateRain = rain;

    const zR = this.currentZenithColor.r;
    const zG = this.currentZenithColor.g;
    const zB = this.currentZenithColor.b;
    const mR = this.currentMidColor.r;
    const mG = this.currentMidColor.g;
    const mB = this.currentMidColor.b;
    const hR = this.currentHorizonColor.r;
    const hG = this.currentHorizonColor.g;
    const hB = this.currentHorizonColor.b;
    const sR = this.currentSunColor.r;
    const sG = this.currentSunColor.g;
    const sB = this.currentSunColor.b;
    const gR = this.hemiLight.groundColor.r * 0.38;
    const gG = this.hemiLight.groundColor.g * 0.38;
    const gB = this.hemiLight.groundColor.b * 0.38;

    const sunX = this.sunDirection.x;
    const sunY = this.sunDirection.y;
    const sunZ = this.sunDirection.z;
    const neon = this.timeOfDayState.neonIntensity * (1 - rain * 0.35);

    const data = this.envData;
    for (let y = 0; y < ENV_HEIGHT; y++) {
      // Equirectangular v in [0, 1] -> elevation phi in [-PI/2, +PI/2]
      const v = (y + 0.5) / ENV_HEIGHT;
      const phi = (v - 0.5) * Math.PI;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      let baseR: number;
      let baseG: number;
      let baseB: number;

      if (sinPhi >= 0) {
        if (sinPhi < 0.28) {
          const t = sinPhi / 0.28;
          baseR = lerp(hR, mR, t);
          baseG = lerp(hG, mG, t);
          baseB = lerp(hB, mB, t);
        } else {
          const t = (sinPhi - 0.28) / 0.72;
          baseR = lerp(mR, zR, t);
          baseG = lerp(mG, zG, t);
          baseB = lerp(mB, zB, t);
        }
      } else {
        const downT = Math.min(1, -sinPhi * 2.6);
        baseR = lerp(hR * 0.32, gR, downT);
        baseG = lerp(hG * 0.32, gG, downT);
        baseB = lerp(hB * 0.32, gB, downT);
      }

      // Subtle coastal horizon glow band (clean warm/neon skyline reflections)
      const horizonBand = Math.exp(-sinPhi * sinPhi * 110.0) * neon * 0.38;

      for (let x = 0; x < ENV_WIDTH; x++) {
        const u = (x + 0.5) / ENV_WIDTH;
        const theta = (u - 0.5) * Math.PI * 2;
        const dx = cosPhi * Math.cos(theta);
        const dy = sinPhi;
        const dz = cosPhi * Math.sin(theta);

        const sunDot = Math.max(0, dx * sunX + dy * sunY + dz * sunZ);
        const sunGlow = Math.pow(sunDot, 22) * 0.62 + Math.pow(sunDot, 220) * 2.2;
        const sunAtten = 1 - rain * 0.8;

        const neonWave = 0.5 + 0.5 * Math.sin(theta * 3.0 + 0.7);
        const neonR = horizonBand * lerp(0.15, 1.0, neonWave);
        const neonG = horizonBand * lerp(0.95, 0.18, neonWave);
        const neonB = horizonBand * lerp(1.0, 0.85, neonWave);

        const r = Math.min(1, baseR + sR * sunGlow * sunAtten + neonR);
        const g = Math.min(1, baseG + sG * sunGlow * sunAtten + neonG);
        const b = Math.min(1, baseB + sB * sunGlow * sunAtten + neonB);

        const offset = (y * ENV_WIDTH + x) * 4;
        data[offset] = Math.round(r * 255);
        data[offset + 1] = Math.round(g * 255);
        data[offset + 2] = Math.round(b * 255);
        data[offset + 3] = 255;
      }
    }

    this.envTexture.needsUpdate = true;
    (this.envTexture as THREE.Texture & { needsPMREMUpdate?: boolean }).needsPMREMUpdate = true;
  }

  private updateWetAsphaltMaterials(): void {
    const childCount = this.scene.children.length;
    if (childCount !== this.lastWetScanChildCount) {
      this.lastWetScanChildCount = childCount;
      this.inspectObjectForWetMaterials(this.scene);
    }

    const wet = this.currentRoadWetness;
    for (const [mat, base] of this.wetMaterials) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      mat.roughness = lerp(base.roughness, 0.08, wet);
      mat.metalness = lerp(base.metalness, Math.max(base.metalness, 0.30), wet);
      mat.envMapIntensity = lerp(base.envMapIntensity, 3.2, wet);
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = lerp(base.clearcoat, 0.95, wet);
        mat.clearcoatRoughness = lerp(base.clearcoatRoughness, 0.04, wet);
      }
    }
  }

  private updateNeonSigns(elapsedSeconds: number): void {
    const baseBoost = 1.15 + this.timeOfDayState.neonIntensity * 1.45;
    for (const entry of this.neonSigns.values()) {
      const { descriptor, material, pointLight } = entry;
      let patternFactor = 1.0;

      if (descriptor.flickerPattern === 'pulse') {
        patternFactor = 0.72 + 0.28 * Math.sin(elapsedSeconds * 3.2 + descriptor.position.x * 0.1);
      } else if (descriptor.flickerPattern === 'broken_buzz') {
        const buzz = Math.sin(elapsedSeconds * 37.0 + descriptor.position.z) * Math.sin(elapsedSeconds * 13.0);
        patternFactor = buzz > 0.68 ? 0.18 : 1.0;
      }

      const intensity = Math.max(1.1, descriptor.emissiveStrength * baseBoost * patternFactor);
      material.emissiveIntensity = intensity;
      if (pointLight) {
        pointLight.intensity = descriptor.emissiveStrength * this.timeOfDayState.neonIntensity * 1.6 * patternFactor;
      }
    }
  }

  public dispose(): void {
    for (const signId of [...this.neonSigns.keys()]) {
      this.unregisterNeonSign(signId);
    }
    for (const lightId of [...this.dynamicLights.keys()]) {
      this.removeDynamicLight(lightId);
    }

    this.scene.remove(
      this.rainMesh,
      this.cloudMesh,
      this.skyMesh,
      this.sunDiscMesh,
      this.sunLight,
      this.sunLight.target,
      this.lightningLight,
      this.hemiLight,
      this.ambientLight
    );

    if (this.scene.environment === this.envTexture) {
      this.scene.environment = null;
    }
    this.envTexture.dispose();

    this.rainMesh.geometry.dispose();
    this.rainMaterial.dispose();
    this.cloudMesh.geometry.dispose();
    this.cloudMaterial.dispose();
    if (this.cloudTexture) {
      this.cloudTexture.dispose();
    }
    this.sunDiscMesh.geometry.dispose();
    this.sunDiscMaterial.dispose();
    this.skyMesh.geometry.dispose();
    if (Array.isArray(this.skyMesh.material)) {
      for (const m of this.skyMesh.material) m.dispose();
    } else {
      this.skyMesh.material.dispose();
    }

    this.sunLight.dispose();
    this.lightningLight.dispose();
    this.hemiLight.dispose();
    this.ambientLight.dispose();
    this.wetMaterials.clear();
  }
}
