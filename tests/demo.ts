// Two disposable loopback SSH servers. The fixture accepts no shell commands
// and uses isolated app servers with deterministic, local model responses.
import { randomUUID } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { Chat } from '../src/core/chat';
import { endpoint, login } from '../src/core/hosts';
import { Client } from '../src/core/rpc';
import { fixture, pipe, until } from './integration/fixture';

const smoothing = [
  '用**指数移动平均**可以压低短时尖峰，同时保留趋势。设当前延迟为 \\(x_t\\)，平滑值为 \\(s_t\\)。\n\n',
  '\\[\ns_t = \\alpha x_t + (1-\\alpha)s_{t-1}\n\\]\n\n',
  '窗口越长，曲线越平滑。可以用下面的公式把窗口长度 $N$ 换算成权重。\n\n',
  '$$\\alpha = \\frac{2}{N+1}$$\n\n',
  '取 $N=7$ 时，新样本占 **25%**，前一次的平滑值占 **75%**。\n\n',
  '```ts\nconst smooth = (x: number, prev: number) =>\n  0.25 * x + 0.75 * prev\n```\n\n',
  '第一项直接取原始值，避免曲线从零开始。',
];

const examples = [
  [
    'Studio',
    [
      ['Orbit', '精简构建脚本'],
      ['Orbit', '对齐深色图标'],
      ['Atlas', '离线阅读模式'],
      ['Atlas', '整理导航结构'],
      ['Atlas', '搜索结果分页'],
    ],
  ],
  [
    'Lab',
    [
      ['Pulse', '检查采样频率'],
      ['Pulse', '核对异常峰值'],
      ['Beacon', '导出周报'],
      ['Beacon', '重试策略'],
      ['Pulse', '平滑延迟曲线'],
    ],
  ],
] as const;

async function main() {
  const path = process.env.ARGUS_TEST_HOST_FILE;
  const worlds: Awaited<ReturnType<typeof fixture>>[] = [];
  const config = [];
  let wrote = false;
  async function close() {
    if (wrote && path) {
      try {
        unlinkSync(path);
      } catch {}
    }
    await Promise.all(worlds.splice(0).map((w) => w.close()));
  }
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
  try {
    for (const [label, examplesForHost] of examples) {
      const world = await fixture({
        inputTokens: 28400,
        text: (n) => (n < examplesForHost.length ? ['已完成检查。'] : smoothing),
        delayMs: 55,
      });
      worlds.push(world);
      const { host, password } = world;
      const client = new Client(pipe(login(host, { kind: 'password', value: password })));
      try {
        await client.open();
        for (const [folder, name] of examplesForHost) {
          const cwd = host.cwd + '/' + folder;
          mkdirSync(cwd, { recursive: true });
          writeFileSync(cwd + '/README.md', '# ' + folder + '\n\n' + smoothing.join(''));
          world.downloads.set(cwd + '/README.md', 'file');
          const chat = new Chat(client, randomUUID, { cwd });
          client.onNotice = (event) => chat.notice(event);
          const question = name === '平滑延迟曲线' ? '延迟曲线抖动很大，怎么做平滑处理？' : name;
          if (!(await chat.send(question))) throw new Error(chat.snapshot().error);
          await until(() => !chat.snapshot().running, 'seed transcript');
          if (!(await chat.action('rename', name))) throw new Error(chat.snapshot().error);
          chat.dispose();
        }
      } finally {
        client.close();
      }
      config.push({
        label,
        endpoint: endpoint(host),
        port: host.port,
        fingerprint: host.fingerprint,
        password,
      });
    }
    if (path) {
      writeFileSync(path, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
      wrote = true;
    } else {
      console.table(config);
      console.log('仅监听回环地址。按 Ctrl+C 关闭测试主机。');
    }
  } catch (err) {
    await close();
    throw err;
  }
}
void main();
