import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { allowNavigation, destination } from '../src/core/browser';
import { Chat } from '../src/core/chat';
import {
  absolutePath,
  decodeText,
  fileTarget,
  maxImageBytes,
  parentDirectory,
  readBase64,
  webURL,
} from '../src/core/files';
import {
  itemImages,
  inlineImage,
  loadImage,
  markdownParts,
  resolveSource,
} from '../src/core/media';
import {
  addResource,
  buildInput,
  currentMention,
  displayMessage,
  fileMention,
  imageBytes,
  maxAttachments,
  remoteResources,
  withoutMention,
} from '../src/core/resources';
import { usageFrom, usageDisplay, turnPermission } from '../src/core/permissions';
import { listSides, supportsSavedSides } from '../src/core/history';
import { Timeline } from '../src/core/timeline';
import { availableCommands } from '../src/core/commands';
import type { Call, Params } from '../src/core/rpc';
import { composerLayout } from '../src/ui/chat/composerLayout';

test('resource suggestions fit narrow, landscape and tablet composers', () => {
  const short = composerLayout(340, true, true);
  assert(short.compact && !short.inline);
  assert(short.inputLimit >= 50 && short.inputLimit <= 54);
  assert(short.menuHeight >= 100 && short.menuHeight + 162 <= 340);
  const tablet = composerLayout(850, false, true);
  assert(!tablet.compact && !tablet.inline);
  assert.equal(tablet.menuHeight, 284);
  assert.equal(tablet.inputLimit, 168);
  const landscape = composerLayout(133, true, true);
  assert(landscape.inline);
  assert(landscape.menuHeight >= 46 && landscape.menuHeight < 100);
  assert(landscape.menuHeight + 68 <= 133);
  assert.equal(landscape.inputLimit, 30);
  assert(!composerLayout(133, false, true).inline);
});

