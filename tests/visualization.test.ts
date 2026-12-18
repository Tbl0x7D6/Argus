import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { assistantText, markdownParts, type Segment } from '../src/core/media';
import { readBase64 } from '../src/core/files';
import type { Call, Params } from '../src/core/rpc';
import {
  automaticRoot,
  loadVisualization,
  maxVisualBytes,
  NeedsConfirmation,
  parseVisualization,
  visualEnd,
  visualStart,
  widgetState,
} from '../src/core/visualization';
import {
  chartModules,
  visualDocument,
  visualEvent,
  visualNavigation,
} from '../src/core/visualDocument';

const file = '/work/图表/时间轴.html';
const marker = (payload: unknown) => visualStart + JSON.stringify(payload) + visualEnd;
const sample = marker({ path: file, title: '时间轴', mode: 'wide' });
const parts = (text: string, live = false) => markdownParts(text, '/work', { live });
const isChart = (part: Segment) => 'visual' in part;
const home = '/home/dev/.codex';
const dated = home + '/visualizations/2024/03/09/thread-x';

test('each partial streamed marker stays hidden, followed by one chart and ordinary Markdown', () => {
  const header = '**结果**\n\n';
  for (let i = 1; i < sample.length; i++) {
    assert.deepEqual(parts(header + sample.slice(0, i), true), [{ text: header }], 'prefix ' + i);
  }
  const expected = { visual: { path: file, title: '时间轴', wide: true } };
  assert.deepEqual(parts(header + sample, true), [{ text: header }, expected]);
  assert.deepEqual(parts(header + sample + '\n\n结尾。'), [
    { text: header },
    expected,
    { text: '\n\n结尾。' },
  ]);
  assert.deepEqual(parts(sample + sample), [expected, expected]);
  assert.deepEqual(parts('A'.repeat(22125) + marker({ path: dated + '/plot.html' })).at(-1), {
    visual: { path: dated + '/plot.html', title: 'plot.html', wide: false },
  });
});

test('mixed Markdown preserves picture order, strips unused marker syntax on copy, leaves code untouched', () => {
  const code =
    '```md\n' + sample + '\n```\n\n`' + sample + '`\n\n    ' + sample + '\n\n\\' + sample;
  assert.deepEqual(parts(code), [{ text: code }]);
  assert.equal(assistantText(code), code);
  assert.deepEqual(markdownParts(sample, '/work'), [{ text: sample }]);
  const text = '![A](./a.png)\n' + sample + '\n![B][id]\n\n[id]: ./b.png';
  const list = parts(text);
  assert.deepEqual(
    list.map((p) => ('image' in p ? p.image.alt : 'visual' in p ? p.visual.title : p.text)),
    ['A', '时间轴', 'B'],
  );
  assert.equal(assistantText(text), text.replace(sample, '时间轴（' + file + '）'));
  const trick = marker({ path: file, title: '![x](./x.png)' });
  assert.equal(parts(trick).length, 1);
  assert(isChart(parts(trick)[0]!));
  const other = '\ue200cite\ue202ref\ue201';
  assert.equal(assistantText(other), other);
  assert.deepEqual(parts(other), [{ text: other }]);
});

test('invalid markers are inert, recover at the next boundary and keep trailing prose', () => {
  for (const path of [
    null,
    123,
    'relative.html',
    '/bad/a.svg',
    'https://example.org/a.html',
    '//evil/a.html',
    '/work/../a.html',
    '/work/./a.html',
    '/path\\x.html',
    '/work/\u202eabc.html',
    '/work/\nfile.html',
    '/work/a.html?x',
    '/' + 'a'.repeat(4096) + '.html',
  ]) {
    assert.equal(parseVisualization(JSON.stringify({ path })), undefined);
    assert(!parts(marker({ path })).some(isChart));
  }
  for (const raw of ['null', '{}', 'no json', ' '.repeat(8200)])
    assert.equal(parseVisualization(raw), undefined);
  const broken = visualStart + '{"path":"oops';
  assert.equal(parts(broken + sample).filter(isChart).length, 1);
  assert.deepEqual(parts(broken + '\n后面的说明').at(-1), { text: '\n后面的说明' });
  assert.match(assistantText(broken + '\n后面的说明'), /后面的说明$/);
  assert.deepEqual(parts(marker({ path: file, title: '标题\n第二行', mode: 'wide' }))[0], {
    visual: { path: file, wide: true, title: '标题 第二行' },
  });
});

test('automatic paths are confined to a project or this thread’s dated folder on the selected host', () => {
  assert.equal(automaticRoot(file, '/work/'), '/work');
  assert.equal(automaticRoot(file, '/'), undefined);
  assert.equal(automaticRoot('/work-other/chart.html', '/work'), undefined);
  const path = dated + '/more/chart.html';
  assert.equal(automaticRoot(path, '/work', home + '/', 'thread-x'), dated);
  assert.equal(automaticRoot(path, '/home/dev', home, 'thread-y'), undefined);
  assert.equal(automaticRoot(path, '/work', home), undefined);
  assert.equal(automaticRoot(path, '/work', '/other', 'thread-x'), undefined);
  assert.equal(automaticRoot(dated + '/../chart.html', '/work', home, 'thread-x'), undefined);
  assert.equal(automaticRoot(path.replace('03/09', '03/9'), '/work', home, 'thread-x'), undefined);
});

