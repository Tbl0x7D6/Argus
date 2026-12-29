import { memo, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Download,
  Image as Picture,
  Maximize2,
  Minus,
  Plus,
  RotateCw,
  X,
} from 'lucide-react-native';
import {
  cachedImage,
  imageExpired,
  missingImage,
  loadImage,
  type ImagePart,
} from '../../core/media';
import { DownloadProgress, useSave } from '../tools/Download';

import { message } from '../../core/transport';
import type { Call } from '../../core/rpc';
import { common, IconButton, ios, useColors } from '../parts';

export function Lightbox({
  uri,
  alt,
  close,
  path,
  reload,
}: {
  uri: string;
  reload?: () => void;
  alt?: string;
  close: () => void;
  path?: string;
}) {
  const save = useSave();
  const { width, height } = useWindowDimensions(),
    insets = useSafeAreaInsets();
  const [zoom, setZoom] = useState(1);
  const area = Math.max(100, height - insets.top - insets.bottom - 58);
  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
      supportedOrientations={['landscape', 'portrait', 'portrait-upside-down']}
    >
      <View
        style={[
          common.fill,
          { backgroundColor: '#080808', paddingTop: insets.top, paddingBottom: insets.bottom },
        ]}
      >
        <View style={[common.row, { minHeight: 58, paddingHorizontal: Math.max(12, insets.left) }]}>
          <Text
            style={[
              common.fill,
              { color: '#EEE', fontSize: 15, fontWeight: '500', paddingLeft: 8 },
            ]}
            numberOfLines={1}
          >
            {alt || '图片'}
          </Text>
          {reload && (
            <IconButton
              icon={RotateCw}
              color="white"
              label="从主机重新加载图片"
              testID="reload-image"
              onPress={reload}
            />
          )}
          {path || uri.startsWith('data:image/') ? (
            <IconButton
              icon={Download}
              color="white"
              label="下载图片"
              testID="download-image"
              onPress={() => save(path ? { path } : { image: uri, name: alt })}
            />
          ) : null}
          {!ios ? (
            <>
              <IconButton
                color="white"
                icon={Minus}
                label="缩小"
                disabled={zoom <= 1}
                onPress={() => setZoom((z) => Math.max(1, z - 1))}
              />
              <IconButton
                color="white"
                icon={Plus}
                label="放大"
                disabled={zoom >= 4}
                onPress={() => setZoom((z) => Math.min(4, z + 1))}
              />
            </>
          ) : null}
          <IconButton
            testID="close-image"
            color="white"
            icon={X}
            label="关闭图片"
            onPress={close}
          />
        </View>
        <ScrollView
          style={common.fill}
          minimumZoomScale={1}
          maximumZoomScale={5}
          centerContent
          bouncesZoom
          showsVerticalScrollIndicator={false}
        >
          {ios ? (
            <Image
              source={{ uri }}
              accessibilityLabel={alt || '对话图片'}
              resizeMode="contain"
              style={{ width, height: area }}
            />
          ) : (
            <ScrollView horizontal nestedScrollEnabled>
              <Image
                source={{ uri }}
                accessibilityLabel={alt || '对话图片'}
                resizeMode="contain"
                style={{ width: width * zoom, height: area * zoom }}
              />
            </ScrollView>
          )}
        </ScrollView>
        <DownloadProgress floating />
      </View>
    </Modal>
  );
}

type Props = ImagePart & { rpc?: Call; threadId?: string; thumbnail?: boolean; preview?: boolean };
// Keep an already loaded attachment stable while the surrounding Markdown streams.
export const ImageTile = memo(
  function ImageTile(props: Props) {
    const key = props.source.kind === 'inline' ? 'inline' : JSON.stringify(props.source);
    return <ImageBody key={JSON.stringify([props.threadId, key])} {...props} />;
  },
  (a, b) =>
    a.rpc === b.rpc &&
    a.threadId === b.threadId &&
    a.alt === b.alt &&
    a.thumbnail === b.thumbnail &&
    a.preview === b.preview &&
    (a.source === b.source ||
      (a.source.kind === 'inline' && b.source.kind === 'inline'
        ? a.source.uri === b.source.uri
        : JSON.stringify(a.source) === JSON.stringify(b.source))),
);

