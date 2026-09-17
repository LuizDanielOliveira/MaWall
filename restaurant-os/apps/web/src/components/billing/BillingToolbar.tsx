import { RefreshCcw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RestaurantTable } from "../../lib/api";
import type { BillingFilters } from "./billing.types";

/*
 * O ESTADO QUE O RECORTE PERMITE, E SO ELE.
 *
 * Na fila ("a receber") nao existe conta fechada, e no historico nao existe
 * conta aberta. Oferecer os sete estados nos dois recortes criava combinacoes
 * que devolvem vazio POR CONSTRUCAO — e uma lista vazia por filtro impossivel e
 * indistinguivel de uma lista vazia por nao haver nada, que e justamente a
 * confusao que esta tela existia para resolver.
 */
const STATUS_BY_SCOPE = {
  live: ["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"],
  closed: ["CLOSED", "CANCELLED"],
} as const;

const STATUS_KEY: Record<string, string> = {
  OPEN: "billing.toolbar.statusOpen",
  PAYMENT_REQUESTED: "billing.toolbar.statusRequested",
  PARTIALLY_PAID: "billing.toolbar.statusPartial",
  PAID: "billing.toolbar.statusPaid",
  CLOSED: "billing.toolbar.statusClosed",
  CANCELLED: "billing.toolbar.statusCancelled",
};

export function BillingToolbar({
  filters,
  tables,
  refreshing,
  onChange,
  onRefresh,
}: {
  filters: BillingFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  onChange: (next: Partial<BillingFilters>) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="billing-toolbar">
      {/*
       * O RECORTE E A PRIMEIRA DECISAO DA TELA, ENTAO E O PRIMEIRO CONTROLE.
       *
       * "A receber" nao tem periodo: e a filial inteira, viva, sem janela. Era
       * a janela de `createdAt` que escondia a conta aberta ha 62 dias e fazia
       * o saldo do topo conviver com uma lista vazia.
       */}
      <div
        className="bil-scope"
        role="group"
        aria-label={t("billing.scope.aria")}
      >
        <button
          type="button"
          aria-pressed={filters.scope === "live"}
          onClick={() => onChange({ scope: "live", status: "ALL" })}
        >
          {t("billing.scope.live")}
        </button>
        <button
          type="button"
          aria-pressed={filters.scope === "closed"}
          onClick={() => onChange({ scope: "closed", status: "ALL" })}
        >
          {t("billing.scope.closed")}
        </button>
      </div>

      <label className="billing-search">
        <Search size={16} />
        <input
          value={filters.search}
          placeholder={t("billing.toolbar.searchPlaceholder")}
          onChange={(event) => onChange({ search: event.target.value })}
        />
      </label>

      <select
        aria-label={t("billing.toolbar.statusAria")}
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as BillingFilters["status"] })
        }
      >
        <option value="ALL">{t("billing.toolbar.allStatuses")}</option>
        {STATUS_BY_SCOPE[filters.scope].map((status) => (
          <option key={status} value={status}>
            {t(STATUS_KEY[status] as string)}
          </option>
        ))}
      </select>

      <select
        aria-label={t("billing.toolbar.tableAria")}
        value={filters.tableId}
        onChange={(event) => onChange({ tableId: event.target.value })}
      >
        <option value="ALL">{t("billing.toolbar.allTables")}</option>
        {tables.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name || t("billing.labels.table", { code: table.code })}
          </option>
        ))}
      </select>

      {/*
       * O periodo so existe no historico, e la ele filtra a data de
       * FECHAMENTO. O rotulo diz isso: "fechadas hoje" e uma pergunta sobre
       * `closedAt`, nao sobre `createdAt`.
       */}
      {filters.scope === "closed" && (
        <select
          aria-label={t("billing.toolbar.periodAria")}
          value={filters.period}
          onChange={(event) =>
            onChange({ period: event.target.value as BillingFilters["period"] })
          }
        >
          <option value="today">{t("billing.toolbar.periodToday")}</option>
          <option value="24h">{t("billing.toolbar.period24h")}</option>
          <option value="7d">{t("billing.toolbar.period7d")}</option>
        </select>
      )}

      <select
        aria-label={t("billing.toolbar.sortAria")}
        value={filters.sort}
        onChange={(event) =>
          onChange({ sort: event.target.value as BillingFilters["sort"] })
        }
      >
        <option value="recent">{t("billing.toolbar.sortRecent")}</option>
        <option value="oldest">{t("billing.toolbar.sortOldest")}</option>
        <option value="highest">{t("billing.toolbar.sortHighest")}</option>
        <option value="lowest">{t("billing.toolbar.sortLowest")}</option>
        <option value="remaining">{t("billing.toolbar.sortRemaining")}</option>
        <option value="table">{t("billing.toolbar.sortTable")}</option>
        <option value="status">{t("billing.toolbar.sortStatus")}</option>
      </select>

      <button
        className="billing-refresh-button"
        title={t("billing.toolbar.refresh")}
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCcw size={16} className={refreshing ? "is-spinning" : ""} />
      </button>
    </div>
  );
}
