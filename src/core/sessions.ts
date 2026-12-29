import { sameService, type Host, type Hosts, type PinAction } from './hosts';
import type { Thread } from './history';
import type { BackgroundOptions, Workspace } from './workspace';

type SessionState = {
  connections: Workspace[];
  current?: Workspace;
  search: string;
  archived: boolean;
};

// Each connection owns its SSH transport, drafts, chat subscriptions and PTY.
// Changing focus only changes which workspace the composer addresses.
export class Sessions {
  private state: SessionState = { connections: [], search: '', archived: false };
  private listeners = new Set<() => void>();
  private paused = false;
  private background?: BackgroundOptions;
  private closed = false;

  constructor(private hosts: Hosts) {}

  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish = (patch: Partial<SessionState> = {}) => {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  };
  find(id?: string) {
    return this.state.connections.find((ws) => ws.host.id === id);
  }
  add(ws: Workspace) {
    if (this.closed || ws.host.disabled) {
      ws.dispose();
      return;
    }
    const old = this.find(ws.host.id);
    if (old === ws) return this.focus(ws);
    old?.dispose();
    const connections = [...this.state.connections.filter((other) => other !== old), ws];
    ws.subscribe(this.publish);
    ws.onArchive = (id) => {
      void this.pin(ws, id, 'unpin').catch(() => {
        // Even if local storage is locked, an archived ID is excluded by thread/list.
      });
    };
    if (this.paused) ws.suspend(this.background);
    const { search, archived } = this.state;
    if (ws.snapshot().search !== search || ws.snapshot().archived !== archived)
      void ws.list(search, archived);
    this.publish({ connections, current: ws });
  }
  focus(ws: Workspace, thread?: Thread) {
    if (!this.state.connections.includes(ws)) return;
    if (thread) ws.select(thread);
    this.publish({ current: ws });
  }
  disconnect(ws: Workspace) {
    if (!this.state.connections.includes(ws)) return;
    const connections = this.state.connections.filter((other) => other !== ws);
    ws.dispose();
    const current = this.state.current === ws ? connections.at(-1) : this.state.current;
    this.publish({ connections, current, ...(!current ? { search: '', archived: false } : {}) });
  }
  sync(profiles: Host[]) {
    for (const ws of this.state.connections) {
      const profile = profiles.find((h) => h.id === ws.host.id);
      if (!profile) continue; // A temporary connection has no profile.
      if (profile.disabled || !sameService(profile, ws.host) || profile.auth !== ws.host.auth) {
        this.disconnect(ws);
        continue;
      }
      Object.assign(ws.host, {
        label: profile.label,
        cwd: profile.cwd,
        models: profile.models,
        secret: profile.secret,
        pins: profile.pins,
      });
    }
    this.publish();
  }
  async pin(ws: Workspace, id: string, action: PinAction) {
    if (this.find(ws.host.id) !== ws) return;
    const profiles = await this.hosts.updatePin(ws.host, id, action);
    // Updating a bookmark must never replace a newer login or profile.
    for (const active of this.state.connections) {
      const profile = profiles.find((h) => sameService(h, active.host));
      if (profile) active.host.pins = profile.pins;
    }
    this.publish();
  }
  list(search = this.state.search, archived = this.state.archived, more = false) {
    this.publish({ search, archived });
    return Promise.all(
      this.state.connections.map((ws) => ws.list(search, archived, more ? 'more' : 'replace')),
    );
  }
  suspend(background?: BackgroundOptions) {
    this.paused = true;
    this.background = background;
    for (const ws of this.state.connections) ws.suspend(background);
  }
  foreground() {
    this.paused = false;
    this.background = undefined;
    for (const ws of this.state.connections) ws.foreground();
  }
  dispose() {
    this.closed = true;
    for (const ws of this.state.connections) ws.dispose();
    this.state = { ...this.state, current: undefined, connections: [] };
    this.listeners.clear();
  }
}
