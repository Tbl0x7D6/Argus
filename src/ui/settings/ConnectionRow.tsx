import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ellipsis, Monitor } from 'lucide-react-native';
import { endpoint, type Host } from '../../core/hosts';
import type { Workspace } from '../../core/workspace';
import { online } from '../HostPicker';
import { IconButton, common, useColors } from '../parts';

type Props = {
  host: Host;
  ws?: Workspace;
  busy: boolean;
  disabled: boolean;
  open: (inline: boolean) => void;
  cancel: () => void;
  disconnect: (ws: Workspace) => void;
  edit?: () => void;
};

export function ConnectionRow({ host, ws, busy, disabled, open, cancel, disconnect, edit }: Props) {
  const c = useColors();
  const status = ws?.snapshot().status;
  const connected = !!ws && online(ws);
  const pending = busy || (!!ws && !connected && status !== 'offline');
  const secondary = !!ws || busy;
  const action = pending ? '取消' : connected ? '断开' : ws ? '关闭' : '连接';
  const label = busy
    ? '正在连接'
    : status === 'terminal'
      ? '仅 SSH'
      : connected
        ? '已连接'
        : pending
          ? '正在重连'
          : ws
            ? '已断开，轻点重连'
            : '未连接';
  const address = endpoint(host);
  const inactive = disabled || busy;
  return (
    <View style={[common.row, { minHeight: 76, paddingVertical: 4 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[host.label, address, label].join('，')}
        accessibilityHint={connected ? '查看会话' : '连接到这台主机'}
        accessibilityState={{ disabled: inactive, busy: pending }}
        testID={'connect-' + host.id}
        onPress={() => open(false)}
        disabled={inactive}
        style={({ pressed }) => [
          common.fill,
          common.row,
          {
            minHeight: 64,
            paddingHorizontal: 10,
            gap: 11,
            borderRadius: 14,
            backgroundColor: pressed ? c.fill : 'transparent',
          },
        ]}
      >
        <View
          style={[
            common.center,
            { width: 36, height: 36, borderRadius: 11, backgroundColor: c.fill },
          ]}
        >
          {pending ? (
            <ActivityIndicator color={c.sub} />
          ) : (
            <Monitor size={19} color={connected ? c.fg : c.sub} strokeWidth={1.7} />
          )}
          {connected ? (
            <View
              style={{
                position: 'absolute',
                bottom: -1,
                right: -1,
                width: 12,
                height: 12,
                borderWidth: 2,
                borderRadius: 6,
                borderColor: c.rail,
                backgroundColor: c.green,
              }}
            />
          ) : null}
        </View>
        <View style={[common.fill, { gap: 2 }]}>
          <Text
            style={{ fontWeight: '600', fontSize: 16, lineHeight: 22, color: c.fg }}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {host.label}
          </Text>
          <Text style={[common.small, { color: c.sub }]} numberOfLines={1} ellipsizeMode="middle">
            {pending || (ws && status !== 'ready') ? label : address}
          </Text>
        </View>
      </Pressable>
      <Pressable
        testID={(busy ? 'cancel-' : ws ? 'disconnect-' : 'open-') + host.id}
        accessibilityRole="button"
        accessibilityLabel={action + ' ' + host.label}
        accessibilityState={{ disabled }}
        onPress={busy ? cancel : ws ? () => disconnect(ws) : () => open(true)}
        disabled={disabled}
        style={({ pressed }) => [
          common.center,
          { minHeight: 44, minWidth: 60, opacity: disabled ? 0.45 : pressed ? 0.55 : 1 },
        ]}
      >
        <View
          style={{
            minWidth: 56,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 18,
            alignItems: 'center',
            backgroundColor: secondary ? (c.dark ? c.fill : c.bg) : c.tint,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: secondary ? c.line : 'transparent',
          }}
        >
          <Text
            style={{
              fontSize: 14,
              fontWeight: '600',
              lineHeight: 19,
              color: secondary ? c.sub : c.accent,
            }}
          >
            {action}
          </Text>
        </View>
      </Pressable>
      {edit ? (
        <IconButton
          icon={Ellipsis}
          testID={'edit-host-' + host.id}
          label={'编辑 ' + host.label}
          color={c.sub}
          size={18}
          onPress={edit}
          disabled={inactive}
        />
      ) : (
        <View style={{ width: 10 }} />
      )}
    </View>
  );
}
