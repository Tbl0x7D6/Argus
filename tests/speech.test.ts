import assert from 'node:assert/strict';
import test from 'node:test';
import { insertSpeech, recordingLimit, transcribe, validSpeechKey } from '../src/core/speech';

const key = 'example-credential';
const clip = {
  file: new File([new Uint8Array(32044)], 'voice.wav', { type: 'audio/wav' }),
  sampleRate: 16000,
  channels: 1,
  encoding: 'int16',
  duration: 1,
};
const signal = new AbortController().signal;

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
    transcribe(clip, key, signal, async () => {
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
