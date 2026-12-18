import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, Text, View } from 'react-native';
import {
  ArrowUp,
  Box,
  Brain,
  Check,
  FileJson,
  Folder,
  FolderOpen,
  GitBranch,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react-native';
import { absolutePath, directory, parentDirectory, type FileEntry } from '../../core/files';
import type { Host } from '../../core/hosts';
import {
  catalog,
  effortLabel,
  findModel,
  sameModel,
  sameSource,
  supportsEffort,
  type Catalog,
  type ModelPreferences,
  type ModelIndex,
} from '../../core/models';
import { permissionLabel } from '../../core/permissions';
import type { Workspace } from '../../core/workspace';
import { message } from '../../core/transport';
import { Setting, SettingsGroup } from './Rows';
import { PermissionChoices } from '../chat/ConversationTools';
import { EffortChoices, ModelChoices, useModelIndex } from './ModelPicker';
import {
  Action,
  Caption,
  Choose,
  Field,
  IconButton,
  MenuRow,
  NoticeBar,
  Primary,
  Rule,
  Sheet,
  common,
  useColors,
} from '../parts';

const titles = {
  main: '模型与权限',
  model: '默认模型',
  effort: '推理强度',
  permission: '主会话权限',
  sidePermission: '侧聊权限',
  edit: '编辑目录',
  files: '选择远端 JSON',
};
type Page = keyof typeof titles;

export function ModelSettings({
  host,
  ws,
  value,
  close,
  save,
}: {
  host: Host;
  ws?: Workspace;
  value?: ModelPreferences;
  close: () => void;
  save: (settings: ModelPreferences, index?: ModelIndex) => void;
}) {
  const c = useColors();
  const [page, setPage] = useState<Page>('main');
  const [draft, setDraft] = useState<ModelPreferences>(() => ({
    ...value,
    catalogs: value?.catalogs ?? [],
  }));
  const sources = draft.catalogs!;
  const data = useModelIndex(host, ws, sources, host.cwd);
  const { index, loading, error, online, refresh } = data;
  const [edit, setEdit] = useState(-1);
  const [provider, setProvider] = useState(''),
    [path, setPath] = useState('');
  const [invalid, setInvalid] = useState('');
  const model = findModel(index, draft.model);
  const startEdit = (i: number) => {
    const entry = sources[i];
    setEdit(i);
    setProvider(entry?.provider ?? '');
    setPath(entry?.path ?? '');
    setInvalid('');
    setPage('edit');
  };
  const go = (next: Page) => {
    Keyboard.dismiss();
    setInvalid('');
    setPage(next);
  };
  const back = () => go(page === 'files' ? 'edit' : 'main');
  const changeSource = (entry?: Catalog) => {
    const previous = sources[edit];
    const used = !!(previous && draft.model && sameSource(previous, draft.model));
    const update = () => {
      const catalogs = sources.slice();
      catalogs.splice(edit, previous ? 1 : 0, ...(entry ? [entry] : []));
      setDraft({ ...draft, catalogs, ...(used ? { model: undefined, effort: undefined } : {}) });
      go('main');
    };
    if (used || !entry) {
      Alert.alert(
        entry ? '更改默认模型的来源？' : '移除目录？',
        '仅更改本机映射，远端文件会保留。' + (used ? '此目录用于默认模型，更改后将跟随远端。' : ''),
        [
          { text: '取消', style: 'cancel' },
          { text: entry ? '更改' : '移除', style: 'destructive', onPress: update },
        ],
      );
    } else update();
  };
  const commitSource = () => {
    try {
      const entry = catalog(provider, path);
      if (sources.some((s, i) => i !== edit && sameSource(s, entry)))
        throw new Error('此提供方已添加相同的目录。');
      if (sources[edit] && sameSource(sources[edit]!, entry)) {
        go('main');
        return;
      }
      changeSource(entry);
    } catch (e) {
      setInvalid(message(e));
    }
  };
  const issue =
    !loading && online && index
      ? draft.model && !model
        ? '默认模型已不可用。请检查目录或重新选择。'
        : draft.effort && !supportsEffort(model, draft.effort)
          ? '默认强度与模型不匹配，请重新选择。'
          : ''
      : '';
  const showFiles = online && ws;
  return (
    <Sheet
      page={page}
      title={page === 'edit' && !sources[edit] ? '添加目录' : titles[page]}
      close={page === 'main' ? close : back}
      back={page === 'main' ? undefined : back}
      footer={
        page === 'main' ? (
          <Primary
            testID="settings-done"
            label="完成"
            onPress={() => save(draft, online && !loading ? index : undefined)}
          />
        ) : page === 'edit' ? (
          <Primary
            testID="catalog-done"
            label={sources[edit] ? '完成' : '添加'}
            onPress={commitSource}
          />
        ) : undefined
      }
    >
      {page === 'main' ? (
        <View style={{ gap: 16 }}>
          <SettingsGroup title="新会话默认值">
            <Setting
              testID="default-model"
              icon={Box}
              title="模型"
              value={
                model?.displayName && draft.model
                  ? model.displayName
                  : draft.model?.model || '跟随远端'
              }
              open={() => go('model')}
            />
            <Rule />
            <Setting
              testID="default-effort"
              icon={Brain}
              title="推理强度"
              value={effortLabel(draft.effort)}
              open={() => go('effort')}
            />
            <Rule />
            <Setting
              testID="default-permission"
              icon={Shield}
              title="主会话权限"
              value={permissionLabel(draft.permission)}
              open={() => go('permission')}
            />
            <Rule />
            <Setting
              testID="default-side-permission"
              icon={GitBranch}
              title="侧聊权限"
              value={permissionLabel(draft.sidePermission ?? 'read')}
              open={() => go('sidePermission')}
            />
          </SettingsGroup>
          {draft.model ? (
            <Caption>
              {[draft.model.provider, draft.model.model, draft.model.path]
                .filter(Boolean)
                .join(' · ')}
            </Caption>
          ) : null}
          {issue ? <NoticeBar danger text={issue} /> : null}
          <SettingsGroup
            title="远端模型目录"
            action={
              loading ? (
                <ActivityIndicator color={c.sub} />
              ) : online ? (
                <IconButton
                  testID="refresh-catalogs"
                  icon={RefreshCw}
                  size={17}
                  label="刷新目录"
                  onPress={refresh}
                />
              ) : null
            }
          >
            {sources.map((source, i) => {
              const group = index?.groups.find((g) => sameSource(g, source));
              const info =
                group?.error ||
                (group
                  ? group.models.length + ' 个模型' + (online ? '' : ' · 缓存')
                  : loading
                    ? '正在读取…'
                    : '待连接后读取');
              return (
                <View key={JSON.stringify(source)}>
                  <MenuRow
                    testID={'catalog-' + i}
                    icon={FileJson}
                    title={source.provider + ' · ' + source.path.split('/').at(-1)}
                    subtitle={source.path}
                    onPress={() => startEdit(i)}
                  />
                  <Text
                    style={[
                      common.small,
                      {
                        marginLeft: 43,
                        marginRight: 12,
                        marginTop: -5,
                        marginBottom: 12,
                        color: group?.error ? c.red : c.sub,
                      },
                    ]}
                  >
                    {info}
                  </Text>
                  <Rule />
                </View>
              );
            })}
            <MenuRow
              testID="add-catalog"
              icon={Plus}
              title="添加目录"
              onPress={() => startEdit(sources.length)}
              tail={null}
            />
          </SettingsGroup>
          {error ? <NoticeBar danger text={error} /> : null}
          <Caption>
            {online
              ? '只读取远端 JSON。更改仅用于此连接的新会话。'
              : '可离线填写路径。连接此主机后即可选取文件、刷新和选模。'}
          </Caption>
        </View>
      ) : page === 'edit' ? (
        <View style={{ gap: 13 }}>
          {index?.providers.some((p) => p.id) ? (
            <Choose
              testID="provider-picker"
              label="提供方"
              value={index.providers.some((p) => p.id === provider) ? provider : ''}
              onChange={setProvider}
              options={[
                { value: '', label: '手动输入' },
                ...index.providers
                  .filter((p) => p.id)
                  .map((p) => ({ value: p.id, label: p.name || p.id })),
              ]}
            />
          ) : null}
          <Field
            testID="catalog-provider"
            label="Provider ID"
            placeholder="与远端配置中的 ID 一致"
            value={provider}
            onChangeText={(text) => {
              setProvider(text);
              setInvalid('');
            }}
          />
          <Field
            testID="catalog-path"
            label="远端 JSON 绝对路径"
            placeholder="/home/user/.codex/models.json"
            value={path}
            onChangeText={(text) => {
              setPath(text);
              setInvalid('');
            }}
            onSubmitEditing={commitSource}
          />
          {showFiles ? (
            <MenuRow
              icon={FolderOpen}
              testID="browse-catalog"
              title="从远端选择文件"
              onPress={() => go('files')}
            />
          ) : null}
          {invalid ? <NoticeBar danger text={invalid} /> : null}
          {sources[edit] ? (
            <MenuRow
              icon={Trash2}
              danger
              title="移除目录"
              testID="remove-catalog"
              tail={null}
              onPress={() => changeSource()}
            />
          ) : null}
        </View>
      ) : page === 'files' ? (
        showFiles ? (
          <FilePicker
            ws={ws}
            path={path}
            choose={(file) => {
              setPath(file);
              go('edit');
            }}
          />
        ) : (
          <Caption>请重新连接此主机。</Caption>
        )
      ) : page === 'model' ? (
        <ModelChoices
          data={data}
          value={draft.model}
          sources={sources}
          choose={(ref) => {
            setDraft({
              ...draft,
              model: ref,
              effort: sameModel(ref, draft.model) ? draft.effort : undefined,
            });
            go('main');
          }}
        />
      ) : page === 'effort' ? (
        <EffortChoices
          model={model}
          value={draft.effort}
          apply={(effort) => {
            setDraft({ ...draft, effort });
            go('main');
          }}
        />
      ) : (
        <PermissionChoices
          side={page === 'sidePermission'}
          current={page === 'sidePermission' ? (draft.sidePermission ?? 'read') : draft.permission}
          scope={
            '此设置将用于「' +
            host.label +
            '」今后新建的' +
            (page === 'sidePermission' ? '侧聊。' : '主会话。')
          }
          apply={(permission) => {
            setDraft({ ...draft, [page]: permission });
            go('main');
          }}
        />
      )}
    </Sheet>
  );
}

function FilePicker({
  ws,
  path,
  choose,
}: {
  ws: Workspace;
  path: string;
  choose: (file: string) => void;
}) {
  const initial = () => {
    try {
      if (path.startsWith('/'))
        return path.endsWith('/') ? absolutePath(path) : parentDirectory(path);
    } catch {
      /* Allow correcting an invalid input via the file picker. */
    }
    return ws.snapshot().info?.codexHome || ws.host.cwd || '/';
  };
  const [dir, setDir] = useState(initial);
  const [address, setAddress] = useState(dir);
  const [files, setFiles] = useState<FileEntry[]>();
  const [error, setError] = useState(''),
    [query, setQuery] = useState('');
  const [rev, setRev] = useState(0);
  const client = ws.client;
  const visit = (value: string) => {
    try {
      const next = absolutePath(value.trim());
      Keyboard.dismiss();
      setAddress(next);
      setDir(next);
      setQuery('');
      setRev((n) => n + 1);
    } catch (e) {
      setError(message(e));
    }
  };
  useEffect(() => {
    let live = true;
    setError('');
    setFiles(undefined);
    if (client)
      void directory(client, dir).then(
        (entries) => {
          if (live)
            setFiles(
              entries.filter(
                (item) => item.isDirectory || (item.isFile && /\.json$/i.test(item.fileName)),
              ),
            );
        },
        (e) => {
          if (live) setError(message(e));
        },
      );
    return () => {
      live = false;
    };
  }, [client, dir, rev]);
  const visible = files?.filter((f) =>
    f.fileName.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <View style={{ gap: 10 }}>
      <Field
        label="远端目录"
        value={address}
        testID="catalog-folder"
        onChangeText={setAddress}
        onSubmitEditing={() => visit(address)}
        tail={<Action label="前往" onPress={() => visit(address)} />}
      />
      <MenuRow
        testID="catalog-up"
        icon={ArrowUp}
        title="上一级目录"
        disabled={dir === '/'}
        onPress={() => visit(parentDirectory(dir))}
        tail={null}
      />
      {files && files.length > 10 ? (
        <Field label="筛选" value={query} onChangeText={setQuery} placeholder="搜索当前目录" />
      ) : null}
      {error ? (
        <NoticeBar text={error} danger />
      ) : !visible ? (
        <ActivityIndicator />
      ) : !visible.length ? (
        <Caption>没有匹配的目录或 JSON 文件。</Caption>
      ) : (
        visible.slice(0, 100).map((item) => {
          const file = absolutePath(dir + '/' + item.fileName);
          return (
            <MenuRow
              key={item.fileName}
              title={item.fileName}
              icon={item.isDirectory ? Folder : FileJson}
              testID={'browse-' + item.fileName}
              tail={item.isDirectory ? undefined : path === file ? <Check size={18} /> : null}
              onPress={() => (item.isDirectory ? visit(file) : choose(file))}
            />
          );
        })
      )}
      {visible && visible.length > 100 ? (
        <Caption>显示前 100 项。输入名称可以缩小范围。</Caption>
      ) : null}
    </View>
  );
}
