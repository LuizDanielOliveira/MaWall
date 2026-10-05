/*
 * A FILA DO SALAO (17/09/2026) — reconstrucao pedida pelo dono.
 *
 * O diretorio anterior era uma grade por area, em ordem de cadastro, com
 * quatro caixinhas de metrica dentro de cada cartao. Em 1920x1080 cabiam
 * QUATRO mesas; as outras nove ficavam abaixo da borda. Para saber qual mesa
 * precisava de atencao era preciso ler todas, e nada na tela dizia ha quanto
 * tempo alguem esperava: o tempo so mudava quando a consulta voltava.
 *
 * Esta tela troca o eixo. Nao e mais "onde fica a mesa" (isso e o Mapa do
 * Salao, outra rota, com planta e 3D): e "quem precisa de voce, e ha quanto
 * tempo". A area vira filtro; a urgencia vira a ordem.
 *
 * Tres decisoes que o codigo abaixo cumpre e o contrato trava:
 *
 * 1. LINHA, NAO CARTAO. Uma linha por mesa, com numero, motivo, espera, conta
 *    e UMA acao. Dez mesas por tela em vez de quatro, e a leitura e vertical.
 * 2. A ORDEM E A REGRA, e ela mora fora do React (`table-urgency.ts`): item
 *    pronto no passe vence conta pedida, que vence chamado do garcom.
 * 3. O TEMPO E VIVO. O relogio continua verificando o tempo a cada segundo;
 *    a fila assina o minuto que ja determina ordem, espera e atraso. "Ha 14
 *    min" vira "ha 15 min" sem renderizar a secao nos segundos intermediarios.
 *
 * O que NAO muda, de proposito: o contrato de montagem. O no raiz continua
 * `.table-directory-page` (o portao de navegador espera por ele e a regra de
 * rolagem de `operations-v2.css` mira nele) e a acao primaria continua sendo
 * `button.is-primary` dentro da linha.
 */
import {
  AlertTriangle,
  Ban,
  ChefHat,
  Clock3,
  PackageCheck,
  ReceiptText,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import { emberPointerDown } from "../../ui/press-ember";
import { formatMoney } from "../../pages/operational-shared";
import {
  TABLE_BANDS,
  type TableBand,
  type TableQueueEntry,
  type TableReason,
  buildTableQueue,
  describeWaited,
} from "./table-urgency";
import { useTableClock } from "./use-table-clock";
import { isLowPowerMode } from "../../design-system/v2/theme";
import "./tables-v2.css";

type DirectoryFilter = "ALL" | "NOW" | "SERVICE" | "FREE" | string;

const BAND_ICON: Record<TableBand, typeof Clock3> = {
  now: AlertTriangle,
  service: ChefHat,
  free: Sparkles,
};

const REASON_ICON: Record<TableReason, typeof Clock3> = {
  ready: PackageCheck,
  payment: ReceiptText,
  service: Users,
  dirty: Sparkles,
  forgotten: AlertTriangle,
  blocked: Ban,
  production: ChefHat,
  seated: Users,
  idle: Clock3,
  free: Sparkles,
};

/*
 * ENTRADA E SAIDA DA FILA, SEM LINHA FANTASMA.
 *
 * Trocar de filtro troca a lista inteira. Segurar as linhas que sairam no DOM
 * para anima-las seria o caminho obvio e o errado: numa tela operacional, uma
 * linha que ainda esta la por 150 ms e uma linha que o garcom pode tocar por
 * engano. `startViewTransition` resolve pelo outro lado — quem guarda o quadro
 * antigo e o compositor do navegador, e o DOM ja esta limpo quando a animacao
 * corre.
 *
 * So a troca de filtro/busca abre transicao. O tique do relogio, nunca: uma
 * animacao por segundo seria ruido, e reordenar sob o dedo faria o botao fugir
 * do toque.
 */
/*
 * O NOME DE TRANSICAO SO EXISTE DURANTE A TROCA.
 *
 * `view-transition-name` e uma propriedade PERSISTENTE: enquanto ela estiver
 * na linha, QUALQUER transicao de vista do documento captura cada linha como
 * um grupo proprio. A troca de tema (`theme-transition.css`, que anima o
 * `root` por 520 ms) passaria a fatiar a lista inteira em dezenas de grupos —
 * caro e visualmente errado, e nada no codigo diria por que.
 *
 * Por isso o nome vive no atributo `data-vt` do fluxo e some assim que a
 * transicao termina. `finished` resolve tambem quando a transicao e abortada,
 * entao a marca nunca fica presa; se o navegador nao devolver a promessa, o
 * `catch`/`finally` limpa do mesmo jeito.
 */
const QUEUE_TRANSITION_ATTR = "data-vt";

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => {
    finished?: Promise<unknown>;
  };
};

