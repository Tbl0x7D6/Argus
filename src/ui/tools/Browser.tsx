import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Globe,
  Link,
  LockKeyhole,
  RefreshCw,
  Server,
  X,
} from 'lucide-react-native';
import { WebView } from 'react-native-webview';
import { allowNavigation, destination, type Destination } from '../../core/browser';
import { message } from '../../core/transport';
import {
  Action,
  Caption,
  IconButton,
  MenuRow,
  NoticeBar,
  Primary,
  Rule,
  common,
  useColors,
} from '../parts';
import { Panel, type ToolProps } from './Panel';

type Page = { uri: string; target: Destination; origin?: string };
export function Browser({ ws, initial, close, attach }: ToolProps) {
  const c = useColors(),
    status = useSyncExternalStore(ws.subscribe, ws.snapshot).status;
  const [input, setInput] = useState(initial || ''),
    [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const [nav, setNav] = useState({ back: false, forward: false, url: '', title: '' });
  const typedAddress = useRef(initial || ''),
    editing = useRef(false);
  const updateAddress = useCallback((value: string) => {
    typedAddress.current = value;
    setInput(value);
  }, []);
  const request = useRef(0),
    web = useRef<WebView<object>>(null),
    opening = useRef(false);
  const client = ws.client;
  const stop = useCallback(() => {
    request.current++;
    client?.closePreview();
    setPage(undefined);
    setLoading(false);
    setNav({ back: false, forward: false, url: '', title: '' });
  }, [client]);
  const go = useCallback(
    async (address: string) => {
      stop();
      setError('');
      Keyboard.dismiss();
      const rev = request.current;
      setLoading(true);
      try {
        const target = destination(address);
        editing.current = false;
        updateAddress(target.url);
        if (target.kind === 'web') setPage({ target, uri: target.url });
        else {
          if (!client || !['ready', 'terminal'].includes(ws.snapshot().status))
            throw new Error('请先连接 SSH。');
          const port = await client.openPreview(target.port);
          if (rev !== request.current) return;
          const origin = 'http://127.0.0.1:' + port;
          setPage({ target, uri: origin + target.path, origin });
        }
      } catch (e) {
        if (rev === request.current) {
          setError(message(e));
          setLoading(false);
        }
      }
    },
    [client, ws, stop, updateAddress],
  );
  useEffect(() => {
    if (opening.current) return;
    opening.current = true;
    if (initial && /^https:\/\//i.test(initial)) void go(initial);
  }, [go, initial]);
  useEffect(
    () => () => {
      request.current++;
      client?.closePreview();
    },
    [client],
  );
  useEffect(() => {
    if (page?.origin && status !== 'ready' && status !== 'terminal') {
      stop();
      setError('SSH 预览已关闭。连接后可重新打开。');
    }
  }, [page, stop, status]);
  const exit = () => {
    stop();
    close();
  };
  const current = nav.url || page?.target.url;
  return (
    <Panel
      back={() => {
        if (nav.back) web.current?.goBack();
        else exit();
      }}
    >
      <View style={[common.row, { paddingVertical: 8, paddingHorizontal: 10, gap: 5 }]}>
        <IconButton icon={X} testID="browser-close" label="关闭浏览器" onPress={exit} />
        <View
          style={[
            common.row,
            common.fill,
            { borderRadius: 18, backgroundColor: c.fill, paddingLeft: 12, gap: 7 },
          ]}
        >
          {page?.origin ? (
            <Server size={16} color={c.green} />
          ) : page ? (
            <LockKeyhole size={15} color={c.sub} />
          ) : (
            <Globe size={17} color={c.sub} />
          )}
          <TextInput
            value={input}
            testID="browser-address"
            style={[common.fill, { fontSize: 15, color: c.fg, paddingVertical: 10 }]}
            keyboardType="url"
            autoCapitalize="none"
            selectTextOnFocus
            autoCorrect={false}
            placeholder="网址或 localhost:端口"
            placeholderTextColor={c.muted}
            onChangeText={updateAddress}
            onFocus={() => {
              editing.current = true;
            }}
            onBlur={() => {
              editing.current = false;
            }}
            returnKeyType="go"
            onSubmitEditing={(e) => void go(e.nativeEvent.text)}
          />
          {loading ? (
            <ActivityIndicator style={{ height: 42, width: 40 }} size="small" color={c.sub} />
          ) : (
            <IconButton
              label="打开地址"
              testID="browser-go"
              size={18}
              icon={ArrowRight}
              onPress={() => void go(typedAddress.current)}
              disabled={!input.trim()}
            />
          )}
        </View>
      </View>
      {page?.origin ? (
        <View style={[common.row, { gap: 8, paddingBottom: 8, paddingHorizontal: 19 }]}>
          <Server size={14} color={c.green} />
          <Text style={[common.fill, { color: c.sub, fontSize: 12.5 }]} numberOfLines={1}>
            {ws.host.label} · SSH 预览 · {new URL(page.target.url).host}
          </Text>
        </View>
      ) : null}
      {error ? (
        <View style={{ margin: 12 }}>
          <NoticeBar
            text={error}
            danger
            action={<Action label="重试" onPress={() => void go(input)} />}
          />
        </View>
      ) : null}
      <Rule />
      {page ? (
        <WebView<object>
          ref={web}
          key={page.uri}
          source={{ uri: page.uri }}
          style={common.fill}
          originWhitelist={['*']}
          incognito
          cacheEnabled={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows
          onOpenWindow={() => {}}
          allowsLinkPreview={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mediaCapturePermissionGrantType="deny"
          mixedContentMode="never"
          geolocationEnabled={false}
          allowsBackForwardNavigationGestures
          onShouldStartLoadWithRequest={(e) => allowNavigation(e.url, page.origin)}
          onNavigationStateChange={(e) => {
            if (!allowNavigation(e.url, page.origin) || e.url === 'about:blank') return;
            const address = page.origin
              ? e.url.replace(page.origin, new URL(page.target.url).origin)
              : e.url;
            setNav({ back: e.canGoBack, forward: e.canGoForward, url: address, title: e.title });
            if (!editing.current) updateAddress(address);
          }}
          onLoadStart={() => {
            setLoading(true);
            setError('');
          }}
          onLoadEnd={() => setLoading(false)}
          onHttpError={(e) => {
            if (e.nativeEvent.statusCode === 502 && page.origin)
              setError('远端服务未响应，请检查端口和 SSH 转发设置。');
          }}
          onError={() => {
            setLoading(false);
            setError(
              page.origin ? '无法连接远端预览，请检查端口。' : '无法载入网页。请检查网络和网址。',
            );
          }}
          renderError={() => <View style={[common.fill, { backgroundColor: c.bg }]} />}
        />
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={common.fill}
          contentContainerStyle={[
            common.center,
            { flexGrow: 1, paddingHorizontal: 28, paddingVertical: 22 },
          ]}
        >
          <View style={{ width: '100%', maxWidth: 440, gap: 15 }}>
            <View style={[common.center, { gap: 13, marginBottom: 14 }]}>
              <Globe size={35} strokeWidth={1.45} color={c.sub} />
              <Text style={[common.title, { fontSize: 22, color: c.fg }]}>浏览器</Text>
              <Caption>输入 HTTPS 网址，在本机打开网页。</Caption>
            </View>
            <Rule />
            <MenuRow
              icon={Server}
              title="预览远端开发服务"
              subtitle={
                '填写 localhost 和端口。预览通过 SSH 连接到 ' +
                ws.host.label +
                '，关闭页面后停止转发。'
              }
              tail={null}
            />
            {input ? (
              <Primary label="打开" onPress={() => void go(typedAddress.current)} />
            ) : (
              <Primary
                testID="preview-local"
                label="填写 localhost 网址"
                icon={Server}
                secondary
                onPress={() => updateAddress('http://localhost:3000')}
              />
            )}
          </View>
        </ScrollView>
      )}
      {page ? (
        <>
          <Rule />
          <View
            style={[
              common.row,
              { justifyContent: 'space-around', paddingVertical: 3, paddingHorizontal: 9 },
            ]}
          >
            <IconButton
              label="后退"
              icon={ArrowLeft}
              disabled={!nav.back}
              onPress={() => web.current?.goBack()}
            />
            <IconButton
              label="前进"
              icon={ArrowRight}
              disabled={!nav.forward}
              onPress={() => web.current?.goForward()}
            />
            <IconButton
              label="重新载入"
              icon={RefreshCw}
              size={18}
              onPress={() => web.current?.reload()}
            />
            <IconButton
              label="复制链接"
              icon={Link}
              size={18}
              onPress={() => {
                if (current) void Clipboard.setStringAsync(current);
              }}
            />
            {attach ? (
              <IconButton
                testID="browser-mention"
                label="引用网页链接到对话"
                icon={AtSign}
                size={19}
                onPress={() => {
                  if (current)
                    attach({
                      kind: 'link',
                      name: nav.title || new URL(current).host,
                      path: current,
                    });
                }}
              />
            ) : null}
          </View>
        </>
      ) : null}
    </Panel>
  );
}
