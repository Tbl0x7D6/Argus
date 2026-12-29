import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '../../src/core/rpc';
import { currentTurn, history, readThread, type Thread } from '../../src/core/history';
import { threadTools } from '../../src/core/threadTools';
import { fixture, until } from './fixture';
import { connected, makeWire, send } from './client';
import { vault } from '../vault';

const input = (text: string) => [{ type: 'text', text, text_elements: [] }];
async function setup(t: TestContext, options: Parameters<typeof fixture>[0]) {
  const world = await fixture({ delayMs: 15, ...options });
  t.after(world.close);
  const wire = () => makeWire(world);
  const ws = await connected(t, world);
  ws.select();
  const rpc = ws.client!;
  const messages = async (id: string) =>
    (await history(rpc, id)).entries.filter((e) => e.item.type === 'userMessage');
  const modelInput = (n: number) =>
    JSON.stringify((world.requests[n - 1] as { input: object }).input);
  return { world, ws, wire, rpc, main: ws.snapshot().main!, messages, modelInput };
}
test('native fork inherits tools, reads new parent context and sends the exact authorized prompt to its running turn', async (t) => {
  let id = '';
  const marker = randomUUID(),
    prompt = '进度已核实。';
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  t.after(() => release());
  const { world, ws, main, rpc, messages, modelInput } = await setup(t, {
    beforeReply: async (n) => {
      if (n === 3) await gate;
    },
    dynamicCall: (n) => {
      if (n === 4) return { tool: 'list_threads', args: { mode: 'recent', limit: 8 } };
      if (n === 5)
        return {
          tool: 'read_thread',
          args: { hostId: 'remote-ssh-discovered:Atlas', threadId: id, includeTurns: true },
        };
      if (n === 6) return { tool: 'send_message_to_thread', args: { threadId: id, prompt } };
    },
  });
  await send(main, 'parent');
  id = main.id!;
  const side = ws.side()!;
  await send(side, 'ask');
  assert.equal(side.snapshot().sandbox, 'readOnly');
  assert.equal(side.snapshot().thread?.attachedToThreadId, id);
  assert(await main.send(marker));
  await until(() => world.requests.length === 3 && !!main.snapshot().turnId, 'parent running');
  const turn = main.snapshot().turnId;
  await send(side, '读取主会话的最新进度，并给它发送“进度已核实。”');
  release();
  await until(() => !main.snapshot().running, 'main completed');
  const tools = JSON.stringify((world.requests[3] as { tools: object }).tools);
  for (const name of ['read_thread', 'list_threads', 'send_message_to_thread'])
    assert(tools.includes(name));
  assert(modelInput(5).includes('parentThreadId') && modelInput(5).includes(id));
  assert(modelInput(6).includes(marker));
  const rows = (await messages(id)).filter((e) => e.turnId === turn);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1]!.item.content, input(prompt));
  assert.equal((await currentTurn(rpc, id))!.id, turn);
  assert(world.requests.slice(6).some((_, i) => modelInput(7 + i).includes(prompt)));
});
test('background side tools can read and wake the idle parent once before both subscriptions are released', async (t) => {
  let id = '';
  const marker = randomUUID();
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  const { world, ws, rpc, main, messages, modelInput } = await setup(t, {
    beforeReply: async (n) => {
      if (n === 2) await gate.promise;
    },
    dynamicCall: (n) => {
      if (n === 2) return { tool: 'read_thread', args: { threadId: id } };
      if (n === 3)
        return { tool: 'send_message_to_thread', args: { threadId: id, prompt: '到达' } };
    },
  });
  await send(main, marker);
  id = main.id!;
  await until(() => !main.snapshot().joined, 'idle main released');
  main.setDraft('未发送');
  const side = ws.side()!;
  assert(await side.send('读一下主会话，再给它发“到达”。'));
  await until(() => world.requests.length === 2, 'side running');
  const timers: number[] = [];
  ws.suspend({
    keepSsh: true,
    delay: (ms) => {
      timers.push(ms);
      return delay(ms);
    },
  });
  assert(side.snapshot().joined && side.snapshot().running);
  assert.equal(ws.client, rpc);
  gate.resolve();
  await until(() => world.requests.length >= 5, 'received both tool results and parent turn');
  assert(modelInput(3).includes(marker));
  await until(() => !side.snapshot().joined && !main.snapshot().joined, 'both background releases');
  assert(timers.length >= 2);
  assert.equal(world.requests.length, 5);
  const rows = await messages(id);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1]!.item.content, input('到达'));
  ws.foreground();
  assert.equal(ws.client, rpc);
  assert.equal(world.stats.auth, 1);
  assert.equal(world.stats.proxies, 1);
  assert.equal(main.snapshot().draft, '未发送');
  assert.equal(main.snapshot().joined, false);
});

