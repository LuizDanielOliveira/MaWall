import {
  AlertCircle,
  ChefHat,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import type { AuthUser, RestaurantTable } from "../../lib/api";
import { getActiveFormatting } from "../../ui/formatters";
import {
  isWaiterOnly,
  openSessionOf,
  prioritiesFromTables,
  resolveWaiterTable,
  tableBelongsToWaiter,
  useWaiterClock,
  useWaiterTables,
  waiterActionDenialReason,
  type WaiterPriority,
} from "../waiter-data";

type Filter = "mine" | "attention" | "all" | "free";

const FILTERS: Array<{ id: Filter; labelKey: string }> = [
  { id: "mine", labelKey: "waiter.tables.filters.mine" },
  { id: "attention", labelKey: "waiter.tables.filters.attention" },
  { id: "all", labelKey: "waiter.tables.filters.all" },
  { id: "free", labelKey: "waiter.tables.filters.free" },
];

const FILTER_STORAGE_PREFIX = "ros-waiter-table-filter";

function filterStorageKey(user: AuthUser | null): string {
  return [
    FILTER_STORAGE_PREFIX,
    user?.tenantId ?? "anonymous",
    user?.branchId ?? "all-branches",
    user?.id ?? "anonymous",
  ].join(":");
}

function storedFilter(storageKey: string): Filter | null {
  if (typeof window === "undefined") return null;
  const value = window.sessionStorage.getItem(storageKey);
  return FILTERS.some((filter) => filter.id === value)
    ? (value as Filter)
    : null;
}

function matchesFilter(
  table: RestaurantTable,
  filter: Filter,
  waiterId?: string | null,
): boolean {
  if (filter === "mine") return tableBelongsToWaiter(table, waiterId);
  if (filter === "free") return table.status === "AVAILABLE";
  if (filter === "attention") {
    return resolveWaiterTable(table).severity > 0;
  }
  return true;
}

export function WaiterTables() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const locale = getActiveFormatting().locale;
  useWaiterClock();
  const { data: tables, isLoading, isError } = useWaiterTables();
  const ownOnly = isWaiterOnly(user);
  const storageKey = filterStorageKey(user);
  const [filter, setFilter] = useState<Filter>(
    () => storedFilter(storageKey) ?? (ownOnly ? "mine" : "all"),
  );
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = storedFilter(storageKey);
    setFilter(saved ?? (ownOnly ? "mine" : "all"));
  }, [ownOnly, storageKey]);

  useEffect(() => {
    window.sessionStorage.setItem(storageKey, filter);
  }, [filter, storageKey]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const priorities = useMemo(
    () =>
      prioritiesFromTables(tables ?? [], user?.id, ownOnly, user?.permissions),
    [tables, user?.id, user?.permissions, ownOnly],
  );
  const firstPriority = priorities[0] ?? null;

  const summary = useMemo(() => {
    const list = tables ?? [];
    return {
      mine: list.filter((table) => tableBelongsToWaiter(table, user?.id))
        .length,
      ready: priorities.filter((priority) => priority.category === "ready")
        .length,
      calls: priorities.filter((priority) => priority.category === "call")
        .length,
      bills: priorities.filter((priority) => priority.category === "payment")
        .length,
    };
  }, [priorities, tables, user?.id]);

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return [...(tables ?? [])]
      .filter((table) => matchesFilter(table, filter, user?.id))
      .filter((table) => {
        if (!term) return true;
        const session = openSessionOf(table);
        const searchable = [
          table.code,
          table.name,
          session?.customer?.name,
          session?.bill?.id,
          ...(session?.orders ?? []).map((order) => order.id),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase(locale);
        return searchable.includes(term);
      })
      .sort((a, b) => a.code.localeCompare(b.code, locale, { numeric: true }));
  }, [filter, locale, search, tables, user?.id]);

  /**
   * Filial sem NENHUMA mesa cadastrada — que nao e "tudo em ordem".
   *
   * No primeiro login de um tenant recem-criado a tela abria com "Tudo em ordem
   * por agora", quatro metricas zeradas e "Nenhuma mesa neste filtro" — uma
   * frase que culpa o filtro quando o problema e que nao existe mesa nenhuma, e
   * um titulo que afirma algo falso sobre a operacao. E a mesma regra que o
   * cabecalho de WaiterTablesPending ja documenta: estado calmo so pode ser dito
   * quando se sabe. Le `tables` cru, e nao `visible`, senao uma busca sem
   * resultado tambem cairia no texto de "filial sem mesa".
   */
  const noTables = !isLoading && !isError && (tables ?? []).length === 0;

  const openSearch = () => setSearchOpen(true);
  const closeSearch = () => {
    setSearch("");
    setSearchOpen(false);
  };

  // Primeira carga: ver o cabecalho de WaiterTablesPending. A tela real so
  // monta com os dados na mao, e por isso aparece UMA vez, ja na posicao
  // final. Todos os hooks acima ja rodaram, entao esta saida antecipada nao
  // muda a ordem deles.
  if (isLoading && !tables) return <WaiterTablesPending />;

  return (
    <div className="wt-page wt-floor-page">
      <section className="wt-now-section" aria-labelledby="wt-now-title">
        <header className="wt-section-heading">
          <div>
            <span className="wt-kicker">{t("waiter.tables.nowKicker")}</span>
            <h1 id="wt-now-title">
              {noTables
                ? t("waiter.tables.emptySetup")
                : priorities.length > 0
                  ? t("waiter.tables.nowCount", {
                      count: priorities.length,
                    })
                  : t("waiter.tables.nowCalm")}
            </h1>
          </div>
          {priorities.length > 1 && (
            <button
              type="button"
              className="wt-text-action"
              onClick={() => navigate("/orders")}
            >
              {t("waiter.tables.viewQueue")}
            </button>
          )}
        </header>

        {firstPriority ? (
          <NowCard
            priority={firstPriority}
            onOpen={() =>
              navigate(
                firstPriority.action.href || `/tables/${firstPriority.tableId}`,
              )
            }
          />
        ) : (
          /*
            Mesma caixa, mesma altura: o vazio de setup ocupa exatamente o lugar
            do estado calmo, entao nao ha salto de layout no hero medido pelo
            gate. Muda o TEXTO, nao a estrutura.
          */
          <div className="wt-now-calm">
            <CheckCircle2 size={20} />
            <span>
              {noTables
                ? ownOnly
                  ? t("waiter.tables.emptySetupHintWaiter")
                  : t("waiter.tables.emptySetupHintManager")
                : t("waiter.tables.nowCalmBody")}
            </span>
          </div>
        )}

        {priorities.length > 1 && (
          <div
            className="wt-now-queue"
            aria-label={t("waiter.tables.nextActions")}
          >
            {priorities.slice(1, 4).map((priority) => (
              <button
                key={`${priority.kind}-${priority.tableId}`}
                type="button"
                onClick={() =>
                  navigate(
                    priority.action.href || `/tables/${priority.tableId}`,
                  )
                }
              >
                <span className={`wt-priority-mark is-${priority.category}`} />
                <strong>{priority.title}</strong>
                <small>{waitLabel(priority.waitMinutes, t)}</small>
              </button>
            ))}
          </div>
        )}
      </section>

      <section
        className="wt-shift-summary"
        aria-label={t("waiter.tables.shiftSummary")}
      >
        <SummaryItem
          icon={<Users size={16} />}
          label={t("waiter.tables.metricMine")}
          value={summary.mine}
        />
        <SummaryItem
          icon={<ChefHat size={16} />}
          label={t("waiter.tables.metricReady")}
          value={summary.ready}
          tone={summary.ready > 0 ? "success" : undefined}
        />
        <SummaryItem
          icon={<AlertCircle size={16} />}
          label={t("waiter.tables.metricCalls")}
          value={summary.calls}
          tone={summary.calls > 0 ? "danger" : undefined}
        />
        <SummaryItem
          icon={<CircleDollarSign size={16} />}
          label={t("waiter.tables.metricBills")}
          value={summary.bills}
          tone={summary.bills > 0 ? "warning" : undefined}
        />
      </section>

      <section className="wt-table-directory" aria-labelledby="wt-tables-title">
        <header className="wt-directory-header">
          <div>
            <h2 id="wt-tables-title">{t("waiter.shell.tables")}</h2>
            <span>
              {t("waiter.tables.tableCount", {
                count: visible.length,
              })}
            </span>
          </div>
          {!searchOpen && (
            <button
              type="button"
              className="wt-search-trigger"
              onClick={openSearch}
              aria-label={t("waiter.tables.searchAria")}
            >
              <Search size={19} />
            </button>
          )}
        </header>

        {searchOpen && (
          <div className="wt-search wt-search-expanded">
            <Search size={18} />
            <input
              ref={searchRef}
              inputMode="search"
              aria-label={t("waiter.tables.searchAria")}
              placeholder={t("waiter.tables.searchExpanded")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button
              type="button"
              onClick={closeSearch}
              aria-label={t("waiter.tables.clearSearch")}
            >
              <X size={18} />
            </button>
          </div>
        )}

        <div className="wt-chips wt-filter-chips">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`wt-chip ${filter === item.id ? "is-active" : ""}`}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {t(item.labelKey)}
            </button>
          ))}
          {/*
            O chip tambem aparece quando o filtro esta no padrao e mesmo assim
            nao sobrou nada: o garcom sem mesa atribuida nasce em "Minhas
            mesas", ve a lista vazia e a unica saida — limpar o filtro — ficava
            escondida exatamente no caso dele.
          */}
          {(filter !== (ownOnly ? "mine" : "all") ||
            search ||
            (visible.length === 0 && !noTables)) && (
            <button
              type="button"
              className="wt-chip wt-chip-clear"
              onClick={() => {
                setFilter(ownOnly ? "mine" : "all");
                setSearch("");
              }}
            >
              <X size={14} />
              {t("waiter.tables.clearFilters")}
            </button>
          )}
        </div>

        {isLoading && (
          <div className="wt-empty">{t("waiter.tables.loading")}</div>
        )}
        {isError && (
          <div className="wt-empty" role="alert">
            {t("waiter.tables.loadError")}
          </div>
        )}
        {!isLoading && !isError && visible.length === 0 && (
          <div className="wt-empty">
            {noTables
              ? t("waiter.tables.emptySetup")
              : t("waiter.tables.emptyFilter")}
          </div>
        )}

        <div className="wt-table-rows">
          {visible.map((table) => (
            <TableRow key={table.id} table={table} />
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Espera da PRIMEIRA carga das mesas.
 *
 * Ela nao usa a classe `.wt-page`, e isso e deliberado — sao tres motivos, e os
 * tres doem quando se ignora algum:
 *
 * 1. SALTO DE LAYOUT (o defeito que isto conserta). A tela montava com
 *    `tables ?? []`, ou seja, "ainda nao chegou" e "nao existe nenhuma" davam
 *    exatamente o mesmo desenho. Sem prioridade nenhuma, a secao "Agora"
 *    rendia o estado CALMO, que e baixo; quando a resposta chegava, ela virava
 *    cartao de prioridade + fila, que e alto. Tudo o que estava embaixo —
 *    resumo do turno e diretorio de mesas — descia 292px de uma vez. Medido no
 *    gate de navegador a 360px: CLS 0.2387 contra um teto de 0.1. Como a espera
 *    mora numa arvore separada, o conteudo real monta uma unica vez e ja na
 *    posicao definitiva: nada que o garcom ja enxergava se mexe.
 * 2. HONESTIDADE. "Tudo tranquilo" antes de saber e uma afirmacao falsa sobre a
 *    operacao. Por uma fracao de segundo a tela dizia que nenhuma mesa
 *    precisava de ninguem enquanto a resposta ainda estava no ar — e quem abre
 *    o aparelho no meio do salao le isso como informacao.
 * 3. CONTRATO COM O GATE. `.wt-page` e o seletor de prontidao de /waiter/tables
 *    (scripts/check-web-browser-quality.mjs). Mantendo a classe fora daqui, ele
 *    continua significando "a tela de verdade esta montada" e a auditoria nunca
 *    mede um esqueleto.
 *
 * As formas sao `aria-hidden`: quem usa leitor de tela ouve o texto do `status`
 * uma vez, nao quatro caixas vazias.
 */
function WaiterTablesPending() {
  const { t } = useTranslation();
  return (
    <div className="wt-page-pending" role="status" aria-busy="true">
      <span className="wt-pending-label">{t("waiter.tables.loading")}</span>
      <span className="wt-pending-hero" aria-hidden="true" />
      <span className="wt-pending-summary" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </span>
      <span className="wt-pending-rows" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </span>
    </div>
  );
}

function NowCard({
  priority,
  onOpen,
}: {
  priority: WaiterPriority;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const denialReason = waiterActionDenialReason(priority.action);
  return (
    <article
      className={`wt-now-card is-severity-${priority.severity}`}
      aria-label={priority.title}
    >
      <span className="wt-now-accent" aria-hidden="true" />
      <div className="wt-now-copy">
        <span className="wt-now-meta">
          {priority.severity === 3
            ? t("waiter.priorities.urgent")
            : t("waiter.priorities.next")}
          {priority.waitMinutes > 0 &&
            ` · ${waitLabel(priority.waitMinutes, t)}`}
        </span>
        <strong>{priority.title}</strong>
        <p>{priority.detail}</p>
      </div>
      <button
        type="button"
        className="wt-btn wt-btn-primary wt-now-action"
        disabled={!priority.action.allowed}
        onClick={onOpen}
      >
        {priority.action.label}
      </button>
      {denialReason && (
        <p className="wt-denial-reason" role="status">
          {denialReason}
        </p>
      )}
      <aside className="wt-now-sinapse">
        <Sparkles size={15} />
        <div>
          <strong>{t("waiter.tables.sinapseSuggests")}</strong>
          <span>
            {priority.evidence[0] ?? priority.detail}
            {` · ${confidenceLabel(priority.confidence, t)}`}
          </span>
        </div>
      </aside>
    </article>
  );
}

function TableRow({ table }: { table: RestaurantTable }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const session = openSessionOf(table);
  const resolved = resolveWaiterTable(table, user?.permissions);
  const denialReason = waiterActionDenialReason(resolved.primaryAction);
  const people = session?.partySize;
  const target = resolved.primaryAction.href || `/tables/${table.id}`;

  return (
    <article className={`wt-table-row is-${resolved.tone}`}>
      <span className="wt-table-row-accent" aria-hidden="true" />
      <button
        type="button"
        className="wt-table-row-main"
        onClick={() => navigate(`/tables/${table.id}`)}
        aria-label={`${t("waiter.common.table", { code: table.code })}: ${resolved.label}`}
      >
        <span className="wt-table-row-title">
          <strong>{t("waiter.common.table", { code: table.code })}</strong>
          <span className={`wt-badge wt-st-${resolved.tone}`}>
            {resolved.label}
          </span>
        </span>
        <span className="wt-table-row-meta">
          {session ? (
            <>
              <Users size={14} />
              {t("waiter.tables.people", {
                count: people ?? 0,
              })}
              <Clock3 size={14} />
              {waitLabel(resolved.waitMinutes, t)}
            </>
          ) : (
            <>
              <Users size={14} />
              {t("waiter.common.seats", { count: table.capacity })}
            </>
          )}
        </span>
        <span className="wt-table-row-evidence">{resolved.evidence[0]}</span>
      </button>
      <button
        type="button"
        className="wt-table-row-action"
        disabled={!resolved.primaryAction.allowed}
        onClick={() => navigate(target)}
      >
        {resolved.primaryAction.label}
      </button>
      {denialReason && (
        <p className="wt-denial-reason" role="status">
          {denialReason}
        </p>
      )}
    </article>
  );
}

function SummaryItem({
  icon,
  label,
  value,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  tone?: "success" | "warning" | "danger";
}) {
  return (
    <div className={tone ? `is-${tone}` : undefined}>
      {icon}
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function waitLabel(
  minutes: number,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (minutes <= 0) return t("ui.time.now");
  return t("waiter.common.waitMinutes", {
    count: minutes,
  });
}

function confidenceLabel(
  confidence: number,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  return t("waiter.common.confidence", {
    value: Math.round(Math.max(0, Math.min(1, confidence)) * 100),
  });
}
