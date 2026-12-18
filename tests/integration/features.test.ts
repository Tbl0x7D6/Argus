import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fixture, until } from './fixture';
import { connected } from './client';

async function open(t: TestContext, holdAfter?: number) {
  const w = await fixture({ holdAfter });
  t.after(w.close);
  const ws = await connected(t, w);
  ws.select();
  const chat = ws.snapshot().main!;
  return { w, ws, chat };
}

test('model list, reasoning effort, fast mode and search are negotiated with app-server', async (t) => {
  const { w, ws, chat } = await open(t);
  const models = await ws.models();
  assert(models.length > 0);
  const model = models.find(
    (m) =>
      m.serviceTiers?.some((t) => t.id === 'priority') &&
      m.supportedReasoningEfforts?.some((e) => e.reasoningEffort === 'medium'),
  );
  assert(model, 'test needs a model with priority service and medium reasoning');
  await ws.toggleFast(chat);
  assert(!chat.snapshot().fast);
  chat.setModel('not-in-the-remote-catalog');
  await ws.toggleFast(chat);
  assert(!chat.snapshot().fast);
  chat.setModel(model.model, 'medium');
  await ws.toggleFast(chat);
  assert(chat.snapshot().fast);
  assert(await chat.send('please plan the index'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'model response');
  const request = w.requests[0] as {
    model: string;
    reasoning?: { effort?: string };
    service_tier?: string;
  };
  assert.equal(request.model, model.model);
  assert.equal(request.reasoning?.effort, 'medium');
  assert.equal(request.service_tier, 'priority');
  assert(await chat.action('rename', 'Argus fixture title'), chat.snapshot().error);
  await ws.list('fixture');
  assert.deepEqual(
    ws.snapshot().threads.map((thread) => thread.id),
    [chat.id],
  );
  await ws.list('absent-title');
  assert.equal(ws.snapshot().threads.length, 0);
  assert.equal(ws.snapshot().listError, undefined);
});

test('goal get and set operate on the chosen isolated thread', async (t) => {
  const { chat } = await open(t, 2);
  assert(await chat.send('请检查本地测试配置'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'first reply');
  assert(await chat.action('goal', ''), chat.snapshot().error);
  assert.equal(chat.snapshot().goal, undefined);
  assert(await chat.action('goal', '验证这项改动'), chat.snapshot().error);
  assert(await chat.action('goal', ''), chat.snapshot().error);
  assert.equal(chat.snapshot().goal, '验证这项改动');
});

test('manual compaction reaches the shared service for the selected thread', async (t) => {
  const { chat, w } = await open(t);
  assert(await chat.send('初始上下文'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'initial completion');
  assert(await chat.action('compact', ''), chat.snapshot().error);
  await until(() => w.requests.length >= 2, 'summary generation');
});

test('inline review targets uncommitted changes in a temporary repository', async (t) => {
  const { chat, w } = await open(t);
  execFileSync('git', ['init', '--quiet', w.host.cwd!], {
    env: { NODE_ENV: 'test', HOME: w.home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
  });
  writeFileSync(w.host.cwd! + '/test.txt', 'review fixture\n');
  assert(await chat.send('准备审查'), chat.snapshot().error);
  await until(() => !chat.snapshot().running, 'initial completion');
  assert(await chat.action('review', ''), chat.snapshot().error);
  await until(() => w.requests.length >= 2, 'review request');
  assert.match(JSON.stringify(w.requests[1]), /review|uncommitted/i);
});
