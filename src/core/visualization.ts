import { absolutePath, decodeText, metadata, readBase64 } from './files';
import type { Call } from './rpc';
import { fileFreshness, mediaCache } from './mediaCache';

export type Visualization = { path: string; title: string; wide: boolean };
export const visualStart = '\uE200visualize\uE202';
export const visualEnd = '\uE201';
export const maxVisualBytes = 1024 * 1024;

function validPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    path.length <= 4096 &&
    /\.html?$/i.test(path) &&
    path === absolutePath(path)
  );
}

export function parseVisualization(payload: string): Visualization | undefined {
  if (!payload || payload.length > 8192) return;
  try {
    const { path, title, mode } = JSON.parse(payload);
    // The marker contains a path on the connected SSH host, never a URL.
    if (!validPath(path)) return;
    const name =
      typeof title === 'string'
        ? title.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
        : '';
    return { path, title: name.slice(0, 180) || path.split('/').at(-1)!, wide: mode === 'wide' };
  } catch {
    return;
  }
}

export function automaticRoot(
  path: string,
  cwd?: string,
  home?: string,
  threadId?: string,
): string | undefined {
  if (!validPath(path)) return;
  // Even when the project is the user's home, a reference to another
  // thread's private visualization directory still requires a tap.
  const codex = home?.replace(/\/+$/, '');
  if (codex?.startsWith('/') && path.startsWith(codex + '/visualizations/')) {
    const base = codex + '/visualizations/';
    if (!threadId || /[\\/]/.test(threadId)) return;
    const parent = /^\d{4}\/\d\d\/\d\d\/([^/]+)\//.exec(path.slice(base.length));
    if (parent?.[1] === threadId) return base + parent[0].slice(0, -1);
    return;
  }
  const root = cwd?.replace(/\/+$/, '');
  if (root?.startsWith('/') && path.startsWith(root + '/')) return root;
}

export class NeedsConfirmation extends Error {}

// Only ordinary files below a known root may be read without a tap. A symlink
// component gets the same treatment as an outside-project path.
export async function loadVisualization(
  rpc: Call,
  path: string,
  root?: string,
  confirmed = false,
  force = false,
) {
  if (!validPath(path)) throw new Error('图表需要远端 HTML 文件的绝对路径。');
  // Permission to read a linked or external file does not transfer to
  // unconfirmed references, even for exactly the same path.
  const key = JSON.stringify(['visual', path, root, confirmed]);
  const result = await mediaCache(rpc).fetch(
    key,
    fileFreshness,
    async (old) => {
      if (!confirmed) {
        if (!root || !path.startsWith(root + '/')) throw new NeedsConfirmation();
        // Check intermediate directories from the known host root down. A
        // dated directory can itself be a link, even when the file is ordinary.
        let parent = root.replace(/\/visualizations\/\d{4}\/\d\d\/\d\d\/[^/]+$/, '');
        if (!parent) throw new NeedsConfirmation();
        const parts = path.slice(parent.length + 1).split('/');
        if (parts.length > 12) throw new NeedsConfirmation();
        for (const part of parts) {
          const info = await metadata(rpc, parent);
          if (info.isSymlink || !info.isDirectory) throw new NeedsConfirmation();
          parent += '/' + part;
        }
      }
      const info = await metadata(rpc, path);
      if (!confirmed && info.isSymlink) throw new NeedsConfirmation();
      if (!info.isFile) throw new Error('图表需要 HTML 文件。');
      const revision = [info.modifiedAtMs, info.sizeBytes].join(':');
      if (
        old?.revision === revision &&
        Number.isSafeInteger(info.modifiedAtMs) &&
        info.sizeBytes != null
      )
        return old;
      const html = decodeText(
        await readBase64(rpc, path, maxVisualBytes, info, '图表超过 1 MB，可下载原件。'),
      ).trim();
      if (!html) throw new Error('图表文件为空。');
      return { value: html, revision };
    },
    force,
  );
  return { html: result.value, revision: result.revision! };
}

// State survives cell recycling, theme changes and expanding an individual
// chart. Nothing from the widget is forwarded to the server or persisted.
const states = new WeakMap<Call, Map<string, string>>();
export function widgetState(rpc: Call, key: string, value?: string) {
  let entries = states.get(rpc);
  if (value !== undefined) {
    if (!entries) {
      entries = new Map();
      states.set(rpc, entries);
    }
    entries.delete(key);
    entries.set(key, value);
    if (entries.size > 32) entries.delete(entries.keys().next().value!);
  }
  return entries?.get(key);
}
