import { ChevronLeft, ChevronRight, RefreshCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RestaurantTable } from "../../lib/api";
import { emberPointerDown } from "../../ui/press-ember";
import type { BillingFilters } from "./billing.types";

/*
 * O RODAPE DO LIVRO (17/09/2026): uma linha em mono de 12 px.
 *
 * A esquerda, a paginacao REAL do servidor ("1–7 de 7", de `page`, `limit` e
 * `total`) com as setas so quando ha mais de uma pagina. A direita, o que a
 * barra de filtros antiga tinha e a composicao nova nao poe em caixa nenhuma:
 * o recorte (a receber / historico), a mesa, a ordenacao e o atualizar. Sao
 * os MESMOS valores que vao ao servidor (`scope`, `tableId`, `sort` em
 * `listQueryParams`); so a casca mudou.
 *
 * "Turno · operador" do mockup NAO esta aqui: o servidor nao manda turno nem
 * operador na lista de contas, entao o rodape mostra so a paginacao.
 */
export function BillingToolbar({
  filters,
  tables,
  page,
  pageSize,
  total,
  refreshing,
  onChange,
  onPage,
  onRefresh,
}: {
  filters: BillingFilters;
  tables: RestaurantTable[];
  page: number;
  pageSize: number;
  total: number;
  refreshing: boolean;
  onChange: (next: Partial<BillingFilters>) => void;
  onPage: (page: number) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="bil-book-foot">
      <div className="bil-pager">
        <span className="bil-range">
          {t("billing.book.range", { from, to, total })}
        </span>
        {totalPages > 1 && (
          <>
            <button
              type="button"
              className="bil-icon-btn"
              aria-label={t("billing.center.previous")}
              title={t("billing.center.previous")}
              disabled={page <= 1}
              onPointerDown={emberPointerDown}
              onClick={() => onPage(page - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bil-icon-btn"
              aria-label={t("billing.center.next")}
              title={t("billing.center.next")}
              disabled={page >= totalPages}
              onPointerDown={emberPointerDown}
              onClick={() => onPage(page + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      <div className="bil-book-tools">
        {/*
         * DUAS PERGUNTAS DIFERENTES, DOIS RECORTES. "A receber" e a fila
         * inteira da filial, sem janela — era a janela de abertura que
         * escondia a conta viva ha 62 dias. "Historico" e o passado, com a
         * janela pela data de FECHAMENTO (chips de periodo no topo).
         */}
        <div
          className="bil-scope"
          role="group"
          aria-label={t("billing.scope.aria")}
        >
          <button
            type="button"
            className="bil-scope-btn"
            aria-pressed={filters.scope === "live"}
            onPointerDown={emberPointerDown}
            onClick={() => onChange({ scope: "live", status: "ALL" })}
          >
            {t("billing.scope.live")}
          </button>
          <button
            type="button"
            className="bil-scope-btn"
            aria-pressed={filters.scope === "closed"}
            onPointerDown={emberPointerDown}
            onClick={() => onChange({ scope: "closed", status: "ALL" })}
          >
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
    </div>
  );
}
