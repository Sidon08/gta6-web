import * as THREE from 'three';
import type {
  CameraMode,
  CameraState,
  CameraTransitionRequest,
  Vec3,
} from '../core/contracts/index.js';

interface ModeProfile {
  readonly defaultFovDeg: number;
  readonly posDamping: number;
  readonly targetDamping: number;
}

const MODE_PROFILES: Readonly<Record<CameraMode, ModeProfile>> = {
  third_person: { defaultFovDeg: 62, posDamping: 14, targetDamping: 18 },
  vehicle_chase: { defaultFovDeg: 68, posDamping: 11, targetDamping: 15 },
  vehicle_hood: { defaultFovDeg: 72, posDamping: 26, targetDamping: 28 },
  aim_over_shoulder: { defaultFovDeg: 48, posDamping: 22, targetDamping: 24 },
  cover: { defaultFovDeg: 56, posDamping: 16, targetDamping: 18 },
  aerial_switch: { defaultFovDeg: 55, posDamping: 8, targetDamping: 10 },
  cinematic: { defaultFovDeg: 44, posDamping: 5, targetDamping: 6 },
};

interface ActiveTransition {
  readonly request: CameraTransitionRequest;
  elapsed: number;
  readonly resolve: () => void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates a 3-step GTA-style discrete-eased climb/descent curve in [0, 1].
 * Produces 3 crisp zoom steps with brief holds between each step.
 */
function threeStepCurve(t: number): number {
  const c = clamp01(t);
  const stepIndex = Math.min(2, Math.floor(c * 3));
  const localT = c * 3 - stepIndex;
  // Move rapidly in first 62% of each sub-step, hold cleanly in remaining 38%
  const move = smoothstep01(localT / 0.62);
  return (stepIndex + move) / 3;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;

  private state: CameraState;
  private activeTransition: ActiveTransition | null = null;
  private shakeTime = 0;
  private nitroBoostActive = false;
  private currentNitroFovOffset = 0;
  private baseFovOffset = 0;
  private titleOrbitActive = false;
  private titleOrbitAngle = 0.45;
  private readonly titleOrbitAnchor = new THREE.Vector3(262, 10, -25);

  private readonly currentPos = new THREE.Vector3(0, 6, 12);
  private readonly desiredPos = new THREE.Vector3(0, 6, 12);
  private readonly currentTarget = new THREE.Vector3(0, 1.5, 0);
  private readonly desiredTarget = new THREE.Vector3(0, 1.5, 0);
  private readonly shakeOffset = new THREE.Vector3();

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.15, 3600);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);

    this.state = {
      mode: 'third_person',
      position: { x: 0, y: 6, z: 12 },
      target: { x: 0, y: 1.5, z: 0 },
      fovDeg: 62,
      near: 0.15,
      far: 3600,
      yawRad: 0,
      pitchRad: -0.25,
      shakeAmplitude: 0,
    };
  }

  public setAspect(aspect: number): void {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    if (Math.abs(this.camera.aspect - aspect) > 0.0001) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  public setCameraState(partial: Partial<CameraState>): void {
    const nextMode = partial.mode ?? this.state.mode;
    const modeChanged = partial.mode !== undefined && partial.mode !== this.state.mode;
    const profile = MODE_PROFILES[nextMode];

    const nextPosition: Vec3 = partial.position ?? this.state.position;
    const nextTarget: Vec3 = partial.target ?? this.state.target;
    const nextFov = partial.fovDeg ?? (modeChanged ? profile.defaultFovDeg : this.state.fovDeg);
    const nextNear = partial.near ?? this.state.near;
    const nextFar = partial.far ?? this.state.far;

    this.state = {
      mode: nextMode,
      position: nextPosition,
      target: nextTarget,
      fovDeg: nextFov,
      near: nextNear,
      far: nextFar,
      yawRad: partial.yawRad ?? this.state.yawRad,
      pitchRad: partial.pitchRad ?? this.state.pitchRad,
      shakeAmplitude: partial.shakeAmplitude ?? this.state.shakeAmplitude,
    };

    this.desiredPos.set(nextPosition.x, nextPosition.y, nextPosition.z);
    this.desiredTarget.set(nextTarget.x, nextTarget.y, nextTarget.z);

    const effectiveFov = Math.max(
      40,
      Math.min(110, nextFov + this.baseFovOffset + this.currentNitroFovOffset)
    );
    if (
      Math.abs(this.camera.fov - effectiveFov) > 0.01 ||
      this.camera.near !== nextNear ||
      this.camera.far !== nextFar
    ) {
      this.camera.fov = effectiveFov;
      this.camera.near = nextNear;
      this.camera.far = nextFar;
      this.camera.updateProjectionMatrix();
    }
  }

  public setNitroFovBoost(active: boolean): void {
    this.nitroBoostActive = active;
  }

  public setBaseFovOffset(deltaDeg: number): void {
    this.baseFovOffset = Number.isFinite(deltaDeg)
      ? Math.max(-20, Math.min(30, deltaDeg))
      : 0;
    const effectiveFov = Math.max(
      40,
      Math.min(110, this.state.fovDeg + this.baseFovOffset + this.currentNitroFovOffset)
    );
    if (Math.abs(this.camera.fov - effectiveFov) > 0.01) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }
  }

  public setTitleOrbitMode(active: boolean, anchor?: Vec3): void {
    this.titleOrbitActive = active;
    if (anchor) {
      this.titleOrbitAnchor.set(anchor.x, anchor.y, anchor.z);
    } else {
      this.titleOrbitAnchor.set(262, 10, -25);
    }
    if (active) {
      this.state = {
        ...this.state,
        mode: 'cinematic',
      };
    } else if (this.state.mode === 'cinematic') {
      this.state = {
        ...this.state,
        mode: 'third_person',
      };
    }
  }

  public getCameraState(): CameraState {
    return this.state;
  }

  public startCameraTransition(request: CameraTransitionRequest): Promise<void> {
    if (this.activeTransition) {
      this.activeTransition.resolve();
      this.activeTransition = null;
    }

    this.state = {
      ...this.state,
      mode: request.kind === 'protagonist_switch' ? 'aerial_switch' : this.state.mode,
    };

    if (request.durationSeconds <= 0.001) {
      this.currentPos.set(request.toPosition.x, request.toPosition.y, request.toPosition.z);
      this.desiredPos.copy(this.currentPos);
      this.currentTarget.set(request.toTarget.x, request.toTarget.y, request.toTarget.z);
      this.desiredTarget.copy(this.currentTarget);
      this.applyCameraPose();
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.activeTransition = {
        request,
        elapsed: 0,
        resolve,
      };
    });
  }

  public update(frameDt: number): void {
    const dt = Math.max(0, Math.min(frameDt, 0.1));

    if (this.activeTransition) {
      this.updateTransition(dt);
    } else if (this.titleOrbitActive) {
      this.titleOrbitAngle += 0.09 * dt;
      const radius = 52;
      const ox = this.titleOrbitAnchor.x + Math.cos(this.titleOrbitAngle) * radius;
      const oz = this.titleOrbitAnchor.z + Math.sin(this.titleOrbitAngle) * radius;
      const oy = this.titleOrbitAnchor.y + 10 + Math.sin(this.titleOrbitAngle * 0.5) * 2.5;
      this.currentPos.set(ox, oy, oz);
      this.currentTarget.set(
        this.titleOrbitAnchor.x,
        this.titleOrbitAnchor.y - 1.5,
        this.titleOrbitAnchor.z
      );
    } else {
      const profile = MODE_PROFILES[this.state.mode];
      const posFactor = 1 - Math.exp(-profile.posDamping * dt);
      const tgtFactor = 1 - Math.exp(-profile.targetDamping * dt);

      this.currentPos.lerp(this.desiredPos, posFactor);
      this.currentTarget.lerp(this.desiredTarget, tgtFactor);
    }

    // Decay trauma camera shake
    if (this.state.shakeAmplitude > 0.0005) {
      this.shakeTime += dt * 42;
      const amp = this.state.shakeAmplitude;
      this.shakeOffset.set(
        Math.sin(this.shakeTime * 1.13) * amp,
        Math.cos(this.shakeTime * 1.47) * amp * 0.85,
        Math.sin(this.shakeTime * 0.89) * amp * 0.6
      );
      const decayed = Math.max(0, amp - dt * 2.2 * Math.max(amp, 0.15));
      this.state = { ...this.state, shakeAmplitude: decayed };
    } else {
      this.shakeOffset.set(0, 0, 0);
    }

    // Smooth Nitro speed FOV kick (+10 deg) + user Graphics FOV slider offset
    const targetFovOffset = this.nitroBoostActive ? 10 : 0;
    const fovLerp = 1 - Math.exp(-8 * dt);
    this.currentNitroFovOffset = lerp(this.currentNitroFovOffset, targetFovOffset, fovLerp);
    const effectiveFov = Math.max(
      40,
      Math.min(110, this.state.fovDeg + this.baseFovOffset + this.currentNitroFovOffset)
    );
    if (Math.abs(this.camera.fov - effectiveFov) > 0.01) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }

    this.applyCameraPose();
  }

  private updateTransition(dt: number): void {
    const transition = this.activeTransition;
    if (!transition) return;

    transition.elapsed += dt;
    const { request } = transition;
    const t = clamp01(transition.elapsed / request.durationSeconds);

    const from = request.fromPosition;
    const to = request.toPosition;
    const target = request.toTarget;

    if (request.kind === 'protagonist_switch') {
      const peakY = Math.max(request.peakAltitudeMeters, from.y + 45, to.y + 45);
      // Stage 1: 3-step zoom-out (0.00 -> 0.34)
      // Stage 2: High-altitude pan (0.34 -> 0.68)
      // Stage 3: 3-step zoom-in (0.68 -> 1.00)
      if (t < 0.34) {
        const s = threeStepCurve(t / 0.34);
        const curY = lerp(from.y, peakY, s);
        this.currentPos.set(from.x, curY, from.z + lerp(0, 4, s));
        this.currentTarget.set(from.x, lerp(from.y, from.y - 2, s), from.z);
      } else if (t < 0.68) {
        const s = smoothstep01((t - 0.34) / 0.34);
        this.currentPos.set(
          lerp(from.x, to.x, s),
          peakY,
          lerp(from.z + 4, to.z + 4, s)
        );
        this.currentTarget.set(
          lerp(from.x, target.x, s),
          lerp(from.y - 2, target.y, s),
          lerp(from.z, target.z, s)
        );
      } else {
        const s = threeStepCurve((t - 0.68) / 0.32);
        this.currentPos.set(
          to.x,
          lerp(peakY, to.y, s),
          lerp(to.z + 4, to.z, s)
        );
        this.currentTarget.set(target.x, target.y, target.z);
      }
    } else if (request.kind === 'death_cam') {
      const s = smoothstep01(t);
      const arcY = Math.sin(s * Math.PI) * Math.max(8, request.peakAltitudeMeters * 0.25);
      this.currentPos.set(
        lerp(from.x, to.x, s),
        lerp(from.y, to.y, s) + arcY,
        lerp(from.z, to.z, s)
      );
      this.currentTarget.set(target.x, target.y, target.z);
    } else {
      // interior_snap
      const s = smoothstep01(t);
      this.currentPos.set(
        lerp(from.x, to.x, s),
        lerp(from.y, to.y, s),
        lerp(from.z, to.z, s)
      );
      this.currentTarget.set(target.x, target.y, target.z);
    }

    if (t >= 1) {
      this.desiredPos.copy(this.currentPos);
      this.desiredTarget.copy(this.currentTarget);
      this.state = {
        ...this.state,
        mode: request.kind === 'protagonist_switch' ? 'third_person' : this.state.mode,
        position: { x: this.currentPos.x, y: this.currentPos.y, z: this.currentPos.z },
        target: { x: this.currentTarget.x, y: this.currentTarget.y, z: this.currentTarget.z },
      };
      this.activeTransition = null;
      transition.resolve();
    }
  }

  private applyCameraPose(): void {
    this.camera.position.copy(this.currentPos).add(this.shakeOffset);
    this.camera.lookAt(this.currentTarget);
  }

  public dispose(): void {
    if (this.activeTransition) {
      this.activeTransition.resolve();
      this.activeTransition = null;
    }
  }
}
