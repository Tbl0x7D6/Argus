import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Check, RefreshCw } from 'lucide-react-native';
import {
  effortLabel,
  findModel,
  modelIndex,
  sameModel,
  sameSource,
  supportsEffort,
  type Catalog,
  type Model,
  type ModelChoice,
  type ModelIndex,
  type ModelRef,
} from '../../core/models';
import type { Host } from '../../core/hosts';
import type { Workspace } from '../../core/workspace';
import type { Chat } from '../../core/chat';
import { message } from '../../core/transport';
import { hosts } from '../../platform/native';
import { Caption, IconButton, MenuRow, NoticeBar, Sheet, common, useColors } from '../parts';

import { SettingsGroup } from './Rows';

const offline = () => undefined;
const noop = () => () => {};

export function useModelIndex(host: Host, ws?: Workspace, draft?: Catalog[], cwd?: string) {
  const status = useSyncExternalStore(ws?.subscribe ?? noop, ws?.snapshot ?? offline)?.status;
  const client = status === 'ready' ? ws?.client : undefined;
  const [index, setIndex] = useState<ModelIndex>();
  const [loading, setLoading] = useState(!!client);
  const [error, setError] = useState('');
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    setLoading(!!client);
    const load = async () => {
      if (!client || !ws) return (await hosts.getModels(host)).index;
      return draft ? modelIndex(client, draft, cwd) : ws.catalogs.list(client, cwd);
    };
    void load()
      .then(
        (value) => {
          if (live) setIndex(value);
        },
        (e) => {
          if (live) {
            setIndex(undefined);
            setError(message(e));
          }
        },
      )
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [client, host, ws, draft, cwd, rev]);
  return { index, loading, error, online: !!client, refresh: () => setRev((n) => n + 1) };
}
type ModelData = ReturnType<typeof useModelIndex>;

export function modelLabel(choice: ModelChoice) {
  return (choice.model?.model || '跟随远端') + ' · ' + effortLabel(choice.effort);
}

function Choice({
  label,
  detail,
  selected,
  choose,
  testID,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  choose: () => void;
  testID: string;
}) {
  const c = useColors();
  return (
    <MenuRow
      title={label}
      subtitle={detail}
      testID={testID}
      selected={selected}
      onPress={choose}
      tail={selected ? <Check size={19} color={c.accent} /> : null}
    />
  );
}

export function EffortChoices({
  model,
  value,
  apply,
}: {
  model?: Model;
  value?: string;
  apply: (id?: string) => void;
}) {
  const options = model?.supportedReasoningEfforts ?? [];
  return (
    <View style={{ gap: 10 }}>
      <SettingsGroup title={model?.displayName}>
        <Choice
          label="跟随模型"
          detail={
            model?.defaultReasoningEffort && supportsEffort(model, model.defaultReasoningEffort)
              ? '默认 · ' + effortLabel(model.defaultReasoningEffort)
              : undefined
          }
          testID="effort-auto"
          selected={!value}
          choose={() => apply()}
        />
        {options.map(({ reasoningEffort: id }) => (
          <Choice
            key={id}
            testID={'effort-' + id}
            label={effortLabel(id)}
            selected={value === id}
            choose={() => apply(id)}
          />
        ))}
      </SettingsGroup>
      {!options.length ? <Caption>当前没有可选的推理档位。连接后可刷新模型目录。</Caption> : null}
    </View>
  );
}

type Lock = { provider?: string; model?: string; path?: string };
function currentModel(index: ModelIndex | undefined, lock?: Lock) {
  if (!lock) return findModel(index);
  const groups = index?.groups.filter(
    (g) =>
      g.provider === lock.provider &&
      (!lock.path || lock.path === g.path) &&
      g.models.some((m) => m.model === lock.model),
  );
  if (groups?.length === 1) return groups[0]?.models.find((m) => m.model === lock.model);
}

