import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { Chat } from '../src/core/chat';
import { RpcError, type Call, type Params } from '../src/core/rpc';

const id = 'shared';
const thread = (type: string) => ({ id, status: { type }, cwd: '/tmp', updatedAt: 1 });
const status = (type: string) => ({
  method: 'thread/status/changed',
  params: { threadId: id, status: { type } },
});
function observer() {
  const calls: { method: string; params: Params }[] = [];
  let allow!: () => void,
    observed = 'active';
  const latch = new Promise<void>((resolve) => {
    allow = resolve;
  });
  const rpc: Call = {
    call: async <T>(method: string, params: Params) => {
      calls.push({ method, params });
      if (method === 'thread/resume') {
        await latch;
        return { thread: thread('active'), model: 'm' } as T;
      }
      if (method === 'thread/read') return { thread: thread(observed) } as T;
      if (method === 'thread/turns/list')
        return {
          data: [{ id: 'turn', status: observed === 'active' ? 'inProgress' : 'completed' }],
        } as T;
      if (method === 'thread/items/list' || method === 'thread/queue/list')
        return { data: [] } as T;
      if (method === 'thread/unsubscribe') return {} as T;
      throw new Error('Unexpected write ' + method);
    },
    reply: () => assert.fail('must never answer automatically'),
    unsupported: () => assert.fail(),
  };
  const chat = new Chat(rpc, () => '', { thread: thread('idle') });
  const count = (method: string) => calls.filter((c) => c.method === method).length;
  return {
    chat,
    rpc,
    calls,
    count,
    allow,
    idle() {
      observed = 'idle';
    },
  };
}

test('a stale background timer cannot detach new work and an idle temporary side is never reopened', async (t) => {
  const { rpc, count } = observer();
  const side = new Chat(rpc, () => '', {
    sideOf: { id: 'parent' },
    started: { thread: { ...thread('idle'), ephemeral: true } },
  });
  t.after(() => side.dispose());
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  side.background(() => first.promise);
  side.resume(rpc);
  side.notice(status('active'));
  side.background(() => second.promise);
  first.resolve();
  await tick();
  assert(side.snapshot().joined && side.snapshot().running);
  side.notice(status('idle'));
  second.resolve();
  await tick();
  assert.equal(count('thread/unsubscribe'), 1);
  side.resume(rpc);
  assert(side.closed);
  assert.equal(count('thread/resume'), 0);
  assert.equal(count('thread/read'), 0);
});

test('duplicate activity pushes acquire one existing live thread without writing settings or sending input', async (t) => {
  const { chat, calls, count, allow } = observer();
  t.after(() => chat.dispose());
  chat.setDraft('keep me');
  chat.notice(status('active'));
  chat.notice(status('active'));
  await tick();
  assert.equal(count('thread/resume'), 1);
  assert.deepEqual(calls.find((c) => c.method === 'thread/resume')?.params, {
    threadId: id,
    excludeTurns: true,
  });
  allow();
  await tick();
  assert(chat.snapshot().joined && chat.snapshot().running);
  assert.equal(chat.snapshot().turnId, 'turn');
  chat.suspend();
  assert.equal(count('thread/unsubscribe'), 1);
  assert.equal(chat.snapshot().draft, 'keep me');
  assert(
    calls.every((c) =>
      [
        'thread/read',
        'thread/queue/list',
        'thread/resume',
        'thread/unsubscribe',
        'thread/items/list',
        'thread/turns/list',
      ].includes(c.method),
    ),
  );
});

test('an idle result on the preflight read never opens a cold session', async (t) => {
  const { chat, idle, count } = observer();
  t.after(() => chat.dispose());
  idle();
  chat.notice(status('active'));
  await tick();
  assert.equal(count('thread/resume'), 0);
  assert(!chat.snapshot().running && !chat.snapshot().joined);
  assert(!chat.snapshot().error);
});

test('a late active resume response cannot resurrect the turn after an idle push', async (t) => {
  const { chat, idle, allow, count } = observer();
  t.after(() => chat.dispose());
  chat.notice(status('active'));
  await tick();
  idle();
  chat.notice(status('idle'));
  allow();
  await tick();
  assert.equal(count('thread/resume'), 1);
  assert.equal(chat.snapshot().thread?.status?.type, 'idle');
  assert(!chat.snapshot().running && !chat.snapshot().turnId);
});

