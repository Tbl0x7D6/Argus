const endpoint = 'https://api.deepseek.com/v1/tools/asr';
const maxBytes = 8 * 1024 * 1024;
const rates = [8000, 16000, 22050, 24000, 32000, 44100, 48000];

export function validSpeechKey(key: string) {
  return /^[\x21-\x7e]{8,512}$/.test(key.trim());
}

// Leave headroom for the last audio buffer and the native stop callback.
// Android can fall back to a higher hardware sample rate.
export function recordingLimit(rate: number, channels: number) {
  if (!rates.includes(rate) || channels !== 1) throw new Error('设备不支持所需的录音格式。');
  return Math.min(120, Math.floor((maxBytes - 44) / (rate * 2))) - 1;
}

export function insertSpeech(draft: string, caret: number, text: string) {
  const at = caret >= 0 && caret <= draft.length ? caret : draft.length;
  const left = draft.slice(0, at);
  const right = draft.slice(at);
  const space = (a: string, b: string) => (/[a-z0-9]$/i.test(a) && /^[a-z0-9]/i.test(b) ? ' ' : '');
  const prefix = left + space(left, text) + text;
  return { value: prefix + space(text, right) + right, caret: prefix.length };
}

const errors: Record<number, string> = {
  400: 'DeepSeek 无法识别这段录音，请重新录制。',
  401: 'DeepSeek API Key 无效，请在设置中更新。',
  402: 'DeepSeek 账户余额不足。',
  403: '这个 API Key 没有语音识别权限。',
  408: '语音上传超时，请稍后重试。',
  413: '录音太长，请分段录制。',
  429: '语音识别请求过多，请稍后重试。',
  503: 'DeepSeek 语音服务繁忙，请稍后重试。',
  504: '语音识别超时，请稍后重试。',
};

type Upload = (
  url: string,
  init: {
    method: 'POST';
    credentials: 'omit';
    redirect: 'error';
    headers: Record<string, string>;
    body: FormData;
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function transcribe(
  clip: { file: Blob; duration: number; sampleRate: number; channels: number; encoding: string },
  key: string,
  signal: AbortSignal,
  upload: Upload,
) {
  if (!validSpeechKey(key)) throw new Error('请在设置中填写 DeepSeek API Key。');
  const { file, duration } = clip;
  if (!Number.isFinite(duration) || duration < 0.3 || file.size <= 44)
    throw new Error('录音太短，请重新录制。');
  if (duration > 120 || file.size > maxBytes) throw new Error(errors[413]);
  if (!rates.includes(clip.sampleRate) || clip.channels !== 1 || clip.encoding !== 'int16')
    throw new Error('录音格式不受支持。');

  const body = new FormData();
  body.append('file', file);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 60000);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) throw new Error('已取消语音输入。');
    // No SSH, model provider, client-specified URL, or automatic retry.
    const response = await upload(endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key.trim() },
      body,
      signal: controller.signal,
    }).catch(() => undefined);
    if (controller.signal.aborted)
      throw new Error(signal.aborted ? '已取消语音输入。' : '语音识别超时，请稍后重试。');
    // Never show a response body, request headers or native transport errors.
    if (!response) throw new Error('无法连接 DeepSeek，请检查网络。');
    if (!response.ok)
      throw new Error(errors[response.status] ?? 'DeepSeek 语音识别失败，请稍后重试。');
    const data = await response.json().catch(() => null);
    if (!data || typeof data !== 'object' || !('text' in data) || typeof data.text !== 'string')
      throw new Error('语音识别返回了无效的结果。');
    const result = data.text.trim();
    if (!result) throw new Error('没有听清，请重新录制。');
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
