export const commands = [
  ['side', '侧边会话', '打开已有侧聊，或带着上下文单独提问', '问题'],
  ['permissions', '权限', '切换只读、工作区或 Full Access'],
  ['mention', '引用资源', '搜索文件、会话、技能与插件'],
  ['files', '文件', '浏览远端项目文件'],
  ['browser', '浏览器', '打开网页或粘贴链接', '网址'],
  ['image', '添加图片', '从相册选择照片或截图'],
  ['plan', '计划模式', '先讨论方案，再决定是否执行', '任务'],
  ['model', '切换模型', '选择模型和推理强度'],
  ['status', '会话状态', '查看目录、上下文和用量'],
  ['new', '新对话', '选择工作目录'],
  ['resume', '查找会话', '从工作区或置顶会话继续'],
  ['fork', '分支会话', '保留历史，创建一条独立会话'],
  ['goal', '设置目标', '查看或更新持久目标', '目标'],
  ['review', '审查更改', '审查未提交的更改或指定分支', '基准分支'],
  ['compact', '压缩上下文', '压缩当前会话的上下文'],
  ['rename', '重命名', '修改远端会话标题', '标题'],
  ['fast', '快速模式', '切换后续请求的处理速度'],
  ['stop', '停止', '中断当前轮次'],
  ['terminal', '终端', '打开交互式 SSH 终端'],
  ['archive', '归档会话', '移到远端的已归档列表'],
  ['back', '返回主会话', '收起侧边会话'],
] as const;
export type CommandName = (typeof commands)[number][0];
export type Slash = { name: CommandName; arg: string };

export function availableCommands(
  side: boolean,
  existing: boolean,
  active: boolean,
  temporary = false,
) {
  return commands.filter(([name]) => {
    if (['archive', 'rename', 'compact'].includes(name)) return existing && !temporary;
    if (side)
      return (
        [
          'back',
          'model',
          'status',
          'terminal',
          'fast',
          'stop',
          'permissions',
          'mention',
          'image',
          'files',
          'browser',
          'plan',
        ].includes(name) &&
        (name !== 'stop' || active)
      );
    if (name === 'back') return false;
    if (name === 'stop') return active;
    if (!existing && ['side', 'fork', 'compact', 'rename', 'goal', 'review'].includes(name))
      return false;
    return true;
  });
}

export function matches(
  input: string,
  side: boolean,
  existing: boolean,
  active: boolean,
  temporary = false,
) {
  if (!/^\/[^\s/]*$/.test(input)) return [];
  const query = input.slice(1).toLowerCase();
  return availableCommands(side, existing, active, temporary).filter(
    ([name, label]) => name.startsWith(query) || label.includes(query),
  );
}

export function parse(input: string): Slash | string {
  const text = input.trim();
  if (text.startsWith('//')) return text.slice(1);
  if (!text.startsWith('/')) return text;
  const parts = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
  const found = commands.find(([name]) => name === parts?.[1]?.toLowerCase());
  if (!found) throw new Error('没有这个指令。输入 / 查看列表，或用 // 开头发送普通文本。');
  const arg = parts?.[2]?.trim() ?? '';
  if (arg && found.length === 3) throw new Error('/' + found[0] + ' 不接受参数。');
  return { name: found[0], arg };
}
