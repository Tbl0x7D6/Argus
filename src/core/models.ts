import { absolutePath, decodeText, metadata, readBase64 } from './files';
import { arr, obj, str, type Page, type Thread } from './history';
import type { Host } from './hosts';
import type { Permission } from './permissions';
import { RpcError, type Call } from './rpc';

export type Catalog = { provider: string; path: string };
export type ModelRef = { provider: string; model: string; path?: string };
export type ModelChoice = { model?: ModelRef; effort?: string };
export type Launch = ModelChoice & { permission?: Permission };
export type ModelPreferences = Launch & { sidePermission?: Permission; catalogs?: Catalog[] };
export type Model = {
  id: string;
  model: string;
  displayName: string;
  isDefault?: boolean;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  serviceTiers?: { id: string }[];
  additionalSpeedTiers?: string[];
};
export type Provider = { id: string; name: string };
export type ModelGroup = { provider: string; path?: string; models: Model[]; error?: string };
export type ModelIndex = {
  providers: Provider[];
  defaultProvider: string;
  defaultModel?: string;
  groups: ModelGroup[];
};
export type ModelMemory = {
  index?: ModelIndex;
  bindings?: Array<[string, Catalog]>;
};
export type ModelStorage = {
  getModels(host: Host): Promise<ModelMemory>;
  saveModels(host: Host, data: ModelMemory): Promise<void>;
};
export const effortLabels: Record<string, string> = {
  none: '关闭',
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
  ultra: '超高',
};
export const effortLabel = (id?: string) => (id ? (effortLabels[id] ?? id) : '跟随模型');

export function catalog(provider: string, path: string): Catalog {
  const id = provider.trim();
  if (!id || id.length > 160 || /[\s\x00-\x1f\x7f]/.test(id))
    throw new Error('请填写远端配置中的 Provider ID。');
  const file = absolutePath(path.trim());
  if (file === '/') throw new Error('请选择远端 JSON 文件。');
  return { provider: id, path: file };
}
export function sameSource(
  a: Pick<ModelRef, 'provider' | 'path'>,
  b: Pick<ModelRef, 'provider' | 'path'>,
) {
  return a.provider === b.provider && a.path === b.path;
}
export function sameModel(a?: ModelRef, b?: ModelRef) {
  return a && b ? sameSource(a, b) && a.model === b.model : a === b;
}
export function findModel(index: ModelIndex | undefined, ref?: ModelRef) {
  if (!index) return;
  const id = ref?.model ?? index.defaultModel;
  const candidates = index.groups
    .filter((g) => !g.error && (ref ? sameSource(g, ref) : g.provider === index.defaultProvider))
    .flatMap((g) => g.models.filter((m) => (id ? m.model === id : m.isDefault)));
  return candidates.length === 1 ? candidates[0] : undefined;
}
export function supportsEffort(model: Model | undefined, effort: string) {
  return !!model?.supportedReasoningEfforts.some((e) => e.reasoningEffort === effort);
}

// Project both wire formats to picker fields only. Never cache provider settings,
// request headers, raw catalogs, prompts, tool definitions or model instructions.
function displayModel(value: unknown, file: boolean): Model {
  const m = obj(value);
  const model = str(file ? m.slug : m.model).trim();
  if (!model || /[\x00-\x1f\x7f]/.test(model)) throw new Error('缺少有效的模型 ID（slug）。');
  const levels = file ? m.supported_reasoning_levels : m.supportedReasoningEfforts;
  if (levels != null && !Array.isArray(levels)) throw new Error('推理强度格式不正确。');
  const efforts = arr(levels).map((level) =>
    str(file ? obj(level).effort : obj(level).reasoningEffort).trim(),
  );
  if (efforts.some((e) => !e)) throw new Error('推理强度格式不正确。');
  const tiers = arr(file ? m.service_tiers : m.serviceTiers)
    .map((t) => str(obj(t).id))
    .filter(Boolean);
  const speeds = arr(file ? m.additional_speed_tiers : m.additionalSpeedTiers)
    .map(str)
    .filter(Boolean);
  return {
    id: file ? model : str(m.id) || model,
    model,
    displayName: str(file ? m.display_name : m.displayName).trim() || model,
    isDefault: !file && m.isDefault === true,
    defaultReasoningEffort:
      str(file ? m.default_reasoning_level : m.defaultReasoningEffort) || undefined,
    supportedReasoningEfforts: [...new Set(efforts)].map((reasoningEffort) => ({
      reasoningEffort,
    })),
    ...(tiers.length ? { serviceTiers: tiers.map((id) => ({ id })) } : {}),
    ...(speeds.length ? { additionalSpeedTiers: speeds } : {}),
  };
}

