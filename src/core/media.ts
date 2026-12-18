import { maskCode } from './markdown';
import { arr, obj, str } from './history';
import { parseVisualization, visualStart, visualEnd, type Visualization } from './visualization';
import type { Call, Params } from './rpc';
import { fileTarget, isImageName, maxImageBytes, metadata, readBase64, webURL } from './files';
import { diskLifetime, fileFreshness, mediaCache } from './mediaCache';

export type ChatImage =
  | { kind: 'inline'; uri: string }
  | { kind: 'web'; url: string }
  | { kind: 'remote'; path: string; explicit?: boolean }
  | { kind: 'deferred'; ref: { turnId: string; itemId: string; index: number; sourceKey?: string } }
  | { kind: 'missing'; reason: string };
export type ImagePart = { source: ChatImage; alt?: string };

export function inlineImage(data: string) {
  const bytes = data.replace(/^data:image\/(?:jpeg|jpg|png|gif|webp);base64,/i, '');
  if (bytes.length > Math.ceil(maxImageBytes / 3) * 4) throw new Error('图片超过 8 MB。');
  const mime = bytes.startsWith('iVBORw0KGgo')
    ? 'png'
    : bytes.startsWith('/9j/')
      ? 'jpeg'
      : bytes.startsWith('R0lGOD')
        ? 'gif'
        : bytes.startsWith('UklGR') && bytes.slice(11, 16) === 'XRUJQ'
          ? 'webp'
          : undefined;
  if (!mime || !/^[A-Za-z\d+/]+={0,2}$/.test(bytes))
    throw new Error('仅支持 PNG、JPEG、GIF 和 WebP 图片。');
  return 'data:image/' + mime + ';base64,' + bytes;
}

