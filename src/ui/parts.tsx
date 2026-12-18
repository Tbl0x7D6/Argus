import React, { type ReactNode } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
  type TextInputProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Host, Picker, Switch } from '@expo/ui';
import { preferences } from '../platform/native';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Info,
  X,
  type LucideIcon,
} from 'lucide-react-native';

const light = {
  dark: false,
  bg: '#ffffff',
  rail: '#F7F7F8',
  fill: '#F1F2F4',
  active: '#E7E9ED',
  line: '#E2E4E8',
  fg: '#16171A',
  sub: '#60656E',
  muted: '#797F88',
  faint: '#A1A5AC',
  accent: '#1964C7',
  tint: '#EAF2FF',
  button: '#1A1B1E',
  onButton: '#FFFFFF',
  green: '#168965',
  red: '#BE342E',
  danger: '#FFF1F0',
  shade: '#0D142552',
};
const dark: typeof light = {
  dark: true,
  bg: '#191A1D',
  rail: '#131416',
  fill: '#282A2E',
  active: '#33363B',
  line: '#393B40',
  fg: '#F0F1F4',
  sub: '#B7BAC1',
  muted: '#989DA7',
  faint: '#737986',
  accent: '#87B7FF',
  tint: '#223550',
  button: '#F3F3F4',
  onButton: '#191A1D',
  green: '#50CA9A',
  red: '#FF9085',
  danger: '#412625',
  shade: '#00000099',
};
export const useColors = () => (useColorScheme() === 'dark' ? dark : light);
export const usePreferences = () =>
  React.useSyncExternalStore(preferences.subscribe, preferences.snapshot);
export const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
export const ios = Platform.OS === 'ios';

export function useKeyboardHeight() {
  const [height, setHeight] = React.useState(Keyboard.metrics()?.height ?? 0);
  React.useEffect(() => {
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
export const common = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '600', letterSpacing: -0.25 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 13, lineHeight: 19 },
  h1: { fontSize: 30, lineHeight: 38, fontWeight: '700', letterSpacing: -0.8 },
});
export function IconButton({
  icon: Icon,
  label,
  onPress,
  color,
  selected,
  disabled,
  filled,
  size = 21,
  style,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
  filled?: boolean;
  size?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={3}
      style={({ pressed }) => [
        common.center,
        {
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: filled ? c.button : selected ? c.tint : pressed ? c.fill : 'transparent',
          opacity: disabled ? 0.4 : pressed ? 0.72 : 1,
        },
        style,
      ]}
    >
      <Icon
        size={size}
        strokeWidth={1.85}
        color={color ?? (filled ? c.onButton : selected ? c.accent : c.fg)}
      />
    </Pressable>
  );
}

