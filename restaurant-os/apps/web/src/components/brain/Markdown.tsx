import { Fragment, type ReactNode } from "react";
import { splitHighlights } from "./sinapse-chat-model";

// React escapes every text node. Raw HTML, images and executable URL schemes
// never become active content in this deliberately small Markdown subset.
type InlineOptions = { highlights: readonly string[] };

function renderPlain(
  text: string,
  key: string,
  options: InlineOptions,
): ReactNode[] {
  return splitHighlights(text, options.highlights).map((part, index) =>
    part.highlight ? (
      <span key={key + "-" + index} className="bchat-num">
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}

function renderInline(
  text: string,
  key: string,
  options: InlineOptions,
  depth = 0,
): ReactNode[] {
  if (depth > 4) return renderPlain(text, key, options);
  const nodes: ReactNode[] = [];
  const tokens =
    /\x60([^\x60\n]+)\x60|\*\*([^\n]+?)\*\*|__([^\n]+?)__|\[([^\]\n]+)\]\(([^\s)]+)\)|\*([^*\n]+)\*/g;
  let end = 0;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(text)) !== null) {
    const tokenKey = key + "-" + match.index;
    nodes.push(
      ...renderPlain(text.slice(end, match.index), tokenKey + "-text", options),
    );
    if (match[1] !== undefined)
      nodes.push(<code key={tokenKey}>{match[1]}</code>);
    else if (match[2] !== undefined || match[3] !== undefined) {
      nodes.push(
        <strong key={tokenKey}>
          {renderInline(match[2] ?? match[3], tokenKey, options, depth + 1)}
        </strong>,
      );
    } else if (match[4] !== undefined) {
      let url: URL | null = null;
      try {
        url = new URL(match[5]);
      } catch {
        /* Invalid links stay as text. */
      }
      nodes.push(
        url && ["http:", "https:"].includes(url.protocol) ? (
          <a
            key={tokenKey}
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {renderPlain(match[4], tokenKey, options)}
          </a>
        ) : (
          match[0]
        ),
      );
    } else
      nodes.push(
        <em key={tokenKey}>{renderPlain(match[6], tokenKey, options)}</em>,
      );
    end = tokens.lastIndex;
  }
  nodes.push(...renderPlain(text.slice(end), key + "-end", options));
  return nodes;
}

type Block =
  | { kind: "p" | "quote"; key: string; text: string }
  | { kind: "h"; key: string; level: number; text: string }
  | {
      kind: "list";
      key: string;
      ordered: boolean;
      items: { value?: number; blocks: Block[] }[];
    }
  | { kind: "table"; key: string; rows: string[][] }
  | { kind: "code"; key: string; text: string }
  | { kind: "rule"; key: string };

const listItem = (line: string) =>
  line.match(/^(\s*)(?:([-*+\u2022])|(\d{1,9})[.)])\s+(.+)$/);
const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
const isTableDivider = (line: string) =>
  line.includes("|") &&
  tableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));

