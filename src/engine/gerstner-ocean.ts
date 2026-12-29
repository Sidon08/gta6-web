import * as THREE from 'three';
import { WORLD_BOUNDS } from '../core/contracts/index.js';
import type { OceanSurfaceSample, Vec2, Vec3 } from '../core/contracts/index.js';

export interface GerstnerWaveOctave {
  readonly dirX: number;
  readonly dirZ: number;
  readonly wavelength: number;
  readonly amplitude: number;
  readonly steepness: number;
  readonly speedScale: number;
  readonly waveNumber: number;
  readonly angularFreq: number;
}

const GRAVITY = 9.81;
const TWO_PI = Math.PI * 2;

function createOctave(
  rawDirX: number,
  rawDirZ: number,
  wavelength: number,
  amplitude: number,
  steepness: number,
  speedScale: number
): GerstnerWaveOctave {
  const len = Math.hypot(rawDirX, rawDirZ) || 1;
  const dirX = rawDirX / len;
  const dirZ = rawDirZ / len;
  const waveNumber = TWO_PI / wavelength;
  const angularFreq = Math.sqrt(GRAVITY * waveNumber) * speedScale;
  return {
    dirX,
    dirZ,
    wavelength,
    amplitude,
    steepness,
    speedScale,
    waveNumber,
    angularFreq,
  };
}

/**
 * 4-octave directional Gerstner wave spectrum shared identically between
 * CPU physics/buoyancy sampling and GPU vertex/fragment shaders.
 */
export const GERSTNER_WAVES: readonly [
  GerstnerWaveOctave,
  GerstnerWaveOctave,
  GerstnerWaveOctave,
  GerstnerWaveOctave,
] = [
  createOctave(-0.88, 0.47, 38.0, 0.55, 0.36, 1.0),
  createOctave(-0.72, -0.69, 21.0, 0.3, 0.32, 1.12),
  createOctave(-0.96, -0.28, 11.5, 0.15, 0.28, 1.25),
  createOctave(-0.55, 0.83, 5.8, 0.07, 0.24, 1.4),
] as const;

export const OCEAN_BASE_LEVEL_Y = 0.0;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes shoreline attenuation factor matching the GPU shader.
 * Attenuates wave height smoothly as waves approach Ocean Beach (X = 340m).
 */
export function computeShorelineAttenuation(worldX: number): number {
  const shorelineX = WORLD_BOUNDS.OCEAN_SHORELINE_X;
  return 0.08 + 0.92 * smoothstep(shorelineX - 15, shorelineX + 45, worldX);
}

/**
 * Exact CPU evaluation of the 4-octave Gerstner ocean surface.
 * Matches both WebGL2 GLSL and WebGPU TSL shaders.
 */
export function evaluateGerstnerOcean(
  worldX: number,
  worldZ: number,
  timeSeconds: number,
  waveAmplitudeScale = 1.0
): OceanSurfaceSample {
  const shoreScale = computeShorelineAttenuation(worldX);
  const ampScale = waveAmplitudeScale * shoreScale;

  let dispX = 0;
  let dispY = 0;
  let dispZ = 0;

  let normX = 0;
  let normY = 1;
  let normZ = 0;

  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const wave = GERSTNER_WAVES[i]!;
    const a = wave.amplitude * ampScale;
    const k = wave.waveNumber;
    const w = wave.angularFreq;
    const q = wave.steepness;

    const phase = k * (wave.dirX * worldX + wave.dirZ * worldZ) - w * timeSeconds;
    const cosP = Math.cos(phase);
    const sinP = Math.sin(phase);

    const qa = q * a;
    dispX += wave.dirX * qa * cosP;
    dispZ += wave.dirZ * qa * cosP;
    dispY += a * sinP;

    const ka = k * a;
    normX -= wave.dirX * ka * cosP;
    normZ -= wave.dirZ * ka * cosP;
    normY -= k * qa * sinP;
  }

  const invLen = 1 / (Math.hypot(normX, normY, normZ) || 1);
  const normal: Vec3 = {
    x: normX * invLen,
    y: normY * invLen,
    z: normZ * invLen,
  };

  // Shoreline & crest foam factor in [0, 1]
  const shorelineX = WORLD_BOUNDS.OCEAN_SHORELINE_X;
  const shoreDist = Math.abs(worldX - (shorelineX + dispX));
  const shoreBand = 1 - smoothstep(2.0, 24.0, shoreDist);
  const crestFactor = smoothstep(0.32, 0.95, dispY / Math.max(0.25, waveAmplitudeScale));
  const foamPulse = 0.5 + 0.5 * Math.sin(worldZ * 0.14 - timeSeconds * 1.9 + dispY * 3.0);
  const foamFactor = Math.max(0, Math.min(1, shoreBand * (0.55 + 0.45 * foamPulse) + crestFactor * 0.55));

  const horizontalDisplacement: Vec2 = { x: dispX, y: dispZ };

  return {
    heightMeters: OCEAN_BASE_LEVEL_Y + dispY,
    normal,
    foamFactor,
    horizontalDisplacement,
  };
}

