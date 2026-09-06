import { ArrowRight, Map as MapIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { formatCurrency } from "../../ui/formatters";
import {
  nextActionLabelOf,
  statusLabelOf,
  statusToneVar,
  type SalonListSort,
  type SalonRow,
} from "./salon-view-model";

/**
 * Visualizacao em LISTA do salao. Saiu de `SalonView.tsx` em 06/09/2026 com a
 * marcacao identica (o portao de navegador mede `salon-table-list-row`,
 * `-identity`, `-bill`): a tela continua dona da ordenacao e da selecao e as
 * entrega por props; este componente so desenha.
 */
export function SalonTableList({
  rows,
  listRows,
  listSort,
  onSortChange,
  selectedTableId,
  onSelectTable,
  onOpenTable,
  layoutName,
}: {
  rows: readonly SalonRow[];
  listRows: readonly SalonRow[];
  listSort: SalonListSort;
  onSortChange: (sort: SalonListSort) => void;
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onOpenTable: (tableId: string) => void;
  layoutName: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="salon-table-list"
      aria-label={t("floor.list.aria", { layout: layoutName })}
    >
      <div className="salon-table-list-sort">
        <label>
          <span>{t("floor.list.sortLabel")}</span>
          <select
            value={listSort}
            onChange={(event) =>
              onSortChange(event.target.value as SalonListSort)
            }
          >
            <option value="default">{t("floor.list.sortDefault")}</option>
            <option value="wait">{t("floor.list.sortWait")}</option>
            <option value="open">{t("floor.list.sortOpen")}</option>
            <option value="payment">{t("floor.list.sortPayment")}</option>
            <option value="bill">{t("floor.list.sortBill")}</option>
          </select>
        </label>
      </div>
      <div className="salon-table-list-head" aria-hidden="true">
        <span>{t("floor.list.colTable")}</span>
        <span>{t("floor.list.colStatus")}</span>
        <span>{t("floor.list.colPeople")}</span>
        <span>{t("floor.list.colService")}</span>
        <span>{t("floor.list.colBill")}</span>
        <span>{t("floor.list.colNext")}</span>
        <span />
      </div>
      {listRows.map(({ table, meta, risk, prediction }) => {
        const tableName =
          table.name ?? t("floor.common.table", { code: table.code });
        const customerName = table.sessions?.[0]?.customer?.name ?? null;
        return (
          <button
            key={table.id}
            type="button"
            className={
              selectedTableId === table.id
                ? "salon-table-list-row is-selected"
                : "salon-table-list-row"
            }
            onClick={() => onSelectTable(table.id)}
            onDoubleClick={() => onOpenTable(table.id)}
            aria-label={t("floor.list.rowAria", {
              table: tableName,
              status: statusLabelOf(t, table.status),
            })}
          >
            <span className="salon-table-list-identity">
              <i
                style={
                  {
                    "--tone": statusToneVar[table.status],
                  } as CSSProperties
                }
              >
                {table.code}
              </i>
              <span>
                <strong>{tableName}</strong>
                <small>
                  {table.floorArea?.name ?? t("floor.common.mainArea")}
                </small>
              </span>
            </span>
            <span
              className="salon-table-list-status"
              style={
                {
                  "--tone": statusToneVar[table.status],
                } as CSSProperties
              }
            >
              <i aria-hidden="true" />
              {statusLabelOf(t, table.status)}
            </span>
            <span className="salon-table-list-people">
              {meta.occupied
                ? `${meta.partySize || 0}/${table.capacity}`
                : `${table.capacity}`}
            </span>
            <span className="salon-table-list-service">
              <strong>
                {customerName ??
                  (meta.occupied
                    ? t("floor.common.people", {
                        count: meta.partySize || 0,
                      })
                    : t("floor.list.readyToReceive"))}
              </strong>
              <small>
                {meta.occupied
                  ? meta.elapsedLabel
                  : (prediction?.label ?? t("floor.list.noActiveSession"))}
              </small>
            </span>
            <span className="salon-table-list-bill">
              <strong>{formatCurrency(meta.billCents)}</strong>
              <small>
                {risk.level === "calm"
                  ? t("floor.risk.calm")
                  : t("floor.risk.attention", { score: risk.score })}
              </small>
            </span>
            <span className="salon-table-list-next">
              {nextActionLabelOf(t, table, meta)}
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        );
      })}
      {rows.length === 0 && (
        <div className="salon-list-empty">
          <MapIcon size={22} />
          {t("floor.list.empty")}
        </div>
      )}
    </div>
  );
}
