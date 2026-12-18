import { vault as testVault } from '../vault';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import type { Host } from '../../src/core/hosts';
import { readThread } from '../../src/core/history';
import { quickRelease, type Chat } from '../../src/core/chat';
import type { Params } from '../../src/core/rpc';
import { type ModelRef, type ModelPreferences } from '../../src/core/models';
import { fixture, until } from './fixture';
import { connected, send } from './client';

const model = (slug: string, context = 1048576) => ({
  slug,
  display_name: 'Shared name',
  description: 'Test only',
  visibility: 'list',
  priority: 1,
  supported_in_api: true,
  supported_reasoning_levels: ['low', 'high', 'max'].map((effort) => ({
    effort,
    description: effort,
  })),
  default_reasoning_level: 'high',
  shell_type: 'shell_command',
  supports_reasoning_summaries: true,
  support_verbosity: true,
  base_instructions: 'do-not-cache-instructions',
  truncation_policy: { mode: 'tokens', limit: 10000 },
  supports_parallel_tool_calls: true,
  experimental_supported_tools: [],
  context_window: context,
  effective_context_window_percent: 95,
  input_modalities: ['text', 'image'],
  prefer_websockets: false,
});
async function setup(t: TestContext, codeModeAt?: number) {
  const w = await fixture({ providers: ['alpha', 'beta'], delayMs: 12, codeModeAt });
  t.after(w.close);
  const root = w.host.cwd!;
  const a = { provider: 'alpha', path: root + '/custom models.json' };
  const alt = { provider: 'alpha', path: root + '/other.json' };
  const b = { provider: 'beta', path: root + '/beta.json' };
  const invalid = { provider: 'beta', path: root + '/bad.json' };
  const unknown = { provider: 'ghost', path: root + '/other.json' };
  const second = {
    ...model('two'),
    default_reasoning_level: 'medium',
    supported_reasoning_levels: ['low', 'medium'].map((effort) => ({
      effort,
      description: effort,
    })),
  };
  writeFileSync(a.path, JSON.stringify({ models: [model('one'), second] }));
  writeFileSync(alt.path, JSON.stringify({ models: [model('one', 640000), model('other')] }));
  writeFileSync(b.path, JSON.stringify({ models: [model('one', 800000)] }));
  writeFileSync(invalid.path, '{invalid json');
  const first: ModelRef = { ...a, model: 'one' };
  const prefs: ModelPreferences = {
    catalogs: [a, alt, b, invalid, unknown],
    model: first,
    effort: 'max',
    permission: 'workspace',
    sidePermission: 'read',
  };
  const { hosts: vault, values: store } = testVault();
  const [saved] = await vault.save({ ...w.host, models: prefs }, false);
  const calls: Array<{ method: string; params: Params }> = [];
  const open = async (host: Host = saved!) => {
    const ws = await connected(t, w, host, vault);
    const rpc = ws.client!;
    const call = rpc.call.bind(rpc);
    rpc.call = <T>(method: string, params: Params, timeout?: number) => {
      if (
        ['thread/start', 'thread/resume', 'thread/fork', 'turn/start', 'fs/readFile'].includes(
          method,
        )
      )
        calls.push({ method, params });
      return call<T>(method, params, timeout);
    };
    return ws;
  };
  const ws = await open();
  const last = () =>
    w.requests.at(-1) as {
      model: string;
      reasoning?: { effort?: string };
      tools: unknown;
      input: unknown;
    };
  const params = (method: string) => calls.filter((c) => c.method === method).map((c) => c.params);
  return { ws, w, first, a, alt, b, invalid, unknown, vault, store, prefs, open, last, params };
}
test('named JSON catalogs stay separate, hide fallback models and isolate errors, including after a refresh', async (t) => {
  const { ws, w, first, a, alt, b, invalid, unknown, store } = await setup(t);
  const index = await ws.catalogs.list(ws.client!);
  assert.equal(index.defaultProvider, 'fixture');
  assert.equal(index.defaultModel, 'gpt-5.4');
  const group = (path: string, provider: string) =>
    index.groups.find((s) => s.path === path && s.provider === provider);
  assert.deepEqual(
    group(a.path, 'alpha')?.models.map((m) => m.model),
    ['one', 'two'],
  );
  assert.deepEqual(
    group(alt.path, 'alpha')?.models.map((m) => m.model),
    ['one', 'other'],
  );
  assert.deepEqual(
    group(b.path, 'beta')?.models.map((m) => m.model),
    ['one'],
  );
  assert.match(group(invalid.path, 'beta')?.error ?? '', /JSON/);
  assert.match(group(unknown.path, 'ghost')?.error ?? '', /Provider/);
  assert(
    !index.groups
      .filter((g) => g.provider === 'alpha' || g.provider === 'beta')
      .some((g) => g.models.some((m) => m.model.includes('gpt'))),
  );
  assert.equal(
    index.groups.flatMap((s) => s.models).filter((m) => m.model === first.model).length,
    3,
  );
  writeFileSync(invalid.path, JSON.stringify({ models: [model('fixed')] }));
  const refreshed = await ws.catalogs.list(ws.client!);
  assert.equal(refreshed.groups.find((g) => g.path === invalid.path)?.models[0]?.model, 'fixed');
  assert(!JSON.stringify([...store.values()]).includes('do-not-cache-instructions'));
  assert.deepEqual(w.requestPaths, []);
});

