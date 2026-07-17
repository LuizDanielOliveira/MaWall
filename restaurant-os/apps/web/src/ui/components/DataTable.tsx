import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "./EmptyState";
import { Skeleton } from "./Skeleton";

export type Column<T> = {
  key: string;
  label: ReactNode;
  align?: "left" | "right" | "center";
  width?: string;
  render: (row: T) => ReactNode;
};

/** Tabela de dados padronizada: header, vazio, skeleton, totalizador, acoes. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  skeletonRows = 5,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  onRowClick,
  isRowActive,
  footer,
  className,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  skeletonRows?: number;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyIcon?: ReactNode;
  onRowClick?: (row: T) => void;
  isRowActive?: (row: T) => boolean;
  footer?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={["ds-table-wrap", className].filter(Boolean).join(" ")}>
      <table className="ds-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                style={{ width: col.width, textAlign: col.align ?? "left" }}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`sk-${i}`} className="ds-table-skeleton-row">
                  {columns.map((col) => (
                    <td key={col.key}>
                      <Skeleton width={col.align === "right" ? "60%" : "80%"} />
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className={[
                    onRowClick ? "is-clickable" : "",
                    isRowActive?.(row) ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <td key={col.key} style={{ textAlign: col.align ?? "left" }}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
        {footer && !loading && rows.length > 0 && (
          <tfoot>
            <tr>{footer}</tr>
          </tfoot>
        )}
      </table>

      {!loading && rows.length === 0 && (
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle ?? t("ui.table.emptyTitle")}
          description={emptyDescription}
        />
      )}
    </div>
  );
}
