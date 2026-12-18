import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { Box, Check, Folder, FolderOpen, Monitor, Shield, SquarePen } from 'lucide-react-native';
import { HostPicker } from '../HostPicker';
import { PermissionChoices } from '../chat/ConversationTools';
import { ModelPicker, modelLabel } from '../settings/ModelPicker';
import { Setting, SettingsGroup } from '../settings/Rows';
import type { Launch } from '../../core/models';
import { permissionLabel } from '../../core/permissions';
import { project } from '../../core/history';
import { remotePath } from '../../core/hosts';
import { message } from '../../core/transport';
import type { Workspace } from '../../core/workspace';
import { Caption, Field, MenuRow, NoticeBar, Primary, Rule, Sheet, useColors } from '../parts';

export function NewChat({
  ws,
  hosts,
  changeHost,
  cwd,
  close,
  onStart,
}: {
  ws: Workspace;
  hosts: Workspace[];
  changeHost: (target: Workspace) => void;
  cwd?: string;
  close: () => void;
  onStart: () => void;
}) {
  const state = ws.snapshot();
  const c = useColors();
  const canSwitch = hosts.some((target) => target !== ws);
  const dirs = [
    ...new Set(
      [cwd, state.main?.snapshot().cwd, ws.host.cwd, ...state.threads.map((t) => t.cwd)].filter(
        (s): s is string => !!s,
      ),
    ),
  ].slice(0, 6);
  const [path, setPath] = useState(dirs[0] ?? ''),
    [error, setError] = useState('');
  const [choice, setChoice] = useState<Launch>(() => ({
    model: ws.host.models?.model,
    effort: ws.host.models?.effort,
    permission: ws.host.models?.permission,
  }));
  const [picker, setPicker] = useState<'host' | 'model' | 'permission'>();
  const back = () => setPicker(undefined);
  function start() {
    try {
      if (ws.snapshot().status !== 'ready') throw new Error('连接中断，请在重新连接后再试。');
      const cwd = remotePath(path);
      ws.select(undefined, cwd, choice);
      onStart();
      close();
    } catch (err) {
      setError(message(err));
    }
  }
  if (picker === 'host')
    return (
      <HostPicker
        title="新对话 · 选择主机"
        hosts={hosts}
        selected={ws}
        select={(target) => (target === ws ? back() : changeHost(target))}
        close={back}
      />
    );
  if (picker === 'model')
    return (
      <ModelPicker
        ws={ws}
        cwd={path.startsWith('/') ? path : undefined}
        initial={choice}
        close={back}
        apply={(next) => {
          setChoice({ ...choice, model: next.model, effort: next.effort });
          back();
        }}
      />
    );
  if (picker === 'permission')
    return (
      <Sheet title="会话权限" close={back} back={back}>
        <PermissionChoices
          current={choice.permission}
          scope="此选择仅用于这次新建的主会话。"
          apply={(permission) => {
            setChoice({ ...choice, permission });
            back();
          }}
        />
      </Sheet>
    );
  return (
    <Sheet
      title={canSwitch ? '新对话' : '新对话 · ' + ws.host.label}
      close={close}
      footer={<Primary label="开始对话" icon={SquarePen} onPress={start} testID="create-thread" />}
    >
      <View style={{ paddingTop: 3, gap: 14 }}>
        {canSwitch ? (
          <SettingsGroup>
            <Setting
              icon={Monitor}
              title="主机"
              value={ws.host.label}
              testID="new-host"
              open={() => {
                Keyboard.dismiss();
                setPicker('host');
              }}
            />
          </SettingsGroup>
        ) : null}
        <Field
          label="远端工作目录"
          placeholder={ws.host.cwd || '使用远端默认目录'}
          testID="new-path"
          value={path}
          onChangeText={setPath}
          onSubmitEditing={start}
        />
        <SettingsGroup>
          <Setting
            icon={Box}
            title="模型"
            value={modelLabel(choice)}
            testID="new-model"
            open={() => {
              Keyboard.dismiss();
              setPicker('model');
            }}
          />
          <Rule />
          <Setting
            icon={Shield}
            title="权限"
            value={permissionLabel(choice.permission)}
            testID="new-permission"
            open={() => {
              Keyboard.dismiss();
              setPicker('permission');
            }}
          />
        </SettingsGroup>
        {choice.model ? (
          <Caption>
            {choice.model.provider}
            {choice.model.path ? ' · ' + choice.model.path : ''}
          </Caption>
        ) : null}
        {error ? <NoticeBar text={error} danger /> : null}
        {dirs.length ? (
          <View style={{ gap: 4 }}>
            <Caption>最近项目</Caption>
            {dirs.map((dir) => (
              <MenuRow
                key={dir}
                onPress={() => setPath(dir)}
                icon={path === dir ? FolderOpen : Folder}
                title={project(dir)}
                subtitle={dir}
                selected={path === dir}
                tail={path === dir ? <Check color={c.accent} size={17} /> : <View />}
              />
            ))}
          </View>
        ) : null}
        <Caption>第一条消息发送时才会在 {ws.host.label} 上创建会话。</Caption>
      </View>
    </Sheet>
  );
}