test('per-host defaults start lazily, support three cold resumes and survive forks, images and an app restart', async (t) => {
  const { ws, w, a, open, last, prefs, params } = await setup(t);
  ws.select();
  const main = ws.snapshot().main!;
  assert.equal(main.id, undefined);
  assert.equal(main.snapshot().model, 'one');
  assert.equal(main.snapshot().permission, 'workspace');
  assert.equal(main.snapshot().effort, 'max');
  assert.equal(main.snapshot().catalogPath, a.path);
  assert.equal(w.requests.length, 0);
  assert.equal(params('thread/start').length, 0);
  main.attach({
    kind: 'image',
    name: 'test',
    uri: 'data:image/png;base64,' + readFileSync('assets/icon.png').toString('base64'),
  });
  await send(main, 'first');
  assert(JSON.stringify(last().input).includes('input_image'));
  assert(JSON.stringify(last().tools).includes('send_message_to_thread'));
  const check = (chat: Chat) => {
    assert.equal(chat.snapshot().thread?.modelProvider, 'alpha');
    assert.equal(chat.snapshot().serverModel, 'one');
    assert.equal(chat.snapshot().window, 996147);
    assert.equal(last().model, 'one');
    assert.equal(last().reasoning?.effort, 'max');
    assert.equal(w.requestPaths.at(-1), '/alpha/v1/responses');
  };
  check(main);
  assert.equal(main.snapshot().sandbox, 'workspaceWrite');
  const id = main.id!;
  for (let i = 0; i < 3; i++) {
    await until(
      async () => (await readThread(ws.client!, id)).status?.type === 'notLoaded',
      'quick release',
    );
    await send(main, 'resume ' + i);
    check(main);
  }
  // A different default must never be applied to history or either kind of fork.
  ws.dispose();
  const next = await open({
    ...ws.host,
    models: {
      ...prefs,
      model: { ...prefs.catalogs![2]!, model: 'one' },
      effort: 'low',
      permission: 'full',
    },
  });
  next.select(await readThread(next.client!, id));
  const restored = next.snapshot().main!;
  await until(() => !restored.snapshot().loading, 'reopen');
  assert.equal(restored.snapshot().permission, undefined);
  await send(restored, 'restarted');
  check(restored);
  // On this fixture the server restores its read-only policy for workspace
  // sessions. A new local Full Access default must never be reapplied here.
  assert.equal(restored.snapshot().sandbox, 'readOnly');
  const side = next.side()!;
  await send(side, 'child');
  check(side);
  assert.equal(side.snapshot().sandbox, 'readOnly');
  assert.equal(side.snapshot().thread?.attachedToThreadId, id);
  assert.equal(side.snapshot().catalogPath, a.path);
  const fork = await restored.fork();
  assert(fork, restored.snapshot().error);
  assert.equal(fork.modelProvider, 'alpha');
  assert.equal(fork.model, 'one');
  assert.equal(fork.reasoningEffort, 'max');
  next.acceptFork(restored, fork);
  const branch = next.snapshot().main!;
  await until(() => !branch.snapshot().loading, 'fork navigation');
  await send(branch, 'branch');
  check(branch);
  const launches = [...params('thread/start'), ...params('thread/fork')];
  assert.equal(launches.length, 3);
  for (const p of launches) {
    assert.equal(p.modelProvider, 'alpha');
    assert.equal(p.model, 'one');
    assert.deepEqual(p.config, {
      ...quickRelease,
      model_catalog_json: a.path,
      model_reasoning_effort: 'max',
    });
  }
  assert.equal(params('thread/fork')[0]?.attachToSource, true);
  assert.equal(params('thread/fork')[1]?.attachToSource, undefined);
  for (const p of params('thread/resume')
    .filter((p) => p.threadId === id)
    .slice(0, 3)) {
    assert.deepEqual(p, {
      threadId: id,
      excludeTurns: true,
      config: { ...quickRelease, model_catalog_json: a.path },
    });
  }
  assert(w.requestPaths.every((path) => path === '/alpha/v1/responses'));
});

