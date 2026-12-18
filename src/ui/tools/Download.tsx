import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ActivityIndicator, Alert, Keyboard, Text, View } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { formatBytes, type DownloadStatus, type ExportSource } from '../../core/download';
import type { Workspace } from '../../core/workspace';
import { ConnectionError, message } from '../../core/transport';
import { saveFile } from '../../platform/export';
import { IconButton, common, useColors } from '../parts';

type Save = (source: ExportSource, target?: Workspace) => void;
type Status = DownloadStatus & { cancel?: () => void; saved?: boolean };
const ActionContext = createContext<Save | null>(null);
const StatusContext = createContext<Status | undefined>(undefined);
export const useSave = () => useContext(ActionContext)!;

// A file panel can belong to a different SSH host than the visible chat.
// Route the panel and its nested Markdown/image previews to the same host.
export function DownloadScope({ ws, children }: { ws: Workspace; children: ReactNode }) {
  const save = useSave();
  const scoped = useCallback((source: ExportSource) => save(source, ws), [save, ws]);
  return <ActionContext.Provider value={scoped}>{children}</ActionContext.Provider>;
}

export function DownloadProvider({ ws, children }: { ws: Workspace; children: ReactNode }) {
  const current = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [status, setStatus] = useState<Status>();
  useEffect(
    () => () => {
      current.current?.abort();
      clearTimeout(timer.current);
    },
    [],
  );
  const save = useCallback<Save>(
    (source, target = ws) => {
      if (current.current) {
        Alert.alert('正在下载', '请先完成或取消当前下载。');
        return;
      }
      const control = new AbortController();
      current.current = control;
      clearTimeout(timer.current);
      Keyboard.dismiss();
      const cancel = () => control.abort();
      void saveFile(source, target.client, control.signal, (s) => {
        if (!control.signal.aborted) setStatus({ ...s, cancel: s.saving ? undefined : cancel });
      })
        .then((saved) => {
          if (saved && !control.signal.aborted) {
            setStatus((s) => (s ? { ...s, saved: true, saving: false, cancel: undefined } : s));
            timer.current = setTimeout(() => setStatus(undefined), 2300);
          } else setStatus(undefined);
        })
        .catch((error: unknown) => {
          setStatus(undefined);
          if (
            !control.signal.aborted &&
            !(error instanceof ConnectionError && error.code === 'cancelled')
          )
            Alert.alert('未能保存文件', message(error));
        })
        .finally(() => {
          if (current.current === control) current.current = undefined;
        });
    },
    [ws],
  );
  return (
    <ActionContext.Provider value={save}>
      <StatusContext.Provider value={status}>{children}</StatusContext.Provider>
    </ActionContext.Provider>
  );
}

export function DownloadProgress({ floating = false }: { floating?: boolean }) {
  const status = useContext(StatusContext),
    c = useColors();
  if (!status) return null;
  const { name, bytes, total, saving, cancel, saved } = status;
  const ratio = total ? Math.min(1, bytes / total) : undefined;
  const detail = saved
    ? '已保存'
    : saving
      ? '正在保存…'
      : ratio == null
        ? bytes
          ? formatBytes(bytes)
          : '准备下载…'
        : Math.floor(ratio * 100) + '%  ·  ' + formatBytes(bytes) + ' / ' + formatBytes(total!);
  return (
    <View
      testID="download-status"
      style={[
        { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: c.rail },
        floating
          ? {
              position: 'absolute',
              left: 16,
              right: 16,
              bottom: 32,
              borderRadius: 16,
              borderColor: c.line,
              borderWidth: 1,
              boxShadow: '0 4px 12px #00000018',
            }
          : null,
      ]}
    >
      <View style={[common.row, { gap: 11 }]}>
        {saved ? (
          <Check size={19} color={c.green} />
        ) : (
          <ActivityIndicator size="small" color={c.muted} />
        )}
        <View style={[common.fill, { gap: 3 }]}>
          <Text numberOfLines={1} style={{ fontWeight: '500', fontSize: 14, color: c.fg }}>
            {name}
          </Text>
          <Text style={{ fontSize: 12, color: c.sub }}>{detail}</Text>
        </View>
        {cancel ? (
          <IconButton
            testID="download-cancel"
            icon={X}
            label="取消下载"
            onPress={cancel}
            size={18}
          />
        ) : null}
      </View>
      {ratio != null && !saving && !saved ? (
        <View style={{ marginTop: 4, height: 3, borderRadius: 2, backgroundColor: c.line }}>
          <View
            style={{
              width: (ratio * 100 + '%') as `${number}%`,
              height: 3,
              borderRadius: 2,
              backgroundColor: c.accent,
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
