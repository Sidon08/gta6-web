import * as THREE from 'three';
import type {
  CameraState,
  CameraTransitionRequest,
  DynamicLightDescriptor,
  EntityId,
  GraphicsSettings,
  IRenderEngine,
  NeonSignDescriptor,
  OceanSurfaceSample,
  Quat,
  RendererBackend,
  RenderEngineConfig,
  TimeOfDayState,
  Vec3,
  WeatherState,
  WeatherType,
} from '../core/contracts/index.js';
import { AtmosphereController } from './atmosphere.js';
import { CameraController } from './camera-controller.js';
import {
  createOceanMeshController,
  evaluateGerstnerOcean,
  type OceanMeshController,
  type OceanUniformState,
} from './gerstner-ocean.js';
import {
  createWebGLPostProcessing,
  createWebGPUPostProcessing,
  type PostProcessingPipeline,
} from './post-processing.js';

interface TracerPoolSlot {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  remainingSeconds: number;
}

interface SparkPoolSlot {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  remainingSeconds: number;
  totalSeconds: number;
  startScale: number;
  endScale: number;
}

interface SmokePoolSlot {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  remainingSeconds: number;
  totalSeconds: number;
  velX: number;
  velY: number;
  velZ: number;
  baseOpacity: number;
}

const TRACER_POOL_SIZE = 24;
const TRACER_LIFETIME_SEC = 0.12;
const MUZZLE_FLASH_LIFETIME_SEC = 0.06;
const SPARK_POOL_SIZE = 16;
const SMOKE_POOL_SIZE = 10;
const SMOKE_PUFF_LIFETIME_SEC = 0.78;

interface GenericRendererLike {
  domElement: HTMLCanvasElement;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  shadowMap: {
    enabled: boolean;
    type?: unknown;
  };
  info: {
    render: {
      calls?: number;
      drawCalls?: number;
      triangles: number;
    };
  };
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  dispose(): void;
}

export class RenderEngine implements IRenderEngine {
  public readonly name = 'RenderEngine';

  private readonly config: RenderEngineConfig;
  private readonly scene: THREE.Scene;
  private readonly cameraController: CameraController;
  private atmosphere: AtmosphereController;
  private oceanController: OceanMeshController | null = null;
  private postProcessing: PostProcessingPipeline | null = null;

  private renderer: GenericRendererLike | null = null;

  private _backend: RendererBackend = 'webgl2';
  private _isHeadless = false;
  private _drawCallsLastFrame = 0;
  private _trianglesLastFrame = 0;
  private _elapsedSeconds = 0;
  private _viewportWidth = 1280;
  private _viewportHeight = 720;
  private _devicePixelRatio = 1;
  private _graphicsSettings: GraphicsSettings;
  private _initialized = false;

  private readonly entityMeshes = new Map<EntityId, THREE.Object3D>();
  private readonly tracerGeo = new THREE.BoxGeometry(0.045, 0.045, 1);
  private readonly tracerPool: TracerPoolSlot[] = [];
  private tracerCursor = 0;
  private readonly muzzleFlashLight: THREE.PointLight;
  private readonly muzzleFlashGeo = new THREE.SphereGeometry(0.15, 8, 6);
  private readonly muzzleFlashMat: THREE.MeshBasicMaterial;
  private readonly muzzleFlashMesh: THREE.Mesh;
  private muzzleFlashRemaining = 0;

  private readonly sparkGeo = new THREE.SphereGeometry(0.2, 8, 6);
  private readonly sparkPool: SparkPoolSlot[] = [];
  private sparkCursor = 0;
  private readonly explosionLight: THREE.PointLight;
  private explosionLightRemaining = 0;

  private readonly smokeGeo = new THREE.SphereGeometry(0.28, 7, 6);
  private readonly smokePool: SmokePoolSlot[] = [];
  private smokeCursor = 0;
  private smokeEmitActive = false;
  private smokeEmitX = 0;
  private smokeEmitY = 0;
  private smokeEmitZ = 0;
  private smokeEmitIntensity = 0;
  private smokeEmitCooldown = 0;

  private readonly headlightLeft: THREE.SpotLight;
  private readonly headlightRight: THREE.SpotLight;
  private readonly headlightTargetLeft = new THREE.Object3D();
  private readonly headlightTargetRight = new THREE.Object3D();

