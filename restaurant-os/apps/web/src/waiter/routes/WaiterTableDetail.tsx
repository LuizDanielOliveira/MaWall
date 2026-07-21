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
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import {
  api,
  ApiError,
  type Bill,
  type RestaurantTable,
  type TableSession,
  type TableStatus,
} from "../../lib/api";
import { haptic } from "../../lib/haptics";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { paymentMethodLabel } from "../../ui/status";
import { executeOfflineMutation, offlineQueueScopeFor } from "../offline-queue";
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

export function WaiterTableDetail() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const queryClient = useQueryClient();
  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail } = useSessionDetail(tableSession?.id);
  const { data: sessionBill } = useBillBySession(tableSession?.id);
  const session = detail ?? tableSession;
  const bill = (sessionBill ??
    detail?.bill ??
    tableSession?.bill ??
    null) as Bill | null;
  const orders = detail?.orders ?? tableSession?.orders ?? [];
  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const draftOrder =
    detail?.orders?.find((order) => order.status === "DRAFT") ?? null;
  const [partySize, setPartySize] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState("");

  const total = bill?.totalCents ?? 0;
  const paid = bill?.paidCents ?? 0;
  const remaining = billRemainingCents(bill);
  const hasConsumption = total > 0 || activeOrders.length > 0;
  const pendingProduction = table ? tableHasPendingProduction(table) : false;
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
    (!bill ||
      total === 0 ||
      bill.status === "CLOSED" ||
      (remaining <= 0 && bill.status === "PAID"));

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
    setError(err instanceof ApiError ? err.message : fallback);
  };

  const openSession = useMutation({
    mutationFn: () =>
      api.openTableSession(token ?? "", {
        tableId: tableId as string,
        partySize,
      }),
    onSuccess: refresh,
    onError: mutationError(t("waiter.detail.errors.open")),
  });

  const updateStatus = useMutation({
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

  const requestBill = useMutation({
    mutationFn: () => api.requestBill(token ?? "", bill!.id, {}),
    onSuccess: refresh,
    onError: mutationError(t("waiter.detail.errors.requestBill")),
  });

  const resumeBill = useMutation({
    mutationFn: () => api.resumeBill(token ?? "", bill!.id),
    onSuccess: refresh,
    onError: mutationError(t("waiter.detail.errors.resumeBill")),
  });

  const cancelDraft = useMutation({
    mutationFn: () =>
      api.cancelOrder(token ?? "", draftOrder!.id, {
        reason: t("waiter.reasons.draftCancelled"),
      }),
    onSuccess: refresh,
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
    onError: mutationError(t("waiter.detail.errors.transfer")),
  });

  const finishTable = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error(t("waiter.detail.errors.noSession"));
      let currentBill = bill;

      if (currentBill && currentBill.totalCents > currentBill.paidCents) {
        throw new Error(t("waiter.detail.errors.openAmount"));
      }

      if (
        currentBill &&
        currentBill.status === "OPEN" &&
        currentBill.totalCents > 0
      ) {
        currentBill = await api.requestBill(token ?? "", currentBill.id, {
          note: t("waiter.reasons.billRequestedToFinish"),
        });
      }

      if (
        currentBill &&
        currentBill.status !== "CLOSED" &&
        currentBill.totalCents > 0
      ) {
        await api.closeBill(token ?? "", currentBill.id, {
          note: t("waiter.reasons.billClosed"),
        });
      }

      await api.closeTableSession(token ?? "", session.id, {
        note: t("waiter.reasons.sessionClosed"),
      });
      await api.updateTableStatus(
        token ?? "",
        tableId as string,
        "DIRTY",
        t("waiter.reasons.tableDirty"),
      );
    },
    onSuccess: () => {
      haptic("success");
      refresh();
      navigate("/tables");
    },
    onError: mutationError(t("waiter.detail.errors.finish")),
  });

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
  const sessionWaiterName =
    session && "waiterName" in session ? session.waiterName : null;

  return (
    <div className="wt-page wt-table-detail-page">
      <BackBar
        title={t("waiter.common.table", { code: table.code })}
        badge={
          <span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>
        }
        onBack={() => navigate("/tables")}
      />

      {error && <div className="wt-toast-error">{error}</div>}
      {notice && (
        <div className="wt-toast-info" role="status">
          {notice}
        </div>
      )}

      <section className="wt-table-command">
        <div className="wt-command-copy">
          <span>{t("waiter.detail.commandKicker", { code: table.code })}</span>
          <strong>
            {session
              ? t("waiter.detail.commandSession", {
                  people: session.partySize ?? "—",
                  elapsed: elapsedLabel(session.openedAt),
                })
              : t("waiter.detail.commandSeats", { seats: table.capacity })}
          </strong>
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
        </div>
        <div className="wt-command-signal">
          <Sparkles size={16} />
          <div>
            <span>{t("waiter.detail.suggestKicker")}</span>
            <strong>
              {table.status === "WAITING_SERVICE"
                ? t("waiter.detail.suggestCall")
                : readyItems > 0
                  ? t("waiter.detail.suggestReady", { count: readyItems })
                  : draftOrder
                    ? t("waiter.detail.suggestDraft")
                    : canReceive
                      ? t("waiter.detail.suggestReceive")
                      : pendingProduction
                        ? t("waiter.detail.suggestProduction")
                        : session
                          ? t("waiter.detail.suggestKeep")
                          : t("waiter.detail.suggestOpen")}
            </strong>
          </div>
        </div>
      </section>

      {table.status === "WAITING_SERVICE" && session && (
        <button
          className="wt-service-call"
          disabled={updateStatus.isPending}
          onClick={() =>
            updateStatus.mutate({
              status: "OCCUPIED",
              reason: t("waiter.reasons.callAnswered"),
            })
          }
        >
          <BellOff size={18} />
          <span>
            <strong>{t("waiter.detail.callTitle")}</strong>
            <small>{t("waiter.detail.callBody")}</small>
          </span>
          <b>
            {updateStatus.isPending
              ? t("waiter.detail.callConfirming")
              : t("waiter.detail.callAction")}
          </b>
        </button>
      )}

      {readyItems > 0 && (
        <div className="wt-ready-banner">
          <ChefHat size={18} />
          <span>
            <strong>
              {t("waiter.detail.readyBanner", { count: readyItems })}
            </strong>
            <small>{t("waiter.detail.readyBannerBody")}</small>
          </span>
        </div>
      )}

      {pendingProduction && bill?.status === "OPEN" && (
        <div className="wt-business-rule">
          <ChefHat size={16} />
          <p>
            <strong>{t("waiter.detail.ruleTitle")}</strong>
            <span>{t("waiter.detail.ruleBody")}</span>
          </p>
        </div>
      )}

      {table.status === "AVAILABLE" && (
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
                onClick={() => setPartySize((n) => Math.max(1, n - 1))}
              >
                <Minus size={18} />
              </button>
              <strong>{partySize}</strong>
              <button
                type="button"
                onClick={() =>
                  setPartySize((n) => Math.min(table.capacity || 20, n + 1))
                }
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          <div className="wt-action-grid">
            <ActionButton
              icon={<Utensils size={20} />}
              label={
                openSession.isPending
                  ? t("waiter.detail.opening")
                  : t("waiter.detail.openTable")
              }
              primary
              disabled={openSession.isPending}
              onClick={() => openSession.mutate()}
            />
            <ActionButton
              icon={<Lock size={20} />}
              label={t("waiter.detail.block")}
              disabled={updateStatus.isPending}
              onClick={() =>
                updateStatus.mutate({
                  status: "BLOCKED",
                  reason: t("waiter.reasons.tableBlocked"),
                })
              }
            />
          </div>
        </section>
      )}

      {table.status === "DIRTY" && (
        <section className="wt-panel wt-centered-panel">
          <Sparkles size={26} />
          <strong>{t("waiter.detail.dirtyTitle")}</strong>
          <span>{t("waiter.detail.dirtyBody")}</span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending}
            onClick={() =>
              updateStatus.mutate({
                status: "AVAILABLE",
                reason: t("waiter.reasons.tableCleaned"),
              })
            }
          >
            {t("waiter.detail.cleanAction")}
          </button>
        </section>
      )}

      {table.status === "BLOCKED" && (
        <section className="wt-panel wt-centered-panel">
          <Lock size={26} />
          <strong>{t("waiter.detail.blockedTitle")}</strong>
          <span>{t("waiter.detail.blockedBody")}</span>
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={updateStatus.isPending}
            onClick={() =>
              updateStatus.mutate({
                status: "AVAILABLE",
                reason: t("waiter.reasons.tableUnblocked"),
              })
            }
          >
            {t("waiter.detail.unblockAction")}
          </button>
        </section>
      )}

      {session && table.status !== "DIRTY" && table.status !== "BLOCKED" && (
        <>
          <section
            className={isPaymentFlow ? "wt-hero wt-hero-payment" : "wt-hero"}
          >
            <span>
              {remaining <= 0 && total > 0
                ? t("waiter.detail.heroPaid")
                : isPaymentFlow
                  ? t("waiter.detail.heroRemaining")
                  : t("waiter.detail.heroCurrent")}
            </span>
            <strong>{money(isPaymentFlow ? remaining : total)}</strong>
            <small>
              {remaining <= 0 && total > 0
                ? t("waiter.detail.heroFinish")
                : bill?.status === "PARTIALLY_PAID"
                  ? t("waiter.detail.heroPartial", { amount: money(paid) })
                  : isPaymentFlow
                    ? t("waiter.detail.heroReceive")
                    : t("waiter.detail.heroInProgress")}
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
                <span className="wt-kicker">
                  {t("waiter.detail.draftKicker")}
                </span>
                <strong>{t("waiter.detail.draftTitle")}</strong>
                <p>{t("waiter.detail.draftBody")}</p>
              </div>
              <div className="wt-action-grid">
                <ActionButton
                  icon={<Utensils size={20} />}
                  label={t("waiter.detail.continue")}
                  primary
                  onClick={() => navigate(`/tables/${table.id}/order`)}
                />
                <ActionButton
                  icon={<Trash2 size={20} />}
                  label={
                    cancelDraft.isPending
                      ? t("waiter.detail.cancelling")
                      : t("waiter.detail.cancel")
                  }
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
              label={
                draftOrder
                  ? t("waiter.detail.continueOrder")
                  : t("waiter.detail.newOrder")
              }
              primary={!isPaymentFlow && !bill?.closedAt}
              disabled={isPaymentFlow || bill?.status === "CLOSED"}
              onClick={() => navigate(`/tables/${table.id}/order`)}
            />
            <ActionButton
              icon={<ReceiptText size={20} />}
              label={
                requestBill.isPending
                  ? t("waiter.detail.closing")
                  : t("waiter.detail.closeBill")
              }
              primary={canRequestPayment}
              disabled={!canRequestPayment || requestBill.isPending}
              onClick={() => requestBill.mutate()}
            />
            <ActionButton
              icon={<CreditCard size={20} />}
              label={
                remaining <= 0 && total > 0
                  ? t("waiter.detail.heroPaid")
                  : t("waiter.detail.receive")
              }
              primary={canReceive}
              disabled={!canReceive}
              onClick={() => navigate(`/tables/${table.id}/checkout`)}
            />
            <ActionButton
              icon={<RotateCcw size={20} />}
              label={
                resumeBill.isPending
                  ? t("waiter.detail.resuming")
                  : t("waiter.detail.resumeBill")
              }
              disabled={!canResumeBill || resumeBill.isPending}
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
            <ActionButton
              icon={<ArrowRightLeft size={20} />}
              label={t("waiter.detail.transferTable")}
              disabled={
                !user?.permissions.includes("table.session.transfer") ||
                !session
              }
              onClick={() => setTransferOpen(true)}
            />
            <ActionButton
              icon={<Sparkles size={20} />}
              label={
                finishTable.isPending
                  ? t("waiter.detail.finishing")
                  : t("waiter.detail.finishTable")
              }
              primary={canFinish}
              disabled={!canFinish || finishTable.isPending}
              onClick={() => finishTable.mutate()}
            />
            <ActionButton
              icon={<Ban size={20} />}
              label={
                cancelSession.isPending
                  ? t("waiter.detail.cancelling")
                  : t("waiter.detail.cancelService")
              }
              danger
              disabled={hasConsumption || cancelSession.isPending}
              onClick={() => cancelSession.mutate()}
            />
          </section>

          <OrderItemsPanel orders={activeOrders} />

          <PaymentsPanel bill={bill} />

          <SessionTimeline session={session} bill={bill} />

          {draftOrder && (
            <p className="wt-hint">{t("waiter.detail.hintDraft")}</p>
          )}
        </>
      )}

      {transferOpen && session && (
        <TransferTableSheet
          tables={(tables ?? []).filter(
            (candidate) =>
              candidate.id !== table.id && candidate.status === "AVAILABLE",
          )}
          targetId={transferTargetId}
          busy={transferSession.isPending}
          onTarget={setTransferTargetId}
          onClose={() => setTransferOpen(false)}
          onConfirm={() => transferSession.mutate()}
        />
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
  const { t } = useTranslation();
  return (
    <div className="wt-summary wt-summary-rich">
      <div>
        <span>{t("waiter.detail.summaryPeople")}</span>
        <strong>{session.partySize ?? "—"}</strong>
      </div>
      <div>
        <span>{t("waiter.detail.summaryTime")}</span>
        <strong>{elapsedLabel(session.openedAt)}</strong>
      </div>
      <div>
        <span>{t("waiter.detail.summaryOrders")}</span>
        <strong>{ordersCount}</strong>
      </div>
      <div>
        <span>{t("waiter.detail.summaryTotal")}</span>
        <strong>{money(total)}</strong>
      </div>
      <div>
        <span>{t("waiter.detail.summaryPaid")}</span>
        <strong>{money(paid)}</strong>
      </div>
      <div>
        <span>{t("waiter.detail.summaryRemaining")}</span>
        <strong>{money(remaining)}</strong>
      </div>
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
          label={t("waiter.detail.linePaid")}
          value={money(paidCents)}
        />
        <BillLine
          label={t("waiter.detail.lineRemaining")}
          value={money(remaining)}
          strong={remaining > 0}
        />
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
    <section className="wt-panel wt-items-panel">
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
}: {
  session: TimelineSession;
  bill: Bill | null;
}) {
  const { t } = useTranslation();
  const billRequestedAt =
    eventTime(session, ["bill.payment_requested"]) ??
    (bill && bill.status !== "OPEN" && bill.status !== "CANCELLED"
      ? bill.updatedAt
      : null);
  const paidAt = latestIso(
    (bill?.payments ?? []).map((payment) => payment.createdAt),
  );
  const closedAt = session.closedAt;

  const rows = [
    {
      label: t("waiter.detail.timelineArrival"),
      value: formatTimelineTime(session.openedAt),
      state: "done",
    },
    {
      label: t("waiter.detail.timelineBill"),
      value: billRequestedAt
        ? formatTimelineTime(billRequestedAt)
        : t("waiter.detail.timelineConsuming"),
      state: billRequestedAt ? "done" : "current",
    },
    {
      label: t("waiter.detail.timelinePayment"),
      value: paidAt
        ? formatTimelineTime(paidAt)
        : t("waiter.detail.timelinePending"),
      state: paidAt ? "done" : billRequestedAt ? "current" : "pending",
    },
    {
      label: t("waiter.detail.timelineExit"),
      value: closedAt
        ? formatTimelineTime(closedAt)
        : t("waiter.detail.timelineServing"),
      state: closedAt ? "done" : "pending",
    },
  ];

  return (
    <section className="wt-panel wt-timeline-panel">
      <div className="wt-section-title">
        <strong>{t("waiter.detail.timelineTitle")}</strong>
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

function TransferTableSheet({
  tables,
  targetId,
  busy,
  onTarget,
  onClose,
  onConfirm,
}: {
  tables: RestaurantTable[];
  targetId: string;
  busy: boolean;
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

        <footer>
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
      <strong>{title}</strong>
      {badge}
    </div>
  );
}