export interface OceanUniformState {
  timeSeconds: number;
  waveAmplitudeScale: number;
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  horizonColor: THREE.Color;
  deepColor: THREE.Color;
  shallowColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
}

export interface OceanMeshController {
  readonly mesh: THREE.Mesh;
  update(state: OceanUniformState): void;
  dispose(): void;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveAmpScale;
  uniform float uShorelineX;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vWaveHeight;
  varying float vShoreBand;

  float gerstnerShoreScale(float wx) {
    float t = clamp((wx - (uShorelineX - 15.0)) / 60.0, 0.0, 1.0);
    float s = t * t * (3.0 - 2.0 * t);
    return 0.08 + 0.92 * s;
  }

  void main() {
    vec4 baseWorld = modelMatrix * vec4(position, 1.0);
    float wx = baseWorld.x;
    float wz = baseWorld.z;

    float ampScale = uWaveAmpScale * gerstnerShoreScale(wx);

    vec3 disp = vec3(0.0);
    vec3 n = vec3(0.0, 1.0, 0.0);

    // Octave 0
    {
      vec2 d = vec2(${GERSTNER_WAVES[0].dirX.toFixed(6)}, ${GERSTNER_WAVES[0].dirZ.toFixed(6)});
      float k = ${GERSTNER_WAVES[0].waveNumber.toFixed(6)};
      float w = ${GERSTNER_WAVES[0].angularFreq.toFixed(6)};
      float a = ${GERSTNER_WAVES[0].amplitude.toFixed(6)} * ampScale;
      float q = ${GERSTNER_WAVES[0].steepness.toFixed(6)};
      float p = k * (d.x * wx + d.y * wz) - w * uTime;
      float cp = cos(p);
      float sp = sin(p);
      float qa = q * a;
      disp.x += d.x * qa * cp;
      disp.z += d.y * qa * cp;
      disp.y += a * sp;
      float ka = k * a;
      n.x -= d.x * ka * cp;
      n.z -= d.y * ka * cp;
      n.y -= k * qa * sp;
    }

    // Octave 1
    {
      vec2 d = vec2(${GERSTNER_WAVES[1].dirX.toFixed(6)}, ${GERSTNER_WAVES[1].dirZ.toFixed(6)});
      float k = ${GERSTNER_WAVES[1].waveNumber.toFixed(6)};
      float w = ${GERSTNER_WAVES[1].angularFreq.toFixed(6)};
      float a = ${GERSTNER_WAVES[1].amplitude.toFixed(6)} * ampScale;
      float q = ${GERSTNER_WAVES[1].steepness.toFixed(6)};
      float p = k * (d.x * wx + d.y * wz) - w * uTime;
      float cp = cos(p);
      float sp = sin(p);
      float qa = q * a;
      disp.x += d.x * qa * cp;
      disp.z += d.y * qa * cp;
      disp.y += a * sp;
      float ka = k * a;
      n.x -= d.x * ka * cp;
      n.z -= d.y * ka * cp;
      n.y -= k * qa * sp;
    }

    // Octave 2
    {
      vec2 d = vec2(${GERSTNER_WAVES[2].dirX.toFixed(6)}, ${GERSTNER_WAVES[2].dirZ.toFixed(6)});
      float k = ${GERSTNER_WAVES[2].waveNumber.toFixed(6)};
      float w = ${GERSTNER_WAVES[2].angularFreq.toFixed(6)};
      float a = ${GERSTNER_WAVES[2].amplitude.toFixed(6)} * ampScale;
      float q = ${GERSTNER_WAVES[2].steepness.toFixed(6)};
      float p = k * (d.x * wx + d.y * wz) - w * uTime;
      float cp = cos(p);
      float sp = sin(p);
      float qa = q * a;
      disp.x += d.x * qa * cp;
      disp.z += d.y * qa * cp;
      disp.y += a * sp;
      float ka = k * a;
      n.x -= d.x * ka * cp;
      n.z -= d.y * ka * cp;
      n.y -= k * qa * sp;
    }

    // Octave 3
    {
      vec2 d = vec2(${GERSTNER_WAVES[3].dirX.toFixed(6)}, ${GERSTNER_WAVES[3].dirZ.toFixed(6)});
      float k = ${GERSTNER_WAVES[3].waveNumber.toFixed(6)};
      float w = ${GERSTNER_WAVES[3].angularFreq.toFixed(6)};
      float a = ${GERSTNER_WAVES[3].amplitude.toFixed(6)} * ampScale;
      float q = ${GERSTNER_WAVES[3].steepness.toFixed(6)};
      float p = k * (d.x * wx + d.y * wz) - w * uTime;
      float cp = cos(p);
      float sp = sin(p);
      float qa = q * a;
      disp.x += d.x * qa * cp;
      disp.z += d.y * qa * cp;
      disp.y += a * sp;
      float ka = k * a;
      n.x -= d.x * ka * cp;
      n.z -= d.y * ka * cp;
      n.y -= k * qa * sp;
    }

    vec3 finalWorld = baseWorld.xyz + disp;
    vWorldPos = finalWorld;
    vWorldNormal = normalize(n);
    vWaveHeight = disp.y;

    float shoreDist = abs(wx - (uShorelineX + disp.x));
    vShoreBand = 1.0 - smoothstep(2.0, 24.0, shoreDist);

    gl_Position = projectionMatrix * viewMatrix * vec4(finalWorld, 1.0);
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveAmpScale;
  uniform float uShorelineX;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vWaveHeight;
  varying float vShoreBand;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDirection);

