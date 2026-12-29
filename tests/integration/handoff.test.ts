import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';
import { Client } from '../../src/core/rpc';
import { history, readThread, type Thread } from '../../src/core/history';
import { fixture, until } from './fixture';
import { makeWire, workspace, type World } from './client';
import type { Wire } from '../../src/core/transport';

// Test-only second server using the same isolated CODEX_HOME. This deliberately
// exercises the file writer lock across processes. The app never spawns one.
function independent(world: World) {
  const child = world.launch(['--stdio']);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  let first = true;
  const wire: Wire = {
    async read() {
      if (first) {
        first = false;
        return [{ kind: 'ready' }];
      }
      const line = await lines.next();
      return line.done ? null : [{ kind: 'frame', text: line.value }];
    },
    push(command) {
      if (command.kind !== 'frame' || child.stdin.destroyed) return false;
      child.stdin.write(command.text + '\n');
      return true;
    },
    close() {
      child.stdin.end();
    },
  };
  return new Client(wire);
}

test('independent desktop process can acquire a writer after idle release; browsing never steals it', async (t) => {
  const w = await fixture();
  t.after(w.close);
  const ws = workspace(w);
  const other = independent(w);
  t.after(() => {
    ws.dispose();
    other.close();
  });
  await Promise.all([ws.open(), other.open()]);
  ws.select();
  const phone = ws.snapshot().main!;
  assert(await phone.send('手机发起的任务'), phone.snapshot().error);
  const id = phone.id!;
  await until(() => !phone.snapshot().running && !phone.snapshot().joined, 'phone idle release');
  for (let n = 0; n < 80; n++) {
    if ((await readThread(ws.client!, id)).status?.type === 'notLoaded') break;
    await delay(50);
  }
  assert.equal((await readThread(ws.client!, id)).status?.type, 'notLoaded');
  const session = await other.call<{ thread: Thread }>('thread/resume', {
    threadId: id,
    excludeTurns: true,
  });
  assert.equal(session.thread.id, id);
  await phone.refresh();
  assert.equal(phone.snapshot().joined, false);
  assert.equal(phone.snapshot().rows.filter((r) => r.kind === 'assistant').length, 1);
  phone.setDraft('不应自动投递');
  ws.addSelection(phone, '保留选区', 'response');
  assert(!(await phone.send(phone.snapshot().draft)));
  assert.equal(phone.snapshot().draft, '不应自动投递');
  assert.deepEqual(
    phone.snapshot().attachments.map((item) => item.name),
    ['保留选区'],
  );
  assert.match(phone.snapshot().error ?? '', /其他服务正在写入/);
  assert.equal(w.requests.length, 1);
  await other.call('turn/start', { threadId: id, input: [{ type: 'text', text: '电脑仍能继续' }] });
  await until(() => w.requests.length === 2, 'desktop writer still works');
  assert.doesNotMatch(JSON.stringify(w.requests.at(-1)), /保留选区|不应自动投递/);
});

test('foreground and network reconnect refresh history without replaying the active instruction', async (t) => {
  const w = await fixture({ delayMs: 250 });
  t.after(w.close);
  const ws = workspace(w);
  t.after(() => ws.dispose());
  await ws.open();
  ws.select();
  const phone = ws.snapshot().main!;
  phone.setDraft('连接恢复只读取');
  assert(await phone.send(phone.snapshot().draft), phone.snapshot().error);
  await until(() => w.requests.length === 1, 'initial model request');
  const id = phone.id!;
  phone.setDraft('下一条草稿');
  ws.suspend();
  assert.equal(phone.snapshot().joined, false);
  assert.equal(ws.snapshot().status, 'paused');
  await delay(1150);
  ws.foreground();
  await until(() => ws.snapshot().status === 'ready' && !phone.snapshot().loading, 'resume');
  assert.equal(phone.id, id);
  assert.equal(phone.snapshot().draft, '下一条草稿');
  assert.equal(phone.snapshot().joined, false);
  assert.equal(phone.snapshot().rows.filter((r) => r.kind === 'assistant').length, 1);
  const before = w.stats.proxies;
  for (const session of w.sessions) session.end();
  await until(
    () => w.stats.proxies > before && ws.snapshot().status === 'ready' && !phone.snapshot().loading,
    'SSH reconnected',
  );
  assert.equal(phone.snapshot().joined, false);
  assert.equal(phone.snapshot().draft, '下一条草稿');
  assert.equal(w.requests.length, 1);
  assert.equal(
    (await history(ws.client!, id)).entries.filter((e) => e.item.type === 'userMessage').length,
    1,
  );
  assert.equal((await readThread(ws.client!, id)).status?.type, 'notLoaded');
});