export function ModelChoices({
  data,
  value,
  lock,
  sources,
  choose,
}: {
  data: ModelData;
  value?: ModelRef;
  lock?: Lock;
  sources?: Catalog[];
  choose: (ref?: ModelRef) => void;
}) {
  const { index, loading, error, refresh, online } = data;
  const current = currentModel(index, lock);
  const groups =
    index?.groups.filter((g) => {
      if (lock?.provider && g.provider !== lock.provider) return false;
      if (lock?.path && g.path !== lock.path) return false;
      if (
        sources &&
        (g.path
          ? !sources.some((s) => sameSource(s, g))
          : sources.some((s) => s.provider === g.provider))
      )
        return false;
      return true;
    }) ?? [];
  return (
    <View style={{ gap: 14 }}>
      <View style={[common.row, { gap: 6, paddingHorizontal: 5 }]}>
        <View style={common.fill}>
          <Caption>
            {lock
              ? '只显示当前会话的提供方和可用来源。'
              : online
                ? '按模型提供方与目录选择。'
                : '离线时仅显示上次读取的模型。'}
          </Caption>
        </View>
        {loading ? (
          <ActivityIndicator />
        ) : online ? (
          <IconButton
            testID="refresh-models"
            icon={RefreshCw}
            label="刷新模型"
            onPress={refresh}
            size={18}
          />
        ) : null}
      </View>
      <SettingsGroup>
        <Choice
          testID="model-auto"
          label={lock ? '沿用会话模型' : '跟随远端'}
          detail={lock?.model ?? current?.model ?? index?.defaultModel}
          selected={!value}
          choose={() => choose()}
        />
      </SettingsGroup>
      {error ? <NoticeBar danger text={error} /> : null}
      {!loading && !error && lock?.path && !groups.length ? (
        <NoticeBar danger text={'请在连接设置中添加原目录 ' + lock.path} />
      ) : null}
      {!loading && value && !findModel(index, value) ? (
        <NoticeBar danger text={'无法核对已选模型 ' + value.model + '，请检查来源。'} />
      ) : null}
      {!loading &&
        groups.map((g, i) => {
          const provider = index?.providers.find((p) => p.id === g.provider);
          const label =
            provider?.name && provider.name !== g.provider
              ? provider.name + ' · ' + g.provider
              : g.provider;
          return (
            <SettingsGroup title={label} key={JSON.stringify([g.provider, g.path])}>
              {g.path ? (
                <View style={{ padding: 10 }}>
                  <Caption>{g.path}</Caption>
                </View>
              ) : null}
              {g.error || !g.models.length ? (
                <View style={{ padding: 10 }}>
                  <Caption>{g.error || '暂无可选模型'}</Caption>
                </View>
              ) : null}
              {g.models.map((m, j) => {
                const ref = { provider: g.provider, model: m.model, path: g.path };
                return (
                  <Choice
                    key={m.model}
                    label={m.displayName}
                    testID={`model-${i}-${j}`}
                    detail={m.displayName !== m.model ? m.model : undefined}
                    selected={sameModel(value, ref)}
                    choose={() => choose(ref)}
                  />
                );
              })}
            </SettingsGroup>
          );
        })}
    </View>
  );
}

// Used by the new-chat drawer and /model. A choice is committed only after
// selecting a supported effort (or the model default).
export function ModelPicker({
  ws,
  cwd,
  initial,
  chat,
  close,
  apply,
}: {
  ws: Workspace;
  cwd?: string;
  initial: ModelChoice;
  chat?: Chat;
  close: () => void;
  apply: (choice: ModelChoice) => void;
}) {
  const data = useModelIndex(ws.host, ws, undefined, cwd);
  const state = chat?.snapshot();
  const origin = state?.thread ?? state?.sideOf;
  const [path, setPath] = useState(state?.catalogPath);
  const [picked, setPicked] = useState<ModelChoice>();
  useEffect(() => {
    let live = true;
    if (origin && !state?.catalogPath)
      void ws.catalogs.binding(origin.id).then((source) => {
        if (live && source?.provider === origin.modelProvider) setPath(source?.path);
      });
    return () => {
      live = false;
    };
  }, [ws, origin?.id, origin?.modelProvider, state?.catalogPath]);
  const lock = origin
    ? {
        provider: origin.modelProvider,
        model: state?.serverModel ?? origin.model ?? undefined,
        path,
      }
    : undefined;
  const details = (model?: ModelRef) =>
    model ? findModel(data.index, model) : currentModel(data.index, lock);
  const choose = (model?: ModelRef) => {
    const choice = { model, effort: sameModel(initial.model, model) ? initial.effort : undefined };
    if (details(model)?.supportedReasoningEfforts.length) setPicked(choice);
    else apply({ model });
  };
  return (
    <Sheet
      title={picked ? '推理强度' : '模型与推理'}
      page={picked ? 'effort' : 'model'}
      close={close}
      back={picked ? () => setPicked(undefined) : chat ? undefined : close}
    >
      {picked ? (
        <EffortChoices
          model={details(picked.model)}
          value={picked.effort}
          apply={(effort) => apply({ ...picked, effort })}
        />
      ) : (
        <ModelChoices data={data} lock={lock} value={initial.model} choose={choose} />
      )}
    </Sheet>
  );
}
export function ModelSheet({ ws, chat, close }: { ws: Workspace; chat: Chat; close: () => void }) {
  const state = chat.snapshot();
  const model = state.model
    ? { model: state.model, provider: state.provider ?? '', path: state.catalogPath }
    : undefined;
  return (
    <ModelPicker
      ws={ws}
      chat={chat}
      cwd={state.cwd}
      initial={{ model, effort: state.effort }}
      close={close}
      apply={(choice) => {
        chat.setModel(choice.model?.model, choice.effort, choice.model);
        close();
      }}
    />
  );
}
