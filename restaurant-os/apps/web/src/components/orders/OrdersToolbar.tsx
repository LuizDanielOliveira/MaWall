import {
  startTransition,
  useEffect,
  useId,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { emberPointerDown } from "../../ui/press-ember";
import { RefreshCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OrderOrigin, OrderStatus, RestaurantTable } from "../../lib/api";
import type {
  OrdersFilters,
  OrdersPeriod,
  OrdersSortMode,
} from "./orders.types";
import { orderStatusLabel } from "./orders.utils";

/**
 * BUSCA UNICA, ORIGEM SEGMENTADA, E O RESTO NUM POPOVER.
 *
 * Eram nove controles de mesmo peso numa grade: busca, status, origem, mesa,
 * periodo, "so atrasados", ordenacao e atualizar. Nenhum deles dizia quantos
 * pedidos havia de cada lado, e a origem — que e a pergunta que o operador
 * realmente faz no pico ("quanto do iFood esta aberto?") — era um <select>
 * como qualquer outro.
 *
 * Agora a origem e um segmentado COM CONTAGEM, e status, periodo e ordenacao
 * moram atras de "Filtros". O filtro de MESA so aparece quando a origem e Casa:
 * procurar mesa num pedido do iFood nao e uma pergunta que exista.
 */

/*
 * O `tone` E O MESMO VOCABULARIO DE TRES PALAVRAS que o selo da origem ja
 * emite na linha do pedido (`OrderOriginBadge`): ifood | link | house. Repetir
 * o vocabulario, em vez de inventar um segundo, e o que faz o segmento aceso
 * e o selo da linha terem a MESMA cor — sem isso, o dono veria o filtro de um
 * tom e os pedidos que ele trouxe de outro.
 * "Todos" fica sem tom de proposito: ele nao e um canal, e a ausencia de
 * recorte.
 */
const ORIGINS: Array<{ value: "ALL" | OrderOrigin; key: string; tone?: string }> =
  [
    { value: "ALL", key: "orders.toolbar.originAll" },
    { value: "IFOOD", key: "orders.origin.ifood", tone: "ifood" },
    { value: "PUBLIC_LINK", key: "orders.origin.storefront", tone: "link" },
    { value: "INTERNAL", key: "orders.origin.house", tone: "house" },
  ];

/** "iFood" vira "Apps" quando o segmento recorta iFood e 99Food juntos. */
function originLabelKey(
  origin: { value: string; key: string },
  marketplaceGrouped: boolean,
): string {
  return marketplaceGrouped && origin.value === "IFOOD"
    ? "orders.origin.apps"
    : origin.key;
}

/**
 * AS ABAS DA FILA (Onda 1, 11/11/2026): Agora, Agendados e Concluidos. Elas
 * so escolhem quais grupos a fila mostra; nenhuma consulta muda. A contagem
 * e `null` enquanto nao ha numero medido: zero seria uma afirmacao.
 */
export type OrdersToolbarTabs = {
  label: string;
  active: string;
  items: Array<{ key: string; label: string; count: number | null }>;
  /**
   * O que pede voce, de fontes que nao dependem da pagina (aceite, disputa,
   * atraso): um ponto no tom de perigo e o numero, na aba que os mostra.
   */
  attention?: { key: string; label: string; count: number } | null;
  onSelect: (key: string) => void;
};

/** Quantos pedidos ATIVOS ha por origem. `null` = ainda nao medido. */
export type OrdersOriginCounts = Partial<
  Record<"ALL" | OrderOrigin, number>
> | null;

export function OrdersToolbar({
  filters,
  tables,
  refreshing,
  originCounts,
  actions,
  tabs,
  tools,
  shortcuts,
  actionFilter,
  marketplaceGrouped = false,
  onChange,
  onRefresh,
}: {
  filters: OrdersFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  originCounts?: OrdersOriginCounts;
  actions?: ReactNode;
  tabs?: OrdersToolbarTabs | null;
  /** Ferramentas do aparelho (impressao automatica, tempo real): o icone "...". */
  tools?: ReactNode;
  /** Os atalhos de contagem (Aceitar, Disputa, Prontos, Atrasados), no fim de Filtros. */
  shortcuts?: ReactNode;
  actionFilter?: { label: string; onClear: () => void } | null;
  /**
   * O segmento "iFood" recorta iFood E 99Food: o rotulo vira "Apps". Desligado
   * (loja so com iFood), tudo como sempre foi.
   */
  marketplaceGrouped?: boolean;
  onChange: (next: Partial<OrdersFilters>) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  /*
   * A ORIGEM ACENDE NO TOQUE; A LISTA VEM NUMA TRANSICAO (04/10/2026).
   *
   * Trocar a origem refaz a Central inteira (lista, metricas, detalhe). Feito
   * de forma sincrona, o toque ficava esperando esse render: 80-240 ms ate o
   * proximo quadro num Mac Intel emulado (CPU 4x, Retina), com a tela parada.
   * Agora o segmento muda NA HORA (estado otimista, so este cabecalho
   * re-renderiza) e a Central vem numa transicao, que o navegador interrompe
   * para pintar e responder ao proximo toque. O filtro aplicado e o mesmo; so
   * deixou de travar o clique.
   */
  const [shownFilters, showFilters] = useOptimistic(
    filters,
    (current: OrdersFilters, next: Partial<OrdersFilters>) => ({
      ...current,
      ...next,
    }),
  );
  const changeInTransition = (next: Partial<OrdersFilters>) => {
    startTransition(() => {
      showFilters(next);
      onChange(next);
    });
  };
  /*
   * A BUSCA COMO ICONE (PR 3.4, decisao A1 do dono, 13/11/2026). Entre 1366 e
   * 1679 px a folha mostra o botao e esconde o campo fechado; fora disso o
   * botao nao aparece e o campo esta sempre aberto. Com texto o campo NUNCA
   * se esconde: a busca ativa fica a vista (`searchShown`). Aberta e vazia,
   * ela fecha quando o foco sai para outro lugar que nao o proprio botao.
   * Quem decide se o botao existe e a folha: `toggleShown` le o estilo.
   */
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = searchOpen || filters.search !== "";
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const focusSearchOnOpen = useRef(false);
  const pressingToggle = useRef(false);
  const toggleShown = () => {
    const toggle = searchToggle.current;
    return Boolean(
      toggle && window.getComputedStyle(toggle).display !== "none",
    );
  };
  useLayoutEffect(() => {
    if (!searchShown || !focusSearchOnOpen.current) return;
    focusSearchOnOpen.current = false;
    searchInput.current?.focus();
  }, [searchShown]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const filtersTrigger = useRef<HTMLButtonElement>(null);
  const filtersContainer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!filtersOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !filtersContainer.current?.contains(event.target)
      )
        setFiltersOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    const closeOnFocusLeave = (event: FocusEvent) => {
      if (
        event.target instanceof Node &&
        !filtersContainer.current?.contains(event.target)
      )
        setFiltersOpen(false);
    };
    document.addEventListener("focusin", closeOnFocusLeave);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOnFocusLeave);
    };
  }, [filtersOpen]);
  const activeFilters: Array<{ label: string; reset: Partial<OrdersFilters> }> =
    [];
  if (filters.origin !== "ALL")
    activeFilters.push({
      label: t(
        originLabelKey(
          ORIGINS.find((origin) => origin.value === filters.origin)!,
          marketplaceGrouped,
        ),
      ),
      reset: { origin: "ALL" },
    });
  if (filters.search.trim())
    activeFilters.push({ label: filters.search.trim(), reset: { search: "" } });
  if (filters.status !== "ALL")
    activeFilters.push({
      label: orderStatusLabel(t, filters.status),
      reset: { status: "ALL" },
    });
  if (filters.tableId !== "ALL") {
    const table = tables.find((item) => item.id === filters.tableId);
    activeFilters.push({
      label:
        table?.name ??
        t("orders.common.table", { code: table?.code ?? filters.tableId }),
      reset: { tableId: "ALL" },
    });
  }
  if (filters.period !== "today")
    activeFilters.push({
      label: t(
        filters.period === "24h"
          ? "orders.toolbar.period24h"
          : "orders.toolbar.period7d",
      ),
      reset: { period: "today" },
    });
  if (filters.sort !== "recent") {
    const sortKeys = {
      oldest: "orders.toolbar.sortOldest",
      late: "orders.toolbar.sortLate",
      table: "orders.toolbar.sortTable",
      status: "orders.toolbar.sortStatus",
    };
    activeFilters.push({
      label: t(sortKeys[filters.sort]),
      reset: { sort: "recent" },
    });
  }
  if (filters.lateOnly)
    activeFilters.push({
      label: t("orders.toolbar.lateOnly"),
      reset: { lateOnly: false },
    });
  const activeCount = activeFilters.length + (actionFilter ? 1 : 0);
  const statuses: Array<"ALL" | OrderStatus> = [
    "ALL",
    "DRAFT",
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
    "READY",
    "DELIVERED",
    "CANCELLED",
  ];

  return (
    <div
      className="orders-toolbar"
      data-search={searchShown ? "open" : undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape" && filtersOpen) {
          setFiltersOpen(false);
          filtersTrigger.current?.focus();
        }
      }}
    >
      {tabs && (
        <div className="orders-tabs" role="group" aria-label={tabs.label}>
          {tabs.items.map((item) => (
            <button
              key={item.key}
              type="button"
              className="orders-tab"
              aria-pressed={tabs.active === item.key}
              onPointerDown={emberPointerDown}
              onClick={() => tabs.onSelect(item.key)}
            >
              {item.label}
              {/* Sem numero medido, nenhum numero: zero seria uma afirmacao.
                  A caixa existe sempre (vazia enquanto carrega): a folha
                  reserva a largura e a aba nao encolhe na troca de recorte. */}
              <span className="orders-tab-count">
                {typeof item.count === "number" ? item.count : null}
              </span>
              {tabs.attention &&
              tabs.attention.key === item.key &&
              tabs.attention.count > 0 ? (
                // So o ponto: a soma (aceite + disputa + atraso) pode contar o
                // mesmo pedido duas vezes, e numero errado e mentira.
                <span className="orders-tab-attention">
                  <i aria-hidden="true" />
                  <span className="sr-only">{tabs.attention.label}</span>
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="orders-search-toggle"
        ref={searchToggle}
        aria-label={t("orders.toolbar.searchPlaceholder")}
        title={t("orders.toolbar.searchPlaceholder")}
        aria-expanded={searchShown}
        aria-controls={searchId}
        // No Safari o clique num botao nao lhe da foco: o blur do campo chega
        // com `relatedTarget` nulo ANTES do clique. Enquanto o botao esta sendo
        // apertado, o blur nao fecha; quem decide e o clique.
        onPointerDown={() => {
          pressingToggle.current = true;
        }}
        onPointerUp={() => {
          pressingToggle.current = false;
        }}
        onPointerCancel={() => {
          pressingToggle.current = false;
        }}
        // Apertou, arrastou para fora e soltou: o `pointerup` nao chega aqui.
        onPointerLeave={() => {
          pressingToggle.current = false;
        }}
        onClick={() => {
          pressingToggle.current = false;
          // Aberto e vazio: fecha. Com texto: so leva ao campo (nao esconde).
          if (searchShown && filters.search === "") {
            setSearchOpen(false);
            return;
          }
          if (searchShown) {
            setSearchOpen(true);
            searchInput.current?.focus();
            return;
          }
          focusSearchOnOpen.current = true;
          setSearchOpen(true);
        }}
      >
        <Search size={19} aria-hidden="true" />
      </button>
      <label className="orders-search">
        <Search size={17} />
        <input
          id={searchId}
          ref={searchInput}
          aria-label={t("orders.toolbar.searchPlaceholder")}
          value={filters.search}
          onChange={(event) => onChange({ search: event.target.value })}
          // No campo, apagar o texto nao fecha a busca sob o cursor. So na
          // faixa unica: fora dela o campo esta sempre a vista, e abrir aqui
          // faria o campo surgir aberto e vazio se a janela entrar na faixa.
          onFocus={() => {
            if (toggleShown()) setSearchOpen(true);
          }}
          // O foco saiu para outro lugar (um pedido da fila, um chip): a busca
          // deixa de estar "aberta". Com texto ela continua a vista por
          // `searchShown`; quando o texto for limpo (pelo chip, por exemplo),
          // o campo fecha sozinho. Para o botao, quem decide e o clique dele.
          onBlur={(event) => {
            if (pressingToggle.current) return;
            if (event.relatedTarget === searchToggle.current) return;
            setSearchOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // So na faixa unica o botao existe; fora dela o Esc nao move o foco.
            if (!toggleShown()) return;
            setSearchOpen(false);
            searchToggle.current?.focus();
          }}
          placeholder={t("orders.toolbar.searchPlaceholder")}
        />
      </label>

      <div
        className="orders-origin-seg"
        role="group"
        aria-label={t("orders.toolbar.filterOrigin")}
      >
        {ORIGINS.map((origin) => {
          const count = originCounts?.[origin.value];
          return (
            <button
              key={origin.value}
              type="button"
              className="orders-origin-option"
              data-origin={origin.tone}
              aria-pressed={shownFilters.origin === origin.value}
              onPointerDown={emberPointerDown}
              onClick={() =>
                changeInTransition({
                  origin: origin.value as OrdersFilters["origin"],
                })
              }
            >
              {origin.tone && (
                <i className="orders-origin-dot" aria-hidden="true" />
              )}
              {t(originLabelKey(origin, marketplaceGrouped))}
              {/* Sem numero medido, nenhum numero: zero seria uma afirmacao. */}
              {typeof count === "number" && (
                <span className="orders-origin-count">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="orders-filters" ref={filtersContainer}>
        <button
          type="button"
          className="orders-filters-button"
          ref={filtersTrigger}
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal size={19} aria-hidden="true" />
          <span className="sr-only">{t("orders.toolbar.filters")}</span>
          {activeCount > 0 && (
            <span className="orders-filter-count">{activeCount}</span>
          )}
        </button>

        {filtersOpen && (
          <div className="orders-filters-popover" id={filtersId}>
            <select
              value={filters.status}
              onChange={(event) =>
                onChange({
                  status: event.target.value as OrdersFilters["status"],
                })
              }
              aria-label={t("orders.toolbar.filterStatus")}
            >
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {status === "ALL"
                    ? t("orders.toolbar.allStatuses")
                    : orderStatusLabel(t, status)}
                </option>
              ))}
            </select>

            {/* Mesa so faz pergunta quando a origem e a casa. */}
            {filters.origin === "INTERNAL" && (
              <select
                value={filters.tableId}
                onChange={(event) => onChange({ tableId: event.target.value })}
                aria-label={t("orders.toolbar.filterTable")}
              >
                <option value="ALL">{t("orders.toolbar.allTables")}</option>
                {tables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.name ??
                      t("orders.common.table", { code: table.code })}
                  </option>
                ))}
              </select>
            )}

            <select
              value={filters.period}
              onChange={(event) =>
                onChange({ period: event.target.value as OrdersPeriod })
              }
              aria-label={t("orders.toolbar.filterPeriod")}
            >
              <option value="today">{t("orders.toolbar.periodToday")}</option>
              <option value="24h">{t("orders.toolbar.period24h")}</option>
              <option value="7d">{t("orders.toolbar.period7d")}</option>
            </select>

            <select
              value={filters.sort}
              onChange={(event) =>
                onChange({ sort: event.target.value as OrdersSortMode })
              }
              aria-label={t("orders.toolbar.sortOrders")}
            >
              <option value="recent">{t("orders.toolbar.sortRecent")}</option>
              <option value="oldest">{t("orders.toolbar.sortOldest")}</option>
              <option value="late">{t("orders.toolbar.sortLate")}</option>
              <option value="table">{t("orders.toolbar.sortTable")}</option>
              <option value="status">{t("orders.toolbar.sortStatus")}</option>
            </select>

            <label className="orders-late-toggle">
              <input
                type="checkbox"
                checked={filters.lateOnly}
                onChange={(event) =>
                  onChange({ lateOnly: event.target.checked })
                }
              />
              {t("orders.toolbar.lateOnly")}
            </label>
            {shortcuts ? (
              <div className="orders-filters-shortcuts">{shortcuts}</div>
            ) : null}
          </div>
        )}
      </div>

      <button
        className="orders-refresh-button"
        onClick={onRefresh}
        disabled={refreshing}
        title={t("orders.toolbar.refresh")}
        aria-label={t("orders.toolbar.refresh")}
      >
        <RefreshCcw size={17} className={refreshing ? "is-spinning" : ""} />
      </button>
      {tools && <div className="orders-toolbar-tools">{tools}</div>}
      {/* As acoes vem depois do "...": a ordem do DOM (e do Tab) e a da faixa
          unica e a da grade de 1680 px. Nas duas faixas a grade as poe no
          alto por posicao explicita. */}
      {actions && <div className="orders-toolbar-actions">{actions}</div>}
      {activeCount > 0 && (
        <div
          className="orders-active-filters"
          role="group"
          aria-label={t("orders.workbench.activeFilters")}
        >
          {actionFilter && (
            <button
              type="button"
              aria-label={t("orders.workbench.removeFilter", {
                label: actionFilter.label,
              })}
              onClick={() => {
                actionFilter.onClear();
                filtersTrigger.current?.focus();
              }}
            >
              {actionFilter.label}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {activeFilters.map(({ label, reset }, index) => (
            <button
              key={`${Object.keys(reset)[0]}-${index}`}
              type="button"
              onClick={() => {
                onChange(reset);
                filtersTrigger.current?.focus();
              }}
              aria-label={t("orders.workbench.removeFilter", { label })}
            >
              {label}
              <X size={12} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className="orders-clear-filters"
            onClick={() => {
              onChange({
                status: "ALL",
                tableId: "ALL",
                period: "today",
                sort: "recent",
                lateOnly: false,
                search: "",
                origin: "ALL",
              });
              actionFilter?.onClear();
              filtersTrigger.current?.focus();
            }}
          >
            {t("orders.workbench.clearFilters")}
          </button>
        </div>
      )}
    </div>
  );
}
