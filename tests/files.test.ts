import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fileTarget,
  fileView,
  isMarkdownName,
  maxImageBytes,
  maxTextBytes,
  parentDirectory,
} from '../src/core/files';
import { exportName, saveName } from '../src/core/download';
import { imageExpired, missingImage } from '../src/core/media';
import type { Call } from '../src/core/rpc';

function reader(size: number | null, base64?: string) {
  const calls: string[] = [];
  const rpc: Call = {
    call: async <T>(method: string) => {
      calls.push(method);
      return (
        method === 'fs/getMetadata' ? { isFile: true, sizeBytes: size } : { dataBase64: base64 }
      ) as T;
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  return { rpc, calls };
}

test('resolve Markdown links against the open document, including parent folders and encoded filenames', () => {
  const parent = parentDirectory('/work/docs/chapter/README.MD');
  assert.equal(parent, '/work/docs/chapter');
  assert.equal(fileTarget('../产品%20说明.MD#标题', parent), '/work/docs/产品 说明.MD');
  assert.equal(fileTarget('file:///var/report.bin:2:3'), '/var/report.bin');
  assert.equal(fileTarget('file://elsewhere/secret', parent), undefined);
  for (const name of ['file.md', 'guide.markdown', 'docs.MD', 'help.MDX', 'guide.mkd'])
    assert(isMarkdownName(name));
  assert(!isMarkdownName('photo.md.png'));
});

test('oversize and unknown-length files offer the original without a preview read', async () => {
  for (const [name, size] of [
    ['/report.bin', maxTextBytes + 1],
    ['/photo.JPEG', maxImageBytes + 1],
    ['/unmeasured.md', null],
  ] as const) {
    const { rpc, calls } = reader(size);
    const view = await fileView(rpc, name);
    assert(view.file);
    assert.match(view.unavailable!, /下载/);
    assert.deepEqual(calls, ['fs/getMetadata']);
  }
  const ok = await fileView(reader(maxImageBytes).rpc, '/a.png');
  assert(ok.file && ok.picture);
  const small = await fileView(reader(3, 'AAEC').rpc, '/report.bin');
  assert(small.file && small.unavailable);
  const doc = '# 说明\n\n[下一章](next.md)';
  const readable = await fileView(
    reader(Buffer.byteLength(doc), Buffer.from(doc).toString('base64')).rpc,
    '/doc.md',
  );
  assert.equal(readable.text, doc);
});

test('only definitive missing images disappear, scoped to one connection', () => {
  for (const error of [
    'No such file or directory (os error 2)',
    'no such file',
    'ENOENT',
    '文件不存在',
    'Image not found',
  ])
    assert(missingImage(new Error(error)));
  for (const error of [
    'os error 20',
    'Permission denied',
    '超时',
    'socket closed',
    'not found: method',
    'file too large',
  ])
    assert(!missingImage(error));
  const left = reader(9).rpc,
    right = reader(9).rpc,
    img = { kind: 'remote' as const, path: '/tmp/过期.png' };
  assert(!imageExpired(left, 'a', img));
  assert(imageExpired(left, 'a', img, true));
  assert(imageExpired(left, 'a', img));
  assert(!imageExpired(right, 'a', img));
  const ref = { kind: 'deferred' as const, ref: { itemId: '1', turnId: '2', index: 0 } };
  assert(imageExpired(left, 'a', ref, true));
  assert(!imageExpired(left, 'b', ref));
});

test('safe export names preserve Unicode and the real extension without directory traversal', () => {
  assert.equal(saveName('../../图 表 %20#1.png'), '图 表 %20#1.png');
  assert.equal(saveName('..'), 'download');
  assert.equal(saveName('a\u202eb:?.txt'), 'a_b__.txt');
  assert.equal(
    exportName({ image: 'data:image/png;base64,iVBORw0KGgo=', name: '原图.jpeg' }),
    '原图.png',
  );
  const long = saveName('长🚲'.repeat(190) + '.tar');
  assert(long.endsWith('.tar') && Buffer.byteLength(long) < 240 && !long.includes('\ufffd'));
});