export function parseCatalog(text: string): Model[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 格式错误。');
  }
  const entries = obj(data).models;
  if (!Array.isArray(entries)) throw new Error('目录缺少 models 数组。');
  const seen = new Set<string>();
  const models: Model[] = [];
  for (const item of entries) {
    if (
      obj(item).visibility === 'hide' ||
      obj(item).visibility === 'hidden' ||
      obj(item).visibility === 'none'
    )
      continue;
    const model = displayModel(item, true);
    if (seen.has(model.model)) throw new Error('文件内存在重复的模型 ID。');
    seen.add(model.model);
    models.push(model);
  }
  if (!models.length) throw new Error('没有可选的模型。');
  return models;
}

async function fileModels(rpc: Call, source: Catalog): Promise<ModelGroup> {
  try {
    const { path } = catalog(source.provider, source.path);
    const info = await metadata(rpc, path);
    if (!info.isFile) throw new Error('路径不是普通文件。');
    const content = await readBase64(rpc, path, 8 * 1024 * 1024, info, '目录超过 8 MB。');
    return { provider: source.provider, path, models: parseCatalog(decodeText(content)) };
  } catch (e) {
    const failure = e instanceof Error ? e.message : '读取失败';
    const error = /no such file|not found|os error 2/i.test(failure)
      ? '找不到文件。'
      : /denied|permission/i.test(failure)
        ? '没有读取权限。'
        : e instanceof RpcError
          ? '远端无法读取此文件。'
          : failure.slice(0, 88);
    return { provider: source.provider, path: source.path, models: [], error };
  }
}