    // Subtle high-frequency normal micro-ripples
    vec2 uvA = vWorldPos.xz * 0.28 + vec2(-uTime * 0.35, uTime * 0.18);
    vec2 uvB = vWorldPos.xz * 0.62 + vec2(-uTime * 0.22, -uTime * 0.41);
    float r1 = noise2(uvA) - 0.5;
    float r2 = noise2(uvB) - 0.5;
    N = normalize(N + vec3(r1 * 0.08, 0.0, r2 * 0.08));

    // Depth color gradient from crisp Atlantic turquoise shallows to deep cobalt
    float depthBlend = smoothstep(uShorelineX, uShorelineX + 145.0, vWorldPos.x);
    vec3 shallowTurquoise = mix(uShallowColor, vec3(0.09, 0.78, 0.84), 0.35);
    vec3 deepCobalt = mix(uDeepColor, vec3(0.03, 0.17, 0.42), 0.38);
    vec3 waterBase = mix(shallowTurquoise, deepCobalt, depthBlend);

    // Subsurface tropical turquoise scatter on wave crests
    float sss = pow(max(0.0, dot(V, -L + N * 0.45)), 3.0) * smoothstep(-0.1, 0.55, vWaveHeight);
    waterBase += shallowTurquoise * sss * 0.52;