  private readonly nitroConeGeo: THREE.ConeGeometry;
  private readonly nitroCoreGeo: THREE.ConeGeometry;
  private readonly nitroFlameMat: THREE.MeshBasicMaterial;
  private readonly nitroCoreMat: THREE.MeshBasicMaterial;
  private readonly nitroFlameLeft: THREE.Mesh;
  private readonly nitroFlameRight: THREE.Mesh;
  private readonly nitroCoreLeft: THREE.Mesh;
  private readonly nitroCoreRight: THREE.Mesh;
  private readonly oceanUniformState: OceanUniformState = {
    timeSeconds: 0,
    waveAmplitudeScale: 1,
    sunDirection: new THREE.Vector3(0.4, 0.8, 0.3),
    sunColor: new THREE.Color(0xfff5e4),
    skyColor: new THREE.Color(0x00b4d8),
    horizonColor: new THREE.Color(0x90e0ef),
    deepColor: new THREE.Color(0x034066),
    shallowColor: new THREE.Color(0x14c9cb),
    fogColor: new THREE.Color(0x84d9e8),
    fogDensity: 0.00042,
  };

  constructor(config: RenderEngineConfig) {
    this.config = config;
    this._graphicsSettings = { ...config.initialQuality };

    const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 720;
    const width =
      config.canvas?.clientWidth ||
      (typeof window === 'undefined' ? config.canvas?.width : 0) ||
      fallbackW;
    const height =
      config.canvas?.clientHeight ||
      (typeof window === 'undefined' ? config.canvas?.height : 0) ||
      fallbackH;
    this._viewportWidth = Math.max(1, width);
    this._viewportHeight = Math.max(1, height);
    this._devicePixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.scene = new THREE.Scene();
    this.cameraController = new CameraController(this._viewportWidth / this._viewportHeight);
    this.atmosphere = new AtmosphereController(
      this.scene,
      false,
      config.initialTimeHour,
      config.initialWeather
    );

    // Pre-allocate pooled Combat VFX (zero per-frame heap allocations)
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe484,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.tracerPool.push({ mesh, material: mat, remainingSeconds: 0 });
    }

    this.muzzleFlashLight = new THREE.PointLight(0xffb84d, 0, 12, 2);
    this.muzzleFlashLight.visible = false;
    this.scene.add(this.muzzleFlashLight);

