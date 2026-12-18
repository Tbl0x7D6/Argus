import { Pressable, Text, View } from 'react-native';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Folder,
  Pin,
  Plus,
} from 'lucide-react-native';
import { active, project, title } from '../../core/history';
import type { Group, ThreadRow } from '../../core/sidebar';
import { IconButton, common, useColors } from '../parts';
import { relativeTime } from './time';

export function WorkspaceHeader({
  group,
  folded,
  showPaths,
  toggle,
  create,
}: {
  group: Group;
  folded: boolean;
  showPaths: boolean;
  toggle?: () => void;
  create?: () => void;
}) {
  const c = useColors(),
    Chevron = folded ? ChevronRight : ChevronDown;
  const { ws, name, cwd, rows } = group;
  return (
    <View style={[common.row, { marginTop: 9, paddingLeft: 3 }]}>
      <Pressable
        disabled={!toggle}
        onPress={toggle}
        testID={'workspace-' + ws.host.id + '-' + cwd}
        accessibilityRole="button"
        accessibilityState={{ expanded: !folded }}
        accessibilityLabel={ws.host.label + '，' + (cwd || name) + '，' + rows.length + ' 个会话'}
        style={({ pressed }) => [
          common.fill,
          common.row,
          { minHeight: 44, gap: 7, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        {toggle ? <Chevron size={14} color={c.muted} /> : null}
        <Folder size={16} strokeWidth={1.8} color={c.sub} />
        <View style={common.fill}>
          <View style={[common.row, { gap: 8 }]}>
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{ flexShrink: 1, fontSize: 15, fontWeight: '600', color: c.fg }}
            >
              {showPaths ? project(cwd) : name}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 12, maxWidth: '44%', color: c.muted }}>
              {ws.host.label}
            </Text>
          </View>
          {showPaths && cwd ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={[common.small, { color: c.sub, paddingTop: 3 }]}
            >
              {cwd}
            </Text>
          ) : null}
        </View>
        {folded ? <Text style={[common.small, { color: c.sub }]}>{rows.length}</Text> : null}
      </Pressable>
      {create ? (
        <IconButton
          icon={Plus}
          size={17}
          label={'在 ' + name + ' 中新对话'}
          testID={'new-in-' + ws.host.id + '-' + cwd}
          disabled={ws.snapshot().status !== 'ready'}
          onPress={create}
          style={{ width: 38, height: 42 }}
          color={c.sub}
        />
      ) : null}
    </View>
  );
}

type Props = {
  item: ThreadRow;
  index: number;
  selected: boolean;
  showPaths: boolean;
  open: () => void;
  menu: () => void;
  sorting: boolean;
  up?: () => void;
  down?: () => void;
};

export function ConversationRow({
  item,
  index,
  selected,
  showPaths,
  open,
  menu,
  sorting,
  up,
  down,
}: Props) {
  const c = useColors(),
    { thread, ws } = item;
  const ready = ws.snapshot().status === 'ready';
  const name = title(thread);
  const flags = thread.status?.activeFlags ?? [];
  const pending = flags.some((flag) => flag.toLowerCase().includes('waiting'));
  const running = active(thread);
  const status = !ready
    ? '离线'
    : pending
      ? flags.includes('waitingOnUserInput')
        ? '等待回答'
        : '等待确认'
      : running
        ? '进行中'
        : relativeTime(thread.updatedAt);
  const pinned = item.order != null;
  return (
    <View
      style={[
        common.row,
        { borderRadius: 13, backgroundColor: selected ? c.active : 'transparent' },
      ]}
    >
      <Pressable
        onPress={open}
        onLongPress={menu}
        disabled={!ready || sorting}
        testID={'thread-' + index}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={[name, ws.host.label, thread.cwd || project(), status].join('，')}
        accessibilityHint="长按打开会话菜单"
        style={({ pressed }) => [
          common.row,
          common.fill,
          {
            gap: 7,
            minHeight: 44,
            paddingVertical: 7,
            paddingLeft: pinned ? 12 : 24,
            opacity: ready ? (pressed ? 0.55 : 1) : 0.55,
          },
        ]}
      >
        {pinned ? <Pin size={14} strokeWidth={1.8} color={c.sub} /> : null}
        <View style={common.fill}>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 15.5,
              lineHeight: 21,
              fontWeight: selected ? '600' : '400',
              color: c.fg,
            }}
          >
            {name}
          </Text>
          {pinned ? (
            <Text
              style={{ fontSize: 12, color: c.sub, marginTop: 3 }}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {ws.host.label} · {showPaths && thread.cwd ? thread.cwd : project(thread.cwd)}
            </Text>
          ) : null}
        </View>
        {!sorting ? (
          <Text style={{ fontSize: 12, color: pending ? c.red : running ? c.green : c.muted }}>
            {status}
          </Text>
        ) : null}
      </Pressable>
      {sorting ? (
        <>
          <IconButton
            icon={ArrowUp}
            size={17}
            testID={'pin-up-' + index}
            label={'上移 ' + name}
            disabled={!up}
            onPress={() => up?.()}
            style={{ width: 38 }}
          />
          <IconButton
            icon={ArrowDown}
            size={17}
            testID={'pin-down-' + index}
            label={'下移 ' + name}
            disabled={!down}
            onPress={() => down?.()}
            style={{ width: 38 }}
          />
        </>
      ) : (
        <IconButton
          icon={Ellipsis}
          label={name + ' 的操作'}
          size={17}
          color={c.muted}
          style={{ width: 36, height: 41 }}
          testID={'thread-actions-' + index}
          onPress={menu}
        />
      )}
    </View>
  );
}
