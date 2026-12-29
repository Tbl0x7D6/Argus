import assert from 'node:assert/strict';
import test from 'node:test';
import { openLessPrompts } from '../src/core/openless';
import { SecretChunks } from '../src/core/secretStorage';
import {
  defaultPolish,
  insertSpeech,
  polishPrompt,
  polishTranscript,
  promptLimit,
  readPolishSettings,
  recordingLimit,
  transcribe,
  validSpeechKey,
} from '../src/core/speech';
import { vault } from './vault';

const key = 'example-credential';
const clip = {
  file: new File([new Uint8Array(32044)], 'voice.wav', { type: 'audio/wav' }),
  sampleRate: 16000,
  channels: 1,
  encoding: 'int16',
  duration: 1,
};
const signal = new AbortController().signal;
const polish = { ...defaultPolish, enabled: true };
const original = '嗯，先不要提交。';

test('speech uploads only the WAV file to the fixed ASR endpoint and returns editable text', async () => {
  const text = await transcribe(clip, ' ' + key + ' ', signal, async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/v1/tools/asr');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(init.headers, { Authorization: 'Bearer ' + key });
    assert.deepEqual(Array.from(init.body.keys()), ['file']);
    assert.equal(init.body.get('file'), clip.file);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        request_id: 'ignore',
        text: '  请检查这个项目。 \n',
        duration_ms: 1000,
      }),
    };
  });
  assert.equal(text, '请检查这个项目。');
  assert.deepEqual(insertSpeech('备注\n尾注', 3, text), {
    value: '备注\n请检查这个项目。尾注',
    caret: 3 + text.length,
  });
  assert.deepEqual(insertSpeech('hello', -1, 'world'), { value: 'hello world', caret: 11 });
  assert.deepEqual(insertSpeech('原草稿', 999, '补充'), { value: '原草稿补充', caret: 5 });
});

test('invalid credentials, short clips, oversize files and cancelled speech never start an upload', async () => {
  const unexpected = async () => {
    throw new Error('unexpected network call');
  };
  assert(!validSpeechKey('Bearer ' + key));
  assert(!validSpeechKey('example\ncredential'));
  assert(!validSpeechKey(''));
  assert.equal(recordingLimit(16000, 1), 119);
  assert(recordingLimit(48000, 1) * 48000 * 2 + 44 < 8 * 1024 * 1024);
  assert.throws(() => recordingLimit(8000, 2));
  await assert.rejects(transcribe(clip, '', signal, unexpected), /Key/);
  for (const [patch, reason] of [
    [{ duration: 0.12 }, /太短/],
    [{ duration: 120.01 }, /太长/],
    [{ file: new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'large.wav') }, /太长/],
    [{ encoding: 'float32' }, /格式/],
    [{ sampleRate: 96000 }, /格式/],
  ] as const)
    await assert.rejects(transcribe({ ...clip, ...patch }, key, signal, unexpected), reason);
  await assert.rejects(transcribe(clip, key, AbortSignal.abort(), unexpected), /取消/);
});

test('ASR failures do not expose credentials or retry billable requests', async () => {
  for (const [status, pattern] of [
    [401, /Key/],
    [402, /余额/],
    [413, /太长/],
    [429, /过多/],
    [503, /繁忙/],
    [504, /超时/],
    [500, /失败/],
  ] as const) {
    let attempts = 0;
    await assert.rejects(
      transcribe(clip, key, signal, async () => {
        attempts++;
        return { ok: false, status, json: async () => ({ error: key }) };
      }),
      (err: Error) => pattern.test(err.message) && !err.message.includes(key),
    );
    assert.equal(attempts, 1);
  }
  await assert.rejects(
    transcribe(clip, key, signal, () => {
      throw new Error(key);
    }),
    /无法连接 DeepSeek/,
  );
  for (const data of [{}, null, { text: '  ' }])
    await assert.rejects(
      transcribe(clip, key, signal, async () => ({
        status: 200,
        ok: true,
        json: async () => data,
      })),
      /无效|没有听清/,
    );
  const cancel = new AbortController();
  await assert.rejects(
    transcribe(clip, key, cancel.signal, async (_, options) => {
      cancel.abort();
      assert(options.signal.aborted);
      return { status: 200, ok: true, json: async () => ({ text: 'ignore' }) };
    }),
    /取消/,
  );
});

