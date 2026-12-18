import type { Call } from './rpc';

// Disk storage is optional and only handles image bytes. Executable HTML and
// interaction state live in memory, never in the persistent image store.
export interface ImageStore {
  read(key: string): Promise<string | undefined>;
  write(key: string, base64: string): Promise<void>;
}

type Asset = { value: string; revision?: string; ratio?: number };
type Entry = Asset & { expires: number; cost: number };
type Result = Asset & { saveImageAs?: string; transient?: boolean };
type Read = (old: Asset | undefined, store?: ImageStore) => Promise<Result>;

export const fileFreshness = 60_000;
export const diskLifetime = 7 * 24 * 60 * 60 * 1000;
export const diskLimit = 96 * 1024 * 1024;
export const maxDiskEntries = 160;

// Share in-flight reads and recently displayed data between recycled cells,
// files, and both conversations. This object belongs to a single workspace.
export class MediaCache {
  store?: ImageStore;
  private pending = new Map<string, Promise<Asset>>();
  private entries = new Map<string, Entry>();
  private bytes = 0;
  private home?: string;
  get scope() {
    return this.home;
  }

  constructor(
    private limit = 32 * 1024 * 1024,
    private now = Date.now,
  ) {}

  bind(rpc: Call, home = '') {
    if (this.home !== undefined && this.home !== home) this.clear();
    this.home = home;
    // A reconnect must not inherit a failed request from the old transport.
    this.pending.clear();
    caches.set(rpc, this);
  }

  clear() {
    this.entries.clear();
    this.pending.clear();
    this.bytes = 0;
  }

  // A display hint can outlive freshness. fetch() never uses that grace
  // period, so the caller can keep a thumbnail visible during revalidation.
  peek(key: string, grace = 0) {
    const entry = this.entries.get(key);
    if (entry && entry.expires + grace > this.now()) return entry;
  }

  private forget(key: string) {
    const old = this.entries.get(key);
    if (old) {
      this.entries.delete(key);
      this.bytes -= old.cost;
    }
  }

  private put(key: string, data: Asset, ttl: number) {
    this.forget(key);
    const cost = 2 * (data.value.length + key.length);
    if (cost > this.limit) return;
    while (this.bytes + cost > this.limit || this.entries.size >= 96)
      this.forget(this.entries.keys().next().value!);
    this.entries.set(key, { ...data, expires: this.now() + ttl, cost });
    this.bytes += cost;
  }

  fetch(key: string, ttl: number, read: Read, force = false): Promise<Asset> {
    if (!force) {
      const running = this.pending.get(key);
      if (running) return running;
      const hit = this.peek(key);
      if (hit) {
        this.entries.delete(key);
        this.entries.set(key, hit);
        return Promise.resolve(hit);
      }
    }
    const old = this.entries.get(key);
    if (force) this.forget(key);
    const store = this.store;
    const request = read(force ? undefined : old, force ? undefined : store)
      .then(({ value, revision, ratio, saveImageAs, transient }) => {
        const asset = { value, revision, ratio };
        // A refresh or clear may have superseded this operation.
        if (this.pending.get(key) !== request) return asset;
        if (!transient) this.put(key, asset, ttl);
        if (store && saveImageAs && value.startsWith('data:image/')) {
          void store.write(saveImageAs, value.slice(value.indexOf(',') + 1)).catch(() => {});
        }
        return asset;
      })
      .catch((error) => {
        // Do not redisplay a deleted file on the next mount. A newer
        // concurrent refresh must keep its entry even if this read fails.
        if (old && this.pending.get(key) === request) this.forget(key);
        throw error;
      })
      .finally(() => {
        if (this.pending.get(key) === request) this.pending.delete(key);
      });
    this.pending.set(key, request);
    return request;
  }
}

const caches = new WeakMap<Call, MediaCache>();
export function mediaCache(rpc: Call) {
  let cache = caches.get(rpc);
  if (!cache) {
    cache = new MediaCache();
    caches.set(rpc, cache);
  }
  return cache;
}

type StoredFile = { modified: number; size: number };
export function evictions<T extends StoredFile>(files: T[], now: number) {
  const remove: T[] = [];
  let bytes = 0;
  let count = 0;
  for (const file of [...files].sort((a, b) => b.modified - a.modified)) {
    const age = now - file.modified;
    if (
      age < 0 ||
      age >= diskLifetime ||
      file.size <= 0 ||
      count >= maxDiskEntries ||
      bytes + file.size > diskLimit
    ) {
      remove.push(file);
      continue;
    }
    bytes += file.size;
    count++;
  }
  return remove;
}
