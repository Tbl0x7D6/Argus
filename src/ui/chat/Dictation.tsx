import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { Check, Mic } from 'lucide-react-native';
import { Recording, speechKey } from '../../platform/speech';
import { Caption, Primary, Sheet, common, useColors } from '../parts';
import { SpeechSettings } from '../settings/SpeechSettings';

const clock = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

export function Dictation({
  close,
  insert,
}: {
  close: () => void;
  insert: (text: string) => void;
}) {
  const c = useColors();
  const current = useRef<Recording | null>(null);
  const [phase, setPhase] = useState<'open' | 'configure' | 'recording' | 'stopped' | 'upload'>(
    'open',
  );
  const [elapsed, setElapsed] = useState(0);
  const [limit, setLimit] = useState(0);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);

  function cancel() {
    const session = current.current;
    current.current = null;
    session?.dispose();
    close();
  }

  useEffect(() => {
    let active = true;
    let askingPermission = false;
    let interval: ReturnType<typeof setInterval>;
    let timer: ReturnType<typeof setTimeout>;
    const state = AppState.addEventListener('change', (next) => {
      // Android can pause the Activity while its own permission dialog is open.
      // No audio stream exists until permission is granted in the foreground.
      if (next === 'background' && !askingPermission) cancel();
    });
    async function start() {
      const configured = await speechKey.configured().catch(() => undefined);
      if (!active) return;
      if (configured === undefined) {
        setError('请解锁设备后重试。');
        return;
      }
      if (!configured) {
        setPhase('configure');
        return;
      }
      askingPermission = true;
      const permission = await requestRecordingPermissionsAsync().catch(() => null);
      askingPermission = false;
      if (!active) return;
      if (!permission?.granted) {
        setError('请在系统设置里允许 Argus 使用麦克风。');
        return;
      }
      if (AppState.currentState !== 'active') {
        setError('请返回前台后重新录制。');
        return;
      }
      const audio = new Recording();
      current.current = audio;
      const seconds = await audio.start();
      if (!seconds || !active || current.current !== audio) return;
      setLimit(seconds);
      setPhase('recording');
      const started = Date.now();
      interval = setInterval(() => {
        if (current.current === audio)
          setElapsed(Math.min(seconds, Math.floor((Date.now() - started) / 1000)));
      }, 250);
      timer = setTimeout(() => {
        clearInterval(interval);
        if (current.current !== audio) return;
        setElapsed(seconds);
        void audio
          .stop()
          .then(() => {
            if (current.current === audio)
              setPhase((prev) => (prev === 'recording' ? 'stopped' : prev));
          })
          .catch(() => {
            if (current.current !== audio) return;
            current.current = null;
            audio.dispose();
            setError('录音已中断，请重新录制。');
          });
      }, seconds * 1000);
    }
    void start().catch((e) => {
      if (!active) return;
      current.current?.dispose();
      current.current = null;
      setError(e instanceof Error ? e.message : '无法启动录音。');
    });
    return () => {
      active = false;
      clearInterval(interval);
      clearTimeout(timer);
      state.remove();
      current.current?.dispose();
      current.current = null;
    };
  }, [attempt]);

  async function finish() {
    const audio = current.current;
    if (!audio || phase === 'upload') return;
    setPhase('upload');
    try {
      const text = await audio.finish();
      if (current.current === audio) {
        insert(text);
        close();
      }
    } catch (e) {
      if (current.current === audio)
        setError(e instanceof Error ? e.message : '转写失败，请重试。');
    } finally {
      if (current.current === audio) current.current = null;
      audio.dispose();
    }
  }

  if (phase === 'configure') return <SpeechSettings close={cancel} />;
  const waiting = phase === 'open' || phase === 'upload';
  return (
    <Sheet title="语音输入" close={cancel}>
      <View style={{ gap: 16 }}>
        {error ? (
          <>
            <Text style={[common.body, { color: c.red }]}>{error}</Text>
            <Primary
              label="重新录制"
              onPress={() => {
                setElapsed(0);
                setError('');
                setPhase('open');
                retry((n) => n + 1);
              }}
            />
          </>
        ) : (
          <>
            <View style={[common.row, common.center, { gap: 12, paddingVertical: 14 }]}>
              {waiting ? (
                <ActivityIndicator color={c.fg} />
              ) : (
                <Mic size={23} color={phase === 'recording' ? c.red : c.sub} />
              )}
              <Text
                accessibilityLiveRegion={waiting ? 'polite' : 'none'}
                style={[common.title, { color: c.fg, fontVariant: ['tabular-nums'] }]}
              >
                {phase === 'upload'
                  ? '正在转写…'
                  : phase === 'open'
                    ? '准备麦克风…'
                    : phase === 'stopped'
                      ? '已达到录音上限'
                      : clock(elapsed) + ' / ' + clock(limit)}
              </Text>
            </View>
            <Caption>录音将直接发送给 DeepSeek 识别，文字只填入当前草稿。</Caption>
            {!waiting ? (
              <Primary
                icon={Check}
                testID="voice-transcribe"
                label={phase === 'recording' ? '结束并转写' : '转写录音'}
                onPress={() => void finish()}
              />
            ) : null}
          </>
        )}
        <Primary secondary testID="voice-cancel" label={error ? '关闭' : '取消'} onPress={cancel} />
      </View>
    </Sheet>
  );
}