test('idle parent receives one turn without consuming its draft, attachments or permission override', async (t) => {
  let id = '';
  const { ws, main, messages } = await setup(t, {
    dynamicCall: (n) =>
      n === 2
        ? { tool: 'send_message_to_thread', args: { threadId: id, prompt: 'hello' } }
        : undefined,
  });
  await send(main, 'parent');
  id = main.id!;
  main.setDraft('unsent');
  main.setPermission('full');
  main.attach({ kind: 'file', path: '/qa/unsent', name: 'draft file' });
  const side = ws.side()!;
  await send(side, 'Send hello to the parent.');
  await until(() => !main.snapshot().running, 'idle parent done');
  const rows = await messages(id);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0]!.turnId, rows[1]!.turnId);
  assert.deepEqual(rows[1]!.item.content, input('hello'));
  assert.equal(main.snapshot().draft, 'unsent');
  assert.equal(main.snapshot().attachments.length, 1);
  assert.equal(main.snapshot().permission, 'full');
  assert.notEqual(main.snapshot().sandbox, 'dangerFullAccess');
});
test('resuming a desktop side with only a deferred read tool neither adds a send tool nor starts a parent turn', async (t) => {
  let id = '';
  const { world, ws, rpc, wire, messages, modelInput } = await setup(t, {
    dynamicCall: (n) =>
      n === 3 ? { tool: 'read_thread', args: { threadId: id, includeTurns: false } } : undefined,
  });
  const desktop = new Client(wire());
  t.after(() => desktop.close());
  await desktop.open();
  const config = { thread_unload_delay_secs: 0 };
  const parent = (
    await desktop.call<{ thread: Thread }>('thread/start', {
      config,
      cwd: world.host.cwd,
      historyMode: 'paginated',
      dynamicTools: [
        { ...threadTools[0], tools: [{ ...threadTools[0]!.tools[0], deferLoading: true }] },
      ],
    })
  ).thread;
  id = parent.id;
  async function seed(threadId: string, text: string) {
    await desktop.call('turn/start', { threadId, input: input(text) });
    await until(async () => (await currentTurn(desktop, threadId))?.status === 'completed', 'seed');
  }
  await seed(id, 'desktop-parent');
  const old = (
    await desktop.call<{ thread: Thread }>('thread/fork', {
      config,
      threadId: id,
      excludeTurns: true,
      attachToSource: true,
    })
  ).thread;
  await seed(old.id, 'desktop-side');
  desktop.close();
  await until(
    async () => (await readThread(rpc, old.id)).status?.type === 'notLoaded',
    'side unloaded',
  );
  ws.select(await readThread(rpc, id));
  const side = ws.side('', await readThread(rpc, old.id))!;
  await until(() => !ws.snapshot().main!.snapshot().loading && !side.snapshot().loading, 'loaded');
  await send(side, 'get parent');
  assert(modelInput(4).includes('desktop-parent'));
  assert(
    !JSON.stringify((world.requests[2] as { tools: object }).tools).includes(
      'send_message_to_thread',
    ),
  );
  const call = (await history(rpc, old.id)).entries.find((e) => e.item.type === 'dynamicToolCall')!;
  assert.equal(call.item.success, true);
  assert.equal((await messages(id)).length, 1);
  assert.equal(ws.snapshot().main!.snapshot().joined, false);
});
test('a side cannot send to another host or a thread outside its parent', async (t) => {
  let id = '';
  const { ws, main, messages, modelInput } = await setup(t, {
    dynamicCall: (n) => {
      if (n === 2)
        return { tool: 'send_message_to_thread', args: { threadId: 'other', prompt: 'private' } };
      if (n === 3)
        return {
          tool: 'send_message_to_thread',
          args: { threadId: id, hostId: 'another-host', prompt: 'private' },
        };
    },
  });
  await send(main, 'parent');
  id = main.id!;
  await send(ws.side()!, 'test invalid targets');
  assert(modelInput(3).includes('所属主会话'));
  assert(modelInput(4).includes('当前 SSH 连接'));
  assert.equal((await messages(id)).length, 1);
});
test('read_thread pages through items and turns without resuming the target', async (t) => {
  let id = '',
    itemCursor = '',
    cursor = '';
  const { ws, main, rpc, modelInput } = await setup(t, {
    dynamicCall: (n) => {
      if (n === 3) return { tool: 'read_thread', args: { threadId: id, itemLimit: 1 } };
      if (n === 4) return { tool: 'read_thread', args: { threadId: id, itemCursor } };
      if (n === 5) return { tool: 'read_thread', args: { threadId: id, cursor } };
      if (n === 6) return { tool: 'read_thread', args: { threadId: id, itemCursor, cursor } };
    },
  });
  await send(main, 'first page marker');
  await send(main, 'second page marker');
  id = main.id!;
  await until(() => !main.snapshot().joined, 'idle parent released');
  const reply = rpc.reply.bind(rpc);
  const results: string[] = [];
  rpc.reply = (requestId, value) => {
    const result = value as { success: boolean; contentItems: { text: string }[] };
    const text = result.contentItems[0]!.text;
    if (!results.length && result.success) {
      const data = JSON.parse(text);
      cursor = data.page.nextCursor;
      itemCursor = data.turns[0].nextItemCursor;
    }
    results.push(text);
    reply(requestId, value);
  };
  await send(ws.side()!, 'read previous pages');
  assert(cursor && itemCursor);
  assert.match(results[1]!, /second page marker/);
  assert.match(results[2]!, /first page marker/);
  assert.match(modelInput(7), /条目游标不能/);
  assert.equal(main.snapshot().joined, false);
});
test('a stale side turn cannot send to the parent', async (t) => {
  let id = '';
  const { ws, main, rpc, messages, modelInput } = await setup(t, {
    dynamicCall: (n) =>
      n === 2
        ? { tool: 'send_message_to_thread', args: { threadId: id, prompt: 'stale' } }
        : undefined,
  });
  await send(main, 'parent');
  id = main.id!;
  const dispatch = rpc.onRequest;
  rpc.onRequest = (req) => dispatch({ ...req, params: { ...req.params, turnId: randomUUID() } });
  await send(ws.side()!, 'send to the parent');
  assert.match(modelInput(3), /侧聊来源或轮次已变化/);
  assert.equal((await messages(id)).length, 1);
});

