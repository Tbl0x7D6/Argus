import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { history, listSides, readThread, type Thread, type Page } from '../../src/core/history';
import { fixture, until } from './fixture';
import { connected, send } from './client';
import { directory, readBase64, maxTextBytes, decodeText } from '../../src/core/files';
import { fileMatches, chatMatches, remoteResources } from '../../src/core/resources';
import { loadImage, inlineImage } from '../../src/core/media';

async function setup(t: TestContext, holdAfter?: number) {
  const world = await fixture({ holdAfter });
  t.after(world.close);
  const connect = () => connected(t, world);
  const ws = await connect();
  ws.select();
  return { world, ws, connect, main: ws.snapshot().main!, rpc: ws.client! };
}
test('selecting text preserves drafts, defers the side fork and round-trips both kinds of quotes', async (t) => {
  const { ws, main, world } = await setup(t);
  await send(main, '初始问题');
  const parent = main.snapshot().thread!;
  main.setDraft('主会话草稿');
  main.attach({ kind: 'file', name: 'a.ts', path: world.host.cwd + '/a.ts' });
  ws.addSelection(main, '  \n', 'side');
  assert.equal(ws.snapshot().side, undefined);
  ws.addSelection(main, '  if (n < 2) return n;', 'response');
  const first = main.snapshot().attachments[1]!;
  assert(first.kind === 'quote');
  main.annotate(first.id, ' 为什么？ ');
  const attachments = main.snapshot().attachments;
  assert.equal(await main.send('主会话草稿', 'queue'), undefined);
  assert.equal(main.snapshot().attachments, attachments);
  assert.equal(main.snapshot().draft, '主会话草稿');

  ws.addSelection(main, '/side @quoted', 'side');
  const unsent = ws.snapshot().side!;
  unsent.setDraft('侧聊草稿');
  ws.closeSide();
  ws.addSelection(main, '另一个片段', 'side');
  const side = ws.snapshot().side!;
  assert.equal(side.id, undefined);
  assert.equal(side.snapshot().draft, '侧聊草稿');
  assert.equal(side.snapshot().attachments.length, 2);
  ws.addSelection(unsent, '过期的回调', 'text');
  ws.addSelection(side, '不能嵌套', 'side');
  assert.equal(side.snapshot().attachments.length, 2);
  assert.equal(world.requests.length, 1);
  side.removeAttachment(1);
  await send(side, side.snapshot().draft);
  assert.equal(side.snapshot().thread?.attachedToThreadId, parent.id);
  assert.match(JSON.stringify(world.requests.at(-1)), /# Selected text:/);
  assert.doesNotMatch(JSON.stringify(world.requests.at(-1)), /另一个片段|主会话草稿/);
  await side.refresh();
  assert.deepEqual(side.snapshot().rows.find((r) => r.kind === 'user')?.quotes, [
    { text: '/side @quoted' },
  ]);
  side.setDraft('正在编辑');
  ws.addSelection(main, '继续侧聊', 'side');
  assert.equal(ws.snapshot().side, side);
  ws.addSelection(side, '侧聊中的回复', 'response');
  assert.equal(side.snapshot().draft, '正在编辑');
  assert.equal(side.snapshot().attachments.length, 2);
  assert.equal(main.snapshot().attachments, attachments);
  ws.closeSide();

  const sent = send(main, main.snapshot().draft);
  ws.addSelection(main, '下一轮', 'text');
  await sent;
  assert.equal(main.snapshot().attachments.length, 1);
  assert.equal(main.snapshot().attachments[0]?.name, '下一轮');
  const raw = JSON.stringify(world.requests.at(-1));
  assert.match(raw, /# Response annotations:/);
  assert.match(raw, /为什么？/);
  assert.doesNotMatch(raw, /下一轮|正在编辑|继续侧聊/);
  ws.returnToList();
  ws.select(parent);
  const reopened = ws.snapshot().main!;
  ws.addSelection(main, '已离开', 'side');
  assert.equal(ws.snapshot().side, undefined);
  await until(() => !reopened.snapshot().loading, 'reload annotated history');
  assert.deepEqual(
    reopened
      .snapshot()
      .rows.filter((row) => row.kind === 'user')
      .at(-1)?.quotes,
    [{ text: '  if (n < 2) return n;', annotation: '为什么？' }],
  );
  assert.equal(reopened.snapshot().attachments[0]?.name, '下一轮');
  assert.equal(world.requests.length, 3);
});

test('attached side chats survive restart, switch independently and support archive, restore and parent archive', async (t) => {
  const { ws, main, rpc, connect } = await setup(t);
  await send(main, '原会话');
  const parent = main.snapshot().thread!;
  const first = ws.side()!;
  await send(first, '第一条侧聊');
  first.setDraft('未发完');
  const second = ws.side()!;
  await send(second, '第二条侧聊');
  ws.closeSide();
  await ws.listSides();
  assert.equal(ws.snapshot().sides.length, 2);
  const one = ws.snapshot().sides.find((s) => s.id === first.id)!;
  assert.equal(one.name, '第一条侧聊');
  const reopened = ws.side('', one)!;
  await until(() => !reopened.snapshot().loading, 'open previous side');
  assert.deepEqual(
    reopened
      .snapshot()
      .rows.filter((r) => r.kind === 'user')
      .map((r) => r.text),
    ['第一条侧聊'],
  );
  assert.equal(reopened.snapshot().draft, '未发完');
  await send(reopened, '再问一轮');
  await until(() => !reopened.snapshot().joined, 'side releases writer');
  // Local unsubscribe and the daemon finishing its unload are distinct events.
  await until(
    async () => !(await rpc.call<Page<string>>('thread/loaded/list', {})).data.includes(one.id),
    'shared service unloads the idle side',
    2500,
  );
  ws.dispose();
  const next = await connect();
  assert.deepEqual(
    next.snapshot().threads.map((t) => t.id),
    [parent.id],
  );
  next.select(next.snapshot().threads[0]!);
  await until(() => next.snapshot().sides.length === 2, 'side chats restored');
  const selected = next.side(
    '',
    next.snapshot().sides.find((s) => s.id === one.id),
  )!;
  await until(() => selected.snapshot().rows.length >= 4, 'restored history');
  assert.equal(selected.snapshot().joined, false);
  assert(!JSON.stringify(await history(next.client!, parent.id)).includes('再问一轮'));
  await next.archive(one);
  assert.equal(next.snapshot().side, undefined);
  assert.deepEqual(
    next.snapshot().sides.map((s) => s.id),
    [second.id],
  );
  await next.listSides(true);
  assert.deepEqual(
    next.snapshot().archivedSides.map((s) => s.id),
    [first.id],
  );
  await next.archive(one, true);
  assert.equal((await listSides(next.client!, parent)).data.length, 2);
  await next.archive(parent);
  assert.equal(next.snapshot().main, undefined);
  await next.list('', true);
  assert.deepEqual(
    next.snapshot().threads.map((t) => t.id),
    [parent.id],
  );
  await next.archive(parent, true);
  await next.list('', false);
  assert.deepEqual(
    next.snapshot().threads.map((t) => t.id),
    [parent.id],
  );
  assert.equal((await listSides(next.client!, parent)).data.length, 2);
});
test('each side and main can select full, workspace and read-only without modifying sibling settings', async (t) => {
  const { main, ws } = await setup(t);
  main.setPermission('full');
  await send(main, 'main');
  assert.equal(main.snapshot().sandbox, 'dangerFullAccess');
  assert.equal(main.snapshot().tokens, 49);
  assert((main.snapshot().window || 0) > 49);
  const side = ws.side()!;
  side.setPermission('workspace');
  await send(side, 'limited');
  assert.equal(side.snapshot().sandbox, 'workspaceWrite');
  side.setPermission('full');
  await send(side, 'elevated');
  assert.equal(side.snapshot().sandbox, 'dangerFullAccess');
  side.setPermission('read');
  await send(side, 'read');
  assert.equal(side.snapshot().sandbox, 'readOnly');
  await until(() => !main.snapshot().joined, 'cold main');
  await send(main, 'check parent');
  assert.equal(main.snapshot().sandbox, 'dangerFullAccess');
  main.setPermission('workspace');
  await send(main, 'workspace');
  assert.equal(main.snapshot().sandbox, 'workspaceWrite');
  assert.equal(side.snapshot().sandbox, 'readOnly');
  const parent = main.snapshot().thread!;
  ws.leave();
  ws.select(parent);
  assert.equal(ws.snapshot().main!.snapshot().tokens, 49);
  assert.equal(ws.snapshot().main!.snapshot().sandbox, 'workspaceWrite');
  assert.equal(ws.snapshot().main!.snapshot().permission, undefined);
});
test('a pending permission survives switching saved chats without a draft and stays local to that chat', async (t) => {
  const { main, ws, connect } = await setup(t);
  await send(main, 'original');
  const parent = main.snapshot().thread!;
  const side = ws.side()!;
  await send(side, 'saved');
  const saved = side.snapshot().thread!;
  side.setPermission('workspace');
  main.setPermission('read');
  ws.leave();
  ws.select(parent);
  const reopened = ws.snapshot().main!;
  assert.equal(reopened.snapshot().permission, 'read');
  assert.equal(ws.side()!.snapshot().permission, undefined);
  const restored = ws.side('', saved)!;
  assert.equal(restored.snapshot().permission, 'workspace');
  await until(() => !restored.snapshot().loading, 'saved side loaded');
  await send(restored, 'resume with selection');
  assert.equal(restored.snapshot().sandbox, 'workspaceWrite');
  assert.equal(restored.snapshot().permission, undefined);
  assert.equal(reopened.snapshot().permission, 'read');
  const other = await connect();
  other.select(parent);
  assert.equal(other.snapshot().main!.snapshot().permission, undefined);
});
test('a stale idle row cannot archive a live turn or switch its permissions', async (t) => {
  const { main, ws, rpc, world, connect } = await setup(t, 1);
  const observer = await connect();
  assert(await main.send('keep running'));
  const id = main.id!;
  await until(
    () => world.requests.length === 1 && main.snapshot().rows.some((r) => r.kind === 'assistant'),
    'model actively streaming',
  );
  const stale: Thread = { id, status: { type: 'idle' } };
  main.setPermission('full');
  assert.equal(main.snapshot().permission, undefined);
  await assert.rejects(() => ws.archive(stale), /仍在运行/);
  await assert.rejects(() => observer.archive(stale), /仍在运行/);
  assert.equal((await readThread(rpc, id)).status?.type, 'active');
  assert(await main.stop());
});
test('remote directory, fuzzy @ lookup, structured references, image send and history read over SSH', async (t) => {
  const { world, ws, main, rpc } = await setup(t);
  const root = world.host.cwd!;
  const png = readFileSync('assets/icon.png');
  writeFileSync(root + '/icon.png', png);
  mkdirSync(root + '/docs');
  writeFileSync(root + '/docs/guide.md', '# 中文说明');
  const entries = await directory(rpc, root);
  assert.equal(entries[0]?.fileName, 'docs');
  assert.equal(
    decodeText(await readBase64(rpc, root + '/docs/guide.md', maxTextBytes)),
    '# 中文说明',
  );
  const [file] = await fileMatches(rpc, root, 'guide', 'search-1');
  assert.equal(file?.path, root + '/docs/guide.md');
  assert.equal(
    await loadImage(rpc, undefined, { kind: 'remote', path: root + '/icon.png' }),
    inlineImage(png.toString('base64')),
  );
  assert(Array.isArray(await remoteResources(rpc, 'skill', root)));
  main.attach(file!);
  const urls = [png, readFileSync('assets/adaptive.png')].map((file) =>
    inlineImage(file.toString('base64')),
  );
  main.attach(...urls.map((uri, i) => ({ kind: 'image' as const, uri, name: '图标' + i })));
  await send(main, '对比这两张图');
  const id = main.id!;
  assert.equal(main.snapshot().attachments.length, 0);
  const body = JSON.stringify(world.requests.at(-1));
  assert.equal(body.match(/"input_image"/g)?.length, 2);
  assert(body.includes(urls[0]!) && body.indexOf(urls[0]!) < body.indexOf(urls[1]!));
  assert(body.includes('guide.md'));
  const original = main.snapshot().thread!;
  ws.leave();
  ws.select(original);
  const restored = ws.snapshot().main!;
  await until(() => !restored.snapshot().loading, 'image history');
  assert.equal(restored.snapshot().joined, false);
  const images = restored.snapshot().rows.find((row) => row.kind === 'user')?.images;
  assert(images && images.length === urls.length);
  // The 0.177 series predates thread/images/read and returns the bytes in history.
  const legacy = /\/0\.177\./.test(ws.snapshot().info?.userAgent ?? '');
  for (const [i, image] of images.entries()) {
    assert.equal(image.source.kind, legacy ? 'inline' : 'deferred');
    const actual = await loadImage(rpc, id, image.source);
    assert(actual === urls[i], 'history should preserve image order and bytes');
  }
  const chats = await chatMatches(rpc, undefined);
  assert(chats.some((t) => t.path === 'thread://' + id));
  assert.deepEqual(await chatMatches(rpc, id), []);
});

test('file browser and chat reuse image bytes over the same SSH workspace across reconnects, with an explicit refresh', async (t) => {
  const { world, ws, rpc, connect } = await setup(t);
  const path = world.host.cwd + '/current.png';
  const source = { kind: 'remote' as const, path };
  const original = readFileSync('assets/icon.png');
  const updated = readFileSync('assets/adaptive.png');
  const first = inlineImage(original.toString('base64'));
  const second = inlineImage(updated.toString('base64'));
  writeFileSync(path, original);
  assert.equal(await loadImage(rpc, 'thread', source), first);
  writeFileSync(path, updated);
  assert.equal(await loadImage(rpc, undefined, source), first);
  ws.suspend();
  ws.foreground();
  await until(
    () => ws.snapshot().status === 'ready' && ws.client !== rpc,
    'image session reconnect',
  );
  assert.equal(await loadImage(ws.client, 'thread', source), first);
  const other = await connect();
  assert.equal(await loadImage(other.client, 'thread', source), second);
  assert.equal(await loadImage(ws.client, 'thread', source, true), second);
  writeFileSync(path, original);
  ws.media.clear();
  assert.equal(await loadImage(ws.client, 'thread', source), first);
});