export async function providerModels(rpc: Call, provider?: string) {
  const models: Model[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page: Page<Model> = await rpc.call('model/list', {
      modelProvider: provider || undefined,
      includeHidden: false,
      limit: 60,
      cursor,
    });
    for (const item of page.data) if (!obj(item).hidden) models.push(displayModel(item, false));
    cursor = page.nextCursor || undefined;
    if (cursor && cursors.has(cursor)) throw new Error('模型列表分页出现循环。');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return models;
}

async function providers(rpc: Call) {
  try {
    const list = await rpc.call<{ defaultProviderId: string; data: Provider[] }>(
      'modelProvider/list',
      {},
    );
    return {
      defaultProvider: list.defaultProviderId,
      providers: list.data.map(({ id, name }) => ({ id, name: name || id })),
    };
  } catch (e) {
    if (!(e instanceof RpcError) || e.code !== -32601) throw e;
    // Old servers can still list their default, but cannot verify a custom provider.
    return { defaultProvider: '', providers: [{ id: '', name: '远端默认' }] };
  }
}

export async function modelIndex(rpc: Call, sources: Catalog[], cwd?: string): Promise<ModelIndex> {
  // isDefault on model/list can refer to the catalog default, not config.toml.
  const [{ providers: available, defaultProvider }, config] = await Promise.all([
    providers(rpc),
    rpc
      .call<{ config: { model?: string; model_provider?: string } }>('config/read', {
        includeLayers: false,
        cwd,
      })
      .catch(() => undefined),
  ]);
  const active = config?.config?.model_provider || defaultProvider;
  const defaultModel = config?.config?.model || undefined;
  const mapped = new Set(sources.map((s) => s.provider));
  const native = Promise.all(
    available
      .filter((p) => !mapped.has(p.id))
      .map(async ({ id: provider }): Promise<ModelGroup> => {
        try {
          return { provider, models: await providerModels(rpc, provider) };
        } catch {
          return { provider, models: [], error: '无法加载此提供方的模型。' };
        }
      }),
  );
  // Keep user-added catalogs together and above the built-ins. Read at most
  // one full file at a time on mobile, in parallel with the native lists.
  const custom: ModelGroup[] = [];
  for (const provider of mapped) {
    const known = available.some((p) => p.id === provider);
    for (const source of sources.filter((s) => s.provider === provider)) {
      custom.push(
        known
          ? await fileModels(rpc, source)
          : { provider, path: source.path, models: [], error: '远端没有此 Provider ID。' },
      );
    }
  }
  const groups = await native;
  // Some gateways report the entire built-in fallback catalog verbatim.
  const standard = groups.find((g) => g.provider === 'openai');
  if (standard?.models.length) {
    for (const group of groups) {
      if (group === standard || group.error) continue;
      if (
        group.models.length === standard.models.length &&
        group.models.every((m, i) => m.model === standard.models[i]?.model)
      ) {
        // Only the configured model can be attributed to this provider.
        group.models = group.models.filter(
          (m) => group.provider === active && m.model === defaultModel,
        );
        if (!group.models.length) group.error = '请添加此提供方的 JSON 目录。';
      }
    }
  }
  return {
    providers: available,
    defaultProvider: active,
    defaultModel,
    groups: [...custom, ...groups],
  };
}

export type ResolvedModel = {
  provider?: string;
  model?: string;
  path?: string;
  effort?: string;
  // Display fields from this one resolution. Never sent to the server.
  sourceModels?: Model[];
};
export function modelParams(choice: ResolvedModel) {
  return {
    ...(choice.provider ? { modelProvider: choice.provider } : {}),
    ...(choice.model ? { model: choice.model } : {}),
  };
}
export function modelConfig(choice: ResolvedModel) {
  return {
    ...(choice.path ? { model_catalog_json: choice.path } : {}),
    ...(choice.effort ? { model_reasoning_effort: choice.effort } : {}),
  };
}
export function checkModel(
  expected: ResolvedModel,
  result: { thread: Thread; modelProvider?: string; model?: string },
) {
  const { modelProvider, model } = result.thread;
  if (
    (expected.provider &&
      ((result.modelProvider || modelProvider) !== expected.provider ||
        (modelProvider && modelProvider !== expected.provider))) ||
    (expected.model &&
      ((result.model || model) !== expected.model || (model && model !== expected.model)))
  )
    throw new Error('远端返回的提供方或模型不匹配，消息未发送。请核对模型目录。');
}

function checkChoice(model: Model | undefined, effort?: string) {
  if (!model) throw new Error('在指定来源中找不到所选模型，请刷新目录后重新选择。');
  if (effort && !supportsEffort(model, effort))
    throw new Error('此模型不支持所选的推理强度，请重新选择。');
  const fallback = model.defaultReasoningEffort;
  return effort ?? (fallback && supportsEffort(model, fallback) ? fallback : undefined);
}

export async function choiceEffort(
  rpc: Call,
  source: ResolvedModel,
  target: string,
  effort?: string,
) {
  const models = source.sourceModels ?? (await providerModels(rpc, source.provider));
  return checkChoice(
    models.find((m) => m.model === target),
    effort,
  );
}

// This index is scoped to the verified connection. Neither cache nor host defaults
// are authority for a resumed thread. The server's persisted provider and model are.
export class HostModels {
  private memory: ModelMemory = {};
  private storage?: ModelStorage;
  private loaded?: Promise<void>;
  private writes = Promise.resolve();
  constructor(
    private host: Host,
    storage?: ModelStorage,
  ) {
    this.storage = storage;
  }
  bind(storage: ModelStorage) {
    this.storage = storage;
    this.loaded = undefined;
  }
  private async hydrate() {
    if (!this.loaded && this.storage) {
      this.loaded = this.storage.getModels(this.host).then(
        (data) => {
          this.memory = data;
        },
        () => {},
      );
    }
    await this.loaded;
  }
  private persist() {
    const storage = this.storage;
    if (!storage) return;
    this.writes = this.writes
      .then(() => storage.saveModels(this.host, this.memory))
      .catch(() => {});
  }
  get sources() {
    return this.host.models?.catalogs ?? [];
  }
  async list(rpc: Call, cwd?: string) {
    const sources = this.sources;
    const index = await modelIndex(rpc, sources, cwd);
    if (sources === this.host.models?.catalogs || (!sources.length && !this.sources.length))
      await this.cache(index);
    return index;
  }
  async cache(index: ModelIndex) {
    await this.hydrate();
    if (JSON.stringify(this.memory.index) === JSON.stringify(index)) return;
    this.memory.index = index;
    this.persist();
  }
  async binding(threadId: string) {
    await this.hydrate();
    return this.memory.bindings?.find(([id]) => id === threadId)?.[1];
  }
  async remember(id: string, resolved: ResolvedModel) {
    if (!resolved.provider || !resolved.path) return;
    const source = { provider: resolved.provider, path: resolved.path };
    const existing = await this.binding(id);
    if (existing && sameSource(existing, source)) return;
    const records = (this.memory.bindings ?? []).filter(([key]) => key !== id);
    records.unshift([id, source]);
    this.memory.bindings = records.slice(0, 128);
    this.persist();
    await this.writes;
  }
  async launch(rpc: Call, choice: ModelChoice, cwd?: string): Promise<ResolvedModel> {
    const { model: ref, effort } = choice;
    if (!ref) {
      if (!effort && !this.sources.length) return {};
      const cfg = await rpc.call<{ config: { model?: string; model_provider?: string } }>(
        'config/read',
        { includeLayers: false, cwd },
      );
      const model = cfg.config.model;
      const provider = cfg.config.model_provider || (await providers(rpc)).defaultProvider;
      if (provider && this.sources.some((s) => s.provider === provider)) {
        if (!model) throw new Error('无法确定远端默认模型，请选择启动模型。');
        const match = await this.resolve(rpc, { provider, model });
        checkChoice(match.model, effort);
        return { provider, model, path: match.path, effort };
      }
      if (effort) {
        const list = await providerModels(rpc, provider);
        checkChoice(
          list.find((m) => (model ? m.model === model : m.isDefault)),
          effort,
        );
      }
      return { effort };
    }
    if (!ref.provider && ref.path) throw new Error('缺少模型提供方。');
    if (ref.provider && !(await providers(rpc)).providers.some((p) => p.id === ref.provider))
      throw new Error('远端没有此 Provider ID，请检查连接设置。');
    if (!ref.path && this.sources.some((s) => s.provider === ref.provider))
      throw new Error('此提供方已配置 JSON 目录，请重新选择模型。');
    const model = ref.path
      ? (await this.resolve(rpc, ref)).model
      : (await providerModels(rpc, ref.provider)).find((m) => m.model === ref.model);
    return { ...ref, effort: checkChoice(model, effort) };
  }
  private async resolve(rpc: Call, ref: ModelRef) {
    const sources = this.sources.filter((s) =>
      ref.path ? sameSource(s, ref) : s.provider === ref.provider,
    );
    if (!sources.length) throw new Error('此会话使用的目录已移除，请在连接设置中添加原目录。');
    let match: { path: string; model: Model; sourceModels: Model[] } | undefined;
    let error: string | undefined;
    for (const source of sources) {
      const group = await fileModels(rpc, source);
      if (group.error) error ??= source.path.split('/').at(-1) + ' · ' + group.error;
      const model = group.models.find((m) => m.model === ref.model);
      if (!model) continue;
      if (match) throw new Error('多个目录包含此模型。请在 /model 中指定来源。');
      match = { path: source.path, model, sourceModels: group.models };
    }
    if (!match) throw new Error(error ?? '模型不在指定目录中，请检查原 JSON 路径。');
    return match;
  }
  async history(rpc: Call, thread: Thread, preferredPath?: string): Promise<ResolvedModel> {
    const provider = thread.modelProvider;
    const model = thread.model || undefined;
    const base = { provider, model, effort: thread.reasoningEffort || undefined };
    if (!provider) return base;
    const saved = await this.binding(thread.id);
    if (saved?.provider === provider && preferredPath && saved.path !== preferredPath)
      throw new Error('已有会话不能切换模型目录。请选择原目录中的模型。');
    const path = preferredPath ?? (saved?.provider === provider ? saved.path : undefined);
    if (!path && !this.sources.some((s) => s.provider === provider)) return base;
    if (!model) throw new Error('无法确认历史模型，未载入会话。');
    const match = await this.resolve(rpc, { provider, model, path });
    return {
      ...base,
      path: match.path,
      sourceModels: match.sourceModels,
      effort: base.effort && supportsEffort(match.model, base.effort) ? base.effort : undefined,
    };
  }
}
