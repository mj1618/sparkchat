import { Fragment, type ReactNode } from "react";

/**
 * Tiny chat-markdown renderer — no dependencies, no HTML injection.
 * Supports what people actually type in a team chat:
 *   **bold**   *italic* / _italic_   ~~strike~~   `inline code`
 *   ```fenced code blocks```   [link text](https://url)   auto-linked URLs
 *   and @[Name](userId) mention tokens (rendered as accent pills).
 * Everything else stays literal text (newlines survive via pre-wrap CSS).
 */

const FENCE = /```(?:[a-zA-Z0-9+-]*)\n?([\s\S]*?)```/g;

/** Stable mention token the composer inserts: @[Display Name](usersId). */
export const MENTION_RE = /@\[([^\]\n]+)\]\(([a-z0-9]{10,64})\)/;
const MENTION_RE_G = new RegExp(MENTION_RE.source, "g");

/** Build a mention token for a picked member. */
export function mentionToken(name: string, userId: string): string {
  // Strip characters that would break the token's own syntax.
  return `@[${name.replace(/[[\]()\n]/g, "").trim()}](${userId})`;
}

/** Plain-text form for previews (search results, notifications): "@Name". */
export function stripMentionTokens(text: string): string {
  return text.replace(MENTION_RE_G, "@$1");
}

/** True when the text @-mentions the given user id via a mention token. */
export function textMentionsUserId(text: string, userId: string): boolean {
  // Convex ids are lowercase alphanumeric — safe to inline in a regex.
  return new RegExp(`@\\[[^\\]\\n]+\\]\\(${userId}\\)`).test(text);
}

type RenderCtx = { meId: string | null };

type InlineRule = {
  re: RegExp;
  render: (match: RegExpExecArray, key: number, ctx: RenderCtx) => ReactNode;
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
    // @[Name](userId) mention token → accent pill (stronger when it's me).
    // The id shape (lowercase alphanumeric) can't match a URL, so this never
    // swallows a real markdown link.
    re: MENTION_RE,
    recurse: false,
    render: (m, k, ctx) => (
      <span
        key={k}
        className={`mention${ctx.meId !== null && m[2] === ctx.meId ? " mention-me" : ""}`}
      >
        @{m[1]}
      </span>
    ),
  },
  {
    // [link text](https://url) — proper anchor, no leftover brackets
    re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/,
    recurse: true,
    render: (m, k, ctx) => (
      <a key={k} href={m[2]} target="_blank" rel="noreferrer noopener">
        {renderInline(m[1], ctx)}
      </a>
    ),
  },
  {
    re: /\*\*([^*]+(?:\*(?!\*)[^*]*)*)\*\*/,
    recurse: true,
    render: (m, k, ctx) => <strong key={k}>{renderInline(m[1], ctx)}</strong>,
  },
  {
    re: /\*([^*\n]+)\*/,
    recurse: true,
    render: (m, k, ctx) => <em key={k}>{renderInline(m[1], ctx)}</em>,
  },
  {
    // _italic_ only on word boundaries so snake_case stays intact
    re: /(?<![\w_])_([^_\n]+)_(?![\w_])/,
    recurse: true,
    render: (m, k, ctx) => <em key={k}>{renderInline(m[1], ctx)}</em>,
  },
  {
    re: /~~([^~\n]+)~~/,
    recurse: true,
    render: (m, k, ctx) => <del key={k}>{renderInline(m[1], ctx)}</del>,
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

function renderInline(text: string, ctx: RenderCtx): ReactNode {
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
    out.push(best.rule.render(best.match, key++, ctx));
    rest = rest.slice(best.index + best.match[0].length);
  }
  return out;
}

/** Render one message body. `meId` makes my own mentions pop stronger. */
export function renderMarkdown(
  text: string,
  meId: string | null = null
): ReactNode {
  const ctx: RenderCtx = { meId };
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  FENCE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FENCE.exec(text)) !== null) {
    if (m.index > last) {
      out.push(
        <Fragment key={key++}>
          {renderInline(text.slice(last, m.index), ctx)}
        </Fragment>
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
    out.push(
      <Fragment key={key++}>{renderInline(text.slice(last), ctx)}</Fragment>
    );
  }
  return out;
}
