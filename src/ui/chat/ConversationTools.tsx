import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  GitBranch,
  History,
  LockKeyhole,
  Plus,
  Shield,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react-native';
import Svg, { Circle } from 'react-native-svg';
import type { Chat, ChatState } from '../../core/chat';
import { active, title, type Thread } from '../../core/history';
import {
  permissionOptions,
  permissionLabel,
  usageDisplay,
  type Permission,
} from '../../core/permissions';
import { message } from '../../core/transport';
import type { Workspace } from '../../core/workspace';
import {
  Action,
  Caption,
  IconButton,
  MenuRow,
  NoticeBar,
  Rule,
  Sheet,
  common,
  useColors,
} from '../parts';

export function confirmArchive(ws: Workspace, thread: Thread, restore = false, after?: () => void) {
  if (!restore && active(thread)) {
    Alert.alert('会话正在运行', '请等这一轮结束，或手动停止后再归档。');
    return;
  }
  const verb = restore ? '恢复' : '归档';
  const noun = thread.attachedToThreadId ? '侧边会话' : '会话';
  Alert.alert(
    verb + noun + '？',
    '「' +
      title(thread).slice(0, 68) +
      '」\n' +
      (restore
        ? '将在远端恢复这条' + noun + '。'
        : '会保存在远端的「已归档」列表中，随时可以恢复。'),
    [
      { text: '取消', style: 'cancel' },
      {
        text: verb,
        onPress: () => {
          void ws
            .archive(thread, restore)
            .then(() => after?.())
            .catch((e) => Alert.alert(verb + '失败', message(e)));
        },
      },
    ],
  );
}
export function SideSwitcher({ ws, open }: { ws: Workspace; open: () => void }) {
  const c = useColors(),
    state = useSyncExternalStore(ws.subscribe, ws.snapshot);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0, maxHeight: 46 }}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 7, paddingBottom: 8 }}
    >
      <Pressable
        testID="side-list"
        accessibilityRole="button"
        accessibilityLabel="管理侧边会话"
        onPress={open}
        style={[
          common.row,
          {
            borderRadius: 18,
            paddingHorizontal: 11,
            gap: 6,
            backgroundColor: c.fill,
            minHeight: 34,
          },
        ]}
      >
        <GitBranch size={14} color={c.sub} />
        <Text style={{ fontSize: 13, fontWeight: '500', color: c.sub }}>侧聊</Text>
        <ChevronDown size={13} color={c.muted} />
      </Pressable>
      {state.sides.map((side, index) => {
        const selected = state.side?.id === side.id;
        return (
          <Pressable
            key={side.id}
            testID={'side-tab-' + index}
            onPress={() => {
              if (selected) ws.closeSide();
              else ws.side('', side);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            style={[
              common.row,
              {
                paddingHorizontal: 12,
                maxWidth: 194,
                gap: 6,
                borderRadius: 18,
                backgroundColor: selected ? c.button : c.bg,
                borderWidth: 1,
                borderColor: selected ? c.button : c.line,
              },
            ]}
          >
            {active(side) ? (
              <View style={{ backgroundColor: c.green, width: 7, height: 7, borderRadius: 5 }} />
            ) : null}
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                color: selected ? c.onButton : c.fg,
                fontSize: 13,
                fontWeight: '500',
              }}
            >
              {title(side)}
            </Text>
          </Pressable>
        );
      })}
      <IconButton
        label="新建侧边会话"
        icon={Plus}
        size={17}
        testID="new-side"
        onPress={() => ws.side()}
        style={{ width: 35, height: 34 }}
      />
    </ScrollView>
  );
}

