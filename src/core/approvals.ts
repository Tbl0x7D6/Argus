import { arr, obj, str } from './history';
import type { Request } from './rpc';

export function supported(request: Request) {
  return [
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'item/permissions/requestApproval',
    'item/tool/requestUserInput',
  ].includes(request.method);
}

export type Choice = 'accept' | 'decline' | 'cancel';
export function decisions(request: Request): Choice[] {
  const options = arr(request.params.availableDecisions);
  const choices: Choice[] = ['accept', 'decline', 'cancel'];
  return options.length ? choices.filter((value) => options.includes(value)) : choices;
}

export function approvalDetails(request: Request) {
  const params = request.params;
  if (request.method === 'item/commandExecution/requestApproval') {
    if (params.kind === 'humanCommand')
      return { title: '此命令需要你本人确认', detail: str(params.command) };
    if (params.kind === 'writeStdin')
      return { title: '允许向运行中的命令写入输入？', detail: str(params.command) };
  }
  const network = obj(params.networkApprovalContext);
  if (network.host)
    return {
      title: '允许访问网络？',
      detail:
        str(network.protocol) +
        '://' +
        str(network.host) +
        (network.port ? ':' + network.port : ''),
    };
  switch (request.method) {
    case 'item/commandExecution/requestApproval':
      return { title: '允许运行命令？', detail: str(params.command) };
    case 'item/fileChange/requestApproval':
      return { title: '允许修改文件？', detail: str(params.grantRoot) };
    case 'item/permissions/requestApproval':
      return { title: '为本轮授予权限？', detail: JSON.stringify(params.permissions, null, 2) };
    default:
      return { title: '需要你的回答', detail: '' };
  }
}

export function decision(request: Request, choice: Choice) {
  if (
    !supported(request) ||
    !request.method.endsWith('requestApproval') ||
    !decisions(request).includes(choice)
  ) {
    throw new Error('当前请求不支持这个选项。');
  }
  if (request.method === 'item/permissions/requestApproval') {
    return { permissions: choice === 'accept' ? request.params.permissions : {}, scope: 'turn' };
  }
  return { decision: choice };
}

export function questions(request: Request) {
  return arr(request.params.questions)
    .map(obj)
    .map((q) => ({
      id: str(q.id),
      header: str(q.header),
      question: str(q.question),
      options: arr(q.options)
        .map(obj)
        .map((o) => ({ label: str(o.label), description: str(o.description) }))
        .filter((o) => o.label.trim()),
      allowOther: !!q.isOther || !arr(q.options).length,
      secret: !!q.isSecret,
    }))
    .filter((q) => q.id && q.question.trim());
}

export function answers(request: Request, values: Record<string, string>) {
  const qs = questions(request);
  if (
    request.method !== 'item/tool/requestUserInput' ||
    !qs.length ||
    new Set(qs.map((q) => q.id)).size !== qs.length ||
    qs.length !== arr(request.params.questions).length
  )
    throw new Error('问题格式不完整，请在桌面端核对。');
  if (qs.some((q) => !Object.prototype.hasOwnProperty.call(values, q.id) || !values[q.id]?.trim()))
    throw new Error('请回答所有问题。');
  if (qs.some((q) => !q.allowOther && !q.options.some((o) => o.label === values[q.id])))
    throw new Error('请从提供的选项中选择。');
  return { answers: Object.fromEntries(qs.map((q) => [q.id, { answers: [values[q.id]] }])) };
}