    // Schlick Fresnel sky reflection
    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 4.5);
    vec3 reflDir = reflect(-V, N);
    float skyGrad = clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 skyReflect = mix(uHorizonColor, uSkyColor, pow(skyGrad, 0.62));

    // Specular sun/moon glints (crisp glitter)
    vec3 H = normalize(L + V);
    float specSharp = pow(max(dot(N, H), 0.0), 260.0) * max(L.y + 0.22, 0.0);
    float specBroad = pow(max(dot(N, H), 0.0), 40.0) * max(L.y + 0.15, 0.0);
    vec3 sunGlint = uSunColor * (specSharp * 3.0 + specBroad * 0.45);

    vec3 color = mix(waterBase, skyReflect, fresnel * 0.90) + sunGlint;

    // Procedural shoreline & crest surf foam
    float foamNoise = noise2(vWorldPos.xz * 0.50 + vec2(uTime * 0.58, -uTime * 0.34));
    float foamPulse = 0.5 + 0.5 * sin(vWorldPos.z * 0.14 - uTime * 1.9 + vWaveHeight * 3.0);
    float crest = smoothstep(0.24, 0.85, vWaveHeight / max(0.25, uWaveAmpScale));
    float foamMask = clamp(vShoreBand * (0.68 + 0.52 * foamPulse) + crest * 0.66, 0.0, 1.0);
    float foamPattern = smoothstep(0.16, 0.68, foamMask * (0.72 + 0.7 * foamNoise));
    vec3 foamColor = mix(vec3(0.97, 0.99, 1.0), uHorizonColor, 0.12);
    color = mix(color, foamColor, foamPattern * 0.95);

    // Exponential squared scene fog
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    // Alpha fade smoothly at wet sand edge
    float shoreAlpha = smoothstep(uShorelineX - 10.0, uShorelineX + 4.0, vWorldPos.x);
    gl_FragColor = vec4(color, clamp(0.86 + foamPattern * 0.14, 0.0, 1.0) * shoreAlpha);
  }
