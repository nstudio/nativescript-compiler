// Corpus 05: Recursive Markdown AST parser & renderer (Marked/Unified pattern).
type InlineNode =
  | { kind: 'text'; value: string }
  | { kind: 'bold'; children: InlineNode[] }
  | { kind: 'code'; value: string };

type BlockNode =
  | { kind: 'heading'; level: number; children: InlineNode[] }
  | { kind: 'paragraph'; children: InlineNode[] }
  | { kind: 'list'; items: InlineNode[][] };

function parseInline(src: string): InlineNode[] {
  const out: InlineNode[] = [];
  let i = 0;
  let buf = '';
  const flush = () => {
    if (buf) {
      out.push({ kind: 'text', value: buf });
      buf = '';
    }
  };
  while (i < src.length) {
    if (src.startsWith('**', i)) {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ kind: 'bold', children: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ kind: 'code', value: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    buf += src[i];
    i++;
  }
  flush();
  return out;
}

function parseMarkdown(doc: string): BlockNode[] {
  const blocks: BlockNode[] = [];
  let pendingList: InlineNode[][] = [];
  const flushList = () => {
    if (pendingList.length) {
      blocks.push({ kind: 'list', items: pendingList });
      pendingList = [];
    }
  };
  for (const raw of doc.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flushList();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flushList();
      blocks.push({ kind: 'heading', level: h[1].length, children: parseInline(h[2]) });
    } else if (line.startsWith('- ')) {
      pendingList.push(parseInline(line.slice(2)));
    } else {
      flushList();
      blocks.push({ kind: 'paragraph', children: parseInline(line) });
    }
  }
  flushList();
  return blocks;
}

function renderInline(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.kind) {
        case 'text':
          return n.value;
        case 'bold':
          return `<strong>${renderInline(n.children)}</strong>`;
        case 'code':
          return `<code>${n.value}</code>`;
      }
    })
    .join('');
}

function renderHtml(blocks: BlockNode[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case 'heading':
          return `<h${b.level}>${renderInline(b.children)}</h${b.level}>`;
        case 'paragraph':
          return `<p>${renderInline(b.children)}</p>`;
        case 'list':
          return `<ul>${b.items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ul>`;
      }
    })
    .join('');
}

const sample = ['# Hello **World**', '', 'Use `ns compile` for **fast** builds.', '- Item **one**', '- Item `two`'].join('\n');
console.log(renderHtml(parseMarkdown(sample)));