export function Primary({
  label,
  onPress,
  disabled,
  busy,
  icon: Icon,
  secondary,
  testID,
  danger,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  icon?: LucideIcon;
  secondary?: boolean;
  testID?: string;
  danger?: boolean;
}) {
  const c = useColors();
  const color = danger ? c.red : secondary ? c.fg : c.onButton;
  return (
    <Pressable
      accessibilityRole="button"
      testID={testID}
      accessibilityLabel={label}
      disabled={disabled || busy}
      onPress={onPress}
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [
        common.row,
        common.center,
        {
          borderRadius: 26,
          minHeight: 51,
          gap: 8,
          paddingHorizontal: 18,
          backgroundColor: danger ? c.danger : secondary ? c.fill : c.button,
          opacity: pressed ? 0.72 : disabled ? 0.48 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : Icon ? (
        <Icon size={19} strokeWidth={2} color={color} />
      ) : null}
      <Text style={{ fontSize: 16, fontWeight: '600', color }}>{label}</Text>
    </Pressable>
  );
}

// Each host is a real SwiftUI or Compose subtree. Leave the surrounding
// scrolling/keyboard layout to React Native to preserve a single focus chain.
export function Action({
  label,
  onPress,
  disabled,
  plain = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  plain?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <View style={[common.center, { minHeight: 44 }]}>
      <Host seedColor={c.accent} colorScheme={c.dark ? 'dark' : 'light'} matchContents>
        <Button
          label={label}
          testID={testID}
          variant={plain ? 'text' : 'outlined'}
          disabled={disabled}
          onPress={onPress}
        />
      </Host>
    </View>
  );
}
export function Toggle({
  label,
  subtitle,
  onChange,
  value,
  disabled,
  testID,
}: {
  label: string;
  subtitle?: string;
  onChange: (v: boolean) => void;
  value: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <View style={[common.row, { minHeight: 52, gap: 16 }]}>
      <View style={[common.fill, { paddingVertical: 8 }]}>
        <Text style={[common.body, { color: c.fg }]}>{label}</Text>
        {subtitle ? (
          <Text numberOfLines={1} ellipsizeMode="middle" style={[common.small, { color: c.sub }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Host
        matchContents
        seedColor={c.accent}
        colorScheme={c.dark ? 'dark' : 'light'}
        accessibilityLabel={label}
      >
        <Switch testID={testID} value={value} onValueChange={onChange} disabled={disabled} />
      </Host>
    </View>
  );
}
export function Choose({
  label,
  value,
  options,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <View style={[common.row, { minHeight: 52, gap: 8 }]}>
      <Text style={[common.fill, common.body, { color: c.fg }]}>{label}</Text>
      <Host
        seedColor={c.accent}
        colorScheme={c.dark ? 'dark' : 'light'}
        matchContents={ios ? true : { vertical: true }}
        style={ios ? { maxWidth: '68%' } : { width: '51%' }}
      >
        <Picker
          selectedValue={value}
          onValueChange={onChange}
          enabled={!disabled}
          testID={testID}
          accessibilityLabel={label}
        >
          {options.map((option) => (
            <Picker.Item key={option.value} {...option} />
          ))}
        </Picker>
      </Host>
    </View>
  );
}
const RevealField = React.createContext<() => void>(() => {});

export function Field({
  label,
  tail,
  style,
  ...props
}: TextInputProps & {
  label: string;
  tail?: ReactNode;
  ref?: React.Ref<React.ComponentRef<typeof TextInput>>;
}) {
  const c = useColors();
  const [focused, setFocused] = React.useState(false);
  const reveal = React.useContext(RevealField);
  return (
    <View style={{ gap: 7 }}>
      <Text style={{ fontSize: 14, color: c.sub, fontWeight: '500' }}>{label}</Text>
      <View
        style={[
          common.row,
          {
            minHeight: 51,
            backgroundColor: c.fill,
            borderWidth: 1,
            borderColor: focused ? c.accent : 'transparent',
            borderRadius: 15,
            paddingHorizontal: 14,
            gap: 6,
          },
        ]}
      >
        <TextInput
          disableFullscreenUI
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          accessibilityLabel={label}
          placeholderTextColor={c.muted}
          selectionColor={c.accent}
          keyboardAppearance={c.dark ? 'dark' : 'light'}
          {...props}
          onFocus={(e) => {
            setFocused(true);
            reveal();
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[
            common.fill,
            {
              fontSize: 16,
              color: c.fg,
              padding: 0,
              paddingVertical: 12,
              opacity: props.editable === false ? 0.62 : 1,
            },
            style,
          ]}
        />
        {tail}
      </View>
    </View>
  );
}

export function NoticeBar({
  text,
  danger = false,
  close,
  action,
}: {
  text: string;
  danger?: boolean;
  close?: () => void;
  action?: ReactNode;
}) {
  const c = useColors();
  const Glyph = danger ? CircleAlert : Info;
  return (
    <View
      style={[
        common.row,
        {
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 14,
          backgroundColor: danger ? c.danger : c.fill,
          gap: 9,
        },
      ]}
    >
      <Glyph size={17} color={danger ? c.red : c.sub} />
      <Text style={[common.small, common.fill, { color: danger ? c.red : c.sub }]} selectable>
        {text}
      </Text>
      {action}
      {close ? (
        <IconButton
          label="关闭提示"
          icon={X}
          onPress={close}
          size={16}
          style={{ width: 32, height: 34 }}
        />
      ) : null}
    </View>
  );
}
export function MenuRow({
  icon: Icon,
  title,
  subtitle,
  onPress,
  tail,
  danger,
  selected,
  disabled,
  testID,
}: {
  icon?: LucideIcon;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  tail?: ReactNode;
  danger?: boolean;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  const fg = danger ? c.red : selected ? c.accent : c.fg;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [
        common.row,
        {
          gap: 13,
          minHeight: 52,
          paddingVertical: 10,
          paddingHorizontal: 10,
          borderRadius: 14,
          backgroundColor: pressed ? c.fill : selected ? c.tint : 'transparent',
          opacity: disabled ? 0.4 : 1,
        },
      ]}
    >
      {Icon ? <Icon size={20} color={fg} strokeWidth={1.8} /> : null}
      <View style={[common.fill, { gap: 3 }]}>
        <Text style={{ fontSize: 16, lineHeight: 21, fontWeight: '500', color: fg }}>{title}</Text>
        {subtitle ? <Text style={[common.small, { color: c.sub }]}>{subtitle}</Text> : null}
      </View>
      {tail === undefined && onPress ? <ChevronRight color={c.faint} size={17} /> : tail}
    </Pressable>
  );
}
export function Sheet({
  title,
  close,
  back,
  page,
  children,
  footer,
  maxWidth = 540,
  disabled,
}: {
  title: string;
  close: () => void;
  back?: () => void;
  page?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: number;
  disabled?: boolean;
}) {
  const c = useColors(),
    insets = useSafeAreaInsets(),
    { width, height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const tablet = width >= 730 && height >= 560;
  const compact = height - keyboard < 335;
  // Android keeps its system bar over the translucent modal in landscape.
  // With the IME open less than 160 dp can remain for the entire sheet.
  const shortAndroid = !ios && compact && !tablet;
  const scrollFooter = shortAndroid && keyboard > 0;
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offset = React.useRef(0);
  const reveal = React.useCallback(() => {
    requestAnimationFrame(() => {
      const field = TextInput.State.currentlyFocusedInput();
      if (!field) return;
      // Use the visible part of the sheet. The keyboard alone does not
      // account for the pinned footer or for validation messages.
      scroller.current?.measureInWindow((_x, top, _w, h) => {
        field.measureInWindow((_left, y, _width, fieldHeight) => {
          if (!h || !fieldHeight || field !== TextInput.State.currentlyFocusedInput()) return;
          const below = y + fieldHeight + 12 - (top + h);
          const above = y - top - 8;
          const dy = below > 0 ? below : above < 0 ? above : 0;
          if (dy)
            scroller.current?.scrollTo({ y: Math.max(0, offset.current + dy), animated: true });
        });
      });
    });
  }, []);
  React.useEffect(() => {
    const listener = Keyboard.addListener('keyboardDidShow', reveal);
    return () => listener.remove();
  }, [reveal]);
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={disabled ? () => {} : (back ?? close)}
      supportedOrientations={['portrait', 'landscape', 'portrait-upside-down']}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: tablet ? 'center' : 'flex-end',
          paddingTop: compact ? (shortAndroid ? insets.top : 0) : Math.max(16, insets.top + 8),
        }}
      >
        <Pressable
          onPress={disabled ? undefined : close}
          accessibilityLabel="收起"
          style={[StyleSheet.absoluteFill, { backgroundColor: c.shade }]}
        />
        <View
          style={{
            backgroundColor: c.bg,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            borderBottomLeftRadius: tablet ? 26 : 0,
            borderBottomRightRadius: tablet ? 26 : 0,
            maxHeight: tablet ? '88%' : '100%',
            width: '100%',
            maxWidth: tablet ? maxWidth : undefined,
            paddingBottom: keyboard
              ? compact
                ? 4
                : 12
              : tablet
                ? 20
                : Math.max(14, insets.bottom),
            paddingHorizontal: tablet ? 6 : Math.max(insets.left, insets.right),
            overflow: 'hidden',
          }}
        >
          {!tablet && !compact ? (
            <View
              style={{
                alignSelf: 'center',
                width: 37,
                height: 4,
                borderRadius: 3,
                marginTop: 8,
                backgroundColor: c.line,
              }}
            />
          ) : null}
          <View
            style={[
              common.row,
              {
                paddingLeft: 22,
                paddingRight: 12,
                minHeight: compact ? 44 : 60,
                paddingTop: tablet ? 8 : 0,
              },
            ]}
          >
            {back ? (
              <IconButton
                testID="sheet-back"
                icon={ChevronLeft}
                label="返回"
                onPress={back}
                style={{ marginLeft: -14 }}
              />
            ) : null}
            <Text numberOfLines={1} style={[common.title, common.fill, { color: c.fg }]}>
              {title}
            </Text>
            <IconButton icon={X} label="关闭" onPress={close} disabled={disabled} size={19} />
          </View>
          <ScrollView
            key={page}
            ref={scroller}
            style={{ flexShrink: 1 }}
            scrollEventThrottle={16}
            onScroll={(event) => {
              offset.current = event.nativeEvent.contentOffset.y;
            }}
            onLayout={keyboard ? reveal : undefined}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 15 }}
          >
            <RevealField.Provider value={reveal}>{children}</RevealField.Provider>
            {scrollFooter && footer ? <View style={{ paddingTop: 10 }}>{footer}</View> : null}
          </ScrollView>
          {!scrollFooter && footer ? (
            <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>{footer}</View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function Rule() {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line }} />;
}
export function Caption({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={[common.small, { color: c.sub }]}>{children}</Text>;
}