export function resolveSource(value: string, cwd?: string): ChatImage {
  if (value.startsWith('data:')) {
    try {
      return { kind: 'inline', uri: inlineImage(value) };
    } catch {
      return { kind: 'missing', reason: '图片过大或格式不支持' };
    }
  }
  const url = webURL(value);
  if (url) return { kind: 'web', url };
  const path = fileTarget(value, cwd);
  if (path && isImageName(path)) {
    return {
      kind: 'remote',
      path,
      explicit: !cwd || !path.startsWith(cwd.replace(/\/+$/, '') + '/'),
    };
  }
  return { kind: 'missing', reason: '暂时无法读取这张图片' };
}
function rawSource(value: string): ChatImage {
  if (/^https?:\/\//i.test(value)) return resolveSource(value);
  try {
    return { kind: 'inline', uri: inlineImage(value) };
  } catch {
    return { kind: 'missing', reason: '图片过大或格式不支持' };
  }
}
function imageObject(p: Params): ChatImage {
  const r = obj(p.imageRef);
  if (str(r.turnId) && str(r.itemId) && Number.isInteger(r.index) && Number(r.index) >= 0)
    return {
      kind: 'deferred',
      ref: {
        turnId: str(r.turnId),
        itemId: str(r.itemId),
        index: Number(r.index),
        sourceKey: str(r.sourceKey) || undefined,
      },
    };
  const path = str(p.savedPath) || str(p.path);
  const data = str(p.url) || str(p.result) || str(p.data);
  if (data) {
    const source = rawSource(data);
    if (source.kind !== 'missing' || !path) return source;
  }
  if (path && path.startsWith('/')) return { kind: 'remote', path };
  return { kind: 'missing', reason: '远端未提供可读取的图片' };
}
export function itemImages(item: Params): ImagePart[] {
  if (item.type === 'imageView') return [{ source: imageObject(item) }];
  if (item.type === 'imageGeneration') {
    if (!item.result && !item.imageRef && !item.savedPath && !item.fileId) return [];
    return [{ source: imageObject(item), alt: '生成的图片' }];
  }
  const content = item.type === 'mcpToolCall' ? obj(item.result).content : item.content;
  return arr(content)
    .map(obj)
    .filter((p) => p.type === 'image' || p.type === 'localImage')
    .map((p) => ({ source: imageObject(p) }));
}

export function cachedImage(
  rpc: Call | undefined,
  threadId: string | undefined,
  source: ChatImage,
) {
  const key = cacheKey(source, threadId);
  if (!key || !rpc) return;
  // Only immediately revalidated project files get a stale thumbnail.
  // External references still require consent before accessing their paths.
  const grace = source.kind === 'remote' && !source.explicit ? diskLifetime - fileFreshness : 0;
  return mediaCache(rpc).peek(key, grace);
}

export async function loadImage(
  rpc: Call | undefined,
  threadId: string | undefined,
  source: ChatImage,
  force = false,
) {
  if (source.kind === 'inline') return source.uri;
  if (source.kind === 'missing') throw new Error(source.reason);
  if (source.kind === 'web') return source.url;
  if (!rpc) throw new Error('请先连接远端。');
  if (source.kind === 'deferred' && !threadId) throw new Error('会话尚未创建。');
  const cache = mediaCache(rpc);
  const key = cacheKey(source, threadId)!;
  const ttl = source.kind === 'deferred' ? diskLifetime : fileFreshness;
  const asset = await cache.fetch(
    key,
    ttl,
    async (old, store) => {
      // Deferred items are immutable. A path can be reused, so validate its
      // revision after a minute or whenever we start a new workspace.
      const info = source.kind === 'remote' ? await metadata(rpc, source.path) : undefined;
      const revision = info ? JSON.stringify([info.sizeBytes, info.modifiedAtMs]) : undefined;
      const stable =
        !info ||
        (info.isFile &&
          Number.isSafeInteger(info.modifiedAtMs) &&
          info.sizeBytes != null &&
          info.sizeBytes <= maxImageBytes);
      if (stable && old && info && old.revision === revision) return old;
      const storageKey = stable ? JSON.stringify([cache.scope, key, revision]) : undefined;
      if (store && storageKey) {
        try {
          const bytes = await store.read(storageKey);
          if (bytes) return { value: inlineImage(bytes), revision };
        } catch {
          /* A corrupt or evicted entry is a cache miss. */
        }
      }
      if (source.kind === 'remote') {
        const bytes = await readBase64(rpc, source.path, maxImageBytes, info);
        return { value: inlineImage(bytes), revision, saveImageAs: storageKey };
      }
      const result = await rpc.call<{ url?: string; result?: string }>('thread/images/read', {
        threadId,
        ...source.ref,
      });
      const value = result.url || result.result || '';
      const link = webURL(value);
      // Expiring URLs still go through the external-host confirmation flow.
      if (link) return { value: link, transient: true };
      return { value: inlineImage(value), saveImageAs: storageKey };
    },
    force,
  );
  return asset.value;
}

export type Segment = { text: string } | { image: ImagePart } | { visual: Visualization };
type Range = { from: number; to: number; part?: Segment };

function charts(text: string, mask: string, live: boolean) {
  const boundary = /[\uE200\uE201]/g;
  const spans: Range[] = [];
  let offset = 0;
  while (offset < text.length) {
    const from = mask.indexOf('\uE200', offset);
    if (from === -1) break;
    offset = from + 1;
    if (text[from - 1] === '\\') continue;
    if (!text.startsWith(visualStart, from)) {
      if (
        live &&
        text.length - from < visualStart.length &&
        visualStart.startsWith(text.slice(from))
      )
        spans.push({ from, to: text.length });
      continue;
    }
    const start = from + visualStart.length;
    boundary.lastIndex = start;
    const match = boundary.exec(text);
    const end = match?.index ?? text.length;
    const broken = match?.[0] !== visualEnd;
    let to = broken ? end : end + 1;
    const incomplete = !match && live;
    if (broken && !incomplete) {
      const newline = text.slice(start, end).indexOf('\n');
      if (newline >= 0) to = start + newline;
    }
    const visual = !broken && parseVisualization(text.slice(start, end));
    const part = visual ? { visual } : incomplete ? undefined : { text: '〔交互图表格式无效〕' };
    spans.push({ from, to, part });
    offset = to;
  }
  return spans;
}
// Preserve ordinary Markdown when quoting a reply. A host path is also
// useful context for a side conversation, unlike the private-use delimiters.
export function assistantText(text: string) {
  if (!text.includes(visualStart)) return text;
  let result = '',
    offset = 0;
  for (const { from, to, part } of charts(text, maskCode(text), false)) {
    result += text.slice(offset, from);
    if (part && 'visual' in part) result += part.visual.title + '（' + part.visual.path + '）';
    else if (part && 'text' in part) result += part.text;
    offset = to;
  }
  return result + text.slice(offset);
}

// Leave code examples intact. Resolve Markdown only outside fenced or inline code,
// including reference definitions. Native Markdown handles every text fragment.
export function markdownParts(
  markdown: string,
  cwd?: string,
  assistant?: { live: boolean },
): Segment[] {
  const visuals = assistant && markdown.includes('\uE200');
  if (!visuals && !markdown.includes('![')) return [{ text: markdown }];
  const refs = new Map<string, string>();
  const codeMask = maskCode(markdown);
  const ranges: Range[] = visuals ? charts(markdown, codeMask, assistant.live) : [];
  // The marker payload can itself contain image-like syntax. Keep its bytes
  // out of the Markdown scanner, retaining all original offsets.
  let masked = codeMask;
  if (ranges.length) {
    let start = 0;
    masked = '';
    for (const { from, to } of ranges) {
      masked += codeMask.slice(start, from) + ' '.repeat(to - from);
      start = to;
    }
    masked += codeMask.slice(start);
  }
  const definitions = /^ {0,3}\[([^\]\n]+)\]:\s*(?:<([^>\n]+)>|(\S+))[^\n]*/gm;
  for (const m of masked.matchAll(definitions)) refs.set(m[1]!.toLowerCase(), m[2] || m[3]!);
  const tokens =
    /!\[([^\]\n]*)\](?:\(\s*(?:<([^>\n]+)>|((?:\\.|[^\s()\\]|\([^()\n]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[([^\]\n]*)\])?/g;
  for (const match of masked.matchAll(tokens)) {
    const value = match[2] || match[3] || refs.get((match[4] || match[1]!).toLowerCase());
    if (!value) continue;
    ranges.push({
      from: match.index,
      to: match.index + match[0].length,
      part: {
        image: { source: resolveSource(value.replace(/\\([()])/g, '$1'), cwd), alt: match[1] },
      },
    });
  }
  if (!ranges.length) return [{ text: markdown }];
  let offset = 0;
  const parts: Segment[] = [];
  for (const { from, to, part } of ranges.sort((a, b) => a.from - b.from)) {
    if (from < offset) continue;
    const text = markdown.slice(offset, from);
    if (text.trim()) parts.push({ text });
    if (part) parts.push(part);
    offset = to;
  }
  const tail = markdown
    .slice(offset)
    .replace(definitions, (line, ref: string) => (refs.has(ref.toLowerCase()) ? '' : line));
  if (tail.trim()) parts.push({ text: tail });
  return parts;
}

export function missingImage(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  return /(?:\bENOENT\b|\bos error 2\b|\bno such file(?: or directory)?\b|\b(?:file|image) (?:was )?not found\b|文件不存在|找不到(?:该|指定的?)?文件)/i.test(
    msg,
  );
}

// Recycled cells should not keep trying to reload an expired temporary image.
// Scope negative entries to one connection and retry after a short interval.
const expired = new WeakMap<Call, Map<string, number>>();
function cacheKey(source: ChatImage, threadId?: string) {
  return source.kind === 'remote'
    ? 'path:' + source.path
    : source.kind === 'deferred'
      ? JSON.stringify([
          'attachment',
          threadId,
          source.ref.turnId,
          source.ref.itemId,
          source.ref.index,
          source.ref.sourceKey,
        ])
      : undefined;
}
export function imageExpired(
  rpc: Call | undefined,
  threadId: string | undefined,
  source: ChatImage,
  mark = false,
) {
  const key = cacheKey(source, threadId);
  if (!rpc || !key) return false;
  const cache = expired.get(rpc) ?? new Map<string, number>();
  const now = Date.now();
  if (mark) {
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(key, now + 90000);
    expired.set(rpc, cache);
  }
  return (cache.get(key) ?? 0) > now;
}