test('one-off choices and side permissions do not leak back to the host or to other chats', async (t) => {
  const { ws, w, b, last, prefs } = await setup(t);
  ws.host.models = { ...prefs, sidePermission: 'workspace' };
  ws.select(undefined, undefined, {
    model: { ...b, model: 'one' },
    effort: 'low',
    permission: 'read',
  });
  const first = ws.snapshot().main!;
  await send(first, 'temporary choice');
  assert.equal(w.requestPaths.at(-1), '/beta/v1/responses');
  assert.equal(first.snapshot().sandbox, 'readOnly');
  assert.equal(first.snapshot().window, 760000);
  assert.equal(last().reasoning?.effort, 'low');
  const side = ws.side()!;
  await send(side, 'side override');
  assert.equal(last().model, 'one');
  assert.equal(last().reasoning?.effort, 'low');
  assert.equal(side.snapshot().window, 760000);
  assert.equal(side.snapshot().sandbox, 'workspaceWrite');
  assert.equal(first.snapshot().sandbox, 'readOnly');
  assert.equal(w.requestPaths.at(-1), '/beta/v1/responses');
  ws.select();
  const second = ws.snapshot().main!;
  await send(second, 'back to defaults');
  assert.equal(w.requestPaths.at(-1), '/alpha/v1/responses');
  assert.equal(last().reasoning?.effort, 'max');
  assert.equal(second.snapshot().sandbox, 'workspaceWrite');
  assert.equal(ws.host.models.model?.provider, 'alpha');
});

test('a stale or invalid source, missing provider or unsupported effort cannot result in a fallback turn', async (t) => {
  const { ws, w, a, invalid, first, unknown } = await setup(t);
  const bad = [
    { model: { ...invalid, model: 'one' } },
    { model: { ...unknown, model: 'one' } },
    { model: { ...a, model: 'missing' } },
    { model: first, effort: 'medium' },
  ];
  for (const choice of bad) {
    ws.select(undefined, undefined, choice);
    const chat = ws.snapshot().main!;
    chat.setDraft('keep draft');
    assert(!(await chat.send(chat.snapshot().draft)));
    assert(chat.snapshot().error);
    assert.equal(chat.id, undefined);
    assert.equal(chat.snapshot().draft, 'keep draft');
  }
  assert.equal(w.requests.length, 0);
  ws.select();
  const chat = ws.snapshot().main!;
  await send(chat, 'good');
  await until(
    async () => (await readThread(ws.client!, chat.id!)).status?.type === 'notLoaded',
    'idle',
  );
  unlinkSync(a.path);
  assert(!(await chat.send('should not send')));
  assert.match(chat.snapshot().error ?? '', /文件/);
  assert.equal(w.requests.length, 1);
});

test('a same-provider change uses the new default effort, rejects stale choices and carries through to a child', async (t) => {
  const { ws, w, a, b, last, params } = await setup(t);
  ws.select();
  const chat = ws.snapshot().main!;
  await send(chat, 'start');
  assert.equal(last().reasoning?.effort, 'max');
  await until(
    async () => (await readThread(ws.client!, chat.id!)).status?.type === 'notLoaded',
    'release for switch',
  );
  const other = { ...b, model: 'one' };
  chat.setModel('one', 'low', other);
  assert.equal(chat.snapshot().provider, 'alpha');
  assert.equal(chat.snapshot().model, undefined);
  assert.match(chat.snapshot().error ?? '', /提供方/);
  const two = { ...a, model: 'two' };
  chat.setModel('two', undefined, two);
  const before = params('fs/readFile').length;
  await send(chat, 'switch by user');
  assert.deepEqual(params('fs/readFile').slice(before), [{ path: a.path }]);
  assert.equal(last().model, 'two');
  assert.equal(last().reasoning?.effort, 'medium');
  assert.equal(chat.snapshot().serverModel, 'two');
  assert.equal(chat.snapshot().serverEffort, 'medium');
  assert.equal(w.requestPaths.at(-1), '/alpha/v1/responses');
  assert.equal(params('turn/start').at(-1)?.effort, 'medium');
  const side = ws.side()!;
  await send(side, 'check inherited choice');
  assert.equal(last().model, 'two');
  assert.equal(last().reasoning?.effort, 'medium');
  assert.equal(side.snapshot().sandbox, 'readOnly');
  assert.equal(side.snapshot().window, 996147);
  chat.setModel('two', 'max', two);
  assert(!(await chat.send('unsupported')));
  assert.match(chat.snapshot().error ?? '', /强度/);
  chat.setModel('one', 'low', { ...a, model: 'one' });
  writeFileSync(a.path, JSON.stringify({ models: [model('two')] }));
  assert(!(await chat.send('stale')));
  assert.match(chat.snapshot().error ?? '', /目录/);
  assert.equal(w.requests.length, 3);
});

