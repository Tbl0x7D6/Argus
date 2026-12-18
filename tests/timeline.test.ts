import test from 'node:test';
import assert from 'node:assert/strict';
import { Timeline, userText } from '../src/core/timeline';
import { history } from '../src/core/history';
import { RpcError, type Call, type Params } from '../src/core/rpc';

const assistant = (id: string, text: string) => ({ id, text, type: 'agentMessage' });
const event = (delta: string, itemId = 'a') => ({
  method: 'item/agentMessage/delta',
  params: { turnId: '1', itemId, delta },
});

test('streamed output batches bursts, final snapshots supersede deltas, and late duplicates cannot alter history', () => {
  const t = new Timeline();
  t.item('1', assistant('a', ''), false);
  const first = t.rows;
  for (let i = 0; i < 2000; i++) t.delta(event('你'));
  assert.equal(t.rows, first);
  assert(t.flush());
  const batch = t.rows;
  assert.equal(batch[0]?.text.length, 2000);
  assert.equal(first[0]?.text, '');
  assert.equal(batch[0]?.live, true);
  t.delta(event('好'));
  t.finish({ id: '1', status: 'completed', items: [assistant('a', '你好！')] });
  assert.equal(t.rows.length, 1);
  assert.equal(t.rows[0]?.text, '你好！');
  assert.equal(t.rows[0]?.live, false);
  assert(!t.delta(event('late')));
  t.item('1', assistant('a', 'repeated start'), false);
  assert.equal(t.rows[0]?.text, '你好！');
  assert.equal(batch[0]?.text.length, 2000);
});

test('paging deduplicates overlapping rows by both turn and item without mutating a published snapshot', () => {
  const t = new Timeline();
  const row = (turnId: string) => ({ turnId, item: assistant('same', turnId) });
  t.load([row('2'), row('3')], 'replace');
  const prior = t.rows;
  t.load([row('1'), row('1'), row('2')], 'prepend');
  t.load([row('3'), row('4')], 'merge');
  assert.deepEqual(
    t.rows.map((r) => r.text),
    ['1', '2', '3', '4'],
  );
  assert.equal(prior.length, 2);
  t.finish({ id: '4', status: 'interrupted' });
  t.finish({ id: '4', status: 'interrupted' });
  assert.equal(t.rows.filter((r) => r.kind === 'note').length, 1);
});

test('only published reasoning summaries are visible and tool output is bounded', () => {
  const t = new Timeline();
  t.item('a', { type: 'reasoning', id: 'r', content: ['private'], summary: ['简要进度'] }, true);
  t.item('a', { type: 'reasoning', id: 'r2', content: ['private'] }, true);
  assert(
    !t.delta({
      method: 'item/reasoning/textDelta',
      params: { turnId: 'a', itemId: 'r', delta: 'private' },
    }),
  );
  assert(
    !t.delta({ method: 'constructor', params: { turnId: 'a', itemId: 'r', delta: 'private' } }),
  );
  t.item('a', { id: 'constructor', type: 'toString' }, true);
  t.item(
    'a',
    {
      id: 'cmd',
      type: 'commandExecution',
      command: 'npm test',
      aggregatedOutput: 'x'.repeat(100000) + 'END',
    },
    true,
  );
  assert(!JSON.stringify(t.rows).includes('private'));
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[0]?.text, '简要进度');
  assert(t.rows[1]!.text.length < 48000);
  assert.match(t.rows[1]!.text, /END$/);
  assert.equal(
    userText([
      { type: 'text', text: 'abc' },
      { type: 'localImage', path: '/local' },
    ]),
    'abc\n〔图片〕',
  );
});

test('item history falls back on an older paged service without ever requesting a subscription', async () => {
  const calls: string[] = [];
  const rpc: Call = {
    async call<T>(method: string, params: Params) {
      calls.push(method);
      if (method === 'thread/items/list') throw new RpcError(-32602, 'invalid params');
      assert.equal(method, 'thread/turns/list');
      assert.equal(params.limit, 5);
      return {
        data: [
          { id: 'b', items: [assistant('2', 'b')] },
          { id: 'a', items: [assistant('1', 'a')] },
        ],
        nextCursor: 'older',
      } as T;
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  const page = await history(rpc, 'parent');
  assert.deepEqual(
    page.entries.map((e) => e.turnId),
    ['a', 'b'],
  );
  assert.deepEqual(page.older, { cursor: 'older', mode: 'turns' });
  await history(rpc, 'parent', page.older);
  assert.deepEqual(calls, [
    'thread/items/list',
    'thread/items/list',
    'thread/turns/list',
    'thread/turns/list',
  ]);
});

test('history retains a contiguous prefix across refresh, drops rolled back rows, and resets after a full-page gap', () => {
  const timeline = new Timeline();
  const page = (...ids: string[]) =>
    ids.map((turnId) => ({ turnId, item: assistant('one', turnId) }));
  timeline.load(page('1', '2', '3', 'rolled back'), 'replace');
  const original = timeline.rows;
  assert(timeline.reconcile(page('2', '3', '4'), true));
  assert.deepEqual(
    timeline.rows.map((r) => r.text),
    ['1', '2', '3', '4'],
  );
  assert.equal(original[3]?.text, 'rolled back');
  assert(!timeline.reconcile(page('20', '21', '22'), true));
  assert.deepEqual(
    timeline.rows.map((r) => r.text),
    ['20', '21', '22'],
  );
  assert(!timeline.reconcile(page('1', '2'), false));
  assert.deepEqual(
    timeline.rows.map((r) => r.text),
    ['1', '2'],
  );
});