    this.muzzleFlashMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      toneMapped: false,
    });
    this.muzzleFlashMesh = new THREE.Mesh(this.muzzleFlashGeo, this.muzzleFlashMat);
    this.muzzleFlashMesh.visible = false;
    this.muzzleFlashMesh.frustumCulled = false;
    this.scene.add(this.muzzleFlashMesh);

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffc864,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.sparkPool.push({
        mesh,
        material: mat,
        remainingSeconds: 0,
        totalSeconds: 0.2,
        startScale: 0.4,
        endScale: 1.8,
      });
    }

    this.explosionLight = new THREE.PointLight(0xff8c33, 0, 28, 2);
    this.explosionLight.visible = false;
    this.scene.add(this.explosionLight);

    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x3b3f46,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.smokeGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.smokePool.push({
        mesh,
        material: mat,
        remainingSeconds: 0,
        totalSeconds: SMOKE_PUFF_LIFETIME_SEC,
        velX: 0,
        velY: 1.8,
        velZ: 0,
        baseOpacity: 0.45,
      });
    }

    // Pre-allocated Vehicle Headlights (2 SpotLights)
    this.headlightLeft = new THREE.SpotLight(0xfff4d6, 0, 48, 0.52, 0.45, 2);
    this.headlightLeft.visible = false;
    this.headlightLeft.target = this.headlightTargetLeft;
    this.scene.add(this.headlightLeft, this.headlightTargetLeft);

    this.headlightRight = new THREE.SpotLight(0xfff4d6, 0, 48, 0.52, 0.45, 2);
    this.headlightRight.visible = false;
    this.headlightRight.target = this.headlightTargetRight;
    this.scene.add(this.headlightRight, this.headlightTargetRight);

    // Pre-allocated Twin Nitro Exhaust Flames (layered warm amber core + soft blue-cyan outer cone <= 0.85m)
    this.nitroConeGeo = new THREE.ConeGeometry(0.11, 0.78, 10);
    this.nitroConeGeo.rotateX(Math.PI / 2);
    this.nitroConeGeo.translate(0, 0, 0.39);
    this.nitroFlameMat = new THREE.MeshBasicMaterial({
      color: 0x38c8ff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      toneMapped: false,
    });

    this.nitroCoreGeo = new THREE.ConeGeometry(0.058, 0.5, 8);
    this.nitroCoreGeo.rotateX(Math.PI / 2);
    this.nitroCoreGeo.translate(0, 0, 0.25);
    this.nitroCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffa838,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      toneMapped: false,
    });

    this.nitroFlameLeft = new THREE.Mesh(this.nitroConeGeo, this.nitroFlameMat);
    this.nitroFlameLeft.visible = false;
    this.nitroFlameLeft.frustumCulled = false;
    this.nitroCoreLeft = new THREE.Mesh(this.nitroCoreGeo, this.nitroCoreMat);
    this.nitroCoreLeft.frustumCulled = false;
    this.nitroFlameLeft.add(this.nitroCoreLeft);

    this.nitroFlameRight = new THREE.Mesh(this.nitroConeGeo, this.nitroFlameMat);
    this.nitroFlameRight.visible = false;
    this.nitroFlameRight.frustumCulled = false;
    this.nitroCoreRight = new THREE.Mesh(this.nitroCoreGeo, this.nitroCoreMat);
    this.nitroCoreRight.frustumCulled = false;
    this.nitroFlameRight.add(this.nitroCoreRight);

    this.scene.add(this.nitroFlameLeft, this.nitroFlameRight);
  }

  public get backend(): RendererBackend {
    return this._backend;
  }

  public get drawCallsLastFrame(): number {
    return this._drawCallsLastFrame;
  }

  public get trianglesLastFrame(): number {
    return this._trianglesLastFrame;
  }

  public get timeOfDay(): TimeOfDayState {
    return this.atmosphere.getTimeOfDay();
  }

  public get weather(): WeatherState {
    return this.atmosphere.getWeather();
  }

  public isHeadlessMode(): boolean {
    return this._isHeadless;
  }

  public getScene(): THREE.Scene {
    return this.scene;
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.cameraController.camera;
  }

  public async init(): Promise<void> {
    if (this._initialized) return;

    const canvas = this.config.canvas;
    let initializedWebGPU = false;

    if (this.config.preferWebGPU && this.canAttemptWebGPU(canvas)) {
      initializedWebGPU = await this.tryInitWebGPU(canvas);
    }

    if (!initializedWebGPU) {
      this.initWebGLOrHeadless(canvas);
    }

    // Re-create atmosphere if WebGPU mode requires vertex-colored sky dome
    if (this._backend === 'webgpu') {
      const currentHour = this.atmosphere.getTimeOfDay().hour;
      const currentScale = this.atmosphere.getTimeOfDay().timeScale;
      const currentWeather = this.atmosphere.getWeather().target;
      this.atmosphere.dispose();
      this.atmosphere = new AtmosphereController(this.scene, true, currentHour, currentWeather);
      this.atmosphere.setTimeOfDay(currentHour, currentScale);
    }

    this.atmosphere.setShadowMapSize(
      this._graphicsSettings.shadowMapSize,
      this._graphicsSettings.shadowsEnabled
    );

    this.oceanController = await createOceanMeshController(this._backend === 'webgpu');
    this.scene.add(this.oceanController.mesh);

    this.applyGraphicsSettings(this._graphicsSettings);
    this._initialized = true;
  }

  private canAttemptWebGPU(canvas: HTMLCanvasElement | undefined | null): boolean {
    if (!canvas) return false;
    if (typeof navigator === 'undefined') return false;
    const navWithGpu = navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } };
    return Boolean(navWithGpu.gpu && typeof navWithGpu.gpu.requestAdapter === 'function');
  }

  private async tryInitWebGPU(canvas: HTMLCanvasElement): Promise<boolean> {
    try {
      const navWithGpu = navigator as Navigator & { gpu: { requestAdapter: () => Promise<unknown> } };
      const adapter = await navWithGpu.gpu.requestAdapter();
      if (!adapter) {
        return false;
      }

      const webgpuMod = await import('three/webgpu');
      const gpuRenderer = new webgpuMod.WebGPURenderer({
        canvas,
        antialias: this._graphicsSettings.quality !== 'low',
        powerPreference: 'high-performance',
      });
      await gpuRenderer.init();

      gpuRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      gpuRenderer.toneMappingExposure = 1.12;
      gpuRenderer.shadowMap.enabled = this._graphicsSettings.shadowsEnabled;
      const effectiveDpr = this.computeEffectivePixelRatio();
      gpuRenderer.setPixelRatio(effectiveDpr);
      gpuRenderer.setSize(this._viewportWidth, this._viewportHeight, false);

      this.renderer = gpuRenderer as unknown as GenericRendererLike;
      this._backend = 'webgpu';
      this._isHeadless = false;

      this.postProcessing = await createWebGPUPostProcessing(
        gpuRenderer,
        this.scene,
        this.cameraController.camera,
        this._graphicsSettings.bloomEnabled
      );

      return true;
    } catch {
      return false;
    }
  }

  private initWebGLOrHeadless(canvas: HTMLCanvasElement | undefined | null): void {
    this._backend = 'webgl2';

    if (!canvas || typeof canvas.getContext !== 'function') {
      this._isHeadless = true;
      return;
    }

    let glContext: WebGL2RenderingContext | WebGLRenderingContext | null = null;
    try {
      glContext =
        (canvas.getContext('webgl2', {
          antialias: this._graphicsSettings.quality !== 'low',
          powerPreference: 'high-performance',
        }) as WebGL2RenderingContext | null) ??
        (canvas.getContext('webgl') as WebGLRenderingContext | null);
    } catch {
      glContext = null;
    }

    if (!glContext) {
      this._isHeadless = true;
      return;
    }

    try {
      const glRenderer = new THREE.WebGLRenderer({
        canvas,
        context: glContext,
        antialias: this._graphicsSettings.quality !== 'low',
        powerPreference: 'high-performance',
      });

      glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      glRenderer.toneMappingExposure = 1.12;
      glRenderer.outputColorSpace = THREE.SRGBColorSpace;
      glRenderer.shadowMap.enabled = this._graphicsSettings.shadowsEnabled;
      glRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const effectiveDpr = this.computeEffectivePixelRatio();
      glRenderer.setPixelRatio(effectiveDpr);
      glRenderer.setSize(this._viewportWidth, this._viewportHeight, false);

      this.renderer = glRenderer as unknown as GenericRendererLike;
      this._isHeadless = false;

      this.postProcessing = createWebGLPostProcessing(
        glRenderer,
        this.scene,
        this.cameraController.camera,
        this._viewportWidth,
        this._viewportHeight,
        effectiveDpr,
        this._graphicsSettings.bloomEnabled
      );
    } catch {
      this.renderer = null;
      this._isHeadless = true;
    }
  }

  private computeEffectivePixelRatio(): number {
    return Math.max(0.25, this._devicePixelRatio * this._graphicsSettings.renderScale);
  }

  public resize(width: number, height: number, devicePixelRatio: number): void {
    this._viewportWidth = Math.max(1, width);
    this._viewportHeight = Math.max(1, height);
    this._devicePixelRatio = Math.max(0.5, Math.min(2, devicePixelRatio));

    this.cameraController.setAspect(this._viewportWidth / this._viewportHeight);

    const effectiveDpr = this.computeEffectivePixelRatio();
    if (this.renderer) {
      this.renderer.setPixelRatio(effectiveDpr);
      this.renderer.setSize(this._viewportWidth, this._viewportHeight, false);
    }
    if (this.postProcessing) {
      this.postProcessing.resize(this._viewportWidth, this._viewportHeight, effectiveDpr);
    }
  }

  public applyGraphicsSettings(settings: GraphicsSettings): void {
    this._graphicsSettings = { ...settings };

    this.atmosphere.setShadowMapSize(settings.shadowMapSize, settings.shadowsEnabled);
    if (this.renderer) {
      this.renderer.shadowMap.enabled = settings.shadowsEnabled;
    }

    const effectiveDpr = this.computeEffectivePixelRatio();
    if (this.renderer) {
      this.renderer.setPixelRatio(effectiveDpr);
      this.renderer.setSize(this._viewportWidth, this._viewportHeight, false);
    }
    if (this.postProcessing) {
      this.postProcessing.setBloomEnabled(settings.bloomEnabled);
      this.postProcessing.resize(this._viewportWidth, this._viewportHeight, effectiveDpr);
    }

    const farPlane = Math.max(3200, settings.drawDistanceMeters * 3.5);
    this.cameraController.setCameraState({ far: farPlane });
  }

  public getGraphicsSettings(): GraphicsSettings {
    return this._graphicsSettings;
  }

  public setTimeOfDay(hour: number, timeScale?: number): void {
    this.atmosphere.setTimeOfDay(hour, timeScale);
  }

  public setWeather(weather: WeatherType, transitionSeconds?: number): void {
    this.atmosphere.setWeather(weather, transitionSeconds);
  }

  public setCameraState(state: Partial<CameraState>): void {
    this.cameraController.setCameraState(state);
  }

  public getCameraState(): CameraState {
    return this.cameraController.getCameraState();
  }

  public startCameraTransition(request: CameraTransitionRequest): Promise<void> {
    return this.cameraController.startCameraTransition(request);
  }

  public setTitleOrbitMode(active: boolean, anchor?: Vec3): void {
    this.cameraController.setTitleOrbitMode(active, anchor);
  }

  public setBaseFovOffset(deltaDeg: number): void {
    this.cameraController.setBaseFovOffset(deltaDeg);
  }

  public sampleOceanSurface(
    worldX: number,
    worldZ: number,
    timeSeconds?: number
  ): OceanSurfaceSample {
    const t = timeSeconds !== undefined ? timeSeconds : this._elapsedSeconds;
    const ampScale = 1.0 + this.atmosphere.getWeather().rainIntensity * 0.65;
    return evaluateGerstnerOcean(worldX, worldZ, t, ampScale);
  }

  public registerEntityMesh(entityId: EntityId, meshObject: unknown): void {
    if (!(meshObject instanceof THREE.Object3D)) return;
    if (this.entityMeshes.has(entityId)) {
      this.unregisterEntityMesh(entityId);
    }
    this.entityMeshes.set(entityId, meshObject);
    if (meshObject.parent !== this.scene) {
      this.scene.add(meshObject);
    }
    this.atmosphere.inspectObjectForWetMaterials(meshObject);
  }

  public unregisterEntityMesh(entityId: EntityId): void {
    const obj = this.entityMeshes.get(entityId);
    if (!obj) return;
    if (obj.parent === this.scene) {
      this.scene.remove(obj);
    }
    this.entityMeshes.delete(entityId);
  }

  public setEntityTransform(entityId: EntityId, pos: Vec3, rot: Quat): void {
    const obj = this.entityMeshes.get(entityId);
    if (!obj) return;
    obj.position.set(pos.x, pos.y, pos.z);
    obj.quaternion.set(rot.x, rot.y, rot.z, rot.w);
  }

  public registerWetSurfaceMaterial(material: THREE.Material): void {
    this.atmosphere.registerWetSurfaceMaterial(material);
  }

  public setDynamicLight(light: DynamicLightDescriptor): void {
    this.atmosphere.setDynamicLight(light);
  }

  public removeDynamicLight(lightId: string): void {
    this.atmosphere.removeDynamicLight(lightId);
  }

  public registerNeonSign(sign: NeonSignDescriptor): void {
    this.atmosphere.registerNeonSign(sign);
  }

  public unregisterNeonSign(signId: string): void {
    this.atmosphere.unregisterNeonSign(signId);
  }

  public spawnTracer(from: Vec3, to: Vec3, colorHex = 0xffe484): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.02) return;

    const slot = this.tracerPool[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracerPool.length;
    if (!slot) return;

    slot.material.color.setHex(colorHex);
    slot.material.opacity = 0.95;
    slot.mesh.position.set(
      (from.x + to.x) * 0.5,
      (from.y + to.y) * 0.5,
      (from.z + to.z) * 0.5
    );
    slot.mesh.scale.set(1, 1, len);
    slot.mesh.lookAt(to.x, to.y, to.z);
    slot.mesh.visible = true;
    slot.remainingSeconds = TRACER_LIFETIME_SEC;
  }

  public spawnMuzzleFlash(position: Vec3): void {
    this.muzzleFlashLight.position.set(position.x, position.y, position.z);
    this.muzzleFlashLight.intensity = 6.5;
    this.muzzleFlashLight.visible = true;

    this.muzzleFlashMesh.position.set(position.x, position.y, position.z);
    this.muzzleFlashMesh.scale.setScalar(1.0);
    this.muzzleFlashMat.opacity = 1.0;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashRemaining = MUZZLE_FLASH_LIFETIME_SEC;
  }

  public spawnImpactSparks(position: Vec3, isExplosion = false): void {
    const slot = this.sparkPool[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % this.sparkPool.length;
    if (!slot) return;

    const duration = isExplosion ? 0.35 : 0.18;
    slot.totalSeconds = duration;
    slot.remainingSeconds = duration;
    slot.startScale = isExplosion ? 0.95 : 0.35;
    slot.endScale = isExplosion ? 6.8 : 1.85;
    slot.material.color.setHex(isExplosion ? 0xff6e24 : 0xffd26a);
    slot.material.opacity = isExplosion ? 0.98 : 0.9;
    slot.mesh.position.set(position.x, position.y, position.z);
    slot.mesh.scale.setScalar(slot.startScale);
    slot.mesh.visible = true;

    if (isExplosion) {
      this.explosionLight.position.set(position.x, position.y + 0.6, position.z);
      this.explosionLight.intensity = 18.0;
      this.explosionLight.visible = true;
      this.explosionLightRemaining = 0.32;
    }
  }

  public setVehicleSmoke(position: Vec3 | null, intensity01: number): void {
    const clamped = Math.max(0, Math.min(1, intensity01));
    if (position === null || clamped <= 0.1) {
      this.smokeEmitActive = false;
      this.smokeEmitIntensity = 0;
      return;
    }
    this.smokeEmitActive = true;
    this.smokeEmitX = position.x;
    this.smokeEmitY = position.y;
    this.smokeEmitZ = position.z;
    this.smokeEmitIntensity = clamped;
  }

  public setVehicleHeadlights(pos: Vec3 | null, forward: Vec3, enabled: boolean): void {
    if (pos === null || !enabled) {
      this.headlightLeft.visible = false;
      this.headlightLeft.intensity = 0;
      this.headlightRight.visible = false;
      this.headlightRight.intensity = 0;
      return;
    }

    const fLen = Math.hypot(forward.x, forward.y, forward.z) || 1;
    const fx = forward.x / fLen;
    const fy = forward.y / fLen;
    const fz = forward.z / fLen;

    // Right vector in XZ plane: cross(forward, up(0,1,0)) = (-fz, 0, fx)
    const rLen = Math.hypot(fx, fz) || 1;
    const rx = -fz / rLen;
    const rz = fx / rLen;

    const frontX = pos.x + fx * 1.95;
    const frontY = pos.y + 0.42;
    const frontZ = pos.z + fz * 1.95;

    const lx = frontX - rx * 0.62;
    const lz = frontZ - rz * 0.62;
    const rtx = frontX + rx * 0.62;
    const rtz = frontZ + rz * 0.62;

    this.headlightLeft.position.set(lx, frontY, lz);
    this.headlightTargetLeft.position.set(lx + fx * 22, frontY + fy * 22 - 1.2, lz + fz * 22);
    this.headlightLeft.intensity = 24;
    this.headlightLeft.visible = true;

    this.headlightRight.position.set(rtx, frontY, rtz);
    this.headlightTargetRight.position.set(rtx + fx * 22, frontY + fy * 22 - 1.2, rtz + fz * 22);
    this.headlightRight.intensity = 24;
    this.headlightRight.visible = true;
  }

  public setNitroFlame(pos: Vec3 | null, forward: Vec3, active: boolean): void {
    if (pos === null || !active) {
      this.nitroFlameLeft.visible = false;
      this.nitroFlameRight.visible = false;
      this.cameraController.setNitroFovBoost(false);
      return;
    }

    this.cameraController.setNitroFovBoost(true);

    const fLen = Math.hypot(forward.x, forward.y, forward.z) || 1;
    const fx = forward.x / fLen;
    const fy = forward.y / fLen;
    const fz = forward.z / fLen;

    const rLen = Math.hypot(fx, fz) || 1;
    const rx = -fz / rLen;
    const rz = fx / rLen;

    const rearX = pos.x - fx * 1.98;
    const rearY = pos.y + 0.14;
    const rearZ = pos.z - fz * 1.98;

    const pulse = 0.78 + 0.27 * Math.abs(Math.sin(this._elapsedSeconds * 36));
    const widthPulse = 0.9 + 0.18 * Math.cos(this._elapsedSeconds * 44);
    this.nitroFlameMat.opacity = 0.36 + 0.12 * Math.sin(this._elapsedSeconds * 40);
    this.nitroCoreMat.opacity = 0.78 + 0.16 * Math.cos(this._elapsedSeconds * 48);

    const lx = rearX - rx * 0.42;
    const lz = rearZ - rz * 0.42;
    this.nitroFlameLeft.position.set(lx, rearY, lz);
    this.nitroFlameLeft.lookAt(lx - fx * 4, rearY - fy * 4, lz - fz * 4);
    this.nitroFlameLeft.scale.set(widthPulse, widthPulse, pulse);
    this.nitroFlameLeft.visible = true;

    const rxp = rearX + rx * 0.42;
    const rzp = rearZ + rz * 0.42;
    this.nitroFlameRight.position.set(rxp, rearY, rzp);
    this.nitroFlameRight.lookAt(rxp - fx * 4, rearY - fy * 4, rzp - fz * 4);
    this.nitroFlameRight.scale.set(widthPulse, widthPulse, pulse);
    this.nitroFlameRight.visible = true;
  }

  private updateCombatVfx(dt: number): void {
    for (let i = 0; i < this.tracerPool.length; i++) {
      const slot = this.tracerPool[i];
      if (!slot || slot.remainingSeconds <= 0) continue;
      slot.remainingSeconds -= dt;
      if (slot.remainingSeconds <= 0) {
        slot.remainingSeconds = 0;
        slot.mesh.visible = false;
      } else {
        slot.material.opacity = 0.95 * (slot.remainingSeconds / TRACER_LIFETIME_SEC);
      }
    }

    if (this.muzzleFlashRemaining > 0) {
      this.muzzleFlashRemaining -= dt;
      if (this.muzzleFlashRemaining <= 0) {
        this.muzzleFlashRemaining = 0;
        this.muzzleFlashLight.visible = false;
        this.muzzleFlashLight.intensity = 0;
        this.muzzleFlashMesh.visible = false;
      } else {
        const t = this.muzzleFlashRemaining / MUZZLE_FLASH_LIFETIME_SEC;
        this.muzzleFlashLight.intensity = 6.5 * t;
        this.muzzleFlashMat.opacity = t;
        this.muzzleFlashMesh.scale.setScalar(0.75 + 0.5 * t);
      }
    }

    for (let i = 0; i < this.sparkPool.length; i++) {
      const slot = this.sparkPool[i];
      if (!slot || slot.remainingSeconds <= 0) continue;
      slot.remainingSeconds -= dt;
      if (slot.remainingSeconds <= 0) {
        slot.remainingSeconds = 0;
        slot.mesh.visible = false;
      } else {
        const progress = 1 - slot.remainingSeconds / slot.totalSeconds;
        const scale = slot.startScale + (slot.endScale - slot.startScale) * progress;
        slot.mesh.scale.setScalar(scale);
        slot.material.opacity = (1 - progress) * 0.95;
      }
    }

    if (this.explosionLightRemaining > 0) {
      this.explosionLightRemaining -= dt;
      if (this.explosionLightRemaining <= 0) {
        this.explosionLightRemaining = 0;
        this.explosionLight.visible = false;
        this.explosionLight.intensity = 0;
      } else {
        this.explosionLight.intensity = 18.0 * (this.explosionLightRemaining / 0.32);
      }
    }

    if (this.smokeEmitActive) {
      this.smokeEmitCooldown -= dt;
      if (this.smokeEmitCooldown <= 0) {
        this.smokeEmitCooldown = Math.max(0.055, 0.14 - this.smokeEmitIntensity * 0.08);
        const slot = this.smokePool[this.smokeCursor];
        this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
        if (slot) {
          const phase = this._elapsedSeconds * 7.3 + this.smokeCursor * 1.9;
          slot.totalSeconds = SMOKE_PUFF_LIFETIME_SEC;
          slot.remainingSeconds = SMOKE_PUFF_LIFETIME_SEC;
          slot.velX = Math.sin(phase) * 0.45;
          slot.velY = 1.65 + this.smokeEmitIntensity * 0.85;
          slot.velZ = Math.cos(phase * 0.8) * 0.45;
          slot.baseOpacity = 0.25 + this.smokeEmitIntensity * 0.35;
          slot.material.color.setHex(this.smokeEmitIntensity > 0.7 ? 0x22252a : 0x525863);
          slot.material.opacity = slot.baseOpacity;
          slot.mesh.position.set(
            this.smokeEmitX + Math.cos(phase) * 0.14,
            this.smokeEmitY,
            this.smokeEmitZ + Math.sin(phase) * 0.14
          );
          slot.mesh.scale.setScalar(0.55);
          slot.mesh.visible = true;
        }
      }
    }

    for (let i = 0; i < this.smokePool.length; i++) {
      const slot = this.smokePool[i];
      if (!slot || slot.remainingSeconds <= 0) continue;
      slot.remainingSeconds -= dt;
      if (slot.remainingSeconds <= 0) {
        slot.remainingSeconds = 0;
        slot.mesh.visible = false;
      } else {
        const progress = 1 - slot.remainingSeconds / slot.totalSeconds;
        slot.mesh.position.x += slot.velX * dt;
        slot.mesh.position.y += slot.velY * dt;
        slot.mesh.position.z += slot.velZ * dt;
        slot.mesh.scale.setScalar(0.55 + progress * 1.95);
        slot.material.opacity = slot.baseOpacity * (1 - progress);
      }
    }
  }

  public update(frameDt: number, alpha: number): void {
    this.render(alpha, frameDt);
  }

  public render(_alpha: number, frameDt: number): void {
    const dt = Math.max(0, Math.min(frameDt, 0.1));
    this._elapsedSeconds += dt;

    this.cameraController.update(dt);
    this.atmosphere.update(dt, this._elapsedSeconds, this.cameraController.camera.position);
    this.updateCombatVfx(dt);

    if (this.oceanController) {
      this.oceanUniformState.timeSeconds = this._elapsedSeconds;
      this.oceanUniformState.waveAmplitudeScale =
        1.0 + this.atmosphere.getWeather().rainIntensity * 0.65;
      this.oceanUniformState.sunDirection.copy(this.atmosphere.sunDirection);
      this.oceanUniformState.sunColor.copy(this.atmosphere.currentSunColor);
      this.oceanUniformState.skyColor.copy(this.atmosphere.currentZenithColor);
      this.oceanUniformState.horizonColor.copy(this.atmosphere.currentHorizonColor);
      this.oceanUniformState.deepColor.copy(this.atmosphere.currentWaterDeepColor);
      this.oceanUniformState.shallowColor.copy(this.atmosphere.currentWaterShallowColor);
      this.oceanUniformState.fogColor.copy(this.atmosphere.currentFogColor);
      this.oceanUniformState.fogDensity = this.atmosphere.fog.density;
      this.oceanController.update(this.oceanUniformState);
    }

    if (this._isHeadless || !this.renderer) {
      this._drawCallsLastFrame = 0;
      this._trianglesLastFrame = 0;
      return;
    }

    this.renderer.toneMappingExposure = this.atmosphere.getTargetExposure();

    if (this.postProcessing && this._graphicsSettings.bloomEnabled) {
      try {
        this.postProcessing.render(dt);
      } catch (err) {
        console.warn('[RenderEngine] PostProcessing failed mid-frame, falling back to direct render:', err);
        this.postProcessing.dispose();
        this.postProcessing = null;
        this.renderer.render(this.scene, this.cameraController.camera);
      }
    } else {
      this.renderer.render(this.scene, this.cameraController.camera);
    }

    const renderInfo = this.renderer.info.render;
    this._drawCallsLastFrame = renderInfo.drawCalls ?? renderInfo.calls ?? 0;
    this._trianglesLastFrame = renderInfo.triangles ?? 0;
  }

  public dispose(): void {
    this.cameraController.dispose();
    this.atmosphere.dispose();

    if (this.oceanController) {
      this.scene.remove(this.oceanController.mesh);
      this.oceanController.dispose();
      this.oceanController = null;
    }

    for (const entityId of [...this.entityMeshes.keys()]) {
      this.unregisterEntityMesh(entityId);
    }

    for (const slot of this.tracerPool) {
      this.scene.remove(slot.mesh);
      slot.material.dispose();
    }
    this.tracerPool.length = 0;
    this.tracerGeo.dispose();

    this.scene.remove(this.muzzleFlashLight, this.muzzleFlashMesh);
    this.muzzleFlashLight.dispose();
    this.muzzleFlashGeo.dispose();
    this.muzzleFlashMat.dispose();

    for (const slot of this.sparkPool) {
      this.scene.remove(slot.mesh);
      slot.material.dispose();
    }
    this.sparkPool.length = 0;
    this.sparkGeo.dispose();
    this.scene.remove(this.explosionLight);
    this.explosionLight.dispose();

    for (const slot of this.smokePool) {
      this.scene.remove(slot.mesh);
      slot.material.dispose();
    }
    this.smokePool.length = 0;
    this.smokeGeo.dispose();

    this.scene.remove(
      this.headlightLeft,
      this.headlightRight,
      this.headlightTargetLeft,
      this.headlightTargetRight,
      this.nitroFlameLeft,
      this.nitroFlameRight
    );
    this.headlightLeft.dispose();
    this.headlightRight.dispose();
    this.nitroConeGeo.dispose();
    this.nitroCoreGeo.dispose();
    this.nitroFlameMat.dispose();
    this.nitroCoreMat.dispose();

    if (this.postProcessing) {
      this.postProcessing.dispose();
      this.postProcessing = null;
    }

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this._initialized = false;
  }
}
