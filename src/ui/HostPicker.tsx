import { Check, Monitor } from 'lucide-react-native';
import { endpoint } from '../core/hosts';
import type { Workspace } from '../core/workspace';
import { Caption, MenuRow, Sheet, useColors } from './parts';

export function canChat(ws: Workspace) {
  return ws.snapshot().status === 'ready';
}

export function online(ws: Workspace) {
  return canChat(ws) || ws.snapshot().status === 'terminal';
}

type Props = {
  title: string;
  hosts: Workspace[];
  selected?: Workspace;
  select: (ws: Workspace) => void;
  close: () => void;
};

export function HostPicker({ title, hosts, selected, select, close }: Props) {
  const c = useColors();
  return (
    <Sheet title={title} close={close} back={selected ? close : undefined}>
      {hosts.length ? (
        hosts.map((ws) => (
          <MenuRow
            key={ws.sessionKey}
            testID={'pick-host-' + ws.host.id}
            title={ws.host.label}
            subtitle={endpoint(ws.host) + (ws.snapshot().status === 'terminal' ? ' · 仅 SSH' : '')}
            icon={Monitor}
            selected={ws === selected}
            tail={ws === selected ? <Check size={18} color={c.accent} /> : undefined}
            onPress={() => select(ws)}
          />
        ))
      ) : (
        <Caption>没有可用的主机，请先重新连接。</Caption>
      )}
    </Sheet>
  );
}
