import { project, type Thread } from './history';
import type { Workspace } from './workspace';

export type ThreadRow = {
  kind: 'thread';
  key: string;
  ws: Workspace;
  thread: Thread;
  order?: number;
};
export type Group = {
  kind: 'group';
  key: string;
  ws: Workspace;
  cwd: string;
  name: string;
  rows: ThreadRow[];
};

export type SidebarRow =
  | ThreadRow
  | Group
  | { kind: 'pins'; key: 'pins' }
  | { kind: 'more'; key: string; group: Group; remaining: number };

const recent = (a: ThreadRow, b: ThreadRow) =>
  (b.thread.updatedAt ?? 0) - (a.thread.updatedAt ?? 0);

// Paths may contain colons, spaces and separator-like characters. Host identity
// is part of both keys, even if two remotes have identical checkouts or IDs.
export function sidebar(connections: Workspace[], search: string, archived: boolean) {
  const index = new Map<string, Group>();
  const pins: ThreadRow[] = [];
  const seen = new Set<string>();
  for (const ws of connections) {
    const state = ws.snapshot();
    if (ws.host.disabled || state.archived !== archived || state.search !== search) continue;
    const ranks = new Map(ws.host.pins?.map((p) => [p.id, p.order]));
    for (const thread of state.threads) {
      if (thread.attachedToThreadId || thread.ephemeral) continue;
      const key = JSON.stringify([ws.host.id, thread.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      const order = archived ? undefined : ranks.get(thread.id);
      const row: ThreadRow = { kind: 'thread', key: 'thread:' + key, ws, thread, order };
      if (order != null && !search) {
        pins.push(row);
        continue;
      }
      const path = thread.cwd || '';
      const cwd = path.replace(/\/+$/, '') || (path ? '/' : '');
      const id = 'group:' + JSON.stringify([ws.host.id, cwd]);
      let group = index.get(id);
      if (!group) {
        group = { kind: 'group', key: id, ws, cwd, name: project(cwd), rows: [] };
        index.set(id, group);
      }
      group.rows.push(row);
    }
  }
  const groups = [...index.values()];
  const names = new Set<string>();
  const duplicate = new Set<string>();
  for (const group of groups) {
    group.rows.sort(recent);
    const label = JSON.stringify([group.ws.host.label, group.name]);
    if (names.has(label)) duplicate.add(label);
    names.add(label);
  }
  for (const group of groups)
    if (duplicate.has(JSON.stringify([group.ws.host.label, group.name])))
      group.name = group.cwd || group.name;
  groups.sort((a, b) => recent(a.rows[0]!, b.rows[0]!));
  pins.sort((a, b) => a.order! - b.order!);
  return { pins, groups };
}

export function sidebarRows(
  { pins, groups }: ReturnType<typeof sidebar>,
  folded: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
  limit: number,
  search: string,
) {
  const rows: SidebarRow[] = [];
  if (pins.length) rows.push({ kind: 'pins', key: 'pins' }, ...pins);
  for (const group of groups) {
    rows.push(group);
    if (folded.has(group.key) && !search) continue;
    const all = expanded.has(group.key) || !!search;
    rows.push(...(all ? group.rows : group.rows.slice(0, limit)));
    if (group.rows.length > limit && !search)
      rows.push({
        kind: 'more',
        key: 'more:' + group.key,
        group,
        remaining: all ? 0 : group.rows.length - limit,
      });
  }
  return rows;
}