test('a second SSH client reuses a loaded custom runtime without reconfiguring it, even after the file disappears', async (t) => {
  const { ws, w, a, b, open, prefs, params, last } = await setup(t);
  ws.select();
  const main = ws.snapshot().main!;
  await send(main, 'create on the first client');
  const id = main.id!;
  await until(
    async () => (await readThread(ws.client!, id)).status?.type === 'notLoaded',
    'initial unload',
  );
  // Keep a desktop-style subscription without an Argus chat following
  // and releasing the same subscription on this connection.
  ws.leave();
  await ws.client!.call('thread/resume', {
    threadId: id,
    excludeTurns: true,
    config: { ...quickRelease, model_catalog_json: a.path },
  });
  assert.equal((await readThread(ws.client!, id)).status?.type, 'idle');
  const other = await open({
    ...ws.host,
    models: { ...prefs, model: { ...b, model: 'one' }, effort: 'low', permission: 'full' },
  });
  other.select(await readThread(other.client!, id));
  const attached = other.snapshot().main!;
  await until(() => !attached.snapshot().loading, 'open shared history');
  unlinkSync(a.path);
  assert.equal(attached.snapshot().permission, undefined);
  await send(attached, 'continue on another device');
  assert.deepEqual(params('thread/resume').at(-1), { threadId: id, excludeTurns: true });
  assert.equal(attached.snapshot().window, 996147);
  assert.equal(attached.snapshot().thread?.modelProvider, 'alpha');
  assert.equal(w.requestPaths.at(-1), '/alpha/v1/responses');
  assert.equal(last().reasoning?.effort, 'max');
  assert(!('sandboxPolicy' in params('turn/start').at(-1)!));
  await until(() => !attached.snapshot().joined, 'second client leaves');
  assert.equal((await readThread(ws.client!, id)).status?.type, 'idle');
  await ws.client!.call('thread/unsubscribe', { threadId: id });
  await until(
    async () => (await readThread(other.client!, id)).status?.type === 'notLoaded',
    'last client leaves',
  );
  assert(!(await attached.send('no cold fallback')));
  assert.match(attached.snapshot().error ?? '', /文件/);
  assert.equal(w.requests.length, 2);
});

test('a catalog-defined Code Mode model can round-trip a tool result and an image on its selected provider', async (t) => {
  const { w, ws, b } = await setup(t, 1);
  const before = readFileSync(w.home + '/config.toml');
  const data = JSON.stringify({ models: [{ ...model('code'), tool_mode: 'code_mode_only' }] });
  writeFileSync(b.path, data);
  ws.select(undefined, undefined, { model: { ...b, model: 'code' }, permission: 'read' });
  const chat = ws.snapshot().main!;
  chat.attach({
    kind: 'image',
    name: 'test',
    uri: 'data:image/png;base64,' + readFileSync('assets/icon.png').toString('base64'),
  });
  await send(chat, 'image and tool');
  const [first, second] = w.requests as {
    model: string;
    tools: { type: string; name: string }[];
    input: { type: string }[];
  }[];
  assert(first!.tools.some((entry) => entry.type === 'custom' && entry.name === 'exec'));
  assert(JSON.stringify(first!.input).includes('input_image'));
  const output = second!.input.find((i) => i.type === 'custom_tool_call_output');
  assert(output && JSON.stringify(output).includes('argus-test-42'));
  assert.equal(second!.model, 'code');
  assert.equal(chat.snapshot().window, 996147);
  assert.deepEqual(w.requestPaths, ['/beta/v1/responses', '/beta/v1/responses']);
  assert.deepEqual(readFileSync(w.home + '/config.toml'), before);
  assert.equal(readFileSync(b.path, 'utf8'), data);
});
