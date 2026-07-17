import { useMutation, useQueryClient } from "@tanstack/react-query";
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
  CreditCard,
  Lock,
  Minus,
  Plus,
  ReceiptText,
  RotateCcw,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type Bill, type RestaurantTable, type TableSession, type TableStatus } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { paymentMethodLabel } from "../../ui/status";
import {
  billRemainingCents,
  elapsedLabel,
  money,
  openSessionOf,
  tableStatusInfo,
  tableHasPendingProduction,
  useBillBySession,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";

const PAYMENT_STATUSES = new Set(["PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"]);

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

export function WaiterTableDetail() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((t) => t.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail } = useSessionDetail(tableSession?.id);
  const { data: sessionBill } = useBillBySession(tableSession?.id);
  const session = detail ?? tableSession;
  const bill = (sessionBill ?? detail?.bill ?? tableSession?.bill ?? null) as Bill | null;
  const orders = detail?.orders ?? tableSession?.orders ?? [];
  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const draftOrder = detail?.orders?.find((order) => order.status === "DRAFT") ?? null;
  const [partySize, setPartySize] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState("");

  const total = bill?.totalCents ?? 0;
  const paid = bill?.paidCents ?? 0;
  const remaining = billRemainingCents(bill);
  const hasConsumption = total > 0 || activeOrders.length > 0;
  const pendingProduction = table ? tableHasPendingProduction(table) : false;
  const readyItems = activeOrders.reduce((sum, order) => sum + (order.items ?? []).filter((item) => item.status === "READY").reduce((itemSum, item) => itemSum + item.quantity, 0), 0);
  const isPaymentFlow = bill ? PAYMENT_STATUSES.has(bill.status) : false;
  const canRequestPayment = Boolean(
    bill && total > 0 && bill.status === "OPEN" && !draftOrder,
  );
  const canReceive = Boolean(
    bill &&
      total > 0 &&
      remaining > 0 &&
      (bill.status === "PAYMENT_REQUESTED" || bill.status === "PARTIALLY_PAID"),
  );
  const canResumeBill = Boolean(
    bill &&
      bill.status !== "OPEN" &&
      bill.status !== "CLOSED" &&
      bill.status !== "CANCELLED",
  );
  const canFinish =
    Boolean(session) &&
    (!bill || total === 0 || bill.status === "CLOSED" || (remaining <= 0 && bill.status === "PAID"));

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({ queryKey: ["table-session-detail", session?.id] });
    void queryClient.invalidateQueries({ queryKey: ["bill", "session", session?.id] });
    void queryClient.invalidateQueries({ queryKey: ["bills"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
  };

  const mutationError = (fallback: string) => (err: unknown) =>
    setError(err instanceof ApiError ? err.message : fallback);

  const openSession = useMutation({
    mutationFn: () =>
      api.openTableSession(token ?? "", { tableId: tableId as string, partySize }),
    onSuccess: refresh,
    onError: mutationError("Não foi possível abrir a mesa."),
  });

  const updateStatus = useMutation({
    mutationFn: (input: { status: TableStatus; reason: string }) =>
      api.updateTableStatus(token ?? "", tableId as string, input.status, input.reason),
    onSuccess: refresh,
    onError: mutationError("Não foi possível alterar o status da mesa."),
  });

  const requestBill = useMutation({
    mutationFn: () => api.requestBill(token ?? "", bill!.id, {}),
    onSuccess: refresh,
    onError: mutationError("Não foi possível solicitar a conta."),
  });

  const resumeBill = useMutation({
    mutationFn: () => api.resumeBill(token ?? "", bill!.id),
    onSuccess: refresh,
    onError: mutationError("Nao foi possivel retomar a conta."),
  });

  const cancelDraft = useMutation({
    mutationFn: () =>
      api.cancelOrder(token ?? "", draftOrder!.id, {
        reason: "Pedido cancelado pelo garçom antes do envio",
      }),
    onSuccess: refresh,
    onError: mutationError("Não foi possível cancelar o pedido."),
  });

  const cancelSession = useMutation({
    mutationFn: () =>
      api.cancelTableSession(token ?? "", session!.id, {
        reason: "Atendimento cancelado pelo garçom",
      }),
    onSuccess: () => {
      refresh();
      navigate("/tables");
    },
    onError: mutationError("Não foi possível cancelar o atendimento."),
  });

  const transferSession = useMutation({
    mutationFn: () => api.transferTableSession(token ?? "", session!.id, { toTableId: transferTargetId, reason: "Transferência solicitada no modo garçom" }),
    onSuccess: (updated) => { refresh(); setTransferOpen(false); setTransferTargetId(""); navigate(`/tables/${updated.tableId}`); },
    onError: mutationError("Não foi possível transferir a mesa."),
  });

  const finishTable = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("Mesa sem atendimento aberto.");
      let currentBill = bill;

      if (currentBill && currentBill.totalCents > currentBill.paidCents) {
        throw new Error("Ainda existe valor em aberto.");
      }

      if (currentBill && currentBill.status === "OPEN" && currentBill.totalCents > 0) {
        currentBill = await api.requestBill(token ?? "", currentBill.id, {
          note: "Conta solicitada para finalizar a mesa",
        });
      }

      if (currentBill && currentBill.status !== "CLOSED" && currentBill.totalCents > 0) {
        await api.closeBill(token ?? "", currentBill.id, {
          note: "Conta fechada pelo garçom",
        });
      }

      await api.closeTableSession(token ?? "", session.id, {
        note: "Mesa finalizada pelo garçom",
      });
      await api.updateTableStatus(
        token ?? "",
        tableId as string,
        "DIRTY",
        "Atendimento encerrado; mesa aguardando limpeza",
      );
    },
    onSuccess: () => {
      refresh();
      navigate("/tables");
    },
    onError: mutationError("Não foi possível finalizar a mesa."),
  });

  if (!table) {
    return (
      <div className="wt-page">
        <BackBar title="Mesa" onBack={() => navigate("/tables")} />
        <div className="wt-empty">Mesa não encontrada.</div>
      </div>
    );
  }

  const info = tableStatusInfo(table.status);
  const sessionWaiterName = session && "waiterName" in session ? session.waiterName : null;

  return (
    <div className="wt-page wt-table-detail-page">
      <BackBar
        title={`Mesa ${table.code}`}
        badge={<span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>}
        onBack={() => navigate("/tables")}
      />

      {error && <div className="wt-toast-error">{error}</div>}

      <section className="wt-table-command">
        <div className="wt-command-copy"><span>Mesa {table.code} · contexto operacional</span><strong>{session ? `${session.partySize ?? "—"} pessoa(s) · ${elapsedLabel(session.openedAt)}` : `${table.capacity} lugares disponíveis`}</strong><small>{session?.customer?.name ? `Cliente: ${session.customer.name}` : sessionWaiterName ? `Responsável: ${sessionWaiterName}` : session ? "Atendimento sem cliente identificado" : "Pronta para novo atendimento"}</small></div>
        <div className="wt-command-signal"><Sparkles size={16} /><div><span>Sinapse sugere</span><strong>{table.status === "WAITING_SERVICE" ? "Responder chamado agora" : readyItems > 0 ? `Levar ${readyItems} item(ns) pronto(s)` : draftOrder ? "Enviar ou cancelar o rascunho" : canReceive ? "Concluir recebimento" : pendingProduction ? "Acompanhar a produção" : session ? "Manter atendimento" : "Abrir com quantidade correta"}</strong></div></div>
      </section>

      {table.status === "WAITING_SERVICE" && session && (
        <button className="wt-service-call" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ status: "OCCUPIED", reason: "Chamado atendido pelo garçom" })}><BellOff size={18} /><span><strong>Cliente chamando</strong><small>Confirme que você assumiu o atendimento.</small></span><b>{updateStatus.isPending ? "Confirmando..." : "Atender chamado"}</b></button>
      )}

      {readyItems > 0 && <div className="wt-ready-banner"><ChefHat size={18} /><span><strong>{readyItems} item(ns) pronto(s)</strong><small>Retire na produção e confirme a entrega na operação.</small></span></div>}

      {pendingProduction && bill?.status === "OPEN" && <div className="wt-business-rule"><ChefHat size={16} /><p><strong>Conta protegida pela regra de produção</strong><span>O fechamento pode ser bloqueado enquanto houver item em preparo.</span></p></div>}

      {table.status === "AVAILABLE" && (
        <section className="wt-panel wt-open-panel">
          <span className="wt-kicker">Abrir atendimento</span>
          <strong>Quantas pessoas estão na mesa?</strong>
          <div className="wt-stepper-row">
            <span>Capacidade: {table.capacity} lugares</span>
            <div className="wt-stepper">
              <button type="button" onClick={() => setPartySize((n) => Math.max(1, n - 1))}>
                <Minus size={18} />
              </button>
              <strong>{partySize}</strong>
              <button
                type="button"
                onClick={() => setPartySize((n) => Math.min(table.capacity || 20, n + 1))}
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          <div className="wt-action-grid">
            <ActionButton
              icon={<Utensils size={20} />}
              label={openSession.isPending ? "Abrindo..." : "Abrir mesa"}
              primary
              disabled={openSession.isPending}
              onClick={() => openSession.mutate()}
            />
            <ActionButton
              icon={<Lock size={20} />}
              label="Bloquear"
              disabled={updateStatus.isPending}
              onClick={() =>
                updateStatus.mutate({
                  status: "BLOCKED",
                  reason: "Mesa bloqueada pelo garçom",
                })
              }
            />
          </div>
        </section>
      )}

      {table.status === "DIRTY" && (
        <section className="wt-panel wt-centered-panel">
          <Sparkles size={26} />
          <strong>Mesa aguardando limpeza</strong>
          <span>Libere a mesa quando ela estiver pronta para receber outra conta.</span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending}
            onClick={() =>
              updateStatus.mutate({
                status: "AVAILABLE",
                reason: "Mesa limpa pelo garçom",
              })
            }
          >
            Mesa limpa
          </button>
        </section>
      )}

      {table.status === "BLOCKED" && (
        <section className="wt-panel wt-centered-panel">
          <Lock size={26} />
          <strong>Mesa bloqueada</strong>
          <span>Libere a mesa quando ela puder voltar para a operação.</span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending}
            onClick={() =>
              updateStatus.mutate({
                status: "AVAILABLE",
                reason: "Mesa desbloqueada pelo garçom",
              })
            }
          >
            Desbloquear mesa
          </button>
        </section>
      )}

      {session && table.status !== "DIRTY" && table.status !== "BLOCKED" && (
        <>
          <section className={isPaymentFlow ? "wt-hero wt-hero-payment" : "wt-hero"}>
            <span>
              {remaining <= 0 && total > 0
                ? "Pagamento concluido"
                : isPaymentFlow
                  ? "Falta receber"
                  : "Conta atual"}
            </span>
            <strong>{money(isPaymentFlow ? remaining : total)}</strong>
            <small>
              {remaining <= 0 && total > 0
                ? "Finalize a mesa quando o atendimento terminar"
                : bill?.status === "PARTIALLY_PAID"
                ? `${money(paid)} já recebido`
                : isPaymentFlow
                  ? "Receba parcial ou total"
                  : "Atendimento em andamento"}
            </small>
          </section>

          <SummaryRows
            session={session}
            total={total}
            paid={paid}
            remaining={remaining}
            ordersCount={activeOrders.length}
          />

          <BillBreakdown bill={bill} />

          {draftOrder && (
            <section className="wt-panel wt-draft-panel">
              <div>
                <span className="wt-kicker">Rascunho aberto</span>
                <strong>Pedido ainda não enviado</strong>
                <p>Você pode continuar ou cancelar sem precisar solicitar a conta.</p>
              </div>
              <div className="wt-action-grid">
                <ActionButton
                  icon={<Utensils size={20} />}
                  label="Continuar"
                  primary
                  onClick={() => navigate(`/tables/${table.id}/order`)}
                />
                <ActionButton
                  icon={<Trash2 size={20} />}
                  label={cancelDraft.isPending ? "Cancelando..." : "Cancelar"}
                  danger
                  disabled={cancelDraft.isPending}
                  onClick={() => cancelDraft.mutate()}
                />
              </div>
            </section>
          )}

          <section className="wt-action-grid wt-main-actions">
            <ActionButton
              icon={<Utensils size={20} />}
              label={draftOrder ? "Continuar pedido" : "Novo pedido"}
              primary={!isPaymentFlow && !bill?.closedAt}
              disabled={isPaymentFlow || bill?.status === "CLOSED"}
              onClick={() => navigate(`/tables/${table.id}/order`)}
            />
            <ActionButton
              icon={<ReceiptText size={20} />}
              label={requestBill.isPending ? "Fechando..." : "Fechar conta"}
              primary={canRequestPayment}
              disabled={!canRequestPayment || requestBill.isPending}
              onClick={() => requestBill.mutate()}
            />
            <ActionButton
              icon={<CreditCard size={20} />}
              label={remaining <= 0 && total > 0 ? "Pagamento concluido" : "Receber"}
              primary={canReceive}
              disabled={!canReceive}
              onClick={() => navigate(`/tables/${table.id}/checkout`)}
            />
            <ActionButton
              icon={<RotateCcw size={20} />}
              label={resumeBill.isPending ? "Retomando..." : "Retomar conta"}
              disabled={!canResumeBill || resumeBill.isPending}
              onClick={() => {
                if (
                  paid > 0 &&
                  !window.confirm("Esta mesa ja tem pagamento registrado. Retomar para novo consumo?")
                ) {
                  return;
                }
                resumeBill.mutate();
              }}
            />
            <ActionButton
              icon={<ArrowRightLeft size={20} />}
              label="Transferir mesa"
              disabled={!user?.permissions.includes("table.session.transfer") || !session}
              onClick={() => setTransferOpen(true)}
            />
            <ActionButton
              icon={<Sparkles size={20} />}
              label={finishTable.isPending ? "Finalizando..." : "Finalizar mesa"}
              primary={canFinish}
              disabled={!canFinish || finishTable.isPending}
              onClick={() => finishTable.mutate()}
            />
            <ActionButton
              icon={<Ban size={20} />}
              label={cancelSession.isPending ? "Cancelando..." : "Cancelar atendimento"}
              danger
              disabled={hasConsumption || cancelSession.isPending}
              onClick={() => cancelSession.mutate()}
            />
          </section>

          <OrderItemsPanel orders={activeOrders} />

          <PaymentsPanel bill={bill} />

          <SessionTimeline session={session} bill={bill} />

          {draftOrder && (
            <p className="wt-hint">Cancele ou envie o rascunho antes de solicitar a conta.</p>
          )}
        </>
      )}

      {transferOpen && session && <TransferTableSheet tables={(tables ?? []).filter((candidate) => candidate.id !== table.id && candidate.status === "AVAILABLE")} targetId={transferTargetId} busy={transferSession.isPending} onTarget={setTransferTargetId} onClose={() => setTransferOpen(false)} onConfirm={() => transferSession.mutate()} />}
    </div>
  );
}

