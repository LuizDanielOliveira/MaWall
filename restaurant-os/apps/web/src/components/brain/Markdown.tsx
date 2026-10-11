import { Fragment, type ReactNode } from "react";
import { splitHighlights } from "./sinapse-chat-model";

/**
 * Renderizador de markdown MINIMO e seguro (sem dependencia): as respostas da
 * Sinapse voltam em markdown (titulos, negrito, listas, tabelas, codigo).
 * Renderizamos so o subconjunto que o modelo usa — nada de HTML cru.
 *
 * Dois extras da conversa nova (11/10/2026), os dois opcionais:
 * - `highlights`: os numeros exibidos que TEM fonte (as figuras validadas da
 *   claim) ganham o selo; numero sem fonte fica texto comum;
 * - `trailing`: as citacoes entram no fim do ultimo paragrafo (ou do ultimo
 *   item de lista), coladas ao texto que elas sustentam.
 */

type InlineOptions = { highlights: readonly string[] };

function renderPlain(
  text: string,
  keyPrefix: string,
  options: InlineOptions,
): ReactNode[] {
  return splitHighlights(text, options.highlights).map((part, index) =>
    part.highlight ? (
      <mark key={`${keyPrefix}-n${index}`} className="bchat-num">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

function renderInline(
  text: string,
  keyPrefix: string,
  options: InlineOptions,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  // negrito **x**, codigo `x`
  const regex = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(
        ...renderPlain(
          text.slice(last, match.index),
          `${keyPrefix}-t${index}`,
          options,
        ),
      );
    }
    if (match[2] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-b${index}`}>
          {renderPlain(match[2], `${keyPrefix}-bn${index}`, options)}
        </strong>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(<code key={`${keyPrefix}-c${index}`}>{match[3]}</code>);
    }
    last = regex.lastIndex;
    index += 1;
  }
  if (last < text.length) {
    nodes.push(...renderPlain(text.slice(last), `${keyPrefix}-end`, options));
  }
  return nodes;
}

function renderTable(
  rows: string[],
  key: string,
  options: InlineOptions,
): ReactNode {
  const parse = (line: string) =>
    line
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
  const header = parse(rows[0]);
  const bodyRows = rows.slice(2).map(parse);
  return (
    <div className="md-table-wrap" key={key}>
      <table className="md-table">
        <thead>
          <tr>
            {header.map((cell, i) => (
              <th key={i}>{renderInline(cell, `${key}-h${i}`, options)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bodyRows.map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, c) => (
                <td key={c}>
                  {renderInline(cell, `${key}-r${r}c${c}`, options)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Block =
  | { kind: "p"; key: string; text: string }
  | { kind: "h"; key: string; level: number; text: string }
  | { kind: "ul"; key: string; items: string[] }
  | { kind: "table"; key: string; rows: string[] };

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let listBuffer: string[] = [];
  let tableBuffer: string[] = [];

  const flushList = (key: string) => {
    if (listBuffer.length === 0) return;
    blocks.push({ kind: "ul", key, items: listBuffer });
    listBuffer = [];
  };
  const flushTable = (key: string) => {
    if (tableBuffer.length === 0) return;
    if (tableBuffer.length < 2) {
      // nao era tabela valida → devolve como paragrafos
      for (const [i, row] of tableBuffer.entries()) {
        blocks.push({ kind: "p", key: `${key}-p${i}`, text: row });
      }
    } else {
      blocks.push({ kind: "table", key, rows: tableBuffer });
    }
    tableBuffer = [];
  };

  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    const key = `md-${i}`;

    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushList(`l-${key}`);
      tableBuffer.push(line);
      return;
    }
    flushTable(`t-${key}`);

    if (line.trim() === "" || /^\s*---+\s*$/.test(line)) {
      flushList(`l-${key}`);
      return;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushList(`l-${key}`);
      blocks.push({
        kind: "h",
        key,
        level: heading[1].length,
        text: heading[2],
      });
      return;
    }
    const listItem = line.match(/^\s*[-*•]\s+(.*)$/);
    if (listItem) {
      listBuffer.push(listItem[1]);
      return;
    }
    flushList(`l-${key}`);
    blocks.push({ kind: "p", key, text: line });
  });

  flushList("l-end");
  flushTable("t-end");
  return blocks;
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
  const options: InlineOptions = { highlights };
  const blocks = parseBlocks(text);
  const lastIndex = blocks.length - 1;
  // A citacao cola no ultimo texto corrido; depois de tabela, vem em seguida.
  const trailingInside =
    trailing != null && lastIndex >= 0 && blocks[lastIndex].kind !== "table";

  return (
    <div className="md">
      {blocks.map((block, index) => {
        const tail = trailingInside && index === lastIndex ? trailing : null;
        switch (block.kind) {
          case "h":
            return (
              <div className={`md-h md-h${block.level}`} key={block.key}>
                {renderInline(block.text, block.key, options)}
                {tail}
              </div>
            );
          case "ul":
            return (
              <ul className="md-list" key={block.key}>
                {block.items.map((item, i) => (
                  <li key={i}>
                    {renderInline(item, `${block.key}-${i}`, options)}
                    {tail && i === block.items.length - 1 ? tail : null}
                  </li>
                ))}
              </ul>
            );
          case "table":
            return renderTable(block.rows, block.key, options);
          default:
            return (
              <p key={block.key}>
                {renderInline(block.text, block.key, options)}
                {tail}
              </p>
            );
        }
      })}
      {trailing != null && !trailingInside ? (
        <Fragment>{trailing}</Fragment>
      ) : null}
    </div>
  );
}
