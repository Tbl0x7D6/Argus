import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  AtSign,
  ChevronRight,
  Copy,
  Download,
  File,
  FileCode2,
  Folder,
  FolderOpen,
  Home,
  Image,
  RefreshCw,
  Search,
  X,
} from 'lucide-react-native';
import {
  absolutePath,
  fileView,
  isImageName,
  isMarkdownName,
  parentDirectory,
  type FileView,
} from '../../core/files';
import { fileMention } from '../../core/resources';
import { message } from '../../core/transport';
import { ImageTile } from '../messages/Media';
import { Markdown } from '../messages/Markdown';
import { DownloadProgress, useSave } from './Download';
import { formatBytes } from '../../core/download';
import {
  Action,
  Caption,
  IconButton,
  NoticeBar,
  Primary,
  Rule,
  common,
  mono,
  useColors,
} from '../parts';
import { Panel, type ToolProps } from './Panel';

export function Files({
  ws,
  initial,
  root,
  close,
  attach,
  openWeb,
}: ToolProps & { root?: string; openWeb: (url: string) => void }) {
  const save = useSave();
  const trail = useRef<string[]>([]);
  const [source, showSource] = useState(false);
  const c = useColors(),
    status = useSyncExternalStore(ws.subscribe, ws.snapshot).status;
  const [path, setPath] = useState(initial || root || ''),
    [address, setAddress] = useState(path);
  const [query, search] = useState(''),
    [hidden, setHidden] = useState(false),
    [revision, retry] = useState(0);
  const [view, setView] = useState<FileView>();
  const change = (target: string, remember = true) => {
    if (remember && target !== path && path) {
      trail.current.push(view?.path || path);
      if (trail.current.length > 50) trail.current.shift();
    }
    Keyboard.dismiss();
    showSource(false);
    setView(undefined);
    setPath(target);
    setAddress(target);
    search('');
    retry((n) => n + 1);
  };
  useEffect(() => {
    let live = true;
    const client = ws.client;
    setView(undefined);
    if (!path || !client || status !== 'ready') return;
    Promise.resolve()
      .then(() => fileView(client, absolutePath(path, root)))
      .then((next) => {
        if (live) {
          setView(next);
          setAddress(next.path);
        }
      })
      .catch((e) => {
        if (live) setView({ path, error: message(e) });
      });
    return () => {
      live = false;
    };
  }, [ws, status, path, root, revision]);
  const up = () => {
    const previous = trail.current.pop();
    if (previous) change(previous, false);
    else close();
  };
  const entries = useMemo(
    () =>
      view?.entries?.filter(
        (e) =>
          (hidden || !e.fileName.startsWith('.')) &&
          e.fileName.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [view, hidden, query],
  );
  const markdown = view?.text != null && isMarkdownName(view.path);
  const picture = useMemo(
    () => (view?.picture ? { kind: 'remote' as const, path: view.path } : undefined),
    [view],
  );
  return (
    <Panel back={up}>
      <View style={[common.row, { paddingVertical: 5, paddingHorizontal: 10, gap: 5 }]}>
        <IconButton
          icon={trail.current.length ? ArrowLeft : ArrowUp}
          label={trail.current.length ? '返回上一页' : '上一级目录'}
          testID="file-up"
          size={19}
          disabled={!trail.current.length && (!path || path === '/')}
          onPress={() =>
            trail.current.length ? up() : change(parentDirectory(view?.path || path), false)
          }
        />
        <View style={common.fill}>
          <Text numberOfLines={1} style={[common.title, { color: c.fg }]}>
            {view?.entries ? '文件' : path.split('/').pop() || '文件'}
          </Text>
          <Text style={{ fontSize: 12.5, color: c.sub }} numberOfLines={1}>
            {ws.host.label} · SSH
            {view?.size != null ? ' · ' + formatBytes(view.size) : ''}
          </Text>
        </View>
        {root ? (
          <IconButton icon={Home} size={19} label="项目根目录" onPress={() => change(root)} />
        ) : null}
        <IconButton
          icon={RefreshCw}
          size={18}
          label="重新读取"
          disabled={!path}
          onPress={() => change(path)}
        />
        <IconButton icon={X} testID="files-close" label="关闭文件" onPress={close} />
      </View>
      <View
        style={[
          common.row,
          {
            marginHorizontal: 16,
            gap: 5,
            borderRadius: 16,
            paddingLeft: 13,
            backgroundColor: c.fill,
            marginBottom: 10,
          },
        ]}
      >
        <FolderOpen color={c.sub} size={18} />
        <TextInput
          testID="file-path"
          value={address}
          onChangeText={setAddress}
          editable={status === 'ready'}
          onSubmitEditing={() => change(address)}
          returnKeyType="go"
          placeholder="远端目录，如 /home/dev/app"
          autoFocus={!path}
          autoCorrect={false}
          autoCapitalize="none"
          placeholderTextColor={c.muted}
          style={[
            common.fill,
            { fontSize: 14, color: c.fg, paddingVertical: 10, fontFamily: mono },
          ]}
        />
        <IconButton
          icon={ArrowRight}
          label="前往此路径"
          size={18}
          onPress={() => change(address)}
          disabled={!address.trim()}
        />
      </View>
      <Rule />
      {markdown ? (
        <View style={[common.row, { justifyContent: 'center', paddingVertical: 9 }]}>
          <View
            style={[common.row, { backgroundColor: c.fill, borderRadius: 12, padding: 3, gap: 2 }]}
          >
            {['预览', '源码'].map((label, i) => {
              const selected = source === (i === 1);
              return (
                <Pressable
                  key={label}
                  testID={i ? 'file-source' : 'file-preview'}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => showSource(i === 1)}
                  style={{
                    backgroundColor: selected ? c.bg : 'transparent',
                    paddingVertical: 7,
                    paddingHorizontal: 24,
                    borderRadius: 10,
                  }}
                >
                  <Text
                    style={{
                      fontWeight: selected ? '600' : '400',
                      color: selected ? c.fg : c.sub,
                      fontSize: 14,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {status !== 'ready' ? (
        <View style={{ padding: 20 }}>
          <NoticeBar text="请重新连接 SSH 和 Codex 服务。" />
        </View>
      ) : !path ? (
        <View style={[common.fill, common.center, { padding: 28, gap: 12 }]}>
          <FolderOpen size={33} color={c.sub} />
          <Caption>输入远端绝对路径，或从会话打开项目目录。</Caption>
        </View>
      ) : !view ? (
        <ActivityIndicator style={common.fill} color={c.sub} />
      ) : view.error ? (
        <View style={{ padding: 18 }}>
          <NoticeBar
            text={view.error}
            danger
            action={<Action label="重试" onPress={() => change(path)} />}
          />
        </View>
      ) : entries ? (
        <>
          <View style={[common.row, { paddingHorizontal: 20, gap: 9, minHeight: 49 }]}>
            <Search size={16} color={c.muted} />
            <TextInput
              accessibilityLabel="筛选当前目录"
              placeholder="筛选当前目录"
              value={query}
              onChangeText={search}
              style={[common.fill, { fontSize: 15, color: c.fg }]}
              placeholderTextColor={c.muted}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Action
              label={hidden ? '收起隐藏项' : '显示隐藏项'}
              onPress={() => setHidden(!hidden)}
            />
          </View>
          <FlatList
            key={view.path}
            style={common.fill}
            contentContainerStyle={{ paddingHorizontal: 13, paddingBottom: 20 }}
            keyboardShouldPersistTaps="handled"
            data={entries}
            keyExtractor={(item) => item.fileName}
            ListEmptyComponent={
              <View style={[common.center, { paddingTop: 50 }]}>
                <Caption>{query ? '没有匹配项' : '当前目录没有可见文件'}</Caption>
              </View>
            }
            renderItem={({ item, index }) => {
              const Glyph = item.isDirectory
                ? Folder
                : isImageName(item.fileName)
                  ? Image
                  : item.isFile
                    ? FileCode2
                    : File;
              const full = absolutePath(item.fileName, view.path);
              return (
                <View style={[common.row, { gap: 4 }]}>
                  <Pressable
                    testID={'file-row-' + index}
                    onPress={() => change(full)}
                    style={({ pressed }) => [
                      common.fill,
                      common.row,
                      {
                        minHeight: 51,
                        paddingHorizontal: 11,
                        gap: 12,
                        borderRadius: 13,
                        backgroundColor: pressed ? c.fill : c.bg,
                      },
                    ]}
                  >
                    <Glyph size={20} strokeWidth={1.7} color={item.isDirectory ? c.fg : c.muted} />
                    <Text numberOfLines={1} style={[common.fill, { fontSize: 16, color: c.fg }]}>
                      {item.fileName}
                    </Text>
                    {item.isDirectory ? <ChevronRight size={16} color={c.faint} /> : null}
                  </Pressable>
                  {item.isFile && !item.isDirectory ? (
                    <IconButton
                      icon={Download}
                      size={17}
                      testID={'file-download-' + index}
                      label={'下载到本地 · ' + item.fileName}
                      color={c.sub}
                      onPress={() => save({ path: full })}
                    />
                  ) : null}
                  {attach ? (
                    <IconButton
                      icon={AtSign}
                      size={17}
                      testID={'file-mention-' + index}
                      color={c.sub}
                      label={'引用' + item.fileName}
                      onPress={() => attach(fileMention(full, item.isDirectory))}
                    />
                  ) : null}
                </View>
              );
            }}
          />
        </>
      ) : (
        <ScrollView
          key={view.path + (source ? 'source' : 'view')}
          style={common.fill}
          contentContainerStyle={{
            padding: 18,
            flexGrow: 1,
            width: '100%',
            maxWidth: markdown && !source ? 820 : undefined,
            alignSelf: 'center',
          }}
        >
          {view.unavailable ? (
            <View
              testID="file-unavailable"
              style={[
                common.fill,
                common.center,
                { gap: 13, paddingHorizontal: 8, paddingVertical: 20 },
              ]}
            >
              <File strokeWidth={1.4} size={38} color={c.muted} />
              <Text
                selectable
                numberOfLines={3}
                style={[common.title, { textAlign: 'center', color: c.fg }]}
              >
                {view.path.split('/').at(-1)}
              </Text>
              <Text style={[common.small, { textAlign: 'center', color: c.sub }]}>
                {view.unavailable}
              </Text>
              <Primary
                testID="download-original"
                label="下载到本地"
                icon={Download}
                onPress={() => save({ path: view.path })}
              />
            </View>
          ) : picture ? (
            <View style={{ alignItems: 'center' }}>
              <ImageTile
                rpc={ws.client}
                source={picture}
                alt={view.path.split('/').pop()}
                preview
              />
            </View>
          ) : markdown && !source && view.text ? (
            <View testID="file-markdown">
              <Markdown
                text={view.text}
                cwd={parentDirectory(view.path)}
                rpc={ws.client}
                openFile={(target) => change(target)}
                openWeb={openWeb}
              />
            </View>
          ) : (
            <Text
              testID="file-text"
              selectable
              style={{ fontFamily: mono, fontSize: 14, lineHeight: 21, color: c.fg }}
            >
              {view.text || '（空文件）'}
            </Text>
          )}
        </ScrollView>
      )}
      <View style={{ flexGrow: view?.error ? 1 : 0 }} />
      <DownloadProgress />
      {view ? (
        <>
          <Rule />
          <View style={[common.row, { paddingHorizontal: 15, paddingTop: 8, gap: 6 }]}>
            <IconButton
              label="复制远端路径"
              icon={Copy}
              size={17}
              onPress={() => void Clipboard.setStringAsync(view.path)}
            />
            <Text numberOfLines={1} style={[common.fill, { fontSize: 13, color: c.sub }]}>
              {entries ? entries.length + ' 项' : '只读预览'}
            </Text>
            {view.file && !view.unavailable ? (
              <IconButton
                testID="download-file"
                icon={Download}
                size={19}
                label="下载到本地"
                onPress={() => save({ path: view.path })}
              />
            ) : null}
            {attach && view.path.startsWith('/') && !view.error ? (
              <Action
                testID="mention-path"
                label={entries ? '引用此目录' : '引用到对话'}
                onPress={() => attach(fileMention(view.path, !!entries))}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </Panel>
  );
}