function withQueueTransition(stream: HTMLElement | null, update: () => void) {
  const doc = globalThis.document as ViewTransitionDocument | undefined;
  const reduced = globalThis.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (!doc?.startViewTransition || reduced || !stream || isLowPowerMode()) {
    update();
    return;
  }
  stream.setAttribute(QUEUE_TRANSITION_ATTR, "on");
  const clear = () => stream.removeAttribute(QUEUE_TRANSITION_ATTR);
  try {
    /*
     * `flushSync` NAO E ENFEITE AQUI.
     *
     * `startViewTransition` fotografa o quadro atual, chama a funcao e
     * fotografa de novo no proximo quadro. Um `setState` comum e agendado: o
     * React ainda nao repintou quando a segunda foto e tirada, e a transicao
     * interpola dois quadros iguais — a troca de filtro "anima" para nada.
     * `auth-context.tsx` ja resolve isso do mesmo jeito.
     */
    const transition = doc.startViewTransition(() => flushSync(update));
    const finished = transition?.finished;
    if (finished && typeof finished.then === "function") {
      finished.then(clear, clear);
    } else {
      clear();
    }
  } catch {
    clear();
    update();
  }
}

export function TablesSection({
  tables,
  permissions,
  selectedTableId,
  onSelectTable,
  onChangeStatus,
}: {
  tables: RestaurantTable[];
  permissions: string[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
}) {
  const { t } = useTranslation();
  const clock = useTableClock();
  // A fila e seus rotulos ja usam minutos inteiros. Assinar esse valor evita
  // renderizar a secao por segundos sem mudanca; o clock conserva sua cadencia,
  // visibilidade e atualizacao imediata ao reassinar depois da Activity.
  const getMinuteSnapshot = useCallback(
    () => Math.floor(clock.getSnapshot() / 60_000),
    [clock],
  );
  const minuteKey = useSyncExternalStore(
    clock.subscribe,
    getMinuteSnapshot,
    getMinuteSnapshot,
  );
  const [search, setSearch] = useState("");
  const [filter, setFilterState] = useState<DirectoryFilter>("ALL");
  const streamRef = useRef<HTMLDivElement | null>(null);
  const setFilter = (next: DirectoryFilter) =>
    withQueueTransition(streamRef.current, () => setFilterState(next));

  /*
   * A busca passa por `useDeferredValue` porque cada tecla reclassifica a
   * filial inteira. Sem isso, digitar numa filial de 60 mesas engasga o campo.
   */
  const deferredSearch = useDeferredValue(search);
  const normalizedSearch = deferredSearch.trim().toLocaleLowerCase();

  const areas = useMemo(() => {
    const seen = new globalThis.Map<string, number>();
    for (const table of tables) {
      const area = table.floorArea?.name ?? t("overview.tables.mainArea");
      seen.set(area, (seen.get(area) ?? 0) + 1);
    }
    return [...seen.entries()];
  }, [tables, t]);

  /*
   * A FILA INTEIRA E RECLASSIFICADA A CADA MINUTO, NAO A CADA SEGUNDO.
   *
   * O snapshot exposto ao React so muda quando o minuto vira: reordenar a
   * lista sob o dedo do operador a cada segundo faria o botao fugir do toque.
   * Dados novos continuam recalculando a fila imediatamente pelo mesmo memo.
   */
  const queue = useMemo(
    () => buildTableQueue(tables, minuteKey * 60_000),
    [tables, minuteKey],
  );

  const counts = useMemo(
    () => ({
      all: tables.length,
      now: queue.now.length,
      service: queue.service.length,
      free: queue.free.length,
    }),
    [tables.length, queue],
  );

  const matchesFilter = (entry: TableQueueEntry) => {
    if (filter === "ALL") return true;
    if (filter === "NOW") return entry.band === "now";
    if (filter === "SERVICE") return entry.band === "service";
    if (filter === "FREE") return entry.band === "free";
    const area = entry.table.floorArea?.name ?? t("overview.tables.mainArea");
    return area === filter;
  };

  const matchesSearch = (entry: TableQueueEntry) => {
    if (!normalizedSearch) return true;
    const table = entry.table;
    return (
      table.code.toLocaleLowerCase().includes(normalizedSearch) ||
      (table.name ?? "").toLocaleLowerCase().includes(normalizedSearch) ||
      (table.floorArea?.name ?? "")
        .toLocaleLowerCase()
        .includes(normalizedSearch)
    );
  };

  const bands = TABLE_BANDS.map((band) => ({
    band,
    entries: queue[band].filter(
      (entry) => matchesFilter(entry) && matchesSearch(entry),
    ),
  })).filter(({ entries }) => entries.length > 0);

  const visibleCount = bands.reduce(
    (total, { entries }) => total + entries.length,
    0,
  );

  return (
    <div className="page-stack table-directory-page">
      <header className="tbl-bar">
        <label className="tbl-search">
          <Search size={17} aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("overview.tables.searchPlaceholder")}
            aria-label={t("overview.tables.searchPlaceholder")}
          />
        </label>

        <div
          className="tbl-filters"
          role="group"
          aria-label={t("overview.tables.filterAria")}
        >
          <FilterChip
            active={filter === "NOW"}
            tone="now"
            count={counts.now}
            label={t("overview.tables.bands.now")}
            onClick={() => setFilter(filter === "NOW" ? "ALL" : "NOW")}
          />
          <FilterChip
            active={filter === "SERVICE"}
            count={counts.service}
            label={t("overview.tables.bands.service")}
            onClick={() => setFilter(filter === "SERVICE" ? "ALL" : "SERVICE")}
          />
          <FilterChip
            active={filter === "FREE"}
            count={counts.free}
            label={t("overview.tables.bands.free")}
            onClick={() => setFilter(filter === "FREE" ? "ALL" : "FREE")}
          />
          <span className="tbl-filter-split" aria-hidden="true" />
          {areas.map(([area, total]) => (
            <FilterChip
              key={area}
              active={filter === area}
              count={total}
              label={area}
              onClick={() => setFilter(filter === area ? "ALL" : area)}
            />
          ))}
        </div>

        <span className="tbl-count">
          {t("overview.tables.count", { count: visibleCount })}
        </span>
      </header>

      {bands.length === 0 ? (
        <p className="tbl-empty">{t("overview.tables.emptyFilter")}</p>
      ) : (
        <div className="tbl-stream" ref={streamRef}>
          {bands.map(({ band, entries }) => {
            const BandIcon = BAND_ICON[band];
            return (
              <section key={band} className="tbl-band" data-band={band}>
                <h3 className="tbl-band-head">
                  <BandIcon size={15} aria-hidden="true" />
                  <span>{t(`overview.tables.bands.${band}`)}</span>
                  <i aria-hidden="true" />
                  <b>{entries.length}</b>
                </h3>
                <ul className="tbl-rows ros-cascade">
                  {entries.map((entry) => (
                    <TableRow
                      key={entry.table.id}
                      entry={entry}
                      selected={entry.table.id === selectedTableId}
                      permissions={permissions}
                      t={t}
                      onSelectTable={onSelectTable}
                      onChangeStatus={onChangeStatus}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FilterChip({
  active,
  count,
  label,
  tone,
  onClick,
}: {
  active: boolean;
  count: number;
  label: string;
  tone?: "now";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="tbl-chip"
      data-tone={tone}
      aria-pressed={active}
      onPointerDown={emberPointerDown}
      onClick={onClick}
    >
      {label}
      <b>{count}</b>
    </button>
  );
}

function TableRow({
  entry,
  selected,
  permissions,
  t,
  onSelectTable,
  onChangeStatus,
}: {
  entry: TableQueueEntry;
  selected: boolean;
  permissions: string[];
  t: TFunction;
  onSelectTable: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
}) {
  const { table, reason, band } = entry;
  const ReasonIcon = REASON_ICON[reason];
  const area = table.floorArea?.name ?? t("overview.tables.mainArea");
  const canDeliverReady = canDeliverReadyItems(entry, permissions);
  const secondary = secondaryAction(entry);

  return (
    <li
      className="tbl-row"
      /*
       * A identidade que o navegador usa para saber que ESTA linha e a mesma
       * antes e depois da troca — e por isso desliza ate a posicao nova em vez
       * de desaparecer e reaparecer. `view-transition-name` nao aceita valor
       * comecando por digito, entao o codigo da mesa vai prefixado.
       */
      style={{ "--tbl-vt": `mesa-${table.id}` } as CSSProperties}
      data-band={band}
      data-reason={reason}
      data-late={entry.late ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
    >
      {/*
       * O numero da mesa NAO e decoracao: e a identidade da linha. Ele fica
       * legivel para o leitor de tela, que entao anuncia "01, item pronto no
       * passe, Salao Principal" — na mesma ordem em que o olho le.
       */}
      <span className="tbl-code">{table.code}</span>

      <span className="tbl-what">
        <strong>
          <ReasonIcon size={13} aria-hidden="true" />
          {t(`overview.tables.reason.${reason}`)}
        </strong>
        <small>{rowDetail(entry, area, t)}</small>
      </span>

      <span className="tbl-wait" data-late={entry.late ? "true" : undefined}>
        {band === "free" ? "—" : waitedLabel(entry.waitedMinutes, t)}
      </span>

      <span className="tbl-money">
        {entry.hasSession ? formatMoney(entry.billCents) : "—"}
      </span>

      <span className="tbl-actions">
        {secondary ? (
          <button
            type="button"
            className="tbl-act"
            aria-label={`${t(secondary.labelKey)} — ${t("overview.common.tableFallback", { code: table.code })}`}
            onPointerDown={emberPointerDown}
            onClick={() => void onChangeStatus(table, secondary.status)}
          >
            {t(secondary.labelKey)}
          </button>
        ) : null}
        <button
          type="button"
          className="tbl-act is-primary"
          aria-label={`${t(primaryActionKey(entry, canDeliverReady))} — ${t("overview.common.tableFallback", { code: table.code })}`}
          onPointerDown={emberPointerDown}
          onClick={() => onSelectTable(table.id)}
        >
          {t(primaryActionKey(entry, canDeliverReady))}
        </button>
      </span>
    </li>
  );
}

/**
 * O TEMPO E CALCULADO FORA E TRADUZIDO AQUI.
 *
 * `describeWaited` devolve a PARTE ("dois dias", "uma hora e meia") sem
 * escolher palavra nenhuma; a frase sai do catalogo. Sem esta separacao a
 * mesma linha diria "62 dias" nos dois idiomas, porque o modulo puro nao tem
 * como chamar `t`.
 */
function waitedLabel(minutes: number, t: TFunction) {
  const parts = describeWaited(minutes);
  return t(`overview.tables.waited.${parts.unit}`, parts);
}

function rowDetail(entry: TableQueueEntry, area: string, t: TFunction) {
  const parts = [area];
  if (entry.hasSession && entry.partySize > 0) {
    parts.push(t("overview.tables.meta.people", { count: entry.partySize }));
  } else if (!entry.hasSession) {
    parts.push(
      t("overview.tables.meta.seats", { count: entry.table.capacity }),
    );
  }
  if (entry.tickets.ready > 0) {
    parts.push(t("overview.tables.ready", { count: entry.tickets.ready }));
  } else if (entry.tickets.preparing > 0) {
    parts.push(t("overview.tables.inPrep", { count: entry.tickets.preparing }));
  } else if (entry.orderCount > 0) {
    parts.push(t("overview.tables.meta.orders", { count: entry.orderCount }));
  }
  return parts.join(" · ");
}

/**
 * A acao secundaria e a unica mutacao que esta tela faz por conta propria
 * (`onChangeStatus`). Tudo o mais — abrir, pedir, receber, encerrar sessao —
 * mora na tela de operacao de mesa, que tem as regras e as confirmacoes.
 */
function secondaryAction(entry: TableQueueEntry) {
  if (entry.table.status === "DIRTY") {
    return {
      status: "AVAILABLE" as TableStatus,
      labelKey: "overview.tables.markClean",
    };
  }
  if (entry.table.status === "BLOCKED") {
    return {
      status: "AVAILABLE" as TableStatus,
      labelKey: "overview.tables.release",
    };
  }
  return null;
}

function primaryActionKey(entry: TableQueueEntry, canDeliverReady: boolean) {
  if (entry.tickets.ready > 0 && canDeliverReady) {
    return "overview.tables.action.deliverItems";
  }
  if (entry.reason === "payment") return "overview.tables.action.receive";
  if (entry.reason === "forgotten") return "overview.tables.action.resolve";
  if (entry.reason === "blocked") return "overview.tables.action.viewBlock";
  if (entry.reason === "dirty") return "overview.tables.action.viewCleaning";
  return entry.hasSession
    ? "overview.tables.action.serve"
    : "overview.tables.action.openTable";
}

function canDeliverReadyItems(entry: TableQueueEntry, permissions: string[]) {
  const readyTickets = (entry.table.sessions?.[0]?.orders ?? [])
    .flatMap((order) => order.kitchenTickets ?? [])
    .filter((ticket) => ticket.status === "READY");

  return (
    readyTickets.length > 0 &&
    readyTickets.every((ticket) =>
      ticket.kitchenStation?.type === "BAR"
        ? permissions.includes("bar.item.ready")
        : permissions.includes("kitchen.item.ready"),
    )
  );
}
