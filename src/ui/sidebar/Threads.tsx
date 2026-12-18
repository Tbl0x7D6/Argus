import { useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, FlatList, Keyboard, RefreshControl, Text, View } from 'react-native';
import { Archive, ArrowDown, ArrowUp, History, Pin, PinOff, Plus } from 'lucide-react-native';
import { title } from '../../core/history';
import type { PinAction } from '../../core/hosts';
import { sidebar, sidebarRows, type SidebarRow, type ThreadRow } from '../../core/sidebar';
import { message } from '../../core/transport';
import { confirmArchive } from '../chat/ConversationTools';
import {
  Action,
  Caption,
  MenuRow,
  NoticeBar,
  Primary,
  Sheet,
  common,
  useColors,
  usePreferences,
} from '../parts';
import { ConversationRow, WorkspaceHeader } from './Rows';
import { Footer, Toolbar, type SidebarProps } from './Toolbar';

function toggle(set: Set<string>, key: string) {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

export function Threads(props: SidebarProps) {
  const { sessions, ws, newChat, wide, preferred } = props;
  const c = useColors();
  const prefs = usePreferences();
  const snapshot = useSyncExternalStore(sessions.subscribe, sessions.snapshot);
  const { connections, archived, search } = snapshot;
  const [folded, setFolded] = useState(new Set<string>());
  const [expanded, setExpanded] = useState(new Set<string>());
  const [menu, setMenu] = useState<ThreadRow>();
  const [sort, setSort] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [moving, setMoving] = useState(false);

  const sections = useMemo(() => sidebar(connections, search, archived), [snapshot]);
  const { pins } = sections;
  const rows = useMemo(
    () => sidebarRows(sections, folded, expanded, prefs.groupLimit, search),
    [sections, folded, expanded, prefs.groupLimit, search],
  );
  const fetching = connections.some((other) => other.snapshot().fetching);
  const hasMore = connections.some(
    (other) => other.snapshot().status === 'ready' && other.snapshot().cursor,
  );

  async function change(item: ThreadRow, action: PinAction) {
    if (moving) return;
    setMoving(true);
    setMenu(undefined);
    try {
      await sessions.pin(item.ws, item.thread.id, action);
    } catch (err) {
      Alert.alert('未能更新置顶', message(err));
    } finally {
      setMoving(false);
    }
  }
  function move(item: ThreadRow, direction: number) {
    if (item.order == null || moving) return;
    const index = pins.findIndex((p) => p.key === item.key);
    const other = pins[index + direction];
    if (index < 0 || !other) return;
    return () =>
      void change(item, { swap: { hostId: other.ws.host.id, threadId: other.thread.id } });
  }
  function select(item: ThreadRow) {
    Keyboard.dismiss();
    if (archived) return confirmArchive(item.ws, item.thread, true);
    sessions.focus(item.ws, item.thread);
  }
  function renderRow({ item, index }: { item: SidebarRow; index: number }) {
    switch (item.kind) {
      case 'pins':
        return (
          <View style={[common.row, { marginLeft: 11, minHeight: 37 }]}>
            <Text style={[common.small, common.fill, { color: c.sub, fontWeight: '600' }]}>
              置顶
            </Text>
            {pins.length > 1 ? (
              <Action
                testID="sort-pins"
                label={sort ? '完成' : '排序'}
                plain
                onPress={() => setSort(!sort)}
              />
            ) : null}
          </View>
        );
      case 'group':
        return (
          <WorkspaceHeader
            group={item}
            folded={!search && folded.has(item.key)}
            showPaths={prefs.showPaths}
            toggle={search ? undefined : () => setFolded((prev) => toggle(prev, item.key))}
            create={archived ? undefined : () => newChat(item.ws, item.cwd)}
          />
        );
      case 'more':
        return (
          <View style={{ alignItems: 'flex-start', marginLeft: 13 }}>
            <Action
              plain
              label={item.remaining ? '再显示 ' + item.remaining + ' 条' : '收起'}
              onPress={() => setExpanded((prev) => toggle(prev, item.group.key))}
            />
          </View>
        );
      case 'thread':
        return (
          <ConversationRow
            item={item}
            index={index}
            showPaths={prefs.showPaths}
            selected={ws === item.ws && ws.snapshot().main?.id === item.thread.id}
            sorting={sort && pins.length > 1 && item.order != null}
            up={move(item, -1)}
            down={move(item, 1)}
            open={() => select(item)}
            menu={() => (archived ? select(item) : setMenu(item))}
          />
        );
    }
  }
  return (
    <View style={[common.fill, { backgroundColor: wide ? c.rail : c.bg }]}>
      <Toolbar {...props} />
      <FlatList
        data={rows}
        keyExtractor={(item) => item.key}
        renderItem={renderRow}
        style={common.fill}
        contentContainerStyle={{ paddingHorizontal: 9, paddingBottom: 18, flexGrow: 1 }}
        initialNumToRender={24}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={c.sub}
            onRefresh={() => {
              setRefreshing(true);
              void sessions.list().finally(() => setRefreshing(false));
            }}
          />
        }
        ListHeaderComponent={
          <>
            {connections.map((other) => {
              const state = other.snapshot();
              const terminal = state.status === 'terminal';
              const offline = state.status === 'offline';
              const retrying = state.status === 'retrying' || state.status === 'connecting';
              if (!offline && !terminal && !retrying && !state.listError) return null;
              const label = retrying
                ? '正在重新连接…'
                : (state.listError ?? state.error ?? (terminal ? '仅 SSH 已连接' : '已断开'));
              return (
                <View style={{ margin: 6 }} key={other.sessionKey}>
                  <NoticeBar
                    danger={!terminal && !retrying}
                    text={other.host.label + ' · ' + label}
                    action={
                      retrying ? undefined : (
                        <Action
                          label="重试"
                          onPress={() =>
                            state.status === 'ready' ? void other.list() : other.retryNow()
                          }
                        />
                      )
                    }
                  />
                </View>
              );
            })}
          </>
        }
        ListEmptyComponent={
          !fetching && preferred && !preferred.snapshot().listError ? (
            <View style={[common.center, { gap: 12, marginTop: 40, paddingHorizontal: 22 }]}>
              <History color={c.muted} size={26} strokeWidth={1.6} />
              <Caption>
                {search ? '没有匹配的会话' : archived ? '暂无已归档会话' : '开始第一段对话'}
              </Caption>
              {!search && !archived ? (
                <Primary label="新对话" icon={Plus} onPress={() => newChat(preferred)} />
              ) : null}
            </View>
          ) : undefined
        }
        ListFooterComponent={
          hasMore ? (
            <View style={common.center}>
              <Action
                label="加载更早的会话"
                onPress={() => void sessions.list(search, archived, true)}
                disabled={fetching}
              />
            </View>
          ) : undefined
        }
      />
      <Footer {...props} />
      {menu ? (
        <Sheet title="会话操作" close={() => setMenu(undefined)}>
          <View style={{ paddingHorizontal: 11, gap: 5, paddingBottom: 10 }}>
            <Text style={[common.body, { color: c.fg, fontWeight: '600' }]} numberOfLines={2}>
              {title(menu.thread)}
            </Text>
            <Caption>
              {menu.ws.host.label} · {menu.thread.cwd || '默认目录'}
            </Caption>
          </View>
          <MenuRow
            testID="pin-thread"
            icon={menu.order == null ? Pin : PinOff}
            title={menu.order == null ? '置顶会话' : '取消置顶'}
            disabled={moving}
            tail={null}
            onPress={() => void change(menu, menu.order == null ? 'pin' : 'unpin')}
          />
          {move(menu, -1) ? (
            <MenuRow title="上移" icon={ArrowUp} onPress={move(menu, -1)} tail={null} />
          ) : null}
          {move(menu, 1) ? (
            <MenuRow title="下移" icon={ArrowDown} onPress={move(menu, 1)} tail={null} />
          ) : null}
          <MenuRow
            testID="archive-thread"
            title="归档会话"
            icon={Archive}
            disabled={menu.ws.snapshot().status !== 'ready'}
            tail={null}
            onPress={() => {
              setMenu(undefined);
              setTimeout(() => confirmArchive(menu.ws, menu.thread), 300);
            }}
          />
        </Sheet>
      ) : null}
    </View>
  );
}
