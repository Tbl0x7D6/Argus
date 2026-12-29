import type { SecretStorage } from './hosts';

export type Preferences = {
  appearance: 'auto' | 'light' | 'dark';
  textSize: 'small' | 'medium' | 'large';
  groupLimit: 3 | 5 | 10;
  showPaths: boolean;
  collapseTools: boolean;
  haptics: boolean;
  keepSsh: boolean;
};
export const defaults: Preferences = {
  appearance: 'auto',
  textSize: 'medium',
  groupLimit: 5,
  showPaths: false,
  collapseTools: true,
  haptics: true,
  keepSsh: true,
};
export const textScale = { small: 0.9, medium: 1, large: 1.16 };

function decode(raw: string | null): Preferences {
  if (!raw) return defaults;
  const prefs = JSON.parse(raw) as Partial<Preferences>;
  return {
    appearance:
      prefs.appearance === 'light' || prefs.appearance === 'dark' ? prefs.appearance : 'auto',
    textSize: prefs.textSize === 'small' || prefs.textSize === 'large' ? prefs.textSize : 'medium',
    groupLimit: prefs.groupLimit === 3 || prefs.groupLimit === 10 ? prefs.groupLimit : 5,
    showPaths: prefs.showPaths === true,
    collapseTools: prefs.collapseTools !== false,
    haptics: prefs.haptics !== false,
    keepSsh: prefs.keepSsh !== false,
  };
}

export class PreferencesStore {
  private key = 'argus.preferences.v1';
  private value = defaults;
  private listeners = new Set<() => void>();
  private saving = Promise.resolve();
  constructor(private storage: SecretStorage) {}
  snapshot = () => this.value;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private apply(next: Preferences) {
    this.value = next;
    for (const listener of this.listeners) listener();
  }
  async load() {
    const current = this.value;
    const loaded = decode(await this.storage.get(this.key));
    if (current === this.value) this.apply(loaded);
  }
  update(patch: Partial<Preferences>) {
    const next = { ...this.value, ...patch };
    this.apply(next);
    const write = this.saving.then(() => this.storage.set(this.key, JSON.stringify(next)));
    this.saving = write.catch(() => {});
    return write;
  }
}