function ImageBody({ rpc, threadId, source, alt, thumbnail, preview }: Props) {
  const c = useColors(),
    save = useSave();
  const warm = cachedImage(rpc, threadId, source);
  const fresh = useRef(false);
  const [data, setData] = useState<{ uri?: string; error?: string; gone?: boolean }>(() => ({
    uri: source.kind === 'inline' ? source.uri : warm?.value,
  }));
  const [retry, setRetry] = useState(0),
    [expanded, expand] = useState(false),
    [approved, approve] = useState(false);
  const [ratio, setRatio] = useState(warm?.ratio ?? 1.55);
  const explicit = source.kind === 'web' || (source.kind === 'remote' && source.explicit);
  useEffect(() => {
    let live = true;
    const force = fresh.current;
    fresh.current = false;
    const hit = cachedImage(rpc, threadId, source);
    expand(false);
    if (source.kind === 'inline') {
      setData({ uri: source.uri });
      return;
    }
    if (!force && !preview && !hit && imageExpired(rpc, threadId, source)) {
      setData({ gone: true });
      return;
    }
    setData(force ? {} : { uri: hit?.value });
    setRatio(hit?.ratio ?? 1.55);
    if (!explicit || retry > 0) {
      loadImage(rpc, threadId, source, force)
        .then((uri) => {
          if (live) setData({ uri });
        })
        .catch((e) => {
          if (!live) return;
          if (!preview && missingImage(e)) {
            imageExpired(rpc, threadId, source, true);
            setData({ gone: true });
          } else setData({ error: message(e) });
        });
    }
    return () => {
      live = false;
    };
  }, [rpc, threadId, source, explicit, retry, preview]);
  const host = data.uri?.startsWith('http') ? new URL(data.uri).hostname : undefined;
  const url = source.kind === 'web' ? source.url : undefined;
  const target = url ? new URL(url).hostname : host;
  const failure = data.error;
  const confirm =
    (target && !approved) ||
    (source.kind === 'remote' && source.explicit && retry === 0 && !data.uri && !failure);
  const uri = (!confirm && data.uri) || undefined;
  const path = source.kind === 'remote' ? source.path : undefined;
  const label = alt || path?.split('/').at(-1) || '图片';
  if (data.gone) return null;
  if (!uri) {
    const blocked = source.kind === 'missing';
    const compact = failure
      ? blocked
        ? '图片不可用'
        : '图片未加载'
      : confirm
        ? target
          ? '加载外部图片'
          : '读取项目外图片'
        : '正在加载图片';
    return (
      <View style={[common.row, { gap: 5, marginVertical: 2 }]}>
        <Pressable
          accessibilityRole="button"
          testID="image-placeholder"
          accessibilityLabel={
            failure && !blocked ? '重试加载图片 · ' + label : compact + ' · ' + label
          }
          disabled={blocked || (!confirm && !failure)}
          onPress={() => {
            if (confirm && target) {
              approve(true);
              if (url) setData({ uri: url });
            } else {
              fresh.current = !!failure;
              setRetry((r) => r + 1);
            }
          }}
          style={[common.row, { gap: 6, minHeight: 27, flexShrink: 1 }]}
        >
          {failure && !blocked ? (
            <RotateCw size={13} color={c.muted} />
          ) : confirm || blocked ? (
            <Picture size={14} color={c.muted} />
          ) : (
            <ActivityIndicator size="small" color={c.muted} />
          )}
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ fontSize: 12.5, color: c.sub, flexShrink: 1 }}
          >
            {preview && failure ? failure : compact + ' · ' + (target || label)}
          </Text>
        </Pressable>
        {failure && path && !preview ? (
          <IconButton
            label="下载原图"
            icon={Download}
            color={c.sub}
            size={15}
            style={{ width: 32, height: 32 }}
            onPress={() => save({ path })}
          />
        ) : null}
      </View>
    );
  }
  return (
    <View
      style={{
        width: '100%',
        maxWidth: Math.min(thumbnail ? 238 : 620, (thumbnail ? 245 : 420) * Math.max(0.68, ratio)),
        gap: 5,
        marginVertical: 7,
      }}
    >
      <Pressable
        testID="chat-image"
        accessibilityLabel={'放大查看 · ' + label}
        accessibilityRole="imagebutton"
        onPress={() => expand(true)}
        style={{
          backgroundColor: c.rail,
          overflow: 'hidden',
          borderRadius: 15,
          borderWidth: 1,
          borderColor: c.line,
        }}
      >
        <Image
          style={{
            width: '100%',
            aspectRatio: Math.min(3, Math.max(0.68, ratio)),
          }}
          resizeMode="contain"
          source={{ uri }}
          accessibilityLabel={label}
          onLoad={({ nativeEvent: e }) => {
            if (e.source?.width && e.source?.height) {
              const next = e.source.width / e.source.height;
              setRatio(next);
              const entry = cachedImage(rpc, threadId, source);
              if (entry && entry.value === uri) entry.ratio = next;
            }
          }}
          onError={() => setData({ error: '无法显示图片' })}
        />
        <View
          style={{
            position: 'absolute',
            right: 8,
            bottom: 8,
            padding: 6,
            backgroundColor: '#00000060',
            borderRadius: 15,
          }}
        >
          <Maximize2 size={14} color="#fff" />
        </View>
      </Pressable>
      {expanded && uri ? (
        <Lightbox
          uri={uri}
          alt={label}
          path={path}
          close={() => expand(false)}
          reload={
            rpc && (source.kind === 'remote' || source.kind === 'deferred')
              ? () => {
                  expand(false);
                  fresh.current = true;
                  setRetry((r) => r + 1);
                }
              : undefined
          }
        />
      ) : null}
    </View>
  );
}
