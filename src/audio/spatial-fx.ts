import type { AudioCategory, SpatialSoundDescriptor } from '../core/contracts/audio.js';
import type { SoundHandle, Vec3 } from '../core/contracts/types.js';

const SPEED_OF_SOUND_MS = 343;

interface ActiveSpatialVoice {
  readonly handle: SoundHandle;
  readonly category: AudioCategory;
  readonly soundId: string;
  readonly panner: PannerNode;
  readonly gain: GainNode;
  readonly enableDoppler: boolean;
  position: Vec3;
  velocity: Vec3;
  readonly loop: boolean;
  readonly stopCallbacks: (() => void)[];
  readonly updateDoppler?: (factor: number, now: number) => void;
  timeoutId: ReturnType<typeof setTimeout> | null;
}

function computeDopplerFactor(
  listenerPos: Vec3,
  listenerVel: Vec3,
  sourcePos: Vec3,
  sourceVel: Vec3
): number {
  const dx = sourcePos.x - listenerPos.x;
  const dy = sourcePos.y - listenerPos.y;
  const dz = sourcePos.z - listenerPos.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq < 1e-4) return 1.0;

  const invDist = 1 / Math.sqrt(distSq);
  const nx = dx * invDist;
  const ny = dy * invDist;
  const nz = dz * invDist;

  // Positive radial speed means approaching each other
  const listenerApproach = listenerVel.x * nx + listenerVel.y * ny + listenerVel.z * nz;
  const sourceApproach = -(sourceVel.x * nx + sourceVel.y * ny + sourceVel.z * nz);

  const num = SPEED_OF_SOUND_MS + listenerApproach;
  const den = Math.max(40, SPEED_OF_SOUND_MS - sourceApproach);
  return Math.min(1.5, Math.max(0.65, num / den));
}

