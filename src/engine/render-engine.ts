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

const TRACER_POOL_SIZE = 24;
const TRACER_LIFETIME_SEC = 0.12;
const MUZZLE_FLASH_LIFETIME_SEC = 0.06;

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
  private webglRenderer: THREE.WebGLRenderer | null = null;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private envScene: THREE.Scene | null = null;
  private envSkyMesh: THREE.Mesh | null = null;
  private lastEnvUpdateHour = -999;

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

    this.setupEnvironmentReflection();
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
      gpuRenderer.toneMappingExposure = 1.05;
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
      glRenderer.toneMappingExposure = 1.05;
      glRenderer.outputColorSpace = THREE.SRGBColorSpace;
      glRenderer.shadowMap.enabled = this._graphicsSettings.shadowsEnabled;
      glRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const effectiveDpr = this.computeEffectivePixelRatio();
      glRenderer.setPixelRatio(effectiveDpr);
      glRenderer.setSize(this._viewportWidth, this._viewportHeight, false);

      this.webglRenderer = glRenderer;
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
      this.webglRenderer = null;
      this.renderer = null;
      this._isHeadless = true;
    }
  }

  private setupEnvironmentReflection(): void {
    if (this._isHeadless || !this.webglRenderer) return;
    try {
      this.pmremGenerator = new THREE.PMREMGenerator(this.webglRenderer);
      this.pmremGenerator.compileEquirectangularShader();

      this.envScene = new THREE.Scene();
      const geo = new THREE.SphereGeometry(20, 16, 12);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x1a8fb8,
        side: THREE.BackSide,
      });
      this.envSkyMesh = new THREE.Mesh(geo, mat);
      this.envScene.add(this.envSkyMesh);
      this.refreshEnvironmentMap(true);
    } catch {
      this.pmremGenerator = null;
    }
  }

  private refreshEnvironmentMap(force = false): void {
    if (!this.pmremGenerator || !this.envScene || !this.envSkyMesh) return;
    const hour = this.atmosphere.getTimeOfDay().hour;
    if (!force && Math.abs(hour - this.lastEnvUpdateHour) < 0.25) return;

    this.lastEnvUpdateHour = hour;
    const mat = this.envSkyMesh.material as THREE.MeshBasicMaterial;
    mat.color.copy(this.atmosphere.currentHorizonColor).lerp(this.atmosphere.currentMidColor, 0.45);

    const nextTarget = this.pmremGenerator.fromScene(this.envScene, 0.04);
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.envRenderTarget = nextTarget;
    this.scene.environment = nextTarget.texture;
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

    this.refreshEnvironmentMap(false);

    if (this._isHeadless || !this.renderer) {
      this._drawCallsLastFrame = 0;
      this._trianglesLastFrame = 0;
      return;
    }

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

    if (this.postProcessing) {
      this.postProcessing.dispose();
      this.postProcessing = null;
    }

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    if (this.envSkyMesh) {
      this.envSkyMesh.geometry.dispose();
      if (!Array.isArray(this.envSkyMesh.material)) {
        this.envSkyMesh.material.dispose();
      }
      this.envSkyMesh = null;
    }
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;
    }

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
      this.webglRenderer = null;
    }
    this._initialized = false;
  }
}
