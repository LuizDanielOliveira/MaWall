import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  addCalendarDays,
  currentBranchDateKey,
} from "../../../ui/formatters";
import {
  fetchRunHistory,
  sanitizeRunSearch,
  type RunHistoryQuery,
  type RunHistoryState,
  type RunReceiptSource,
} from "./run-receipt-api";
import { historyRowOf } from "./run-receipt-model";
import { RunHistoryRow } from "./RunHistoryRow";
import "./run-receipt.css";

/**
 * O HISTORICO DE CORRIDAS NA DOCA (Entregas V3 6.3) — substitui "Recolhidas
 * nesta sessao", que vivia so na memoria da tela e sumia no reload.
 *
 * Le `GET /delivery/runs` (6.2): keyset por `(dispatchedAt, id)`, pagina de
 * 30, cursor assinado pelos filtros. NADA sai na montagem da doca nem no poll
 * do instantaneo: este componente so existe no modo historico do inspetor, e
 * a proxima pagina so e pedida pelo botao (V2-P30, lado da tela).
 *
 * AS PAGINAS SAO `useQuery` ENCADEADOS, e nao `useInfiniteQuery`, por bytes
 * medidos: o `useInfiniteQuery` num chunk sob demanda fazia o Rolldown tirar
 * `useBaseQuery` do chunk do TanStack para um chunk proprio no fecho de TODA
 * rota do painel (+1,2 KiB em `/app/delivery`, que encosta no teto de 400
 * KiB). Cada pagina e uma consulta com o cursor na chave; a seguinte so monta
 * depois do toque em "Carregar mais", e trocar um filtro remonta a cadeia.
 *
 * Filtros: estado do acerto (Pendentes / Encerradas / Todas, com o selo das
 * pendentes do servidor), entregador, busca por codigo (corrida, recibo ou
 * parada, com atraso de digitacao) e periodo (hoje / 7 dias / tudo, em dias
 * da filial). Tocar numa corrida abre o recibo dela no mesmo painel.
 */
const RUN_HISTORY_PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;
const STATES: readonly RunHistoryState[] = ["PENDING", "CLOSED", "ALL"];
type Period = "today" | "week" | "all";
const PERIODS: readonly Period[] = ["today", "week", "all"];
const PERIOD_KEY: Record<Period, string> = {
  today: "runReceipt.history.periodToday",
  week: "runReceipt.history.periodWeek",
  all: "runReceipt.history.periodAll",
};

function periodRange(period: Period): Pick<RunHistoryQuery, "from" | "to"> {
  if (period === "all") return {};
  const today = currentBranchDateKey();
  return {
    from: period === "today" ? today : addCalendarDays(today, -6),
    to: today,
  };
}

type PageProps = {
  token: string;
  source: RunReceiptSource;
  filters: RunHistoryQuery;
  selectedRunId: string | null;
  onPick: (picked: RunHistoryPick) => void;
};

/** A corrida escolhida: o recibo abre por `runId`; o nome vai para o titulo. */
export type RunHistoryPick = {
  runId: string;
  receiptId: string | null;
  courierName: string;
};

/** A leitura de UMA pagina: o cursor faz parte da chave. */
function useHistoryPage(
  { token, source, filters }: Pick<PageProps, "token" | "source" | "filters">,
  cursor: string | null,
) {
  return useQuery({
    queryKey: ["delivery-run-history", source, filters, cursor],
    queryFn: ({ signal }) =>
      fetchRunHistory(
        token,
        source,
        {
          ...filters,
          limit: RUN_HISTORY_PAGE_SIZE,
          ...(cursor ? { cursor } : {}),
        },
        signal,
      ),
    staleTime: 30_000,
  });
}