export function SideSheet({ ws, close }: { ws: Workspace; close: () => void }) {
  const c = useColors(),
    [archived, setArchived] = useState(false);
  const state = useSyncExternalStore(ws.subscribe, ws.snapshot);
  useEffect(() => {
    void ws.listSides(archived);
  }, [archived, ws]);
  const sides = archived ? state.archivedSides : state.sides;
  return (
    <Sheet title="侧边会话" close={close}>
      <MenuRow
        title="新建侧边会话"
        subtitle="继承当前上下文，单独保存后续消息"
        icon={Plus}
        testID="create-side"
        onPress={() => {
          close();
          ws.side();
        }}
      />
      <Rule />
      <View
        style={[
          common.row,
          { justifyContent: 'space-between', marginHorizontal: 8, minHeight: 50 },
        ]}
      >
        <Caption>{archived ? '已归档' : '当前会话的侧聊'}</Caption>
        <Action
          testID="toggle-side-archive"
          label={archived ? '返回侧聊' : '已归档'}
          onPress={() => setArchived(!archived)}
        />
      </View>
      {state.sideError ? (
        <NoticeBar
          danger
          text={state.sideError}
          action={<Action label="重试" onPress={() => void ws.listSides(archived)} />}
        />
      ) : null}
      {sides.map((t, i) => (
        <View key={t.id} style={[common.row, { gap: 2 }]}>
          <View style={common.fill}>
            <MenuRow
              icon={archived ? History : GitBranch}
              testID={'saved-side-' + i}
              title={title(t)}
              subtitle={active(t) ? '进行中' : undefined}
              selected={state.side?.id === t.id}
              tail={null}
              onPress={() => {
                if (archived) confirmArchive(ws, t, true);
                else {
                  close();
                  ws.side('', t);
                }
              }}
            />
          </View>
          <IconButton
            icon={archived ? ArchiveRestore : Archive}
            size={18}
            color={c.sub}
            label={archived ? '恢复侧聊' : '归档侧聊'}
            testID={'archive-side-' + i}
            onPress={() => confirmArchive(ws, t, archived)}
          />
        </View>
      ))}
      {state.fetchingSides ? (
        <ActivityIndicator style={{ padding: 14 }} color={c.muted} />
      ) : !sides.length && !state.sideError ? (
        <View style={{ padding: 16 }}>
          <Caption>
            {archived ? '还没有归档的侧聊。' : '发送第一条消息后，侧聊会保存在这里。'}
          </Caption>
        </View>
      ) : null}
      {(archived ? state.archivedSideCursor : state.sideCursor) ? (
        <Action
          label="加载更多"
          onPress={() => void ws.listSides(archived, true)}
          disabled={state.fetchingSides}
        />
      ) : null}
    </Sheet>
  );
}

export function PermissionChoices({
  current,
  side,
  locked,
  scope,
  remoteLabel,
  apply,
}: {
  current?: string;
  side?: boolean;
  locked?: boolean;
  scope: string;
  remoteLabel?: string;
  apply: (permission?: Permission) => void;
}) {
  const c = useColors();
  return (
    <>
      {!side ? (
        <MenuRow
          title="跟随远端"
          icon={Shield}
          disabled={locked}
          subtitle={remoteLabel ?? '使用远端默认设置'}
          testID="mode-remote"
          onPress={() => apply()}
          tail={!current ? <Check size={18} color={c.fg} /> : null}
        />
      ) : null}
      {permissionOptions.map((option) => {
        const chosen = option.id === current || option.sandboxPolicy.type === current;
        return (
          <MenuRow
            key={option.id}
            title={option.title}
            subtitle={option.detail}
            testID={'mode-' + option.id}
            disabled={locked}
            selected={chosen}
            icon={
              option.id === 'full'
                ? ShieldAlert
                : option.id === 'workspace'
                  ? ShieldCheck
                  : LockKeyhole
            }
            tail={chosen ? <Check size={18} color={c.accent} /> : null}
            onPress={() => {
              if (option.id === 'full' && !chosen)
                Alert.alert('允许 Full Access？', option.detail + ' ' + scope, [
                  { text: '取消', style: 'cancel' },
                  { text: '允许', style: 'destructive', onPress: () => apply(option.id) },
                ]);
              else apply(option.id);
            }}
          />
        );
      })}
    </>
  );
}

