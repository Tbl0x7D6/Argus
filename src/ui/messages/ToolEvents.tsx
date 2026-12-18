import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useRecyclingState } from '@shopify/flash-list';
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CornerDownRight,
  FileDiff,
  SquareTerminal,
  Wrench,
} from 'lucide-react-native';
import type { Row } from '../../core/timeline';
import { toolFailed, type ToolGroup } from '../../core/toolGroups';
import { common, mono, useColors } from '../parts';

export function ToolSummary({
  group,
  toggle,
}: {
  group: ToolGroup;
  toggle: (group: ToolGroup) => void;
}) {
  const c = useColors();
  const Chevron = group.expanded ? ChevronDown : ChevronRight;
  const detail = group.count + ' 次调用';
  const failures = group.failed ? group.failed + ' 项失败' : '';
  return (
    <Pressable
      testID="tool-group"
      accessibilityRole="button"
      accessibilityState={{ expanded: group.expanded }}
      accessibilityLabel={[group.expanded ? '收起' : '展开', detail, group.label, failures]
        .filter(Boolean)
        .join('，')}
      onPress={() => toggle(group)}
      style={({ pressed }) => [
        common.row,
        {
          minHeight: 42,
          gap: 8,
          paddingVertical: 8,
          borderRadius: 9,
          backgroundColor: pressed ? c.fill : 'transparent',
        },
      ]}
    >
      {group.live ? (
        <ActivityIndicator size="small" color={c.muted} />
      ) : (
        <Wrench size={15} color={c.sub} strokeWidth={1.7} />
      )}
      <Text numberOfLines={1} style={{ fontSize: 13.5, color: c.sub, flexShrink: 1 }}>
        {group.label}
      </Text>
      <Text numberOfLines={1} style={{ color: c.muted, fontSize: 12.5 }}>
        {detail}
      </Text>
      {failures ? (
        <View style={[common.row, { gap: 3 }]}>
          <CircleAlert color={c.red} size={14} />
          <Text style={{ fontSize: 12, color: c.red }}>{group.failed}</Text>
        </View>
      ) : null}
      <Chevron size={15} color={c.muted} />
    </Pressable>
  );
}

export function Tool({ row }: { row: Row }) {
  const [open, setOpen] = useRecyclingState(false, [row.key]);
  const c = useColors();
  const failed = toolFailed(row);
  const Glyph = failed
    ? CircleAlert
    : row.kind === 'command'
      ? SquareTerminal
      : row.kind === 'thought'
        ? CornerDownRight
        : row.kind === 'changes'
          ? FileDiff
          : Wrench;
  const label = row.label || (row.kind === 'thought' ? '思考摘要' : '工具调用');
  const detail = [row.kind === 'command' ? label : '', row.text].filter(Boolean).join('\n\n');
  const fg = failed ? c.red : c.sub;
  if (!detail && row.kind === 'thought') return null;
  return (
    <View style={{ paddingVertical: 1 }}>
      <Pressable
        disabled={!detail}
        testID="tool-step"
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [
          common.row,
          {
            gap: 9,
            minHeight: 38,
            paddingVertical: 8,
            borderRadius: 9,
            backgroundColor: pressed ? c.fill : 'transparent',
          },
        ]}
      >
        {row.live ? (
          <ActivityIndicator size="small" color={c.muted} />
        ) : (
          <Glyph size={16} color={fg} strokeWidth={1.75} />
        )}
        <Text
          style={{
            fontSize: 13.5,
            lineHeight: 19,
            color: fg,
            flexShrink: 1,
            fontFamily: row.kind === 'command' ? mono : undefined,
          }}
          numberOfLines={1}
        >
          {label}
        </Text>
        {!!detail &&
          (open ? (
            <ChevronDown size={15} color={c.muted} />
          ) : (
            <ChevronRight size={15} color={c.muted} />
          ))}
      </Pressable>
      {open ? (
        <View style={{ backgroundColor: c.rail, borderRadius: 13, padding: 13, marginBottom: 9 }}>
          <ScrollView horizontal={row.kind !== 'thought'} nestedScrollEnabled>
            <Text
              selectable
              style={{
                color: c.fg,
                fontSize: row.kind === 'thought' ? 15 : 13,
                lineHeight: 21,
                fontFamily: row.kind === 'thought' ? undefined : mono,
              }}
            >
              {detail}
            </Text>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
