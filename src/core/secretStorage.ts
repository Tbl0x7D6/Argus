export interface SecretStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

// SecureStore can reject individual values above 2 KiB on some devices.
// Publish a new immutable set of chunks before switching the manifest.
export class SecretChunks {
  constructor(
    private storage: SecretStorage,
    private uuid: () => string,
  ) {}

  async store(data: string) {
    const key = 'argus.' + this.uuid();
    const chunks: string[] = [];
    let chunk = '';
    for (const char of data) {
      if (chunk.length >= 560) {
        chunks.push(chunk);
        chunk = '';
      }
      chunk += char;
    }
    if (chunk) chunks.push(chunk);
    if (chunks.length > 256) throw new Error('保存内容过大。');
    const ref = key + '.' + chunks.length;
    try {
      for (let i = 0; i < chunks.length; i++) await this.storage.set(key + '.' + i, chunks[i]!);
      return ref;
    } catch (error) {
      await this.forget(ref);
      throw error;
    }
  }

  private keys(ref: string) {
    const match = /^(argus\.[\w-]+)\.(\d+)$/.exec(ref);
    if (!match || !Number(match[2]) || Number(match[2]) > 256)
      throw new Error('本机凭据索引损坏。');
    return Array.from({ length: Number(match[2]) }, (_, i) => match[1] + '.' + i);
  }

  async read(ref: string) {
    let data = '';
    for (const key of this.keys(ref)) {
      const part = await this.storage.get(key);
      if (part === null) throw new Error('本机保存的数据不完整，请重新输入。');
      data += part;
    }
    return data;
  }

  async forget(ref?: string | null) {
    if (ref)
      await Promise.all(this.keys(ref).map((key) => this.storage.remove(key).catch(() => {})));
  }

  async replace(index: string, data: string) {
    const old = await this.storage.get(index);
    const ref = await this.store(data);
    try {
      await this.storage.set(index, ref);
    } catch (error) {
      await this.forget(ref);
      throw error;
    }
    // Once committed, a malformed old index must not fail the new save.
    await this.forget(old).catch(() => {});
  }
}
