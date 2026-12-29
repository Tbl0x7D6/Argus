import { useMemo } from 'react';
import { useRecyclingState } from '@shopify/flash-list';
import { Alert, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  EnrichedMarkdownText,
  type MarkdownStyle,
  type TextContextMenuItem,
} from 'react-native-enriched-markdown';
import type { Call } from '../../core/rpc';
import { markdownParts } from '../../core/media';
import { mathMarkdown } from '../../core/markdown';
import { textScale } from '../../core/preferences';
import { fileTarget, webURL } from '../../core/files';
import { mono, useColors, usePreferences } from '../parts';
import { useSave } from '../tools/Download';
import { ImageTile } from './Media';
import { automaticRoot } from '../../core/visualization';
import { VisualizationTile } from './Visualization';
import { CodeSelection } from './Selection';

type Props = {
  text: string;
  cwd?: string;
  rpc?: Call;
  threadId?: string;
  messageId?: string;
  codexHome?: string;
  live?: boolean;
  small?: boolean;
  items?: TextContextMenuItem[];
  openFile: (path: string) => void;
  openWeb: (url: string) => void;
};

export function Markdown({
  text,
  cwd,
  rpc,
  threadId,
  messageId,
  codexHome,
  live,
  small,
  items,
  openFile,
  openWeb,
}: Props) {
  const c = useColors(),
    scale = textScale[usePreferences().textSize],
    save = useSave();
  const [code, setCode] = useRecyclingState<string | undefined>(undefined, [threadId, messageId]);
  const parts = useMemo(
    () =>
      markdownParts(text, cwd, messageId ? { live: !!live } : undefined).map((part) =>
        'text' in part ? { text: mathMarkdown(part.text) } : part,
      ),
    [text, cwd, messageId, live],
  );
  const followLink = (url: string, menu = false) => {
    const link = webURL(url);
    if (link && !menu) {
      openWeb(link);
      return;
    }
    const path = fileTarget(url, cwd);
    if (path) {
      if (menu)
        Alert.alert('远端文件', path, [
          { text: '取消', style: 'cancel' },
          { text: '打开', onPress: () => openFile(path) },
          { text: '下载到本地', onPress: () => save({ path }) },
        ]);
      else openFile(path);
      return;
    }
    Alert.alert('链接地址', url, [
      { text: '取消', style: 'cancel' },
      { text: '复制', onPress: () => void Clipboard.setStringAsync(url) },
      ...(link ? [{ text: '打开', onPress: () => openWeb(link) }] : []),
    ]);
  };
  const theme = useMemo<MarkdownStyle>(() => {
    const base = {
      color: small ? c.sub : c.fg,
      fontSize: (small ? 15 : 16.5) * scale,
      lineHeight: (small ? 23 : 26) * scale,
      marginTop: 0,
      marginBottom: 10,
    };
    const heading = {
      ...base,
      color: c.fg,
      fontSize: 18 * scale,
      fontWeight: '600',
      marginTop: 11,
      marginBottom: 7,
    };
    return {
      paragraph: base,
      h1: { ...heading, fontSize: 23 * scale, lineHeight: 31 * scale },
      h2: { ...heading, fontSize: 20 * scale, lineHeight: 28 * scale },
      h3: heading,
      h4: heading,
      h5: heading,
      h6: heading,
      math: {
        fontSize: 19 * scale,
        color: base.color,
        backgroundColor: c.bg,
        textAlign: 'center',
        marginTop: 6,
        marginBottom: 14,
        padding: 6,
      },
      inlineMath: { color: base.color },
      code: { fontFamily: mono, fontSize: 14 * scale, color: c.fg, backgroundColor: c.fill },
      codeBlock: {
        fontFamily: mono,
        fontSize: 13.5 * scale,
        lineHeight: 21 * scale,
        color: c.fg,
        backgroundColor: c.rail,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 14,
        borderColor: c.line,
        padding: 14,
        marginTop: 6,
        marginBottom: 14,
      },
      link: { color: c.accent, underline: false },
      strong: { color: c.fg },
      list: { ...base, bulletColor: c.sub, markerColor: c.sub, itemSpacing: 6 },
      blockquote: { ...base, color: c.sub, borderColor: c.line, borderWidth: 3, gapWidth: 11 },
      table: {
        ...base,
        fontSize: 14 * scale,
        headerTextColor: c.fg,
        headerBackgroundColor: c.fill,
        rowEvenBackgroundColor: c.bg,
        rowOddBackgroundColor: c.rail,
        borderColor: c.line,
        cellPaddingHorizontal: 10,
        cellPaddingVertical: 7,
      },
    };
  }, [c, small, scale]);
  // Only agent messages opt in to executable visualizations. File previews stay inert.
  return (
    <>
      {parts.map((part, index) =>
        'visual' in part ? (
          <VisualizationTile
            key={JSON.stringify([threadId, messageId, index, part.visual.path])}
            {...part.visual}
            rpc={rpc}
            identity={JSON.stringify([threadId, messageId, index, part.visual.path])}
            root={automaticRoot(part.visual.path, cwd, codexHome, threadId)}
          />
        ) : 'image' in part ? (
          <ImageTile key={'-photo-' + index} {...part.image} rpc={rpc} threadId={threadId} />
        ) : (
          <EnrichedMarkdownText
            key={'-text-' + index}
            markdown={part.text}
            markdownStyle={theme}
            flavor="github"
            md4cFlags={{ latexMath: true }}
            resolveImageSource={() => ({ uri: '' })}
            selectable
            streamingAnimation={!!live}
            contextMenuItems={items}
            onCodeBlockPress={items ? (event) => setCode(event.code) : undefined}
            selectionMenuConfig={{
              copy: { label: '复制' },
              copyAsMarkdown: { label: '复制 Markdown' },
            }}
            onLinkPress={(event) => followLink(event.url)}
            onLinkLongPress={(event) => followLink(event.url, true)}
            onCopyPress={(event) => void Clipboard.setStringAsync(event.code)}
          />
        ),
      )}
      {code && items ? (
        <CodeSelection text={code} items={items} scale={scale} close={() => setCode(undefined)} />
      ) : null}
    </>
  );
}
