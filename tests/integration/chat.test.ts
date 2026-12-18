import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client, type Notice } from '../../src/core/rpc';
import { login } from '../../src/core/hosts';
import { Chat } from '../../src/core/chat';
import { history, readThread, type Thread, type Page } from '../../src/core/history';
import { fixture, pipe, until } from './fixture';

test('phone-first chat releases its writer, supports cold send, /side, persistent fork and non-joining history', async (t) => {
  const world = await fixture({ delayMs: 75 });
  t.after(world.close);
  const connect = () =>
    new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
  const mobile = connect(),
    desktop = connect();
  t.after(() => {
    mobile.close();
    desktop.close();
  });
  const main = new Chat(mobile, randomUUID, { cwd: world.host.cwd });
  t.after(() => main.dispose());
  let side: Chat | undefined;
  const events: Notice[] = [];
  mobile.onNotice = (e) => {
    events.push(e);
    main.notice(e);
    side?.notice(e);
  };
  const loaded = async (id: string) =>
    (await desktop.call<Page<string>>('thread/loaded/list', {})).data.includes(id);
  assert.equal((await mobile.open()).status, 'ready');
  assert.equal((await desktop.open()).status, 'ready');
  main.setDraft('测试第一轮');
  assert(await main.send('测试第一轮'), main.snapshot().error);
  const id = main.id!;
  await until(
    () => main.snapshot().rows.some((r) => r.live && r.kind === 'assistant' && r.text.length > 0),
    'batched stream',
  );
  await until(() => !main.snapshot().running, 'completion');
  assert.equal(
    main
      .snapshot()
      .rows.filter((r) => r.kind === 'assistant')
      .at(-1)?.text,
    '你好，**Argus**。',
  );
  assert.equal(main.snapshot().rows.filter((r) => r.kind === 'user').length, 1);
  assert.equal(main.snapshot().draft, '');
  async function expectUnloaded() {
    for (let i = 0; i < 80; i++) {
      if (!(await loaded(id))) return;
      await delay(70);
    }
    assert.fail('Idle writer still held after unsubscribe');
  }
  await expectUnloaded();
  await main.refresh();
  assert.equal(await loaded(id), false);
  assert.equal(main.snapshot().error, undefined);
  main.setDraft('主对话草稿');
  side = new Chat(mobile, randomUUID, { sideOf: main.snapshot().thread });
  t.after(() => side?.dispose());
  assert(await side.send('这是旁支问题'), side.snapshot().error);
  await until(() => !side!.snapshot().running, 'side completion');
  assert.notEqual(side.id, id);
  assert.equal(side.snapshot().thread?.ephemeral, false);
  assert.equal(side.snapshot().thread?.attachedToThreadId, main.id);
  assert.equal(side.snapshot().sandbox, 'readOnly');
  assert(!side.snapshot().rows.some((r) => r.text.includes('测试第一轮')));
  assert.equal(main.snapshot().draft, '主对话草稿');
  assert(
    !(await history(desktop, id)).entries.some((e) => JSON.stringify(e).includes('这是旁支问题')),
  );
  assert.equal(await loaded(id), false);
  assert.match(JSON.stringify(world.requests.at(-1)), /测试第一轮/);
  side.dispose();
  assert(await main.send('继续主会话'), main.snapshot().error);
  await until(() => !main.snapshot().running, 'cold resume');
  assert.equal(main.snapshot().rows.filter((r) => r.kind === 'assistant').length, 2);
  await expectUnloaded();
  const fork = await main.fork();
  assert(fork, main.snapshot().error);
  assert.notEqual(fork.thread.id, id);
  assert.equal(fork.thread.forkedFromId, id);
  await mobile.call('thread/unsubscribe', { threadId: fork.thread.id });
  assert(!(await loaded(id)));
  const result = await desktop.call<{ thread: Thread }>('thread/resume', {
    threadId: id,
    excludeTurns: true,
  });
  assert.equal(result.thread.id, id);
  assert.equal(world.requests.length, 3);
});

test('side question during a running desktop turn never steers or interrupts the parent', async (t) => {
  const world = await fixture({ holdAfter: 2 });
  t.after(world.close);
  const client = () =>
    new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
  const desktop = client(),
    phone = client();
  t.after(() => {
    desktop.close();
    phone.close();
  });
  await desktop.open();
  await phone.open();
  const main = new Chat(desktop, randomUUID, { cwd: world.host.cwd });
  desktop.onNotice = (event) => main.notice(event);
  t.after(() => main.dispose());
  assert(await main.send('初始上下文'), main.snapshot().error);
  await until(() => !main.snapshot().running, 'initial message');
  assert(await main.send('请继续工作'), main.snapshot().error);
  const turnId = main.snapshot().turnId!;
  await until(() => world.requests.length === 2, 'held parent request');
  const thread = await readThread(phone, main.id!);
  const side = new Chat(phone, randomUUID, { sideOf: thread });
  t.after(() => side.dispose());
  phone.onNotice = (event) => side.notice(event);
  assert(await side.send('解释一下'), side.snapshot().error);
  await until(() => world.requests.length === 3, 'side request');
  assert.equal(main.snapshot().turnId, turnId);
  assert.equal(main.snapshot().running, true);
  assert(!main.snapshot().rows.some((r) => r.text.includes('解释一下')));
  assert(await side.stop(), side.snapshot().error);
  await until(() => !side.snapshot().running, 'stop side');
  assert.equal(main.snapshot().running, true);
  assert(await main.stop(), main.snapshot().error);
  await until(() => !main.snapshot().running, 'stop main');
});
