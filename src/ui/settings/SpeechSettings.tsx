import { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { validSpeechKey } from '../../core/speech';
import { speechKey } from '../../platform/speech';
import { Caption, Field, Primary, Sheet, common, useColors } from '../parts';

export function SpeechSettings({ close }: { close: () => void }) {
  const c = useColors();
  const [hasKey, setHasKey] = useState<boolean>();
  const [value, change] = useState('');
  const [busy, saving] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    void speechKey
      .configured()
      .then(setHasKey)
      .catch(() => fail('无法读取安全存储，请解锁后重试。'));
  }, []);
  async function update(remove = false) {
    if (busy) return;
    saving(true);
    try {
      if (remove) await speechKey.remove();
      else await speechKey.save(value);
      change('');
      close();
    } catch {
      fail('无法更新安全存储，请解锁后重试。');
      saving(false);
    }
  }
  return (
    <Sheet title="语音输入" close={close} disabled={busy}>
      <View style={{ gap: 16 }}>
        <Text style={[common.body, { color: c.fg }]}>
          点消息框旁的麦克风录音。DeepSeek 将语音转成文字，你可以编辑后再发送。
        </Text>
        <Field
          label="DeepSeek API Key"
          testID="speech-key"
          secureTextEntry
          autoComplete="off"
          importantForAutofill="no"
          textContentType="none"
          editable={!busy && hasKey !== undefined}
          value={value}
          onChangeText={change}
          placeholder={hasKey ? '已保存，输入新密钥可替换' : '粘贴 API Key'}
          maxLength={512}
        />
        <Caption>
          密钥仅存于本机安全存储。录音和密钥直连 DeepSeek，不经过 SSH 主机或
          Codex。语音识别按时长计费。
        </Caption>
        {error || (value.trim() && !validSpeechKey(value)) ? (
          <Text style={[common.small, { color: c.red }]}>
            {error || '请只填写密钥，不含空格或 Bearer 前缀。'}
          </Text>
        ) : null}
        <Primary
          label={hasKey ? '替换密钥' : '保存密钥'}
          testID="save-speech-key"
          busy={busy}
          disabled={!validSpeechKey(value)}
          onPress={() => void update()}
        />
        {hasKey ? (
          <Primary
            secondary
            danger
            label="移除密钥"
            testID="remove-speech-key"
            disabled={busy}
            onPress={() =>
              Alert.alert('移除语音识别密钥？', '只删除本机保存的密钥，不影响远端主机。', [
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
