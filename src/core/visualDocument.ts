// The host owns the WebView. The remote fragment runs inside a separate,
// opaque-origin sandbox with no parent DOM access. The only messages the
// native side handles are layout, rendering status and small local snapshots.
const limit = 16 * 1024;
const chartLibrary = 'https://persistent.oaistatic.com/plugins/visualize/';
// Only known, version-pinned first-party ES modules load automatically. The
// older element.js is a re-export and imports both files from this release.
// The page never chooses a CSP origin or an arbitrary URL for this list.
const release = '7640c99ce4abab3b0e946fc933d710c21b4189ca8616a6b864ffd4dbf37cc2a6';
const modules = [
  ['1.10.3/element.js', release + '/element.js', release + '/runtime.js'],
  ['1.13.7/plot.js'],
  ['1.13.7/controls.js'],
].map((group) => group.map((path) => chartLibrary + 'charts/' + path));

export function chartModules(fragment: string) {
  if (!fragment.includes(chartLibrary)) return [];
  const urls = new Set<string>();
  for (const match of fragment.matchAll(
    /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\bsrc\s*=\s*)["'](https:\/\/[^"'\s]+)["']/g,
  ))
    urls.add(match[1]!);
  return modules.filter(([url]) => urls.has(url!)).flat();
}

const libraries = [
  chartLibrary,
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net',
  'https://esm.sh',
  'https://unpkg.com',
];
const fonts = [
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://fonts.bunny.net',
];

export type VisualEvent =
  | { type: 'height'; height: number }
  | { type: 'state'; state: string }
  | { type: 'library' | 'error' };

export function visualEvent(message: string): VisualEvent | undefined {
  if (!message || message.length > limit + 128) return;
  try {
    const data = JSON.parse(message);
    if (
      data.type === 'height' &&
      typeof data.height === 'number' &&
      Number.isFinite(data.height) &&
      data.height > 0
    )
      return { type: 'height', height: Math.min(12000, Math.ceil(data.height)) };
    if (data.type === 'library' || data.type === 'error') return { type: data.type };
    if (
      data.type === 'state' &&
      data.state &&
      typeof data.state === 'object' &&
      !Array.isArray(data.state)
    ) {
      const state = JSON.stringify({
        modelContent: data.state.modelContent ?? null,
        privateContent: data.state.privateContent ?? null,
      });
      if (new TextEncoder().encode(state).length <= limit) return { type: 'state', state };
    }
  } catch {
    /* Drop malformed messages from untrusted pages. */
  }
}

function policy(shell: boolean, online: boolean, pinned: string[]) {
  const scripts = (online ? libraries : pinned).join(' ');
  const resources = online ? [...libraries, ...fonts].join(' ') : '';
  return [
    "default-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `script-src 'unsafe-inline' ${scripts}`,
    `style-src 'unsafe-inline' ${resources}`,
    `img-src data: blob: ${resources}`,
    `font-src data: ${resources}`,
    'media-src data: blob:',
    'worker-src blob:',
    shell ? "frame-src 'self' about:" : "frame-src 'none'",
  ].join('; ');
}

