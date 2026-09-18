import { RefreshCcw, Search, SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import type {
  BillStatus,
  BillsOutstanding,
  RestaurantTable,
} from "../../lib/api";
import { RollingNumber } from "../../ui/components/RollingNumber";
import { emberPointerDown } from "../../ui/press-ember";
import type { BillingFilters, BillingPeriod } from "./billing.types";
import { formatMoney } from "./billing.utils";

/*
 * O LIVRO, PARTE DE CIMA (17/09/2026): o numero grande e os chips.
 *
 * "Falta entrar" e a tela. O numero nao tem caixa: eyebrow, display de 56 px
 * rolando digito a digito e, ao lado, "em N contas vivas". Embaixo, na MESMA
 * linha da busca, os chips de estado — cada um com o tom da linha que ele
 * filtra (`data-tone`, o mesmo vocabulario de `data-reason` no tiquete) e a
 * contagem do SERVIDOR (`BillsOutstanding.counts`).
 *
 * O QUE O SERVIDOR NAO CONTA, O CHIP NAO MOSTRA. `counts` traz abertas,
 * pedidas e parciais; "Pagas" (falta fechar) e um filtro real (`status=PAID`)
 * mas nao tem contagem no endpoint, entao o chip sai sem numero. "Esquecidas"
 * nao existe como filtro no servidor (e uma classificacao da fila, 12 h) e
 * por isso nao vira chip: um chip sem filtro seria um numero contado da
 * pagina, que e exatamente o que esta tela nao faz.
 *
 * O RECORTE, A MESA, A ORDENACAO E O ATUALIZAR — os mesmos valores que vao
 * ao servidor — moram numa linha DOBRADA sob os chips, aberta pelo botao ao
 * lado da busca. Medido: os quatro chips de estado, a busca e o botao ja
 * ocupam os 540 px do livro (o mockup fecha a linha com quatro chips e a
 * busca a "Bu…"); um quinto chip empurrava a busca para fora da vista. O
 * recorte segue sendo chip ("A receber" / "Historico", `data-scope`), so que
 * na linha dobrada; o rodape do livro fica so com a paginacao, como o mockup.
 */
const STATUS_BY_SCOPE = {
  live: ["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"],
  closed: ["CLOSED", "CANCELLED"],
} as const;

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

const STATUS_KEY: Record<BillStatus, string> = {
  OPEN: "billing.hero.open",
  PAYMENT_REQUESTED: "billing.hero.requested",
  PARTIALLY_PAID: "billing.hero.partial",
  PAID: "billing.hero.paid",
  CLOSED: "billing.toolbar.statusClosed",
  CANCELLED: "billing.toolbar.statusCancelled",
};

/** A contagem de cada chip vem do MESMO endpoint do numero grande. */
const COUNT_FIELD: Partial<
  Record<BillStatus, keyof BillsOutstanding["counts"]>
> = {
  OPEN: "open",
  PAYMENT_REQUESTED: "paymentRequested",
  PARTIALLY_PAID: "partiallyPaid",
};

/*
 * O periodo so existe no historico, e la ele filtra a data de FECHAMENTO
 * (`closedFrom` em `listQueryParams`). O rotulo do chip e curto; o grupo
 * que os envolve diz do que se trata (`billing.toolbar.periodAria`).
 */
const PERIODS: ReadonlyArray<{ value: BillingPeriod; key: string }> = [
  { value: "today", key: "billing.toolbar.periodTodayChip" },
  { value: "24h", key: "billing.toolbar.period24hChip" },
  { value: "7d", key: "billing.toolbar.period7dChip" },
];

export function BillingHero({
  outstanding,
  filters,
  tables,
  refreshing,
  onChange,
  onRefresh,
}: {
  outstanding: BillsOutstanding | null | undefined;
  filters: BillingFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  onChange: (next: Partial<BillingFilters>) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const toolsId = useId();
  const [toolsOpen, setToolsOpen] = useState(false);
  const counts = outstanding?.counts;
  const owedBills = counts
    ? counts.open + counts.paymentRequested + counts.partiallyPaid
    : 0;
  /* O botao acende quando recorte, mesa ou ordenacao nao sao o padrao. */
  const toolsActive =
    filters.scope !== "live" ||
    filters.tableId !== "ALL" ||
    filters.sort !== "recent";

  return (
    <div className="bil-book-head">
      <div className="bil-due-row">
        <div className="bil-due-block">
          <span className="bil-eyebrow">{t("billing.hero.title")}</span>
          {outstanding ? (
            /*
             * O numero rola digito a digito quando o saldo muda (um pagamento
             * entrou, uma conta abriu) em vez de trocar seco; a primeira
             * montagem chega pronta e rolling-number.css zera a transicao no
             * movimento reduzido.
             */
            <strong className="bil-due">
              <RollingNumber value={formatMoney(outstanding.owedCents)} />
            </strong>
          ) : (
            /*
             * Saldo ausente DIZ que esta ausente. A tentacao aqui e mostrar a
             * soma da pagina "so para nao ficar vazio" — foi exatamente isso
             * que afirmava menos do que se devia.
             */
            <strong className="bil-due-unknown">
              {t("billing.hero.unavailable")}
            </strong>
          )}
        </div>
        {counts && (
          /* "em N contas vivas": o N em negrito, na cor do texto (mockup). */
          <span className="bil-count">
            <Trans
              i18nKey="billing.book.liveBills"
              count={owedBills}
              components={{ b: <b /> }}
            />
          </span>
        )}
      </div>

      <div className="bil-filters">
        {filters.scope === "closed" && (
          <div
            className="bil-chip-group"
            role="group"
            aria-label={t("billing.toolbar.periodAria")}
          >
            {PERIODS.map((period) => (
              <button
                key={period.value}
                type="button"
                className="bil-chip"
                data-tone="settled"
                aria-pressed={filters.period === period.value}
                onPointerDown={emberPointerDown}
                onClick={() => onChange({ period: period.value })}
              >
                <i aria-hidden="true" />
                {t(period.key)}
              </button>
            ))}
          </div>
        )}
        <div
          className="bil-chip-group"
          role="group"
          aria-label={t("billing.toolbar.statusAria")}
        >
          {STATUS_BY_SCOPE[filters.scope].map((status) => {
            const field = COUNT_FIELD[status];
            const count = field && counts ? counts[field] : undefined;
            return (
              <button
                key={status}
                type="button"
                className="bil-chip"
                data-tone={STATUS_TONE[status]}
                aria-pressed={filters.status === status}
                onPointerDown={emberPointerDown}
                onClick={() =>
                  onChange({
                    status: filters.status === status ? "ALL" : status,
                  })
                }
              >
                <i aria-hidden="true" />
                {t(STATUS_KEY[status])}
                {count !== undefined && <b>{count}</b>}
              </button>
            );
          })}
        </div>
        <label className="bil-search">
          <Search size={16} aria-hidden="true" />
          <input
            value={filters.search}
            placeholder={t("billing.toolbar.searchPlaceholder")}
            aria-label={t("billing.toolbar.searchPlaceholder")}
            onChange={(event) => onChange({ search: event.target.value })}
          />
        </label>
        <button
          type="button"
          className="bil-tools-btn"
          aria-label={t("billing.toolbar.moreFilters")}
          title={t("billing.toolbar.moreFilters")}
          aria-expanded={toolsOpen}
          aria-controls={toolsId}
          data-active={toolsActive ? "true" : undefined}
          onPointerDown={emberPointerDown}
          onClick={() => setToolsOpen((open) => !open)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
      </div>

      {toolsOpen && (
        <div className="bil-tools" id={toolsId}>
          {/*
           * DUAS PERGUNTAS DIFERENTES, DOIS RECORTES. "A receber" e a fila
           * inteira da filial, sem janela — era a janela de abertura que
           * escondia a conta viva ha 62 dias. "Historico" e o passado, com a
           * janela pela data de FECHAMENTO (os chips de periodo, acima).
           * Trocar de recorte zera o estado escolhido, porque ele nao existe
           * do outro lado.
           */}
          <div
            className="bil-chip-group"
            role="group"
            aria-label={t("billing.scope.aria")}
          >
            <button
              type="button"
              className="bil-chip"
              data-tone="settled"
              data-scope="live"
              aria-pressed={filters.scope === "live"}
              onPointerDown={emberPointerDown}
              onClick={() => onChange({ scope: "live", status: "ALL" })}
            >
              <i aria-hidden="true" />
              {t("billing.scope.live")}
            </button>
            <button
              type="button"
              className="bil-chip"
              data-tone="settled"
              data-scope="closed"
              aria-pressed={filters.scope === "closed"}
              onPointerDown={emberPointerDown}
              onClick={() => onChange({ scope: "closed", status: "ALL" })}
            >
              <i aria-hidden="true" />
              {t("billing.scope.closed")}
            </button>
          </div>

          <select
            className="bil-select"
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

          <select
            className="bil-select"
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
            <option value="remaining">
              {t("billing.toolbar.sortRemaining")}
            </option>
            <option value="table">{t("billing.toolbar.sortTable")}</option>
            <option value="status">{t("billing.toolbar.sortStatus")}</option>
          </select>

          <button
            type="button"
            className="bil-icon-btn"
            aria-label={t("billing.toolbar.refresh")}
            title={t("billing.toolbar.refresh")}
            disabled={refreshing}
            onPointerDown={emberPointerDown}
            onClick={onRefresh}
          >
            <RefreshCcw
              size={16}
              aria-hidden="true"
              className={refreshing ? "is-spinning" : ""}
            />
          </button>
        </div>
      )}
    </div>
  );
}
