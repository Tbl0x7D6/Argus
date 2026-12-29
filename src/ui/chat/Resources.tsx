import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  AtSign,
  Boxes,
  ClipboardPaste,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as Picture,
  Images,
  Link,
  MessageSquare,
  Plug,
  Puzzle,
  Quote,
  SquareTerminal,
  X,
} from 'lucide-react-native';
import {
  chatMatches,
  fileMatches,
  remoteResources,
  type Attachment,
  type Mention,
  type PickedImage,
} from '../../core/resources';
import type { Chat } from '../../core/chat';
import type { Workspace } from '../../core/workspace';
import type { Call } from '../../core/rpc';
import { message } from '../../core/transport';
import {
  pastedImages,
  pickImages,
  type ImagePasteEvent,
  type ImageSource,
} from '../../platform/images';
import { Caption, IconButton, MenuRow, Rule, Sheet, common, useColors } from '../parts';
import { Lightbox } from '../messages/Media';
import { QuoteSheet } from '../messages/Selection';

const icons = {
  file: FileText,
  folder: Folder,
  thread: MessageSquare,
  plugin: Puzzle,
  skill: Boxes,
  app: Plug,
  link: Link,
  quote: Quote,
};

export function useImageAttachments(chat: Chat) {
  const [jobs, setJobs] = useState(0);
  const [error, setError] = useState<string>();
  const clear = () => setError(undefined);
  function begin() {
    clear();
    setJobs((n) => n + 1);
  }
  // Clipboard pastes can overlap while a large photo is still being decoded.
  async function finish(read: () => PickedImage[] | Promise<PickedImage[]>) {
    try {
      const items = await read();
      if (items.length) chat.attach(...items);
    } catch (e) {
      setError(message(e));
    } finally {
      setJobs((n) => Math.max(0, n - 1));
    }
  }
  function pick(source: ImageSource) {
    if (jobs) return;
    Keyboard.dismiss();
    begin();
    void finish(() => pickImages(source, chat.snapshot().attachments.length));
  }
  function paste({ nativeEvent }: ImagePasteEvent) {
    if ('pending' in nativeEvent) begin();
    else void finish(() => pastedImages(nativeEvent));
  }
  return { busy: jobs > 0, pick, paste, error, clear };
}

export function AddSheet({ close, run }: { close: () => void; run: (key: string) => void }) {
  return (
    <Sheet title="添加与工具" close={close}>
      <MenuRow
        icon={Images}
        title="从相册选择"
        subtitle="可多选，图片合计不超过 8 MB"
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
        icon={Picture}
        title="从文件选取图片"
        testID="add-image-file"
        onPress={() => run('image-file')}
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
  annotate,
  inline = false,
}: {
  items: Attachment[];
  remove: (index: number) => void;
  annotate: (id: string, note: string) => void;
  inline?: boolean;
}) {
  const c = useColors();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [preview, setPreview] = useState<string | PickedImage>();
  const quote = items.find((item) => item.kind === 'quote' && item.id === preview);
  return (
    <>
      <ScrollView
        ref={scroll}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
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
              key={item.kind === 'quote' ? item.id : i}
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
              {item.kind === 'quote' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'查看引用 ' + item.name}
                  accessibilityHint={item.response ? '可为这段引用添加备注' : undefined}
                  testID={'quote-' + i}
                  style={[common.row, { flexShrink: 1, gap: 6, height: 40 }]}
                  onPress={() => setPreview(item.id)}
                >
                  <Quote size={15} color={c.sub} />
                  <View style={{ flexShrink: 1 }}>
                    <Text style={{ fontSize: 13, color: c.fg }} numberOfLines={1}>
                      {item.name}
                    </Text>
                    {item.annotation ? (
                      <Text style={{ fontSize: 11, color: c.sub }} numberOfLines={1}>
                        {item.annotation}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ) : item.kind === 'image' ? (
                <Pressable
                  accessibilityRole="imagebutton"
                  accessibilityLabel={'预览图片 ' + item.name}
                  testID={'preview-image-' + i}
                  onPress={() => setPreview(item)}
                >
                  <Image
                    style={{ width: 44, height: 44, borderRadius: 11 }}
                    source={{ uri: item.uri }}
                  />
                </Pressable>
              ) : (
                <>
                  <Glyph size={16} color={c.sub} />
                  <Text style={{ fontSize: 13, color: c.fg, flexShrink: 1 }} numberOfLines={1}>
                    {item.name}
                  </Text>
                </>
              )}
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
      {typeof preview === 'object' && (
        <Lightbox uri={preview.uri} alt={preview.name} close={() => setPreview(undefined)} />
      )}
      {quote?.kind === 'quote' ? (
        <QuoteSheet
          key={quote.id}
          quote={quote}
          close={() => setPreview(undefined)}
          save={quote.response ? (note) => annotate(quote.id, note) : undefined}
        />
      ) : null}
    </>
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
