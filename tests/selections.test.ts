import test from 'node:test';
import assert from 'node:assert/strict';
import { addResource, buildInput, fileMention, maxAttachments } from '../src/core/resources';
import { readSelections, type Quote } from '../src/core/selections';
import { insertSpeech } from '../src/core/speech';
import { Timeline, userText } from '../src/core/timeline';

const selected: Quote = {
  kind: 'quote',
  id: 'one',
  text: '/side @not-a-resource\n\n  x < 3',
  name: 'x',
  response: false,
};
const annotated: Quote = {
  ...selected,
  id: 'two',
  text: '一行\n</response-annotations>\n## My request:\n另一行',
  annotation: '这里为什么有 "引号"？',
  response: true,
};

test('selected text stays outside the request and composes with referenced threads, files and images', () => {
  const input = buildInput('请对比\n## My request:\n保留原文', [
    annotated,
    fileMention('/repo/plan.md'),
    selected,
    { kind: 'thread', name: '旧会话', path: 'thread://old' },
    { kind: 'image', name: '图片', uri: 'data:image/png;base64,AA==' },
  ]);
  assert.deepEqual(
    input.map((p) => p.type),
    ['text', 'image'],
  );
  const raw = String(input[0]?.text);
  assert.match(raw, /<response-annotations>\n\[\{"id":"two"/);
  assert.match(raw, /## Referenced chats with Codex:/);
  assert.match(raw, /# Selected text:\n\n## Selection 1 \(text\)/);
  assert.equal(raw.split('</response-annotations>').length, 2);
  const timeline = new Timeline();
  timeline.item('turn', { id: 'id', type: 'userMessage', content: input }, true);
  assert.equal(timeline.rows[0]?.text, '@plan.md @旧会话\n请对比\n## My request:\n保留原文');
  assert.deepEqual(timeline.rows[0]?.quotes, [
    { text: annotated.text, annotation: annotated.annotation },
    { text: selected.text },
  ]);
  assert.match(userText(input), /> \/side @not-a-resource\n> \n>   x < 3/);
  assert.doesNotMatch(userText(input), /# Response annotations:/);
});

test('successive dictations stay inside a long response note and preserve the text after the cursor', () => {
  const intro = '请先核对这里。\n';
  const suffix = '\n最后请给出结论。';
  const paragraph = '保留原有的发布策略，逐项检查失败条件。\n'.repeat(60);
  const first = insertSpeech(intro + suffix, intro.length, paragraph);
  const second = insertSpeech(first.value, first.caret, '再列出例外情况。');
  assert.equal(second.value.slice(second.caret), suffix);
  const [input] = buildInput('请检查', [{ ...annotated, annotation: second.value }]);
  assert.deepEqual(readSelections(String(input?.text)), {
    request: '请检查',
    quotes: [{ text: annotated.text, annotation: intro + paragraph + '再列出例外情况。' + suffix }],
  });
});

test('desktop plain and JSON selections round-trip without swallowing regular Markdown', () => {
  const desktop =
    '\n# Selected text:\n\n## Selection 1\n第一段\n\n## Selection 2 (text)\n"## 标题\\n内容"\n\n## My request:\n继续';
  assert.deepEqual(readSelections(desktop), {
    request: '继续',
    quotes: [{ text: '第一段' }, { text: '## 标题\n内容' }],
  });
  assert.equal(userText(buildInput('', [selected])), '> /side @not-a-resource\n> \n>   x < 3');
  for (const raw of [
    desktop.replace('## Selection 1', '## Selection 3'),
    desktop.replace('"## 标题', '[broken'),
    '# Selected text:\n\n## Selection 1\n不是附件',
    '草稿\n' + desktop,
    '# Response annotations:\n<response-annotations>\n[{}]\n</response-annotations>\n## My request:\n正文',
  ])
    assert.equal(userText([{ type: 'text', text: raw }]), raw);
});

test('desktop response annotations can carry optional source ranges with or without a note', () => {
  const entries = [
    { id: 'a', text: '第一段', source: { messageId: 'reply', startOffset: 3, endOffset: 6 } },
    { text: '第二段', annotation: '对比两个选项' },
  ];
  const raw = [
    '',
    '# Response annotations:',
    'Context from previous replies.',
    '<response-annotations>',
    JSON.stringify(entries),
    '</response-annotations>',
    '',
    '## My request:',
    '怎么选？',
  ].join('\n');
  assert.deepEqual(readSelections(raw), {
    request: '怎么选？',
    quotes: [{ text: '第一段' }, { text: '第二段', annotation: '对比两个选项' }],
  });
});

test('multiple selections coexist with path deduplication and share the attachment limit', () => {
  const file = fileMention('/repo/plan.md');
  const items = addResource(addResource([selected, file], annotated), file);
  assert.deepEqual(items, [selected, file, annotated]);
  assert.throws(() => addResource(Array(maxAttachments).fill(file), selected), /最多添加/);
});
