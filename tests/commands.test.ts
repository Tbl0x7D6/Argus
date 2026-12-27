import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCommands, commands, matches, parse } from '../src/core/commands';
import { answers, approvalDetails, decision, decisions, questions } from '../src/core/approvals';
import { Chat, type Runtime } from '../src/core/chat';
import { ConnectionError } from '../src/core/transport';
import type { Call, Request } from '../src/core/rpc';

test('slash arguments, aliases of literal text, suggestions and context filters agree', () => {
  assert.deepEqual(parse(' /SIDE  请解释一下\n第二行 '), {
    name: 'side',
    arg: '请解释一下\n第二行',
  });
  assert.equal(parse('//usr/bin/python'), '/usr/bin/python');
  assert.equal(parse('issue /side'), 'issue /side');
  assert.throws(() => parse('/unknown'), /没有这个指令/);
  assert.throws(() => parse('/stop xyz'), /不接受参数/);
  assert.equal(matches('/侧', false, true, false)[0]?.[0], 'side');
  assert.equal(matches('/side ', false, true, false).length, 0);
  for (const [name] of commands) assert.deepEqual(parse('/' + name), { name, arg: '' });
  for (const [side, existing, active] of [
    [false, true, false],
    [true, true, true],
    [false, false, true],
  ] as const) {
    const names = availableCommands(side, existing, active).map(([name]) => name);
    assert.equal(names.includes('stop'), active);
    assert.equal(names.includes('back'), side);
    assert.equal(names.includes('side'), !side && existing);
    assert.equal(names.includes('fork'), !side && existing);
  }
});

test('approval results honor server choices, permissions never widen and structured answers require all values', () => {
  const req: Request = {
    id: 'q',
    method: 'item/commandExecution/requestApproval',
    params: { availableDecisions: ['acceptForSession', 'decline'] },
  };
  assert.deepEqual(decisions(req), ['decline']);
  assert.throws(() => decision(req, 'accept'));
  assert.deepEqual(decision(req, 'decline'), { decision: 'decline' });
  const human = { ...req, params: { kind: 'humanCommand', command: 'pwd', approvalId: 'one-off' } };
  assert.deepEqual(approvalDetails(human), { title: '此命令需要你本人确认', detail: 'pwd' });
  assert.deepEqual(decision(human, 'accept'), { decision: 'accept' });
  assert.deepEqual(decisions(human), ['accept', 'decline', 'cancel']);
  const permissions = { fileSystem: { read: ['/work/project'] } };
  const permissionReq = {
    ...req,
    method: 'item/permissions/requestApproval',
    params: { permissions },
  };
  assert.deepEqual(decision(permissionReq, 'accept'), { permissions, scope: 'turn' });
  assert.deepEqual(decision(permissionReq, 'decline'), { permissions: {}, scope: 'turn' });
  const prompt = {
    ...req,
    method: 'item/tool/requestUserInput',
    params: {
      questions: [
        { id: 'a', question: '哪一个？', isOther: false, options: [{ label: '一' }] },
        { id: 'b', question: '为什么？', isSecret: true },
      ],
    },
  };
  assert.throws(() => decision(prompt, 'accept'));
  assert.equal(questions(prompt)[1]?.secret, true);
  assert.throws(() => answers(prompt, { a: '一' }));
  assert.deepEqual(answers(prompt, { a: '一', b: 'ok' }), {
    answers: { a: { answers: ['一'] }, b: { answers: ['ok'] } },
  });
});

const runtime: Runtime = { thread: { id: 'main', status: { type: 'active' } }, model: 'test' };

