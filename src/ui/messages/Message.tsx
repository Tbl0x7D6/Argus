import { memo, useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRecyclingState } from '@shopify/flash-list';
import { Markdown } from './Markdown';
import { SelectableText, SentQuote, type SelectionActions } from './Selection';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Copy,
  MessageCirclePlus,
  MessageCircleQuestion,
} from 'lucide-react-native';
import type { Chat } from '../../core/chat';
import type { Row } from '../../core/timeline';
import type { Workspace } from '../../core/workspace';
import { ImageTile } from './Media';
import { assistantText } from '../../core/media';
import { useTools } from '../tools/ToolProvider';
import { textScale } from '../../core/preferences';
import { IconButton, common, useColors, usePreferences } from '../parts';
import { Tool } from './ToolEvents';

type MessageProps = { row: Row; chat: Chat; ws: Workspace; actions: SelectionActions };
function messageText(row: Row) {
  return row.kind === 'assistant' ? assistantText(row.text) : row.text;
}

function CopyAction({ row }: { row: Row }) {
  const { haptics } = usePreferences();
  const [copied, setCopied] = useRecyclingState(false, [row.key]);
  const c = useColors();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied, setCopied]);
  return (
    <IconButton
      icon={copied ? ClipboardCheck : Copy}
      color={copied ? c.green : c.muted}
      size={16}
      style={{ width: 38, height: 36 }}
      label={copied ? '已复制' : '复制消息'}
      onPress={() => {
        void Clipboard.setStringAsync(messageText(row))
          .then(() => {
            setCopied(true);
            if (haptics) return Haptics.selectionAsync();
          })
          .catch(() => {});
      }}
    />
  );
}
function QuestionHistory({ row }: { row: Row }) {
  const c = useColors();
  const [open, setOpen] = useRecyclingState(false, [row.key]);
  const Chevron = open ? ChevronDown : ChevronRight;
  const questions = row.input!.questions;
  return (
    <View style={{ paddingVertical: 3 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        testID="asked-questions"
        style={[common.row, { minHeight: 42, gap: 8 }]}
        onPress={() => setOpen(!open)}
      >
        <MessageCircleQuestion color={c.muted} size={17} />
        <Text style={{ fontSize: 14, color: c.sub }}>已询问 {questions.length} 个问题</Text>
        <Chevron size={15} color={c.muted} />
      </Pressable>
      {open && (
        <Text
          selectable
          style={[
            common.body,
            { color: c.fg, padding: 12, backgroundColor: c.rail, borderRadius: 13 },
          ]}
        >
          {row.text || questions.map((q) => q.question).join('\n\n')}
        </Text>
      )}
    </View>
  );
}
export const Message = memo(function Message({ row, actions, ws, chat }: MessageProps) {
  const c = useColors();
  const scale = textScale[usePreferences().textSize];
  const tools = useTools();
  const images = row.images?.map((image, i) => (
    <ImageTile
      key={row.key + '-' + i}
      {...image}
      threadId={chat.id}
      rpc={ws.client}
      thumbnail={row.kind === 'user'}
    />
  ));
  if (row.kind === 'user')
    return (
      <View
        style={{
          marginTop: row.text || row.quotes ? 16 : 0,
          marginBottom: row.text || row.quotes ? 20 : 0,
          alignItems: 'flex-end',
        }}
      >
        {images}
        {row.text || row.quotes ? (
          <View
            style={{
              maxWidth: '89%',
              paddingVertical: 11,
              paddingHorizontal: 16,
              borderRadius: 21,
              gap: 8,
              backgroundColor: c.fill,
            }}
          >
            {row.quotes?.map((quote, i) => (
              <SentQuote key={i} quote={quote} />
            ))}
            {row.text ? (
              <SelectableText text={row.text} items={actions.plain} scale={scale} />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  if (row.kind === 'note' || row.kind === 'error')
    return (
      <Text
        selectable
        style={[
          common.small,
          { color: row.kind === 'error' ? c.red : c.muted, marginVertical: 12 },
        ]}
      >
        {row.text}
      </Text>
    );
  if (!['assistant', 'commentary', 'plan'].includes(row.kind))
    return (
      <>
        <Tool row={row} />
        {images}
      </>
    );
  if (row.input && !row.live) return <QuestionHistory row={row} />;
  if (!row.text) return null;
  const plan = row.kind === 'plan';
  return (
    <View
      style={[
        { marginTop: 6, marginBottom: 4 },
        plan ? { borderWidth: 1, borderColor: c.line, borderRadius: 18, padding: 16 } : null,
      ]}
    >
      {plan ? (
        <Text style={{ fontSize: 14, fontWeight: '600', color: c.accent, marginBottom: 9 }}>
          建议计划
        </Text>
      ) : null}
      <Markdown
        text={row.text}
        cwd={chat.snapshot().cwd}
        live={row.live}
        small={row.kind === 'commentary'}
        rpc={ws.client}
        threadId={chat.id}
        messageId={row.kind === 'assistant' ? row.key : undefined}
        codexHome={ws.snapshot().info?.codexHome}
        items={actions.reply}
        openFile={(path) => tools.files(chat, path)}
        openWeb={(link) => tools.browser(chat, link)}
      />
      {!row.live && row.kind !== 'commentary' ? (
        <View style={[common.row, { marginLeft: -10, gap: 2 }]}>
          <CopyAction row={row} />
          {actions.side ? (
            <IconButton
              label="引用到侧边会话"
              onPress={() => actions.side?.(messageText(row))}
              icon={MessageCirclePlus}
              size={17}
              color={c.muted}
              style={{ width: 38, height: 36 }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
});