test('polish is opt-in, validates stored choices and keeps preset additions separate from custom text', async () => {
  assert.equal(defaultPolish.enabled, false);
  assert.equal(polishPrompt(polish), openLessPrompts.structured);
  for (const prompt of Object.values(openLessPrompts)) {
    assert(prompt && prompt.length <= promptLimit);
    assert(!prompt.includes('{{HOTWORDS}}'));
  }
  const settings = {
    ...polish,
    style: 'light' as const,
    extra: '保留原文语气',
    prompt: '只改标点',
  };
  assert.deepEqual(readPolishSettings(JSON.stringify(settings)), settings);
  assert(polishPrompt(settings).startsWith(openLessPrompts.light));
  assert(polishPrompt(settings).endsWith(settings.extra));
  assert.equal(polishPrompt({ ...settings, style: 'custom' }), settings.prompt);
  let attempts = 0;
  for (const raw of [
    null,
    '{',
    ...[
      { model: 'other' },
      { effort: 'auto' },
      { style: 'constructor' },
      { style: 'custom', prompt: '  ' },
      { extra: 'a'.repeat(promptLimit + 1) },
    ].map((patch) => JSON.stringify({ ...polish, ...patch })),
  ]) {
    const saved = readPolishSettings(raw);
    assert.deepEqual(saved, defaultPolish);
    assert.deepEqual(
      await polishTranscript(original, saved, key, signal, async () => {
        attempts++;
        throw Error();
      }),
      { text: original },
    );
  }
  assert.equal(attempts, 0);
});

test('polish sends only the prompt and transcript to DeepSeek and never inserts hidden reasoning', async () => {
  for (const settings of [
    polish,
    {
      ...polish,
      model: 'deepseek-v4-pro',
      effort: 'none',
      style: 'custom',
      prompt: '只改标点',
    } as const,
  ]) {
    const result = await polishTranscript(original, settings, key, signal, async (url, init) => {
      assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
      assert.equal(init.method, 'POST');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.deepEqual(init.headers, {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      });
      assert(!init.body.includes(key));
      const body = JSON.parse(init.body);
      const custom = settings.style === 'custom';
      assert.equal(body.model, custom ? 'deepseek-v4-pro' : 'deepseek-flash');
      assert.equal(body.thinking.type, custom ? 'disabled' : 'enabled');
      assert.equal(body.reasoning_effort, custom ? undefined : 'max');
      assert.equal(body.messages.length, 2);
      assert.equal(body.messages[0].role, 'system');
      assert(body.messages[0].content.endsWith(polishPrompt(settings)));
      assert.deepEqual(body.messages[1], { role: 'user', content: original });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: '  先不要提交。 ', reasoning_content: 'private' },
            },
          ],
        }),
      };
    });
    assert.deepEqual(result, { text: '先不要提交。' });
  }
});

test('incomplete polish falls back once, but explicit cancellation discards even a late success', async () => {
  for (const response of [
    null,
    { finish_reason: 'stop', message: { reasoning_content: 'private' } },
    { finish_reason: 'stop', message: { content: ' ' } },
    { finish_reason: 'length', message: { content: 'truncated' } },
    { finish_reason: 'content_filter', message: { content: 'partial' } },
    503,
  ]) {
    let attempts = 0;
    const result = await polishTranscript(original, polish, key, signal, async () => {
      attempts++;
      if (!response) throw Error(key);
      return {
        ok: response !== 503,
        status: response === 503 ? 503 : 200,
        json: async () => ({ choices: [response] }),
      };
    });
    assert.equal(attempts, 1);
    assert.equal(result.text, original);
    assert(result.warning?.includes('原文') && !result.warning.includes(key));
  }
  const cancel = new AbortController();
  await assert.rejects(
    polishTranscript(original, polish, key, cancel.signal, async () => {
      cancel.abort();
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: 'late' } }],
        }),
      };
    }),
    /取消/,
  );
});

test('long Chinese prompts fit SecureStore and an interrupted replacement leaves the old text readable', async () => {
  const { storage, values } = vault();
  let id = 0;
  const chunks = new SecretChunks(storage, () => String(++id));
  const text = JSON.stringify({
    ...polish,
    prompt: '原'.repeat(promptLimit),
    extra: '𠀀'.repeat(promptLimit / 2),
  });
  await chunks.replace('prompt', text);
  const old = new Map(values);
  const set = storage.set;
  storage.set = async (key, value) => {
    if (key === 'prompt') throw Error('interrupted');
    await set(key, value);
  };
  await assert.rejects(chunks.replace('prompt', 'new'), /interrupted/);
  assert.deepEqual(values, old);
  assert.equal(await chunks.read(values.get('prompt')!), text);
  storage.set = set;
  await chunks.replace('prompt', 'new');
  assert.equal(values.size, 2);
  assert.equal(await chunks.read(values.get('prompt')!), 'new');
});
