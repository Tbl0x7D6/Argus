// Mask syntax we must leave untouched, preserving UTF-16 offsets.
export function maskCode(markdown: string) {
  const fence =
    /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)[\s\S]*?(?:^ {0,3}\1[ \t]*(?=\n|$)|(?![\s\S]))|^(?:    |\t)[^\n]*|(`+)[^\n]*?\2|\\[!\\]/gm;
  return markdown.replace(fence, (m) => ' '.repeat(m.length));
}

// The native renderer accepts dollar delimiters, with word boundaries on both
// sides. Codex also emits TeX delimiters and formulas adjoining CJK characters.
// Transform only complete pairs for display. Keep the original for copy/quote.
export function mathMarkdown(source: string) {
  if (!/\\(?:\(|\[)|\$/.test(source)) return source;
  const mask = maskCode(source).replace(/\]\((?:\\.|[^)\\\n])*\)/g, (m) => ' '.repeat(m.length));
  const tokens = /\\[()[\]$]|\$+|\n[ \t]*\n/g;
  let open: { start: number; end: number; close: string } | undefined;
  let result = '',
    offset = 0;
  for (const token of mask.matchAll(tokens)) {
    const mark = token[0],
      i = token.index;
    if (mark.startsWith('\n')) {
      open = undefined;
      continue;
    }
    if (mark === '\\$') continue;
    if (open && mark === open.close) {
      const tex = source.slice(open.end, i).trim();
      // A price followed by another price has no closing dollar.
      if (
        mark === '$' &&
        (/\n/.test(tex) || /\s/.test(source[i - 1]!) || /\d/.test(source[i + 1] ?? ''))
      ) {
        open = undefined;
      } else {
        if (tex) {
          result += source.slice(offset, open.start);
          offset = i + mark.length;
          if (mark === '$$' || mark === '\\]') {
            if (result && !result.endsWith('\n')) result += '\n\n';
            result += '$$' + tex + '$$';
            if (offset < source.length && source[offset] !== '\n') result += '\n\n';
          } else {
            if (/[\p{L}\p{N}]/u.test(source[open.start - 1] ?? '')) result += ' ';
            result += '$' + tex + '$';
            if (/[\p{L}\p{N}]/u.test(source[offset] ?? '')) result += ' ';
          }
        }
        open = undefined;
        continue;
      }
    }
    if (open && open.close !== '$') continue;
    if (mark === '$' && (!source[i + 1] || /\s/.test(source[i + 1]!))) continue;
    const close =
      mark === '\\('
        ? '\\)'
        : mark === '\\['
          ? '\\]'
          : mark === '$' || mark === '$$'
            ? mark
            : undefined;
    if (close) open = { start: i, end: i + mark.length, close };
  }
  return result + source.slice(offset);
}