test('active steering, queue removal, plan mode and fork navigation use the actual protocol', async (t) => {
  const w = await fixture({ delayMs: 120, holdAfter: 2 });
  t.after(w.close);
  const ws = workspace(w);
  t.after(() => ws.dispose());
  await ws.open();
  ws.select();
  const chat = ws.snapshot().main!;
  chat.togglePlan();
  assert(await chat.send('请先规划'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'plan reply');
  chat.togglePlan();
  assert(await chat.action('rename', '计划测试'), chat.snapshot().error);
  await ws.list();
  assert(ws.snapshot().threads.some((th) => th.name === '计划测试'));
  assert(await chat.send('继续执行'), chat.snapshot().error);
  await until(() => w.requests.length === 2, 'held response');
  chat.setDraft('稍后检查');
  assert(await chat.send(chat.snapshot().draft, 'queue'), chat.snapshot().error);
  await until(() => chat.snapshot().queue.length > 0, 'queue updated');
  const queued = chat.snapshot().queue[0]!;
  assert.equal(queued.input[0]?.text, '稍后检查');
  assert(await chat.removeQueued(queued.id), chat.snapshot().error);
  await until(() => !chat.snapshot().queue.length, 'queue empty');
  assert(await chat.stop(), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'interrupted');
  assert.equal(w.requests.length, 2);
  const branch = await chat.fork();
  assert(branch, chat.snapshot().error);
  ws.acceptFork(chat, branch);
  const fork = ws.snapshot().main!;
  await until(() => !fork.snapshot().loading, 'fork navigation');
  assert.notEqual(fork.id, chat.id);
  assert.equal(fork.snapshot().error, undefined);
  assert(fork.snapshot().rows.some((row) => row.kind === 'user' && row.text === '请先规划'));
  assert.equal(fork.snapshot().joined, false);
});

test('a late phone subscriber can answer a pending desktop plan question exactly once', async (t) => {
  const w = await fixture({ askFirst: true });
  t.after(w.close);
  const desktop = workspace(w);
  const phone = workspace(w);
  t.after(() => {
    desktop.dispose();
    phone.dispose();
  });
  await Promise.all([desktop.open(), phone.open()]);
  desktop.select();
  const main = desktop.snapshot().main!;
  main.togglePlan();
  assert(await main.send('请询问我的优先级'), main.snapshot().error);
  await until(
    () => main.snapshot().requests.length > 0 || !main.snapshot().running,
    'user input prompt',
  );
  const first = main.snapshot().requests[0];
  assert(
    first,
    'no user input request; ' + JSON.stringify(main.snapshot().rows.map((row) => row.kind)),
  );
  assert.equal(first.method, 'item/tool/requestUserInput');
  await phone.list();
  const th = phone.snapshot().threads.find((row) => row.id === main.id);
  assert(th, 'active thread should be listed');
  phone.select(th);
  const mobile = phone.snapshot().main!;
  await until(() => mobile.snapshot().joined, 'automatically follow pending question');
  await until(() => mobile.snapshot().requests.length === 1, 'mobile prompt replay');
  const request = mobile.snapshot().requests[0]!;
  assert.equal(request.method, first.method);
  const client = phone.client;
  phone.suspend({ keepSsh: true, delay });
  await delay(1350);
  assert.equal(w.requests.length, 1);
  assert(mobile.snapshot().joined);
  phone.foreground();
  assert.equal(phone.client, client);
  assert.equal(mobile.snapshot().requests[0], request);
  const result = { answers: { priority: { answers: ['会话'] } } };
  mobile.respond(request, result);
  mobile.respond(request, result);
  await until(() => w.requests.length > 1 && !main.snapshot().running, 'desktop completion');
  assert.equal(main.snapshot().requests.length, 0);
  assert.equal(mobile.snapshot().requests.length, 0);
  assert.equal(w.requests.length, 2);
  assert.match(JSON.stringify(w.requests[1]), /会话/);
});

test('an unavailable app-server can be retried over the same SSH connection without losing an active PTY', async (t) => {
  const w = await fixture({ terminalOnly: true });
  t.after(w.close);
  const ws = workspace(w);
  t.after(() => ws.dispose());
  const ready = await ws.open();
  assert.equal(ready?.status, 'terminal');
  assert.equal(ws.snapshot().info, undefined);
  const events: string[] = [];
  ws.onTerminal = (e) => {
    events.push(e.kind);
    if (e.kind === 'ptyReady') ws.terminalOpen = true;
  };
  ws.client!.terminal({ kind: 'ptyOpen', id: 7, cols: 80, rows: 24 });
  await until(() => events.includes('ptyData'), 'shell prompt');
  ws.retryNow();
  ws.retryNow();
  await until(
    () => w.stats.proxies === 2 && !ws.snapshot().error?.includes('正在重新连接'),
    'single unsuccessful proxy retry',
  );
  assert.equal(ws.snapshot().status, 'terminal');
  assert.equal(w.stats.auth, 1);
  ws.suspend();
  ws.foreground();
  assert.equal(ws.snapshot().status, 'terminal');
  ws.client!.terminal({ kind: 'ptyWrite', id: 7, data: 'hello\r' });
  await until(() => w.stats.terminalInput === 'hello\r', 'terminal data');
  ws.client!.terminal({ kind: 'ptyClose', id: 7 });
  await until(() => events.includes('ptyClosed'), 'shell closed');
  assert.equal(w.stats.disallowed, 0);
  assert.equal(w.requests.length, 0);
});

test('joining in the middle of a response and following consecutive turns yields exactly the desktop transcript', async (t) => {
  const text = ['A', '，', 'B', '，', 'C', '。'];
  const w = await fixture({ text, delayMs: 70 });
  t.after(w.close);
  const desktop = workspace(w);
  const phone = workspace(w);
  t.after(() => {
    desktop.dispose();
    phone.dispose();
  });
  await Promise.all([desktop.open(), phone.open()]);
  desktop.select();
  const main = desktop.snapshot().main!;
  const ask = async (i: number) => {
    assert(await main.send('prompt ' + i), main.snapshot().error);
    await until(
      () =>
        main
          .snapshot()
          .rows.some((row) => row.live && row.kind === 'assistant' && row.text.includes('A')),
      'first published token',
    );
  };
  await ask(1);
  await until(() => !main.snapshot().running, 'first complete turn');
  await ask(2);
  const th = await readThread(phone.client!, main.id!);
  phone.select(th);
  const mobile = phone.snapshot().main!;
  await until(() => mobile.snapshot().joined, 'auto-follow active thread');
  assert.equal(mobile.snapshot().running, true);
  await until(() => !main.snapshot().running && !mobile.snapshot().running, 'second complete turn');
  const transcript = (chat: typeof mobile) =>
    chat.snapshot().rows.map((row) => row.kind + ':' + row.text);
  assert.deepEqual(transcript(mobile), transcript(main));
  for (let n = 3; n <= 5; n++) {
    await ask(n);
    await until(() => !main.snapshot().running && !mobile.snapshot().running, 'turn ' + n);
    assert.deepEqual(transcript(mobile), transcript(main));
  }
  assert.equal(mobile.snapshot().rows.length, 10);
  assert.equal(mobile.snapshot().rows[9]?.text, text.join(''));
  assert.equal(w.requests.length, 5);
});

test('pagination is stable across real service cursors, and browsing stays detached', async (t) => {
  const w = await fixture({ delayMs: 2, text: ['ok'] });
  t.after(w.close);
  const phone = workspace(w);
  t.after(() => phone.dispose());
  await phone.open();
  phone.select();
  const main = phone.snapshot().main!;
  for (let i = 1; i <= 29; i++) {
    assert(await main.send('prompt ' + i), main.snapshot().error);
    await until(() => !main.snapshot().running, 'completed ' + i);
  }
  const thread = main.snapshot().thread!;
  phone.leave();
  phone.select(thread);
  const chat = phone.snapshot().main!;
  await until(() => !chat.snapshot().loading, 'latest page');
  assert(chat.snapshot().older);
  assert.equal(chat.snapshot().rows.length, 48);
  await Promise.all([chat.older(), chat.older()]);
  assert.equal(chat.snapshot().older, undefined);
  const rows = chat.snapshot().rows;
  assert.equal(rows.length, 58);
  assert.equal(new Set(rows.map((r) => r.key)).size, 58);
  assert.deepEqual(
    rows.filter((r) => r.kind === 'user').map((r) => r.text),
    Array.from({ length: 29 }, (_, i) => 'prompt ' + (i + 1)),
  );
  assert.equal(chat.snapshot().joined, false);
});

test('a failed chat channel never tears down the PTY, and reattaching only refreshes history', async (t) => {
  const w = await fixture();
  t.after(w.close);
  const ws = workspace(w);
  t.after(() => ws.dispose());
  await ws.open();
  const client = ws.client!;
  ws.onTerminal = (event) => {
    if (event.kind === 'ptyReady') ws.terminalOpen = true;
    if (event.kind === 'ptyClosed') ws.terminalOpen = false;
  };
  client.terminal({ kind: 'ptyOpen', id: 3, rows: 24, cols: 80 });
  await until(() => ws.terminalOpen, 'PTY open');
  ws.select();
  const chat = ws.snapshot().main!;
  assert(await chat.send('原始消息'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'reply before disconnect');
  chat.setDraft('断线时留下的草稿');
  w.dropProxies();
  await until(() => ws.snapshot().status === 'terminal', 'SSH survives proxy process exit');
  assert.equal(ws.terminalOpen, true);
  client.terminal({ kind: 'ptyWrite', id: 3, data: 'a' });
  await until(() => w.stats.terminalInput === 'a', 'terminal while proxy is down');
  ws.retryNow();
  ws.retryNow();
  client.terminal({ kind: 'ptyWrite', id: 3, data: 'b' });
  await until(
    () => ws.snapshot().status === 'ready' && !chat.snapshot().loading,
    'retry proxy on same SSH',
  );
  client.terminal({ kind: 'ptyWrite', id: 3, data: 'c' });
  await until(() => w.stats.terminalInput === 'abc', 'same terminal after recovery');
  assert.equal(ws.client, client);
  assert.equal(ws.terminalOpen, true);
  assert.equal(chat.snapshot().draft, '断线时留下的草稿');
  assert.equal(chat.snapshot().joined, false);
  assert.equal(chat.snapshot().rows.length, 2);
  assert.equal(w.requests.length, 1);
  assert.equal(w.stats.auth, 1);
  assert.equal(w.stats.pty, 1);
  assert.equal(w.stats.proxies, 2);
});

test('a phone that stayed open while another process advanced the chat restores the missing turns before writing', async (t) => {
  const w = await fixture({ delayMs: 12 });
  t.after(w.close);
  const phone = workspace(w);
  const other = independent(w);
  t.after(() => {
    phone.dispose();
    other.close();
  });
  await Promise.all([phone.open(), other.open()]);
  phone.select();
  const chat = phone.snapshot().main!;
  assert(await chat.send('phone 1'), chat.snapshot().error);
  await until(() => !chat.snapshot().running && !chat.snapshot().joined, 'idle phone');
  const threadId = chat.id!;
  for (let n = 0; n < 50; n++) {
    if ((await readThread(phone.client!, threadId)).status?.type === 'notLoaded') break;
    await delay(40);
  }
  await other.call('thread/resume', {
    threadId,
    excludeTurns: true,
    config: { thread_unload_delay_secs: 0 },
  });
  let completions = 0;
  other.onNotice = (n) => {
    if (n.method === 'turn/completed') completions++;
  };
  for (let n = 1; n <= 2; n++) {
    await other.call('turn/start', { threadId, input: [{ type: 'text', text: 'desktop ' + n }] });
    await until(() => completions === n, 'independent turn ' + n);
  }
  await other.call('thread/unsubscribe', { threadId });
  for (let n = 0; n < 50; n++) {
    if ((await readThread(other, threadId)).status?.type === 'notLoaded') break;
    await delay(40);
  }
  assert(await chat.send('phone 2'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'second phone reply');
  assert.deepEqual(
    chat
      .snapshot()
      .rows.filter((row) => row.kind === 'user')
      .map((row) => row.text),
    ['phone 1', 'desktop 1', 'desktop 2', 'phone 2'],
  );
  assert.equal(w.requests.length, 4);
});

test('closing the mobile SSH socket mid-turn without unsubscribe does not leave a writer behind after completion', async (t) => {
  const world = await fixture({ delayMs: 180 });
  t.after(world.close);
  const mobile = workspace(world);
  const observer = new Client(makeWire(world));
  const desktop = independent(world);
  t.after(() => {
    mobile.dispose();
    observer.close();
    desktop.close();
  });
  await Promise.all([mobile.open(), observer.open(), desktop.open()]);
  mobile.select();
  const chat = mobile.snapshot().main!;
  assert(await chat.send('手机断开之前提交的任务'), chat.snapshot().error);
  await until(() => world.requests.length === 1, 'remote work started');
  assert(chat.snapshot().running);
  const threadId = chat.id!;
  // Simulate the app being killed before its normal leave handler can run.
  mobile.client!.close();
  let unloaded = false;
  for (let n = 0; n < 120; n++) {
    if ((await readThread(observer, threadId)).status?.type === 'notLoaded') {
      unloaded = true;
      break;
    }
    await delay(50);
  }
  assert(unloaded, 'shared service failed to unload the ended mobile task');
  const latest = await history(observer, threadId);
  assert.equal(
    latest.entries.filter(
      (e) => e.item.type === 'agentMessage' && e.item.text === '你好，**Argus**。',
    ).length,
    1,
  );
  const result = await desktop.call<{ thread: Thread }>('thread/resume', {
    threadId,
    excludeTurns: true,
  });
  assert.equal(result.thread.id, threadId);
  await desktop.call('turn/start', { threadId, input: [{ type: 'text', text: '回到电脑接续' }] });
  await until(() => world.requests.length === 2, 'desktop successfully sent a new turn');
});

test('idle main and side detect a later desktop run without status pushes and only the running side subscribes', async (t) => {
  const w = await fixture({ delayMs: 35, holdAfter: 3 });
  t.after(w.close);
  const desktop = workspace(w);
  const phone = workspace(w);
  t.after(() => {
    desktop.dispose();
    phone.dispose();
  });
  await Promise.all([desktop.open(), phone.open()]);
  desktop.select();
  const parent = desktop.snapshot().main!;
  assert(await parent.send('main'));
  await until(() => !parent.snapshot().running, 'main reply');
  const side = desktop.side()!;
  assert(await side.send('side'));
  await until(() => !side.snapshot().running, 'first side reply');
  const mobile = phone.client!;
  const forward = mobile.onNotice;
  mobile.onNotice = (n) => {
    if (n.method !== 'thread/status/changed') forward(n);
  };
  phone.select(await readThread(mobile, parent.id!));
  const observer = phone.side('', await readThread(mobile, side.id!))!;
  await until(() => observer.snapshot().rows.length === 2, 'cold side history');
  observer.setDraft('留在本机');
  assert(!observer.snapshot().joined);
  assert(await side.send('later desktop work'));
  await until(
    () => observer.snapshot().joined && !!observer.snapshot().turnId,
    'automatic side follow via idle status check',
  );
  assert(!phone.snapshot().main?.snapshot().joined);
  assert.equal(observer.snapshot().turnId, side.snapshot().turnId);
  assert.equal(observer.snapshot().draft, '留在本机');
  assert.equal(w.requests.length, 3);
  phone.suspend();
  assert(!observer.snapshot().joined);
  assert(side.snapshot().running);
  phone.foreground();
  await until(() => observer.snapshot().joined, 'automatic follow after foreground');
  assert(await side.stop(), side.snapshot().error);
  await until(
    () => !observer.snapshot().joined && !observer.snapshot().running,
    'observer automatically releases idle side',
  );
  assert.equal(observer.snapshot().draft, '留在本机');
  assert.equal(w.requests.length, 3);
});

test('the shared server runs commands and continues after an async question with no client connected', async (t) => {
  const gate = Promise.withResolvers<void>();
  const w = await fixture({
    toolBurstAt: 1,
    asyncAskAt: 2,
    delayMs: 10,
    beforeReply: async (n) => {
      if (n === 1) await gate.promise;
    },
  });
  t.after(w.close);
  t.after(() => gate.resolve());
  const phone = workspace(w);
  t.after(() => phone.dispose());
  await phone.open();
  phone.select();
  const chat = phone.snapshot().main!;
  assert(await chat.send('run and ask'));
  await until(() => w.requests.length === 1, 'first model request');
  phone.suspend();
  await until(() => w.sessions.size === 0, 'all SSH sessions closed');
  gate.resolve();
  await until(() => w.requests.length === 3, 'server continued past shell and async question');
  assert.equal(w.sessions.size, 0);
  phone.foreground();
  await until(
    () => !!chat.pendingInput && !chat.snapshot().running,
    'history and async question restored',
  );
  assert.equal(chat.snapshot().requests.length, 0);
  const rows = (await history(phone.client!, chat.id!)).entries;
  const commands = rows.map(({ item }) => item).filter((item) => item.type === 'commandExecution');
  assert(
    commands.some((item) => item.status === 'completed'),
    'Expected a completed read-only command after disconnect. ' +
      JSON.stringify(
        commands.map(({ status, exitCode, aggregatedOutput }) => ({
          status,
          exitCode,
          output: String(aggregatedOutput ?? '').slice(0, 300),
        })),
      ),
  );
  assert.equal(w.requests.length, 3);
});
