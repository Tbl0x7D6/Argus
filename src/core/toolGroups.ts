import type { Row } from './timeline';

export type ToolGroup = {
  kind: 'toolGroup';
  key: string;
  items: Row[];
  label: string;
  count: number;
  failed: number;
  live: boolean;
  expanded: boolean;
};
export type DisplayRow = Row | ToolGroup;
export function toolFailed(row: Row) {
  return ['failed', 'declined', 'error', 'cancelled', 'canceled'].includes(row.status || '');
}

function groupable(row: Row) {
  // User-visible images and milestones such as entering review stay in place.
  return (
    !row.images?.length &&
    !row.standalone &&
    (row.kind === 'command' ||
      row.kind === 'tool' ||
      row.kind === 'thought' ||
      row.kind === 'changes')
  );
}
function labelOf(row: Row) {
  const value = row.summary || row.label || (row.kind === 'command' ? '运行命令' : '调用工具');
  return value.slice(0, 250).replace(/\s+/g, ' ').trim();
}

// Render runs as a header and optional virtualized children. Keep the original
// rows intact for paging, live deltas, user actions, and precise failure details.
export function displayRows(
  rows: Row[],
  toggled: ReadonlySet<string>,
  running: boolean,
  collapse = true,
) {
  const result: DisplayRow[] = [];
  for (let i = 0; i < rows.length;) {
    const first = rows[i]!;
    if (!groupable(first)) {
      result.push(first);
      i++;
      continue;
    }
    const start = i;
    let count = 0,
      failed = 0,
      unfolded = !collapse;
    let current: Row | undefined, latest: Row | undefined;
    while (i < rows.length && rows[i]!.turnId === first.turnId && groupable(rows[i]!)) {
      const row = rows[i++]!;
      if (toggled.has(row.key)) unfolded = collapse;
      if (row.kind === 'thought') continue;
      count++;
      if (toolFailed(row)) failed++;
      if (running && (row.live || row.status === 'inProgress')) current = row;
      latest = row;
    }
    if (count < 2 || !latest) {
      for (let j = start; j < i; j++) result.push(rows[j]!);
      continue;
    }
    const items = rows.slice(start, i);
    result.push({
      kind: 'toolGroup',
      key: 'group:' + first.key,
      items,
      count,
      failed,
      expanded: unfolded,
      label: labelOf(current || latest),
      live: !!current,
    });
    if (unfolded) for (const row of items) result.push(row);
  }
  return result;
}

// Remember a member key rather than the group's position. If a previous page
// prepends more calls to this run the expanded group stays expanded.
export function toggleGroup(keys: ReadonlySet<string>, group: ToolGroup) {
  const next = new Set(keys);
  if (group.items.some((item) => next.has(item.key)))
    for (const item of group.items) next.delete(item.key);
  else next.add(group.items[0]!.key);
  return next;
}
