import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import * as Clipboard from 'expo-clipboard';
import {
  ChevronDown,
  ClipboardPaste,
  Copy,
  Keyboard as KeyboardIcon,
  KeyboardOff,
  Minus,
  Plus,
  X,
} from 'lucide-react-native';
import { type Workspace } from '../core/workspace';
import { message, type PtyCommand } from '../core/transport';
import { common, IconButton, mono, Primary, useKeyboardHeight } from '../ui/parts';
import html from './generated';

const source = { html, baseUrl: 'about:blank' };
const actions = [
  ['Esc', '\u001b'],
  ['Tab', '\t'],
  ['Ctrl', 'ctrl'],
  ['↑', '\u001b[A'],
  ['↓', '\u001b[B'],
  ['←', '\u001b[D'],
  ['→', '\u001b[C'],
  ['^C', '\u0003'],
  ['^D', '\u0004'],
  ['^Z', '\u001a'],
  ['Home', '\u001b[H'],
  ['End', '\u001b[F'],
  ['PgUp', '\u001b[5~'],
  ['PgDn', '\u001b[6~'],
  ['|', '|'],
  ['~', '~'],
  ['/', '/'],
  ['-', '-'],
  ['↵', '\r'],
] as const;
let next = 0;
export function Terminal({
  ws,
  visible,
  hide,
  close,
}: {
  ws: Workspace;
  visible: boolean;
  hide: () => void;
  close: () => void;
}) {
  const web = useRef<WebView<object>>(null);
  const [id] = useState(() => ++next);
  const keyboard = useKeyboardHeight();
  const shown = useRef(visible);
  shown.current = visible;
  const opened = useRef(false);
  const [phase, setPhase] = useState('正在打开终端…'),
    [failed, setFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [ctrl, setCtrl] = useState(false),
    [hasSelection, setHasSelection] = useState(false);
  const [font, setFont] = useState(13);
  const size = useRef({ cols: 80, rows: 24 });
  const active = useRef(false);
  const bridge = useCallback((type: string, data?: unknown) => {
    web.current?.injectJavaScript(
      'window.argus && window.argus(' +
        JSON.stringify(type) +
        ',' +
        JSON.stringify(data ?? null) +
        '); true;',
    );
  }, []);
  const send = useCallback(
    (command: PtyCommand) => {
      try {
        if (!ws.client) throw new Error('SSH 已断开');
        ws.client.terminal(command);
      } catch (error) {
        setPhase(message(error));
        setFailed(true);
      }
    },
    [ws],
  );

  useEffect(() => {
    let raf: number | undefined;
    const pending: string[] = [];
    ws.onTerminal = (event) => {
      if (event.id !== id) return;
      if (event.kind === 'ptyReady') {
        active.current = true;
        setPhase('');
        ws.terminalOpen = true;
        send({ kind: 'ptyResize', id, ...size.current });
        if (shown.current) bridge('focus');
      }
      if (event.kind === 'ptyData') {
        pending.push(event.data);
        if (raf === undefined)
          raf = requestAnimationFrame(() => {
            raf = undefined;
            bridge('write', pending.splice(0));
          });
      }
      if (event.kind === 'ptyClosed') {
        ws.terminalOpen = false;
        active.current = false;
        setFailed(true);
        setPhase(event.code === 'exit' ? '终端已退出。' : '远端未能打开交互式终端。');
      }
    };
    ws.onTransportClosed = () => {
      active.current = false;
      setFailed(true);
      setPhase('SSH 已断开，终端不会重放之前的输入。');
    };
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      ws.onTerminal = () => {};
      ws.onTransportClosed = () => {};
      ws.terminalOpen = false;
      if (opened.current && ws.client) {
        try {
          ws.client.terminal({ kind: 'ptyClose', id });
        } catch {
          /* link is already down */
        }
      }
    };
  }, [id, ws, bridge, send]);

  useEffect(() => {
    if (!visible || failed) {
      setCtrl(false);
      bridge('blur');
      Keyboard.dismiss();
    } else if (active.current) bridge('focus');
  }, [visible, bridge, failed]);

  function write(data: string) {
    if (!active.current || !visible) return;
    if (ctrl) {
      setCtrl(false);
      if (data.length === 1 && data.charCodeAt(0) < 128) {
        data = data === '?' ? '\x7f' : String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      }
    }
    send({ kind: 'ptyWrite', id, data });
  }
  function onMessage(event: WebViewMessageEvent) {
    let payload;
    try {
      payload = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    const { kind, data } = payload;
    if (kind === 'ready' || kind === 'resize') {
      if (!Number.isInteger(data?.cols) || !Number.isInteger(data?.rows)) return;
      size.current = { cols: data.cols, rows: data.rows };
      if (kind === 'ready' && !opened.current) {
        opened.current = true;
        send({ kind: 'ptyOpen', id, ...size.current });
      } else if (active.current) send({ kind: 'ptyResize', id, ...size.current });
    } else if (kind === 'input' && typeof data === 'string') write(data);
    else if (kind === 'title' && typeof data === 'string') setTitle(data);
    else if (kind === 'selection') setHasSelection(!!data);
    else if (kind === 'copy' && typeof data === 'string' && hasSelection)
      void Clipboard.setStringAsync(data);
  }
  function paste() {
    void Clipboard.getStringAsync().then((text) => {
      if (!text) return;
      if (text.length > 32768) {
        Alert.alert('请分段粘贴', '单次最多可粘贴 32,768 个字符。');
        return;
      }
      if (/[\r\n\x00-\x08\x0b-\x1f\x7f]/.test(text)) {
        Alert.alert('粘贴到终端？', '内容含换行或控制字符，可能直接执行命令。', [
          { text: '取消', style: 'cancel' },
          { text: '粘贴', onPress: () => bridge('paste', text) },
        ]);
      } else bridge('paste', text);
    });
  }
  function changeFont(amount: number) {
    const nextSize = Math.min(21, Math.max(10, font + amount));
    setFont(nextSize);
    bridge('font', nextSize);
  }
  function end() {
    if (!active.current) {
      close();
      return;
    }
    Alert.alert('关闭这个终端？', '关闭 SSH 终端会结束当前 shell。收起可保留终端并返回对话。', [
      { text: '取消', style: 'cancel' },
      { text: '收起', onPress: hide },
      { text: '关闭终端', style: 'destructive', onPress: close },
    ]);
  }
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: '#121417', opacity: visible ? 1 : 0, zIndex: visible ? 3 : -1 },
      ]}
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
    >
      <View
        style={[
          common.row,
          {
            paddingHorizontal: 5,
            minHeight: 49,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderColor: '#3A404B',
          },
        ]}
      >
        <IconButton
          icon={ChevronDown}
          label="收起终端"
          color="#F1F3F6"
          onPress={hide}
          testID="hide-terminal"
        />
        <View style={[common.fill, { gap: 2 }]}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: '#E1E6EF' }} numberOfLines={1}>
            {ws.host.label} · 终端
          </Text>
          {title ? (
            <Text style={{ fontFamily: mono, fontSize: 11, color: '#9FA5B2' }} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
        </View>
        <IconButton
          icon={Minus}
          label="缩小字号"
          color="#D2D8E1"
          size={18}
          onPress={() => changeFont(-1)}
        />
        <IconButton
          icon={Plus}
          label="放大字号"
          color="#D2D8E1"
          size={18}
          onPress={() => changeFont(1)}
        />
        <IconButton icon={X} label="关闭终端" color="#D2D8E1" onPress={end} />
      </View>
      <WebView<object>
        ref={web}
        source={source}
        style={{ flex: 1, backgroundColor: '#121417' }}
        testID="pty"
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={(request) =>
          request.url === 'about:blank' || request.url.startsWith('data:text/html')
        }
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        mediaCapturePermissionGrantType="deny"
        javaScriptEnabled
        domStorageEnabled={false}
        cacheEnabled={false}
        incognito
        allowsLinkPreview={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
        automaticallyAdjustContentInsets={false}
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        scrollEnabled={false}
        nestedScrollEnabled
        overScrollMode="never"
        onMessage={onMessage}
        onRenderProcessGone={() => {
          setPhase('终端显示进程已退出。');
          setFailed(true);
        }}
        onContentProcessDidTerminate={() => {
          setPhase('终端显示进程已退出。');
          setFailed(true);
        }}
        onError={() => {
          setPhase('终端显示失败。');
          setFailed(true);
        }}
      />
      {phase ? (
        <View style={{ padding: 16, gap: 12 }}>
          <Text style={{ color: '#CED5E0' }}>{phase}</Text>
          {failed ? <Primary label="返回" secondary onPress={close} /> : null}
        </View>
      ) : null}
      {!failed ? (
        <View style={[common.row, { backgroundColor: '#1C2026', paddingVertical: 6 }]}>
          <IconButton
            color="#DDE3EF"
            label={keyboard ? '隐藏键盘' : '显示键盘'}
            size={19}
            icon={keyboard ? KeyboardOff : KeyboardIcon}
            onPress={() => bridge(keyboard ? 'blur' : 'focus')}
          />
          <ScrollView
            horizontal
            style={common.fill}
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 5 }}
          >
            {actions.map(([label, code]) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => (code === 'ctrl' ? setCtrl(!ctrl) : write(code))}
                style={({ pressed }) => [
                  common.center,
                  {
                    backgroundColor: pressed || (code === 'ctrl' && ctrl) ? '#345D98' : '#2D323A',
                    paddingHorizontal: 10,
                    height: 40,
                    minWidth: 38,
                    borderRadius: 9,
                  },
                ]}
              >
                <Text
                  style={{
                    color: '#E3E7EF',
                    fontFamily: Platform.OS === 'ios' ? mono : undefined,
                    fontWeight: '500',
                    fontSize: ['↑', '←', '↓', '→'].includes(label) ? 19 : 14,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <IconButton
            label={hasSelection ? '复制' : '粘贴'}
            color="#DDE3EF"
            size={18}
            icon={hasSelection ? Copy : ClipboardPaste}
            onPress={() => (hasSelection ? bridge('copy') : paste())}
          />
        </View>
      ) : null}
    </View>
  );
}
