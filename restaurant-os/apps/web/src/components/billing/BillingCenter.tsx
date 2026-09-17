import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../features/commerce/commerce-v2.css";
/*
 * Folha propria da Conta, importada DEPOIS da folha compartilhada: assim os
 * empates de especificidade caem para o lado da tela nova. `commerce-v2.css`
 * serve Pedidos, Caixa e Conta ao mesmo tempo, entao regra escrita la viaja
 * para tres telas — e esta viaja so no pedaco preguicoso desta.
 */
import "./billing-v2.css";
import {
  CircleCheck,
  Landmark,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Bill, PaymentMethod, RestaurantTable } from "../../lib/api";
import { api, type BillsQuery } from "../../lib/api";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { emberPointerDown } from "../../ui/press-ember";
import { BillDetailPanel } from "./BillDetailPanel";
import { BillingHero } from "./BillingHero";
import { BillingToolbar } from "./BillingToolbar";
import { BillsList } from "./BillsList";
import { BILL_BANDS, buildBillQueue } from "./bill-queue";
import type { BillingFilters } from "./billing.types";
import { getBillErrorMessage, getBillingPeriodRange } from "./billing.utils";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";

/*
 * ENTRADA E SAIDA DA FILA, SEM LINHA FANTASMA — copia de `TablesSection.tsx`.
 *
 * Trocar de filtro troca a lista inteira. Segurar as linhas que sairam no DOM
 * para anima-las seria o caminho obvio e o errado: numa tela de dinheiro, uma
 * linha que ainda esta la por 150 ms e uma linha que o operador pode tocar
 * por engano. `startViewTransition` resolve pelo outro lado — quem guarda o
 * quadro antigo e o compositor do navegador, e o DOM ja esta limpo quando a
 * animacao corre.
 *
 * A DIFERENCA PARA MESAS: la o filtro e local e a lista muda no mesmo
 * `setState`. Aqui o filtro vai ao SERVIDOR (`listQueryParams`), e a lista so
 * muda quando a pagina nova chega — envolver o `setFilters` animaria dois
 * quadros iguais. Por isso a transicao envolve a CHEGADA da pagina pedida
 * (ver o efeito sobre `queueSource`), e nunca a reconsulta periodica: uma
 * animacao a cada 5 s seria ruido, nao informacao.
 *
 * O nome de transicao so existe durante a troca (`data-vt` no fluxo), pela
 * mesma razao de Mesas: `view-transition-name` e persistente e a troca de
 * tema (`theme-transition.css`) fatiaria a lista em dezenas de grupos.
 */
const QUEUE_TRANSITION_ATTR = "data-vt";

/**
 * A fila "ainda nao chegou" e diferente da fila vazia. A referencia fixa
 * deixa a lista no esqueleto ate a primeira pagina entrar em `queueSource`;
 * sem ela, o quadro entre a chegada da pagina e o efeito que a exibe mostraria
 * "Nenhuma conta encontrada" por um instante.
 */
const QUEUE_NOT_YET: Bill[] = [];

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
  if (!doc?.startViewTransition || reduced || !stream) {
    update();
    return;
  }
  stream.setAttribute(QUEUE_TRANSITION_ATTR, "on");
  const clear = () => stream.removeAttribute(QUEUE_TRANSITION_ATTR);
  try {
    /*
     * `flushSync` NAO E ENFEITE AQUI: `startViewTransition` fotografa o quadro
     * atual, chama a funcao e fotografa de novo no proximo quadro. Um
     * `setState` comum e agendado, o React ainda nao repintou quando a
     * segunda foto e tirada, e a transicao interpola dois quadros iguais.
     * `auth-context.tsx` e `TablesSection.tsx` resolvem do mesmo jeito.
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

const initialFilters: BillingFilters = {
  /*
   * A tela ABRE na fila, nao no historico: a pergunta que a Conta responde e
   * "o que falta entrar". Ate 17/09/2026 ela abria numa janela de `createdAt`
   * de hoje, e por isso a filial do dono via saldo devido no topo com a lista
   * vazia embaixo — o dinheiro estava em contas abertas ha 62 dias.
   */
  scope: "live",
  status: "ALL",
  tableId: "ALL",
  period: "today",
  search: "",
  sort: "recent",
};