function host(
  data: string | Buffer,
  options: { size?: number | null; link?: string; encoded?: string } = {},
) {
  const calls: string[] = [];
  const rpc: Call = {
    async call<T>(method: string, p: Params) {
      const path = String(p.path);
      calls.push(method + ' ' + path);
      if (method === 'fs/getMetadata') {
        const isFile = path.endsWith('.html');
        return {
          isFile,
          isDirectory: !isFile,
          isSymlink: options.link === path,
          modifiedAtMs: 12,
          sizeBytes: options.size === undefined ? Buffer.byteLength(data) : options.size,
        } as T;
      }
      if (method === 'fs/readFile')
        return { dataBase64: options.encoded ?? Buffer.from(data).toString('base64') } as T;
      return assert.fail(method);
    },
    reply: () => assert.fail(),
    unsupported: () => assert.fail(),
  };
  return { rpc, calls };
}

test('loading follows no unconfirmed links, traversal or paths outside the known host root', async () => {
  const { rpc, calls } = host('<p>交互</p>');
  await assert.rejects(loadVisualization(rpc, file), NeedsConfirmation);
  await assert.rejects(loadVisualization(rpc, file, '/another'), NeedsConfirmation);
  await assert.rejects(loadVisualization(rpc, '/work/../x.html', '/work', true), /绝对路径/);
  assert.deepEqual(calls, []);
  assert.equal((await loadVisualization(rpc, file, '/work')).html, '<p>交互</p>');
  assert.deepEqual(calls, [
    'fs/getMetadata /work',
    'fs/getMetadata /work/图表',
    'fs/getMetadata ' + file,
    'fs/readFile ' + file,
  ]);
  for (const link of ['/work', '/work/图表', file, home + '/visualizations', dated]) {
    const { rpc, calls } = host('ok', { link });
    const root = link.startsWith(home) ? dated : '/work';
    const target = root === dated ? dated + '/fig.html' : file;
    await assert.rejects(loadVisualization(rpc, target, root), NeedsConfirmation);
    assert.equal(calls.at(-1), 'fs/getMetadata ' + link);
    assert.equal((await loadVisualization(rpc, target, root, true)).html, 'ok');
  }
});

test('HTML and base64 limits also cover missing metadata, padding, invalid UTF-8 and changed files', async () => {
  for (const size of [null, -1, NaN, maxVisualBytes + 1]) {
    const { rpc, calls } = host('x', { size });
    await assert.rejects(loadVisualization(rpc, file, '/work'), /大小|1 MB/);
    assert(!calls.some((m) => m.startsWith('fs/readFile')));
  }
  for (const data of ['a', 'ab', 'abc', '图表']) {
    const { rpc } = host(data);
    const size = Buffer.byteLength(data);
    assert.equal(await readBase64(rpc, file, size), Buffer.from(data).toString('base64'));
    await assert.rejects(readBase64(host(data, { size: size - 1 }).rpc, file, size - 1), /以内/);
  }
  assert.equal(
    (await loadVisualization(host('a'.repeat(maxVisualBytes)).rpc, file, '/work')).html.length,
    maxVisualBytes,
  );
  await assert.rejects(loadVisualization(host('ab', { size: 3 }).rpc, file, '/work'), /变化/);
  await assert.rejects(
    loadVisualization(host('ab', { encoded: '--?=' }).rpc, file, '/work'),
    /编码/,
  );
  for (const data of ['   ', Buffer.from([0]), Buffer.from([255, 254, 255])])
    await assert.rejects(loadVisualization(host(data).rpc, file, '/work'), /为空|二进制|UTF-8/);
});

function inner(doc: string) {
  const match = /^  frame\.srcdoc = (.*);$/m.exec(doc);
  assert(match);
  return JSON.parse(match[1]!) as string;
}

