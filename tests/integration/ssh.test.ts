import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, type Notice } from '../../src/core/rpc';
import { login } from '../../src/core/hosts';
import { ConnectionError, discover, type TerminalEvent } from '../../src/core/transport';
import {
  currentTurn,
  history,
  listThreads,
  readThread,
  type Thread,
  type Turn,
} from '../../src/core/history';
import { fixture, pipe, until } from './fixture';

test('SSH discovery never authenticates, pinned mismatch is fatal, PTY coexists with real proxy', async (t) => {
  const world = await fixture();
  t.after(world.close);
  const { host, password, stats, userKey } = world;
  const found = await discover(pipe, login(host), new AbortController().signal);
  assert.equal(found.fingerprint, host.fingerprint);
  assert.equal(stats.auth, 0);
  const wrong = new Client(
    pipe(login({ ...host, fingerprint: 'SHA256:wrong' }, { kind: 'password', value: password })),
  );
  await assert.rejects(
    wrong.open(),
    (err: unknown) => err instanceof ConnectionError && err.code === 'hostKeyChanged',
  );
  assert.equal(stats.auth, 0);
  const client = new Client(
    pipe(login({ ...host, auth: 'key' }, { kind: 'key', value: userKey.private })),
  );
  t.after(() => client.close());
  const events: TerminalEvent[] = [];
  client.onTerminal = (e) => events.push(e);
  const status = await client.open();
  assert.equal(status.status, 'ready', JSON.stringify(status));
  client.terminal({ kind: 'ptyOpen', id: 8, rows: 20, cols: 70 });
  await until(() => events.some((e) => e.kind === 'ptyData'), 'PTY banner');
  assert.equal(stats.pty, 1);
  assert.equal(stats.cols, 70);
  client.terminal({ kind: 'ptyResize', id: 8, rows: 40, cols: 130 });
  client.terminal({ kind: 'ptyWrite', id: 8, data: '中文 ☁️\x1b[A\x03' });
  await until(() => stats.terminalInput.includes('\x03'), 'UTF8, arrow up and Ctrl+C over SSH');
  assert.equal(stats.terminalInput, '中文 ☁️\x1b[A\x03');
  assert.equal(stats.rows, 40);
  assert.deepEqual((await listThreads(client, '')).data, []);
  client.terminal({ kind: 'ptyClose', id: 8 });
  await until(() => events.some((e) => e.kind === 'ptyClosed'), 'PTY close');
  assert.equal(stats.proxies, 1);
  assert.equal(stats.disallowed, 0);
});

for (const [failure, reason] of [
  ['MISSING', /找不到 Codex/],
  ['PATH', /指定的 Codex/],
  ['SERVICE', /未能接入 Codex 共享服务/],
] as const) {
  test(`Codex discovery reports ${failure} and keeps interactive SSH usable`, async (t) => {
    const world = await fixture({ discoveryFailure: failure });
    t.after(world.close);
    const client = new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
    t.after(() => client.close());
    const ready = await client.open();
    assert.equal(ready.status, 'terminal');
    assert.match(ready.reason, reason);
    const events: TerminalEvent[] = [];
    client.onTerminal = (e) => events.push(e);
    client.terminal({ kind: 'ptyOpen', id: 7, rows: 24, cols: 80 });
    await until(
      () => events.some((e) => e.kind === 'ptyReady'),
      'terminal after discovery failure',
    );
    client.terminal({ kind: 'ptyWrite', id: 7, data: 'command -v codex\r' });
    await until(() => world.stats.terminalInput === 'command -v codex\r', 'terminal input');
    assert.equal(world.stats.proxies, 1);
    assert.equal(world.stats.disallowed, 0);
    assert.equal(world.requests.length, 0);
  });
}