export function BillingCenter({
  token,
  tables,
  permissions,
  realtimeActive,
  onOpenTable,
  onRefreshOperation,
  onRemoteStateChange,
}: {
  token: string | null;
  tables: RestaurantTable[];
  permissions: string[];
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onRefreshOperation: () => Promise<void>;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const flags = useOperationalFlags(token);
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /*
   * SUCESSO E FALHA NAO SAO A MESMA COISA, E A TELA PARA DE TRATA-LOS ASSIM.
   *
   * Eram um `string | null` so, num elemento `role="status"` apagado por um
   * `setTimeout` de 6 s. Seis segundos e o tempo de virar a cabeca para o
   * cliente: a frase que dizia POR QUE o pagamento nao entrou sumia sozinha e
   * o operador ficava sem saber se cobrou. Agora a falha carrega tom proprio,
   * chega como `alert` ao leitor de tela e so sai quando alguem a fecha.
   */
  const [note, setNote] = useState<{
    tone: "success" | "failure";
    text: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const deferredSearch = useDeferredValue(filters.search.trim());
  const rootRef = useRef<HTMLElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  /*
   * A pagina que a fila EXIBE, separada da que a consulta acabou de trazer.
   *
   * A separacao existe para a transicao de vista: quando o operador troca de
   * chip, a pagina nova chega depois, e e a chegada dela que precisa ser
   * animada (ver `withQueueTransition`). `pendingTransitionRef` marca "a
   * proxima pagina veio de uma troca do operador"; a reconsulta periodica nao
   * marca nada e entra sem animacao.
   */
  const [queueSource, setQueueSource] = useState<Bill[]>(QUEUE_NOT_YET);
  const pendingTransitionRef = useRef(false);
  const requestQueueTransition = () => {
    pendingTransitionRef.current = true;
  };
  /*
   * A JANELA E DO HISTORICO, E FILTRA A DATA DE FECHAMENTO.
   *
   * `getBillingPeriodRange` devolve `{ from }` no fuso da filial. Na fila nao
   * ha janela nenhuma; no historico ela vira `closedFrom`, porque a pergunta
   * "fechadas hoje" e sobre `closedAt`. Mandar esse mesmo instante como `from`
   * era o que fazia o painel contar como "fechada no periodo" a conta que so
   * tinha sido ABERTA no periodo.
   */
  const periodRange = useMemo(
    () => getBillingPeriodRange(filters.period),
    [filters.period],
  );
  const canView = permissions.includes("bill.view");
  const canViewCash = permissions.includes("cash_register.view");
  const billingPermissions = {
    canRequestPayment: permissions.includes("bill.request_payment"),
    canRegisterPayment: permissions.includes("bill.payment.register"),
    canSplit: permissions.includes("bill.payment.register"),
    canApplyDiscount: permissions.includes("bill.discount.apply"),
    canApplyCourtesy: permissions.includes("bill.courtesy.apply"),
    canReversePayment: permissions.includes("bill.payment.reverse"),
    canCloseBill: permissions.includes("bill.close"),
    canCloseSession: permissions.includes("table.session.close"),
    /*
     * A SAIDA DA CONTA ESQUECIDA DE BALCAO E CANCELAR O PEDIDO.
     *
     * `PATCH /bills/:id/close` exige `PAID` (bills.service.ts, `close`) e o
     * `force` do DTO so vai para a auditoria — nao existe "fechar sem
     * receber". O que existe e `PATCH /orders/:id/cancel`
     * (orders.controller.ts, `@RequirePermissions('order.item.cancel')` logo
     * antes de `@Patch(':id/cancel')`): para a conta DIRETA sem pagamento ele
     * cancela a conta junto, e recusa quando algo ja entrou em preparo. E a
     * unica rota honesta para a venda de balcao que ninguem pagou e ninguem
     * preparou; o painel a oferece so a conta esquecida.
     *
     * A CHAVE E A DA ROTA, NAO UMA PARECIDA. Ate 17/09/2026 isto lia
     * `order.cancel`, que nao existe em `rbac-catalog.ts` — entao o botao
     * nascia desabilitado para todo usuario real, com a dica "sem permissao".
     * `order.item.cancel` e a mesma chave que `TableOperationModal` e
     * `WaiterOrder` checam para esta rota, e o contrato da tela le o
     * controlador para reprovar se a rota trocar de permissao.
     */
    canCancelOrder: permissions.includes("order.item.cancel"),
  };

  const listQueryParams = useMemo<BillsQuery>(
    () => ({
      scope: filters.scope,
      /*
       * So `closedFrom`. `periodRangeFrom` devolve apenas o inicio da janela,
       * e para "fechadas hoje" isso basta: nao existe fechamento no futuro.
       * Um `closedTo` inventado aqui recortaria contas fechadas ha instantes.
       */
      ...(filters.scope === "closed" ? { closedFrom: periodRange.from } : {}),
      status: filters.status === "ALL" ? undefined : filters.status,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      sort: filters.sort,
      page,
      limit: 30,
    }),
    [deferredSearch, filters, page, periodRange],
  );

  const listQuery = useQuery({
    queryKey: ["bills", "center", listQueryParams],
    queryFn: () => api.bills(token as string, listQueryParams),
    enabled: Boolean(token && canView),
    // Cadencia garantida < staleAfterMs (60s): retaguarda W/2 mesmo com
    // realtime — silencio de eventos nao pode congelar a tela em stale.
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  /*
   * O NUMERO DO TOPO E OS CONTADORES SAO A MESMA FONTE, E ELA E O SERVIDOR.
   *
   * Aqui existia `metricsQuery`: uma segunda busca de ATE 200 contas do
   * periodo, com toda a arvore de `billInclude()` (itens, produtos,
   * modificadores, pagamentos, estornos, divisoes, cobrancas, sessao, mesa,
   * cliente, eventos, pedidos e comandas), repetida a cada 5 s, para calcular
   * cinco contagens. Ela morreu por dois motivos, e o segundo e o grave:
   *
   *   1. peso — a tela puxava 230 contas completas por ciclo para mostrar seis
   *      numeros; agora puxa 30, as da pagina;
   *   2. verdade — as contagens eram da LISTA do periodo, entao "Abertas: 3"
   *      convivia com um saldo de filial inteira e os dois nunca fechavam.
   *      `/bills/outstanding` ja devolve `counts` sem janela e sem pagina.
   *
   * Fica fora de `billingSignals` de proposito — se esta leitura falhar, a
   * tela continua conhecida e o topo diz que o saldo nao veio.
   */
  const outstandingQuery = useQuery({
    queryKey: ["bills", "outstanding"],
    queryFn: () => api.billsOutstanding(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const detailQuery = useQuery({
    queryKey: ["bills", "detail", selectedBillId],
    queryFn: () => api.bill(token as string, selectedBillId as string),
    enabled: Boolean(token && canView && selectedBillId),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const currentCashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const bills = listQuery.data?.data;
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));
  const billsUpdatedAt = listQuery.dataUpdatedAt;
  const billsArePlaceholder = listQuery.isPlaceholderData;

  /*
   * A pagina nova entra na fila DENTRO da transicao quando veio de uma troca
   * do operador, e direto quando veio da reconsulta. O `flushSync` de
   * `withQueueTransition` roda aqui num efeito, nunca na renderizacao — e o
   * mesmo lugar em que `TablesSection` o chama a partir de um clique.
   *
   * Enquanto a consulta nova ainda mostra a pagina ANTERIOR como espera
   * (`placeholderData`), nada acontece: a marca da troca fica armada para a
   * pagina que vai chegar. E `dataUpdatedAt` entra nas dependencias porque a
   * consulta pode devolver uma pagina estruturalmente igual (mesma
   * referencia): a marca precisa ser desarmada mesmo assim, senao a proxima
   * reconsulta periodica seria animada como se fosse uma troca.
   */
  useEffect(() => {
    if (!bills || billsArePlaceholder) return;
    const pending = pendingTransitionRef.current;
    pendingTransitionRef.current = false;
    if (pending) {
      withQueueTransition(streamRef.current, () => setQueueSource(bills));
      return;
    }
    setQueueSource(bills);
  }, [bills, billsUpdatedAt, billsArePlaceholder]);

  /*
   * A fila e montada UMA vez e desce pronta para a lista. `now` entra aqui
   * para o tempo de espera de cada linha ser o do relogio vivo — e o mesmo
   * relogio que ja repintava a tela antes, so que agora ele MUDA A ORDEM: a
   * conta que passa dos 25 minutos sobe.
   */
  const queue = useMemo(
    () => buildBillQueue(queueSource, now),
    [queueSource, now],
  );
  const firstInQueue =
    BILL_BANDS.map((band) => queue[band][0]?.bill.id).find(Boolean) ?? null;
  /**
   * A AUTORIDADE DA CONTA E A LISTA DE CONTAS, E SO ELA.
   *
   * `currentCashQuery` e o endpoint AUXILIAR do caixa, usado apenas para
   * avisar que a gaveta esta fechada; ele saiu deste conjunto em 05/09/2026,
   * quando um 500 em /cash-registers/current derrubava a superficie inteira.
   *
   * `metricsQuery` saiu hoje, pela mesma regra levada ate o fim: ela existia
   * para contar cinco numeros, e estar aqui dentro lhe dava poder de
   * FECHAR A TELA e de derrubar `billingAuthorityKnown` — o gate que bloqueia
   * registrar pagamento. Um contador que fica velho nao pode impedir o
   * operador de receber dinheiro. O contador morreu; a regra fica escrita.
   */
  const billingSignals = [listQuery];
  const billingHasData = listQuery.data !== undefined;
  const billingState = deriveRemoteDataState({
    signals: billingSignals,
    hasData: billingHasData,
    isEmpty: billingHasData && total === 0,
    online,
    staleAfterMs: 60_000,
  });
  const cashNoticeState = deriveRemoteDataState({
    signals: [currentCashQuery],
    hasData: currentCashQuery.dataUpdatedAt > 0,
    isEmpty: false,
    online,
    staleAfterMs: 60_000,
  });
  const detailState = selectedBillId
    ? deriveRemoteDataState({
        signals: [detailQuery],
        hasData: detailQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const billingAuthorityKnown =
    isRemoteAuthorityKnown(billingState) &&
    (!selectedBillId || isRemoteAuthorityKnown(detailState));
  const billingUpdatedAt = oldestRemoteUpdate(billingSignals);

  // O sinal "Dados" do AppShell continua falando pela tela INTEIRA: separar os
  // boundaries nao pode fazer a lista saudavel esconder o caixa quebrado.
  const shellState = aggregateRemoteDataSources([
    { state: billingState, updatedAt: billingUpdatedAt },
    {
      state: cashNoticeState,
      updatedAt: currentCashQuery.dataUpdatedAt,
      enabled: canViewCash,
    },
  ]) ?? { state: billingState, updatedAt: billingUpdatedAt };
  const shellRemoteState = shellState.state;
  const shellUpdatedAt = shellState.updatedAt;

  useEffect(() => {
    onRemoteStateChange?.(shellRemoteState, shellUpdatedAt);
  }, [shellRemoteState, shellUpdatedAt, onRemoteStateChange]);

  /*
   * A CONTA SELECIONADA NAO MUDA SOZINHA.
   *
   * O efeito antigo tinha uma segunda metade: se a conta escolhida sumisse da
   * pagina, ele chamava `setSelectedBillId(bills[0].id)`. A lista se reconsulta
   * a cada 5 s, e basta a conta mudar de estado — o operador acabou de pedir o
   * pagamento — para ela sair do filtro corrente. O painel da direita trocava
   * de conta sozinho, COM O FORMULARIO DE PAGAMENTO ABERTO e o valor ja
   * digitado, entre o olhar do operador e o toque em "Registrar".
   *
   * Agora a escolha e do dedo, nunca do relogio: a tela so escolhe quando nao
   * ha nada escolhido. Se a conta escolhida sair da pagina, o detalhe continua
   * sendo o dela (a consulta de detalhe e por id e nao depende da lista) e a
   * linha apenas deixa de aparecer realcada.
   */
  useEffect(() => {
    if (selectedBillId || detailClosed || !firstInQueue) return;
    setSelectedBillId(firstInQueue);
  }, [detailClosed, firstInQueue, selectedBillId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  /*
   * A ALTURA QUE SOBRA E MEDIDA, NAO CHUTADA — copia de `OrdersCenter.tsx`.
   *
   * O dono mandou a captura: "contas ta infinito ali". Trinta linhas faziam a
   * PAGINA crescer 2.300 px, e o topo (quanto falta entrar) e o painel de
   * detalhe rolavam junto e sumiam. A area de trabalho passa a ocupar o que
   * resta da janela abaixo do topo, e a lista rola por dentro.
   *
   * "O que resta" depende do que o shell poe acima (topbar de 64 ou 78 px,
   * faixa de dados, aviso de caixa fechado) e isso muda em tempo de execucao.
   * Entregas provou que uma constante nao fecha (`operations-v2.css`, a nota
   * sobre `calc(100dvh - 7.4rem)`); a secao `billing` nao esta na corrente
   * flex do shell (que e de kitchen/bar/floor/tables/delivery e nao e desta
   * tela), entao a medida vem do proprio no. `--bil-workspace-top` e a
   * distancia da area de trabalho ao topo da janela; `--bil-content-bottom` e
   * o respiro que `.app-content` ja reserva embaixo.
   */
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const workspace = root.querySelector<HTMLElement>(".bil-workspace");
        if (!workspace) return;
        const top = Math.max(
          0,
          Math.ceil(workspace.getBoundingClientRect().top + window.scrollY),
        );
        root.style.setProperty("--bil-workspace-top", `${top}px`);
        const content = root.closest(".app-content");
        const bottom = content
          ? Number.parseFloat(window.getComputedStyle(content).paddingBottom) ||
            0
          : 16;
        root.style.setProperty("--bil-content-bottom", `${bottom}px`);
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      cancelAnimationFrame(frame);
    };
  }, [canView]);

  useEffect(() => {
    setPage(1);
    setDetailClosed(false);
  }, [
    filters.scope,
    filters.status,
    filters.tableId,
    filters.period,
    filters.sort,
    deferredSearch,
  ]);

  /*
   * SO O SUCESSO TEM RELOGIO.
   *
   * "Pagamento registrado" pode sair sozinho: o efeito dele esta na tela, na
   * conta que mudou de estado. A FALHA nao — ela e a unica coisa que explica
   * por que o dinheiro nao entrou, e apagar isso depois de seis segundos
   * deixava o operador sem saber se cobrou o cliente ou nao.
   */
  useEffect(() => {
    if (note?.tone !== "success") return;
    const timer = window.setTimeout(() => setNote(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [note]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      onRefreshOperation(),
    ]);
  }

  async function runAction(
    action: string,
    operation: () => Promise<unknown>,
    successMessage: string,
  ) {
    if (!billingAuthorityKnown) {
      setNote({
        tone: "failure",
        text: t("remoteData.authorityRequired", {
          defaultValue:
            "Atualize os dados antes de executar um comando financeiro.",
        }),
      });
      return false;
    }
    setBusyAction(action);
    setNote(null);

    try {
      await operation();
      await refresh();
      setNote({ tone: "success", text: successMessage });
      return true;
    } catch (error) {
      setNote({ tone: "failure", text: getBillErrorMessage(t, error) });
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--billing billing-access-state">
        <strong>{t("billing.center.restricted")}</strong>
        <span>{t("billing.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section
      className="commerce-v2 commerce-v2--billing billing-center"
      ref={rootRef}
    >
      <header className="billing-center-header">
        <div>
          <span>{t("billing.center.kicker")}</span>
          <h2>{t("billing.center.title")}</h2>
        </div>
        <span
          className={realtimeActive ? "billing-live is-active" : "billing-live"}
        >
          <i />
          {realtimeActive
            ? t("billing.center.liveOn")
            : t("billing.center.liveOff")}
        </span>
      </header>

      <RemoteDataBoundary
        state={billingState}
        updatedAt={billingUpdatedAt}
        surface="billing"
        onRetry={() =>
          Promise.all([listQuery.refetch(), outstandingQuery.refetch()])
        }
      >
        {/* Aviso do caixa: fonte propria. Enquanto nunca respondeu nao afirma
          nada (o painel principal ja mostra o carregamento da tela); quando
          falha, diz que falhou e oferece Retry em vez de sumir em silencio. */}
        {canViewCash && cashNoticeState !== "initial-loading" && (
          <RemoteDataBoundary
            state={cashNoticeState}
            updatedAt={currentCashQuery.dataUpdatedAt}
            surface="billing-cash-notice"
            onRetry={() => currentCashQuery.refetch()}
          >
            {currentCashQuery.dataUpdatedAt > 0 &&
              currentCashQuery.data === null && (
                <div className="billing-cash-warning">
                  <span>
                    <ShieldAlert size={17} />
                  </span>
                  <div>
                    <strong>{t("billing.center.cashClosedTitle")}</strong>
                    <small>{t("billing.center.cashClosedBody")}</small>
                  </div>
                  <Landmark size={18} />
                </div>
              )}
          </RemoteDataBoundary>
        )}

        <BillingToolbar
          filters={filters}
          tables={tables}
          refreshing={listQuery.isFetching}
          onChange={(next) => {
            /*
             * Trocar de recorte e uma decisao do operador, entao AQUI a
             * selecao pode cair: ele pediu outra lista. O que nunca acontece e
             * a selecao mudar por conta do relogio (ver o efeito acima).
             */
            if (next.scope && next.scope !== filters.scope) {
              setSelectedBillId(null);
              setDetailClosed(false);
            }
            requestQueueTransition();
            setFilters((current) => ({ ...current, ...next }));
          }}
          onRefresh={() => void refresh()}
        />

        <BillingHero
          outstanding={outstandingQuery.data ?? null}
          status={filters.status}
          onPickStatus={(status) => {
            requestQueueTransition();
            setFilters((current) => ({ ...current, scope: "live", status }));
          }}
        />

        {/*
          A AREA DE TRABALHO PREENCHE O QUE SOBRA DA JANELA; QUEM ROLA E A
          COLUNA. `.bil-list-scroll` e a regiao de rolagem da lista e o painel
          de detalhe rola sozinho — o topo continua visivel com trinta contas
          na pagina (ver o efeito de medida acima e `billing-v2.css`).
        */}
        <div className="bil-workspace">
          <div className="bil-list-col">
            <div className="bil-list-head">
              <strong>
                {t("billing.center.billsCount", { count: total })}
              </strong>
              <span>
                {t("billing.center.pageOf", { page, total: totalPages })}
              </span>
            </div>

            <div className="bil-list-scroll">
              <BillsList
                queue={queue}
                selectedBillId={selectedBillId}
                loading={listQuery.isLoading || queueSource === QUEUE_NOT_YET}
                streamRef={streamRef}
                onSelect={(billId) => {
                  setSelectedBillId(billId);
                  setDetailClosed(false);
                }}
              />
            </div>

            {totalPages > 1 && (
              <div className="bil-pager">
                <button
                  type="button"
                  className="bil-pager-btn"
                  disabled={page <= 1}
                  onPointerDown={emberPointerDown}
                  onClick={() => {
                    requestQueueTransition();
                    setPage((current) => current - 1);
                  }}
                >
                  {t("billing.center.previous")}
                </button>
                <button
                  type="button"
                  className="bil-pager-btn"
                  disabled={page >= totalPages}
                  onPointerDown={emberPointerDown}
                  onClick={() => {
                    requestQueueTransition();
                    setPage((current) => current + 1);
                  }}
                >
                  {t("billing.center.next")}
                </button>
              </div>
            )}
          </div>

          <RemoteDataBoundary
            state={detailState}
            updatedAt={detailQuery.dataUpdatedAt}
            surface="billing-detail"
            onRetry={selectedBillId ? () => detailQuery.refetch() : undefined}
          >
            <BillDetailPanel
              bill={detailQuery.data ?? null}
              now={now}
              loading={detailQuery.isLoading}
              busyAction={busyAction}
              permissions={{
                canCancelOrder:
                  billingAuthorityKnown && billingPermissions.canCancelOrder,
                canRequestPayment:
                  billingAuthorityKnown && billingPermissions.canRequestPayment,
                canRegisterPayment:
                  billingAuthorityKnown &&
                  billingPermissions.canRegisterPayment,
                canSplit: billingAuthorityKnown && billingPermissions.canSplit,
                canApplyDiscount:
                  billingAuthorityKnown && billingPermissions.canApplyDiscount,
                canReversePayment:
                  billingAuthorityKnown && billingPermissions.canReversePayment,
                canCloseBill:
                  billingAuthorityKnown && billingPermissions.canCloseBill,
                canCloseSession:
                  billingAuthorityKnown && billingPermissions.canCloseSession,
              }}
              allowCourtesy={
                flags.allowCourtesy && billingPermissions.canApplyCourtesy
              }
              onCreateSplit={(input) =>
                runAction(
                  "split-bill",
                  () =>
                    api.splitBill(
                      token as string,
                      selectedBillId as string,
                      input,
                    ),
                  t("billing.center.splitSuccess"),
                )
              }
              onApplyDiscount={(input) =>
                runAction(
                  "apply-discount",
                  () =>
                    api.applyBillDiscount(
                      token as string,
                      selectedBillId as string,
                      input,
                    ),
                  t("billing.center.discountSuccess"),
                )
              }
              onReversePayment={(paymentId, input) =>
                runAction(
                  "reverse-payment",
                  () =>
                    api.reverseBillPayment(
                      token as string,
                      selectedBillId as string,
                      paymentId,
                      input,
                    ),
                  t("billing.center.reversalSuccess"),
                )
              }
              onRequestPayment={() =>
                runAction(
                  "request-payment",
                  () =>
                    api.requestBill(token as string, selectedBillId as string, {
                      note: t("billing.center.requestNote"),
                    }),
                  t("billing.center.requestSuccess"),
                )
              }
              onRegisterPayment={async (payment: {
                method: PaymentMethod;
                amountCents: number;
                note?: string;
                billSplitId?: string;
              }) => {
                let paymentIdempotencyKey: string | null = null;
                const confirmed = await runAction(
                  "register-payment",
                  async () => {
                    const registration = await api.registerBillPayment(
                      token as string,
                      selectedBillId as string,
                      payment,
                    );
                    paymentIdempotencyKey = registration.idempotencyKey;
                    return registration.bill;
                  },
                  t("billing.center.paymentSuccess"),
                );
                if (confirmed && paymentIdempotencyKey) {
                  await api.confirmBillPaymentIntent(
                    selectedBillId as string,
                    payment,
                    paymentIdempotencyKey,
                  );
                }
                return confirmed;
              }}
              onCloseBill={() =>
                runAction(
                  "close-bill",
                  () =>
                    api.closeBill(token as string, selectedBillId as string),
                  detailQuery.data?.tableSessionId
                    ? t("billing.center.closeBillSuccessSession")
                    : t("billing.center.closeBillSuccessSale"),
                )
              }
              onCloseSession={() =>
                runAction(
                  "close-session",
                  () =>
                    api.closeTableSession(
                      token as string,
                      detailQuery.data?.tableSessionId as string,
                      { note: t("billing.center.sessionCloseNote") },
                    ),
                  t("billing.center.closeSessionSuccess"),
                )
              }
              onCancelOrder={(reason) =>
                runAction(
                  "cancel-order",
                  () =>
                    api.cancelOrder(
                      token as string,
                      detailQuery.data?.orderId as string,
                      { reason },
                    ),
                  t("billing.center.cancelOrderSuccess"),
                )
              }
              onOpenTable={onOpenTable}
              onClose={() => {
                setSelectedBillId(null);
                setDetailClosed(true);
              }}
            />
          </RemoteDataBoundary>
        </div>
      </RemoteDataBoundary>

      {note && (
        <div
          className="bil-note"
          data-tone={note.tone}
          role={note.tone === "failure" ? "alert" : "status"}
        >
          {note.tone === "failure" ? (
            <TriangleAlert size={18} aria-hidden="true" />
          ) : (
            <CircleCheck size={18} aria-hidden="true" />
          )}
          <span>{note.text}</span>
          <button
            type="button"
            title={t("billing.center.closeMessage")}
            onClick={() => setNote(null)}
          >
            ×
          </button>
        </div>
      )}
    </section>
  );
}