function fake(reply: (method: string, p: Params) => unknown): Call {
  return {
    async call<T>(m: string, p: Params) {
      return reply(m, p) as T;
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
}
const png = readFileSync('assets/icon.png').toString('base64');
test('a multi-photo selection preserves order and leaves the draft intact if the batch exceeds a limit', () => {
  const chat = new Chat(
    fake(() => assert.fail()),
    () => 'draft',
    { draft: '对比一下' },
  );
  const photo = (name: string, bytes: number) => ({
    kind: 'image' as const,
    name,
    uri: 'data:image/png;base64,' + Buffer.alloc(bytes).toString('base64'),
  });
  const first = photo('first', 1);
  const second = photo('second', maxImageBytes - 1);
  assert.equal(imageBytes(first.uri), 1);
  assert.equal(imageBytes(second.uri), maxImageBytes - 1);
  chat.attach(first, second);
  assert.deepEqual(
    chat.snapshot().attachments.map((item) => item.name),
    ['first', 'second'],
  );
  chat.removeAttachment(1);
  assert.throws(() => chat.attach(first, second), /8 MB/);
  assert.deepEqual(chat.snapshot().attachments, [first]);
  for (let i = 0; i < maxAttachments - 2; i++) chat.attach(fileMention('/project/' + i));
  const before = chat.snapshot().attachments;
  assert.throws(() => chat.attach(first, first), /12/);
  assert.equal(chat.snapshot().attachments, before);
  assert.equal(chat.snapshot().draft, '对比一下');
});
test('context uses the most recent model window and never fabricates a percentage', () => {
  const usage = usageFrom({
    total: { totalTokens: 9934 },
    last: { totalTokens: 284 },
    modelContextWindow: 500,
  });
  assert.equal(usageDisplay(usage!).label, '57%');
  assert.equal(usageDisplay({ tokens: 2, window: 12000 }).label, '<1%');
  assert.equal(usageDisplay({ tokens: 0, window: 100 }).label, '0%');
  assert.equal(usageDisplay({ tokens: 4000, window: 3999 }).ratio, 1);
  assert.equal(usageDisplay({ tokens: 88 }).ratio, undefined);
  assert.equal(usageFrom({ last: { totalTokens: -1 } }), undefined);
  assert.equal(usageFrom({ last: { totalTokens: 0 } })?.tokens, 0);
});
test('permissions and slash commands apply to both main and saved side chats', () => {
  assert.deepEqual(turnPermission(), {});
  assert.deepEqual(turnPermission('full'), {
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'dangerFullAccess' },
  });
  for (const side of [false, true]) {
    const names = availableCommands(side, true, false).map((c) => c[0]);
    for (const name of [
      'permissions',
      'files',
      'browser',
      'image',
      'mention',
      'archive',
      'rename',
      'compact',
    ] as const)
      assert(names.includes(name));
  }
  assert(!availableCommands(true, true, false, true).some((c) => c[0] === 'archive'));
  assert(!availableCommands(false, false, false).some((c) => c[0] === 'archive'));
});
test('older servers and unverified list rows cannot turn ordinary chats into attached side chats', async () => {
  const parent = { id: 'a', attachedToThreadId: null, historyMode: 'paginated' as const };
  assert.equal(supportsSavedSides({ id: 'a' }), false);
  assert.equal(supportsSavedSides({ ...parent, historyMode: 'legacy' }), false);
  const rpc = fake(() => ({
    data: [{ id: 'x' }, { id: 'z', attachedToThreadId: 'b' }, { id: 'c', attachedToThreadId: 'a' }],
  }));
  assert.deepEqual(
    (await listSides(rpc, parent)).data.map((t) => t.id),
    ['c'],
  );
});
test('cursor-aware mentions do not capture mail, escape characters, completed words or inline code', () => {
  const text = '请检查 @src 后面的内容';
  const token = currentMention(text, 8)!;
  assert.equal(token.query, 'src');
  assert.equal(withoutMention(text, token), '请检查  后面的内容');
  assert.equal(currentMention('请看@文件')?.query, '文件');
  for (const ignore of [
    'name@host',
    '@@',
    'use @foo ',
    String.fromCharCode(96) + '@src',
    '邮件 user.name@co.test',
  ])
    assert.equal(currentMention(ignore), undefined);
});
test('references preserve host paths, thread IDs, selected skill and plugin bindings without duplicate visible labels', () => {
  const file = fileMention('/repo/design (1).jpg');
  const input = buildInput('请核对', [
    file,
    { kind: 'thread', name: '移动端', path: 'thread://task-23' },
    { kind: 'skill', name: 'ui', path: '/repo/SKILL.md' },
    { kind: 'plugin', name: 'drive', path: 'plugin://drive@example' },
    { kind: 'app', name: 'docs', path: 'app://docs' },
  ]);
  assert.equal(input.length, 4);
  const text = String(input[0]?.text);
  assert(text.includes('/repo/design%20%281%29.jpg'));
  assert(text.includes('{"threadId":"task-23"}'));
  assert.deepEqual(
    input.map((i) => i.type),
    ['text', 'skill', 'mention', 'mention'],
  );
  assert.equal(displayMessage(text), '@design (1).jpg @移动端 $ui @drive @docs\n请核对');
  assert.equal(addResource([file], file).length, 1);
  assert.deepEqual(buildInput('测试', []), [{ type: 'text', text: '测试', text_elements: [] }]);
});
test('mention discovery hides disabled or inaccessible sources and retains the remote skill path', async () => {
  const rpc = fake((method) =>
    method === 'plugin/installed'
      ? {
          marketplaces: [
            {
              plugins: [
                { name: 'docs', installed: true, enabled: true, id: 'docs@test' },
                { name: 'other', id: 'other@test', enabled: false },
              ],
            },
          ],
        }
      : method === 'app/list'
        ? {
            data: [
              { id: 'one', name: 'one', isAccessible: true, isEnabled: true },
              { id: 'two', name: 'two', isAccessible: false },
            ],
          }
        : { data: [{ skills: [{ name: 'code', path: '/srv/code/SKILL.md', enabled: true }] }] },
  );
  assert.deepEqual(
    (await remoteResources(rpc, 'app')).map((a) => a.path),
    ['app://one'],
  );
  assert.deepEqual(
    (await remoteResources(rpc, 'plugin')).map((a) => a.path),
    ['plugin://docs@test'],
  );
  assert.equal((await remoteResources(rpc, 'skill'))[0]?.path, '/srv/code/SKILL.md');
});
test('markdown displays file and URL images and leaves examples inside inline and fenced code alone', () => {
  const tick = String.fromCharCode(96),
    fence = tick.repeat(3);
  const source = [
    'ok',
    '![项目](./photo.png)',
    '![异地](https://example.org/x.jpeg)',
    tick + '![inline](code.png)' + tick,
    fence + 'markdown',
    '![sample](hidden.png)',
    fence,
    '![图片][id]',
    '[id]: <img file.jpg>',
  ].join('\n');
  const rendered = markdownParts(source, '/repo').flatMap((i) =>
    'image' in i ? [i.image.source] : [],
  );
  assert.deepEqual(
    rendered.map((i) => i.kind),
    ['remote', 'web', 'remote'],
  );
  assert.deepEqual(rendered[2], { kind: 'remote', path: '/repo/img file.jpg', explicit: false });
  assert.deepEqual(resolveSource('../outside.jpg', '/repo'), {
    kind: 'remote',
    path: '/outside.jpg',
    explicit: true,
  });
  assert.equal(resolveSource('javascript:alert(1)', '/repo').kind, 'missing');
  assert.equal(resolveSource('data:image/svg+xml;base64,PHN2Zz4=', '/repo').kind, 'missing');
});
test('image previews handle generated, tool, direct and lazy data, keeping deferred images scoped to their original thread', async () => {
  const uri = inlineImage(png);
  assert.equal(inlineImage(uri), uri);
  assert.throws(() => inlineImage('data:image/png;base64,garbage'));
  for (const item of [
    { type: 'imageGeneration', result: png },
    { type: 'mcpToolCall', result: { content: [{ type: 'image', data: png }] } },
    { type: 'userMessage', content: [{ type: 'image', url: uri }] },
  ])
    assert.equal(itemImages(item)[0]?.source.kind, 'inline');
  const tl = new Timeline(),
    ref = { turnId: 't', itemId: 'u', index: 1, sourceKey: 'uuid/0' };
  tl.item(
    't',
    {
      id: 'u',
      type: 'userMessage',
      content: [
        { type: 'text', text: '看图' },
        { type: 'image', imageRef: ref },
      ],
    },
    true,
  );
  const image = tl.rows[0]?.images?.[0]!.source;
  assert(image);
  assert.equal(tl.rows[0]?.text, '看图');
  const rpc = fake((method, p) => {
    assert.equal(method, 'thread/images/read');
    assert.deepEqual(p, { threadId: 'chat', ...ref });
    return { result: png };
  });
  assert.equal(await loadImage(rpc, 'chat', image), uri);
});
test('remote files resolve paths without a shell, skip oversized or binary files and accept UTF-8', async () => {
  assert.equal(absolutePath('a/./b/../c', '/repo'), '/repo/a/c');
  assert.equal(parentDirectory('/'), '/');
  assert.equal(fileTarget('./设计%20稿.png#L3', '/work'), '/work/设计 稿.png');
  assert.equal(fileTarget('file:///repo/foo.ts:5:18'), '/repo/foo.ts');
  for (const link of [
    '//x.example/f',
    'javascript:alert(1)',
    'data:text/plain,foo',
    'file://other/repo/file',
  ])
    assert.equal(fileTarget(link, '/repo'), undefined);
  assert.throws(() => absolutePath('relative'));
  assert.throws(() => decodeText('AAA='));
  assert.equal(decodeText(Buffer.from('简体中文 👍🏼').toString('base64')), '简体中文 👍🏼');
  let reads = 0;
  const rpc = fake((m) => {
    if (m === 'fs/readFile') reads++;
    return { isFile: true, sizeBytes: 1000000 };
  });
  await assert.rejects(() => readBase64(rpc, '/file', 1024), /以内/);
  assert.equal(reads, 0);
});
test('WebView commands accept HTTPS or a user-selected SSH preview, rejecting credential URLs and cross-origin preview navigation', () => {
  assert.equal(destination('example.com').url, 'https://example.com/');
  assert.deepEqual(destination('localhost:5173/test?v=3#name'), {
    kind: 'preview',
    port: 5173,
    path: '/test?v=3#name',
    url: 'http://localhost:5173/test?v=3#name',
  });
  for (const url of [
    'javascript:alert(1)',
    'file:///tmp/index.html',
    'https://user:password@site.example/',
    'data:text/html,foo',
    'https://x\\@example.com',
  ])
    assert.equal(webURL(url), undefined);
  for (const url of [
    'http://example.org',
    'http://localhost:99999',
    'https://localhost:5173',
    'javascript:alert(1)',
  ])
    assert.throws(() => destination(url));
  const origin = 'http://127.0.0.1:37481';
  assert(allowNavigation(origin + '/js', origin));
  assert(!allowNavigation('https://www.example.org', origin));
  assert(!allowNavigation(origin));
  assert(!allowNavigation('file:///etc/hosts'));
});
