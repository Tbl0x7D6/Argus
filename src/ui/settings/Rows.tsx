import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { common, useColors } from '../parts';

export function SettingsGroup({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      {title ? (
        <View
          style={[
            common.row,
            { justifyContent: 'space-between', paddingHorizontal: 6, minHeight: 28 },
          ]}
        >
          <Text style={[common.small, { color: c.sub, fontWeight: '600' }]}>{title}</Text>
          {action}
        </View>
      ) : null}
      <View
        style={{
          backgroundColor: c.rail,
          borderRadius: 18,
          paddingHorizontal: 5,
          paddingVertical: 2,
        }}
      >
        {children}
      </View>
    </View>
  );
}

export function Setting({
  title,
  value,
  icon: Icon,
  open,
  testID,
}: {
  title: string;
  value: string;
  icon: LucideIcon;
  open: () => void;
  testID: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title + '，' + value}
      onPress={open}
      style={({ pressed }) => [
        common.row,
        {
          minHeight: 53,
          paddingVertical: 10,
          paddingHorizontal: 10,
          gap: 9,
          borderRadius: 14,
          backgroundColor: pressed ? c.fill : 'transparent',
        },
      ]}
    >
      <Icon size={18} strokeWidth={1.8} color={c.sub} />
      <Text style={{ fontSize: 16, color: c.fg }}>{title}</Text>
      <Text
        style={[common.fill, { textAlign: 'right', fontSize: 14, lineHeight: 19, color: c.sub }]}
        numberOfLines={2}
      >
        {value}
      </Text>
      <ChevronRight size={16} color={c.faint} />
    </Pressable>
  );
}
