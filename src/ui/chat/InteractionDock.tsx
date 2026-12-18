import { useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  MessageCircleQuestion,
  PencilLine,
} from 'lucide-react-native';
import { answers, questions } from '../../core/approvals';
import type { Chat, ChatState } from '../../core/chat';
import {
  suggested,
  type AsyncInput,
  type InputQuestion,
  type Proposal,
} from '../../core/interactions';
import type { Request } from '../../core/rpc';
import { message } from '../../core/transport';
import { Caption, Field, IconButton, NoticeBar, Primary, Sheet, common, useColors } from '../parts';
import { RequestBar } from './Prompts';

type Task =
  | { kind: 'request'; request: Request }
  | { kind: 'async'; batch: AsyncInput }
  | { kind: 'plan'; proposal: Proposal };

const decision: InputQuestion = {
  id: 'plan',
  header: '计划',
  question: '实施此计划？',
  options: [{ label: '是，实施此计划', description: '退出计划模式，按当前权限开始工作。' }],
  allowOther: true,
  secret: false,
};

export function InteractionDock({
  chat,
  state,
  compact,
}: {
  chat: Chat;
  state: ChatState;
  compact: boolean;
}) {
  const request = state.requests[0];
  if (request && request.method !== 'item/tool/requestUserInput')
    return <RequestBar key={request.id} chat={chat} request={request} />;
  const batch = chat.pendingInput;
  const proposal = state.proposal;
  const props = { chat, compact, busy: state.busy || state.loading };
  if (request)
    return (
      <Panel
        key={'request:' + request.id + ':' + String(request.params.itemId)}
        {...props}
        task={{ kind: 'request', request }}
        items={questions(request)}
      />
    );
  if (batch)
    return (
      <Panel
        key={'async:' + batch.key + ':' + batch.questions.map((q) => q.id).join(';')}
        {...props}
        task={{ kind: 'async', batch }}
        items={batch.questions}
      />
    );
  if (proposal && !state.running)
    return (
      <Panel
        key={'plan:' + proposal.key}
        {...props}
        task={{ kind: 'plan', proposal }}
        items={[decision]}
      />
    );
  return null;
}

