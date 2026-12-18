import { useEffect, useRef, useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Eraser,
  FileKey2,
  KeyRound,
  Server,
  SlidersHorizontal,
  ShieldCheck,
  Trash2,
} from 'lucide-react-native';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import type { Workspace } from '../../core/workspace';
import {
  canUseSecret,
  endpoint,
  login,
  parseEndpoint,
  remotePath,
  sameEndpoint,
  sameService,
  type AuthKind,
  type Credential,
  type Host,
} from '../../core/hosts';
import { discover, message } from '../../core/transport';
import type { ModelPreferences, ModelIndex } from '../../core/models';
import { ModelSettings } from './ModelSettings';
import { modelLabel } from './ModelPicker';
import { dial, hosts } from '../../platform/native';
import {
  Action,
  Caption,
  Choose,
  Field,
  IconButton,
  MenuRow,
  NoticeBar,
  Primary,
  Rule,
  Sheet,
  Toggle,
  common,
  ios,
  mono,
  useColors,
} from '../parts';

export type FormData = { host?: Host; loginOnly?: boolean };
type Connect = (
  host: Host,
  secret: Credential,
  remember: boolean,
  signal: AbortSignal,
) => Promise<void>;

export function HostForm({
  host,
  current,
  loginOnly,
  close,
  remove,
  clearMedia,
  onConnect,
  onSave,
  temporary,
}: FormData & {
  current?: Workspace;
  temporary: boolean;
  close: () => void;
  remove: (h: Host) => void;
  clearMedia: (h: Host) => Promise<void>;
  onConnect: Connect;
  onSave: (host: Host, remember: boolean, index?: ModelIndex) => Promise<void>;
}) {
  const c = useColors();
  const [id] = useState(() => host?.id ?? Crypto.randomUUID());
  const [models, setModels] = useState<ModelPreferences | undefined>(host?.models);
  const [modelIndex, setModelIndex] = useState<ModelIndex>();
  const [editingModels, setEditingModels] = useState<Host>();
  const [address, setAddress] = useState(host ? endpoint(host) : ''),
    [label, setLabel] = useState(host?.label ?? '');
  const [auth, setAuth] = useState<AuthKind>(host?.auth ?? 'password');
  const [advanced, setAdvanced] = useState(false),
    [cwd, setCwd] = useState(host?.cwd ?? '');
  const [binary, setBinary] = useState(host?.binary ?? ''),
    [socket, setSocket] = useState(host?.socket ?? '');
  const [remember, setRemember] = useState(!!host?.secret);
  const [secret, setSecret] = useState(''),
    [pass, setPass] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [verify, setVerify] = useState<Host>();
  const [reset, setReset] = useState(false);
  const [cleared, setCleared] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const labelInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  const credentialInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => () => request.current?.abort(), []);
  const cancel = () => {
    request.current?.abort();
    request.current = undefined;
    setBusy(false);
  };
  const dismiss = () => {
    cancel();
    close();
  };
  const changed = () => {
    setError('');
    setSecret('');
    setPass('');
  };
  function profile(): Host {
    const details = parseEndpoint(address);
    const next: Host = {
      ...details,
      id,
      label: label.trim() || details.host,
      auth,
      cwd: remotePath(cwd),
      binary: remotePath(binary),
      socket: remotePath(socket),
    };
    if (host && !reset && sameEndpoint(host, next)) {
      next.fingerprint = host.fingerprint;
      next.algorithm = host.algorithm;
    }
    if (!host || sameService(host, next)) next.models = models;
    return next;
  }
  let hasSaved = false;
  let same = !host,
    connected = false;
  try {
    const next = profile();
    same = !host || sameService(host, next);
    connected = !!current && sameService(current.host, next) && current.host.auth === auth;
    hasSaved = !!host?.secret && canUseSecret(host, next);
  } catch {
    /* editing */
  }
  async function submit(action: 'connect' | 'trust' | 'save') {
    if (busy) return;
    setError('');
    Keyboard.dismiss();
    const run = new AbortController();
    request.current = run;
    setBusy(true);
    try {
      const next = action === 'trust' && verify ? verify : profile();
      if (action === 'save') {
        await onSave(next, remember, modelIndex);
        return;
      }
      if (!secret && !hasSaved) {
        setVerify(undefined);
        throw new Error(auth === 'key' ? '请先选择或粘贴私钥。' : '请输入 SSH 密码。');
      }
      if (!next.fingerprint) {
        const key = await discover(dial, login(next), run.signal);
        if (!run.signal.aborted)
          setVerify({ ...next, fingerprint: key.fingerprint, algorithm: key.algorithm });
        return;
      }
      const credential: Credential | undefined = secret
        ? { kind: auth, value: secret, passphrase: pass || undefined }
        : host && canUseSecret(host, next)
          ? await hosts.getCredential(host)
          : undefined;
      if (!credential) {
        setVerify(undefined);
        throw new Error(auth === 'key' ? '请先选择或粘贴私钥。' : '请输入 SSH 密码。');
      }
      if (!run.signal.aborted) {
        try {
          await onConnect(next, credential, remember, run.signal);
        } catch (err) {
          setVerify(undefined);
          throw err;
        }
      }
    } catch (err) {
      if (!run.signal.aborted) setError(message(err));
    } finally {
      if (!run.signal.aborted) setBusy(false);
    }
  }
  async function importKey(fromClipboard = false) {
    try {
      let content = '';
      if (fromClipboard) content = await Clipboard.getStringAsync();
      else {
        const doc = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
        });
        if (doc.canceled) return;
        const file = new File(doc.assets[0]!.uri);
        try {
          if (file.size > 65536) throw new Error('私钥文件应小于 64 KB。');
          content = await file.text();
        } finally {
          if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/')) && file.exists)
            file.delete();
        }
      }
      if (
        content.length > 65536 ||
        !/(-----BEGIN [^\n]*PRIVATE KEY-----|PuTTY-User-Key-File-)/.test(content)
      )
        throw new Error('无法识别私钥，请确认选择了私钥文件。');
      setSecret(content);
      setError('');
    } catch (err) {
      setError(message(err));
    }
  }
  if (editingModels)
    return (
      <ModelSettings
        host={editingModels}
        ws={connected ? current : undefined}
        value={models}
        close={() => setEditingModels(undefined)}
        save={(settings, index) => {
          setModels(settings);
          setModelIndex(index);
          setEditingModels(undefined);
        }}
      />
    );
  const saveOnly = connected && !secret && !loginOnly && !verify && !temporary;
  const submitLabel = verify
    ? '信任并连接'
    : loginOnly
      ? '连接'
      : saveOnly
        ? '保存设置'
        : host
          ? '保存并连接'
          : '继续';
  return (
    <Sheet
      title={
        verify ? '核对主机指纹' : loginOnly ? host!.label : host ? '编辑连接' : '添加 SSH 主机'
      }
      close={dismiss}
      footer={
        <View style={{ gap: 8 }}>
          {error ? <NoticeBar danger text={error} close={() => setError('')} /> : null}
          <Primary
            testID="submit-host"
            label={busy ? '正在连接…' : submitLabel}
            busy={busy}
            icon={verify ? ShieldCheck : ArrowRight}
            disabled={!verify && !address.trim()}
            onPress={() => void submit(verify ? 'trust' : saveOnly ? 'save' : 'connect')}
          />
          {busy ? (
            <Action label="取消连接" onPress={cancel} plain />
          ) : verify ? (
            <Action
              label="返回修改"
              onPress={() => {
                setVerify(undefined);
                setError('');
              }}
              plain
            />
          ) : !loginOnly && !temporary && !secret && !saveOnly ? (
            <Action
              testID="save-host"
              label="仅保存设置"
              disabled={!address.trim()}
              onPress={() => void submit('save')}
              plain
            />
          ) : null}
        </View>
      }
    >
      {verify ? (
        <View style={{ gap: 16, paddingTop: 5 }}>
          <ShieldCheck color={c.accent} size={34} strokeWidth={1.65} />
          <Text style={[common.body, { color: c.fg }]}>
            请与主机管理员或电脑上已核实的指纹比对。匹配后再继续登录。
          </Text>
          <View style={{ padding: 16, gap: 10, backgroundColor: c.fill, borderRadius: 16 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: c.fg }} selectable>
              {endpoint(verify)}
            </Text>
            <Caption>{verify.algorithm}</Caption>
            <Text
              selectable
              style={{ fontFamily: mono, fontSize: 14, color: c.fg, lineHeight: 21 }}
            >
              {verify.fingerprint}
            </Text>
          </View>
        </View>
      ) : (
        <View style={{ gap: 16, paddingTop: 4 }}>
          {loginOnly ? (
            <MenuRow icon={Server} title={address} />
          ) : (
            <>
              <Field
                label="SSH 地址"
                testID="host-endpoint"
                value={address}
                onChangeText={(value) => {
                  setAddress(value);
                  changed();
                }}
                editable={!busy}
                keyboardType="url"
                placeholder="dev@host.example.com:22"
                autoComplete="off"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => labelInput.current?.focus()}
              />
              <Field
                ref={labelInput}
                label="显示名称（可选）"
                testID="host-label"
                returnKeyType={auth === 'password' ? 'next' : 'done'}
                submitBehavior={auth === 'password' ? 'submit' : 'blurAndSubmit'}
                onSubmitEditing={() => credentialInput.current?.focus()}
                value={label}
                onChangeText={setLabel}
                editable={!busy}
                placeholder="例如 开发机"
              />
            </>
          )}
          <View style={{ gap: 8 }}>
            <Choose
              label="登录方式"
              value={auth}
              testID="host-auth"
              disabled={busy}
              onChange={(v) => {
                setAuth(v as AuthKind);
                changed();
              }}
              options={[
                { label: '密码', value: 'password' },
                { label: '私钥', value: 'key' },
              ]}
            />
            {auth === 'password' ? (
              <Field
                ref={credentialInput}
                label="SSH 密码"
                testID="host-password"
                onSubmitEditing={() => void submit('connect')}
                returnKeyType="go"
                value={secret}
                onChangeText={setSecret}
                secureTextEntry
                editable={!busy}
                placeholder={hasSaved ? '留空使用已保存的密码' : '输入密码'}
                autoComplete="off"
                textContentType="none"
              />
            ) : (
              <View style={{ gap: 10 }}>
                <View style={[common.row, { gap: 6 }]}>
                  <View style={common.fill}>
                    <MenuRow
                      icon={secret ? Check : FileKey2}
                      title={secret ? '已选择私钥' : hasSaved ? '使用已保存的私钥' : '选择私钥文件'}
                      onPress={() => void importKey()}
                      disabled={busy}
                    />
                  </View>
                  <IconButton
                    label="从剪贴板粘贴私钥"
                    icon={ClipboardPaste}
                    onPress={() => void importKey(true)}
                    disabled={busy}
                  />
                </View>
                <Field
                  label="密钥口令（可选）"
                  secureTextEntry
                  onSubmitEditing={() => void submit('connect')}
                  returnKeyType="go"
                  editable={!busy}
                  value={pass}
                  onChangeText={setPass}
                  placeholder="加密私钥需要填此项"
                />
              </View>
            )}
            {temporary ? (
              <Caption>仅本次连接，主机和凭据均不会保存在本机。</Caption>
            ) : (
              <Toggle
                label={ios ? '保存到本机钥匙串' : '在本机安全保存凭据'}
                testID="remember"
                value={remember}
                onChange={setRemember}
                disabled={busy}
              />
            )}
          </View>
          {!loginOnly ? (
            <View>
              <Rule />
              <MenuRow
                icon={SlidersHorizontal}
                testID="host-models"
                title="模型与权限"
                subtitle={same ? modelLabel(models ?? {}) : '请先保存新的主机地址或服务设置'}
                disabled={busy || !same}
                onPress={() => {
                  Keyboard.dismiss();
                  try {
                    setEditingModels(profile());
                  } catch (e) {
                    setError(message(e));
                  }
                }}
              />
              <Rule />
              <MenuRow
                title="更多选项"
                icon={KeyRound}
                onPress={() => setAdvanced(!advanced)}
                tail={
                  advanced ? (
                    <ChevronUp color={c.sub} size={18} />
                  ) : (
                    <ChevronDown color={c.sub} size={18} />
                  )
                }
              />
              {advanced ? (
                <View style={{ gap: 14, paddingTop: 8 }}>
                  <Field
                    label="默认项目目录"
                    placeholder="/home/dev/project"
                    value={cwd}
                    onChangeText={setCwd}
                    editable={!busy}
                  />
                  <Field
                    label="Codex 可执行文件"
                    placeholder="自动查找（包括 npm 和 NVM）"
                    value={binary}
                    onChangeText={setBinary}
                    editable={!busy}
                  />
                  <Field
                    label="共享服务套接字"
                    placeholder="使用当前账号的默认路径"
                    value={socket}
                    onChangeText={setSocket}
                    editable={!busy}
                  />
                  <Caption>
                    使用与桌面「连接」相同的远端账号。只连接已运行的 Codex 共享服务。
                  </Caption>
                  {host?.fingerprint ? (
                    <View style={{ gap: 6 }}>
                      <Text selectable style={[common.small, { fontFamily: mono, color: c.sub }]}>
                        {host.fingerprint}
                      </Text>
                      <Toggle
                        label="重新核对指纹"
                        value={reset}
                        onChange={(value) => {
                          setReset(value);
                          changed();
                        }}
                        disabled={busy}
                      />
                      <MenuRow
                        icon={Eraser}
                        title={cleared ? '媒体缓存已清除' : '清除媒体缓存'}
                        disabled={busy || cleared}
                        tail={null}
                        onPress={() => {
                          void clearMedia(host)
                            .then(() => setCleared(true))
                            .catch(() => setError('无法清除本机图片缓存，请重试。'));
                        }}
                      />
                      <Caption>
                        远端图片在本机加密缓存，所有主机共用 96 MB，最多保留 7
                        天。清除缓存不会删除已下载的文件。
                      </Caption>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {host ? (
                <View style={{ paddingTop: 4 }}>
                  <Rule />
                  <MenuRow
                    icon={Trash2}
                    title="移除连接"
                    danger
                    onPress={() => remove(host)}
                    disabled={busy}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}
