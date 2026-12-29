import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pinnedThreads } from '../../src/core/history';
import { Sessions } from '../../src/core/sessions';
import { sidebar } from '../../src/core/sidebar';
import { vault } from '../vault';
import { fixture, until } from './fixture';
import { connected, send } from './client';

test('returning from the last page keeps older conversations until the query changes', async (t) => {
  const world = await fixture();
  t.after(world.close);
  const ws = await connected(t, world);
  const rpc = ws.client!;
  const call = rpc.call.bind(rpc);
  // Exercise real server cursors with two rows instead of seeding 81 chats.
  t.mock.method(rpc, 'call', (method: string, params: Record<string, unknown>, timeout?: number) =>
    call(method, method === 'thread/list' ? { ...params, limit: 1 } : params, timeout),
  );
  for (const prompt of ['alpine', 'coastal']) {
    ws.select();
    await send(ws.snapshot().main!, prompt);
  }
  await ws.list();
  assert(ws.snapshot().cursor);
  await ws.list('', false, 'more');
  assert.equal(ws.snapshot().cursor, undefined);
  const ids = ws.snapshot().threads.map((thread) => thread.id);
  assert.equal(ids.length, 2);
  ws.select(ws.snapshot().threads[1]!);
  ws.returnToList();
  await until(() => !ws.snapshot().fetching, 'sidebar refresh');
  assert.deepEqual(
    ws.snapshot().threads.map((thread) => thread.id),
    ids,
  );
  assert.equal(ws.snapshot().cursor, undefined);
  await ws.list('alpine');
  assert.equal(ws.snapshot().threads.length, 1);
  assert.match(ws.snapshot().threads[0]!.preview!, /alpine/);
});

test('two independent SSH conversations keep drafts, pins and live connections across focus, pause and disable', async (t) => {
  const { hosts } = vault();
  const sessions = new Sessions(hosts);
  const view = () => {
    const { connections, search, archived } = sessions.snapshot();
    return sidebar(connections, search, archived);
  };
  t.after(() => sessions.dispose());
  async function connect(id: string) {
    const world = await fixture({ delayMs: 65 });
    t.after(world.close);
    const host = { ...world.host, id, label: id };
    await hosts.save(host, false);
    const ws = await connected(t, world, host);
    sessions.add(ws);
    ws.select();
    return { ws, world, chat: ws.snapshot().main! };
  }
  const a = await connect('alpha'),
    b = await connect('beta');
  const clients = [a.ws.client, b.ws.client];
  assert.notEqual(clients[0], clients[1]);
  await Promise.all([a.chat.send('alpha report'), b.chat.send('beta report')]);
  sessions.focus(a.ws);
  await until(
    () => !a.chat.snapshot().running && !b.chat.snapshot().running && !!a.chat.id && !!b.chat.id,
    'both replies',
  );
  await sessions.list();
  assert.equal(view().groups.length, 2);
  a.chat.setDraft('A');
  b.chat.setDraft('B');
  sessions.focus(b.ws);
  assert.equal(a.ws.client, clients[0]);
  assert.equal(b.ws.client, clients[1]);
  assert.equal(a.world.stats.auth, 1);
  assert.equal(b.world.stats.auth, 1);

  const aid = a.chat.id!,
    bid = b.chat.id!;
  await sessions.pin(a.ws, aid, 'pin');
  await sessions.pin(b.ws, bid, 'pin');
  await sessions.pin(b.ws, bid, { swap: { hostId: 'alpha', threadId: aid } });
  assert.deepEqual(
    view().pins.map((p) => p.thread.id),
    [bid, aid],
  );
  assert.deepEqual(
    (await pinnedThreads(b.ws.client!, [aid, bid])).map((row) => row.id),
    [bid],
  );
  assert.equal(view().groups.length, 0);
  await sessions.list('alpha');
  assert.deepEqual(
    view().groups.map((g) => g.ws.host.id),
    ['alpha'],
  );
  await sessions.list('', true);
  assert.equal(view().pins.length, 0);
  await sessions.list('', false);

  sessions.suspend({ keepSsh: true, delay });
  for (const connection of a.world.sessions) connection.end();
  await until(() => a.ws.snapshot().status === 'paused', 'background disconnect');
  await delay(1200);
  assert.equal(a.ws.client, undefined);
  assert.equal(a.world.stats.auth, 1);
  assert.equal(b.ws.client, clients[1]);
  sessions.foreground();
  await until(() => a.ws.snapshot().status === 'ready', 'reconnect on return');
  assert.equal(a.world.stats.auth, 2);
  assert.equal(b.world.stats.auth, 1);
  assert.equal(b.ws.client, clients[1]);
  sessions.suspend({ keepSsh: false, delay });
  assert(sessions.snapshot().connections.every((ws) => ws.snapshot().status === 'paused'));
  await until(
    () => !a.world.sessions.size && !b.world.sessions.size,
    'disabled service closes SSH',
  );
  sessions.foreground();
  await until(
    () =>
      sessions
        .snapshot()
        .connections.every((ws) => ws.snapshot().status === 'ready' && !ws.snapshot().fetching),
    'both reconnected',
  );
  assert.deepEqual([a.chat.snapshot().draft, b.chat.snapshot().draft], ['A', 'B']);
  assert.deepEqual([a.world.requests.length, b.world.requests.length], [1, 1]);
  const active = a.ws.client;
  sessions.sync(await hosts.setEnabled('beta', false));
  assert.equal(sessions.snapshot().current, a.ws);
  assert.equal(sessions.find('beta'), undefined);
  assert.equal(a.ws.client, active);
  assert.equal(b.ws.client, undefined);
  assert.deepEqual(
    view().pins.map((p) => p.thread.id),
    [aid],
  );
  sessions.sync(await hosts.setEnabled('beta', true));
  assert.equal(sessions.find('beta'), undefined);
  assert.equal((await hosts.list()).find((h) => h.id === 'beta')?.pins?.[0]?.id, bid);
  await a.ws.archive(a.chat.snapshot().thread!);
  await until(() => !a.ws.host.pins?.length, 'archiving releases the pin');
  await sessions.list('', true);
  assert.equal(view().groups[0]?.rows[0]?.thread.id, aid);
  sessions.disconnect(a.ws);
  assert.equal(sessions.snapshot().current, undefined);
  assert.equal(sessions.snapshot().archived, false);
});
