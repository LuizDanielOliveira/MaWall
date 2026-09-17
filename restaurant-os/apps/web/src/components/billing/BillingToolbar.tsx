import { RefreshCcw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BillStatus, RestaurantTable } from "../../lib/api";
import { emberPointerDown } from "../../ui/press-ember";
import type { BillingFilters, BillingPeriod } from "./billing.types";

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

/*
 * O CHIP DE ESTADO TEM O TOM DA LINHA QUE ELE FILTRA — o mesmo vocabulario
 * de `data-reason` em `BillCard` e de `data-tone` nos chips do topo
 * (`BillingHero`): aberta e ambar, pedida e roxa, parcial e dourada, paga e
 * verde (so falta fechar) e fechada/cancelada e cinza, como a faixa "feito".
 * A folha pinta chip e linha com o MESMO token.
 */
const STATUS_TONE: Record<
  BillStatus,
  "open" | "requested" | "partial" | "closing" | "settled"
> = {
  OPEN: "open",
  PAYMENT_REQUESTED: "requested",
  PARTIALLY_PAID: "partial",
  PAID: "closing",
  CLOSED: "settled",
  CANCELLED: "settled",
};

const PERIODS: ReadonlyArray<{ value: BillingPeriod; key: string }> = [
  { value: "today", key: "billing.toolbar.periodToday" },
  { value: "24h", key: "billing.toolbar.period24h" },
  { value: "7d", key: "billing.toolbar.period7d" },
];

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

      {/*
       * ESTADO E PERIODO SAO CHIPS, NO PADRAO DE MESAS: ate cinco valores
       * cabem na mao sem abrir lista, e cada chip mostra o tom da linha que
       * ele traz. Os VALORES sao os mesmos que o select mandava ao servidor
       * (`status`, `period` em `listQueryParams`); so a casca mudou. Mesa e
       * ordenacao continuam selects: a filial tem dezenas de mesas e a
       * ordenacao tem sete modos — chips demais viram uma parede de botoes.
       */}
      <div
        className="bil-chips"
        role="group"
        aria-label={t("billing.toolbar.statusAria")}
      >
        <button
          type="button"
          className="bil-chip"
          aria-pressed={filters.status === "ALL"}
          onPointerDown={emberPointerDown}
          onClick={() => onChange({ status: "ALL" })}
        >
          {t("billing.toolbar.allStatuses")}
        </button>
        {STATUS_BY_SCOPE[filters.scope].map((status) => (
          <button
            key={status}
            type="button"
            className="bil-chip"
            data-tone={STATUS_TONE[status]}
            aria-pressed={filters.status === status}
            onPointerDown={emberPointerDown}
            onClick={() => onChange({ status })}
          >
            {t(STATUS_KEY[status] as string)}
          </button>
        ))}
      </div>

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
        <div
          className="bil-chips"
          role="group"
          aria-label={t("billing.toolbar.periodAria")}
        >
          {PERIODS.map((period) => (
            <button
              key={period.value}
              type="button"
              className="bil-chip"
              aria-pressed={filters.period === period.value}
              onPointerDown={emberPointerDown}
              onClick={() => onChange({ period: period.value })}
            >
              {t(period.key)}
            </button>
          ))}
        </div>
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
