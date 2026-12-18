import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { Client } from '../../src/core/rpc';
import { login } from '../../src/core/hosts';
import { downloadRemote } from '../../src/core/download';
import { readBase64, maxTextBytes } from '../../src/core/files';
import { listThreads } from '../../src/core/history';
import { fixture, pipe, until } from './fixture';
import type { TerminalEvent } from '../../src/core/transport';

const free = 100 * 1024 * 1024;
const skip = () => {};
async function setup(t: TestContext) {
  const w = await fixture();
  t.after(w.close);
  const client = new Client(pipe(login(w.host, { kind: 'password', value: w.password })));
  t.after(() => client.close());
  assert.equal((await client.open()).status, 'ready');
  const local = w.home + '/ArgusDownloads/' + randomUUID();
  mkdirSync(local, { recursive: true });
  return { w, client, local, dir: w.host.cwd! };
}

test('download streams binary larger than the RPC limit, preserving bytes, empty files, and literal names', async (t) => {
  const { w, client, local, dir } = await setup(t);
  const name = "demo #1 ' 中文 $HOME.bin";
  const remote = dir + '/' + name;
  const file = local + '/' + name;
  const bytes = Buffer.alloc(34 * 1024 * 1024 + 5, Buffer.from([0, 255, 19, 7, 29, 110, 227]));
  writeFileSync(remote, bytes);
  w.downloads.set(remote, 'file');
  await assert.rejects(readBase64(client, remote, maxTextBytes), /512 KB/);
  const progress: number[] = [];
  const signal = new AbortController().signal;
  assert.equal(
    await downloadRemote(client, remote, file, free, signal, (bytes) => progress.push(bytes)),
    bytes.length,
  );
  assert.equal(progress.at(0), 0);
  assert.equal(progress.at(-1), bytes.length);
  assert.deepEqual(
    progress,
    progress.slice().sort((a, b) => a - b),
  );
  assert.equal(statSync(file).size, bytes.length);
  const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  assert.equal(sha(readFileSync(file)), sha(bytes));
  writeFileSync(remote, '');
  assert.equal(await downloadRemote(client, remote, local + '/empty', free, signal, skip), 0);
  assert.equal(statSync(local + '/empty').size, 0);
  assert.equal(w.stats.downloads, 2);
  assert.equal(w.stats.disallowed, 0);
  assert.equal(w.stats.auth, 1);
});

test('aborted and truncated downloads clean up, cannot overwrite files, and never disrupt PTY or RPC', async (t) => {
  const { w, client, dir, local } = await setup(t);
  const remote = dir + '/small';
  const file = local + '/small';
  writeFileSync(remote, Buffer.alloc(31000));
  w.downloads.set(remote, 'hold');
  const pty: TerminalEvent[] = [];
  client.onTerminal = (e) => pty.push(e);
  client.terminal({ kind: 'ptyOpen', id: 321, cols: 80, rows: 35 });
  await until(() => pty.some((e) => e.kind === 'ptyReady'), 'test terminal');
  const control = new AbortController();
  const start = (signal = new AbortController().signal) =>
    downloadRemote(client, remote, file, free, signal, skip);
  const pending = start(control.signal);
  await until(() => w.stats.downloads === 1 && existsSync(file), 'partial file');
  await assert.rejects(start(), /先完成或取消/);
  assert.deepEqual((await listThreads(client, '')).data, []);
  control.abort();
  await assert.rejects(pending, /取消/);
  await until(() => !existsSync(file), 'cancel removes partial');
  await until(() => w.stats.downloadCloses === 1, 'cancel closes remote channel');
  w.downloads.set(remote, 'cut');
  await assert.rejects(start(), /发生变化/);
  assert(!existsSync(file));
  w.downloads.set(remote, 'fail');
  await assert.rejects(start(), /下载未完成/);
  assert(!existsSync(file));
  writeFileSync(file, 'do not replace');
  w.downloads.set(remote, 'file');
  await assert.rejects(start(), /无法写入/);
  assert.equal(readFileSync(file, 'utf8'), 'do not replace');
  const signal = new AbortController().signal;
  await assert.rejects(downloadRemote(client, remote, file, 800, signal, skip), /可用空间不足/);
  await assert.rejects(downloadRemote(client, dir, file, free, signal, skip), /普通文件/);
  client.terminal({ kind: 'ptyWrite', id: 321, data: 'after-cancel' });
  await until(() => w.stats.terminalInput === 'after-cancel', 'PTY still responds');
  assert.deepEqual((await listThreads(client, '')).data, []);
});

test('a broken SSH channel removes the incomplete file and never starts a second transfer', async (t) => {
  const { w, client, local, dir } = await setup(t);
  const remote = dir + '/hold',
    file = local + '/partial';
  writeFileSync(remote, Buffer.alloc(5000));
  w.downloads.set(remote, 'hold');
  const pending = downloadRemote(client, remote, file, free, new AbortController().signal, skip);
  await until(() => existsSync(file), 'partial exists');
  for (const s of w.sessions) s.end();
  await assert.rejects(pending);
  await until(() => !existsSync(file), 'clean scratch after disconnect');
  assert.equal(w.stats.downloads, 1);
});
