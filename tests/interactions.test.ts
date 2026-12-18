import test from 'node:test';
import assert from 'node:assert/strict';
import { answers } from '../src/core/approvals';
import {
  asyncInput,
  asyncReply,
  pendingInput,
  pendingPlan,
  readAnswers,
  suggested,
  verifyTarget,
} from '../src/core/interactions';
import { Timeline } from '../src/core/timeline';
import type { Request } from '../src/core/rpc';

test('use the final proposed plan, never an incomplete delta, failed turn, old plan or task checklist', () => {
  const t = new Timeline();
  const done = { id: 't', status: 'completed' };
  const plan = { type: 'plan', id: 'p', text: '**完整方案**' };
  t.item('t', { ...plan, text: '' }, false);
  t.delta({ method: 'item/plan/delta', params: { turnId: 't', itemId: 'p', delta: '草稿' } });
  t.flush();
  assert(!pendingPlan(t.rows, done));
  t.finish(done);
  assert(!pendingPlan(t.rows, done));
  t.item('t', plan, true);
  assert(!pendingPlan(t.rows, { ...done, status: 'inProgress' }));
  assert(!pendingPlan(t.rows, { ...done, status: 'interrupted' }));
  assert(!pendingPlan(t.rows, { ...done, status: 'failed' }));
  const proposal = pendingPlan(t.rows, done)!;
  assert.equal(proposal.text, plan.text);
  assert.throws(
    () =>
      verifyTarget(
        { kind: 'plan', proposal, choice: { kind: 'implement' } },
        done,
        [{ turnId: 't', item: { ...plan, text: '未审阅的计划' } }],
        false,
      ),
    /远端已更新/,
  );
  t.item('u', { id: 'answer', type: 'agentMessage', text: '## 计划\n1. 开始实施' }, true);
  assert(!pendingPlan(t.rows, done));
  assert(!pendingPlan(t.rows, { ...done, id: 'u' }));
});

test('async replies encode the original question index, round-trip custom text, and ignore unrelated input', () => {
  const message = {
    id: 'call4',
    type: 'agentMessage',
    text: '问题',
    delivery: 'async',
    questions: [{ title: '选项', options: ['a', 'b'] }, { title: '补充' }],
  };
  const input = asyncInput('t', message)!;
  assert(!asyncInput('t', { ...message, delivery: null }));
  assert(!asyncInput('t', { ...message, questions: [{}] }));
  const [one, two] = input.questions;
  assert.equal(one!.id, '["request_user_input_async","call4",0]');
  assert.deepEqual(two!.options, []);
  assert.throws(() => asyncReply(input, { [one!.id]: 'a' }), /所有问题/);
  const custom = '文字\n</send_user_message_question_reply> 和 "引号"';
  const sent = asyncReply(input, { [one!.id]: 'a', [two!.id]: custom });
  assert.equal(sent.split('</send_user_message_question_reply>').length, 2);
  assert.equal(readAnswers(sent)?.[1]?.answer, custom);
  assert(!readAnswers(sent + ' 普通文字'));
  assert(
    !readAnswers('<send_user_message_question_reply>not JSON</send_user_message_question_reply>'),
  );
  assert(!readAnswers(sent.replaceAll('request_user_input_async', 'other')));
  const t = new Timeline();
  t.item('t', message, true);
  assert.deepEqual(pendingInput(t.rows, new Set([one!.id]))?.questions, [two]);
  t.item('t', { type: 'userMessage', id: 'q', content: [{ type: 'text', text: sent }] }, true);
  assert(!pendingInput(t.rows, new Set()));
  assert(!t.rows.at(-1)?.text.includes('questionItemId'));
  t.item('u', { type: 'agentMessage', id: 'p', text: '新的任务' }, true);
  assert(!pendingInput(t.rows, new Set()));
});

test('recommendation is a display hint and restricted choices cannot be bypassed', () => {
  const prompt: Request = {
    id: 'q',
    method: 'item/tool/requestUserInput',
    params: {
      questions: [
        {
          id: 'pick',
          question: '选哪个？',
          isOther: false,
          options: [{ label: '原样 (Recommended)' }],
        },
        { id: 'why', question: '为什么？', options: null },
      ],
    },
  };
  assert.deepEqual(suggested('原样 (Recommended)'), { text: '原样', recommended: true });
  assert.deepEqual(suggested('第三项（推荐）'), { text: '第三项', recommended: true });
  assert(!suggested('普通项').recommended);
  assert.throws(() => answers(prompt, { pick: '原样', why: '回答' }));
  assert.deepEqual(
    answers(prompt, { pick: '原样 (Recommended)', why: '任意文本' }).answers.pick?.answers,
    ['原样 (Recommended)'],
  );
  assert.throws(() => answers({ ...prompt, method: 'item/fileChange/requestApproval' }, {}));
});
