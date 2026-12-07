/**
 * Drop-in AAA AssetRegistry:
 * - Reads /assets/manifest.json
 * - Memory LRU Cache with byte-budget eviction (default 512 MB)
 * - Persistent IndexedDB cache ('gta6-asset-cache-v1')
 * - HTTP Range streaming for .glb (Draco/Meshopt decoder ready), .ktx2, .ogg, .json
 * - Instant fallback to IProceduralAssetFactory + async background hot-swap callback
 */

import type {
  AssetId,
  AssetKind,
  AssetLoadResult,
  AssetManifestEntry,
  IAssetRegistry,
  IProceduralAssetFactory,
} from '../core/contracts/index.js';

const DEFAULT_MEMORY_BUDGET_BYTES = 512 * 1024 * 1024;
const DEFAULT_RANGE_CHUNK_BYTES = 512 * 1024;
const IDB_NAME = 'gta6-asset-cache-v1';
const IDB_VERSION = 1;
const IDB_STORE = 'assets';

export interface AssetDecoderHooks {
  decodeGlb?: (buffer: ArrayBuffer, entry: AssetManifestEntry) => Promise<unknown>;
  decodeKtx2?: (buffer: ArrayBuffer, entry: AssetManifestEntry) => Promise<unknown>;
  decodeOgg?: (buffer: ArrayBuffer, entry: AssetManifestEntry) => Promise<unknown>;
}

export interface AssetRegistryConfig {
  readonly memoryBudgetBytes?: number;
  readonly rangeChunkBytes?: number;
  readonly decoders?: AssetDecoderHooks;
}

interface CacheNode {
  readonly id: AssetId;
  readonly result: AssetLoadResult<unknown>;
  readonly byteSize: number;
}

interface StoredIndexedDbRecord {
  readonly id: string;
  readonly kind: AssetKind;
  readonly version: number;
  readonly buffer: ArrayBuffer;
  readonly storedAtMs: number;
}

function hashAssetId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function estimateProceduralByteSize(asset: unknown): number {
  if (asset instanceof ArrayBuffer) return asset.byteLength;
  if (ArrayBuffer.isView(asset)) return asset.byteLength;
  // Reasonable default footprint estimate for a procedural Three.js group/texture
  return 64 * 1024;
}

export class AssetRegistry implements IAssetRegistry {
  private readonly memoryBudgetBytes: number;
  private readonly rangeChunkBytes: number;
  private readonly decoders: AssetDecoderHooks;

  private readonly manifest = new Map<AssetId, AssetManifestEntry>();
  private readonly factories = new Map<string, IProceduralAssetFactory<unknown>>();
  private readonly lruCache = new Map<AssetId, CacheNode>();
  private readonly inflightUpgrades = new Map<AssetId, Promise<void>>();

  private db: IDBDatabase | null = null;
  private memoryBytes = 0;
  private networkHits = 0;
  private indexedDbHits = 0;
  private proceduralFallbacks = 0;

  constructor(config: AssetRegistryConfig = {}) {
    this.memoryBudgetBytes = config.memoryBudgetBytes ?? DEFAULT_MEMORY_BUDGET_BYTES;
    this.rangeChunkBytes = config.rangeChunkBytes ?? DEFAULT_RANGE_CHUNK_BYTES;
    this.decoders = config.decoders ?? {};
  }

