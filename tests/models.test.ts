import test from 'node:test';
import assert from 'node:assert/strict';
import { Chat, quickRelease } from '../src/core/chat';
import type { Host } from '../src/core/hosts';
import {
  HostModels,
  catalog,
  checkModel,
  findModel,
  modelIndex,
  parseCatalog,
  providerModels,
  sameModel,
  supportsEffort,
} from '../src/core/models';
import { RpcError, type Call, type Params } from '../src/core/rpc';

const a = catalog('a', '/one.json');
const b = catalog('a', '/two.json');
const selected = { ...a, model: 'same' };
const host: Host = {
  id: 'atlas',
  user: 'lin',
  label: 'Atlas',
  host: 'atlas',
  port: 22,
  auth: 'key',
  models: { catalogs: [a, b], model: selected, effort: 'low', permission: 'full' },
};
const catalogText = JSON.stringify({
  models: [
    { slug: 'hidden', visibility: 'hide' },
    {
      slug: 'same',
      display_name: 'Shared',
      base_instructions: 'private',
      default_reasoning_level: 'max',
      supported_reasoning_levels: [{ effort: 'low' }, { effort: 'low' }, { effort: 'max' }],
    },
    { slug: 'other', display_name: 'Shared', supported_reasoning_levels: [{ effort: 'medium' }] },
  ],
});
const native = (model: string) => ({
  model,
  displayName: model,
  settings: 'private',
  supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
});
const file = { dataBase64: Buffer.from(catalogText).toString('base64') };
function wire(respond?: (method: string, params: Params) => unknown) {
  const calls: { method: string; params: Params }[] = [];
  const rpc: Call = {
    async call<T>(method: string, params: Params) {
      calls.push({ method, params });
      const override = respond?.(method, params);
      if (override !== undefined) return override as T;
      switch (method) {
        case 'modelProvider/list':
          return {
            defaultProviderId: 'gateway',
            data: ['gateway', 'openai', 'a', 'b'].map((id) => ({
              id,
              name: id,
              settings: 'private',
              baseUrl: 'private',
            })),
          } as T;
        case 'config/read':
          return { config: { model: 'gpt-2', model_provider: 'gateway', secret: 'private' } } as T;
        case 'model/list':
          return { data: [native('gpt-1'), native('gpt-2')] } as T;
        case 'fs/getMetadata':
          return { isFile: true, sizeBytes: Buffer.byteLength(catalogText) } as T;
        case 'fs/readFile':
          return file as T;
        case 'thread/items/list':
        case 'thread/turns/list':
        case 'thread/queue/list':
          return { data: [] } as T;
        case 'thread/unsubscribe':
          return {} as T;
        case 'turn/start':
          return { turn: { id: 'turn', status: 'inProgress' } } as T;
        default:
          throw new Error('Unexpected method ' + method);
      }
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  return {
    rpc,
    calls,
    params: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params),
  };
}
test('catalog parser keeps distinct IDs and supported efforts, rejects malformed or ambiguous input', () => {
  assert.deepEqual(catalog(' p ', ' /a/./b/../x y.json '), { provider: 'p', path: '/a/x y.json' });
  for (const path of ['/', 'models.json', '~/x.json', 'https://example.com/a', '/tmp/\0bad'])
    assert.throws(() => catalog('ok', path));
  for (const id of ['', 'x y', 'x\ny']) assert.throws(() => catalog(id, '/ok.json'));
  const models = parseCatalog('\uFEFF' + catalogText);
  assert.deepEqual(
    models.map((m) => m.model),
    ['same', 'other'],
  );
  assert.deepEqual(
    models[0]?.supportedReasoningEfforts.map((e) => e.reasoningEffort),
    ['low', 'max'],
  );
  assert(!supportsEffort(models[1], 'max'));
  assert(!sameModel(selected, { ...selected, provider: 'b' }));
  assert(!sameModel(selected, { ...selected, path: b.path }));
  assert(!sameModel(selected, { ...selected, model: 'other' }));
  for (const bad of [
    '{',
    '[]',
    '{}',
    '{"models":[]}',
    '{"models":[{}]}',
    '{"models":[{"slug":"x"},{"slug":"x"}]}',
    '{"models":[{"slug":"x","supported_reasoning_levels":"no"}]}',
    '{"models":[{"slug":"x","supported_reasoning_levels":[{}]}]}',
  ])
    assert.throws(() => parseCatalog(bad));
});

test('only selected display fields survive. Mapped catalogs take priority over built-in fallback responses', async () => {
  const { rpc, params } = wire();
  const index = await modelIndex(rpc, [a, { provider: 'b', path: a.path }, b]);
  assert.deepEqual(
    params('model/list').map((p) => p.modelProvider),
    ['gateway', 'openai'],
  );
  assert.deepEqual(
    index.groups.slice(0, 3).map((g) => g.provider),
    ['a', 'a', 'b'],
  );
  assert.deepEqual(
    index.groups.find((g) => g.provider === 'gateway')?.models.map((m) => m.model),
    ['gpt-2'],
  );
  assert.equal(findModel(index, selected)?.model, 'same');
  assert.equal(findModel(index)?.model, 'gpt-2');
  assert(!JSON.stringify(index).includes('private'));
  assert.equal(findModel({ ...index, defaultProvider: 'a', defaultModel: 'same' }), undefined);
  assert.equal(
    findModel({ ...index, defaultProvider: 'b', defaultModel: 'same' })?.displayName,
    'Shared',
  );
  const other = await modelIndex(rpc, [a]);
  assert.equal(other.groups.find((g) => g.provider === 'b')?.models.length, 0);
  assert(other.groups.find((g) => g.provider === 'b')?.error);
});

test('native model pagination is provider scoped and a repeated cursor fails closed', async () => {
  const { rpc, params } = wire((method, p) =>
    method === 'model/list'
      ? p.cursor
        ? { data: [native('second')] }
        : { data: [native('first'), { ...native('hidden'), hidden: true }], nextCursor: 'next' }
      : undefined,
  );
  assert.deepEqual(
    (await providerModels(rpc, 'a')).map((m) => m.model),
    ['first', 'second'],
  );
  assert.deepEqual(
    params('model/list').map((p) => [p.modelProvider, p.cursor]),
    [
      ['a', undefined],
      ['a', 'next'],
    ],
  );
  await assert.rejects(
    providerModels(wire(() => ({ data: [], nextCursor: 'same' })).rpc, 'a'),
    /分页/,
  );
});

test('missing, oversized and unreadable files stay isolated, with no file read after a failing size check', async () => {
  const { rpc, params } = wire((method, p) => {
    if (method === 'fs/getMetadata' && p.path === '/missing') throw new RpcError(-1, 'os error 2');
    if (method === 'fs/getMetadata' && p.path === '/huge')
      return { isFile: true, sizeBytes: 8 * 1024 * 1024 + 1 };
    if (method === 'fs/readFile' && p.path === '/denied')
      throw new RpcError(-1, 'Permission denied');
  });
  const index = await modelIndex(
    rpc,
    ['/huge', '/missing', '/denied', a.path].map((path) => ({ provider: 'a', path })),
  );
  assert.deepEqual(
    params('fs/readFile').map((p) => p.path),
    ['/denied', a.path],
  );
  assert.deepEqual(
    index.groups.slice(0, 3).map((g) => g.error),
    ['目录超过 8 MB。', '找不到文件。', '没有读取权限。'],
  );
  assert.equal(findModel(index, selected)?.model, 'same');
});

test('follow remote resolves a mapped provider by ID. Ambiguity and missing bindings never select another catalog', async () => {
  const { rpc } = wire((m) =>
    m === 'config/read' ? { config: { model: 'same', model_provider: 'a' } } : undefined,
  );
  const profile = { ...host, models: { catalogs: [a] } };
  const catalogs = new HostModels(profile);
  assert.deepEqual(await catalogs.launch(rpc, { effort: 'low' }), { ...selected, effort: 'low' });
  assert.equal((await catalogs.launch(rpc, { model: selected })).effort, 'max');
  profile.models.catalogs.push(b);
  await assert.rejects(catalogs.launch(rpc, {}), /多个目录/);
  const history = { id: 'cold', modelProvider: 'a', model: 'same', reasoningEffort: 'low' };
  await assert.rejects(catalogs.history(rpc, history), /多个目录/);
  assert.equal((await catalogs.history(rpc, history, b.path)).path, b.path);
  await catalogs.remember(history.id, b);
  assert.equal((await catalogs.history(rpc, history)).path, b.path);
  await assert.rejects(catalogs.history(rpc, history, a.path), /原目录/);
  profile.models.catalogs.pop();
  await assert.rejects(catalogs.history(rpc, history), /已移除/);
  assert.deepEqual(
    await new HostModels({ ...host, models: undefined }).launch(wire(() => assert.fail()).rpc, {}),
    {},
  );
});

test('cold resume only merges the historical path into quick release. A loaded thread reconnects without model configuration', async (t) => {
  for (const status of ['notLoaded', 'idle']) {
    const thread = {
      id: 'saved',
      modelProvider: 'a',
      model: 'same',
      reasoningEffort: 'max',
      status: { type: status },
    };
    const { rpc, params } = wire((m) =>
      m === 'thread/read' || m === 'thread/resume' ? { thread } : undefined,
    );
    const catalogs = new HostModels(host);
    await catalogs.remember('saved', b);
    const chat = new Chat(rpc, () => 'message', { thread, catalogs });
    t.after(() => chat.dispose());
    assert(await chat.send('continue'), chat.snapshot().error);
    const cold = status === 'notLoaded';
    assert.deepEqual(params('thread/resume'), [
      {
        threadId: 'saved',
        excludeTurns: true,
        ...(cold ? { config: { ...quickRelease, model_catalog_json: b.path } } : {}),
      },
    ]);
    assert.deepEqual(params('fs/readFile'), cold ? [{ path: b.path }] : []);
    assert.deepEqual(params('model/list'), []);
    assert.equal(params('turn/start').length, 1);
    for (const key of ['model', 'effort', 'modelProvider', 'sandboxPolicy', 'approvalPolicy'])
      assert(!(key in params('turn/start')[0]!));
  }
});

test('incorrect provider, model or sandbox on create never receives the draft or triggers a silent retry', async (t) => {
  const thread = { id: 'created', modelProvider: 'a', model: 'same' };
  for (const mismatch of [
    { thread: { ...thread, model: 'swapped' } },
    { modelProvider: 'gateway' },
    { model: 'different' },
    { thread: { ...thread, modelProvider: 'gateway' } },
    { sandbox: { type: 'dangerFullAccess' } },
  ]) {
    const { rpc, params } = wire((m) =>
      m === 'thread/start'
        ? { thread, modelProvider: 'a', model: 'same', sandbox: { type: 'readOnly' }, ...mismatch }
        : undefined,
    );
    const chat = new Chat(rpc, () => 'message', {
      catalogs: new HostModels(host),
      choice: { model: selected },
      permission: 'read',
      draft: 'preserve',
    });
    t.after(() => chat.dispose());
    assert(!(await chat.send('preserve')));
    assert.equal(chat.snapshot().draft, 'preserve');
    assert.match(chat.snapshot().error ?? '', /未发送/);
    assert.equal(params('thread/start').length, 1);
    assert.deepEqual(params('thread/unsubscribe'), [{ threadId: thread.id }]);
    assert.deepEqual(params('turn/start'), []);
  }
  assert.throws(() => checkModel(selected, { thread: { id: 'empty' } }));
});
