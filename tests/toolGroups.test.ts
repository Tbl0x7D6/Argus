import assert from 'node:assert/strict';
import test from 'node:test';
import { Timeline, type Row } from '../src/core/timeline';
import { displayRows, toggleGroup } from '../src/core/toolGroups';

const call = (i: number, turnId = 't'): Row => ({
  key: turnId + '/' + i,
  kind: 'command',
  turnId,
  label: 'command ' + i,
  text: 'result ' + i,
});
test('long tool runs collapse into a live summary without dropping earlier results or failures', () => {
  const rows = Array.from({ length: 800 }, (_, i) => call(i));
  rows[317]!.live = true;
  rows[571]!.status = 'failed';
  const data = displayRows(rows, new Set(), true);
  assert.equal(data.length, 1);
  const group = data[0]!;
  assert(group.kind === 'toolGroup');
  assert.equal(group.live, true);
  assert.equal(group.label, 'command 317');
  assert.equal(group.count, 800);
  assert.equal(group.failed, 1);
  const keys = toggleGroup(new Set(), group);
  const expanded = displayRows(rows, keys, true);
  assert.deepEqual(expanded.slice(1), rows);
  assert.equal(expanded[1], rows[0]);
  const older = [call(-1), ...rows, call(800)];
  const next = displayRows(older, keys, false);
  assert.equal(next.length, 803);
  const header = next[0]!;
  assert(header.kind === 'toolGroup' && header.expanded);
  assert.equal(header.label, 'command 800');
  assert.equal(displayRows(older, toggleGroup(keys, header), false).length, 1);
});
test('visible replies, images, review markers and turn boundaries are never swallowed by a group', () => {
  const rows: Row[] = [
    call(1),
    { ...call(2), kind: 'thought' },
    { ...call(3), kind: 'changes' },
    { ...call(4), kind: 'commentary' },
    call(5),
    call(6, 'next'),
    {
      ...call(7, 'next'),
      kind: 'tool',
      images: [{ source: { kind: 'remote', path: '/d/chart.png' } }],
    },
    call(8),
    { ...call(9), kind: 'tool', standalone: true },
    call(10),
    { ...call(11), kind: 'assistant' },
  ];
  const shown = displayRows(rows, new Set(), false);
  assert.equal(shown[0]?.kind, 'toolGroup');
  assert(shown[0]?.kind === 'toolGroup' && shown[0].count === 2);
  assert.deepEqual(shown.slice(1), rows.slice(3));
});
test('published command actions and tool outputs are shown in history and live groups', () => {
  const t = new Timeline();
  t.item(
    'a',
    {
      id: 'one',
      type: 'mcpToolCall',
      tool: 'list',
      result: { content: [{ type: 'text', text: 'one item' }] },
    },
    true,
  );
  t.item(
    'a',
    {
      id: 'two',
      type: 'commandExecution',
      command: "/bin/zsh -lc 'cat README.md'",
      commandActions: [{ type: 'read', name: 'README.md' }],
    },
    false,
  );
  const [first] = displayRows(t.rows, new Set(), true);
  assert(first?.kind === 'toolGroup' && first.live);
  assert.equal(first.label, '读取 README.md');
  assert.equal(first.items[0]!.text, 'one item');
  t.item(
    'a',
    {
      ...{ id: 'two', type: 'commandExecution' },
      command: 'cat README.md',
      status: 'completed',
      aggregatedOutput: 'file text',
    },
    true,
  );
  t.item(
    'a',
    {
      id: 'three',
      type: 'dynamicToolCall',
      tool: 'export',
      success: false,
      contentItems: [{ type: 'inputText', text: 'stopped' }],
    },
    true,
  );
  const [last] = displayRows(t.rows, new Set(), false);
  assert(last?.kind === 'toolGroup' && !last.live);
  assert.equal(last.key, first.key);
  assert.equal(last.failed, 1);
  assert.equal(last.items.at(-1)?.text, 'stopped');
});
