import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { answers, questions } from '../../src/core/approvals';
import { obj, type Thread } from '../../src/core/history';
import { fixture, until } from './fixture';
import { connected } from './client';

async function pair(t: TestContext, options: Parameters<typeof fixture>[0]) {
  const w = await fixture(options);
  t.after(w.close);
  const [desktop, phone] = await Promise.all([connected(t, w), connected(t, w)]);
  desktop.select();
  const main = desktop.snapshot().main!;
  function select(thread: Thread) {
    phone.select(thread);
    return phone.snapshot().main!;
  }
  return { w, desktop, phone, main, select };
}

const plan = (n: number) => [
  '<proposed_plan>\n',
  '# 验收方案 ' + n + '\n\n',
  '1. 检查数据。\n',
  '2. 验证交接。\n',
  '</proposed_plan>',
];

test('a late subscriber answers multiple plan questions, follows up, then explicitly implements without consuming a draft', async (t) => {
  const { w, main, select } = await pair(t, {
    askAt: 1,
    text: (n) => (n < 4 ? plan(n) : ['开始执行。']),
  });
  main.togglePlan();
  assert(await main.send('先问问题。'));
  await until(() => main.snapshot().requests.length === 1, 'desktop prompt');
  const mobile = select(main.snapshot().thread!);
  await until(() => mobile.snapshot().requests.length === 1, 'replayed prompt');
  const prompt = mobile.snapshot().requests[0]!;
  assert.equal(prompt.params.isBlocking, true);
  assert.deepEqual(
    questions(prompt).map((q) => [q.id, q.allowOther]),
    [
      ['priority', true],
      ['device', true],
    ],
  );
  mobile.setDraft('不要把它当成回答');
  mobile.attach({ kind: 'file', name: 'draft.md', path: w.host.cwd + '/draft.md' });
  assert(
    mobile.respond(
      prompt,
      answers(prompt, { priority: '会话 (Recommended)', device: '自己的手机' }),
    ),
  );
  await until(() => !!mobile.snapshot().proposal, 'completed plan card');
  assert.equal(main.snapshot().requests.length, 0);
  assert.equal(w.requests.length, 2);
  assert.match(JSON.stringify(w.requests[1]), /自己的手机/);
  const v1 = mobile.snapshot().proposal!;
  assert.match(v1.text, /验收方案 2/);
  await until(() => !mobile.snapshot().joined, 'auto-release with unresolved plan choice');
  assert.equal(w.requests.length, 2, 'a visible plan never implements itself');
  const choice = { kind: 'feedback', text: '请增加终端测试' } as const;
  assert.deepEqual(
    await Promise.all([mobile.decidePlan(v1, choice), mobile.decidePlan(v1, choice)]),
    [true, undefined],
    mobile.snapshot().error ??
      'Unexpected state: running=' +
        mobile.snapshot().running +
        ' joined=' +
        mobile.snapshot().joined +
        ' busy=' +
        mobile.snapshot().busy +
        ' proposal=' +
        !!mobile.snapshot().proposal,
  );
  await until(() => !!mobile.snapshot().proposal, 'second plan card');
  assert.equal(mobile.snapshot().mode, 'plan');
  const v2 = mobile.snapshot().proposal!;
  assert.match(v2.text, /验收方案 3/);
  assert(!(await mobile.decidePlan(v1, { kind: 'implement' })));
  assert.equal(w.requests.length, 3);
  assert(await mobile.decidePlan(v2, { kind: 'implement' }), mobile.snapshot().error);
  await until(() => !mobile.snapshot().running, 'default turn');
  assert.equal(mobile.snapshot().mode, 'default');
  assert.equal(mobile.snapshot().proposal, undefined);
  assert.equal(mobile.snapshot().draft, '不要把它当成回答');
  assert.equal(mobile.snapshot().attachments.length, 1);
  assert.equal(w.requests.length, 4);
  assert.match(JSON.stringify(w.requests[2]), /请增加终端测试/);
  assert.match(JSON.stringify(w.requests[3]), /请按上面的计划实施/);
  assert.doesNotMatch(JSON.stringify(w.requests), /draft\.md|不要把它当成回答/);
});

test('opening a completed remote proposal is passive and a desktop reply invalidates a stale decision', async (t) => {
  const { w, main, select } = await pair(t, { text: (n) => (n === 1 ? plan(n) : ['正在实施。']) });
  main.togglePlan();
  assert(await main.send('制定计划。'));
  await until(() => !main.snapshot().running && !main.snapshot().joined, 'desktop idle');
  const mobile = select(main.snapshot().thread!);
  await until(() => !mobile.snapshot().loading, 'passive history');
  const p = mobile.snapshot().proposal;
  assert(p, 'recover the final plan from paginated history');
  assert.equal(mobile.snapshot().joined, false);
  assert.equal(w.requests.length, 1);
  assert(await main.decidePlan(main.snapshot().proposal!, { kind: 'implement' }));
  await until(() => !main.snapshot().running, 'implemented elsewhere');
  assert(!(await mobile.decidePlan(p, { kind: 'implement' })));
  assert.equal(w.requests.length, 2);
});

