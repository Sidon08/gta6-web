/**
 * Dedicated Web Worker for asynchronous chunk terrain/collider meshing
 * and 512x512 SharedArrayBuffer (heightWaterSAB) population.
 * Safe to import in Node/Vitest environments without global Worker scope.
 */

import type { AABB, ChunkKey, ChunkLOD, WorkerMessageEnvelope } from '../core/contracts/index.js';
import {
  createHeightWaterGridViews,
  populateHeightWaterGrid,
  sampleTerrainAt,
} from './terrain.js';

export interface ChunkInitSabPayload {
  readonly heightWaterSAB: SharedArrayBuffer;
}

export interface ChunkGenerateRequestPayload {
  readonly chunkKey: ChunkKey;
  readonly bounds: AABB;
  readonly lod: ChunkLOD;
  readonly gridResolution: number;
}

export interface ChunkGenerateResponsePayload {
  readonly chunkKey: ChunkKey;
  readonly lod: ChunkLOD;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly colliderVertices: Float32Array;
  readonly colliderIndices: Uint32Array;
}

/** Builds deterministic terrain/road/beach/bridge mesh & collider buffers for a 96m x 96m chunk. */
export function buildChunkTerrainBuffers(
  chunkKey: ChunkKey,
  bounds: AABB,
  lod: ChunkLOD,
  gridResolution?: number
): ChunkGenerateResponsePayload {
  const segs = gridResolution ?? (lod === 0 ? 16 : lod === 1 ? 8 : 4);
  const vertsPerSide = segs + 1;
  const vertCount = vertsPerSide * vertsPerSide;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  const minX = bounds.min.x;
  const minZ = bounds.min.z;
  const sizeX = bounds.max.x - minX;
  const sizeZ = bounds.max.z - minZ;

  for (let gz = 0; gz < vertsPerSide; gz++) {
    const v = gz / segs;
    const wz = minZ + v * sizeZ;
    for (let gx = 0; gx < vertsPerSide; gx++) {
      const u = gx / segs;
      const wx = minX + u * sizeX;

      const sample = sampleTerrainAt(wx, wz);
      const idx = gz * vertsPerSide + gx;
      const i3 = idx * 3;
      const i2 = idx * 2;

      positions[i3] = wx;
      positions[i3 + 1] = sample.height;
      positions[i3 + 2] = wz;

      // Finite-difference normal
      const hL = sampleTerrainAt(wx - 1.0, wz).height;
      const hR = sampleTerrainAt(wx + 1.0, wz).height;
      const hD = sampleTerrainAt(wx, wz - 1.0).height;
      const hU = sampleTerrainAt(wx, wz + 1.0).height;
      const nx = hL - hR;
      const ny = 2.0;
      const nz = hD - hU;
      const inv = 1 / Math.hypot(nx, ny, nz);
      normals[i3] = nx * inv;
      normals[i3 + 1] = ny * inv;
      normals[i3 + 2] = nz * inv;

      uvs[i2] = u * 4;
      uvs[i2 + 1] = v * 4;

      // Vertex color tinting by surface flag for zero-draw-call blended terrain
      if ((sample.surfaceFlags & 1) !== 0) {
        // Asphalt
        colors[i3] = 0.14;
        colors[i3 + 1] = 0.15;
        colors[i3 + 2] = 0.18;
      } else if ((sample.surfaceFlags & 2) !== 0) {
        // Sand / seabed
        colors[i3] = 0.88;
        colors[i3 + 1] = 0.78;
        colors[i3 + 2] = 0.58;
      } else if ((sample.surfaceFlags & 4) !== 0) {
        // Sidewalk
        colors[i3] = 0.74;
        colors[i3 + 1] = 0.71;
        colors[i3 + 2] = 0.67;
      } else {
        // Tropical turf
        colors[i3] = 0.22;
        colors[i3 + 1] = 0.48;
        colors[i3 + 2] = 0.24;
      }
    }
  }

  const quadCount = segs * segs;
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let gz = 0; gz < segs; gz++) {
    for (let gx = 0; gx < segs; gx++) {
      const a = gz * vertsPerSide + gx;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  return {
    chunkKey,
    lod,
    positions,
    normals,
    uvs,
    colors,
    indices,
    colliderVertices: positions.slice(),
    colliderIndices: indices.slice(),
  };
}

// Worker runtime listener (only executes inside a Web Worker global scope)
interface WorkerGlobalLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerMessageEnvelope>) => void) | null;
}

const maybeWorkerGlobal =
  typeof self !== 'undefined' &&
  typeof (self as unknown as { Window?: unknown }).Window === 'undefined' &&
  typeof (self as unknown as WorkerGlobalLike).postMessage === 'function'
    ? (self as unknown as WorkerGlobalLike)
    : null;

if (maybeWorkerGlobal) {
  maybeWorkerGlobal.onmessage = (event: MessageEvent<WorkerMessageEnvelope>) => {
    const msg = event.data;
    if (!msg || msg.channel !== 'chunk') {
      return;
    }

    if (msg.kind === 'chunk:init_sab') {
      const payload = msg.payload as ChunkInitSabPayload;
      const views = createHeightWaterGridViews(payload.heightWaterSAB);
      populateHeightWaterGrid(views);
      const reply: WorkerMessageEnvelope<'chunk:sab_ready', { cellCount: number }> = {
        channel: 'chunk',
        kind: 'chunk:sab_ready',
        tick: msg.tick,
        payload: { cellCount: views.heights.length },
      };
      maybeWorkerGlobal.postMessage(reply);
      return;
    }

    if (msg.kind === 'chunk:generate') {
      const req = msg.payload as ChunkGenerateRequestPayload;
      const result = buildChunkTerrainBuffers(
        req.chunkKey,
        req.bounds,
        req.lod,
        req.gridResolution
      );
      const reply: WorkerMessageEnvelope<'chunk:generated', ChunkGenerateResponsePayload> = {
        channel: 'chunk',
        kind: 'chunk:generated',
        tick: msg.tick,
        payload: result,
      };
      maybeWorkerGlobal.postMessage(reply, [
        result.positions.buffer,
        result.normals.buffer,
        result.uvs.buffer,
        result.colors.buffer,
        result.indices.buffer,
        result.colliderVertices.buffer,
        result.colliderIndices.buffer,
      ]);
    }
  };
}