`;

function createOceanGeometry(): THREE.PlaneGeometry {
  // Covers Atlantic sector + extended horizon: X in [325, 1925], Z in [-1400, 1400]
  const width = 1600;
  const depth = 2800;
  const geometry = new THREE.PlaneGeometry(width, depth, 140, 180);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(325 + width * 0.5, OCEAN_BASE_LEVEL_Y, 0);
  return geometry;
}

/**
 * Creates the Ocean mesh using GLSL ShaderMaterial on WebGL2/headless,
 * or TSL-compatible MeshStandardNodeMaterial on WebGPU.
 */
export async function createOceanMeshController(
  isWebGPU: boolean
): Promise<OceanMeshController> {
  const geometry = createOceanGeometry();

  if (isWebGPU) {
    try {
      const [webgpuMod, tsl] = await Promise.all([
        import('three/webgpu'),
        import('three/tsl'),
      ]);

      const uTime = tsl.uniform(0);
      const uWaveAmpScale = tsl.uniform(1.0);
      const uShallowColor = tsl.uniform(new THREE.Color(0x16b8c4));
      const uDeepColor = tsl.uniform(new THREE.Color(0x04395e));

      // Use positionGeometry (ocean mesh sits at world origin) so positionNode does not create a circular dependency on positionLocal.
      const basePos = tsl.positionGeometry;
      const shoreT = tsl.clamp(
        basePos.x.sub(WORLD_BOUNDS.OCEAN_SHORELINE_X - 15).div(60.0),
        0.0,
        1.0
      );
      const shoreSmooth = shoreT.mul(shoreT).mul(tsl.float(3.0).sub(shoreT.mul(2.0)));
      const ampScale = uWaveAmpScale.mul(tsl.float(0.08).add(shoreSmooth.mul(0.92)));

      let dispX = tsl.float(0.0);
      let dispY = tsl.float(0.0);
      let dispZ = tsl.float(0.0);
      let normX = tsl.float(0.0);
      let normY = tsl.float(1.0);
      let normZ = tsl.float(0.0);

      for (const wave of GERSTNER_WAVES) {
        const a = ampScale.mul(wave.amplitude);
        const phase = basePos.x
          .mul(wave.dirX)
          .add(basePos.z.mul(wave.dirZ))
          .mul(wave.waveNumber)
          .sub(uTime.mul(wave.angularFreq));
        const cp = tsl.cos(phase);
        const sp = tsl.sin(phase);
        const qa = a.mul(wave.steepness);
        const ka = a.mul(wave.waveNumber);

        dispX = dispX.add(cp.mul(qa).mul(wave.dirX));
        dispZ = dispZ.add(cp.mul(qa).mul(wave.dirZ));
        dispY = dispY.add(sp.mul(a));

        normX = normX.sub(cp.mul(ka).mul(wave.dirX));
        normZ = normZ.sub(cp.mul(ka).mul(wave.dirZ));
        normY = normY.sub(sp.mul(qa).mul(wave.waveNumber));
      }

      const material = new webgpuMod.MeshStandardNodeMaterial({
        roughness: 0.05,
        metalness: 0.32,
        transparent: true,
      });

      material.positionNode = basePos.add(tsl.vec3(dispX, dispY, dispZ));
      material.normalNode = tsl.normalize(tsl.vec3(normX, normY, normZ));

      const fragWorld = tsl.positionWorld;
      const depthBlend = tsl.smoothstep(
        WORLD_BOUNDS.OCEAN_SHORELINE_X,
        WORLD_BOUNDS.OCEAN_SHORELINE_X + 135,
        fragWorld.x
      );
      const turquoise = uShallowColor.mul(tsl.vec3(1.08, 1.15, 1.12));
      const cobaltDeep = uDeepColor.mul(tsl.vec3(0.75, 0.88, 1.24));
      const baseWaterColor = tsl.mix(turquoise, cobaltDeep, depthBlend);

      const shoreDist = tsl.abs(fragWorld.x.sub(WORLD_BOUNDS.OCEAN_SHORELINE_X));
      const surfRipple = tsl.float(0.5).add(
        tsl.sin(fragWorld.z.mul(0.18).sub(uTime.mul(2.1))).mul(0.5)
      );
      const shoreBand = tsl.float(1.0).sub(tsl.smoothstep(1.5, 26.0, shoreDist));
      const crest = tsl.smoothstep(0.24, 0.85, fragWorld.y.div(tsl.max(0.25, uWaveAmpScale)));
      const foamMix = tsl.clamp(
        shoreBand.mul(tsl.float(0.68).add(surfRipple.mul(0.48))).add(crest.mul(0.66)),
        0.0,
        1.0
      );
      material.colorNode = tsl.mix(baseWaterColor, tsl.vec3(0.97, 0.99, 1.0), foamMix);

      const shoreAlpha = tsl.smoothstep(
        WORLD_BOUNDS.OCEAN_SHORELINE_X - 10,
        WORLD_BOUNDS.OCEAN_SHORELINE_X + 4,
        fragWorld.x
      );
      material.opacityNode = shoreAlpha.mul(tsl.float(0.9));

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'gerstner_ocean_webgpu';
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;

      return {
        mesh,
        update(state: OceanUniformState): void {
          uTime.value = state.timeSeconds;
          uWaveAmpScale.value = state.waveAmplitudeScale;
          uShallowColor.value.copy(state.shallowColor);
          uDeepColor.value.copy(state.deepColor);
        },
        dispose(): void {
          geometry.dispose();
          material.dispose();
        },
      };
    } catch {
      // Fall through to standard material if TSL compilation fails
    }
  }

  const uniforms = {
    uTime: { value: 0 },
    uWaveAmpScale: { value: 1.0 },
    uShorelineX: { value: WORLD_BOUNDS.OCEAN_SHORELINE_X },
    uSunDirection: { value: new THREE.Vector3(0.5, 0.7, 0.3) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSkyColor: { value: new THREE.Color(0x00b4d8) },
    uHorizonColor: { value: new THREE.Color(0x90e0ef) },
    uDeepColor: { value: new THREE.Color(0x033859) },
    uShallowColor: { value: new THREE.Color(0x14b8c4) },
    uFogColor: { value: new THREE.Color(0x7ad7e6) },
    uFogDensity: { value: 0.00055 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: OCEAN_VERTEX_SHADER,
    fragmentShader: OCEAN_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'gerstner_ocean_webgl2';
  mesh.frustumCulled = false;

  return {
    mesh,
    update(state: OceanUniformState): void {
      uniforms.uTime.value = state.timeSeconds;
      uniforms.uWaveAmpScale.value = state.waveAmplitudeScale;
      uniforms.uSunDirection.value.copy(state.sunDirection);
      uniforms.uSunColor.value.copy(state.sunColor);
      uniforms.uSkyColor.value.copy(state.skyColor);
      uniforms.uHorizonColor.value.copy(state.horizonColor);
      uniforms.uDeepColor.value.copy(state.deepColor);
      uniforms.uShallowColor.value.copy(state.shallowColor);
      uniforms.uFogColor.value.copy(state.fogColor);
      uniforms.uFogDensity.value = state.fogDensity;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