test('asynchronous suggested and free-text answers survive final output, round-trip as one turn, and never leak protocol markup', async (t) => {
  const { main, w, phone, select } = await pair(t, { asyncAskAt: 1, text: ['工作仍在继续。'] });
  main.setModel('gpt-6.3-astra');
  assert(await main.send('询问设备。'));
  await until(() => w.requests.length === 2 && !main.snapshot().running, 'async task complete');
  const thread = main.snapshot().thread!;
  const mobile = select(thread);
  await until(() => !mobile.snapshot().loading, 'async history');
  const batch = mobile.pendingInput;
  assert(batch, 'async question should remain answerable');
  assert.equal(batch.questions[0]?.options.length, 2);
  assert.equal(batch.questions[1]?.options.length, 0);
  assert.equal(mobile.snapshot().requests.length, 0);
  mobile.setDraft('仍未发出的草稿');
  const values = Object.fromEntries(
    batch.questions.map((q, i) => [q.id, i ? '也测试分屏' : 'iPad']),
  );
  assert(await mobile.answerAsync(batch, values), mobile.snapshot().error);
  await until(() => !mobile.snapshot().running, 'reply after completion');
  assert(!(await mobile.answerAsync(batch, values)));
  assert.equal(mobile.snapshot().draft, '仍未发出的草稿');
  assert.equal(w.requests.length, 3);
  assert.match(JSON.stringify(obj(w.requests[2]).input), /send_user_message_question_reply/);
  assert.match(JSON.stringify(obj(w.requests[2]).input), /也测试分屏/);
  phone.leave();
  const reopened = select(thread);
  await until(() => !reopened.snapshot().loading, 'reply history');
  assert(!reopened.pendingInput);
  const text = reopened
    .snapshot()
    .rows.map((r) => r.text)
    .join('\n');
  assert.doesNotMatch(text, /send_user_message_question_reply|questionItemId/);
  assert.match(text, /也测试分屏/);
});

test('an async reply steers a running task instead of starting a competing turn', async (t) => {
  const { main, w, select } = await pair(t, { asyncAskAt: 1, holdAfter: 2, text: ['检查文件中…'] });
  main.setModel('gpt-6.3-astra');
  assert(await main.send('询问设备。'));
  await until(() => !!main.pendingInput && w.requests.length === 2, 'live async questions');
  const mobile = select(main.snapshot().thread!);
  await until(
    () => mobile.snapshot().joined && !!mobile.pendingInput && !!mobile.snapshot().turnId,
    'live questions on phone',
  );
  const batch = mobile.pendingInput!;
  const original = mobile.snapshot().turnId;
  const values = Object.fromEntries(batch.questions.map((q, i) => [q.id, i ? '没有' : 'Android']));
  assert(await mobile.answerAsync(batch, values), mobile.snapshot().error);
  assert.equal(mobile.snapshot().turnId, original);
  assert(!mobile.pendingInput);
  assert(!(await mobile.answerAsync(batch, values)));
  assert.equal(w.requests.length, 2);
  assert(await main.stop());
});

test('a side plan stays scoped to its own thread even when another device answers its prompt', async (t) => {
  const { main, w, desktop, phone, select } = await pair(t, {
    askAt: 2,
    text: (n) => (n === 3 ? plan(n) : ['收到。']),
  });
  assert(await main.send('主会话保持原状'));
  await until(() => !main.snapshot().running, 'main completion');
  const side = desktop.side()!;
  assert(!side.temporary);
  side.togglePlan();
  assert(await side.send('侧聊中制定验收计划'), side.snapshot().error);
  await until(() => side.snapshot().requests.length === 1, 'side prompt');
  const mobileMain = select(main.snapshot().thread!);
  const mobileSide = phone.side('', side.snapshot().thread!)!;
  await until(() => mobileSide.snapshot().requests.length === 1, 'side question replay');
  assert.equal(mobileMain.snapshot().requests.length, 0);
  const stale = mobileSide.snapshot().requests[0]!;
  const request = side.snapshot().requests[0]!;
  assert(
    side.respond(request, answers(request, { priority: '会话 (Recommended)', device: 'iPad' })),
  );
  await until(() => !!mobileSide.snapshot().proposal, 'side plan resolution');
  assert.equal(mobileSide.snapshot().requests.length, 0);
  assert(!mobileSide.respond(stale, answers(stale, { priority: '终端', device: 'Android' })));
  assert(
    await mobileSide.decidePlan(mobileSide.snapshot().proposal!, { kind: 'implement' }),
    mobileSide.snapshot().error,
  );
  await until(() => !mobileSide.snapshot().running, 'side implementation');
  assert.equal(mobileSide.id, side.id);
  assert.equal(mobileSide.snapshot().mode, 'default');
  assert.equal(mobileSide.snapshot().sandbox, 'readOnly');
  assert.equal(w.requests.length, 4);
  assert(!mobileMain.snapshot().proposal);
  assert(!mobileMain.snapshot().joined);
  assert.deepEqual(
    main
      .snapshot()
      .rows.filter((r) => r.kind === 'user')
      .map((r) => r.text),
    ['主会话保持原状'],
  );
  assert.deepEqual(
    mobileMain
      .snapshot()
      .rows.filter((r) => r.kind === 'user')
      .map((r) => r.text),
    ['主会话保持原状'],
  );
});
