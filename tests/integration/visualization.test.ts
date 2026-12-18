import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Chat } from '../../src/core/chat';
import { login } from '../../src/core/hosts';
import { readThread } from '../../src/core/history';
import { markdownParts } from '../../src/core/media';
import { Client } from '../../src/core/rpc';
import {
  automaticRoot,
  loadVisualization,
  NeedsConfirmation,
  visualStart,
  visualEnd,
} from '../../src/core/visualization';
import { fixture, pipe, until } from './fixture';

test('stream and re-open project and per-thread charts over real SSH without joining the idle thread', async (t) => {
  const chunks: string[] = [];
  const world = await fixture({ text: chunks, delayMs: 90 });
  t.after(world.close);
  const connect = () =>
    new Client(pipe(login(world.host, { kind: 'password', value: world.password })));
  const writer = connect(),
    reader = connect();
  t.after(() => {
    reader.close();
    writer.close();
  });
  const cwd = world.host.cwd!;
  const ready = await reader.open();
  assert(ready.status === 'ready' && ready.info.codexHome);
  const home = ready.info.codexHome;
  assert.equal(home, dirname(cwd));
  assert.equal((await writer.open()).status, 'ready');
  const chat = new Chat(writer, randomUUID, { cwd });
  t.after(() => chat.dispose());
  writer.onNotice = (e) => chat.notice(e);
  const path = cwd + '/plot.html';
  const html =
    '<button>第 76 拍</button><script>window.openai?.setWidgetState({modelContent:{cycle:76}})</script>';
  const ref = (path: string) => visualStart + JSON.stringify({ path }) + visualEnd;
  const marker = ref(path);
  writeFileSync(path, html);
  chunks.push(
    '图表如下。\n\n',
    marker.slice(0, 4),
    marker.slice(4, -3),
    marker.slice(-3),
    '\n\n拖动滑块。',
  );
  assert(await chat.send('演示时序图'), chat.snapshot().error);
  const id = chat.id!;
  const latest = () => chat.snapshot().rows.findLast((r) => r.kind === 'assistant');
  await until(() => !!latest()?.live && !!latest()?.text.includes(visualStart), 'partial chart');
  assert.deepEqual(markdownParts(latest()!.text, cwd, { live: true })[0], {
    text: '图表如下。\n\n',
  });
  await until(() => !chat.snapshot().running && !chat.snapshot().joined, 'idle after first chart');
  assert.equal(latest()?.text, chunks.join(''));

  const dated = home + '/visualizations/2024/03/09/' + id;
  mkdirSync(dated, { recursive: true });
  const stored = dated + '/sample.html';
  writeFileSync(stored, html);
  chunks.splice(0, chunks.length, ref(stored));
  assert(await chat.send('图表保存在当前会话目录里。'), chat.snapshot().error);
  await until(() => !chat.snapshot().running && !chat.snapshot().joined, 'idle after second chart');
  const thread = await readThread(reader, id);
  const history = new Chat(reader, randomUUID, { thread });
  t.after(() => history.dispose());
  await history.refresh();
  const charts = history
    .snapshot()
    .rows.filter((r) => r.kind === 'assistant')
    .flatMap((r) => markdownParts(r.text, thread.cwd, { live: false }))
    .flatMap((p) => ('visual' in p ? [p.visual.path] : []));
  assert.deepEqual(charts, [path, stored]);
  for (const file of charts) {
    const root = automaticRoot(file, thread.cwd, home, id);
    assert(root);
    const source = await loadVisualization(reader, file, root);
    assert.equal(source.html, html);
  }
  const link = cwd + '/link.html';
  symlinkSync(stored, link);
  await assert.rejects(loadVisualization(reader, link, cwd), NeedsConfirmation);
  assert.equal(history.snapshot().joined, false);
  assert.equal(world.requests.length, 2);
});
