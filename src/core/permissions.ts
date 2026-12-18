import { obj, str } from './history';

export const permissionOptions = [
  {
    id: 'read',
    title: '只读',
    detail: '可以读取文件，禁止写入，不自动联网。',
    sandbox: 'read-only',
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'readOnly', networkAccess: false },
  },
  {
    id: 'workspace',
    title: '工作区',
    detail: '可在工作区内修改文件，额外权限需要审批。',
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    sandboxPolicy: {
      type: 'workspaceWrite',
      writableRoots: [],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  },
  {
    id: 'full',
    title: 'Full Access',
    detail: '可在 SSH 用户权限范围内读写文件、运行命令和访问网络，无需逐次审批。',
    sandbox: 'danger-full-access',
    approvalPolicy: 'never',
    sandboxPolicy: { type: 'dangerFullAccess' },
  },
] as const;
export type Permission = (typeof permissionOptions)[number]['id'];

export function permissionOption(id: Permission) {
  return permissionOptions.find((option) => option.id === id)!;
}
export function permissionLabel(mode?: string) {
  return (
    permissionOptions.find((item) => item.sandboxPolicy.type === mode || item.id === mode)?.title ??
    (mode || '跟随远端')
  );
}
export function launchPermission(id?: Permission) {
  if (!id) return {};
  const { sandbox, approvalPolicy } = permissionOption(id);
  return { sandbox, approvalPolicy };
}
export function turnPermission(id?: Permission) {
  if (!id) return {};
  const { sandboxPolicy, approvalPolicy } = permissionOption(id);
  return { sandboxPolicy, approvalPolicy };
}

export type Usage = { tokens?: number; window?: number };
export function usageFrom(value: unknown): Usage | undefined {
  const usage = obj(value),
    count = obj(usage.last).totalTokens,
    capacity = usage.modelContextWindow;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return;
  return {
    tokens: count,
    window:
      typeof capacity === 'number' && Number.isFinite(capacity) && capacity > 0
        ? capacity
        : undefined,
  };
}
export function usageDisplay({ tokens, window }: Usage) {
  const ratio = window && tokens != null ? Math.min(1, Math.max(0, tokens / window)) : undefined;
  const label =
    ratio == null ? '暂无用量' : ratio > 0 && ratio < 0.01 ? '<1%' : Math.round(ratio * 100) + '%';
  const format = (n: number) => n.toLocaleString('en-US');
  const detail =
    tokens == null
      ? '等待远端上报用量'
      : format(tokens) + (window ? ' / ' + format(window) : '') + ' tokens';
  return { ratio, label, detail };
}
export function settingsFrom(input: unknown) {
  const settings = obj(input);
  const sandbox = str(obj(settings.sandboxPolicy).type);
  return {
    ...(sandbox ? { sandbox } : {}),
    ...(str(settings.model) ? { serverModel: str(settings.model) } : {}),
    ...(settings.effort !== undefined ? { serverEffort: str(settings.effort) || undefined } : {}),
  };
}