test('late subscriptions are released after the view closes, suspends, or the remote closes the thread', async () => {
  for (const action of ['dispose', 'suspend', 'close'] as const) {
    const { chat, count, idle, allow } = observer();
    chat.notice(status('active'));
    await tick();
    idle();
    if (action === 'close') chat.notice({ method: 'thread/closed', params: { threadId: id } });
    else chat[action]();
    allow();
    await tick();
    assert.equal(count('thread/resume'), 1);
    assert.equal(count('thread/unsubscribe'), 1);
    assert(!chat.snapshot().joined);
    chat.dispose();
  }
});

test(
  'a message typed on the idle boundary waits for the old unsubscribe, then resumes and sends only once',
  { timeout: 5000 },
  async (t) => {
    const methods: string[] = [];
    let finish!: () => void;
    const releasing = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let announce!: () => void;
    const started = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const rpc: Call = {
      call: async <T>(method: string) => {
        methods.push(method);
        if (method === 'thread/unsubscribe') {
          announce();
          await releasing;
          return {} as T;
        }
        if (method === 'thread/read') return { thread: thread('notLoaded') } as T;
        if (method === 'thread/resume') return { thread: thread('idle'), model: 'm' } as T;
        if (method === 'thread/items/list') return { data: [] } as T;
        if (method === 'turn/start') return { turn: { id: 'new', status: 'inProgress' } } as T;
        throw new Error(method);
      },
      reply: () => assert.fail(),
      unsupported: () => assert.fail(),
    };
    const chat = new Chat(rpc, () => 'msg', { started: { thread: thread('active'), model: 'm' } });
    t.after(() => {
      finish();
      chat.dispose();
    });
    chat.notice({
      method: 'turn/completed',
      params: {
        threadId: id,
        turn: {
          id: 'previous',
          status: 'completed',
          items: [{ type: 'agentMessage', id: 'done', text: '完成' }],
        },
      },
    });
    await started;
    const accepted = chat.send('再讨论一轮');
    await tick();
    assert.deepEqual(methods, ['thread/unsubscribe']);
    chat.notice({ method: 'thread/closed', params: { threadId: id } });
    finish();
    assert(await accepted, chat.snapshot().error);
    assert.deepEqual(methods, [
      'thread/unsubscribe',
      'thread/read',
      'thread/resume',
      'thread/items/list',
      'turn/start',
    ]);
    assert.equal(chat.snapshot().turnId, 'new');
  },
);

test('only a rejected resume during unload can retry, never an uncertain start or an unrelated error', async () => {
  for (const phase of ['unload', 'rejected', 'unknown']) {
    let resumes = 0,
      starts = 0,
      reads = 0;
    const rpc: Call = {
      call: async <T>(method: string) => {
        if (method === 'thread/read') {
          reads++;
          return { thread: thread('notLoaded') } as T;
        }
        if (method === 'thread/resume') {
          resumes++;
          if (phase === 'rejected') throw new RpcError(-32000, 'unavailable');
          if (phase === 'unload' && resumes === 1)
            throw new RpcError(
              -32000,
              'thread shared is closing; retry thread/resume after the thread is closed',
            );
          return { thread: thread('idle'), model: 'm' } as T;
        }
        if (method === 'thread/items/list') return { data: [] } as T;
        if (method === 'turn/start') {
          starts++;
          if (phase === 'unknown')
            throw new RpcError(
              -32000,
              'thread shared is closing; retry thread/resume after the thread is closed',
            );
          return { turn: { id: 'running', status: 'inProgress' } } as T;
        }
        if (method === 'thread/unsubscribe') return {} as T;
        throw new Error(method);
      },
      reply: () => assert.fail(),
      unsupported: () => assert.fail(),
    };
    const chat = new Chat(rpc, () => 'input', { thread: thread('idle') });
    const sent = await chat.send('一次');
    chat.dispose();
    assert.equal(sent, phase === 'unload' ? true : undefined);
    assert.equal(resumes, phase === 'unload' ? 2 : 1);
    assert.equal(reads, resumes);
    assert.equal(starts, phase === 'rejected' ? 0 : 1);
  }
});
