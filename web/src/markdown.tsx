import { Fragment, type ReactNode } from "react";

/**
 * Tiny chat-markdown renderer — no dependencies, no HTML injection.
 * Supports what people actually type in a team chat:
 *   **bold**   *italic* / _italic_   ~~strike~~   `inline code`
 *   ```fenced code blocks```   and auto-linked URLs.
 * Everything else stays literal text (newlines survive via pre-wrap CSS).
 */

const FENCE = /```(?:[a-zA-Z0-9+-]*)\n?([\s\S]*?)```/g;

type InlineRule = {
  re: RegExp;
  render: (match: RegExpExecArray, key: number) => ReactNode;
  recurse: boolean;
};

const INLINE_RULES: InlineRule[] = [
  {
    // `code` — wins over everything inside it
    re: /`([^`\n]+)`/,
    recurse: false,
    render: (m, k) => (
      <code className="md-code" key={k}>
        {m[1]}
      </code>
    ),
  },
  {
    re: /\*\*([^*]+(?:\*(?!\*)[^*]*)*)\*\*/,
    recurse: true,
    render: (m, k) => <strong key={k}>{renderInline(m[1])}</strong>,
  },
  {
    re: /\*([^*\n]+)\*/,
    recurse: true,
    render: (m, k) => <em key={k}>{renderInline(m[1])}</em>,
  },
  {
    // _italic_ only on word boundaries so snake_case stays intact
    re: /(?<![\w_])_([^_\n]+)_(?![\w_])/,
    recurse: true,
    render: (m, k) => <em key={k}>{renderInline(m[1])}</em>,
  },
  {
    re: /~~([^~\n]+)~~/,
    recurse: true,
    render: (m, k) => <del key={k}>{renderInline(m[1])}</del>,
  },
  {
    re: /https?:\/\/[^\s<>"]+/,
    recurse: false,
    render: (m, k) => (
      <a key={k} href={m[0]} target="_blank" rel="noreferrer noopener">
        {m[0]}
      </a>
    ),
  },
];

function renderInline(text: string): ReactNode {
  const out: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length > 0) {
    let best: { index: number; match: RegExpExecArray; rule: InlineRule } | null =
      null;
    for (const rule of INLINE_RULES) {
      const m = rule.re.exec(rest);
      if (m && (best === null || m.index < best.index)) {
        best = { index: m.index, match: m, rule };
      }
    }
    if (!best) {
      out.push(<Fragment key={key++}>{rest}</Fragment>);
      break;
    }
    if (best.index > 0) {
      out.push(<Fragment key={key++}>{rest.slice(0, best.index)}</Fragment>);
    }
    out.push(best.rule.render(best.match, key++));
    rest = rest.slice(best.index + best.match[0].length);
  }
  return out;
}

/** Render one message body. */
export function renderMarkdown(text: string): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  FENCE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FENCE.exec(text)) !== null) {
    if (m.index > last) {
      out.push(
        <Fragment key={key++}>{renderInline(text.slice(last, m.index))}</Fragment>
      );
    }
    out.push(
      <pre className="md-pre" key={key++}>
        <code>{m[1].replace(/\n$/, "")}</code>
      </pre>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push(<Fragment key={key++}>{renderInline(text.slice(last))}</Fragment>);
  }
  return out;
}
