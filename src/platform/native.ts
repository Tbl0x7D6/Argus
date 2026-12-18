import { requireNativeModule } from 'expo';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Hosts, type SecretStorage } from '../core/hosts';
import { PreferencesStore } from '../core/preferences';
import { ConnectionError, type Dial, type TransportEvent } from '../core/transport';

const native = requireNativeModule<{
  open(json: string): number;
  push(id: number, message: string): boolean;
  read(id: number): Promise<string | null>;
  close(id: number): void;
  exportFile(local: string): Promise<boolean>;
}>('ArgusSSH');

export const exportFile = (local: string) => native.exportFile(local);

export const dial: Dial = (login) => {
  const id = native.open(JSON.stringify(login));
  if (!id) throw new ConnectionError('connect');
  let closed = false;
  return {
    async read() {
      const json = await native.read(id);
      return closed || !json ? null : (JSON.parse(json) as TransportEvent[]);
    },
    push(command) {
      return !closed && native.push(id, JSON.stringify(command));
    },
    close() {
      if (!closed) {
        closed = true;
        native.close(id);
      }
    },
  };
};

const options: SecureStore.SecureStoreOptions = {
  keychainService: 'app.argus.mobile.ssh',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const storage: SecretStorage = {
  get: (key) => SecureStore.getItemAsync(key, options),
  set: (key, value) => SecureStore.setItemAsync(key, value, options),
  remove: (key) => SecureStore.deleteItemAsync(key, options),
};
export const hosts = new Hosts(storage, Crypto.randomUUID);
export const preferences = new PreferencesStore(storage);
