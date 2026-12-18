import {
  AESEncryptionKey,
  AESKeySize,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  CryptoDigestAlgorithm,
  digestStringAsync,
} from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import type { Host } from '../core/hosts';
import { maxImageBytes } from '../core/files';
import { diskLifetime, evictions, type ImageStore } from '../core/mediaCache';

const root = () => new Directory(Paths.cache, 'ArgusImages-v1');
const options = {
  keychainService: 'app.argus.mobile.images',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const digest = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);

// Serialize mutations with profile removal, key creation and on-disk eviction.
// All failures are recoverable: there is never a plaintext fallback.
let queue: Promise<void> = Promise.resolve();
function sequence<T>(job: () => Promise<T>) {
  const result = queue.then(job);
  queue = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function keyFor(profile: string) {
  const id = 'argus.media.' + profile;
  const saved = await SecureStore.getItemAsync(id, options);
  if (saved) return AESEncryptionKey.import(saved, 'base64');
  const key = await AESEncryptionKey.generate(AESKeySize.AES256);
  await SecureStore.setItemAsync(id, await key.encoded('base64'), options);
  return key;
}

function trim() {
  const base = root();
  if (!base.exists) return;
  const entries: { file: File; modified: number; size: number }[] = [];
  for (const dir of base.list()) {
    if (!(dir instanceof Directory) || !/^[a-f0-9]{64}$/.test(dir.name)) continue;
    for (const file of dir.list()) {
      if (file instanceof File && /^[a-f0-9]{64}$/.test(file.name)) {
        entries.push({ file, modified: file.modificationTime ?? 0, size: file.size });
      }
    }
  }
  for (const { file } of evictions(entries, Date.now())) file.delete();
}

export function pruneImages() {
  void sequence(async () => trim()).catch(() => {});
}

export function clearImages(id: string) {
  return sequence(async () => {
    const profile = await digest(id);
    const dir = new Directory(root(), profile);
    try {
      if (dir.exists) dir.delete();
    } finally {
      await SecureStore.deleteItemAsync('argus.media.' + profile, options);
    }
  });
}

export function imageStore(host: Host): ImageStore | undefined {
  if (!host.fingerprint) return;
  // No account names, thread IDs, paths or login credentials in filenames.
  const identity = [
    host.id,
    host.host,
    host.port,
    host.user,
    host.fingerprint,
    host.binary,
    host.socket,
  ];
  async function locate(key: string) {
    const profile = await digest(host.id);
    const name = await digest(JSON.stringify([identity, key]));
    const dir = new Directory(root(), profile);
    const file = new File(dir, name);
    // Authenticate the cache identity along with the contents.
    const additionalData = new TextEncoder().encode(name);
    return { dir, file, profile, additionalData };
  }
  return {
    read: (key) =>
      sequence(async () => {
        const { file, profile, additionalData } = await locate(key);
        if (!file.exists) return;
        const age = Date.now() - (file.modificationTime ?? 0);
        if (age < 0 || age >= diskLifetime || file.size <= 28 || file.size > maxImageBytes + 28) {
          file.delete();
          return;
        }
        try {
          const sealed = AESSealedData.fromCombined(await file.bytes());
          return await aesDecryptAsync(sealed, await keyFor(profile), {
            additionalData,
            output: 'base64',
          });
        } catch {
          if (file.exists) file.delete();
          return;
        }
      }),
    write: (key, value) =>
      sequence(async () => {
        if (Paths.availableDiskSpace < 64 * 1024 * 1024) return;
        const { dir, file, profile, additionalData } = await locate(key);
        const sealed = await aesEncryptAsync(value, await keyFor(profile), { additionalData });
        if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
        await file.write(await sealed.combined());
        trim();
      }),
  };
}