test('a second SSH connection can read, subscribe, steer and leave a desktop turn running', async (t) => {
  const world = await fixture({ holdAfter: 2 });
  t.after(world.close);
  const connect = () =>
    new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
  const desktop = connect(),
    mobile = connect();
  t.after(() => {
    desktop.close();
    mobile.close();
  });
  const desk: Notice[] = [],
    phone: Notice[] = [];
  desktop.onNotice = (e) => desk.push(e);
  mobile.onNotice = (e) => phone.push(e);
  assert.equal((await desktop.open()).status, 'ready');
  const start = await desktop.call<{ thread: Thread }>('thread/start', { cwd: world.host.cwd });
  const threadId = start.thread.id;
  const input = [{ type: 'text', text: '测试桌面接续', text_elements: [] }];
  await desktop.call('turn/start', { threadId, input });
  await until(() => desk.some((e) => e.method === 'turn/completed'), 'first desktop response');
  assert.equal((await mobile.open()).status, 'ready');
  assert((await listThreads(mobile, '')).data.some((t) => t.id === threadId));
  assert.equal((await readThread(mobile, threadId)).id, threadId);
  const page = await history(mobile, threadId);
  assert(page.entries.some((e) => e.item.text === '你好，**Argus**。'));
  assert.equal(world.requests.length, 1);
  const { turn } = await desktop.call<{ turn: Turn }>('turn/start', { threadId, input });
  await until(() => world.requests.length === 2, 'second request');
  assert.equal((await currentTurn(mobile, threadId))?.id, turn.id);
  assert(!phone.some((e) => e.method === 'item/agentMessage/delta'));
  await mobile.call('thread/resume', { threadId, excludeTurns: true });
  await mobile.call('turn/steer', {
    threadId,
    expectedTurnId: turn.id,
    input: [{ type: 'text', text: '请继续', text_elements: [] }],
  });
  await until(
    () => world.requests.length === 3 && phone.some((e) => e.method === 'item/agentMessage/delta'),
    'mobile steer and deltas',
  );
  await mobile.call('thread/unsubscribe', { threadId });
  mobile.close();
  assert.equal((await currentTurn(desktop, threadId))?.id, turn.id);
  await desktop.call('turn/interrupt', { threadId, turnId: turn.id });
  await until(
    () => desk.filter((e) => e.method === 'turn/completed').length >= 2,
    'desktop interrupt',
  );
  assert.equal(world.requests.length, 3);
  assert.equal(world.stats.disallowed, 0);
});

test('encrypted OpenSSH key is unlocked locally and a wrong passphrase never reaches authentication', async (t) => {
  const passphrase = 'temporary argus verification';
  const world = await fixture({ keyPassphrase: passphrase });
  t.after(world.close);
  const connect = (phrase: string) =>
    new Client(
      pipe(
        login(
          { ...world.host, auth: 'key' },
          { kind: 'key', value: world.userKey.private, passphrase: phrase },
        ),
      ),
    );
  const wrong = connect('different');
  t.after(() => wrong.close());
  await assert.rejects(
    wrong.open(),
    (e: unknown) =>
      e instanceof ConnectionError && e.code === 'privateKey' && !e.message.includes('different'),
  );
  assert.equal(world.stats.auth, 0);
  const valid = connect(passphrase);
  t.after(() => valid.close());
  assert.equal((await valid.open()).status, 'ready');
  assert.equal(world.stats.proxies, 1);
  assert.equal(world.stats.disallowed, 0);
});

test('temporary loopback preview uses SSH, rejects foreign origins, coexists with PTY and closes every socket', async (t) => {
  const world = await fixture({ previewPort: 5173 });
  t.after(world.close);
  const c = new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
  t.after(() => c.close());
  await c.open();
  await assert.rejects(() => c.openPreview(0));
  const port = await c.openPreview(5173);
  assert(port > 0);
  const url = 'http://127.0.0.1:' + port + '/preview';
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Argus Preview/);
  assert.equal(world.stats.previews, 1);
  await assert.rejects(() => fetch(url, { headers: { Origin: 'https://external.example' } }));
  assert.equal(world.stats.previews, 1);
  c.terminal({ kind: 'ptyOpen', id: 52, rows: 20, cols: 60 });
  await until(() => world.stats.pty === 1, 'PTY during preview');
  assert.equal((await listThreads(c, '')).data.length, 0);
  c.closePreview();
  const bad = await c.openPreview(5174);
  assert.equal((await fetch('http://127.0.0.1:' + bad + '/')).status, 502);
  c.closePreview();
  await c.call('thread/loaded/list', {});
  await assert.rejects(() => fetch(url));
  assert.equal((await listThreads(c, '')).data.length, 0);
});
