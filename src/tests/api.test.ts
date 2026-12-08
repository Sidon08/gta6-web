import { afterEach, describe, expect, it } from 'vitest';

interface MinimalHttpServer {
  listen(port: number, host: string, cb: () => void): void;
  address(): { port: number } | string | null;
  close(cb: () => void): void;
}

interface FsPromisesLike {
  mkdtemp(prefix: string): Promise<string>;
  rm(target: string, options: { recursive: boolean; force: boolean }): Promise<void>;
}

async function loadNodeHelpers(): Promise<{
  fs: FsPromisesLike;
  tmpdir: () => string;
  join: (...parts: string[]) => string;
  createApiServer: (dataDir?: string) => MinimalHttpServer;
}> {
  const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs/promises')) as unknown as FsPromisesLike;
  const osMod = (await import(/* @vite-ignore */ 'node:' + 'os')) as unknown as {
    tmpdir: () => string;
  };
  const pathMod = (await import(/* @vite-ignore */ 'node:' + 'path')) as unknown as {
    join: (...parts: string[]) => string;
  };
  // @ts-expect-error Pure ESM server module without .d.ts declaration file
  const apiMod = (await import('../../server/index.mjs')) as unknown as {
    createApiServer: (dataDir?: string) => MinimalHttpServer;
  };
  return {
    fs: fsMod,
    tmpdir: osMod.tmpdir,
    join: pathMod.join,
    createApiServer: apiMod.createApiServer,
  };
}

describe('gta6-api Backend Endpoints', () => {
  let activeServer: MinimalHttpServer | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (activeServer) {
      await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
      activeServer = null;
    }
    if (tempDir) {
      const { fs } = await loadNodeHelpers();
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('serves /api/health, /api/world-state, and atomic /api/save round-trip', async () => {
    const { fs, tmpdir, join, createApiServer } = await loadNodeHelpers();
    const dir = await fs.mkdtemp(join(tmpdir(), 'gta6-api-test-'));
    tempDir = dir;

    const server = createApiServer(dir);
    activeServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port for API test server');
    }
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      arch: string;
      uptimeSec: number;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.service).toBe('gta6-api');
    expect(typeof healthJson.arch).toBe('string');
    expect(healthJson.uptimeSec).toBeGreaterThanOrEqual(0);

    const worldRes = await fetch(`${baseUrl}/api/world-state`);
    expect(worldRes.status).toBe(200);
    const worldJson = (await worldRes.json()) as {
      serverTimeMs: number;
      syncedHour: number;
      syncedWeather: string;
    };
    expect(worldJson.serverTimeMs).toBeGreaterThan(0);
    expect(worldJson.syncedHour).toBeGreaterThanOrEqual(0);
    expect(worldJson.syncedHour).toBeLessThan(24);
    expect(typeof worldJson.syncedWeather).toBe('string');

    // Initial /api/save returns { save: null } with 200 (never 404)
    const emptySaveRes = await fetch(`${baseUrl}/api/save`);
    expect(emptySaveRes.status).toBe(200);
    expect(await emptySaveRes.json()).toEqual({ save: null });

    // POST /api/save stores atomically and GET /api/save reads it back
    const sampleSave = {
      activeProtagonist: 'lucia',
      cash: 4500,
      completedMissions: ['ocean_drive_heat'],
    };
    const postRes = await fetch(`${baseUrl}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sampleSave),
    });
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as { ok: boolean; savedAt: string };
    expect(postJson.ok).toBe(true);
    expect(typeof postJson.savedAt).toBe('string');

    const readSaveRes = await fetch(`${baseUrl}/api/save`);
    expect(readSaveRes.status).toBe(200);
    const readSaveJson = (await readSaveRes.json()) as typeof sampleSave & { savedAt: string };
    expect(readSaveJson.activeProtagonist).toBe('lucia');
    expect(readSaveJson.cash).toBe(4500);
    expect(readSaveJson.completedMissions).toEqual(['ocean_drive_heat']);
    expect(readSaveJson.savedAt).toBe(postJson.savedAt);

    // Rejects invalid JSON with 400 and oversized payload (> 128KB) with 413
    const badRes = await fetch(`${baseUrl}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    expect(badRes.status).toBe(400);

    const bigPayload = JSON.stringify({ pad: 'x'.repeat(140 * 1024) });
    const bigRes = await fetch(`${baseUrl}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigPayload,
    });
    expect(bigRes.status).toBe(413);
  });
});
