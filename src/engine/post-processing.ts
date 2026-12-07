import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const SELECTIVE_BLOOM_THRESHOLD = 1.05;
export const SELECTIVE_BLOOM_STRENGTH = 0.68;
export const SELECTIVE_BLOOM_RADIUS = 0.42;

export interface PostProcessingPipeline {
  setBloomEnabled(enabled: boolean): void;
  resize(width: number, height: number, pixelRatio: number): void;
  render(frameDt: number): void;
  dispose(): void;
}

export function createWebGLPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pixelRatio: number,
  bloomEnabled: boolean
): PostProcessingPipeline {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));

  const hdrTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(safeW * pixelRatio)),
    Math.max(1, Math.floor(safeH * pixelRatio)),
    {
      type: THREE.HalfFloatType,
      samples: 0,
    }
  );

  const composer = new EffectComposer(renderer, hdrTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(safeW, safeH);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(safeW, safeH),
    SELECTIVE_BLOOM_STRENGTH,
    SELECTIVE_BLOOM_RADIUS,
    SELECTIVE_BLOOM_THRESHOLD
  );
  bloomPass.enabled = bloomEnabled;
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  let isBloomActive = bloomEnabled;

  return {
    setBloomEnabled(enabled: boolean): void {
      isBloomActive = enabled;
      bloomPass.enabled = enabled;
    },
    resize(newWidth: number, newHeight: number, newPixelRatio: number): void {
      const w = Math.max(1, Math.floor(newWidth));
      const h = Math.max(1, Math.floor(newHeight));
      composer.setPixelRatio(newPixelRatio);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    },
    render(frameDt: number): void {
      if (!isBloomActive) {
        renderer.render(scene, camera);
        return;
      }
      composer.render(frameDt);
    },
    dispose(): void {
      bloomPass.dispose();
      hdrTarget.dispose();
      composer.dispose();
    },
  };
}

export async function createWebGPUPostProcessing(
  renderer: unknown,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  bloomEnabled: boolean
): Promise<PostProcessingPipeline | null> {
  try {
    const [webgpuMod, tsl, bloomMod] = await Promise.all([
      import('three/webgpu'),
      import('three/tsl'),
      import('three/examples/jsm/tsl/display/BloomNode.js'),
    ]);

    const typedRenderer = renderer as InstanceType<typeof webgpuMod.WebGPURenderer>;
    const postProcessing = new webgpuMod.PostProcessing(typedRenderer);
    const scenePass = tsl.pass(scene, camera);
    const scenePassColor = scenePass.getTextureNode('output');
    const bloomPass = bloomMod.bloom(
      scenePassColor,
      SELECTIVE_BLOOM_STRENGTH,
      SELECTIVE_BLOOM_RADIUS,
      SELECTIVE_BLOOM_THRESHOLD
    );

    let isBloomActive = bloomEnabled;
    postProcessing.outputNode = bloomEnabled
      ? scenePassColor.add(bloomPass)
      : scenePassColor;

    return {
      setBloomEnabled(enabled: boolean): void {
        if (isBloomActive === enabled) return;
        isBloomActive = enabled;
        postProcessing.outputNode = enabled
          ? scenePassColor.add(bloomPass)
          : scenePassColor;
        postProcessing.needsUpdate = true;
      },
      resize(newWidth: number, newHeight: number, newPixelRatio: number): void {
        bloomPass.setSize(
          Math.max(1, Math.floor(newWidth * newPixelRatio)),
          Math.max(1, Math.floor(newHeight * newPixelRatio))
        );
      },
      render(): void {
        if (!isBloomActive) {
          typedRenderer.render(scene, camera);
          return;
        }
        postProcessing.render();
      },
      dispose(): void {
        postProcessing.dispose();
      },
    };
  } catch {
    return null;
  }
}