function SummaryRows({
  session,
  total,
  paid,
  remaining,
  ordersCount,
}: {
  session: {
    partySize: number | null;
    openedAt: string;
  };
  total: number;
  paid: number;
  remaining: number;
  ordersCount: number;
}) {
  return (
    <div className="wt-summary wt-summary-rich">
      <div>
        <span>Pessoas</span>
        <strong>{session.partySize ?? "—"}</strong>
      </div>
      <div>
        <span>Tempo</span>
        <strong>{elapsedLabel(session.openedAt)}</strong>
      </div>
      <div>
        <span>Pedidos</span>
        <strong>{ordersCount}</strong>
      </div>
      <div>
        <span>Total</span>
        <strong>{money(total)}</strong>
      </div>
      <div>
        <span>Pago</span>
        <strong>{money(paid)}</strong>
      </div>
      <div>
        <span>Restante</span>
        <strong>{money(remaining)}</strong>
      </div>
    </div>
  );
}

function BillBreakdown({ bill }: { bill: Bill | null }) {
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

  return (
    <section className="wt-panel wt-bill-breakdown">
      <div className="wt-section-title">
        <strong>Resumo da conta</strong>
        <span>{billStatusLabel(bill.status)}</span>
      </div>
      <div className="wt-bill-lines">
        <BillLine label="Subtotal dos itens" value={money(subtotalCents)} />
        {serviceFeeCents > 0 && (
          <BillLine
            label={`Servico ${servicePercent > 0 ? `${servicePercent}%` : ""}`.trim()}
            value={money(serviceFeeCents)}
          />
        )}
        {discountCents > 0 && (
          <BillLine label="Desconto" value={`-${money(discountCents)}`} />
        )}
        <BillLine label="Total da conta" value={money(totalCents)} strong />
        <BillLine label="Pago" value={money(paidCents)} />
        <BillLine label="Restante" value={money(remaining)} strong={remaining > 0} />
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
  const payments = bill?.payments ?? [];
  if (payments.length === 0) return null;

  return (
    <section className="wt-panel wt-payments-panel">
      <div className="wt-section-title">
        <strong>Pagamentos</strong>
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

function billStatusLabel(status: string): string {
  switch (status) {
    case "OPEN":
      return "Em consumo";
    case "PAYMENT_REQUESTED":
      return "Conta fechada";
    case "PARTIALLY_PAID":
      return "Parcial";
    case "PAID":
      return "Paga";
    case "CLOSED":
      return "Encerrada";
    default:
      return status;
  }
}

function OrderItemsPanel({ orders }: { orders: VisibleOrder[] }) {
  const ordersWithItems = orders.filter((order) => (order.items?.length ?? 0) > 0);
  const itemCount = ordersWithItems.reduce(
    (sum, order) =>
      sum +
      (order.items ?? []).reduce((itemsSum, item) => itemsSum + item.quantity, 0),
    0,
  );

  return (
    <section className="wt-panel wt-items-panel">
      <div className="wt-section-title">
        <strong>Itens da mesa</strong>
        <span>{itemCount} item(ns)</span>
      </div>

      {ordersWithItems.length === 0 ? (
        <div className="wt-items-empty">
          <strong>Nenhum item lançado</strong>
          <span>Use Novo pedido para adicionar produtos nesta mesa.</span>
        </div>
      ) : (
        <div className="wt-order-items">
          {ordersWithItems.map((order) => (
            <div key={order.id} className="wt-order-group">
              <div className="wt-order-head">
                <strong>#{shortId(order.id)}</strong>
                <span>{orderStatusLabel(order.status)} · {formatClock(order.createdAt)}</span>
              </div>
              {(order.items ?? []).map((item) => (
                <div key={item.id} className="wt-order-item">
                  <div className="wt-order-item-main">
                    <strong>
                      {item.quantity}x {item.product?.name ?? "Item"}
                    </strong>
                    <span>{orderItemStatusLabel(item.status)}</span>
                    {item.modifiers && item.modifiers.length > 0 && (
                      <small>{formatModifiers(item.modifiers)}</small>
                    )}
                    {item.notes && <small>Obs: {item.notes}</small>}
                  </div>
                  <span className="wt-order-item-price">{money(itemTotal(item))}</span>
                </div>
              ))}
            </div>
          ))}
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

function formatModifiers(modifiers: NonNullable<VisibleOrderItem["modifiers"]>): string {
  return modifiers
    .map((modifier) => {
      const quantity = modifier.quantity && modifier.quantity > 1 ? `${modifier.quantity}x ` : "";
      return `${quantity}${modifier.nameSnapshot}`;
    })
    .join(", ");
}

function orderStatusLabel(status?: string): string {
  switch (status) {
    case "DRAFT":
      return "Rascunho";
    case "SENT":
      return "Enviado";
    case "IN_PREPARATION":
      return "Em preparo";
    case "PARTIALLY_READY":
      return "Parcialmente pronto";
    case "READY":
      return "Pronto";
    case "DELIVERED":
      return "Entregue";
    default:
      return status ?? "Pedido";
  }
}

function orderItemStatusLabel(status?: string): string {
  switch (status) {
    case "DRAFT":
      return "No rascunho";
    case "QUEUED":
    case "SENT":
      return "Na fila";
    case "IN_PREPARATION":
      return "Em preparo";
    case "READY":
      return "Pronto para entregar";
    case "DELIVERED":
      return "Entregue";
    case "CANCELLED":
      return "Cancelado";
    default:
      return status ?? "Item";
  }
}

function SessionTimeline({
  session,
  bill,
}: {
  session: TimelineSession;
  bill: Bill | null;
}) {
  const billRequestedAt =
    eventTime(session, ["bill.payment_requested"]) ??
    (bill && bill.status !== "OPEN" && bill.status !== "CANCELLED" ? bill.updatedAt : null);
  const paidAt = latestIso((bill?.payments ?? []).map((payment) => payment.createdAt));
  const closedAt = session.closedAt;

  const rows = [
    {
      label: "Chegada",
      value: formatTimelineTime(session.openedAt),
      state: "done",
    },
    {
      label: "Conta",
      value: billRequestedAt ? formatTimelineTime(billRequestedAt) : "Em consumo",
      state: billRequestedAt ? "done" : "current",
    },
    {
      label: "Pagamento",
      value: paidAt ? formatTimelineTime(paidAt) : "Pendente",
      state: paidAt ? "done" : billRequestedAt ? "current" : "pending",
    },
    {
      label: "Saida",
      value: closedAt ? formatTimelineTime(closedAt) : "Em atendimento",
      state: closedAt ? "done" : "pending",
    },
  ];

  return (
    <section className="wt-panel wt-timeline-panel">
      <div className="wt-section-title">
        <strong>Controle da mesa</strong>
        <span>{elapsedLabel(session.openedAt)}</span>
      </div>
      <div className="wt-timeline">
        {rows.map((row) => (
          <div key={row.label} className={`wt-timeline-row is-${row.state}`}>
            <span className="wt-timeline-dot" />
            <div>
              <strong>{row.label}</strong>
              <span>{row.value}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function eventTime(
  session: Pick<TimelineSession, "events">,
  types: string[],
): string | null {
  return session.events?.find((event) => types.includes(event.type))?.createdAt ?? null;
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
  primary,
  danger,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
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
    </button>
  );
}

function TransferTableSheet({ tables, targetId, busy, onTarget, onClose, onConfirm }: { tables: RestaurantTable[]; targetId: string; busy: boolean; onTarget: (id: string) => void; onClose: () => void; onConfirm: () => void }) {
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
            <span>Movimentação auditada</span>
            <h2 id={titleId}>Transferir atendimento</h2>
            <p id={descriptionId}>Pedidos e conta acompanham a sessão para a nova mesa.</p>
          </div>
          <button
            type="button"
            className="wt-iconbtn"
            onClick={onClose}
            aria-label="Fechar transferência de mesa"
            data-autofocus={tables.length === 0 ? "true" : undefined}
          >
            <ArrowLeft size={18} />
          </button>
        </header>

        <div className="wt-transfer-body">
          <div className="wt-transfer-grid" role="group" aria-label="Mesas disponíveis">
            {tables.map((candidate, index) => (
              <button
                key={candidate.id}
                type="button"
                className={targetId === candidate.id ? "is-selected" : ""}
                aria-pressed={targetId === candidate.id}
                data-autofocus={index === 0 ? "true" : undefined}
                onClick={() => onTarget(candidate.id)}
              >
                <strong>Mesa {candidate.code}</strong>
                <span>{candidate.capacity} lugares</span>
              </button>
            ))}
          </div>
          {tables.length === 0 && (
            <div className="wt-empty" role="status">
              Nenhuma mesa livre para transferência.
            </div>
          )}
        </div>

        <footer>
          <button type="button" onClick={onClose}>Cancelar</button>
          <button
            type="button"
            className="is-primary"
            disabled={!targetId || busy}
            onClick={onConfirm}
          >
            {busy ? "Transferindo..." : "Confirmar transferência"}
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
  return (
    <div className="wt-backbar">
      <button type="button" className="wt-iconbtn" onClick={onBack} aria-label="Voltar">
        <ArrowLeft size={20} />
      </button>
      <strong>{title}</strong>
      {badge}
    </div>
  );
}