function setPannerPosition(panner: PannerNode, pos: Vec3, now: number): void {
  if ('positionX' in panner && panner.positionX) {
    panner.positionX.setValueAtTime(pos.x, now);
    panner.positionY.setValueAtTime(pos.y, now);
    panner.positionZ.setValueAtTime(pos.z, now);
  } else {
    (panner as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(
      pos.x,
      pos.y,
      pos.z
    );
  }
}

/**
 * HRTF 3D spatial sound effects manager with Doppler shift,
 * procedural police sirens, weapon ballistics/impacts, and zero-leak cleanup.
 */
export class SpatialSfxManager {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private categoryOutputs: Partial<Record<AudioCategory, AudioNode>> = {};
  private readonly activeVoices = new Map<SoundHandle, ActiveSpatialVoice>();
  private nextHandle = 1;

  private listenerPosition: Vec3 = { x: 0, y: 0, z: 0 };
  private listenerVelocity: Vec3 = { x: 0, y: 0, z: 0 };

  public attach(
    ctx: AudioContext,
    noiseBuffer: AudioBuffer | null,
    outputs: Record<AudioCategory, AudioNode>
  ): void {
    this.ctx = ctx;
    this.noiseBuffer = noiseBuffer;
    this.categoryOutputs = outputs;
  }

  public setListenerKinematics(position: Vec3, velocity: Vec3): void {
    this.listenerPosition = position;
    this.listenerVelocity = velocity;
  }

  public tickDoppler(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.activeVoices.values()) {
      if (!voice.enableDoppler || !voice.updateDoppler) continue;
      const factor = computeDopplerFactor(
        this.listenerPosition,
        this.listenerVelocity,
        voice.position,
        voice.velocity
      );
      voice.updateDoppler(factor, now);
    }
  }

  public playSpatial(descriptor: SpatialSoundDescriptor): SoundHandle {
    const handle = this.nextHandle++ as SoundHandle;
    if (!this.ctx) {
      return handle;
    }

    const targetOutput =
      this.categoryOutputs[descriptor.category] ?? this.categoryOutputs.sfx;
    if (!targetOutput) return handle;

    const now = this.ctx.currentTime;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = Math.max(0.5, descriptor.refDistanceMeters);
    panner.maxDistance = Math.max(panner.refDistance + 1, descriptor.maxDistanceMeters);
    panner.rolloffFactor = 1.0;
    setPannerPosition(panner, descriptor.position, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.min(1, Math.max(0, descriptor.volume)), now);

    gain.connect(panner);
    panner.connect(targetOutput);

    const stopCallbacks: (() => void)[] = [];
    const velocity = descriptor.velocity ?? { x: 0, y: 0, z: 0 };
    const idLower = descriptor.soundId.toLowerCase();

    let updateDoppler: ((factor: number, time: number) => void) | undefined;
    let oneShotDurationMs = 450;

    if (idLower.includes('siren')) {
      const siren = this.spawnPoliceSiren(gain, now);
      stopCallbacks.push(siren.stop);
      updateDoppler = siren.updateDoppler;
    } else if (
      idLower.includes('gun') ||
      idLower.includes('shot') ||
      idLower.includes('pistol') ||
      idLower.includes('smg') ||
      idLower.includes('rifle') ||
      idLower.includes('sniper') ||
      idLower.includes('fire')
    ) {
      oneShotDurationMs = this.spawnGunshot(gain, idLower, now, stopCallbacks);
    } else if (idLower.includes('explosion') || idLower.includes('grenade')) {
      oneShotDurationMs = this.spawnExplosion(gain, now, stopCallbacks);
    } else if (idLower.includes('impact') || idLower.includes('collision') || idLower.includes('hit')) {
      oneShotDurationMs = this.spawnImpact(gain, now, stopCallbacks);
    } else {
      oneShotDurationMs = this.spawnGenericFx(gain, descriptor.loop, now, stopCallbacks);
    }

    const voice: ActiveSpatialVoice = {
      handle,
      category: descriptor.category,
      soundId: descriptor.soundId,
      panner,
      gain,
      enableDoppler: descriptor.enableDoppler,
      position: descriptor.position,
      velocity,
      loop: descriptor.loop,
      stopCallbacks,
      ...(updateDoppler !== undefined ? { updateDoppler } : {}),
      timeoutId: null,
    };

    if (!descriptor.loop) {
      voice.timeoutId = setTimeout(() => {
        this.stop(handle);
      }, oneShotDurationMs + 60);
    }

    this.activeVoices.set(handle, voice);

    if (descriptor.enableDoppler && voice.updateDoppler) {
      const factor = computeDopplerFactor(
        this.listenerPosition,
        this.listenerVelocity,
        voice.position,
        voice.velocity
      );
      voice.updateDoppler(factor, now);
    }

    return handle;
  }

  public updateSpatial(handle: SoundHandle, position: Vec3, velocity?: Vec3): void {
    const voice = this.activeVoices.get(handle);
    if (!voice || !this.ctx) return;

    const now = this.ctx.currentTime;
    voice.position = position;
    if (velocity !== undefined) {
      voice.velocity = velocity;
    }
    setPannerPosition(voice.panner, position, now);

    if (voice.enableDoppler && voice.updateDoppler) {
      const factor = computeDopplerFactor(
        this.listenerPosition,
        this.listenerVelocity,
        voice.position,
        voice.velocity
      );
      voice.updateDoppler(factor, now);
    }
  }

  public stop(handle: SoundHandle): void {
    const voice = this.activeVoices.get(handle);
    if (!voice) return;

    this.activeVoices.delete(handle);
    if (voice.timeoutId !== null) {
      clearTimeout(voice.timeoutId);
      voice.timeoutId = null;
    }
    for (const stopCb of voice.stopCallbacks) {
      try {
        stopCb();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    voice.gain.disconnect();
    voice.panner.disconnect();
  }

  public playUiClick(kind: 'confirm' | 'hover' | 'wheel_tick' | 'error' = 'confirm'): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    let startHz = 880;
    let endHz = 1320;
    let duration = 0.065;
    let peak = 0.16;

    switch (kind) {
      case 'hover':
        osc.type = 'sine';
        startHz = 620;
        endHz = 740;
        duration = 0.035;
        peak = 0.08;
        break;
      case 'wheel_tick':
        osc.type = 'triangle';
        startHz = 1100;
        endHz = 820;
        duration = 0.028;
        peak = 0.11;
        break;
      case 'error':
        osc.type = 'sawtooth';
        startHz = 240;
        endHz = 140;
        duration = 0.14;
        peak = 0.15;
        break;
      case 'confirm':
      default:
        osc.type = 'triangle';
        startHz = 780;
        endHz = 1180;
        duration = 0.07;
        peak = 0.15;
        break;
    }

    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + duration);

    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(uiOut);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public playCarHorn(): void {
    if (!this.ctx) return;
    const sfxOut = this.categoryOutputs.sfx ?? this.categoryOutputs.master;
    if (!sfxOut) return;

    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.018);
    gain.gain.setValueAtTime(0.22, now + 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);

    filter.connect(gain);
    gain.connect(sfxOut);

    for (const freqHz of [415.3, 523.25]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freqHz, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 0.32);
    }
  }

  public playNitroWhoosh(): void {
    if (!this.ctx) return;
    const sfxOut = this.categoryOutputs.vehicle_engine ?? this.categoryOutputs.sfx;
    if (!sfxOut) return;

    const now = this.ctx.currentTime;
    const turbine = this.ctx.createOscillator();
    turbine.type = 'triangle';
    turbine.frequency.setValueAtTime(190, now);
    turbine.frequency.exponentialRampToValueAtTime(760, now + 0.28);

    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.18, now + 0.05);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    turbine.connect(tGain);
    tGain.connect(sfxOut);
    turbine.start(now);
    turbine.stop(now + 0.4);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(480, now);
      bp.frequency.exponentialRampToValueAtTime(2800, now + 0.25);
      bp.frequency.exponentialRampToValueAtTime(900, now + 0.45);
      bp.Q.value = 1.4;

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.36, now + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(sfxOut);
      src.start(now);
      src.stop(now + 0.48);
    }
  }

  public playCashChime(): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const notes = [1318.51, 1760.0]; // E6 -> A6 crisp register ping
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.07;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i]!, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);

      osc.connect(gain);
      gain.connect(uiOut);
      osc.start(start);
      osc.stop(start + 0.28);
    }
  }

  public playFanfare(kind: 'mission' | 'stunt'): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const freqs =
      kind === 'mission'
        ? [261.63, 329.63, 392.0, 523.25] // C4-E4-G4-C5 Vice synth chord
        : [392.0, 493.88, 587.33, 783.99]; // G4-B4-D5-G5 stunt arpeggio

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.connect(uiOut);

    for (let i = 0; i < freqs.length; i++) {
      const start = now + i * (kind === 'mission' ? 0.08 : 0.055);
      const dur = kind === 'mission' ? 0.65 : 0.42;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freqs[i]!, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(filter);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
  }

  public playPhoneBeep(): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const notes = [1480.0, 1975.5]; // Clean digital smartphone double-chirp
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.045;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i]!, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.055);

      osc.connect(gain);
      gain.connect(uiOut);
      osc.start(start);
      osc.stop(start + 0.065);
    }
  }

  public playCheckpointChime(): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const notes = [880.0, 1318.51]; // A5 -> E6 bright race gate ping
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.045;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i]!, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.2, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);

      osc.connect(gain);
      gain.connect(uiOut);
      osc.start(start);
      osc.stop(start + 0.26);
    }
  }

  public playCollectibleChime(): void {
    if (!this.ctx) return;
    const uiOut = this.categoryOutputs.ui ?? this.categoryOutputs.master;
    if (!uiOut) return;

    const now = this.ctx.currentTime;
    const notes = [1046.5, 1318.51, 1567.98, 2093.0]; // C6-E6-G6-C7 shimmer arpeggio
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i]!, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);

      osc.connect(gain);
      gain.connect(uiOut);
      osc.start(start);
      osc.stop(start + 0.36);
    }
  }

  public dispose(): void {
    for (const handle of [...this.activeVoices.keys()]) {
      this.stop(handle);
    }
    this.activeVoices.clear();
    this.ctx = null;
    this.noiseBuffer = null;
    this.categoryOutputs = {};
  }

  private spawnPoliceSiren(
    dest: AudioNode,
    now: number
  ): { stop: () => void; updateDoppler: (factor: number, t: number) => void } {
    const ctx = this.ctx!;
    const carrier = ctx.createOscillator();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(840, now);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(1.4, now);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(270, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150, now);
    filter.Q.value = 1.6;

    const level = ctx.createGain();
    level.gain.setValueAtTime(0.24, now);

    lfo.connect(lfoDepth);
    lfoDepth.connect(carrier.frequency);
    carrier.connect(filter);
    filter.connect(level);
    level.connect(dest);

    carrier.start(now);
    lfo.start(now);

    return {
      stop: () => {
        carrier.stop();
        lfo.stop();
        carrier.disconnect();
        lfo.disconnect();
        lfoDepth.disconnect();
        filter.disconnect();
        level.disconnect();
      },
      updateDoppler: (factor: number, t: number) => {
        carrier.frequency.setTargetAtTime(840 * factor, t, 0.04);
        lfoDepth.gain.setTargetAtTime(270 * factor, t, 0.04);
      },
    };
  }

  private spawnGunshot(
    dest: AudioNode,
    idLower: string,
    now: number,
    stopCallbacks: (() => void)[]
  ): number {
    const ctx = this.ctx!;
    const isHeavy = idLower.includes('shotgun') || idLower.includes('sniper');
    const durationSec = isHeavy ? 0.34 : 0.19;

    // Punchy body transient
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(isHeavy ? 180 : 240, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(38, now + 0.09);

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.7, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(dest);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.12);
    stopCallbacks.push(() => {
      bodyOsc.stop();
      bodyOsc.disconnect();
      bodyGain.disconnect();
    });

    // High-energy ballistic crack
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isHeavy ? 3200 : 4800, now);
      filter.frequency.exponentialRampToValueAtTime(380, now + durationSec);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.85, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(dest);
      noise.start(now);
      noise.stop(now + durationSec + 0.02);

      stopCallbacks.push(() => {
        noise.stop();
        noise.disconnect();
        filter.disconnect();
        nGain.disconnect();
      });
    }

    return Math.ceil(durationSec * 1000);
  }

  private spawnExplosion(
    dest: AudioNode,
    now: number,
    stopCallbacks: (() => void)[]
  ): number {
    const ctx = this.ctx!;
    const durationSec = 0.95;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(95, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + 0.55);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.95, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.62);
    stopCallbacks.push(() => {
      sub.stop();
      sub.disconnect();
      subGain.disconnect();
    });

    if (this.noiseBuffer) {
      const blast = ctx.createBufferSource();
      blast.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + durationSec);

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.95, now);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      blast.connect(lp);
      lp.connect(bGain);
      bGain.connect(dest);
      blast.start(now);
      blast.stop(now + durationSec + 0.02);

      stopCallbacks.push(() => {
        blast.stop();
        blast.disconnect();
        lp.disconnect();
        bGain.disconnect();
      });
    }

    return Math.ceil(durationSec * 1000);
  }

  private spawnImpact(
    dest: AudioNode,
    now: number,
    stopCallbacks: (() => void)[]
  ): number {
    const ctx = this.ctx!;
    const durationSec = 0.22;

    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(140, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.14);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.55, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    thud.connect(tGain);
    tGain.connect(dest);
    thud.start(now);
    thud.stop(now + durationSec + 0.01);

    stopCallbacks.push(() => {
      thud.stop();
      thud.disconnect();
      tGain.disconnect();
    });

    return Math.ceil(durationSec * 1000);
  }

  private spawnGenericFx(
    dest: AudioNode,
    loop: boolean,
    now: number,
    stopCallbacks: (() => void)[]
  ): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.25, now);
    if (!loop) {
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    }

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    if (!loop) {
      osc.stop(now + 0.19);
    }

    stopCallbacks.push(() => {
      osc.stop();
      osc.disconnect();
      gain.disconnect();
    });

    return 200;
  }
}