export function RunHistoryList({
  token,
  source = "delivery",
  couriers,
  selectedRunId = null,
  onPick,
}: {
  token: string;
  source?: RunReceiptSource;
  couriers: ReadonlyArray<{ id: string; name: string }>;
  selectedRunId?: string | null;
  onPick: (picked: RunHistoryPick) => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<RunHistoryState>("ALL");
  const [courierId, setCourierId] = useState("");
  const [period, setPeriod] = useState<Period>("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const next = sanitizeRunSearch(typed);
    if (next === search) return;
    const timer = window.setTimeout(() => setSearch(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search, typed]);

  const filters = useMemo<RunHistoryQuery>(
    () => ({
      state,
      ...(courierId ? { courierId } : {}),
      ...periodRange(period),
      ...(search ? { q: search } : {}),
    }),
    [courierId, period, search, state],
  );
  const page: PageProps = { token, source, filters, selectedRunId, onPick };
  // A primeira pagina, lida AQUI tambem (a mesma chave: uma requisicao so),
  // da o estado da lista e o selo das pendentes.
  const first = useHistoryPage(page, null);
  const pendingCount = first.data?.pendingCount ?? null;

  return (
    <section className="rr-history" aria-label={t("runReceipt.history.title")}>
      <div className="rr-filters">
        <div
          className="rr-chips"
          role="group"
          aria-label={t("runReceipt.history.filterAria")}
        >
          {STATES.map((value) => (
            <button
              key={value}
              type="button"
              className="rr-chip"
              aria-pressed={state === value}
              onClick={() => setState(value)}
            >
              {t(`runReceipt.history.filter.${value}`)}
              {value === "PENDING" && pendingCount !== null && pendingCount > 0 && (
                <>
                  {" "}
                  <b data-pending-count="">{pendingCount}</b>
                </>
              )}
            </button>
          ))}
        </div>
        <label className="rr-field">
          <span>{t("runReceipt.history.courier")}</span>
          <select
            value={courierId}
            onChange={(event) => setCourierId(event.target.value)}
          >
            <option value="">{t("runReceipt.history.allCouriers")}</option>
            {couriers.map((courier) => (
              <option key={courier.id} value={courier.id}>
                {courier.name}
              </option>
            ))}
          </select>
        </label>
        <label className="rr-field">
          <span>{t("runReceipt.history.search")}</span>
          <input
            type="search"
            value={typed}
            maxLength={40}
            placeholder={t("runReceipt.history.searchPlaceholder")}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <div
          className="rr-chips"
          role="group"
          aria-label={t("runReceipt.history.period")}
        >
          {PERIODS.map((value) => (
            <button
              key={value}
              type="button"
              className="rr-chip"
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
            >
              {t(PERIOD_KEY[value])}
            </button>
          ))}
        </div>
      </div>

      {first.isPending ? (
        <p className="rr-status" role="status">
          {t("runReceipt.history.loading")}
        </p>
      ) : first.isError && !first.data ? (
        <div className="rr-status" role="alert">
          <p>{t("runReceipt.history.error")}</p>
          <button
            type="button"
            className="rr-btn"
            onClick={() => void first.refetch()}
          >
            {t("runReceipt.retry")}
          </button>
        </div>
      ) : first.data?.items.length === 0 ? (
        <p className="rr-status">{t("runReceipt.history.empty")}</p>
      ) : (
        <ul
          key={JSON.stringify(filters)}
          className="rr-list"
          aria-label={t("runReceipt.history.listAria")}
        >
          <HistoryPage {...page} cursor={null} />
        </ul>
      )}
    </section>
  );
}

/**
 * UMA PAGINA e, no fim dela, a seguinte (so depois do toque). A cadeia
 * inteira remonta quando o filtro muda (`key` da lista).
 */
function HistoryPage(props: PageProps & { cursor: string | null }) {
  const { t } = useTranslation();
  const query = useHistoryPage(props, props.cursor);
  const [more, setMore] = useState(false);
  const data = query.data;
  return (
    <>
      {data?.items.map((item) => {
        const row = historyRowOf(item);
        return (
          <li key={item.runId}>
            <RunHistoryRow
              row={row}
              selected={item.runId === props.selectedRunId}
              onOpen={() =>
                props.onPick({
                  runId: row.runId,
                  receiptId: row.receiptId,
                  courierName: row.courierName,
                })
              }
            />
          </li>
        );
      })}
      {query.isError && (
        <li className="rr-status" role="alert">
          {t("runReceipt.history.error")}
        </li>
      )}
      {data?.hasMore &&
        data.nextCursor &&
        (more ? (
          <HistoryPage {...props} cursor={data.nextCursor} />
        ) : (
          <li className="rr-more">
            <button
              type="button"
              className="rr-btn"
              onClick={() => setMore(true)}
            >
              {t("runReceipt.history.more")}
            </button>
          </li>
        ))}
      {query.isPending && props.cursor && (
        <li className="rr-status" role="status">
          {t("runReceipt.history.loadingMore")}
        </li>
      )}
    </>
  );
}