// Script literals must never allow a fragment title, a state value or an
// embedded closing script tag to escape the trusted wrapper.
function literal(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function styles(dark: boolean) {
  return `:root{
  color-scheme:${dark ? 'dark' : 'light'};
  --background:${dark ? '#191a1d' : '#fff'};--foreground:${dark ? '#f0f1f4' : '#16171a'};
  --card:${dark ? '#282a2e' : '#f5f6f7'};--card-foreground:var(--foreground);
  --popover:var(--background);--popover-foreground:var(--foreground);
  --primary:${dark ? '#83c3ff' : '#1964c7'};--primary-foreground:${dark ? '#121316' : 'white'};
  --secondary:var(--card);--secondary-foreground:var(--foreground);
  --muted:var(--card);--muted-foreground:${dark ? '#b7bac1' : '#60656e'};
  --accent:${dark ? '#223550' : '#eaf2ff'};--accent-foreground:var(--foreground);
  --border:${dark ? '#414349' : '#dfe1e5'};--input:var(--border);--ring:var(--primary);
  --red:${dark ? '#ff9085' : '#be342e'};--destructive:var(--red);
  --yellow:${dark ? '#ffd240' : '#ffc300'};
  --viz-series-1:${dark ? '#83c3ff' : '#339cff'};--viz-series-2:${dark ? '#f59a56' : '#f3883b'};
  --viz-series-3:${dark ? '#74d58b' : '#5dc977'};--viz-series-4:${dark ? '#f08fc0' : '#eb77b1'};
  --viz-series-5:${dark ? '#aa91ef' : '#9b79ec'};--viz-series-6:${dark ? '#5acbc2' : '#3ab9b1'};
  --blue:var(--viz-series-1);--orange:var(--viz-series-2);--green:var(--viz-series-3);--purple:var(--viz-series-5);
  --font-size-base:14px;--font-size-normal:14px;--font-size-small:12px;--radius:14px;
  --radius-lg:var(--radius);--radius-sm:7px;--radius-md:10px;--radius-full:999px;
  --font-sans:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;--font-family:var(--font-sans);
  color:var(--foreground);background:var(--background);accent-color:var(--primary);
  font:400 var(--font-size-base)/1.5 var(--font-sans);-webkit-text-size-adjust:100%;
}
*{box-sizing:border-box}
body{margin:0;display:flow-root;overflow-wrap:break-word}
h1,h2,h3,p{margin:0}h1,h2,h3{line-height:1.3;font-weight:600}h1{font-size:1.45em}h2{font-size:1.28em}h3{font-size:1.12em}
img,canvas,svg{max-width:100%}button,input,textarea,select{font:inherit;color:inherit;max-width:100%}
.viz-row,.viz-controls,.nav,.form-check{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.viz-controls{gap:10px 12px}.viz-controls[role=group]{gap:8px}.viz-controls[role=group]>.btn{min-width:42px;padding-inline:10px}.viz-controls>.form-label{flex:1 1 max(225px,calc(50% - 10px))}
.form-label{display:flex;align-items:center;flex-wrap:wrap;flex:1;gap:0 7px;min-width:0;font-weight:500}
.form-label>span+output{margin-left:auto}.form-label>output{font-weight:400;font-variant-numeric:tabular-nums}
.form-range,.form-control,.form-select{width:100%;flex-basis:100%;min-width:0;min-height:42px;margin:0}
.form-range{display:block;touch-action:pan-y;accent-color:var(--foreground)}
.form-control,.form-select,.btn,.nav-link{background:var(--background);border:1px solid var(--border);border-radius:10px;padding:7px 12px}
.form-control,.form-select{font-size:16px}.btn,.nav-link,.form-check{min-height:40px}.btn,.nav-link{border-radius:24px}
.btn-ghost,.nav-link{background:transparent;border-color:transparent}
.btn-primary,.btn[aria-pressed=true],.btn.is-selected{background:var(--primary);color:var(--primary-foreground);border-color:transparent}
.btn:disabled{opacity:.45}.nav-link.active,.nav-link[aria-selected=true],.btn[aria-selected=true]{background:var(--muted)}
.form-check-input{width:18px;height:18px;margin:0}.btn-block{width:100%}
.card,.viz-badge{padding:12px;border-radius:var(--radius);background:var(--card)}
.viz-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:10px}
.viz-stat-value{font-weight:500;font-size:1.55em}.viz-badge{border-radius:99px;padding:2px 8px}
.text-small{font-size:12px}.text-muted{color:var(--muted-foreground)}.text-destructive{color:var(--red)}
.tabular-nums,.table{font-variant-numeric:tabular-nums}.text-end{text-align:end}.text-center{text-align:center}
.text-nowrap{white-space:nowrap}.table-responsive{overflow:auto}.table{border-collapse:collapse;width:100%;text-align:start}
.table td,.table th{padding:7px;border-bottom:1px solid var(--border)}.table-sm td,.table-sm th{padding:4px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
hr{border:0;border-bottom:1px solid var(--border)}
[hidden]{display:none!important}`;
}

function bootstrap(dark: boolean, state: string | undefined) {
  return `(() => {
  // Dense 2D canvases can block the Android WebView compositor during a
  // drag. Prefer a CPU backing store there. Leave explicit hints and other
  // contexts (particularly WebGL) to the author and browser.
  if (/Android/i.test(navigator.userAgent)) {
    const canvas = HTMLCanvasElement.prototype;
    const getContext = canvas.getContext;
    canvas.getContext = function(kind, options) {
      if (kind === '2d' && options?.willReadFrequently === undefined && !options?.desynchronized)
        return getContext.call(this, kind, {...options, willReadFrequently:true});
      return getContext.apply(this, arguments);
    };
  }
  const send = (data) => parent.postMessage(data, '*');
  let height = 0, scheduled = false, mounted = false;
  function measure() {
    if (!mounted || scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const next = Math.ceil(document.body.getBoundingClientRect().height);
      if (next > 0 && next !== height) {
        height = next;
        send({type:'height',height});
      }
    });
  }
  new ResizeObserver(measure).observe(document.body);
  // Defer the first size until module scripts have been evaluated. This
  // avoids exposing disabled controls alone while the chart loads.
  addEventListener('DOMContentLoaded',() => { mounted = true; measure(); });
  addEventListener('load',measure);
  addEventListener('error', e => {
    if (!e.target || e.target === window || e.target.tagName === 'SCRIPT') send({type:'error'});
  },true);
  addEventListener('securitypolicyviolation', e => {
    if (/^(script|style|font|img)-src/.test(e.effectiveDirective) && /^https:/.test(e.blockedURI))
      send({type:'library'});
  });
  const host = window.openai = {
    theme: ${literal(dark ? 'dark' : 'light')},
    widgetState: JSON.parse(${literal(state ?? 'null')}),
    async setWidgetState(value) {
      const next = {modelContent:value?.modelContent ?? null,privateContent:value?.privateContent ?? null};
      const json = JSON.stringify(next);
      if (json.length > ${limit} || new TextEncoder().encode(json).length > ${limit})
        throw new Error('Widget state is too large');
      host.widgetState = JSON.parse(json);
      send({type:'state',state:host.widgetState});
    }
  };
  function tab(button) {
    const list = button.closest('[role=tablist]');
    if (!list || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    for (const b of list.querySelectorAll('[role=tab]')) {
      const selected = button === b;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-selected',String(selected));
      const panel = document.getElementById(b.getAttribute('aria-controls'));
      if (panel) panel.hidden = !selected;
    }
  }
  document.addEventListener('click', e => {
    const button = e.target.closest?.('[role=tab]');
    if (button) tab(button);
  });
})();`;
}

const metadata = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off">`;

export function visualDocument(
  fragment: string,
  dark: boolean,
  online: boolean,
  state?: string,
  full = false,
) {
  // WebKit can give a subframe its own pan gesture even when the outer
  // WKWebView doesn't scroll. Let vertical drags reach the message list.
  const scrolling = full ? '' : 'html,body{overflow:clip}';
  const pinned = online ? [] : chartModules(fragment);
  const frame = `<!doctype html><html lang="zh-CN" data-theme="${dark ? 'dark' : 'light'}"><head>${metadata}
<meta http-equiv="Content-Security-Policy" content="${policy(false, online, pinned)}">
<style>${styles(dark)}${scrolling}</style></head>
<body><script>${bootstrap(dark, state)}</script>
${fragment}
</body></html>`;
  return `<!doctype html><html lang="zh-CN"><head>${metadata}
<meta http-equiv="Content-Security-Policy" content="${policy(true, online, pinned)}">
<style>html,body,iframe{background:transparent;margin:0;padding:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style></head>
<body><iframe title="交互图表" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"></iframe>
<script>
(() => {
  const frame = document.querySelector('iframe');
  addEventListener('message', e => {
    if (e.source !== frame.contentWindow || e.origin !== 'null') return;
    const data = e.data;
    if (!['height','state','error','library'].includes(data?.type)) return;
    try {
      const value = JSON.stringify(data);
      if (value.length <= ${limit + 128}) window.ReactNativeWebView.postMessage(value);
    } catch {}
  });
  frame.srcdoc = ${literal(frame)};
})();
</script></body></html>`;
}

export function visualNavigation(url: string) {
  return url === 'about:blank' || url === 'about:srcdoc';
}