test('an opaque inner document contains scripts, requests no native permissions and cannot break the shell', () => {
  const html =
    '<div>标题</div></script><script>window.test=true</script>\u2028<iframe src="https://example.org"></iframe>';
  const state = JSON.stringify({ privateContent: '</script><script>alert(1)</script>' });
  const wrapper = visualDocument(html, true, false, state);
  assert.equal(wrapper.match(/<\/script>/g)?.length, 1);
  assert(wrapper.includes('sandbox="allow-scripts"'));
  assert(!wrapper.includes('allow-same-origin'));
  assert(!wrapper.includes('window.test=true</script>'));
  assert.match(wrapper, /e\.source !== frame\.contentWindow/);
  assert.match(wrapper, /e\.origin !== 'null'/);
  const frame = inner(wrapper);
  assert(frame.includes(html));
  assert(frame.includes('data-theme="dark"'));
  assert(frame.includes('async setWidgetState('));
  assert(frame.includes('html,body{overflow:clip}'));
  assert(
    !inner(visualDocument(html, true, false, state, true)).includes('html,body{overflow:clip}'),
  );
  assert(frame.includes("frame-src 'none'"));
  assert(!frame.includes('https://cdn.jsdelivr.net'));
  assert(!frame.includes('https://persistent.oaistatic.com'));
  for (const doc of [frame, wrapper, inner(visualDocument('<div/>', false, true))]) {
    assert(doc.includes("default-src 'none'"));
    assert(doc.includes("connect-src 'none'"));
    assert(doc.includes("form-action 'none'"));
    assert(doc.includes('no-referrer'));
  }
  assert(inner(visualDocument('<div/>', false, true)).includes('https://cdn.jsdelivr.net'));
  for (const url of [
    'file:///x',
    'https://example.org',
    'tel:1',
    'javascript:alert(1)',
    'data:text/html,',
    'about:blank#other',
  ])
    assert(!visualNavigation(url));
  assert(visualNavigation('about:blank') && visualNavigation('about:srcdoc'));
});

test('Android canvas optimization leaves iOS, WebGL and explicit rendering choices alone', () => {
  const frame = inner(visualDocument('<canvas></canvas>', false, false));
  const bootstrap = /<body><script>([\s\S]+?)<\/script>/.exec(frame)![1]!;
  function setup(userAgent: string) {
    class Canvas {
      getContext(_kind: string, options?: Record<string, boolean>) {
        assert(this instanceof Canvas);
        return options;
      }
    }
    runInNewContext(bootstrap, {
      HTMLCanvasElement: Canvas,
      navigator: { userAgent },
      document: { body: {}, addEventListener() {} },
      window: {},
      addEventListener() {},
      ResizeObserver: class {
        observe() {}
      },
    });
    return new Canvas();
  }
  const android = setup('Android 16');
  const options = { alpha: false };
  const result = android.getContext('2d', options)!;
  assert(result.willReadFrequently && !result.alpha);
  assert.equal(android.getContext('2d')!.willReadFrequently, true);
  assert.equal(android.getContext('webgl', options), options);
  assert.equal(android.getContext('2d', { willReadFrequently: false })!.willReadFrequently, false);
  assert.equal(android.getContext('2d', { desynchronized: true })!.willReadFrequently, undefined);
  assert.equal(setup('iPad').getContext('2d', options), options);
});

test('only pinned OpenAI imports activate the required script paths', () => {
  const base = 'https://persistent.oaistatic.com/plugins/visualize/charts/';
  const src = (url: string) =>
    '<script type="module">import {mountChart} from "' + url + '";</script>';
  const old = src(base + '1.10.3/element.js');
  const scripts = chartModules(old);
  assert.equal(scripts.length, 3);
  assert.equal(scripts[0], base + '1.10.3/element.js');
  assert(scripts[2]!.endsWith('/runtime.js'));
  const policy = inner(visualDocument(old, false, false)).split('<style>')[0]!;
  assert(policy.includes(scripts.join(' ')));
  assert(!policy.includes('cdn.jsdelivr.net'));
  assert.deepEqual(chartModules(src(base + '1.13.7/plot.js')), [base + '1.13.7/plot.js']);
  for (const url of [
    base + '1.10.3/element.js?a=b',
    base + 'other.js',
    'https://unpkg.com/a.js',
    'https://evil.test/' + base + '1.13.7/plot.js',
  ])
    assert.deepEqual(chartModules(src(url)), []);
});

test('widget messages are size limited and local to one connection and chart revision', () => {
  const parse = (x: unknown) => visualEvent(JSON.stringify(x));
  assert.deepEqual(parse({ type: 'height', height: 91.9 }), { type: 'height', height: 92 });
  assert.deepEqual(parse({ type: 'height', height: 1e9 }), { type: 'height', height: 12000 });
  for (const bad of [
    null,
    {},
    [],
    { type: 'height', height: -1 },
    { type: 'height', height: '80' },
    { type: 'state', state: [] },
    { type: 'state', state: { modelContent: '好'.repeat(6000) } },
    { type: 'ssh' },
    { type: 'open' },
    { type: 'sendFollowUpMessage' },
  ])
    assert.equal(parse(bad), undefined);
  assert.equal(visualEvent('not JSON'), undefined);
  const v = parse({ type: 'state', state: { modelContent: { cycle: 80 }, ignored: true } });
  assert(v?.type === 'state');
  assert.deepEqual(JSON.parse(v.state), { modelContent: { cycle: 80 }, privateContent: null });
  const a = host('x').rpc,
    b = host('y').rpc;
  widgetState(a, 'chart@1', v.state);
  assert.equal(widgetState(a, 'chart@1'), v.state);
  assert.equal(widgetState(b, 'chart@1'), undefined);
  assert.equal(widgetState(a, 'chart@2'), undefined);
  for (let i = 0; i < 32; i++) widgetState(a, String(i), v.state);
  assert.equal(widgetState(a, 'chart@1'), undefined);
});
