import http from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_SAVE_BYTES = 128 * 1024;
const START_TIME_MS = Date.now();

const WEATHER_CYCLE = ['clear', 'tropical_clouds', 'storm_rain', 'neon_fog'];

function sendJson(res, statusCode, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBodyWithLimit(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

export function createApiServer(dataDir = process.env.GTA6_DATA_DIR || '/data') {
  const savesFile = path.join(dataDir, 'saves.json');
  const tmpFile = path.join(dataDir, 'saves.json.tmp');

  return http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0] || '/';
    const method = req.method || 'GET';

    try {
      if (method === 'GET' && urlPath === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'gta6-api',
          arch: process.arch,
          uptimeSec: Number(((Date.now() - START_TIME_MS) / 1000).toFixed(2)),
        });
        return;
      }

      if (method === 'GET' && urlPath === '/api/world-state') {
        const now = Date.now();
        // 1 real second = 1 in-game minute -> 24h cycle every 1440s
        const syncedHour = Number((((now / 1000) / 60) % 24).toFixed(2));
        const weatherIdx = Math.floor((now / (1000 * 300)) % WEATHER_CYCLE.length);
        sendJson(res, 200, {
          serverTimeMs: now,
          syncedHour,
          syncedWeather: WEATHER_CYCLE[weatherIdx] || 'clear',
        });
        return;
      }

      if (method === 'GET' && urlPath === '/api/save') {
        try {
          const raw = await readFile(savesFile, 'utf8');
          JSON.parse(raw);
          sendJson(res, 200, raw);
        } catch {
          sendJson(res, 200, { save: null });
        }
        return;
      }

      if (method === 'POST' && urlPath === '/api/save') {
        const rawBody = await readBodyWithLimit(req, MAX_SAVE_BYTES);
        let parsed;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
          return;
        }
        if (typeof parsed !== 'object' || parsed === null) {
          sendJson(res, 400, { ok: false, error: 'Save payload must be a JSON object' });
          return;
        }

        const savedAt = new Date().toISOString();
        const envelope = JSON.stringify({ ...parsed, savedAt });
        if (Buffer.byteLength(envelope, 'utf8') > MAX_SAVE_BYTES + 256) {
          sendJson(res, 413, { ok: false, error: 'Payload exceeds 128 KB limit' });
          return;
        }

        await mkdir(dataDir, { recursive: true });
        await writeFile(tmpFile, envelope, 'utf8');
        await rename(tmpFile, savesFile);
        sendJson(res, 200, { ok: true, savedAt });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number(err.statusCode)
          : 500;
      sendJson(res, status, {
        ok: false,
        error: err instanceof Error ? err.message : 'Internal server error',
      });
    }
  });
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const port = Number(process.env.PORT || 3000);
  const server = createApiServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`[gta6-api] listening on 0.0.0.0:${port} (arch=${process.arch})`);
  });
}