  async init(): Promise<void> {
    if (typeof indexedDB === 'undefined') {
      return;
    }

    try {
      this.db = await new Promise<IDBDatabase | null>((resolve) => {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const database = req.result;
          if (!database.objectStoreNames.contains(IDB_STORE)) {
            database.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
    } catch {
      this.db = null;
    }
  }

  async loadManifest(manifestUrl = '/assets/manifest.json'): Promise<number> {
    if (typeof fetch !== 'function') {
      return 0;
    }

    try {
      const response = await fetch(manifestUrl);
      if (!response.ok) {
        return 0;
      }
      const raw: unknown = await response.json();
      const entries = Array.isArray(raw)
        ? raw
        : typeof raw === 'object' && raw !== null && Array.isArray((raw as { assets?: unknown }).assets)
          ? (raw as { assets: unknown[] }).assets
          : [];

      let loaded = 0;
      for (const item of entries) {
        if (typeof item === 'object' && item !== null && 'id' in item && 'url' in item) {
          const entry = item as AssetManifestEntry;
          this.manifest.set(entry.id, entry);
          loaded++;
        }
      }
      return loaded;
    } catch {
      return 0;
    }
  }

  registerProceduralFactory<T>(factory: IProceduralAssetFactory<T>): void {
    this.factories.set(factory.factoryId, factory as IProceduralAssetFactory<unknown>);
  }

  getCachedSync<T>(id: AssetId): AssetLoadResult<T> | null {
    const node = this.lruCache.get(id);
    if (!node) return null;

    // Refresh LRU recency by reinserting
    this.lruCache.delete(id);
    this.lruCache.set(id, node);
    return node.result as AssetLoadResult<T>;
  }

  async getOrCreate<T>(
    id: AssetId,
    onHotSwap?: (upgradedAsset: AssetLoadResult<T>) => void
  ): Promise<AssetLoadResult<T>> {
    // 1. Memory LRU Cache hit
    const cached = this.getCachedSync<T>(id);
    if (cached) {
      if (cached.isProceduralFallback && onHotSwap && this.manifest.has(id)) {
        this.scheduleBackgroundHotSwap(id, onHotSwap);
      }
      return cached;
    }

    const entry = this.manifest.get(id);

    // 2. Persistent IndexedDB cache hit
    if (entry && this.db) {
      const stored = await this.readFromIndexedDB(id, entry.version);
      if (stored) {
        const decoded = await this.decodeBinaryAsset(stored.buffer, entry);
        const result: AssetLoadResult<T> = {
          id,
          asset: decoded as T,
          source: 'indexeddb',
          byteSize: stored.buffer.byteLength,
          isProceduralFallback: false,
        };
        this.indexedDbHits++;
        this.putInMemoryCache(id, result as AssetLoadResult<unknown>);
        return result;
      }
    }

    // 3. Instant Procedural-First fallback + async network Range streaming hot-swap
    const factoryId = entry?.fallbackFactoryId ?? (id as string);
    const factory = this.factories.get(factoryId);
    if (factory) {
      const procAsset = factory.createProcedural(hashAssetId(id));
      const byteSize = estimateProceduralByteSize(procAsset);
      const fallbackResult: AssetLoadResult<T> = {
        id,
        asset: procAsset as T,
        source: 'procedural_fallback',
        byteSize,
        isProceduralFallback: true,
      };
      this.proceduralFallbacks++;
      this.putInMemoryCache(id, fallbackResult as AssetLoadResult<unknown>);

      if (entry && onHotSwap) {
        this.scheduleBackgroundHotSwap(id, onHotSwap);
      }
      return fallbackResult;
    }

    // 4. Direct HTTP Range network fetch if no procedural factory exists
    if (entry) {
      const upgraded = await this.fetchAndCacheEntry<T>(entry);
      if (upgraded) {
        return upgraded;
      }
    }

    throw new Error(`AssetRegistry: unable to resolve asset '${id}' (no manifest entry or procedural factory)`);
  }

  evictMemoryAboveBudget(maxBytes: number): number {
    let evictedCount = 0;
    const target = Math.max(0, maxBytes);
    for (const [key, node] of this.lruCache) {
      if (this.memoryBytes <= target) break;
      this.lruCache.delete(key);
      this.memoryBytes = Math.max(0, this.memoryBytes - node.byteSize);
      evictedCount++;
    }
    return evictedCount;
  }

  async clearIndexedDBCache(): Promise<void> {
    if (!this.db) return;
    await new Promise<void>((resolve) => {
      if (!this.db) {
        resolve();
        return;
      }
      const tx = this.db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
  }

  getStats(): {
    readonly memoryBytes: number;
    readonly cachedCount: number;
    readonly networkHits: number;
    readonly indexedDbHits: number;
    readonly proceduralFallbacks: number;
  } {
    return {
      memoryBytes: this.memoryBytes,
      cachedCount: this.lruCache.size,
      networkHits: this.networkHits,
      indexedDbHits: this.indexedDbHits,
      proceduralFallbacks: this.proceduralFallbacks,
    };
  }

  private putInMemoryCache(id: AssetId, result: AssetLoadResult<unknown>): void {
    const existing = this.lruCache.get(id);
    if (existing) {
      this.memoryBytes = Math.max(0, this.memoryBytes - existing.byteSize);
      this.lruCache.delete(id);
    }
    this.lruCache.set(id, { id, result, byteSize: result.byteSize });
    this.memoryBytes += result.byteSize;
    this.evictMemoryAboveBudget(this.memoryBudgetBytes);
  }

  private scheduleBackgroundHotSwap<T>(
    id: AssetId,
    onHotSwap: (upgradedAsset: AssetLoadResult<T>) => void
  ): void {
    const entry = this.manifest.get(id);
    if (!entry) return;

    let inflight = this.inflightUpgrades.get(id);
    if (!inflight) {
      inflight = this.fetchAndCacheEntry<T>(entry)
        .then((upgraded) => {
          if (upgraded) {
            onHotSwap(upgraded);
          }
        })
        .catch(() => {
          // Keep procedural asset active when remote AAA asset is absent
        })
        .finally(() => {
          this.inflightUpgrades.delete(id);
        });
      this.inflightUpgrades.set(id, inflight);
    } else {
      void inflight.then(() => {
        const latest = this.getCachedSync<T>(id);
        if (latest && !latest.isProceduralFallback) {
          onHotSwap(latest);
        }
      });
    }
  }

  private async fetchAndCacheEntry<T>(
    entry: AssetManifestEntry
  ): Promise<AssetLoadResult<T> | null> {
    if (typeof fetch !== 'function') return null;

    const buffer = await this.fetchWithRangeStreaming(entry);
    if (!buffer) return null;

    const decoded = await this.decodeBinaryAsset(buffer, entry);
    if (this.db) {
      await this.writeToIndexedDB({
        id: entry.id,
        kind: entry.kind,
        version: entry.version,
        buffer,
        storedAtMs: Date.now(),
      });
    }

    const result: AssetLoadResult<T> = {
      id: entry.id,
      asset: decoded as T,
      source: 'network_stream',
      byteSize: buffer.byteLength,
      isProceduralFallback: false,
    };
    this.networkHits++;
    this.putInMemoryCache(entry.id, result as AssetLoadResult<unknown>);
    return result;
  }

  /** Streams large .glb/.ktx2/.ogg files via HTTP Range requests when byteSize exceeds chunk threshold. */
  private async fetchWithRangeStreaming(entry: AssetManifestEntry): Promise<ArrayBuffer | null> {
    try {
      if (entry.byteSize > this.rangeChunkBytes) {
        const chunks: Uint8Array[] = [];
        let offset = 0;
        let totalLength = 0;

        while (offset < entry.byteSize) {
          const end = Math.min(offset + this.rangeChunkBytes - 1, entry.byteSize - 1);
          const resp = await fetch(entry.url, {
            headers: { Range: `bytes=${offset}-${end}` },
          });
          if (!resp.ok) {
            return null;
          }
          const part = new Uint8Array(await resp.arrayBuffer());
          chunks.push(part);
          totalLength += part.byteLength;
          // If server returned full 200 instead of 206 Partial Content, we already have all bytes
          if (resp.status === 200 || part.byteLength === 0) {
            break;
          }
          offset += part.byteLength;
        }

        const combined = new Uint8Array(totalLength);
        let cursor = 0;
        for (const chunk of chunks) {
          combined.set(chunk, cursor);
          cursor += chunk.byteLength;
        }
        return combined.buffer;
      }

      const resp = await fetch(entry.url);
      if (!resp.ok) return null;
      return await resp.arrayBuffer();
    } catch {
      return null;
    }
  }

  private async decodeBinaryAsset(
    buffer: ArrayBuffer,
    entry: AssetManifestEntry
  ): Promise<unknown> {
    switch (entry.kind) {
      case 'mesh_glb':
        return this.decoders.decodeGlb ? this.decoders.decodeGlb(buffer, entry) : buffer;
      case 'texture_ktx2':
        return this.decoders.decodeKtx2 ? this.decoders.decodeKtx2(buffer, entry) : buffer;
      case 'audio_ogg':
        return this.decoders.decodeOgg ? this.decoders.decodeOgg(buffer, entry) : buffer;
      case 'json_data': {
        const text = new TextDecoder().decode(buffer);
        return JSON.parse(text) as unknown;
      }
    }
  }

  private async readFromIndexedDB(
    id: AssetId,
    expectedVersion: number
  ): Promise<StoredIndexedDbRecord | null> {
    if (!this.db) return null;
    return await new Promise<StoredIndexedDbRecord | null>((resolve) => {
      if (!this.db) {
        resolve(null);
        return;
      }
      try {
        const tx = this.db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as StoredIndexedDbRecord | undefined;
          if (rec && rec.version === expectedVersion) {
            resolve(rec);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async writeToIndexedDB(record: StoredIndexedDbRecord): Promise<void> {
    if (!this.db) return;
    await new Promise<void>((resolve) => {
      if (!this.db) {
        resolve();
        return;
      }
      try {
        const tx = this.db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
