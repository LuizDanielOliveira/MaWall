import { Fragment, type ReactNode } from "react";

/**
 * Renderizador de markdown MÍNIMO e seguro (sem dependência): as respostas da
 * Sinapse voltam em markdown (títulos, negrito, listas, tabelas, código).
 * Renderizamos só o subconjunto que o modelo usa — nada de HTML cru.
 */

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // negrito **x**, código `x`
  const regex = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[2] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}-b${index}`}>{match[2]}</strong>);
    } else if (match[3] !== undefined) {
      nodes.push(<code key={`${keyPrefix}-c${index}`}>{match[3]}</code>);
    }
    last = regex.lastIndex;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderTable(rows: string[], key: string): ReactNode {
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
              <th key={i}>{renderInline(cell, `${key}-h${i}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bodyRows.map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, c) => (
                <td key={c}>{renderInline(cell, `${key}-r${r}c${c}`)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let listBuffer: string[] = [];
  let tableBuffer: string[] = [];

  const flushList = (key: string) => {
    if (listBuffer.length === 0) return;
    const items = listBuffer;
    listBuffer = [];
    blocks.push(
      <ul className="md-list" key={key}>
        {items.map((item, i) => (
          <li key={i}>{renderInline(item, `${key}-${i}`)}</li>
        ))}
      </ul>,
    );
  };
  const flushTable = (key: string) => {
    if (tableBuffer.length < 2) {
      // não era tabela válida → devolve como parágrafos
      for (const [i, row] of tableBuffer.entries()) {
        blocks.push(<p key={`${key}-p${i}`}>{renderInline(row, `${key}-p${i}`)}</p>);
      }
      tableBuffer = [];
      return;
    }
    const rows = tableBuffer;
    tableBuffer = [];
    blocks.push(renderTable(rows, key));
  };

  lines.forEach((raw, i) => {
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
      const level = heading[1].length;
      blocks.push(
        <div className={`md-h md-h${level}`} key={key}>
          {renderInline(heading[2], key)}
        </div>,
      );
      return;
    }
    const listItem = line.match(/^\s*[-*•]\s+(.*)$/);
    if (listItem) {
      listBuffer.push(listItem[1]);
      return;
    }
    flushList(`l-${key}`);
    blocks.push(<p key={key}>{renderInline(line, key)}</p>);
  });

  flushList("l-end");
  flushTable("t-end");

  return <div className="md">{blocks.map((b, i) => <Fragment key={i}>{b}</Fragment>)}</div>;
}
