import { useEffect, useState } from 'react';
import { Alert, Text, useWindowDimensions, View } from 'react-native';
import {
  defaultPolish,
  polishEfforts,
  polishModels,
  polishStyles,
  promptLimit,
  stylePrompts,
  validSpeechKey,
  type PolishSettings,
} from '../../core/speech';
import { speechSettings } from '../../platform/speech';
import {
  Action,
  Caption,
  Choose,
  Field,
  MenuRow,
  Primary,
  Rule,
  Sheet,
  Toggle,
  common,
  useColors,
  useKeyboardHeight,
} from '../parts';
import { SettingsGroup } from './Rows';

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

const descriptions = {
  raw: '尽量保留原话，只做必要的断句和标点整理。',
  light: '去掉口头禅和重复，保留你的语气。',
  structured: '整理要点、分段和编号，适合较长的需求。',
  formal: '整理成礼貌、克制的工作消息或邮件。',
  coding: '整理为编程任务，保留命令、路径和操作限制。',
  custom: '只用你填写的要求，不附加任何预设风格。',
};

export function SpeechSettings({ close }: { close: () => void }) {
  const c = useColors();
  const room = useWindowDimensions().height - useKeyboardHeight();
  // A landscape phone with the keyboard visible can have room for only
  // two lines. Keep the caret inside the visible part of the sheet.
  const editorHeight = Math.max(56, Math.min(194, Math.round(room * 0.42)));
  const [hasKey, setHasKey] = useState<boolean>();
  const [value, change] = useState('');
  const [polish, setPolish] = useState(defaultPolish);
  const [preview, setPreview] = useState(false);
  const [busy, saving] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    void speechSettings
      .read()
      .then((settings) => {
        setHasKey(settings.configured);
        setPolish(settings.polish);
      })
      .catch(() => fail('无法读取安全存储，请解锁后重试。'));
  }, []);
  const disabled = busy || hasKey === undefined;
  const valid = value.trim() ? validSpeechKey(value) : hasKey;
  const custom = polish.style === 'custom';
  const prompt = custom ? polish.prompt : polish.extra;
  const needsPrompt = polish.enabled && custom && !prompt.trim();
  const updatePolish = (patch: Partial<PolishSettings>) =>
    setPolish((prev) => ({ ...prev, ...patch }));
  const editPrompt = (text: string) => updatePolish(custom ? { prompt: text } : { extra: text });
  const back = () => setPreview(false);
  function copyPreset() {
    const copy = () => {
      updatePolish({ style: 'custom', prompt: stylePrompts[polish.style] });
      back();
    };
    if (!polish.prompt.trim()) return copy();
    Alert.alert('替换已有的自定义提示词？', '保存后会覆盖之前的自定义内容。', [
      { text: '取消', style: 'cancel' },
      { text: '替换', onPress: copy },
    ]);
  }
  async function update(remove = false) {
    if (disabled) return;
    saving(true);
    try {
      if (remove) await speechSettings.remove();
      else
        await speechSettings.save(
          custom && !prompt.trim() ? { ...polish, style: defaultPolish.style } : polish,
          value,
        );
      change('');
      close();
    } catch {
      fail('无法更新安全存储，请解锁后重试。');
      saving(false);
    }
  }
  if (preview)
    return (
      <Sheet
        title={polishStyles[polish.style]}
        page="preview"
        back={back}
        close={back}
        footer={
          <Primary label="复制为自定义提示词" testID="copy-polish-preset" onPress={copyPreset} />
        }
      >
        <View style={{ gap: 12 }}>
          <Caption>{polish.style === 'coding' ? 'Argus' : 'OpenLess 1.3.18 · MIT'}</Caption>
          <Text selectable style={[common.body, { color: c.fg, lineHeight: 24 }]}>
            {stylePrompts[polish.style]}
          </Text>
        </View>
      </Sheet>
    );
  return (
    <Sheet
      title="语音输入"
      close={close}
      disabled={busy}
      footer={
        <View style={{ gap: 8 }}>
          {error || (value.trim() && !valid) || needsPrompt ? (
            <Text style={[common.small, { color: c.red }]}>
              {error ||
                (needsPrompt
                  ? '请填写自定义提示词，或选择预设风格。'
                  : '请只填写密钥，不含空格或 Bearer 前缀。')}
            </Text>
          ) : null}
          <Primary
            label="保存"
            testID="save-speech-key"
            busy={busy}
            disabled={disabled || !valid || needsPrompt}
            onPress={() => void update()}
          />
        </View>
      }
    >
      <View style={{ gap: 16 }}>
        <View style={{ gap: 8 }}>
          <Field
            label="DeepSeek API Key"
            testID="speech-key"
            secureTextEntry
            autoComplete="off"
            importantForAutofill="no"
            textContentType="none"
            editable={!disabled}
            value={value}
            onChangeText={change}
            placeholder={hasKey ? '已保存，输入新密钥可替换' : '粘贴 API Key'}
            maxLength={512}
          />
          <Caption>
            密钥保存在本机安全存储中。语音直连 DeepSeek，按时长计费，不经过 SSH 主机或 Codex。
          </Caption>
        </View>
        <View style={{ gap: 8 }}>
          <SettingsGroup>
            <View style={{ paddingHorizontal: 11 }}>
              <Toggle
                label="转写后润色"
                testID="speech-polish"
                value={polish.enabled}
                disabled={disabled}
                onChange={(enabled) => updatePolish({ enabled })}
              />
              {polish.enabled ? (
                <>
                  <Rule />
                  <Choose
                    label="润色模型"
                    testID="polish-model"
                    value={polish.model}
                    options={options(polishModels)}
                    disabled={disabled}
                    onChange={(model) => updatePolish({ model: model as PolishSettings['model'] })}
                  />
                  <Rule />
                  <Choose
                    label="推理强度"
                    testID="polish-effort"
                    value={polish.effort}
                    options={options(polishEfforts)}
                    disabled={disabled}
                    onChange={(effort) =>
                      updatePolish({ effort: effort as PolishSettings['effort'] })
                    }
                  />
                  <Rule />
                  <Choose
                    label="润色风格"
                    testID="polish-style"
                    value={polish.style}
                    options={options(polishStyles)}
                    disabled={disabled}
                    onChange={(style) => updatePolish({ style: style as PolishSettings['style'] })}
                  />
                </>
              ) : null}
            </View>
            {polish.enabled && !custom ? (
              <View style={{ paddingHorizontal: 1 }}>
                <Rule />
                <MenuRow
                  title="查看预设提示词"
                  subtitle={descriptions[polish.style]}
                  testID="preview-polish-preset"
                  disabled={disabled}
                  onPress={() => setPreview(true)}
                />
              </View>
            ) : null}
          </SettingsGroup>
          <Caption>
            润色使用同一个密钥，仅向 DeepSeek 提交本次转写和提示词，按 Token
            另行计费。结果填入草稿，确认后再发送。
          </Caption>
        </View>
        {polish.enabled ? (
          <View>
            <Field
              label={custom ? '自定义提示词' : '补充要求（适用于所有预设）'}
              testID="polish-prompt"
              value={prompt}
              onChangeText={editPrompt}
              editable={!disabled}
              multiline
              maxLength={promptLimit}
              placeholder={custom ? descriptions.custom : '可选，例如把多项需求整理成编号列表'}
              style={{
                minHeight: Math.min(custom ? 168 : 90, editorHeight),
                maxHeight: editorHeight,
                lineHeight: 22,
                textAlignVertical: 'top',
              }}
            />
            <View style={[common.row, { justifyContent: 'space-between' }]}>
              <Caption>
                {prompt.length} / {promptLimit}
              </Caption>
              <Action
                plain
                label="清空"
                testID="reset-polish-prompt"
                disabled={disabled || !prompt}
                onPress={() => editPrompt('')}
              />
            </View>
          </View>
        ) : null}
        {hasKey ? (
          <Primary
            secondary
            danger
            label="移除密钥"
            testID="remove-speech-key"
            disabled={busy}
            onPress={() =>
              Alert.alert('移除语音输入密钥？', '只删除本机保存的密钥，不影响远端主机。', [
                { text: '取消', style: 'cancel' },
                { text: '移除', style: 'destructive', onPress: () => void update(true) },
              ])
            }
          />
        ) : null}
      </View>
    </Sheet>
  );
}
