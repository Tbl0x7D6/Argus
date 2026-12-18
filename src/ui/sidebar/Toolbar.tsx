import { useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import {
  ChevronDown,
  FolderOpen,
  Globe,
  RefreshCw,
  Search,
  Settings2,
  SquarePen,
  SquareTerminal,
  X,
} from 'lucide-react-native';
import type { Sessions } from '../../core/sessions';
import type { Workspace } from '../../core/workspace';
import { useTools } from '../tools/ToolProvider';
import { canChat, HostPicker, online } from '../HostPicker';
import { IconButton, common, useColors } from '../parts';

export type SidebarProps = {
  sessions: Sessions;
  ws: Workspace;
  connect: () => void;
  settings: () => void;
  newChat: (ws: Workspace, cwd?: string) => void;
  preferred?: Workspace;
  terminal: (ws: Workspace) => void;
  wide: boolean;
};

export function Toolbar({ sessions, connect, newChat, preferred, wide }: SidebarProps) {
  const c = useColors();
  const { search, archived, connections } = sessions.snapshot();
  const [text, setText] = useState(search);
  const fetching = connections.some((item) => item.snapshot().fetching);
  const count = connections.filter(online).length;
  const tint = wide ? c.active : c.fill;
  useEffect(() => {
    if (text.trim() === search) return;
    const timer = setTimeout(() => void sessions.list(text.trim(), archived), 250);
    return () => clearTimeout(timer);
  }, [text, search, archived, sessions]);

  return (
    <>
      <View style={[common.row, { paddingLeft: 17, paddingRight: 9, paddingTop: 6, gap: 10 }]}>
        <Text
          style={{
            fontSize: 23,
            lineHeight: 32,
            fontWeight: '700',
            letterSpacing: -0.5,
            color: c.fg,
          }}
          accessibilityRole="header"
        >
          会话
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'管理连接，' + count + ' 台在线'}
          testID="manage"
          onPress={connect}
          style={({ pressed }) => [
            common.center,
            { flexShrink: 1, minHeight: 44, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <View
            style={[
              common.row,
              {
                paddingLeft: 10,
                paddingRight: 8,
                paddingVertical: 5,
                borderRadius: 16,
                gap: 6,
                backgroundColor: tint,
              },
            ]}
          >
            <View
              style={{
                width: 7,
                height: 7,
                backgroundColor: count ? c.green : c.muted,
                borderRadius: 4,
              }}
            />
            <Text
              numberOfLines={1}
              style={{ flexShrink: 1, fontSize: 13, fontWeight: '500', color: c.sub }}
            >
              {count ? count + ' 台在线' : '连接'}
            </Text>
            <ChevronDown size={13} color={c.sub} />
          </View>
        </Pressable>
        <View style={common.fill} />
        <IconButton
          icon={SquarePen}
          label="新对话"
          testID="new"
          onPress={() => preferred && newChat(preferred)}
          disabled={!preferred}
        />
      </View>
      <View
        style={[
          common.row,
          {
            backgroundColor: tint,
            borderRadius: 14,
            paddingLeft: 12,
            marginHorizontal: 15,
            marginTop: 7,
            marginBottom: 7,
            gap: 8,
          },
        ]}
      >
        <Search size={17} color={c.muted} />
        <TextInput
          disableFullscreenUI
          placeholder="搜索所有会话"
          testID="search"
          accessibilityLabel="搜索会话"
          value={text}
          onChangeText={setText}
          placeholderTextColor={c.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          onSubmitEditing={() => void sessions.list(text.trim(), archived)}
          style={[
            common.fill,
            { minHeight: 41, fontSize: 15.5, color: c.fg, paddingVertical: 6, paddingRight: 8 },
          ]}
        />
        {text ? (
          <IconButton
            icon={X}
            label="清空搜索"
            size={16}
            onPress={() => {
              setText('');
              Keyboard.dismiss();
            }}
          />
        ) : null}
      </View>
      <View style={[common.row, { paddingHorizontal: 14, gap: 3 }]}>
        {['最近', '已归档'].map((label, i) => {
          const selected = archived === (i === 1);
          return (
            <Pressable
              key={label}
              testID={i ? 'archived' : 'recent'}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              hitSlop={4}
              onPress={() => void sessions.list(text.trim(), i === 1)}
              style={{
                backgroundColor: selected ? tint : 'transparent',
                borderRadius: 17,
                paddingVertical: 7,
                paddingHorizontal: 12,
              }}
            >
              <Text
                style={{
                  color: selected ? c.fg : c.sub,
                  fontSize: 14,
                  fontWeight: selected ? '600' : '400',
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
        <View style={common.fill} />
        {fetching ? (
          <ActivityIndicator style={{ width: 40, height: 40 }} color={c.muted} />
        ) : (
          <IconButton
            icon={RefreshCw}
            size={16}
            color={c.sub}
            label="刷新会话"
            style={{ width: 40, height: 40 }}
            onPress={() => void sessions.list()}
          />
        )}
      </View>
    </>
  );
}

const shortcuts = [
  { kind: 'files', label: '文件', icon: FolderOpen, testID: 'host-files' },
  { kind: 'browser', label: '浏览器', icon: Globe, testID: 'host-browser' },
  { kind: 'terminal', label: '终端', icon: SquareTerminal, testID: 'terminal' },
] as const;
type Shortcut = (typeof shortcuts)[number];

export function Footer({ sessions, terminal, settings }: SidebarProps) {
  const c = useColors();
  const tools = useTools();
  const [picker, setPicker] = useState<Shortcut>();
  const connected = sessions.snapshot().connections.filter(online);
  const targets = (tool: Shortcut) =>
    tool.kind === 'files' ? connected.filter(canChat) : connected;

  function open(tool: Shortcut, target: Workspace) {
    setPicker(undefined);
    if (tool.kind === 'terminal') terminal(target);
    else tools.openOnHost(tool.kind, target);
  }
  return (
    <View
      style={[
        common.row,
        { marginHorizontal: 13, borderTopWidth: 0.5, borderTopColor: c.line, paddingTop: 3 },
      ]}
    >
      <Pressable
        onPress={settings}
        testID="settings"
        accessibilityRole="button"
        style={({ pressed }) => [
          common.row,
          common.fill,
          { gap: 8, paddingLeft: 7, minHeight: 46, opacity: pressed ? 0.55 : 1 },
        ]}
      >
        <Settings2 size={19} color={c.sub} />
        <Text numberOfLines={1} style={{ fontSize: 15, color: c.fg, fontWeight: '500' }}>
          设置
        </Text>
      </Pressable>
      {shortcuts.map((tool) => {
        const hosts = targets(tool);
        return (
          <IconButton
            key={tool.kind}
            testID={tool.testID}
            icon={tool.icon}
            label={tool.label}
            color={c.sub}
            size={19}
            disabled={!hosts.length}
            onPress={() => {
              Keyboard.dismiss();
              if (hosts.length === 1) open(tool, hosts[0]!);
              else setPicker(tool);
            }}
          />
        );
      })}
      {picker ? (
        <HostPicker
          title={picker.label + ' · 选择主机'}
          hosts={targets(picker)}
          select={(target) => open(picker, target)}
          close={() => setPicker(undefined)}
        />
      ) : null}
    </View>
  );
}
