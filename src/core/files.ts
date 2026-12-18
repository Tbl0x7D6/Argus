import type { Call } from './rpc';
import { remotePath } from './hosts';

export type FileEntry = { fileName: string; isDirectory: boolean; isFile: boolean };
export type Metadata = {
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  sizeBytes?: number | null;
  modifiedAtMs: number;
};
export const maxImageBytes = 8 * 1024 * 1024;
export const maxTextBytes = 512 * 1024;

export function absolutePath(path: string, cwd?: string) {
  const remote = path.startsWith('/') ? path : cwd?.startsWith('/') ? cwd + '/' + path : undefined;
  if (!remote || /[\x00-\x1f\x7f]/.test(remote) || remote.length > 4096)
    throw new Error('需要远端绝对路径。');
  const parts: string[] = [];
  for (const name of remote.split('/')) {
    if (!name || name === '.') continue;
    if (name === '..') parts.pop();
    else parts.push(name);
  }
  return '/' + parts.join('/');
}
export function parentDirectory(path: string) {
  return absolutePath(path + '/..');
}
export function isMarkdownName(path: string) {
  return /\.(?:md|markdown|mdown|mkd|mkdn|mdx)$/i.test(path);
}
export function isImageName(path: string) {
  return /\.(?:png|jpe?g|webp|gif)$/i.test(path);
}
export function webURL(input: string, assumeHTTPS = false) {
  const raw = input.trim();
  if (!raw || /[\s\\\x00-\x1f\x7f]/.test(raw) || raw.length > 8192) return;
  const url = /^https?:\/\//i.test(raw)
    ? raw
    : assumeHTTPS && !/^[a-z][a-z\d+.-]*:(?!\d)/i.test(raw)
      ? 'https://' + raw
      : '';
  if (!/^https?:\/\/[^/]/i.test(url)) return;
  try {
    const parsed = new URL(url);
    if (
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      !['http:', 'https:'].includes(parsed.protocol)
    )
      return;
    return parsed.href;
  } catch {
    return;
  }
}
export async function directory(rpc: Call, path: string) {
  const result = await rpc.call<{ entries: FileEntry[] }>('fs/readDirectory', {
    path: absolutePath(path),
  });
  return result.entries
    .filter(
      (e) =>
        e.fileName &&
        !/[/\x00-\x1f\x7f]/.test(e.fileName) &&
        e.fileName !== '.' &&
        e.fileName !== '..',
    )
    .sort(
      (a, b) =>
        Number(b.isDirectory) - Number(a.isDirectory) || a.fileName.localeCompare(b.fileName),
    );
}
export async function metadata(rpc: Call, path: string) {
  return rpc.call<Metadata>('fs/getMetadata', { path: absolutePath(path) });
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function decodeText(base64: string) {
  const bytes = new Uint8Array(Math.floor((base64.length * 3) / 4));
  let pos = 0,
    buffer = 0,
    count = 0;
  for (let i = 0; i < base64.length; i++) {
    const char = base64[i]!;
    if (char === '=') break;
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('文件编码无效。');
    buffer = (buffer << 6) | value;
    count += 6;
    if (count >= 8) {
      count -= 8;
      const byte = (buffer >>> count) & 255;
      if (byte === 0) throw new Error('这个二进制文件暂不支持预览。');
      bytes[pos++] = byte;
    }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, pos));
    if (text.includes('\ufffd') && !base64.includes('77+9') && text.split('\ufffd').length > 4)
      throw new Error();
    return text;
  } catch {
    throw new Error('暂时只能预览 UTF-8 文本文件。');
  }
}

export async function readBase64(
  rpc: Call,
  path: string,
  limit: number,
  known?: Metadata,
  sizeMessage?: string,
) {
  const full = absolutePath(path);
  const stat = known ?? (await metadata(rpc, full));
  if (!stat.isFile) throw new Error('请选择普通文件。');
  if (stat.sizeBytes == null || !Number.isSafeInteger(stat.sizeBytes) || stat.sizeBytes < 0)
    throw new Error('此版本的远端没有提供文件大小，已跳过读取。');
  const tooLarge = () =>
    new Error(
      sizeMessage ??
        (limit === maxTextBytes
          ? '仅预览 512 KB 以内的文本。'
          : limit === maxImageBytes
            ? '仅预览 8 MB 以内的图片。'
            : '仅支持读取 ' + limit + ' 字节以内的文件。'),
    );
  if (stat.sizeBytes > limit) throw tooLarge();
  const reply = await rpc.call<{ dataBase64: string }>('fs/readFile', { path: full });
  if (typeof reply.dataBase64 !== 'string') throw new Error('远端没有返回文件内容。');
  const data = reply.dataBase64;
  const size =
    Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (size > limit) throw tooLarge();
  if (data.length % 4 || !/^[A-Za-z\d+/]*={0,2}$/.test(data))
    throw new Error('远端返回的文件编码无效。');
  if (size !== stat.sizeBytes) throw new Error('读取期间文件大小发生变化，请重试。');
  return data;
}
export function fileTarget(link: string, cwd?: string) {
  if (
    !link ||
    /^(?!file:\/\/\/)[a-z][a-z\d+.-]*:/i.test(link) ||
    link.startsWith('//') ||
    link.startsWith('#')
  )
    return;
  try {
    const clean = decodeURIComponent(
      link
        .replace(/^file:\/\//i, '')
        .replace(/#.*$/, '')
        .replace(/:\d+(?::\d+)?$/, ''),
    );
    const target = clean.startsWith('/') || cwd ? absolutePath(clean, cwd) : undefined;
    return remotePath(target);
  } catch {
    return;
  }
}

export type FileView = {
  path: string;
  entries?: FileEntry[];
  size?: number;
  text?: string;
  picture?: boolean;
  file?: boolean;
  unavailable?: string;
  error?: string;
};

export async function fileView(rpc: Call, full: string): Promise<FileView> {
  const info = await metadata(rpc, full);
  if (info.isDirectory) return { path: full, entries: await directory(rpc, full) };
  if (!info.isFile) throw new Error('只能预览目录和普通文件。');
  const size = info.sizeBytes ?? undefined;
  const file = { path: full, size, file: true };
  if (size == null) return { ...file, unavailable: '远端没有返回文件大小，可下载后查看。' };
  if (isImageName(full))
    return size > maxImageBytes
      ? { ...file, unavailable: '图片大于 8 MB，可下载原图查看。' }
      : { ...file, picture: true };
  if (size > maxTextBytes) return { ...file, unavailable: '文件大于 512 KB，可下载完整文件查看。' };
  try {
    return { ...file, text: decodeText(await readBase64(rpc, full, maxTextBytes, info)) };
  } catch (error) {
    if (error instanceof Error && /二进制|UTF-8|文件编码/.test(error.message))
      return { ...file, unavailable: '此格式暂不支持预览，可下载后用其他应用打开。' };
    return { ...file, error: error instanceof Error ? error.message : '无法预览此文件。' };
  }
}
