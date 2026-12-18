import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Modal,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChartSpline, Download, Maximize2, RotateCw, X } from 'lucide-react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { Call } from '../../core/rpc';
import { message } from '../../core/transport';
import { missingImage } from '../../core/media';
import {
  loadVisualization,
  NeedsConfirmation,
  widgetState,
  type Visualization,
} from '../../core/visualization';
import { visualDocument, visualEvent, visualNavigation } from '../../core/visualDocument';
import { DownloadProgress, useSave } from '../tools/Download';
import { common, IconButton, ios, useColors } from '../parts';

type Props = Visualization & {
  rpc?: Call;
  identity: string;
  root?: string;
};
type Loaded = { html: string; revision: string; rpc: Call };
type PageProps = {
  source: Loaded;
  id: string;
  online: boolean;
  full: boolean;
  enableLibraries: () => void;
  retry: () => void;
  rememberHeight?: (height: number) => void;
};

function Page({ source, id, online, full, enableLibraries, retry, rememberHeight }: PageProps) {
  const c = useColors();
  const { height: screen, width: windowWidth } = useWindowDimensions();
  const [fit, setFit] = useState<{ screen: number; width: number; max: number }>();
  const fitted = fit?.screen === screen && fit.width === windowWidth ? fit.max : undefined;
  const [size, setSize] = useState(0);
  const [issue, setIssue] = useState<'error' | 'library'>();
  // Avoid a second vertical scroller inside the chat. Reserve the full
  // measured height for ordinary charts, including stacked time series.
  const max = Math.max(960, Math.min(1800, Math.floor(screen * 1.6)));
  const height = Math.min(size || (issue ? 1 : 130), full ? 12000 : max);
  const document = useMemo(
    () => ({
      html: visualDocument(source.html, c.dark, online, widgetState(source.rpc, id), full),
      baseUrl: 'about:blank',
    }),
    [source, id, c.dark, online, full],
  );

  useEffect(() => {
    if (size || issue) return;
    const timer = setTimeout(() => setIssue('error'), 12000);
    return () => clearTimeout(timer);
  }, [size, issue]);

  function fail() {
    setIssue((value) => value || 'error');
  }
  function receive({ nativeEvent }: WebViewMessageEvent) {
    const event = visualEvent(nativeEvent.data);
    if (!event) return;
    if (event.type === 'height') {
      setSize(event.height);
      rememberHeight?.(Math.min(max, event.height));
    } else if (event.type === 'state') {
      widgetState(source.rpc, id, event.state);
    } else if (event.type === 'library' && !online) {
      setIssue('library');
    } else fail();
  }

  return (
    <>
      <View
        style={{
          height,
          width: '100%',
          alignSelf: 'center',
          maxWidth: fitted,
          flexShrink: full ? 1 : 0,
          overflow: 'hidden',
        }}
        onLayout={
          full
            ? ({ nativeEvent: { layout } }) => {
                // A landscape canvas may push just its controls below the fold.
                // Fit once per orientation. Keep genuinely tall diagrams scrollable.
                if (
                  !fitted &&
                  layout.width > 600 &&
                  size > layout.height + 2 &&
                  size < layout.height * 1.4
                ) {
                  setFit({
                    screen,
                    width: windowWidth,
                    max: Math.floor(((layout.width * layout.height) / size) * 0.965),
                  });
                }
              }
            : undefined
        }
      >
        <WebView<object>
          testID={full ? 'visual-full' : 'visual-inline'}
          source={document}
          containerStyle={{ backgroundColor: c.bg }}
          style={{ backgroundColor: c.bg }}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={({ url }) => visualNavigation(url)}
          onOpenWindow={() => {}}
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows
          allowsLinkPreview={false}
          allowsBackForwardNavigationGestures={false}
          incognito={ios}
          cacheEnabled={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          domStorageEnabled={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          geolocationEnabled={false}
          mediaCapturePermissionGrantType="deny"
          mediaPlaybackRequiresUserAction
          scrollEnabled={full}
          bounces={false}
          nestedScrollEnabled={false}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          onMessage={receive}
          onError={fail}
          onRenderProcessGone={fail}
          onContentProcessDidTerminate={fail}
          renderError={() => <View />}
        />
        {!size && !issue ? (
          <View style={[common.center, { position: 'absolute', inset: 0, backgroundColor: c.bg }]}>
            <ActivityIndicator color={c.muted} />
          </View>
        ) : null}
      </View>
      {issue ? (
        <Pressable
          accessibilityRole="button"
          onPress={issue === 'library' ? enableLibraries : retry}
          testID="visual-recover"
          style={[common.row, { minHeight: 42, gap: 7 }]}
        >
          <RotateCw color={c.sub} size={15} />
          <Text style={{ fontSize: 14, color: c.sub, flexShrink: 1 }}>
            {issue === 'library' ? '图表需要外部资源，点此查看' : '图表加载异常，点此重试'}
          </Text>
        </Pressable>
      ) : null}
      {!full && size > max ? (
        <Text style={{ marginVertical: 6, color: c.sub, fontSize: 13 }}>
          点右上角放大，查看完整图表
        </Text>
      ) : null}
    </>
  );
}

export function VisualizationTile({ rpc, root, identity, path, title, wide }: Props) {
  const c = useColors(),
    save = useSave();
  const insets = useSafeAreaInsets();
  const [approvedHost, confirm] = useState<Call>();
  const [approvedFile, allow] = useState<Loaded>();
  const confirmed = !!rpc && approvedHost === rpc;
  const [expanded, expand] = useState(false);
  const [reload, refresh] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [lastHeight, remember] = useState(130);
  const [failure, setFailure] = useState('');
  const [link, setLink] = useState(false);
  const prompt = (!root || link) && !confirmed;
  const ready = loaded && loaded.rpc === rpc ? loaded : undefined;
  const online = !!ready && approvedFile === ready;
  useEffect(() => {
    setFailure('');
    setLoaded(undefined);
    if (!rpc || prompt) return;
    let current = true;
    loadVisualization(rpc, path, root, confirmed, reload > 0)
      .then((file) => {
        if (current) setLoaded({ ...file, rpc });
      })
      .catch((e) => {
        if (!current) return;
        if (e instanceof NeedsConfirmation) setLink(true);
        else setFailure(missingImage(e) ? '图表原件已不存在' : message(e));
      });
    return () => {
      current = false;
    };
  }, [rpc, path, root, prompt, confirmed, reload]);

  const retry = () => {
    allow(undefined);
    refresh((n) => n + 1);
  };
  const download = () => save({ path });
  const enableLibraries = () =>
    Alert.alert(
      '加载此图表的外部资源？',
      '本次查看将允许从 OpenAI 图表目录、jsDelivr、cdnjs、esm.sh、unpkg 和字体服务载入额外资源。仅在信任图表内容时允许。',
      [
        { text: '取消', style: 'cancel' },
        { text: '加载', onPress: () => allow(ready) },
      ],
    );
  const page = (full: boolean) =>
    ready && (
      <Page
        key={[online, c.dark, reload].join('/')}
        source={ready}
        id={identity + '/' + ready.revision}
        full={full}
        online={online}
        enableLibraries={enableLibraries}
        retry={retry}
        rememberHeight={full ? undefined : remember}
      />
    );
  const header = (full: boolean) => (
    <View style={[common.row, { gap: 6, minHeight: full ? 55 : 43 }]}>
      <ChartSpline size={full ? 19 : 16} color={c.sub} />
      <Text
        style={[
          common.fill,
          { color: full ? c.fg : c.sub, fontWeight: '500', fontSize: full ? 17 : 14 },
        ]}
        numberOfLines={1}
      >
        {title}
      </Text>
      {ready && full ? (
        <IconButton icon={RotateCw} label="重新载入" onPress={retry} size={18} />
      ) : null}
      {rpc && (
        <IconButton
          icon={Download}
          label="下载图表原件"
          onPress={download}
          size={18}
          testID="download-visual"
          color={c.sub}
        />
      )}
      {full ? (
        <IconButton testID="close-visual" icon={X} label="退出全屏" onPress={() => expand(false)} />
      ) : ready ? (
        <IconButton
          testID="expand-visual"
          icon={Maximize2}
          label="放大图表"
          size={17}
          color={c.sub}
          onPress={() => {
            Keyboard.dismiss();
            expand(true);
          }}
        />
      ) : null}
    </View>
  );
  const fallback =
    prompt || failure || !rpc ? (
      <Pressable
        testID="load-visual"
        accessibilityRole="button"
        disabled={!rpc}
        onPress={() => (prompt ? confirm(rpc) : retry())}
        style={{ gap: 4, paddingVertical: 7, minHeight: 44 }}
      >
        <Text style={{ color: c.sub, fontSize: 14 }}>
          {!rpc ? '连接主机后可查看图表' : prompt ? '点此读取并显示远端图表' : failure + ' · 重试'}
        </Text>
        {prompt && <Text style={{ color: c.muted, fontSize: 13 }}>{path}</Text>}
      </Pressable>
    ) : (
      <ActivityIndicator style={{ marginVertical: 9 }} color={c.muted} />
    );

  return (
    <View style={{ width: '100%', maxWidth: wide ? 1024 : 736, marginBottom: 8 }}>
      {header(false)}
      {expanded ? (
        <View style={{ height: lastHeight }}>
          <Modal
            visible
            animationType="fade"
            statusBarTranslucent
            navigationBarTranslucent
            onRequestClose={() => expand(false)}
            supportedOrientations={['landscape', 'portrait', 'portrait-upside-down']}
          >
            <View
              style={[
                common.fill,
                {
                  backgroundColor: c.bg,
                  paddingTop: insets.top,
                  paddingBottom: insets.bottom + 10,
                  paddingLeft: Math.max(insets.left, 15),
                  paddingRight: Math.max(insets.right, 15),
                },
              ]}
            >
              {header(true)}
              <View style={[common.fill, { justifyContent: 'center' }]}>
                {page(true) || fallback}
              </View>
              <DownloadProgress floating />
            </View>
          </Modal>
        </View>
      ) : (
        page(false) || fallback
      )}
    </View>
  );
}
