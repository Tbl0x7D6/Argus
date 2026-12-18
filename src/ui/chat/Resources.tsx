import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import {
  AtSign,
  Boxes,
  ClipboardPaste,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as Picture,
  Link,
  MessageSquare,
  Plug,
  Puzzle,
  SquareTerminal,
  X,
} from 'lucide-react-native';
import {
  chatMatches,
  fileMatches,
  remoteResources,
  type Attachment,
  type Mention,
} from '../../core/resources';
import type { Chat } from '../../core/chat';
import type { Workspace } from '../../core/workspace';
import type { Call } from '../../core/rpc';
import { maxImageBytes } from '../../core/files';
import { inlineImage } from '../../core/media';
import { Caption, IconButton, MenuRow, Rule, Sheet, common, useColors } from '../parts';

const icons = {
  file: FileText,
  folder: Folder,
  thread: MessageSquare,
  plugin: Puzzle,
  skill: Boxes,
  app: Plug,
  link: Link,
};
export async function pickImage(chat: Chat, paste = false) {
  try {
    if (paste) {
      const value = await Clipboard.getImageAsync({ format: 'png' });
      if (!value) throw new Error('剪贴板里没有图片。');
      chat.attach({ kind: 'image', name: '粘贴的图片', uri: inlineImage(value.data) });
      return;
    }
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return;
    const asset = result.assets[0]!,
      file = new File(asset.uri);
    try {
      if (file.size > maxImageBytes) throw new Error('请选择 8 MB 以内的图片。');
      chat.attach({ kind: 'image', name: asset.name, uri: inlineImage(await file.base64()) });
    } finally {
      if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/')) && file.exists) file.delete();
    }
  } catch (e) {
    chat.showError(e);
  }
}
export function AddSheet({ close, run }: { close: () => void; run: (key: string) => void }) {
  return (
    <Sheet title="添加与工具" close={close}>
      <MenuRow
        icon={Picture}
        title="从文件选取图片"
        subtitle="PNG、JPEG、GIF 或 WebP，合计 8 MB 以内"
        testID="add-image"
        onPress={() => run('image')}
      />
      <MenuRow
        icon={ClipboardPaste}
        title="粘贴图片"
        testID="paste-image"
        onPress={() => run('paste')}
      />
      <MenuRow
        icon={AtSign}
        title="引用资源"
        subtitle="文件、会话、技能、插件和应用"
        testID="mention"
        onPress={() => run('mention')}
      />
      <Rule />
      <MenuRow
        icon={FolderOpen}
        title="文件"
        testID="open-files"
        subtitle="查看远端项目"
        onPress={() => run('files')}
      />
      <MenuRow
        icon={Globe}
        title="浏览器"
        testID="open-browser"
        subtitle="打开网页或预览 localhost"
        onPress={() => run('browser')}
      />
      <MenuRow
        icon={SquareTerminal}
        title="终端"
        testID="open-terminal"
        onPress={() => run('terminal')}
      />
    </Sheet>
  );
}
export function AttachmentBar({
  items,
  remove,
  inline = false,
}: {
  items: Attachment[];
  remove: (index: number) => void;
  inline?: boolean;
}) {
  const c = useColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={{ maxHeight: 60, flexGrow: 0 }}
      contentContainerStyle={{ paddingTop: inline ? 0 : 7, gap: 7, paddingHorizontal: 5 }}
    >
      {items.map((item, i) => {
        const Glyph = item.kind === 'image' ? Picture : icons[item.kind];
        return (
          <View
            key={i}
            style={[
              common.row,
              {
                gap: 6,
                backgroundColor: c.fill,
                paddingLeft: item.kind === 'image' ? 3 : 9,
                borderRadius: 14,
                maxWidth: inline ? 145 : 216,
                height: item.kind === 'image' ? 50 : 40,
              },
            ]}
          >
            {item.kind === 'image' ? (
              <Image
                style={{ width: 44, height: 44, borderRadius: 11 }}
                source={{ uri: item.uri }}
              />
            ) : (
              <Glyph size={16} color={c.sub} />
            )}
            <Text style={{ fontSize: 13, color: c.fg, flexShrink: 1 }} numberOfLines={1}>
              {item.name}
            </Text>
            <IconButton
              icon={X}
              label={'移除 ' + item.name}
              testID={'remove-attachment-' + i}
              size={14}
              style={{ width: 33, height: 37 }}
              onPress={() => remove(i)}
            />
          </View>
        );
      })}
    </ScrollView>
  );
}
type Category = 'file' | 'thread' | 'skill' | 'plugin' | 'app';
const tabs = [
  ['all', '全部'],
  ['file', '文件'],
  ['thread', '会话'],
  ['skill', '技能'],
  ['plugin', '插件'],
  ['app', '应用'],
] as const;
type Group = { items: Mention[]; loading?: boolean; failed?: boolean };
const empty: Group = { items: [], loading: true };
const catalog = new WeakMap<Call, Map<string, { expires: number; value: Promise<Mention[]> }>>();
function lookup(rpc: Call, kind: 'app' | 'skill' | 'plugin', cwd?: string, threadId?: string) {
  const key = JSON.stringify([kind, cwd, kind === 'app' ? threadId : undefined]);
  let cache = catalog.get(rpc);
  if (!cache) {
    cache = new Map();
    catalog.set(rpc, cache);
  }
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  if (cache.size >= 20) cache.delete(cache.keys().next().value!);
  const value = remoteResources(rpc, kind, cwd, threadId).catch((error) => {
    cache!.delete(key);
    throw error;
  });
  cache.set(key, { expires: Date.now() + 60000, value });
  return value;
}
export function MentionPicker({
  ws,
  chat,
  query,
  maxHeight,
  select,
  close,
}: {
  ws: Workspace;
  chat: Chat;
  query: string;
  maxHeight: number;
  select: (item: Mention) => void;
  close: () => void;
}) {
  const c = useColors(),
    rpc = ws.client,
    cwd = chat.snapshot().cwd,
    threadId = chat.id;
  const [tab, setTab] = useState<Category | 'all'>('all');
  const [matches, setMatches] = useState<Record<Category, Group>>({
    file: empty,
    thread: empty,
    skill: empty,
    plugin: empty,
    app: empty,
  });
  useEffect(() => {
    if (!rpc) return;
    let live = true;
    const update = (kind: Category, group: Group) => {
      if (live) setMatches((prev) => ({ ...prev, [kind]: group }));
    };
    const search = (kind: Category, job: Promise<Mention[]>) =>
      void job
        .then((items) => update(kind, { items }))
        .catch(() => update(kind, { items: [], failed: true }));
    for (const kind of ['file', 'thread', 'skill', 'plugin', 'app'] as const) update(kind, empty);
    const timer = setTimeout(
      () => {
        if (cwd) search('file', fileMatches(rpc, cwd, query, 'argus-' + chat.viewId));
        else update('file', { items: [] });
        search('thread', chatMatches(rpc, threadId, query));
        for (const kind of ['skill', 'plugin', 'app'] as const)
          search(
            kind,
            lookup(rpc, kind, cwd, threadId).then((rows) =>
              rows.filter((item) =>
                [item.name, item.detail].join(' ').toLowerCase().includes(query.toLowerCase()),
              ),
            ),
          );
      },
      query ? 170 : 45,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [rpc, cwd, threadId, query, chat]);
  const horizontal = maxHeight < 100;
  const { items, loading, failed } = useMemo(() => {
    if (!horizontal && tab !== 'all') return matches[tab];
    const groups = Object.values(matches);
    // Mix the first results so a large project does not bury recent chats.
    const items = groups
      .flatMap((g) => g.items.slice(0, 3))
      .concat(groups.flatMap((g) => g.items.slice(3, 9)));
    return { items, loading: groups.some((g) => g.loading), failed: groups.every((g) => g.failed) };
  }, [matches, tab, horizontal]);
  return (
    <View
      style={{
        maxHeight,
        flexDirection: horizontal ? 'row' : 'column',
        alignItems: horizontal ? 'center' : 'stretch',
        flexShrink: 1,
        borderRadius: 19,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.bg,
        overflow: 'hidden',
      }}
    >
      {!horizontal ? (
        <>
          <View style={[common.row, { paddingLeft: 6, paddingRight: 2, paddingVertical: 3 }]}>
            <ScrollView
              horizontal
              style={common.fill}
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
            >
              {tabs.map(([id, label]) => (
                <Pressable
                  key={id}
                  testID={'mention-' + id}
                  onPress={() => setTab(id)}
                  style={[
                    common.center,
                    {
                      paddingHorizontal: 9,
                      minHeight: 32,
                      borderRadius: 16,
                      backgroundColor: tab === id ? c.fill : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: tab === id ? '600' : '400',
                      color: tab === id ? c.fg : c.sub,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <IconButton
              icon={X}
              size={15}
              label="关闭引用列表"
              onPress={close}
              style={{ width: 34, height: 34 }}
            />
          </View>
          <Rule />
        </>
      ) : null}
      <ScrollView
        key={horizontal ? 'row' : tab}
        horizontal={horizontal}
        showsHorizontalScrollIndicator={false}
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        style={{ flexShrink: 1 }}
        contentContainerStyle={{ padding: horizontal ? 2 : 5 }}
      >
        {items.slice(0, 65).map((item, i) => {
          const Glyph = icons[item.kind];
          return (
            <Pressable
              key={item.path + '-' + i}
              testID={'mention-result-' + i}
              accessibilityRole="button"
              onPress={() => select(item)}
              style={({ pressed }) => [
                common.row,
                {
                  gap: 10,
                  minHeight: horizontal ? 42 : 49,
                  width: horizontal ? 192 : undefined,
                  paddingHorizontal: 11,
                  paddingVertical: horizontal ? 1 : 5,
                  borderRadius: 13,
                  backgroundColor: pressed ? c.fill : c.bg,
                },
              ]}
            >
              <Glyph color={c.sub} size={18} strokeWidth={1.65} />
              <View style={[common.fill, { gap: 2 }]}>
                <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '500', color: c.fg }}>
                  {item.name}
                </Text>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{ fontSize: 12, color: c.muted }}
                >
                  {item.detail || item.path}
                </Text>
              </View>
            </Pressable>
          );
        })}
        {!items.length ? (
          <View style={[common.center, { paddingVertical: 14 }]}>
            {loading ? (
              <ActivityIndicator color={c.sub} />
            ) : (
              <Caption>
                {!horizontal && tab === 'file' && !cwd
                  ? '请先选定项目目录'
                  : failed
                    ? '远端暂时无法提供这类资源'
                    : '没有匹配的资源'}
              </Caption>
            )}
          </View>
        ) : null}
      </ScrollView>
      {horizontal ? (
        <IconButton
          icon={X}
          size={15}
          label="关闭引用列表"
          onPress={close}
          style={{ width: 36, height: 42 }}
        />
      ) : null}
    </View>
  );
}