function parseBlocks(text: string, prefix = "md", depth = 0): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  const beginsBlock = (at: number) =>
    /^(?:#{1,4}\s|\s*\x60{3}|\s*~~~|\s*>\s?|\s*---+\s*$)/.test(lines[at]) ||
    Boolean(listItem(lines[at])) ||
    (lines[at].includes("|") && isTableDivider(lines[at + 1] ?? ""));
  while (index < lines.length) {
    const line = lines[index];
    const key = prefix + "-" + index;
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = line.match(/^\s*(\x60{3,}|~{3,})[^\x60~]*$/);
    if (fence) {
      const content: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1]))
        content.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push({ kind: "code", key, text: content.join("\n") });
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+?)(?:\s+#+)?$/);
    if (heading) {
      blocks.push({
        kind: "h",
        key,
        level: heading[1].length,
        text: heading[2],
      });
      index += 1;
      continue;
    }
    if (/^\s*---+\s*$/.test(line)) {
      blocks.push({ kind: "rule", key });
      index += 1;
      continue;
    }
    if (line.includes("|") && isTableDivider(lines[index + 1] ?? "")) {
      const rows = [tableCells(line)];
      index += 2;
      while (
        index < lines.length &&
        lines[index].includes("|") &&
        lines[index].trim()
      )
        rows.push(tableCells(lines[index++]));
      blocks.push({ kind: "table", key, rows });
      continue;
    }
    const first = listItem(line);
    if (first && depth < 8) {
      const ordered = first[3] !== undefined;
      const indent = first[1].length;
      const items: Extract<Block, { kind: "list" }>["items"] = [];
      while (index < lines.length) {
        const item = listItem(lines[index]);
        if (
          !item ||
          item[1].length !== indent ||
          (item[3] !== undefined) !== ordered
        )
          break;
        const content = [item[4]];
        const itemKey = key + "-" + index;
        const contentIndent = lines[index].indexOf(item[4], indent + 2);
        index += 1;
        while (index < lines.length && lines[index].trim()) {
          const nextItem = listItem(lines[index]);
          const nextIndent = lines[index].match(/^\s*/)?.[0].length ?? 0;
          if (
            nextIndent <= indent ||
            (nextItem && nextItem[1].length <= indent)
          )
            break;
          content.push(lines[index].slice(Math.min(contentIndent, nextIndent)));
          index += 1;
        }
        items.push({
          value: ordered ? Number(item[3]) : undefined,
          blocks: parseBlocks(content.join("\n"), itemKey, depth + 1),
        });
        let next = index;
        while (next < lines.length && !lines[next].trim()) next += 1;
        const nextItem = listItem(lines[next] ?? "");
        if (
          nextItem &&
          nextItem[1].length === indent &&
          (nextItem[3] !== undefined) === ordered
        )
          index = next;
        else break;
      }
      blocks.push({ kind: "list", key, ordered, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index]))
        quote.push(lines[index++].replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", key, text: quote.join(" ") });
      continue;
    }
    const paragraph = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !beginsBlock(index))
      paragraph.push(lines[index++].trim());
    blocks.push({ kind: "p", key, text: paragraph.join(" ") });
  }
  return blocks;
}

function renderBlocks(
  blocks: Block[],
  options: InlineOptions,
  trailing?: ReactNode,
): ReactNode[] {
  const nodes = blocks.map((block, index) => {
    const tail = index === blocks.length - 1 ? trailing : undefined;
    switch (block.kind) {
      case "h": {
        const Heading =
          block.level <= 2 ? "h2" : block.level === 3 ? "h3" : "h4";
        return (
          <Heading className={"md-h md-h" + block.level} key={block.key}>
            {renderInline(block.text, block.key, options)}
            {tail}
          </Heading>
        );
      }
      case "list": {
        const List = block.ordered ? "ol" : "ul";
        return (
          <List
            className="md-list"
            key={block.key}
            start={block.ordered ? block.items[0].value : undefined}
          >
            {block.items.map((item, at) => (
              <li key={at} value={item.value}>
                {renderBlocks(
                  item.blocks,
                  options,
                  at === block.items.length - 1 ? tail : undefined,
                )}
              </li>
            ))}
          </List>
        );
      }
      case "table":
        return (
          <Fragment key={block.key}>
            <div className="md-table-wrap" tabIndex={0}>
              <table className="md-table">
                <thead>
                  <tr>
                    {block.rows[0].map((cell, at) => (
                      <th key={at} scope="col">
                        {renderInline(cell, block.key + "-h" + at, options)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.slice(1).map((row, at) => (
                    <tr key={at}>
                      {row.map((cell, column) => (
                        <td key={column}>
                          {renderInline(
                            cell,
                            block.key + "-" + at + "-" + column,
                            options,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {tail}
          </Fragment>
        );
      case "code":
        return (
          <Fragment key={block.key}>
            <pre className="md-code" tabIndex={0}>
              <code>{block.text}</code>
            </pre>
            {tail}
          </Fragment>
        );
      case "rule":
        return (
          <Fragment key={block.key}>
            <hr className="md-rule" />
            {tail}
          </Fragment>
        );
      case "quote":
        return (
          <blockquote className="md-quote" key={block.key}>
            {renderInline(block.text, block.key, options)}
            {tail}
          </blockquote>
        );
      default:
        return (
          <p key={block.key}>
            {renderInline(block.text, block.key, options)}
            {tail}
          </p>
        );
    }
  });
  return blocks.length ? nodes : [<Fragment key="empty">{trailing}</Fragment>];
}

export function Markdown({
  text,
  highlights = [],
  trailing,
}: {
  text: string;
  highlights?: readonly string[];
  trailing?: ReactNode;
}) {
  return (
    <div className="md">
      {renderBlocks(parseBlocks(text), { highlights }, trailing)}
    </div>
  );
}
