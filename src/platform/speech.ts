import { AudioModule, type AudioStreamFileRecordingResult } from 'expo-audio';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { fetch } from 'expo/fetch';
import { SecretChunks } from '../core/secretStorage';
import {
  polishTranscript,
  readPolishSettings,
  recordingLimit,
  transcribe,
  validSpeechKey,
  type PolishSettings,
  type SpeechResult,
} from '../core/speech';

const key = 'deepseek.asr';
const polishKey = 'deepseek.polish.v1';
const options = {
  keychainService: 'app.argus.mobile.speech',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// Prompts can span several KiB. Use the same chunk format as host profiles,
// with a separate Keychain service and no credentials in the prompt data.
const prompts = new SecretChunks(
  {
    get: (name) => SecureStore.getItemAsync(name, options),
    set: (name, text) => SecureStore.setItemAsync(name, text, options),
    remove: (name) => SecureStore.deleteItemAsync(name, options),
  },
  randomUUID,
);

export const speechSettings = {
  async read() {
    const [secret, ref] = await Promise.all([
      SecureStore.getItemAsync(key, options),
      SecureStore.getItemAsync(polishKey, options),
    ]);
    const raw = ref ? await prompts.read(ref).catch(() => null) : null;
    return { configured: !!secret, polish: readPolishSettings(raw) };
  },
  async save(polish: PolishSettings, value: string) {
    const secret = value.trim();
    if (secret && !validSpeechKey(secret)) throw new Error('请检查 API Key。');
    // The existing ASR credential stays in place when only the prompt changes.
    if (secret) await SecureStore.setItemAsync(key, secret, options);
    await prompts.replace(polishKey, JSON.stringify(polish));
  },
  remove: () => SecureStore.deleteItemAsync(key, options),
};

const folder = () => new Directory(Paths.cache, 'ArgusSpeech');
export function clearAbandonedSpeech() {
  try {
    const dir = folder();
    if (dir.exists) dir.delete();
  } catch {
    // The OS may have evicted the cache.
  }
}

export class Recording {
  private stream = new AudioModule.AudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
  });
  private file = new File(folder(), randomUUID() + '.wav');
  private abort = new AbortController();
  private released = false;
  private preparing = false;
  private recording?: Promise<AudioStreamFileRecordingResult>;
  private result?: Promise<SpeechResult>;

  async start() {
    if (this.abort.signal.aborted) return;
    this.preparing = true;
    try {
      folder().create({ idempotent: true, intermediates: true });
      await this.stream.start();
      if (this.abort.signal.aborted) return;
      const seconds = recordingLimit(this.stream.sampleRate, this.stream.channels);
      await this.stream.startFileRecordingAsync({ format: 'wav', uri: this.file.uri });
      return seconds;
    } catch {
      throw new Error('麦克风不可用，请检查录音权限或其他正在录音的应用。');
    } finally {
      this.preparing = false;
      if (this.abort.signal.aborted) this.dispose();
    }
  }

  stop() {
    this.recording ??= this.stream.stopFileRecordingAsync().finally(() => this.release());
    return this.recording;
  }

  finish(polish: PolishSettings, onPolishing: (transcript: string) => void) {
    // Fast repeated taps must not result in two billable requests.
    this.result ??= this.upload(polish, onPolishing);
    return this.result;
  }

  private async upload(polish: PolishSettings, onPolishing: (transcript: string) => void) {
    const clip = await this.stop().catch(() => undefined);
    if (!clip || this.abort.signal.aborted) throw new Error('未能完成录音，请重试。');
    const secret = await SecureStore.getItemAsync(key, options).catch(() => null);
    if (!secret) throw new Error('请解锁设备，或在设置中更新 DeepSeek API Key。');
    const text = await transcribe(
      { ...clip, file: this.file },
      secret,
      this.abort.signal,
      fetch,
    ).finally(() => this.removeFile());
    if (this.abort.signal.aborted) throw new Error('已取消语音输入。');
    if (!polish.enabled) return { text };
    onPolishing(text);
    return polishTranscript(text, polish, secret, this.abort.signal, fetch);
  }

  private release() {
    if (this.released) return;
    this.released = true;
    this.stream.stop();
    this.stream.release();
  }

  dispose() {
    this.abort.abort();
    // The native start may still be creating the file. Its finally block
    // will finish cleanup once it is safe to release the native object.
    if (this.preparing) return;
    this.release();
    this.removeFile();
  }

  private removeFile() {
    try {
      if (this.file.exists) this.file.delete();
    } catch {
      // An interrupted upload can leave a file open. Remove it at next launch.
    }
  }
}
