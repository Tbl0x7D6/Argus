import { absolutePath, metadata } from './files';
import { RpcError, type Client } from './rpc';
import { ConnectionError } from './transport';

export type ExportSource = { path: string } | { image: string; name?: string };
export type DownloadStatus = { name: string; bytes: number; total?: number; saving?: boolean };

export function saveName(input: string) {
  const name = (input.split('/').at(-1) || '')
    .replace(/[\\:"*?<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  if (!name) return 'download';
  // Leave headroom for filesystem extensions and duplicate-name suffixes.
  const chars = Array.from(name);
  const extension = name.match(/\.[a-z\d]{1,12}$/i)?.[0] || '';
  let bytes = 0;
  for (let i = 0; i < chars.length; i++) {
    const n = chars[i]!.codePointAt(0)!;
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    if (bytes > 220) return chars.slice(0, i).join('') + extension;
  }
  return name;
}

export function exportName(source: ExportSource) {
  if ('path' in source) return saveName(source.path);
  const mime = source.image.match(/^data:image\/(png|jpeg|gif|webp);base64,/i)?.[1];
  if (!mime) throw new Error('此图片没有可保存的本地内容。');
  const name = saveName((source.name || 'Argus').replace(/\.(?:png|jpe?g|gif|webp)$/i, ''));
  return name + '.' + (mime === 'jpeg' ? 'jpg' : mime.toLowerCase());
}

export function formatBytes(n: number) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// Only metadata travels over app-server. The file itself uses a dedicated
// SSH channel regardless of whether the text or image preview could be read.
export async function downloadRemote(
  client: Client,
  path: string,
  local: string,
  free: number,
  signal: AbortSignal,
  report: (bytes: number, total?: number) => void,
) {
  const full = absolutePath(path);
  const check = () => {
    if (signal.aborted) throw new ConnectionError('cancelled');
  };
  check();
  const before = await metadata(client, full).catch((err: unknown) => {
    if (err instanceof RpcError && err.code === -32601) return undefined;
    throw err;
  });
  check();
  if (before && !before.isFile) throw new Error('只能下载普通文件。');
  const size = before?.sizeBytes ?? undefined;
  const limit =
    Number.isSafeInteger(free) && free >= 0
      ? Math.max(0, free - 8 * 1024 * 1024)
      : Number.MAX_SAFE_INTEGER;
  if (size != null && (!Number.isSafeInteger(size) || size < 0 || size > limit))
    throw new ConnectionError('space');
  report(0, size);
  const bytes = await client.download(full, local, size, limit, signal, (n) => report(n, size));
  check();
  if (before) {
    const after = await metadata(client, full);
    check();
    if (
      !after.isFile ||
      (after.sizeBytes != null && bytes !== after.sizeBytes) ||
      (size != null && bytes !== size) ||
      before.modifiedAtMs !== after.modifiedAtMs
    )
      throw new ConnectionError('fileChanged');
  }
  report(bytes, bytes);
  return bytes;
}
