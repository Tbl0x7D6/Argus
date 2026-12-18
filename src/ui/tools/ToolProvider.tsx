import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Alert, Keyboard } from 'react-native';
import type { Workspace } from '../../core/workspace';
import type { Chat } from '../../core/chat';
import { type Mention } from '../../core/resources';
import { message } from '../../core/transport';
import { Files } from './Files';
import { Browser } from './Browser';
import { DownloadScope } from './Download';

type Tool = { kind: 'files' | 'browser'; ws: Workspace; chat?: Chat; initial?: string };
type Actions = {
  openOnHost: (kind: Tool['kind'], target: Workspace) => void;
  files: (chat?: Chat, path?: string) => void;
  browser: (chat?: Chat, url?: string) => void;
};
const ToolContext = createContext<Actions | null>(null);
export function useTools() {
  return useContext(ToolContext)!;
}
export function ToolProvider({ ws, children }: { ws: Workspace; children: ReactNode }) {
  const [tool, setTool] = useState<Tool>();
  const actions = useMemo<Actions>(
    () => ({
      openOnHost: (kind, target) => {
        const { side, main } = target.snapshot();
        setTool({ kind, ws: target, chat: target === ws ? side || main : undefined });
      },
      files: (chat, initial) => {
        Keyboard.dismiss();
        setTool({ kind: 'files', ws, chat, initial });
      },
      browser: (chat, initial) => {
        Keyboard.dismiss();
        setTool({ kind: 'browser', ws, chat, initial });
      },
    }),
    [ws],
  );
  const close = useCallback(() => setTool(undefined), []);
  const attach = tool?.chat
    ? (item: Mention) => {
        try {
          tool.chat!.attach(item);
          close();
        } catch (e) {
          Alert.alert('无法引用', message(e));
        }
      }
    : undefined;
  return (
    <ToolContext.Provider value={actions}>
      {children}
      {tool?.kind === 'files' ? (
        <DownloadScope ws={tool.ws}>
          <Files
            ws={tool.ws}
            initial={tool.initial}
            openWeb={(url) => setTool({ ...tool, kind: 'browser', initial: url })}
            root={tool.chat?.snapshot().cwd || tool.ws.host.cwd}
            close={close}
            attach={attach}
          />
        </DownloadScope>
      ) : null}
      {tool?.kind === 'browser' ? (
        <Browser ws={tool.ws} initial={tool.initial} close={close} attach={attach} />
      ) : null}
    </ToolContext.Provider>
  );
}