test('requests are scoped to a subscribed thread and stale or duplicate clicks never submit twice', () => {
  const sent: unknown[] = [];
  const rpc: Call = {
    call: async <T>() => ({}) as T,
    reply: (id, result) => {
      sent.push({ id, result });
    },
    unsupported: () => assert.fail(),
  };
  const chat = new Chat(rpc, () => '', { started: runtime });
  const req: Request = {
    id: 1,
    method: 'item/fileChange/requestApproval',
    params: { threadId: 'main' },
  };
  assert(!chat.request({ ...req, params: { threadId: 'other' } }));
  assert(!chat.request({ ...req, method: 'other/requestApproval' }));
  assert(chat.request(req));
  assert(chat.request(req));
  assert.equal(chat.snapshot().requests.length, 1);
  chat.notice({ method: 'serverRequest/resolved', params: { threadId: 'main', requestId: 1 } });
  chat.respond(req, { decision: 'accept' });
  assert.equal(sent.length, 0);
  assert(chat.request(req));
  chat.respond(req, { decision: 'decline' });
  chat.respond(req, { decision: 'accept' });
  assert.deepEqual(sent, [{ id: 1, result: { decision: 'decline' } }]);
  chat.suspend();
  assert(!chat.request(req));
  chat.dispose();
});

test('turn IDs are guarded and the client refuses to interrupt when identity is unknown', async () => {
  const calls: string[] = [];
  const rpc: Call = {
    call: async <T>(method: string) => {
      calls.push(method);
      return {} as T;
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  const chat = new Chat(rpc, () => '', { started: runtime });
  assert(!(await chat.stop()));
  assert.deepEqual(calls, []);
  chat.notice({
    method: 'turn/started',
    params: { threadId: 'main', turn: { id: 'expected', status: 'inProgress' } },
  });
  chat.notice({
    method: 'turn/completed',
    params: { threadId: 'main', turn: { id: 'previous', status: 'completed' } },
  });
  assert.equal(chat.snapshot().turnId, 'expected');
  assert(await chat.stop());
  assert.deepEqual(calls, ['turn/interrupt']);
  chat.dispose();
});

test('a response lost during backgrounding preserves the draft and uncertainty after a passive refresh', async () => {
  let reject!: (err: Error) => void;
  const calls: string[] = [];
  const thread = { id: 'chat', status: { type: 'idle' } };
  const rpc: Call = {
    async call<T>(method: string) {
      calls.push(method);
      if (method === 'turn/start')
        return new Promise<T>((_, fail) => {
          reject = fail;
        });
      if (method === 'thread/items/list') return { data: [] } as T;
      return { thread } as T;
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  const chat = new Chat(rpc, () => 'uuid', { started: { thread }, draft: '不能重复' });
  const sending = chat.send(chat.snapshot().draft);
  await new Promise((resolve) => setImmediate(resolve));
  chat.suspend();
  reject(new ConnectionError('disconnected'));
  await sending;
  chat.resume(rpc);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(chat.snapshot().draft, '不能重复');
  assert.match(chat.snapshot().error ?? '', /不会自动重发/);
  assert.equal(calls.filter((m) => m === 'turn/start').length, 1);
  assert(!calls.includes('thread/resume'));
  chat.dispose();
});

test('a server that ignores ephemeral or read-only fork flags cannot receive a side question', async () => {
  for (const [ephemeral, sandbox] of [
    [true, 'workspaceWrite'],
    [false, 'readOnly'],
  ] as const) {
    const methods: string[] = [];
    const rpc: Call = {
      async call<T>(method: string) {
        methods.push(method);
        return { thread: { id: 'child', ephemeral }, sandbox: { type: sandbox } } as T;
      },
      reply: () => assert.fail(),
      unsupported: () => assert.fail(),
    };
    const chat = new Chat(rpc, () => 'id', { sideOf: runtime.thread, draft: '请解释一下' });
    assert(!(await chat.send('请解释一下')));
    assert.deepEqual(methods, ['thread/fork', 'thread/unsubscribe']);
    assert.equal(chat.snapshot().draft, '请解释一下');
    assert.match(chat.snapshot().error ?? '', /问题未发送/);
    chat.dispose();
  }
});
