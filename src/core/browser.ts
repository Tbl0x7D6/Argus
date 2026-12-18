import { webURL } from './files';

export type Destination =
  { kind: 'web'; url: string } | { kind: 'preview'; port: number; path: string; url: string };
export function destination(address: string): Destination {
  const input = address.trim();
  const value = /^(?:localhost|127\.0\.0\.1)(?::|\/|$)/i.test(input) ? 'http://' + input : input;
  const url = webURL(value, true);
  if (!url) throw new Error('请填写 HTTPS 网址或 localhost 端口。');
  const parsed = new URL(url);
  if (['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    if (parsed.protocol !== 'http:') throw new Error('SSH 预览使用 HTTP，连接会通过 SSH 加密。');
    const port = Number(parsed.port || '80');
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('端口应在 1 到 65535 之间。');
    return { kind: 'preview', port, path: parsed.pathname + parsed.search + parsed.hash, url };
  }
  if (parsed.protocol !== 'https:')
    throw new Error('外部网页仅支持 HTTPS。预览远端开发服务请填写 localhost 和端口。');
  return { kind: 'web', url };
}

export function allowNavigation(url: string, localOrigin?: string) {
  if (url === 'about:blank') return true;
  const normalized = webURL(url);
  if (!normalized) return false;
  const target = new URL(normalized);
  if (localOrigin) return target.origin === localOrigin;
  return (
    target.protocol === 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
  );
}
