import { DialogPresence } from "../../ui/dialog-presence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatDateTime as fmtDateTime,
  formatTime as fmtTime,
} from "../../ui/formatters";
import {
  ArrowLeft,
  ArrowRightLeft,
  Ban,
  BellOff,
  ChefHat,
  CheckCircle2,
  ChevronRight,
  Lock,
  MoreHorizontal,
  Minus,
  Plus,
  ReceiptText,
  RotateCcw,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import {
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  ApiError,
  type Bill,
  type Customer,
  type RestaurantTable,
  type TableSession,
  type TableStatus,
} from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { paymentMethodLabel } from "../../ui/status";
import { waiterReceiptBalance } from "../waiter-receipts";
import {
  executeOfflineMutation,
  OFFLINE_QUEUE_NETWORK_MODE,
  offlineQueueScopeFor,
  useOfflineQueue,
} from "../offline-queue";
import {
  billRemainingCents,
  hasWaiterConsumption,
  elapsedLabel,
  money,
  openSessionOf,
  resolveWaiterTable,
  resolveWaiterNeeds,
  tableStatusInfo,
  tableHasPendingProduction,
  waiterActionDenialReason,
  waiterOperationalTable,
  useBillBySession,
  useSessionDetail,
  useWaiterClock,
  useWaiterTables,
} from "../waiter-data";
import { useWaiterDemo } from "../waiter-demo-data";

const PAYMENT_STATUSES = new Set([
  "PAYMENT_REQUESTED",
  "PARTIALLY_PAID",
  "PAID",
]);

type TimelineSession = {
  openedAt: string;
  closedAt?: string | null;
  events?: TableSession["events"];
};

type VisibleOrderItem = {
  id: string;
  quantity: number;
  status?: string;
  unitPriceCents?: number;
  totalCents?: number;
  notes?: string | null;
  product?: {
    name: string;
  } | null;
  modifiers?: Array<{
    id?: string;
    nameSnapshot: string;
    groupNameSnapshot?: string;
    quantity?: number;
  }>;
};

type VisibleOrder = {
  id: string;
  status: string;
  createdAt: string;
  items?: VisibleOrderItem[];
};

/**
 * Recusa que a PROPRIA tela formula, ja na lingua do garcom ("a conta ainda tem
 * valor em aberto", "envie ou cancele o rascunho"). `mutationError` mostra a
 * frase dela como mostra a de um `ApiError`; um `Error` qualquer (rede, bug)
 * continua caindo na frase generica da acao. Ate aqui as recusas locais eram
 * `Error` e sumiam atras de "Nao foi possivel finalizar a mesa".
 */
class WaiterRefusal extends Error {}

export function WaiterTableDetail() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const now = useWaiterClock();
  const { demoMode } = useWaiterDemo();
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const queryClient = useQueryClient();
  const { blockBillRequestWithPendingProduction } = useOperationalFlags(token);
  const {
    data: tables,
    isLoading: tablesLoading,
    dataUpdatedAt: tablesUpdatedAt,
  } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail, dataUpdatedAt: detailUpdatedAt } = useSessionDetail(
    tableSession?.id,
  );
  const { data: sessionBill, dataUpdatedAt: billUpdatedAt } = useBillBySession(
    tableSession?.id,
  );
  const operationalTable = table
    ? waiterOperationalTable({
        table,
        tablesUpdatedAt,
        detail,
        detailUpdatedAt,
        bill: sessionBill,
        billUpdatedAt,
      })
    : null;
  const session = operationalTable ? openSessionOf(operationalTable) : null;
  const bill = (session?.bill ?? null) as Bill | null;
  const orders = session?.orders ?? [];
  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const draftOrder =
    activeOrders.find((order) => order.status === "DRAFT") ?? null;
  const cancelDraftQueued = Boolean(
    draftOrder &&
    offline.pending.some(
      (entry) =>
        entry.spec.method === "PATCH" &&
        entry.spec.path === `/orders/${draftOrder.id}/cancel`,
    ),
  );
  const [partySize, setPartySize] = useState(2);
  const [customerSearch, setCustomerSearch] = useState("");
  const deferredCustomerSearch = useDeferredValue(customerSearch.trim());
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState("");
  /**
   * Erro da transferencia, e SO dela.
   *
   * O `error` da pagina e escrito por nove mutacoes. Passar ele para dentro da
   * folha faria a folha nascer exibindo um erro herdado de outra acao ("nao foi
   * possivel entregar") como se fosse falha da transferencia — trocaria um erro
   * invisivel por um erro MENTIROSO. Estado proprio, limpo ao abrir, ao fechar
   * e ao trocar a mesa de destino.
   */
  const [transferError, setTransferError] = useState<string | null>(null);
  const canViewCustomers = Boolean(user?.permissions.includes("customer.view"));
  const {
    data: customerResults = [],
    isFetching: customerSearching,
    isError: customerSearchFailed,
  } = useQuery({
    queryKey: ["waiter-customers", deferredCustomerSearch],
    queryFn: () =>
      api.customers(token ?? "", {
        search: deferredCustomerSearch,
        limit: 6,
      }),
    enabled: Boolean(
      token &&
      canViewCustomers &&
      table?.status === "AVAILABLE" &&
      !tableSession &&
      deferredCustomerSearch.length >= 2,
    ),
    staleTime: 30_000,
  });

  const total = bill?.totalCents ?? 0;
  const paid = bill?.paidCents ?? 0;
  const remaining = billRemainingCents(bill);
  const hasConsumption = total > 0 || hasWaiterConsumption(bill, activeOrders);
  const emptyConsumptionConfirmed =
    (!bill || Array.isArray(bill.items)) &&
    activeOrders.every((order) => Array.isArray(order.items)) &&
    !hasConsumption;
  const pendingProduction = operationalTable
    ? tableHasPendingProduction(operationalTable)
    : false;
  const readyItems = activeOrders.reduce(
    (sum, order) =>
      sum +
      (order.items ?? [])
        .filter((item) => item.status === "READY")
        .reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  );
  const isPaymentFlow = bill ? PAYMENT_STATUSES.has(bill.status) : false;
  const canRequestPayment = Boolean(
    bill && hasConsumption && bill.status === "OPEN" && !draftOrder,
  );
  const canReviewBill = Boolean(
    bill &&
    (bill.status === "PAYMENT_REQUESTED" ||
      bill.status === "PARTIALLY_PAID" ||
      bill.status === "PAID"),
  );
  const canResumeBill = Boolean(
    bill &&
    bill.status !== "OPEN" &&
    bill.status !== "CLOSED" &&
    bill.status !== "CANCELLED",
  );
  // O servidor omite a conta de quem nao tem `bill.view`. O ramo `!bill` de
  // `canFinish` significa "esta mesa nao tem conta"; para este usuario ele
  // passaria a significar "eu nao posso ver a conta", e a tela concluiria "pode
  // finalizar" numa mesa em aberto. Sem permissao de ver dinheiro, nao ha como
  // afirmar nada sobre dinheiro.
  const canViewBill = Boolean(user?.permissions.includes("bill.view"));
  const canFinish =
    Boolean(session) &&
    !draftOrder &&
    canViewBill &&
    (bill?.status === "CLOSED" || emptyConsumptionConfirmed);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({
      queryKey: ["table-session-detail", session?.id],
    });
    void queryClient.invalidateQueries({
      queryKey: ["bill", "session", session?.id],
    });
    void queryClient.invalidateQueries({ queryKey: ["bills"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
  };

  const mutationError = (fallback: string) => (err: unknown) => {
    haptic("error");
    setNotice(null);
    setError(
      err instanceof ApiError || err instanceof WaiterRefusal
        ? err.message
        : fallback,
    );
  };

  const openSession = useMutation({
    mutationFn: () => {
      if (demoMode) {
        throw new WaiterRefusal(t("waiter.demo.readOnly"));
      }
      return api.openTableSession(token ?? "", {
        tableId: tableId as string,
        partySize,
        customerId: selectedCustomer?.id ?? null,
      });
    },
    /**
     * O primeiro quadro depois de abrir a mesa ja e VERDADE.
     *
     * A navegacao acontecia antes de a lista de mesas voltar do servidor, entao
     * a tela de pedido lia o cache antigo (mesa AVAILABLE, sem sessao) e dizia
     * "Abra a mesa antes de lancar pedidos" — o oposto do que o garcom acabara
     * de fazer. O endpoint ja devolve a sessao completa: semear a lista custa
     * zero requisicao e o `refresh()` logo abaixo continua reconciliando.
     *
     * `status` e `currentSessionId` NAO sao opcionais aqui. Semear so o
     * `sessions[]` deixaria a mesa AVAILABLE-com-sessao, que `resolveWaiterTable`
     * classifica como incidente de severidade 3 — o garcom que voltasse antes do
     * refetch veria a mesa recem-aberta como ocorrencia grave. O servidor grava
     * exatamente estes dois campos ao abrir.
     */
    onSuccess: (created) => {
      haptic("success");
      queryClient.setQueryData<RestaurantTable[]>(["tables"], (previous) =>
        previous?.map((candidate) =>
          candidate.id === tableId
            ? {
                ...candidate,
                status: "OCCUPIED",
                currentSessionId: created.id,
                sessions: [
                  ...(candidate.sessions ?? []).filter(
                    (existing) => existing.status !== "OPEN",
                  ),
                  {
                    id: created.id,
                    partySize: created.partySize,
                    waiterId: created.waiterId ?? null,
                    openedAt: created.openedAt,
                    status: created.status,
                    customer: created.customer
                      ? {
                          id: created.customer.id,
                          name: created.customer.name,
                        }
                      : null,
                    bill: created.bill ?? null,
                    // Sessao recem-aberta nao tem pedido. A lista compacta e a
                    // semente do primeiro quadro, nao um espelho: o refetch
                    // logo abaixo traz a verdade completa.
                    orders: [],
                  },
                ],
              }
            : candidate,
        ),
      );
      refresh();
      navigate(`/tables/${tableId}/order`);
    },
    onError: mutationError(t("waiter.detail.errors.open")),
  });

  const updateStatus = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: (input: { status: TableStatus; reason: string }) =>
      executeOfflineMutation<RestaurantTable>(
        token ?? "",
        offlineScope,
        "waiter.offline.tableStatus",
        {
          path: `/tables/${tableId as string}/status`,
          method: "PATCH",
          body: input,
        },
      ),
    onSuccess: (result) => {
      haptic("confirm");
      setError(null);
      setNotice(result.queued ? t("waiter.detail.statusQueued") : null);
      refresh();
    },
    onError: mutationError(t("waiter.detail.errors.status")),
  });

  const resumeBill = useMutation({
    mutationFn: () => api.resumeBill(token ?? "", bill!.id),
    onSuccess: refresh,
    onError: mutationError(t("waiter.detail.errors.resumeBill")),
  });

  const cancelDraft = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: () => {
      if (!draftOrder) {
        throw new WaiterRefusal(t("waiter.order.loadingDraft"));
      }
      return executeOfflineMutation(
        token ?? "",
        offlineScope,
        "waiter.offline.cancelOrder",
        {
          path: `/orders/${draftOrder.id}/cancel`,
          method: "PATCH",
          body: { reason: t("waiter.reasons.draftCancelled") },
        },
      );
    },
    onSuccess: (result) => {
      setError(null);
      setNotice(result.queued ? t("waiter.order.cancelQueued") : null);
      refresh();
    },
    onError: mutationError(t("waiter.detail.errors.cancelOrder")),
  });

  const cancelSession = useMutation({
    mutationFn: () =>
      api.cancelTableSession(token ?? "", session!.id, {
        reason: t("waiter.reasons.sessionCancelled"),
      }),
    onSuccess: () => {
      refresh();
      navigate("/tables");
    },
    onError: mutationError(t("waiter.detail.errors.cancelSession")),
  });

  const transferSession = useMutation({
    networkMode: OFFLINE_QUEUE_NETWORK_MODE,
    mutationFn: () =>
      executeOfflineMutation<TableSession>(
        token ?? "",
        offlineScope,
        "waiter.offline.transferTable",
        {
          path: `/table-sessions/${session!.id}/transfer`,
          method: "PATCH",
          body: {
            toTableId: transferTargetId,
            reason: t("waiter.reasons.transferRequested"),
          },
        },
      ),
    onSuccess: (result) => {
      setTransferOpen(false);
      setTransferTargetId("");
      setTransferError(null);
      setError(null);
      if (result.queued) {
        // A origem continua sendo a verdade visual ate o replay confirmar a
        // transferencia. Navegar antes faria uma mesa livre parecer ocupada.
        setNotice(t("waiter.detail.transferQueued"));
        return;
      }
      setNotice(null);
      refresh();
      navigate(`/tables/${result.value.tableId}`);
    },
    // A folha CONTINUA aberta e a mensagem nasce dentro dela: o backdrop opaco
    // enterrava o toast da pagina, o botao voltava de "Transferindo..." para
    // "Confirmar" e mais nada acontecia — o garcom tocava de novo, e de novo.
    // Manter a folha preserva a mesa ja escolhida e o contexto.
    onError: (err) => {
      haptic("error");
      setTransferError(
        err instanceof ApiError
          ? err.message
          : t("waiter.detail.errors.transfer"),
      );
    },
  });

  // Cashier closes the financial bill. The waiter can then release the table.
  const finishTable = useMutation({
    mutationFn: async () => {
      if (!session)
        throw new WaiterRefusal(t("waiter.detail.errors.noSession"));
      if (draftOrder) throw new WaiterRefusal(t("waiter.detail.hintDraft"));
      if (demoMode) return;

      const currentSession = await api.tableSession(token ?? "", session.id);
      if (currentSession.status === "CLOSED") return;

      const currentBill = bill
        ? await api.billBySession(token ?? "", session.id)
        : null;

      if (currentBill && billRemainingCents(currentBill) > 0) {
        throw new WaiterRefusal(t("waiter.detail.errors.openAmount"));
      }

      if (
        currentBill?.status !== "CLOSED" &&
        ((currentBill?.totalCents ?? 0) > 0 ||
          hasWaiterConsumption(currentBill, currentSession.orders))
      ) {
        throw new WaiterRefusal(t("waiter.checkout.handoff.cashierCompletion"));
      }

      await commitOrVerify(
        () =>
          api.closeTableSession(token ?? "", session.id, {
            note: t("waiter.reasons.sessionClosed"),
          }),
        () => api.tableSession(token ?? "", session.id),
        (value) => value.status === "CLOSED",
      );
    },
    onSuccess: () => {
      haptic("success");
      refresh();
      navigate("/tables");
    },
    onError: mutationError(t("waiter.detail.errors.finish")),
    // Falha deixando a tela mostrando uma conta que o servidor ja fechou e o
    // que criava o retry impossivel. Reconciliar sempre, como a entrega faz.
    onSettled: refresh,
  });

  /**
   * Entrega parcial e um RESULTADO, nao uma falha total.
   *
   * Mesa com 3 tickets prontos: os dois primeiros eram entregues, o terceiro
   * falhava, e a tela dizia apenas "Nao foi possivel confirmar a entrega." O
   * garcom acreditava que nada saiu, ia buscar de novo o que ja estava na mesa
   * e o cliente recebia em duplicidade. Pior: o `throw` no meio do laco
   * abandonava todos os tickets DEPOIS do que falhou, que continuavam READY e
   * nao entregues — subentrega silenciosa na mesma linha de codigo.
   *
   * O laco continua SEQUENCIAL de proposito. `Promise.allSettled` paralelizaria
   * requisicoes que travam as mesmas linhas de Order e Table (`FOR UPDATE` +
   * recalculo de status por ticket), invertendo a ordem de lock: trocaria um
   * defeito de mensagem por 500 de verdade.
   */
  const deliverReady = useMutation({
    mutationFn: async () => {
      if (!session)
        throw new WaiterRefusal(t("waiter.detail.errors.noSession"));
      if (demoMode) return { delivered: 0, total: 0, failed: 0 };
      const tickets = activeOrders
        .flatMap((order) => order.kitchenTickets ?? [])
        .filter((ticket) => ticket.status === "READY");
      if (tickets.length === 0) {
        throw new WaiterRefusal(t("waiter.detail.errors.noReadyTicket"));
      }
      let delivered = 0;
      let firstError: unknown = null;
      for (const ticket of tickets) {
        try {
          await api.deliverWaiterTicket(token ?? "", session.id, ticket.id);
          delivered += 1;
        } catch (err) {
          firstError = firstError ?? err;
        }
      }
      if (delivered === 0) {
        throw firstError ?? new Error(t("waiter.detail.errors.deliver"));
      }
      return {
        delivered,
        total: tickets.length,
        failed: tickets.length - delivered,
      };
    },
    onSuccess: (result) => {
      if (result && result.failed > 0) {
        // Resultado parcial e item de acao, nao um aviso passivo: vai para o
        // canal assertivo, com os numeros reais.
        haptic("warning");
        setNotice(null);
        setError(
          t("waiter.detail.deliverPartial", {
            count: result.failed,
            delivered: result.delivered,
            total: result.total,
            failed: result.failed,
          }),
        );
        refresh();
        return;
      }
      haptic("success");
      setError(null);
      setNotice(
        demoMode
          ? t("waiter.demo.readOnly")
          : t("waiter.detail.deliveryConfirmed"),
      );
      refresh();
    },
    onError: mutationError(t("waiter.detail.errors.deliver")),
    // Entregas multiplas podem ter sucesso parcial se a rede cair. Atualizar
    // sempre evita que uma nova tentativa comece por um ticket ja entregue.
    onSettled: refresh,
  });

  if (tablesLoading && !table) {
    return (
      <div className="wt-page">
        <div className="wt-empty" role="status">
          {t("waiter.tables.loading")}
        </div>
      </div>
    );
  }

  if (!table) {
    return (
      <div className="wt-page">
        <BackBar
          title={t("waiter.detail.tableFallback")}
          onBack={() => navigate("/tables")}
        />
        <div className="wt-empty">{t("waiter.detail.notFound")}</div>
      </div>
    );
  }

  const info = tableStatusInfo(table.status);
  const requestedNeed = searchParams.get("need");
  const resolved =
    (requestedNeed
      ? resolveWaiterNeeds(
          operationalTable ?? table,
          user?.permissions,
          now,
        ).find((need) => need.state === requestedNeed)
      : null) ??
    resolveWaiterTable(operationalTable ?? table, user?.permissions, now);
  // Motivo do CTA apagado. `null` quando a acao E permitida, entao um botao em
  // andamento (`isPending`) nunca ganha a frase de permissao — a precedencia
  // sai de graca de a frase existir apenas para o caso realmente negado.
  const primaryDenialReason = waiterActionDenialReason(resolved.primaryAction);
  const sessionWaiterName =
    session && "waiterName" in session ? session.waiterName : null;
  const canManageTable = Boolean(user?.permissions.includes("table.manage"));
  const canOpenTable = Boolean(
    user?.permissions.includes("table.session.open"),
  );
  const canCreateOrder = Boolean(user?.permissions.includes("order.create"));
  const canCloseSession = Boolean(
    user?.permissions.includes("table.session.close"),
  );
  // Mesmo nome de WaiterOrder.tsx de proposito: as duas telas cancelam com a
  // MESMA chave, e um grep unico tem de encontrar as duas. Sem esta guarda o
  // botao vermelho "Cancelar" aparecia para qualquer cargo com `table.view` —
  // Caixa de fabrica, Visualizador, cargo custom do dono — e o toque terminava
  // em 403 depois da confirmacao, uma acao destrutiva prometida e negada.
  const canCancelItem = Boolean(
    user?.permissions.includes("order.item.cancel"),
  );
  // A regra de producao pendente e um TOGGLE da filial, nao uma lei. Desabilitar
  // "Fechar conta" incondicionalmente roubaria uma acao legitima de quem
  // desligou a regra; nao consultar a flag oferece um botao que o servidor
  // recusa com 400. O default do hook e conservador (bloqueia) enquanto carrega.
  const closeBillBlocked =
    blockBillRequestWithPendingProduction && pendingProduction;

  const readOnlyAction = () => {
    haptic("warning");
    setNotice(t("waiter.demo.readOnly"));
  };

  const runStatus = (status: TableStatus, reason: string) => {
    if (demoMode) {
      readOnlyAction();
      return;
    }
    updateStatus.mutate({ status, reason });
  };

  const primaryLabel = resolved.primaryAction.label;

  const primaryIcon =
    table.status === "WAITING_SERVICE" ? (
      <BellOff size={20} />
    ) : readyItems > 0 ? (
      <ChefHat size={20} />
    ) : canReviewBill ? (
      <ReceiptText size={20} />
    ) : remaining <= 0 && total > 0 && canFinish ? (
      <CheckCircle2 size={20} />
    ) : (
      <Utensils size={20} />
    );

  const runPrimaryAction = () => {
    switch (resolved.primaryAction.kind) {
      case "resolve":
        runStatus("OCCUPIED", t("waiter.reasons.callAnswered"));
        return;
      case "deliver":
        deliverReady.mutate();
        return;
      case "continue-order":
      case "new-order":
        navigate(`/tables/${table.id}/order`);
        return;
      case "bill-summary":
        navigate(`/tables/${table.id}/checkout`);
        return;
      case "finish":
        if (demoMode) readOnlyAction();
        else finishTable.mutate();
        return;
      case "follow":
        document
          .querySelector(".wt-order-items-panel")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      case "inspect":
        haptic("warning");
        setNotice(resolved.evidence.join(" · "));
        return;
      default:
        if (resolved.primaryAction.href) {
          navigate(resolved.primaryAction.href);
        }
    }
  };
  const dedicatedOpen = !session && resolved.primaryAction.kind === "open";
  const dedicatedClean = !session && resolved.primaryAction.kind === "clean";
  const dedicatedUnblock = resolved.primaryAction.kind === "unblock";
  const showResolverAction =
    !dedicatedOpen &&
    !dedicatedClean &&
    !dedicatedUnblock &&
    (Boolean(session) || resolved.severity > 0);

  return (
    <div className="wt-page wt-table-detail-page wt-workspace">
      <BackBar
        title={t("waiter.common.table", { code: table.code })}
        badge={
          <span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>
        }
        onBack={() => navigate("/tables")}
      />

      {error && (
        <div className="wt-toast-error" role="alert" aria-live="assertive">
          {error}
        </div>
      )}
      {notice && (
        <div className="wt-toast-info" role="status">
          {notice}
        </div>
      )}

      <section className="wt-table-context">
        <div>
          <span>{t("waiter.detail.commandKicker", { code: table.code })}</span>
          <strong>
            {session
              ? t("waiter.detail.commandSession", {
                  people: session.partySize ?? "—",
                  elapsed: elapsedLabel(session.openedAt),
                })
              : t("waiter.detail.commandSeats", { seats: table.capacity })}
          </strong>
        </div>
        <small>
          {session?.customer?.name
            ? t("waiter.detail.commandCustomer", {
                name: session.customer.name,
              })
            : sessionWaiterName
              ? t("waiter.detail.commandWaiter", { name: sessionWaiterName })
              : session
                ? t("waiter.detail.commandNoCustomer")
                : t("waiter.detail.commandReady")}
        </small>
      </section>

      {dedicatedOpen && (
        <section className="wt-panel wt-open-panel">
          <span className="wt-kicker">{t("waiter.detail.openKicker")}</span>
          <strong>{t("waiter.detail.openQuestion")}</strong>
          <div className="wt-stepper-row">
            <span>
              {t("waiter.detail.capacity", { seats: table.capacity })}
            </span>
            <div className="wt-stepper">
              <button
                type="button"
                aria-label={t("waiter.detail.decreaseParty")}
                onClick={() => setPartySize((n) => Math.max(1, n - 1))}
              >
                <Minus size={18} />
              </button>
              <strong>{partySize}</strong>
              <button
                type="button"
                aria-label={t("waiter.detail.increaseParty")}
                onClick={() =>
                  setPartySize((n) => Math.min(table.capacity || 20, n + 1))
                }
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          {canViewCustomers && (
            <div className="wt-customer-picker">
              <span className="wt-customer-picker-label">
                {t("waiter.detail.customerOptional")}
              </span>
              {selectedCustomer ? (
                <div className="wt-customer-selected">
                  <span>
                    <strong>{selectedCustomer.name}</strong>
                    <small>
                      {selectedCustomer.phone ?? selectedCustomer.email}
                    </small>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomer(null);
                      setCustomerSearch("");
                    }}
                  >
                    {t("waiter.detail.customerClear")}
                  </button>
                </div>
              ) : (
                <>
                  <input
                    type="search"
                    value={customerSearch}
                    onChange={(event) => setCustomerSearch(event.target.value)}
                    placeholder={t("waiter.detail.customerSearchPlaceholder")}
                    aria-label={t("waiter.detail.customerOptional")}
                  />
                  {customerSearching && (
                    <small role="status">
                      {t("waiter.detail.customerSearching")}
                    </small>
                  )}
                  {customerSearchFailed && (
                    <small role="alert">
                      {t("waiter.detail.customerSearchFailed")}
                    </small>
                  )}
                  {!customerSearching &&
                    !customerSearchFailed &&
                    deferredCustomerSearch.length >= 2 &&
                    customerResults.length === 0 && (
                      <small>{t("waiter.detail.customerEmpty")}</small>
                    )}
                  {customerResults.length > 0 && (
                    <div className="wt-customer-results">
                      {customerResults.map((customer) => (
                        <button
                          key={customer.id}
                          type="button"
                          onClick={() => {
                            setSelectedCustomer(customer);
                            setCustomerSearch("");
                          }}
                        >
                          <strong>{customer.name}</strong>
                          <span>{customer.phone ?? customer.email}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          <button
            type="button"
            className="wt-btn wt-btn-primary wt-primary-cta"
            disabled={openSession.isPending || !canOpenTable}
            onClick={() => (demoMode ? readOnlyAction() : openSession.mutate())}
          >
            <Utensils size={20} />
            {openSession.isPending
              ? t("waiter.detail.opening")
              : t("waiter.detail.openTable")}
          </button>
          {canManageTable && (
            <button
              type="button"
              className="wt-secondary-link"
              disabled={updateStatus.isPending}
              onClick={() =>
                runStatus("BLOCKED", t("waiter.reasons.tableBlocked"))
              }
            >
              <Lock size={17} />
              {t("waiter.detail.block")}
            </button>
          )}
        </section>
      )}

      {/*
        Duas mesas caem aqui, e a transicao NAO e a mesma.
        A suja de verdade vai para AVAILABLE ("Mesa limpa"). A mesa presa em
        OCCUPIED/ORDER_IN_PROGRESS/WAITING_PAYMENT sem sessao vai para DIRTY, e
        so de la para AVAILABLE: `ORDER_IN_PROGRESS -> AVAILABLE` nao esta na
        tabela de transicoes do servidor, entao um botao unico mandando
        AVAILABLE trocaria a mesa morta por um 400 garantido.
      */}
      {dedicatedClean && (
        <section className="wt-panel wt-state-action" data-state="dirty">
          <Sparkles size={26} />
          <strong>
            {table.status === "DIRTY"
              ? t("waiter.detail.dirtyTitle")
              : t("waiter.detail.recoverTitle")}
          </strong>
          <span>
            {table.status === "DIRTY"
              ? t("waiter.detail.dirtyBody")
              : t("waiter.detail.recoverBody")}
          </span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending || !canManageTable}
            onClick={() =>
              table.status === "DIRTY"
                ? runStatus("AVAILABLE", t("waiter.reasons.tableCleaned"))
                : runStatus("DIRTY", t("waiter.reasons.tableRecovered"))
            }
          >
            {table.status === "DIRTY"
              ? t("waiter.detail.cleanAction")
              : t("waiter.detail.recoverAction")}
          </button>
        </section>
      )}

      {dedicatedUnblock && (
        <section className="wt-panel wt-state-action" data-state="blocked">
          <Lock size={26} />
          <strong>{t("waiter.detail.blockedTitle")}</strong>
          <span>{t("waiter.detail.blockedBody")}</span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending || !canManageTable}
            onClick={() =>
              runStatus("AVAILABLE", t("waiter.reasons.tableUnblocked"))
            }
          >
            {t("waiter.detail.unblockAction")}
          </button>
        </section>
      )}

      {showResolverAction && (
        <section className="wt-now-action" data-state={resolved.tone}>
          <div className="wt-now-action-copy">
            <span>
              <Sparkles size={14} />
              {t("waiter.tables.nowKicker")}
            </span>
            <strong>{resolved.label}</strong>
            {resolved.evidence[0] &&
              resolved.evidence[0] !== resolved.label && (
                <small>{resolved.evidence[0]}</small>
              )}
          </div>
          <button
            type="button"
            className="wt-btn wt-btn-primary wt-primary-cta"
            disabled={
              updateStatus.isPending ||
              deliverReady.isPending ||
              finishTable.isPending ||
              !resolved.primaryAction.allowed
            }
            onClick={runPrimaryAction}
          >
            {primaryIcon}
            {primaryLabel}
            <ChevronRight size={18} />
          </button>
          {resolved.primaryAction.kind === "finish" && (
            <p className="wt-finish-effect">
              {t("waiter.detail.finishEffect")}
            </p>
          )}
          {primaryDenialReason && (
            <p className="wt-denial-reason" role="status">
              {primaryDenialReason}
            </p>
          )}
        </section>
      )}

      {session && table.status !== "DIRTY" && table.status !== "BLOCKED" && (
        <>
          <SummaryRows
            total={total}
            paid={paid}
            remaining={remaining}
            canViewBill={canViewBill}
            receipts={waiterReceiptBalance(bill)}
          />

          <OrderItemsPanel orders={activeOrders} />

          <SessionTimeline
            session={session}
            bill={bill}
            orders={activeOrders}
          />

          {bill && (hasConsumption || bill.status !== "OPEN") && (
            <details className="wt-disclosure">
              <summary>
                <span>
                  <ReceiptText size={17} />
                  {t("waiter.detail.billSummary")}
                </span>
                <strong>
                  {remaining <= 0
                    ? t(
                        total === 0
                          ? "waiter.checkout.handoff.noBalanceTitle"
                          : "waiter.detail.heroPaid",
                      )
                    : money(remaining)}
                </strong>
              </summary>
              <BillBreakdown bill={bill} />
              <PaymentsPanel bill={bill} />
            </details>
          )}

          <details className="wt-secondary-actions">
            <summary>
              <MoreHorizontal size={18} />
              {t("waiter.detail.moreActions")}
            </summary>
            <div className="wt-secondary-action-list">
              {!isPaymentFlow &&
                !bill?.closedAt &&
                canCreateOrder &&
                activeOrders.length > 0 && (
                  <ActionButton
                    icon={<Utensils size={19} />}
                    label={t("waiter.detail.newOrder")}
                    onClick={() => navigate(`/tables/${table.id}/order`)}
                  />
                )}
              {canRequestPayment &&
                user?.permissions.includes("bill.request_payment") && (
                  <ActionButton
                    icon={<ReceiptText size={19} />}
                    label={t("waiter.checkout.handoff.reviewBill")}
                    hint={
                      closeBillBlocked
                        ? t("waiter.detail.closeBillBlocked")
                        : undefined
                    }
                    disabled={demoMode || closeBillBlocked}
                    onClick={() => navigate(`/tables/${table.id}/checkout`)}
                  />
                )}
              {canReviewBill && canViewBill && (
                <ActionButton
                  icon={<ReceiptText size={19} />}
                  label={t("waiter.checkout.handoff.viewBill")}
                  onClick={() => navigate(`/tables/${table.id}/checkout`)}
                />
              )}
              {canResumeBill &&
                user?.permissions.includes("bill.request_payment") && (
                  <ActionButton
                    icon={<RotateCcw size={19} />}
                    label={
                      resumeBill.isPending
                        ? t("waiter.detail.resuming")
                        : t("waiter.detail.resumeBill")
                    }
                    disabled={resumeBill.isPending || demoMode}
                    onClick={() => {
                      if (
                        paid > 0 &&
                        !window.confirm(t("waiter.detail.resumeConfirm"))
                      ) {
                        return;
                      }
                      resumeBill.mutate();
                    }}
                  />
                )}
              {bill && total === 0 && canFinish && canCloseSession && (
                <ActionButton
                  icon={<CheckCircle2 size={19} />}
                  label={
                    finishTable.isPending
                      ? t("waiter.detail.finishing")
                      : t("waiter.detail.finishTable")
                  }
                  hint={t("waiter.detail.finishEffect")}
                  disabled={finishTable.isPending || demoMode}
                  onClick={() => finishTable.mutate()}
                />
              )}
              {user?.permissions.includes("table.session.transfer") && (
                <ActionButton
                  icon={<ArrowRightLeft size={19} />}
                  label={t("waiter.detail.transferTable")}
                  disabled={demoMode}
                  onClick={() => {
                    setTransferError(null);
                    setTransferOpen(true);
                  }}
                />
              )}
              {draftOrder && canCancelItem && (
                <ActionButton
                  icon={<Trash2 size={19} />}
                  label={
                    cancelDraftQueued
                      ? t("waiter.order.itemQueued")
                      : cancelDraft.isPending
                        ? t("waiter.detail.cancelling")
                        : t("waiter.detail.cancel")
                  }
                  hint={
                    cancelDraftQueued
                      ? t("waiter.order.cancelQueued")
                      : undefined
                  }
                  danger
                  disabled={
                    cancelDraft.isPending || cancelDraftQueued || demoMode
                  }
                  onClick={() => cancelDraft.mutate()}
                />
              )}
              {emptyConsumptionConfirmed && !draftOrder && canCloseSession && (
                <ActionButton
                  icon={<Ban size={19} />}
                  label={
                    cancelSession.isPending
                      ? t("waiter.detail.cancelling")
                      : t("waiter.detail.cancelService")
                  }
                  danger
                  disabled={cancelSession.isPending || demoMode}
                  onClick={() => {
                    if (window.confirm(t("waiter.detail.cancelConfirm"))) {
                      cancelSession.mutate();
                    }
                  }}
                />
              )}
            </div>
          </details>

          {closeBillBlocked && bill?.status === "OPEN" && (
            <div className="wt-business-rule">
              <ChefHat size={16} />
              <p>
                <strong>{t("waiter.detail.ruleTitle")}</strong>
                <span>{t("waiter.detail.ruleBody")}</span>
              </p>
            </div>
          )}
        </>
      )}

      <DialogPresence>
        {transferOpen && session && (
          <TransferTableSheet
            tables={(tables ?? []).filter(
              (candidate) =>
                candidate.id !== table.id && candidate.status === "AVAILABLE",
            )}
            targetId={transferTargetId}
            busy={transferSession.isPending}
            error={transferError}
            onTarget={(id) => {
              // Trocar de destino invalida o erro anterior: "mesa destino ja
              // possui sessao aberta" colado numa mesa nova e valida seria uma
              // mentira sobre a escolha que o garcom acabou de fazer.
              setTransferError(null);
              setTransferTargetId(id);
            }}
            onClose={() => {
              setTransferError(null);
              setTransferOpen(false);
            }}
            onConfirm={() => transferSession.mutate()}
          />
        )}
      </DialogPresence>
    </div>
  );
}

/**
 * Escreve; se a resposta se perder, RELE antes de chamar de falha.
 *
 * Um `closeBill` que chega ao servidor e cuja resposta some no caminho e
 * indistinguivel, do lado do cliente, de um que nunca chegou — e tratar os dois
 * como falha e o que prendia a mesa: a etapa seguinte nunca rodava e o retry
 * batia num recurso que ja estava no estado final. So propaga o erro quando a
 * releitura confirma que a escrita NAO foi aplicada.
 */
async function commitOrVerify<T>(
  commit: () => Promise<T>,
  verify: () => Promise<T>,
  isCommitted: (value: T) => boolean,
): Promise<T> {
  try {
    return await commit();
  } catch (commitError) {
    try {
      const verified = await verify();
      if (isCommitted(verified)) return verified;
    } catch {
      // A tentativa original continua sendo a verdade do erro.
    }
    throw commitError;
  }
}

function SummaryRows({
  total,
  paid,
  remaining,
  canViewBill,
  receipts,
}: {
  total: number;
  paid: number;
  remaining: number;
  /**
   * O servidor omite a conta de quem nao tem `bill.view`. Sem esta distincao,
   * `bill?.totalCents ?? 0` imprimiria "R$ 0,00" numa mesa que deve dinheiro —
   * o operador acreditaria numa falsidade, que e pior que o vazamento que o
   * corte fechou. Ausencia de dado nao e zero.
   */
  canViewBill: boolean;
  receipts: ReturnType<typeof waiterReceiptBalance>;
}) {
  const { t } = useTranslation();
  const hidden = t("waiter.detail.summaryHidden");
  return (
    <div className="wt-summary wt-summary-rich">
      <div>
        <span>{t("waiter.detail.summaryTotal")}</span>
        <strong>{canViewBill ? money(total) : hidden}</strong>
      </div>
      <div>
        <span>{t("waiter.checkout.receipt.confirmed")}</span>
        <strong>{canViewBill ? money(paid) : hidden}</strong>
      </div>
      <div>
        <span>{t("waiter.checkout.receipt.remaining")}</span>
        <strong>{canViewBill ? money(remaining) : hidden}</strong>
      </div>
      {canViewBill && receipts.known && receipts.pending > 0 && (
        <div>
          <span>{t("waiter.checkout.receipt.pending")}</span>
          <strong>{money(receipts.pending)}</strong>
        </div>
      )}
    </div>
  );
}

function BillBreakdown({ bill }: { bill: Bill | null }) {
  const { t } = useTranslation();
  if (!bill) return null;

  const subtotalCents = bill.subtotalCents ?? bill.totalCents ?? 0;
  const serviceFeeCents = bill.serviceFeeCents ?? 0;
  const discountCents = bill.discountCents ?? 0;
  const totalCents = bill.totalCents ?? 0;
  const paidCents = bill.paidCents ?? 0;
  const servicePercent =
    subtotalCents > 0 && serviceFeeCents > 0
      ? Math.round((serviceFeeCents / subtotalCents) * 100)
      : 0;
  const remaining = billRemainingCents(bill);
  const receipts = waiterReceiptBalance(bill);
  const statusKey = billStatusKey(bill.status);

  return (
    <section className="wt-panel wt-bill-breakdown">
      <div className="wt-section-title">
        <strong>{t("waiter.detail.billSummary")}</strong>
        <span>{statusKey ? t(statusKey) : bill.status}</span>
      </div>
      <div className="wt-bill-lines">
        <BillLine
          label={t("waiter.detail.lineSubtotal")}
          value={money(subtotalCents)}
        />
        {serviceFeeCents > 0 && (
          <BillLine
            label={
              servicePercent > 0
                ? t("waiter.detail.lineServicePct", { percent: servicePercent })
                : t("waiter.detail.lineService")
            }
            value={money(serviceFeeCents)}
          />
        )}
        {discountCents > 0 && (
          <BillLine
            label={t("waiter.detail.lineDiscount")}
            value={`-${money(discountCents)}`}
          />
        )}
        <BillLine
          label={t("waiter.detail.lineTotal")}
          value={money(totalCents)}
          strong
        />
        <BillLine
          label={t("waiter.checkout.receipt.confirmed")}
          value={money(paidCents)}
        />
        <BillLine
          label={t("waiter.checkout.receipt.remaining")}
          value={money(remaining)}
          strong={remaining > 0}
        />
        {receipts.known && receipts.pending > 0 && (
          <BillLine
            label={t("waiter.checkout.receipt.pending")}
            value={money(receipts.pending)}
          />
        )}
      </div>
    </section>
  );
}

function BillLine({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className={strong ? "is-strong" : ""}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function PaymentsPanel({ bill }: { bill: Bill | null }) {
  const { t } = useTranslation();
  const payments = bill?.payments ?? [];
  if (payments.length === 0) return null;

  return (
    <section className="wt-panel wt-payments-panel">
      <div className="wt-section-title">
        <strong>{t("waiter.detail.paymentsTitle")}</strong>
        <span>{payments.length}</span>
      </div>
      <div className="wt-payment-list">
        {payments.map((payment) => (
          <div key={payment.id} className="wt-payment-row">
            <div>
              <strong>{paymentMethodLabel[payment.method]}</strong>
              <span>
                {formatTimelineTime(payment.createdAt)}
                {payment.note ? ` - ${payment.note}` : ""}
              </span>
            </div>
            <strong>{money(payment.amountCents)}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

function billStatusKey(status: string): string | null {
  switch (status) {
    case "OPEN":
      return "waiter.detail.billStatus.open";
    case "PAYMENT_REQUESTED":
      return "waiter.detail.billStatus.requested";
    case "PARTIALLY_PAID":
      return "waiter.detail.billStatus.partial";
    case "PAID":
      return "waiter.detail.billStatus.paid";
    case "CLOSED":
      return "waiter.detail.billStatus.closed";
    default:
      return null;
  }
}

function OrderItemsPanel({ orders }: { orders: VisibleOrder[] }) {
  const { t } = useTranslation();
  const ordersWithItems = orders.filter(
    (order) => (order.items?.length ?? 0) > 0,
  );
  const itemCount = ordersWithItems.reduce(
    (sum, order) =>
      sum +
      (order.items ?? []).reduce(
        (itemsSum, item) => itemsSum + item.quantity,
        0,
      ),
    0,
  );

  return (
    <section className="wt-panel wt-items-panel wt-order-items-panel">
      <div className="wt-section-title">
        <strong>{t("waiter.detail.itemsTitle")}</strong>
        <span>{t("waiter.common.items", { count: itemCount })}</span>
      </div>

      {ordersWithItems.length === 0 ? (
        <div className="wt-items-empty">
          <strong>{t("waiter.detail.itemsEmptyTitle")}</strong>
          <span>{t("waiter.detail.itemsEmptyBody")}</span>
        </div>
      ) : (
        <div className="wt-order-items">
          {ordersWithItems.map((order) => {
            const orderStatusKey = orderStatusKeyOf(order.status);
            return (
              <div key={order.id} className="wt-order-group">
                <div className="wt-order-head">
                  <strong>#{shortId(order.id)}</strong>
                  <span>
                    {orderStatusKey ? t(orderStatusKey) : order.status} ·{" "}
                    {formatClock(order.createdAt)}
                  </span>
                </div>
                {(order.items ?? []).map((item) => {
                  const itemStatusKey = orderItemStatusKeyOf(item.status);
                  return (
                    <div key={item.id} className="wt-order-item">
                      <div className="wt-order-item-main">
                        <strong>
                          {item.quantity}x{" "}
                          {item.product?.name ??
                            t("waiter.common.itemFallback")}
                        </strong>
                        <span>
                          {itemStatusKey ? t(itemStatusKey) : item.status}
                        </span>
                        {item.modifiers && item.modifiers.length > 0 && (
                          <small>{formatModifiers(item.modifiers)}</small>
                        )}
                        {item.notes && (
                          <small>
                            {t("waiter.common.notes", { notes: item.notes })}
                          </small>
                        )}
                      </div>
                      <span className="wt-order-item-price">
                        {money(itemTotal(item))}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function itemTotal(item: VisibleOrderItem): number {
  return item.totalCents ?? (item.unitPriceCents ?? 0) * item.quantity;
}

function shortId(id: string): string {
  return id.slice(0, 6).toUpperCase();
}

function formatClock(iso?: string | null): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return fmtTime(iso);
}

function formatModifiers(
  modifiers: NonNullable<VisibleOrderItem["modifiers"]>,
): string {
  return modifiers
    .map((modifier) => {
      const quantity =
        modifier.quantity && modifier.quantity > 1
          ? `${modifier.quantity}x `
          : "";
      return `${quantity}${modifier.nameSnapshot}`;
    })
    .join(", ");
}

function orderStatusKeyOf(status?: string): string | null {
  switch (status) {
    case "DRAFT":
      return "waiter.detail.orderStatus.draft";
    case "SENT":
      return "waiter.detail.orderStatus.sent";
    case "IN_PREPARATION":
      return "waiter.detail.orderStatus.preparing";
    case "PARTIALLY_READY":
      return "waiter.detail.orderStatus.partiallyReady";
    case "READY":
      return "waiter.detail.orderStatus.ready";
    case "DELIVERED":
      return "waiter.detail.orderStatus.delivered";
    default:
      return status ? null : "waiter.detail.orderStatus.fallback";
  }
}

function orderItemStatusKeyOf(status?: string): string | null {
  switch (status) {
    case "DRAFT":
      return "waiter.detail.itemStatus.draft";
    case "QUEUED":
    case "SENT":
      return "waiter.detail.itemStatus.queued";
    case "IN_PREPARATION":
      return "waiter.detail.itemStatus.preparing";
    case "READY":
      return "waiter.detail.itemStatus.ready";
    case "DELIVERED":
      return "waiter.detail.itemStatus.delivered";
    case "CANCELLED":
      return "waiter.detail.itemStatus.cancelled";
    default:
      return status ? null : "waiter.detail.itemStatus.fallback";
  }
}

function SessionTimeline({
  session,
  bill,
  orders,
}: {
  session: TimelineSession;
  bill: Bill | null;
  orders: VisibleOrder[];
}) {
  const { t } = useTranslation();
  const billRequestedAt = eventTime(session, ["bill.payment_requested"]);
  const billRequested = Boolean(
    billRequestedAt ||
    (bill && bill.status !== "OPEN" && bill.status !== "CANCELLED"),
  );
  const paidAt = latestIso(
    (bill?.payments ?? []).map((payment) => payment.createdAt),
  );
  const paymentComplete = Boolean(
    bill &&
    ["PAID", "CLOSED"].includes(bill.status) &&
    billRemainingCents(bill) <= 0,
  );
  const closedAt = session.closedAt;
  const orderAt =
    orders
      .map((order) => order.createdAt)
      .filter(
        (value): value is string =>
          Boolean(value) && Number.isFinite(Date.parse(value!)),
      )
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const productionStarted = orders.some((order) =>
    [
      "SENT",
      "IN_PREPARATION",
      "PARTIALLY_READY",
      "READY",
      "DELIVERED",
    ].includes(order.status),
  );
  const productionComplete =
    orders.length > 0 &&
    orders.every(
      (order) =>
        ["READY", "DELIVERED"].includes(order.status) &&
        (order.items ?? []).every(
          (item) =>
            typeof item.status === "string" &&
            ["READY", "DELIVERED", "CANCELLED"].includes(item.status),
        ),
    );

  const currentIndex = closedAt
    ? -1
    : paymentComplete
      ? 5
      : billRequested
        ? 4
        : productionComplete
          ? 3
          : productionStarted || orderAt
            ? 2
            : 1;
  const milestones = [
    {
      label: t("waiter.detail.timelineArrival"),
      value: formatTimelineTime(session.openedAt),
      done: true,
    },
    {
      label: t("waiter.detail.timelineOrder"),
      value: orderAt
        ? formatTimelineTime(orderAt)
        : t("waiter.detail.timelinePending"),
      done: Boolean(orderAt),
    },
    {
      label: t("waiter.detail.timelineProduction"),
      value: productionComplete
        ? t("waiter.detail.timelineReady")
        : productionStarted
          ? t("waiter.detail.timelinePreparing")
          : t("waiter.detail.timelinePending"),
      done: productionComplete,
    },
    {
      label: t("waiter.detail.timelineBill"),
      value: billRequestedAt
        ? formatTimelineTime(billRequestedAt)
        : billRequested
          ? t("waiter.detail.billStatus.requested")
          : t("waiter.detail.timelineConsuming"),
      done: billRequested,
    },
    {
      label: t("waiter.detail.timelinePayment"),
      value: paymentComplete
        ? paidAt
          ? formatTimelineTime(paidAt)
          : t(
              bill?.totalCents === 0
                ? "waiter.checkout.handoff.noBalanceTitle"
                : "waiter.detail.heroPaid",
            )
        : paidAt
          ? `${t("waiter.detail.billStatus.partial")} · ${formatTimelineTime(paidAt)}`
          : t("waiter.detail.timelinePending"),
      done: paymentComplete,
    },
    {
      label: t("waiter.detail.timelineExit"),
      value: closedAt
        ? formatTimelineTime(closedAt)
        : t("waiter.detail.timelineServing"),
      done: Boolean(closedAt),
    },
  ];
  const rows = milestones.map((row, index) => ({
    label: row.label,
    value: row.value,
    state: row.done ? "done" : index === currentIndex ? "current" : "pending",
  }));

  return (
    <details className="wt-disclosure wt-timeline-panel wt-progress-panel">
      <summary>
        <strong>{t("waiter.detail.timelineTitle")}</strong>
        <span>{elapsedLabel(session.openedAt)}</span>
      </summary>
      <ol className="wt-timeline">
        {rows.map((row) => (
          <li
            key={row.label}
            className={`wt-timeline-row is-${row.state}`}
            aria-current={row.state === "current" ? "step" : undefined}
          >
            <span className="wt-timeline-dot" aria-hidden="true" />
            <div>
              <strong>{row.label}</strong>
              <span>{row.value}</span>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function eventTime(
  session: Pick<TimelineSession, "events">,
  types: string[],
): string | null {
  return (
    session.events?.find((event) => types.includes(event.type))?.createdAt ??
    null
  );
}

function latestIso(values: Array<string | null | undefined>): string | null {
  const sorted = values
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return sorted.length > 0 ? sorted[sorted.length - 1] : null;
}

function formatTimelineTime(iso?: string | null): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return fmtDateTime(iso);
}

function ActionButton({
  icon,
  label,
  hint,
  primary,
  danger,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /**
   * Motivo VISIVEL de um bloqueio. Texto na tela, nao `title`: /waiter e uma
   * PWA de toque, onde tooltip nunca dispara e o browser ainda suprime evento
   * de mouse em elemento `disabled`. Um motivo que so existe no hover e um
   * motivo que o garcom nunca le.
   */
  hint?: string;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={[
        "wt-action-tile",
        primary ? "is-primary" : "",
        danger ? "is-danger" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {hint ? <small className="wt-action-tile-hint">{hint}</small> : null}
    </button>
  );
}

function TransferTableSheet({
  tables,
  targetId,
  busy,
  error,
  onTarget,
  onClose,
  onConfirm,
}: {
  tables: RestaurantTable[];
  targetId: string;
  busy: boolean;
  error?: string | null;
  onTarget: (id: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogLifecycle(dialogRef, onClose);

  return createPortal(
    <div
      className="wt-sheet-backdrop wt-transfer-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="wt-transfer-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header>
          <div>
            <span>{t("waiter.detail.transferKicker")}</span>
            <h2 id={titleId}>{t("waiter.detail.transferTitle")}</h2>
            <p id={descriptionId}>{t("waiter.detail.transferBody")}</p>
          </div>
          <button
            type="button"
            className="wt-iconbtn"
            onClick={onClose}
            aria-label={t("waiter.detail.transferCloseAria")}
            data-autofocus={tables.length === 0 ? "true" : undefined}
          >
            <ArrowLeft size={18} />
          </button>
        </header>

        <div className="wt-transfer-body">
          <div
            className="wt-transfer-grid"
            role="group"
            aria-label={t("waiter.detail.transferGridAria")}
          >
            {tables.map((candidate, index) => (
              <button
                key={candidate.id}
                type="button"
                className={targetId === candidate.id ? "is-selected" : ""}
                aria-pressed={targetId === candidate.id}
                data-autofocus={index === 0 ? "true" : undefined}
                onClick={() => onTarget(candidate.id)}
              >
                <strong>
                  {t("waiter.common.table", { code: candidate.code })}
                </strong>
                <span>
                  {t("waiter.common.seats", { count: candidate.capacity })}
                </span>
              </button>
            ))}
          </div>
          {tables.length === 0 && (
            <div className="wt-empty" role="status">
              {t("waiter.detail.transferEmpty")}
            </div>
          )}
        </div>

        {/*
          O erro mora DENTRO do rodape, e nao numa quarta trilha do grid: o
          corpo e a area rolavel (`overflow-y: auto`, pinado em
          waiter-transfer-dialog-contract) e uma mensagem la dentro pode nascer
          fora da viewport da folha, que e como ela some de novo.
        */}
        <footer>
          {error && (
            <p className="wt-sheet-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" onClick={onClose}>
            {t("waiter.detail.cancel")}
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={!targetId || busy}
            onClick={onConfirm}
          >
            {busy
              ? t("waiter.detail.transferring")
              : t("waiter.detail.transferConfirm")}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function BackBar({
  title,
  badge,
  onBack,
}: {
  title: string;
  badge?: ReactNode;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="wt-backbar">
      <button
        type="button"
        className="wt-iconbtn"
        onClick={onBack}
        aria-label={t("waiter.detail.backAria")}
      >
        <ArrowLeft size={20} />
      </button>
      <h1>{title}</h1>
      {badge}
    </div>
  );
}
