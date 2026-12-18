import assert from 'node:assert/strict';
import { Hosts, type SecretStorage } from '../src/core/hosts';

export function vault() {
  const values = new Map<string, string>();
  let serial = 0,
    failIndex = false;
  const storage: SecretStorage = {
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value) {
      assert.match(key, /^[a-zA-Z0-9_.-]+$/);
      assert(Buffer.byteLength(value) < 2048);
      if (failIndex && key === 'argus.hosts.v1') throw new Error('storage unavailable');
      values.set(key, value);
    },
    async remove(key) {
      values.delete(key);
    },
  };
  const hosts = new Hosts(storage, () => String(++serial));
  return {
    storage,
    values,
    hosts,
    blockWrites: () => {
      failIndex = true;
    },
  };
}
