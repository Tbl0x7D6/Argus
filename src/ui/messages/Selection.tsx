import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { EnrichedMarkdownText, type TextContextMenuItem } from 'react-native-enriched-markdown';
import { useRecyclingState } from '@shopify/flash-list';
import type { Chat } from '../../core/chat';
import type { Workspace } from '../../core/workspace';
import type { Excerpt } from '../../core/selections';
import { Caption, Primary, Sheet, common, mono, useColors } from '../parts';
import { DictationField } from '../chat/DictationField';

export function selectionActions(ws: Workspace, chat: Chat, canAsk: boolean) {
  const side = canAsk ? (text: string) => ws.addSelection(chat, text, 'side') : undefined;
  function menu(kind: 'text' | 'response'): TextContextMenuItem[] {
    const items: TextContextMenuItem[] = [
      {
        text: '添加到对话',
        icon: 'text.quote',
        onPress: ({ text }) => ws.addSelection(chat, text, kind),
      },
    ];
    if (side)
      items.push({ text: '在侧聊中提问', icon: 'text.bubble', onPress: ({ text }) => side(text) });
    return items;
  }
  return { reply: menu('response'), plain: menu('text'), side };
}
export type SelectionActions = ReturnType<typeof selectionActions>;

// Give plain user bubbles the same native selection menu without interpreting
// their Markdown, activating links, or losing indentation and blank lines.
type TextProps = {
  text: string;
  items: TextContextMenuItem[];
  scale: number;
};
export function SelectableText({ text, items, scale, code }: TextProps & { code?: boolean }) {
  const c = useColors();
  const literal = useMemo(
    () =>
      text
        .replace(/\r\n?/g, '\n')
        .replace(
          /[\t\n\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g,
          (s) => '&#' + s.charCodeAt(0) + ';',
        ),
    [text],
  );
  return (
    <EnrichedMarkdownText
      selectable
      markdown={literal}
      markdownStyle={{
        paragraph: {
          fontFamily: code ? mono : undefined,
          fontSize: (code ? 14 : 16.5) * scale,
          lineHeight: (code ? 22 : 24) * scale,
          color: c.fg,
          marginTop: 0,
          marginBottom: 0,
        },
      }}
      contextMenuItems={items}
      selectionMenuConfig={{ copy: { label: '复制' }, copyAsMarkdown: { enabled: false } }}
    />
  );
}

// The syntax-highlighted native block is drawn, not a selectable text view.
// Tapping it opens the exact source while keeping wrap and copy on the block.
export function CodeSelection({ text, items, scale, close }: TextProps & { close: () => void }) {
  const menu = items.map((item) => ({
    ...item,
    onPress(event: Parameters<TextContextMenuItem['onPress']>[0]) {
      close();
      item.onPress(event);
    },
  }));
  return (
    <Sheet
      title="选取代码"
      close={close}
      footer={
        <View style={[common.row, { gap: 8 }]}>
          {menu.map((item, i) => (
            <View key={item.text} style={common.fill}>
              <Primary
                label={i === 0 ? '引用到对话' : '引用到侧聊'}
                secondary={i !== 0}
                onPress={() => item.onPress({ text, selection: { start: 0, end: text.length } })}
              />
            </View>
          ))}
        </View>
      }
    >
      <View style={{ gap: 14 }}>
        <Caption>长按选择部分代码，或用下方按钮引用整段。</Caption>
        <SelectableText text={text} items={menu} scale={scale} code />
      </View>
    </Sheet>
  );
}

export function QuoteSheet({
  quote,
  save,
  close,
}: {
  quote: Excerpt;
  save?: (note: string) => void;
  close: () => void;
}) {
  const c = useColors();
  const [note, setNote] = useState(quote.annotation ?? '');
  return (
    <Sheet
      title="引用内容"
      close={close}
      footer={
        save ? (
          <Primary
            label="完成"
            testID="save-quote"
            onPress={() => {
              save(note);
              close();
            }}
          />
        ) : undefined
      }
    >
      {save ? (
        <DictationField
          label="备注"
          placeholder="对这段回复的提问或补充（可选）"
          testID="quote-note"
          value={note}
          onChangeText={setNote}
        />
      ) : null}
      <View
        style={{ borderLeftWidth: 3, borderColor: c.line, paddingLeft: 12, marginVertical: 10 }}
      >
        <Text selectable style={{ color: c.sub, fontSize: 16, lineHeight: 24 }}>
          {quote.text}
        </Text>
      </View>
      {!save && quote.annotation ? (
        <Text selectable style={{ fontSize: 16, lineHeight: 23, color: c.fg }}>
          {quote.annotation}
        </Text>
      ) : null}
    </Sheet>
  );
}

export function SentQuote({ quote }: { quote: Excerpt }) {
  const c = useColors();
  const [open, setOpen] = useRecyclingState(false, [quote]);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="查看完整引用"
        onPress={() => setOpen(true)}
        style={{ borderLeftWidth: 2, borderColor: c.muted, paddingLeft: 10, gap: 3 }}
      >
        <Text numberOfLines={2} style={{ color: c.sub, fontSize: 14, lineHeight: 20 }}>
          {quote.text}
        </Text>
        {quote.annotation ? (
          <Text style={{ fontSize: 15, color: c.fg }}>{quote.annotation}</Text>
        ) : null}
      </Pressable>
      {open ? <QuoteSheet quote={quote} close={() => setOpen(false)} /> : null}
    </>
  );
}
