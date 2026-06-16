import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  CreditCard,
  Lock,
  Minus,
  Plus,
  ReceiptText,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type Bill, type TableSession } from "../../lib/api";
import {
  billRemainingCents,
  elapsedLabel,
  money,
  openSessionOf,
  tableStatusInfo,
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

export function WaiterTableDetail() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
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

  const total = bill?.totalCents ?? 0;
  const paid = bill?.paidCents ?? 0;
  const remaining = billRemainingCents(bill);
  const hasConsumption = total > 0 || activeOrders.length > 0;
  const isPaymentFlow = bill ? PAYMENT_STATUSES.has(bill.status) : false;
  const canCloseBill = Boolean(bill && remaining <= 0 && bill.status !== "CLOSED");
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
    mutationFn: (input: { status: "AVAILABLE" | "BLOCKED"; reason: string }) =>
      api.updateTableStatus(token ?? "", tableId as string, input.status, input.reason),
    onSuccess: refresh,
    onError: mutationError("Não foi possível alterar o status da mesa."),
  });

  const requestBill = useMutation({
    mutationFn: () => api.requestBill(token ?? "", bill!.id, {}),
    onSuccess: refresh,
    onError: mutationError("Não foi possível solicitar a conta."),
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

  const closeBill = useMutation({
    mutationFn: () => api.closeBill(token ?? "", bill!.id, { note: "Fechada pelo garçom" }),
    onSuccess: refresh,
    onError: mutationError("Não foi possível fechar a conta."),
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
        "AVAILABLE",
        "Mesa limpa e liberada pelo garçom",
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

  return (
    <div className="wt-page">
      <BackBar
        title={`Mesa ${table.code}`}
        badge={<span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>}
        onBack={() => navigate("/tables")}
      />

      {error && <div className="wt-toast-error">{error}</div>}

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
            <span>{isPaymentFlow ? "Falta receber" : "Conta atual"}</span>
            <strong>{money(isPaymentFlow ? remaining : total)}</strong>
            <small>
              {bill?.status === "PARTIALLY_PAID"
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

          <SessionTimeline session={session} bill={bill} />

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
              primary={!isPaymentFlow}
              disabled={bill?.status === "CLOSED"}
              onClick={() => navigate(`/tables/${table.id}/order`)}
            />
            <ActionButton
              icon={<ReceiptText size={20} />}
              label={requestBill.isPending ? "Solicitando..." : "Solicitar conta"}
              disabled={!bill || total <= 0 || bill.status !== "OPEN" || Boolean(draftOrder)}
              onClick={() => requestBill.mutate()}
            />
            <ActionButton
              icon={<CreditCard size={20} />}
              label="Receber"
              primary={isPaymentFlow}
              disabled={!bill || total <= 0 || bill.status === "CLOSED"}
              onClick={() => navigate(`/tables/${table.id}/checkout`)}
            />
            <ActionButton
              icon={<CheckCircle2 size={20} />}
              label={closeBill.isPending ? "Fechando..." : "Fechar conta"}
              disabled={!canCloseBill || closeBill.isPending}
              onClick={() => closeBill.mutate()}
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

          {draftOrder && (
            <p className="wt-hint">Cancele ou envie o rascunho antes de solicitar a conta.</p>
          )}
        </>
      )}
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
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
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
