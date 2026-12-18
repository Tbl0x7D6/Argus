import assert from 'node:assert/strict';
import test from 'node:test';
import { cachedImage, inlineImage, loadImage, type ChatImage } from '../src/core/media';
import {
  diskLifetime,
  diskLimit,
  evictions,
  fileFreshness,
  MediaCache,
  mediaCache,
  type ImageStore,
} from '../src/core/mediaCache';
import type { Call, Params } from '../src/core/rpc';
import { loadVisualization, NeedsConfirmation } from '../src/core/visualization';

const remote = { kind: 'remote', path: '/repo/img.png' } as const;
const ref = {
  kind: 'deferred',
  ref: { turnId: 'turn', itemId: 'item', index: 1, sourceKey: 'content' },
} as const;
const png = Buffer.from('iVBORw0KGgoAAA==', 'base64');
const other = Buffer.from('iVBORw0KGgoAAQ==', 'base64');
const uri = (bytes: Buffer) => inlineImage(bytes.toString('base64'));
function reader() {
  const calls: string[] = [];
  const state = { bytes: png, modifiedAtMs: 100, gone: false, link: '', fail: false };
  const rpc: Call = {
    call: async <T>(method: string, p: Params) => {
      calls.push(method);
      if (state.fail) throw new Error('no network');
      if (method === 'thread/images/read') return { url: state.link || uri(state.bytes) } as T;
      if (method === 'fs/getMetadata') {
        if (state.gone) throw new Error('ENOENT');
        return {
          isDirectory: p.path === '/repo',
          isFile: p.path !== '/repo',
          isSymlink: false,
          modifiedAtMs: state.modifiedAtMs,
          sizeBytes: state.bytes.length,
        } as T;
      }
      if (method === 'fs/readFile') return { dataBase64: state.bytes.toString('base64') } as T;
      return assert.fail(method);
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  return { rpc, state, calls };
}
function disk(): ImageStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    read: async (k) => items.get(k),
    write: async (k, data) => {
      items.set(k, data);
    },
  };
}

test('coalesce reads, reuse bytes and aspect ratio across views, then revalidate remote files', async () => {
  let now = 0;
  const cache = new MediaCache(undefined, () => now);
  const { rpc, state, calls } = reader();
  cache.bind(rpc);
  const reads = await Promise.all([loadImage(rpc, 'main', remote), loadImage(rpc, 'side', remote)]);
  assert.deepEqual(reads, [uri(png), uri(png)]);
  assert.deepEqual(calls, ['fs/getMetadata', 'fs/readFile']);
  const entry = cachedImage(rpc, 'main', remote)!;
  entry.ratio = 0.85;
  assert.equal(cachedImage(rpc, undefined, remote)?.ratio, 0.85);
  now += fileFreshness - 10;
  assert.equal(await loadImage(rpc, 'main', remote), uri(png));
  assert.equal(calls.length, 2);
  now += 10;
  assert.equal(cachedImage(rpc, 'main', remote)?.value, uri(png));
  assert.equal(cachedImage(rpc, 'main', { ...remote, explicit: true }), undefined);
  assert.equal(await loadImage(rpc, 'main', remote), uri(png));
  assert.deepEqual(calls.slice(2), ['fs/getMetadata']);
  now += fileFreshness;
  state.modifiedAtMs++;
  state.bytes = other;
  assert.equal(await loadImage(rpc, 'main', remote), uri(other));
  assert.equal(cachedImage(rpc, 'main', remote)?.ratio, undefined);
  state.bytes = png;
  assert.equal(await loadImage(rpc, 'main', remote, true), uri(png));
  assert.equal(calls.filter((c) => c === 'fs/readFile').length, 3);
  now += fileFreshness;
  state.gone = true;
  const missing = loadImage(rpc, 'main', remote);
  assert.equal(cachedImage(rpc, 'main', remote)?.value, uri(png));
  await assert.rejects(missing, /ENOENT/);
  assert.equal(cachedImage(rpc, 'main', remote), undefined);
});

test('a late missing-file response cannot clear a new image during revalidation', async () => {
  let now = 0;
  const cache = new MediaCache(1024, () => now);
  await cache.fetch('file', 1, async () => ({ value: 'old' }));
  now++;
  assert.equal(cache.peek('file'), undefined);
  assert.equal(cache.peek('file', 1000)?.value, 'old');
  let missing!: (error: Error) => void;
  const pending = cache.fetch(
    'file',
    1,
    () =>
      new Promise((_, reject) => {
        missing = reject;
      }),
  );
  await cache.fetch('file', 1, async () => ({ value: 'new' }), true);
  missing(new Error('ENOENT'));
  await assert.rejects(pending, /ENOENT/);
  assert.equal(cache.peek('file')?.value, 'new');
});