type Selection = { choice?: number; text: string };
function Panel({
  chat,
  task,
  items,
  compact,
  busy,
}: {
  chat: Chat;
  task: Task;
  items: InputQuestion[];
  compact: boolean;
  busy: boolean;
}) {
  const c = useColors();
  const [selections, setSelections] = useState<Selection[]>([]);
  const [index, setIndex] = useState(0);
  const [folded, fold] = useState(false);
  const [sheet, setSheet] = useState<'all' | 'text'>();
  const [error, setError] = useState('');
  const field = useRef<React.ComponentRef<typeof TextInput>>(null);
  const submitting = useRef(false);
  const q = items[index];
  if (!q) return <NoticeBar text="问题格式不完整，请在桌面端核对。" danger />;
  const plan = task.kind === 'plan';
  const waiting = task.kind === 'request' && task.request.params.isBlocking !== false;
  const selection = selections[index];
  const written = selection?.text ?? '';
  const free = selection?.choice === undefined && !!written.trim();
  const end = index === items.length - 1;
  const disabled = busy || (!free && selection?.choice === undefined);
  const caption = plan ? '计划已就绪' : waiting ? '等待你回答' : '可随时回答';
  const submitLabel = !end
    ? '下一题'
    : plan
      ? free || sheet === 'text'
        ? '发送反馈'
        : '开始实施'
      : '提交回答';
  const fieldLabel = plan ? '继续讨论' : q.options.length ? '其他回答' : '你的回答';
  const placeholder = plan ? '告诉 Codex 还需要怎么调整…' : '在此输入…';
  const show = (mode: 'text' | 'all') => {
    Keyboard.dismiss();
    if (mode === 'text') select({ text: written });
    setSheet(mode);
  };
  const close = () => {
    setSheet(undefined);
    setError('');
  };
  const select = (value: Selection) => {
    setSelections((prev) => {
      const next = prev.slice();
      next[index] = value;
      return next;
    });
    setError('');
  };
  const move = (offset: number) => {
    Keyboard.dismiss();
    setIndex(index + offset);
    if (sheet === 'text') setSheet(undefined);
    setError('');
  };
  const submit = async () => {
    if (disabled || submitting.current) return;
    if (!end) {
      move(1);
      return;
    }
    submitting.current = true;
    setError('');
    try {
      const values = Object.fromEntries(
        items.map((item, i) => {
          const v = selections[i];
          return [
            item.id,
            v?.choice === undefined ? (v?.text ?? '') : item.options[v.choice]!.label,
          ];
        }),
      );
      const sent =
        task.kind === 'request'
          ? chat.respond(task.request, answers(task.request, values))
          : task.kind === 'async'
            ? await chat.answerAsync(task.batch, values)
            : await chat.decidePlan(
                task.proposal,
                free ? { kind: 'feedback', text: written } : { kind: 'implement' },
              );
      if (sent) close();
      else if (sheet) setError(chat.snapshot().error || '此问题已更新，请核对最新消息。');
    } catch (e) {
      setError(message(e));
    } finally {
      submitting.current = false;
    }
  };
  const previous =
    items.length > 1 ? (
      <View style={[common.row, { gap: 3 }]}>
        <IconButton
          icon={ChevronLeft}
          testID="question-previous"
          label="上一题"
          size={18}
          disabled={!index || busy}
          onPress={() => move(-1)}
          style={{ width: 34, height: 38 }}
        />
        <Text style={{ color: c.sub, fontSize: 13, fontVariant: ['tabular-nums'] }}>
          {index + 1} / {items.length}
        </Text>
      </View>
    ) : null;
  const title = (
    <Text selectable style={{ fontSize: 16, lineHeight: 23, color: c.fg, fontWeight: '600' }}>
      {q.question}
    </Text>
  );
  const choices = (detail: boolean) =>
    q.options.map((o, i) => {
      const active = selection?.choice === i;
      const label = suggested(o.label);
      return (
        <Pressable
          key={i}
          testID={'question-option-' + i}
          accessibilityRole="radio"
          accessibilityState={{ checked: active }}
          disabled={busy}
          onPress={() => {
            Keyboard.dismiss();
            select({ choice: i, text: written });
          }}
          style={({ pressed }) => [
            common.row,
            {
              gap: 10,
              backgroundColor: active ? c.active : pressed ? c.fill : 'transparent',
              borderRadius: 12,
              paddingHorizontal: 10,
              paddingVertical: 9,
              minHeight: 45,
            },
          ]}
        >
          <View
            style={[
              common.center,
              {
                width: 23,
                height: 23,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: active ? c.button : c.line,
                backgroundColor: active ? c.button : c.bg,
              },
            ]}
          >
            {active ? (
              <Check color={c.onButton} size={15} />
            ) : (
              <Text style={{ fontSize: 13, color: c.sub }}>{i + 1}</Text>
            )}
          </View>
          <View style={[common.fill, { gap: 3 }]}>
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', color: c.fg }}>
              {label.text}
              {label.recommended ? (
                <Text style={{ fontWeight: '400', fontSize: 13, color: c.sub }}> 推荐</Text>
              ) : null}
            </Text>
            {!!o.description && (
              <Text
                numberOfLines={detail ? undefined : 2}
                style={{ color: c.sub, fontSize: 13, lineHeight: 18 }}
              >
                {o.description}
              </Text>
            )}
          </View>
        </Pressable>
      );
    });
  const writing = (
    <Pressable
      accessibilityRole="button"
      testID="question-write"
      disabled={busy}
      onPress={() => show('text')}
      style={[
        common.row,
        {
          gap: 9,
          flex: 1,
          minHeight: 43,
          borderRadius: 12,
          paddingHorizontal: 9,
          backgroundColor: free ? c.active : c.fill,
        },
      ]}
    >
      <PencilLine color={free ? c.fg : c.sub} size={16} />
      <Text numberOfLines={1} style={[common.fill, { color: free ? c.fg : c.sub, fontSize: 14 }]}>
        {free ? (q.secret ? '••••••' : written) : fieldLabel}
      </Text>
    </Pressable>
  );
  const icon = plan ? (
    <ClipboardCheck color={c.sub} size={18} />
  ) : (
    <MessageCircleQuestion color={c.sub} size={18} />
  );
  return (
    <>
      {folded || compact ? (
        <Pressable
          testID="request"
          accessibilityRole="button"
          onPress={() => {
            if (compact) show('all');
            else fold(false);
          }}
          style={[
            common.row,
            {
              gap: 9,
              paddingHorizontal: 13,
              borderRadius: 16,
              minHeight: 44,
              backgroundColor: c.fill,
            },
          ]}
        >
          {icon}
          <Text
            style={[common.fill, { fontSize: 15, color: c.fg, fontWeight: '500' }]}
            numberOfLines={1}
          >
            {q.question}
          </Text>
          {items.length > 1 ? (
            <Caption>
              {index + 1}/{items.length}
            </Caption>
          ) : null}
          <ChevronRight color={c.sub} size={17} />
        </Pressable>
      ) : (
        <View
          testID="question-card"
          style={{
            padding: 10,
            paddingTop: 3,
            gap: 4,
            borderRadius: 21,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: c.bg,
            boxShadow: '0px 2px 10px #10152208',
          }}
        >
          <View style={[common.row, { gap: 8, paddingLeft: 5 }]}>
            <Pressable
              testID="request"
              accessibilityRole="button"
              accessibilityLabel="查看完整问题"
              onPress={() => show('all')}
              style={[common.row, common.fill, { gap: 7, minHeight: 40 }]}
            >
              {icon}
              <Text style={{ color: c.sub, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>
                {caption}
                {!plan && q.header ? ' · ' + q.header : ''}
              </Text>
              <ChevronRight color={c.muted} size={14} />
            </Pressable>
            {previous}
            <IconButton
              icon={ChevronDown}
              size={18}
              testID="question-collapse"
              label="稍后回答"
              disabled={busy}
              onPress={() => fold(true)}
              style={{ width: 36, height: 40 }}
            />
          </View>
          <ScrollView
            key={q.id}
            style={{ maxHeight: 181 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            <View style={{ paddingHorizontal: 5, paddingBottom: 4 }}>{title}</View>
            {choices(false)}
          </ScrollView>
          {!!error && !sheet && <NoticeBar text={error} danger />}
          <View style={[common.row, { gap: 9, paddingTop: 4 }]}>
            {q.allowOther ? writing : <View style={common.fill} />}
            <Pressable
              testID="question-submit"
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => void submit()}
              style={({ pressed }) => [
                common.row,
                common.center,
                {
                  opacity: disabled ? 0.4 : pressed ? 0.68 : 1,
                  borderRadius: 22,
                  backgroundColor: c.button,
                  paddingHorizontal: 16,
                  gap: 6,
                  minHeight: 43,
                },
              ]}
            >
              <Text style={{ fontSize: 14, color: c.onButton, fontWeight: '600' }}>
                {submitLabel}
              </Text>
              <ArrowRight size={16} color={c.onButton} />
            </Pressable>
          </View>
        </View>
      )}
      {!!sheet && (
        <Sheet
          title={
            plan
              ? '实施计划或继续讨论'
              : caption + (items.length > 1 ? '  ' + (index + 1) + ' / ' + items.length : '')
          }
          close={close}
          disabled={busy}
          footer={
            <View style={[common.row, { gap: 12 }]}>
              {previous}
              <View style={common.fill}>
                <Primary
                  testID="answer-submit"
                  label={submitLabel}
                  disabled={disabled}
                  busy={busy}
                  onPress={() => void submit()}
                />
              </View>
            </View>
          }
        >
          <View key={q.id} style={{ gap: 12 }}>
            {!!q.header && !plan && <Caption>{q.header}</Caption>}
            {title}
            {sheet === 'all' && choices(true)}
            {q.allowOther && (
              <Field
                ref={field}
                testID="question-text"
                label={fieldLabel}
                value={written}
                placeholder={placeholder}
                secureTextEntry={q.secret}
                autoComplete="off"
                importantForAutofill="no"
                textContentType="none"
                selectTextOnFocus={false}
                multiline={!q.secret}
                autoFocus={sheet === 'text' || !q.options.length}
                editable={!busy}
                style={{ maxHeight: 125 }}
                onChangeText={(text) => select({ text })}
              />
            )}
            {!!error && <NoticeBar text={error} danger />}
          </View>
        </Sheet>
      )}
    </>
  );
}