test('a detached side replays its request to both phones but a follower never writes and a lost receipt never triggers a second send', async (t) => {
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  let id = '';
  const prompt = 'send this only once';
  const { world, ws, main } = await setup(t, {
    beforeReply: async (n) => {
      if (n === 2) await gate.promise;
    },
    dynamicCall: (n) =>
      n === 2 ? { tool: 'send_message_to_thread', args: { threadId: id, prompt } } : undefined,
  });
  await send(main, 'main');
  id = main.id!;
  const side = ws.side()!;
  assert(await side.send('relay this message to the parent once'));
  await until(() => world.requests.length === 2, 'side running');
  const sid = side.id!;
  ws.suspend();
  await until(() => world.sessions.size === 0, 'all SSH sessions closed');
  gate.resolve();

  const observer = await connected(t, world);
  const passive = observer.client!;
  const dispatch = passive.onRequest;
  let observed: number | string | undefined;
  passive.onRequest = (r) => {
    if (r.method === 'item/tool/call') observed = r.id;
    dispatch(r);
  };
  const parent = await readThread(passive, id);
  const child = await readThread(passive, sid);
  assert.equal(observed, undefined);
  observer.select(parent);
  const reading = observer.side('', child)!;
  await until(
    () => observed !== undefined && !!reading.snapshot().hint,
    'passive observer saw pending tool',
  );
  assert.equal(world.requests.length, 2);
  const messages = async () =>
    (await history(passive, id)).entries.filter((e) => e.item.type === 'userMessage');
  assert.equal((await messages()).length, 1);

  // Discard the first tool result after the parent has accepted the message.
  // The shared service still has the same request when the phone reconnects.
  let dropped = false;
  const off = ws.subscribe(() => {
    const client = ws.client;
    if (!client || ws.snapshot().status !== 'ready') return;
    off();
    const reply = client.reply.bind(client);
    client.reply = (rid, result) => {
      if (rid === observed) dropped = true;
      else reply(rid, result);
    };
  });
  ws.foreground();
  await until(() => dropped, 'same request replayed to originating phone');
  await until(async () => (await messages()).length === 2, 'parent accepted message');
  ws.suspend();
  await until(() => world.sessions.size === 1, 'original connection closed');
  ws.foreground();
  await until(
    () => !side.snapshot().running && !main.snapshot().running,
    'side finished after replay',
  );
  const rows = await messages();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1]!.item.content, input(prompt));
  assert.equal(world.requests.length, 4);
  await until(() => !reading.snapshot().running, 'passive subscriber saw completion');
  assert.equal(reading.snapshot().hint, undefined);
});

test('a queued side prompt can be handled after closing the application on its originating device', async (t) => {
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  let id = '';
  const prompt = 'queued side reply';
  const { ws, world, main } = await setup(t, {
    beforeReply: async (n) => {
      if (n === 2) await gate.promise;
    },
    dynamicCall: (n) =>
      n === 3 ? { tool: 'send_message_to_thread', args: { threadId: id, prompt } } : undefined,
  });
  const { hosts, values } = vault();
  await hosts.save(world.host, false);
  ws.editSideInputs = hosts.sideInputs(world.host);
  await send(main, 'parent');
  id = main.id!;
  const side = ws.side()!;
  assert(await side.send('first side prompt'));
  await until(() => world.requests.length === 2, 'side started');
  assert(await side.send('send my queued reply', 'queue'));
  const sid = side.id!;
  ws.dispose();
  await until(() => world.sessions.size === 0, 'app closed');
  gate.resolve();
  await until(() => world.requests.length === 3, 'queue continued without a subscriber');
  const fresh = await connected(t, world);
  fresh.editSideInputs = hosts.sideInputs(world.host);
  const rpc = fresh.client!;
  fresh.select(await readThread(rpc, id));
  const reopened = fresh.side('', await readThread(rpc, sid))!;
  await until(
    () => world.requests.length === 5 && !reopened.snapshot().running,
    'queued tool finished',
  );
  const rows = (await history(rpc, id)).entries.filter((e) => e.item.type === 'userMessage');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1]!.item.content, input(prompt));
  assert(![...values.values()].some((v) => v.includes('queued')));
});