test('a new client verifies file metadata against disk, attachments reuse immutable content, no cross-thread or server hits', async () => {
  const storage = disk();
  const first = reader(),
    second = reader();
  for (const { rpc } of [first, second]) mediaCache(rpc).store = storage;
  await loadImage(first.rpc, 'a', ref);
  await loadImage(first.rpc, 'a', remote);
  assert.equal(storage.items.size, 2);
  assert.equal(await loadImage(second.rpc, 'a', ref), uri(png));
  assert.equal(await loadImage(second.rpc, 'a', remote), uri(png));
  assert.deepEqual(second.calls, ['fs/getMetadata']);
  second.state.bytes = other;
  await loadImage(second.rpc, 'b', ref);
  await loadImage(second.rpc, 'a', { ...ref, ref: { ...ref.ref, index: 3 } });
  await loadImage(second.rpc, 'a', { ...ref, ref: { ...ref.ref, sourceKey: 'other' } });
  assert.equal(second.calls.filter((m) => m === 'thread/images/read').length, 3);
  assert.equal(await loadImage(second.rpc, 'a', ref), uri(png));
  const third = reader();
  third.state.modifiedAtMs++;
  third.state.bytes = other;
  mediaCache(third.rpc).store = storage;
  assert.equal(await loadImage(third.rpc, 'a', remote), uri(other));
  assert.equal(third.calls.at(-1), 'fs/readFile');
  const isolated = reader();
  isolated.state.bytes = other;
  assert.equal(await loadImage(isolated.rpc, 'a', ref), uri(other));
  assert.equal(isolated.calls.length, 1);
});

test('workspace reconnect keeps successful entries, different server home and clear invalidate them', async () => {
  const cache = new MediaCache();
  cache.store = disk();
  const a = reader(),
    b = reader(),
    c = reader();
  cache.bind(a.rpc, '/first');
  await loadImage(a.rpc, 'a', ref);
  cache.bind(b.rpc, '/first');
  assert.equal(await loadImage(b.rpc, 'a', ref), uri(png));
  assert.equal(b.calls.length, 0);
  cache.bind(c.rpc, '/other');
  c.state.bytes = other;
  assert.equal(await loadImage(c.rpc, 'a', ref), uri(other));
  assert.equal(c.calls.length, 1);
  cache.clear();
  assert.equal(cachedImage(c.rpc, 'a', ref), undefined);
});

test('disk errors never suppress a good remote response, and signed URLs and inline data never enter storage', async () => {
  const { rpc, state, calls } = reader();
  const store = disk();
  mediaCache(rpc).store = store;
  state.link = 'https://example.org/private.png?token=abc';
  for (let n = 0; n < 2; n++) assert.equal(await loadImage(rpc, 'a', ref), state.link);
  const sources: ChatImage[] = [
    { kind: 'web', url: state.link },
    { kind: 'inline', uri: uri(png) },
  ];
  for (const s of sources) await loadImage(rpc, 'a', s);
  assert.deepEqual(calls, ['thread/images/read', 'thread/images/read']);
  assert.equal(store.items.size, 0);
  assert.equal(cachedImage(rpc, 'a', ref), undefined);
  state.link = '';
  mediaCache(rpc).store = {
    read: async () => {
      throw Error('corrupt');
    },
    write: async () => {
      throw Error('no disk space');
    },
  };
  assert.equal(await loadImage(rpc, 'a', remote), uri(png));
  state.fail = true;
  await assert.rejects(loadImage(rpc, 'a', ref), /no network/);
  state.fail = false;
  assert.equal(await loadImage(rpc, 'a', ref), uri(png));
});

test('memory is bounded and an older read cannot undo a refresh or repopulate a cleared cache', async () => {
  const cache = new MediaCache(12);
  for (const key of ['a', 'b', 'a', 'c'])
    await cache.fetch(key, 10000, async () => ({ value: '12' }));
  assert(cache.peek('a') && cache.peek('c') && !cache.peek('b'));
  let release!: (value: { value: string }) => void;
  const old = cache.fetch(
    'd',
    10000,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await cache.fetch('d', 10000, async () => ({ value: 'ok' }), true);
  release({ value: 'no' });
  await old;
  assert.equal(cache.peek('d')?.value, 'ok');
  const pending = cache.fetch(
    'e',
    10000,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  cache.clear();
  release({ value: '1' });
  await pending;
  assert.equal(cache.peek('e'), undefined);
});

test('disk eviction enforces a global size, count, and age limit', () => {
  const now = diskLifetime * 2;
  const old = { size: 1, modified: now - diskLifetime };
  const later = { size: diskLimit, modified: now };
  const previous = { size: 1, modified: now - 1 };
  assert.deepEqual(evictions([old, later, previous], now), [previous, old]);
  const small = Array.from({ length: 164 }, (_, i) => ({ size: 20, modified: now - i }));
  assert.deepEqual(evictions(small, now), small.slice(160));
});

test('charts share the memory budget, preserve the consent boundary and never enter persistent storage', async () => {
  const { rpc, state, calls } = reader();
  const cache = mediaCache(rpc);
  const store = disk();
  cache.store = store;
  state.bytes = Buffer.from('<p>first</p>');
  const path = '/repo/chart.html';
  for (let n = 0; n < 2; n++)
    assert.equal((await loadVisualization(rpc, path, '/repo')).html, '<p>first</p>');
  assert.equal(calls.filter((c) => c === 'fs/readFile').length, 1);
  await assert.rejects(loadVisualization(rpc, path), NeedsConfirmation);
  state.bytes = Buffer.from('<p>second</p>');
  assert.equal((await loadVisualization(rpc, path, '/repo', false, true)).html, '<p>second</p>');
  assert.equal(store.items.size, 0);
});
