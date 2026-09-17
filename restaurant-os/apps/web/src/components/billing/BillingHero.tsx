import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BillStatus, BillsOutstanding } from "../../lib/api";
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
  onChange,
}: {
  outstanding: BillsOutstanding | null | undefined;
  filters: BillingFilters;
  onChange: (next: Partial<BillingFilters>) => void;
}) {
  const { t } = useTranslation();
  const counts = outstanding?.counts;
  const owedBills = counts
    ? counts.open + counts.paymentRequested + counts.partiallyPaid
    : 0;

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
          <span className="bil-count">
            {t("billing.book.liveBills", { count: owedBills })}
          </span>
        )}
        {outstanding && outstanding.overpaidCents > 0 && (
          /* Dinheiro pago a mais e dinheiro do CLIENTE parado aqui. */
          <span className="bil-count is-refund">
            {t("billing.hero.refund", {
              amount: formatMoney(outstanding.overpaidCents),
            })}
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
      </div>
    </div>
  );
}
