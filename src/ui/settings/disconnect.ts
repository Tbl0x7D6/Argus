import { Alert } from 'react-native';
import type { Workspace } from '../../core/workspace';

export async function allowDisconnect(ws?: Workspace) {
  if (!ws?.terminalOpen) return true;
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      '结束当前终端？',
      '断开「' + ws.host.label + '」的连接会关闭终端，正在运行的命令可能中断。',
      [
        { text: '取消', style: 'cancel', onPress: () => resolve(false) },
        { text: '结束并继续', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}