export function PermissionSheet({ chat, close }: { chat: Chat; close: () => void }) {
  const s = useSyncExternalStore(chat.subscribe, chat.snapshot);
  const initial = chat.isSide && !chat.id ? 'read' : undefined;
  const current = s.permission || s.sandbox || initial;
  const apply = (value?: Permission) => {
    chat.setPermission(value);
    close();
  };
  const locked = s.busy || s.running || chat.closed;
  return (
    <Sheet title={chat.isSide ? '侧聊权限' : '会话权限'} close={close}>
      <View style={{ marginHorizontal: 10, marginBottom: 12 }}>
        <Caption>
          {locked
            ? '这一轮结束后可切换权限。'
            : '选择将在下次发送时生效，影响此会话的后续轮次。远端策略仍然有效。'}
        </Caption>
      </View>
      <PermissionChoices
        current={current}
        side={!!initial}
        locked={locked}
        scope={'此选择仅用于当前' + (chat.isSide ? '侧聊' : '会话') + '。'}
        remoteLabel={
          s.sandbox ? '上次报告为' + permissionLabel(s.sandbox) : '保留会话已有的权限设置'
        }
        apply={apply}
      />
      {s.permission ? <Action label="取消待应用的更改" onPress={() => apply()} /> : null}
    </Sheet>
  );
}
export function PermissionButton({
  chat,
  state,
  open,
  showLabel,
}: {
  chat: Chat;
  state: ChatState;
  open: () => void;
  showLabel: boolean;
}) {
  const c = useColors(),
    value = state.permission || state.sandbox || (chat.isSide && !chat.id ? 'read' : undefined),
    label = permissionLabel(value);
  const full = label === 'Full Access';
  const Glyph = full
    ? ShieldAlert
    : label === '只读'
      ? LockKeyhole
      : label === '工作区'
        ? ShieldCheck
        : Shield;
  const color = full ? c.red : c.sub;
  return (
    <Pressable
      testID={chat.isSide ? 'side-permissions' : 'permissions'}
      accessibilityRole="button"
      accessibilityLabel={'权限 · ' + label + (state.permission ? ' · 下一轮生效' : '')}
      onPress={open}
      style={({ pressed }) => [
        common.row,
        common.center,
        {
          height: 40,
          minWidth: 36,
          gap: 4,
          paddingHorizontal: 6,
          borderRadius: 18,
          backgroundColor: pressed ? c.fill : 'transparent',
        },
      ]}
    >
      <Glyph size={18} color={color} strokeWidth={1.8} />
      {showLabel ? <Text style={{ fontSize: 12.5, color }}>{label}</Text> : null}
      {state.permission ? (
        <View
          style={{
            position: 'absolute',
            top: 6,
            right: 3,
            borderRadius: 4,
            width: 6,
            height: 6,
            backgroundColor: color,
          }}
        />
      ) : null}
    </Pressable>
  );
}

export function UsageRing({ state, open }: { state: ChatState; open: () => void }) {
  const c = useColors(),
    { ratio, label, detail } = usageDisplay(state),
    stroke = ratio != null && ratio >= 0.9 ? c.red : c.sub;
  const length = 2 * Math.PI * 8;
  return (
    <Pressable
      accessibilityLabel={'上下文已用 ' + label + ' · ' + detail}
      accessibilityRole="button"
      testID={state.sideOf ? 'side-context-usage' : 'context-usage'}
      onPress={open}
      style={({ pressed }) => [
        common.center,
        {
          height: 39,
          width: 35,
          borderRadius: 20,
          backgroundColor: pressed ? c.fill : 'transparent',
        },
      ]}
    >
      <Svg width={22} height={22} viewBox="0 0 22 22">
        <Circle
          cx={11}
          cy={11}
          r={8}
          fill="none"
          stroke={ratio == null ? c.faint : c.line}
          strokeWidth={ratio == null ? 1.6 : 2.65}
          strokeDasharray={ratio == null ? [2, 2] : undefined}
        />
        {ratio != null && ratio > 0 ? (
          <Circle
            cx={11}
            cy={11}
            r={8}
            strokeWidth={2.65}
            fill="none"
            stroke={stroke}
            strokeLinecap="round"
            strokeDasharray={[length, length]}
            strokeDashoffset={length * (1 - ratio)}
            transform="rotate(-90 11 11)"
          />
        ) : null}
      </Svg>
    </Pressable>
  );
}
