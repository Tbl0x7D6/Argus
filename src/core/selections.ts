export type Excerpt = { text: string; annotation?: string };
export type Quote = Excerpt & {
  kind: 'quote';
  id: string;
  name: string;
  response: boolean;
};

export function excerptLabel(text: string) {
  return text.trim().slice(0, 120).replace(/\s+/g, ' ');
}

// The desktop client sends these two kinds of context in the text input.
// Native selection offsets aren't DOM offsets, so omit the optional DOM anchor.
function json(value: unknown) {
  return JSON.stringify(value)
    .replaceAll('#', '\\u0023')
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e');
}

export function withSelections(request: string, quotes: Quote[], references: string) {
  const replies = quotes.filter((q) => q.response);
  const selections = quotes.filter((q) => !q.response);
  const sections: string[] = [];
  if (replies.length) {
    sections.push(
      '# Response annotations:\nUse the quoted replies as context for the user’s notes and request.\n' +
        '<response-annotations>\n' +
        json(replies.map(({ id, text, annotation }) => ({ id, text, annotation }))) +
        '\n</response-annotations>',
    );
  }
  if (references) sections.push(references);
  if (selections.length) {
    sections.push(
      '# Selected text:\n\n' +
        selections.map((q, i) => `## Selection ${i + 1} (text)\n${json(q.text)}`).join('\n\n'),
    );
  }
  if (!sections.length) return request;
  const heading = quotes.length ? '## My request:' : '## My request for Codex:';
  return [...sections, heading, request].join('\n');
}

// Decode only complete context blocks. An incomplete paste must remain visible.
export function readSelections(
  message: string,
): { request: string; quotes: Excerpt[] } | undefined {
  if (
    !/^\n?# (?:Response annotations|Selected text):\n/.test(message) &&
    !message.startsWith('## Referenced chats with Codex:\n')
  )
    return;
  const boundary = /^## My request(?: for Codex)?:\n/m.exec(message);
  if (!boundary) return;
  let context = message.slice(0, boundary.index).trim();
  const quotes: Excerpt[] = [];
  try {
    if (context.startsWith('# Response annotations:\n')) {
      const block =
        /^# Response annotations:\n(?:[^\n]*\n)?<response-annotations>\n([^\n]+)\n<\/response-annotations>(?:\n|$)/.exec(
          context,
        );
      if (!block) return;
      const entries = JSON.parse(block[1]!);
      if (!Array.isArray(entries) || !entries.length) return;
      for (const entry of entries) {
        if (
          typeof entry?.text !== 'string' ||
          !entry.text ||
          (entry.annotation != null && typeof entry.annotation !== 'string')
        )
          return;
        quotes.push({
          text: entry.text,
          ...(entry.annotation && { annotation: entry.annotation }),
        });
      }
      context = context.slice(block[0].length).trimStart();
    }
    context = context
      .replace(/^## Referenced chats with Codex:\n[^\n]*\n\[[^\n]*\]\n?/, '')
      .trimStart();
    if (context) {
      if (!context.startsWith('# Selected text:\n\n## Selection 1')) return;
      const blocks = context.slice('# Selected text:\n\n'.length).split(/\n(?=## Selection )/);
      for (const [i, block] of blocks.entries()) {
        const first = block.indexOf('\n');
        if (first < 0) return;
        const heading = block.slice(0, first);
        const label = `## Selection ${i + 1}`;
        const body = block.slice(first + 1).trim();
        const text =
          heading === label ? body : heading === label + ' (text)' ? JSON.parse(body) : null;
        if (typeof text !== 'string' || !text) return;
        quotes.push({ text });
      }
    }
  } catch {
    return;
  }
  if (quotes.length) return { request: message.slice(boundary.index + boundary[0].length), quotes };
}
