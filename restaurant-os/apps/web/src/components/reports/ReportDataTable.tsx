import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { matchesReportSearch, stableSortReportRows, type ReportSortKind, type ReportSortValue } from "./report-explorer-state";

import { reportCellText, reportCellSortValue } from "./report-table-values";

export function ReportDataTable({ columns, rows, empty, sortValues, sortKinds }: {
  columns: string[];
  rows: ReactNode[][];
  empty: string;
  /** Underlying API numbers/instants, aligned with displayed rows and columns. */
  sortValues?: readonly (readonly ReportSortValue[])[];
  /** Explicit text prevents interpreting identifiers that happen to be numeric. */
  sortKinds?: readonly ReportSortKind[];
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const filtered = useMemo(() => {
    const indexed = rows.map((cells, index) => ({ cells, index, text: cells.map(reportCellText) }));
    const matched = indexed.filter((row) => matchesReportSearch(row.text, search));
    if (!sort) return matched;
    const kind = sortKinds?.[sort.column];
    const rawValue = (row: typeof indexed[number]) => sortValues?.[row.index]?.[sort.column];
    if (kind) return stableSortReportRows(matched, (row) => {
      if (sortValues) return rawValue(row);
      const text = row.text[sort.column] ?? "";
      return kind === "number" ? reportCellSortValue(text, i18n.language) : text === "—" ? null : text;
    }, kind, sort.descending ? "desc" : "asc", i18n.language);
    const scalar = (row: typeof indexed[number]) => {
      if (sortValues) return rawValue(row) ?? null;
      return reportCellSortValue(row.text[sort.column] ?? "", i18n.language);
    };
    const collator = new Intl.Collator(i18n.language, { numeric: true, sensitivity: "base" });
    return [...matched].sort((a, b) => {
      const left = scalar(a);
      const right = scalar(b);
      const leftUnknown = left === null || left === undefined || left === "" || (typeof left === "number" && !Number.isFinite(left));
      const rightUnknown = right === null || right === undefined || right === "" || (typeof right === "number" && !Number.isFinite(right));
      if (leftUnknown) return rightUnknown ? a.index - b.index : 1;
      if (rightUnknown) return -1;
      const result = typeof left === "number" && typeof right === "number"
        ? left - right : typeof left === "number" ? -1 : typeof right === "number" ? 1 : collator.compare(String(left), String(right));
      return (sort.descending ? -result : result) || a.index - b.index;
    });
  }, [rows, search, sort, sortValues, sortKinds, i18n.language]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  if (rows.length === 0) return <div className="rep-empty"><Search size={22} /><p>{empty}</p></div>;
  return (
    <section className="rep-data-table" aria-label={columns.join(" · ")}>
      <div className="rep-table-tools no-print">
        <label className="rep-search" htmlFor={id}><Search size={16} aria-hidden="true" />
          <input id={id} type="search" value={search} placeholder={t("reports.explorer.searchRows")} aria-label={t("reports.explorer.searchRows")} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
          {search && <button type="button" aria-label={t("reports.explorer.clearSearch")} onClick={() => { setSearch(""); setPage(0); }}><X size={15} /></button>}
        </label>
        <span role="status">{t("reports.explorer.resultCount", { count: filtered.length, total: rows.length })}</span>
      </div>
      <div className="rep-table-wrap" tabIndex={0} role="region" aria-label={t("reports.explorer.scrollTable")}>
        <table className="rep-table">
          <thead><tr>{columns.map((column, index) => <th key={`${index}-${column}`} scope="col" aria-sort={sort?.column === index ? (sort.descending ? "descending" : "ascending") : "none"}>
            <button type="button" onClick={() => { setSort({ column: index, descending: sort?.column === index ? !sort.descending : false }); setPage(0); }}>
              {column}{sort?.column === index && (sort.descending ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
            </button>
          </th>)}</tr></thead>
          <tbody>{filtered.map((row, index) => <tr key={row.index} className={index < currentPage * pageSize || index >= (currentPage + 1) * pageSize ? "rep-print-row" : undefined}>
            {row.cells.map((cell, column) => <td key={column} data-label={columns[column]}>{cell}</td>)}
          </tr>)}</tbody>
        </table>
        {filtered.length === 0 && <div className="rep-empty"><p>{t("reports.explorer.noMatches")}</p></div>}
      </div>
      {pages > 1 && <footer className="rep-pagination no-print">
        <span>{t("reports.explorer.pageCount", { page: currentPage + 1, pages })}</span>
        <div><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label={t("reports.explorer.previousPage")}><ChevronLeft size={18} /></button>
          <button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)} aria-label={t("reports.explorer.nextPage")}><ChevronRight size={18} /></button></div>
      </footer>}
    </section>
  );
}
