import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  currentBranchDateKey,
  formatCurrency,
  formatTime as fmtTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  FileText,
  Lock,
  PackageCheck,
  Plus,
  ReceiptText,
  RefreshCcw,
  Sparkles,
  Unlock,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import i18n from "../../i18n";
import {
  api,
  type Bill,
  type Customer,
  type Order,
  type PaymentMethod,
  type Product,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { NoCashRegisterDialog } from "../cash/NoCashRegisterDialog";
import { isCashRegisterRequired } from "../../lib/payment-error-code";
import { dashboardSectionPath } from "../../lib/dashboard-route";
import { SessionCustomerPicker } from "./SessionCustomerPicker";
import { usePermissions } from "../../auth/permissions";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel as documentPaymentMethodLabel } from "../documents/documents.utils";
import { OrderComposer } from "./OrderComposer";
import { useRealtime } from "../../realtime/use-realtime";
import {
  getProductionSummary,
  getProductionTickets,
  getRemainingCents,
  hasPendingProduction,
} from "./table-action.utils";

type TableActionDrawerProps = {
  token: string | null;
  table: RestaurantTable | null;
  products: Product[];
  onRefresh: () => Promise<void> | void;
};

const statusLabelKey: Record<string, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function statusLabel(t: TFunction, status: string) {
  const key = statusLabelKey[status];
  return key ? t(`tableOp.drawer.status.${key}`) : status;
}

const orderStatusKey: Record<string, string> = {
  DRAFT: "draft",
  SENT: "sent",
  IN_PREPARATION: "preparing",
  PARTIALLY_READY: "partiallyReady",
  READY: "ready",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

function orderStatusLabel(t: TFunction, status: string) {
  const key = orderStatusKey[status];
  return key ? t(`tableOp.drawer.orderStatus.${key}`) : status;
}

const billStatusKey: Record<string, string> = {
  OPEN: "open",
  PAYMENT_REQUESTED: "requested",
  PARTIALLY_PAID: "partiallyPaid",
  PAID: "paid",
  CLOSED: "closed",
  CANCELLED: "cancelled",
};

function billStatusLabel(t: TFunction, status: string) {
  const key = billStatusKey[status];
  return key ? t(`tableOp.drawer.billStatus.${key}`) : "-";
}

function getPaymentMethods(
  t: TFunction,
): Array<{ value: PaymentMethod; label: string }> {
  return [
    { value: "CASH", label: t("tableOp.payment.methods.cash") },
    {
      value: "CREDIT_MACHINE",
      label: t("tableOp.payment.methods.creditMachine"),
    },
    {
      value: "DEBIT_MACHINE",
      label: t("tableOp.payment.methods.debitMachine"),
    },
    { value: "PIX_EXTERNAL", label: t("tableOp.payment.methods.pixExternal") },
    { value: "VOUCHER", label: t("tableOp.payment.methods.voucher") },
    { value: "COURTESY", label: t("tableOp.payment.methods.courtesy") },
  ];
}

export function TableActionDrawer({
  token,
  table,
  products,
  onRefresh,
}: TableActionDrawerProps) {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { can } = usePermissions();
  const flags = useOperationalFlags(token);
  const { connected: realtimeConnected } = useRealtime();
  const lastTableIdRef = useRef<string | null>(null);
  const [partySize, setPartySize] = useState(2);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("CREDIT_MACHINE");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Pagamento recusado por nao haver caixa aberto: guarda o valor para a
  // escolha (abrir o caixa / mandar para a carteira) mostrar de quanto se trata.
  const [noCashRegister, setNoCashRegister] = useState<{
    amountCents: number;
  } | null>(null);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [reserveDraft, setReserveDraft] = useState(() => ({
    name: "",
    phone: "",
    date: localDateString(),
    time: "20:00",
    partySize: 2,
  }));

  const tableSessionId =
    activeSessionId ??
    table?.currentSessionId ??
    table?.sessions?.[0]?.id ??
    null;
  const sessionQuery = useQuery({
    queryKey: ["table-session-detail", tableSessionId],
    queryFn: () => api.tableSession(token as string, tableSessionId as string),
    enabled: Boolean(token && tableSessionId),
    refetchInterval: realtimeConnected ? false : 3_000,
  });

  const availableProducts = useMemo(
    () =>
      products
        .filter(
          (product) =>
            product.isActive &&
            product.isAvailable &&
            (product.category?.isActive ?? true) &&
            (product.kitchenStation?.isActive ?? true) &&
            (product.type === "SERVICE" || Boolean(product.kitchenStationId)),
        )
        .sort((a, b) => {
          const category =
            (a.category?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
            (b.category?.sortOrder ?? Number.MAX_SAFE_INTEGER);
          return category || a.name.localeCompare(b.name);
        }),
    [products],
  );

  useEffect(() => {
    if (!table) {
      lastTableIdRef.current = null;
      setActiveSessionId(null);
      setCurrentOrder(null);
      return;
    }

    const changed = lastTableIdRef.current !== table.id;
    setActiveSessionId(
      table.currentSessionId ?? table.sessions?.[0]?.id ?? null,
    );

    if (changed) {
      lastTableIdRef.current = table.id;
      setCurrentOrder(null);
      setPaymentAmount("");
      setMessage(null);
      setMobileDetailsOpen(false);
      setPartySize(Math.min(Math.max(table.capacity || 2, 1), 30));
    }
  }, [table]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  if (!table) {
    return (
      <section className="table-service-shell is-empty">
        <ClipboardList size={27} />
        <strong>{t("tableOp.drawer.emptyTitle")}</strong>
        <span>{t("tableOp.drawer.emptyBody")}</span>
      </section>
    );
  }

  const selectedTable = table;
  const session = sessionQuery.data ?? null;
  const bill = session?.bill ?? null;
  const orders = session?.orders ?? [];
  const openOrders = orders.filter((order) => order.status !== "CANCELLED");
  const draftOrder =
    currentOrder?.status === "DRAFT"
      ? currentOrder
      : (openOrders.find((order) => order.status === "DRAFT") ?? null);
  const productionTickets = getProductionTickets(openOrders);
  const readyProductionTickets = productionTickets.filter(
    (ticket) => ticket.status === "READY",
  );
  const readyItemCount =
    readyProductionTickets.reduce(
      (total, ticket) =>
        total +
        (ticket.items ?? []).reduce(
          (ticketTotal, item) =>
            ticketTotal + (item.orderItem?.quantity ?? 1),
          0,
        ),
      0,
    ) || readyProductionTickets.length;
  const productionSummary = getProductionSummary(productionTickets);
  const productionPending = hasPendingProduction(openOrders, productionTickets);
  const remainingCents = getRemainingCents(bill);
  const billStatus = bill?.status ?? "OPEN";
  const billClosed = billStatus === "CLOSED" || Boolean(bill?.closedAt);
  const paymentStage =
    selectedTable.status === "WAITING_PAYMENT" ||
    ["PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID", "CLOSED"].includes(
      billStatus,
    );
  const hasSession = Boolean(tableSessionId);
  const hasConsumption = openOrders.length > 0 || (bill?.totalCents ?? 0) > 0;
  const canRequestBill =
    Boolean(bill?.id) &&
    billStatus === "OPEN" &&
    hasConsumption &&
    !productionPending &&
    can("bill.request_payment");
  const canRegisterPayment =
    Boolean(bill?.id) &&
    remainingCents > 0 &&
    ["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(billStatus) &&
    !productionPending &&
    can("bill.payment.register");
  const canResumeBill =
    Boolean(bill?.id) &&
    ["PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"].includes(billStatus) &&
    !billClosed &&
    can("bill.request_payment");
  const canCloseBill =
    Boolean(bill?.id) &&
    billStatus === "PAID" &&
    remainingCents === 0 &&
    !billClosed &&
    can("bill.close");
  const canCloseSession =
    Boolean(session?.id) &&
    session?.status === "OPEN" &&
    billClosed &&
    !productionPending &&
    can("table.session.close");
  const canCancelEmptySession =
    Boolean(session?.id) &&
    session?.status === "OPEN" &&
    !hasConsumption &&
    !productionPending;
  const canCreateOrder =
    hasSession &&
    billStatus === "OPEN" &&
    !draftOrder &&
    !paymentStage &&
    selectedTable.status !== "BLOCKED" &&
    selectedTable.status !== "DIRTY";
  const canDeliverReadyTickets =
    readyProductionTickets.length > 0 &&
    readyProductionTickets.every((ticket) =>
      ticket.kitchenStation?.type === "BAR"
        ? can("bar.item.ready")
        : can("kitchen.item.ready"),
    );

  async function refreshDrawer() {
    await Promise.all([
      tableSessionId
        ? queryClient.invalidateQueries({
            queryKey: ["table-session-detail", tableSessionId],
          })
        : Promise.resolve(),
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
      queryClient.invalidateQueries({ queryKey: ["bar"] }),
      onRefresh(),
    ]);
  }

  async function runAction<T>(action: () => Promise<T>) {
    if (!token) {
      setMessage(t("tableOp.toasts.sessionExpired"));
      return null;
    }

    setSubmitting(true);
    setMessage(null);
    try {
      const result = await action();
      await refreshDrawer();
      return result;
    } catch (error) {
      setMessage(formatOperationalError(error, t));
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  async function openSession() {
    const created = await runAction(() =>
      api.openTableSession(token as string, {
        tableId: selectedTable.id,
        partySize,
        note: t("tableOp.reasons.sessionOpened", { count: partySize }),
      }),
    );
    if (!created) return;
    setActiveSessionId(created.id);
    setCurrentOrder(null);
    setMessage(t("tableOp.drawer.messages.sessionOpened"));
  }

  async function createReservationForTable() {
    if (!reserveDraft.name.trim()) {
      setMessage(t("tableOp.reserve.nameRequired"));
      return;
    }
    const created = await runAction(() =>
      api.createReservation(token as string, {
        name: reserveDraft.name.trim(),
        phone: reserveDraft.phone.trim() || null,
        partySize: reserveDraft.partySize,
        tableId: selectedTable.id,
        startsAt: new Date(
          `${reserveDraft.date}T${reserveDraft.time}`,
        ).toISOString(),
        durationMinutes: 90,
      }),
    );
    if (!created) return;
    setReserveOpen(false);
    setReserveDraft((draft) => ({ ...draft, name: "", phone: "" }));
    setMessage(t("tableOp.reserve.created", { time: reserveDraft.time }));
  }

  async function createOrder() {
    if (!session?.id && !tableSessionId) return;
    const created = await runAction(() =>
      api.createOrder(
        token as string,
        (session?.id ?? tableSessionId) as string,
      ),
    );
    if (!created) return;
    setCurrentOrder(created);
    setMessage(t("tableOp.drawer.messages.orderCreated"));
  }

  async function addItem(input: {
    productId: string;
    quantity: number;
    notes?: string;
    modifiers: Array<{ modifierId: string; quantity: number }>;
  }) {
    if (!draftOrder) return false;
    const updated = await runAction(() =>
      api.addOrderItem(token as string, draftOrder.id, input),
    );
    if (!updated) return false;
    setCurrentOrder(updated);
    setMessage(t("tableOp.drawer.messages.itemAdded"));
    return true;
  }

  async function sendOrder() {
    if (!draftOrder) return;
    const updated = await runAction(() =>
      api.sendOrder(
        token as string,
        draftOrder.id,
        t("tableOp.reasons.orderSent"),
      ),
    );
    if (!updated) return;
    setCurrentOrder(updated);
    setMessage(t("tableOp.drawer.messages.orderSent"));
  }

  async function cancelDraftOrder() {
    if (!draftOrder) return;
    if (
      (draftOrder.items ?? []).length > 0 &&
      !window.confirm(t("tableOp.confirm.cancelDraft"))
    ) {
      return;
    }

    const cancelled = await runAction(() =>
      api.cancelOrder(token as string, draftOrder.id, {
        reason: t("tableOp.reasons.draftCancelled"),
      }),
    );
    if (!cancelled) return;
    setCurrentOrder(null);
    setMessage(t("tableOp.drawer.messages.orderCancelled"));
  }

  async function requestBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.requestBill(token as string, bill.id, {
        note: t("tableOp.reasons.billRequested"),
      }),
    );
    if (!updated) return;
    setCurrentOrder(null);
    setPaymentAmount("");
    setMessage(t("tableOp.toasts.billRequested"));
  }

  async function resumeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.resumeBill(token as string, bill.id),
    );
    if (!updated) return;
    setPaymentAmount("");
    setMessage(t("tableOp.toasts.billResumed"));
  }

  async function deliverReadyItems() {
    if (!canDeliverReadyTickets) return;
    const delivered = await runAction(async () => {
      await Promise.all(
        readyProductionTickets.map((ticket) =>
          ticket.kitchenStation?.type === "BAR"
            ? api.deliverBarTicket(token as string, ticket.id)
            : api.deliverKitchenTicket(token as string, ticket.id),
        ),
      );
      return true;
    });
    if (!delivered) return;
    setMessage(t("tableOp.toasts.itemsDelivered", { count: readyItemCount }));
  }

  async function setSessionCustomer(customerId: string | null) {
    if (!tableSessionId) return;
    const updated = await runAction(() =>
      api.setTableSessionCustomer(token as string, tableSessionId, customerId),
    );
    if (!updated) return;
    setMessage(
      customerId
        ? t("tableOp.toasts.customerLinked")
        : t("tableOp.toasts.customerRemoved"),
    );
  }

  /**
   * Registrar pagamento.
   *
   * `walletReason` existe para o caso do caixa fechado. Sem ele, o servidor
   * recusa com `CASH_REGISTER_REQUIRED` e a tela abre a escolha em vez de
   * mostrar um erro cru — ver `NoCashRegisterDialog`. Antes disto, o operador
   * com o cliente na frente recebia "abra o caixa ou desative a exigencia nas
   * Configuracoes" e nao tinha o que fazer com o dinheiro na mao.
   */
  async function registerPayment(walletReason?: string) {
    if (!bill?.id) return;
    const parsed = paymentAmount.trim()
      ? parseMoneyInput(paymentAmount, { minCents: 1 })
      : null;
    if (parsed && !parsed.ok) {
      setMessage(t(moneyInputErrorKey(parsed.code)));
      return;
    }
    const amountCents = parsed?.ok ? parsed.cents : remainingCents;
    if (amountCents <= 0) {
      setMessage(t("tableOp.payment.invalidAmount"));
      return;
    }
    if (amountCents > remainingCents) {
      setMessage(
        t("tableOp.payment.overRemainingDetail", {
          amount: formatMoney(remainingCents),
        }),
      );
      return;
    }

    const payment = {
      method: paymentMethod,
      amountCents,
      note: t("tableOp.reasons.paymentRegistered"),
      ...(walletReason ? { walletReason } : {}),
    };

    if (!token) {
      setMessage(t("tableOp.toasts.sessionExpired"));
      return;
    }
    setSubmitting(true);
    setMessage(null);
    let updated: Awaited<ReturnType<typeof api.registerBillPayment>>;
    try {
      updated = await api.registerBillPayment(token, bill.id, payment);
      await refreshDrawer();
    } catch (error) {
      // Este erro NAO e um beco: e uma pergunta. A tela abre a escolha (abrir
      // o caixa ou guardar na carteira) em vez de encerrar a tentativa.
      if (isCashRegisterRequired(error)) {
        setNoCashRegister({ amountCents });
      } else {
        setMessage(formatOperationalError(error, t));
      }
      return;
    } finally {
      setSubmitting(false);
    }

    await api.confirmBillPaymentIntent(
      bill.id,
      payment,
      updated.idempotencyKey,
    );
    setPaymentAmount("");
    setNoCashRegister(null);
    setMessage(
      walletReason
        ? t("tableOp.toasts.paymentToWallet")
        : t("tableOp.toasts.paymentRegistered"),
    );
  }

  function updatePaymentAmount(value: string) {
    setPaymentAmount(value.slice(0, 128));
  }

  async function closeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.closeBill(token as string, bill.id),
    );
    if (!updated) return;
    setMessage(t("tableOp.toasts.billClosed"));
  }

  async function closeSession() {
    if (!session?.id) return;
    const updated = await runAction(() =>
      api.closeTableSession(token as string, session.id, {
        note: t("tableOp.reasons.sessionClosed"),
      }),
    );
    if (!updated) return;
    setActiveSessionId(null);
    setCurrentOrder(null);
    setMessage(t("tableOp.drawer.messages.sessionClosed"));
  }

  async function cancelEmptySession() {
    if (!session?.id) return;
    if (!window.confirm(t("tableOp.confirm.cancelEmptySession"))) {
      return;
    }
    const updated = await runAction(() =>
      api.cancelTableSession(token as string, session.id, {
        reason: t("tableOp.reasons.emptySessionCancelled"),
      }),
    );
    if (!updated) return;
    setActiveSessionId(null);
    setCurrentOrder(null);
    setMessage(t("tableOp.toasts.sessionCancelled"));
  }

  async function updateTableStatus(status: TableStatus, reason: string) {
    if (
      status === "BLOCKED" &&
      !window.confirm(t("tableOp.confirm.blockTable"))
    ) {
      return;
    }
    const updated = await runAction(() =>
      api.updateTableStatus(token as string, selectedTable.id, status, reason),
    );
    if (!updated) return;
    if (status === "AVAILABLE") {
      setActiveSessionId(null);
      setCurrentOrder(null);
    }
    setMessage(reason);
  }

  const mobilePrimaryAction = (() => {
    if (draftOrder) return null;

    if (canDeliverReadyTickets) {
      return {
        label: t("tableOp.drawer.deliverReady", { count: readyItemCount }),
        icon: <PackageCheck size={19} />,
        disabled: submitting,
        run: deliverReadyItems,
      };
    }

    if (selectedTable.status === "BLOCKED") {
      return {
        label: t("tableOp.actions.releaseTable"),
        icon: <Unlock size={19} />,
        disabled: submitting,
        run: () => updateTableStatus("AVAILABLE", t("tableOp.drawer.messages.tableReleased")),
      };
    }

    if (selectedTable.status === "DIRTY") {
      return {
        label: t("tableOp.actions.markClean"),
        icon: <Sparkles size={19} />,
        disabled: submitting,
        run: () =>
          updateTableStatus("AVAILABLE", t("tableOp.toasts.tableCleaned")),
      };
    }

    if (!hasSession) {
      return {
        label: t("tableOp.open.title"),
        icon: <Users size={19} />,
        disabled: submitting,
        run: openSession,
      };
    }

    if (paymentStage) {
      if (canRegisterPayment) {
        return {
          label: t("tableOp.drawer.registerAmount", {
            amount: formatMoney(remainingCents),
          }),
          icon: <CreditCard size={19} />,
          disabled: submitting,
          run: registerPayment,
        };
      }
      if (canCloseBill) {
        return {
          label: t("tableOp.actions.closeBill"),
          icon: <CheckCircle2 size={19} />,
          disabled: submitting,
          run: closeBill,
        };
      }
      if (canCloseSession) {
        return {
          label: t("tableOp.actions.closeSession"),
          icon: <RefreshCcw size={19} />,
          disabled: submitting,
          run: closeSession,
        };
      }
      return null;
    }

    if (canCreateOrder) {
      return {
        label: t("tableOp.actions.newOrder"),
        icon: <Plus size={19} />,
        disabled: submitting,
        run: createOrder,
      };
    }

    if (canRequestBill) {
      return {
        label: t("tableOp.actions.requestBill"),
        icon: <FileText size={19} />,
        disabled: submitting,
        run: requestBill,
      };
    }

    return null;
  })();

  return (
    <section
      className={
        mobilePrimaryAction
          ? "table-service-shell has-mobile-sticky-action"
          : "table-service-shell"
      }
    >
      <header className="table-service-header">
        <div>
          <span>{t("tableOp.drawer.selectedTable")}</span>
          <h3>
            {selectedTable.name ||
              t("tableOp.header.tableFallback", { code: selectedTable.code })}
          </h3>
          <div>
            <b
              className={`table-service-status ${statusClass(selectedTable.status)}`}
            >
              {statusLabel(t, selectedTable.status)}
            </b>
            <span>
              {t("tableOp.drawer.seats", { count: selectedTable.capacity })}
            </span>
            {session && (
              <span>
                {t("tableOp.drawer.peopleElapsed", {
                  count: session.partySize ?? selectedTable.capacity,
                  elapsed: formatElapsed(session.openedAt),
                })}
              </span>
            )}
          </div>
        </div>

        <div className="table-service-header-actions">
          <div className="table-service-totals">
            <span>
              {t("tableOp.header.rounds")} <strong>{openOrders.length}</strong>
            </span>
            <span>
              {t("tableOp.header.bill")}{" "}
              <strong>{formatMoney(bill?.totalCents ?? 0)}</strong>
            </span>
            <span>
              {t("tableOp.conta.remaining")}{" "}
              <strong>{formatMoney(remainingCents)}</strong>
            </span>
          </div>

          {canCreateOrder && (
            <button
              type="button"
              className="table-new-order-button"
              disabled={submitting}
              onClick={() => void createOrder()}
            >
              <Plus size={17} />
              {t("tableOp.actions.newOrder")}
            </button>
          )}
        </div>
      </header>

      {message && (
        <div className="table-service-message" role="status">
          {message}
        </div>
      )}

      <div className="table-service-layout">
        <main className="table-service-main">
          {selectedTable.status === "BLOCKED" ? (
            <StateAction
              icon={<Lock size={23} />}
              eyebrow={t("tableOp.drawer.blockedEyebrow")}
              title={t("tableOp.state.blockedTitle")}
              description={t("tableOp.drawer.blockedBody")}
              actionLabel={t("tableOp.actions.releaseTable")}
              actionIcon={<Unlock size={17} />}
              busy={submitting}
              onAction={() =>
                void updateTableStatus("AVAILABLE", t("tableOp.drawer.messages.tableReleased"))
              }
            />
          ) : selectedTable.status === "DIRTY" ? (
            <StateAction
              icon={<Sparkles size={23} />}
              eyebrow={t("tableOp.drawer.cleaningEyebrow")}
              title={t("tableOp.drawer.dirtyTitle")}
              description={t("tableOp.drawer.dirtyBody")}
              actionLabel={t("tableOp.actions.markClean")}
              actionIcon={<CheckCircle2 size={17} />}
              busy={submitting}
              onAction={() =>
                void updateTableStatus("AVAILABLE", t("tableOp.toasts.tableCleaned"))
              }
            />
          ) : !hasSession ? (
            <section className="table-start-service">
              <div className="table-service-section-title">
                <span>{t("tableOp.open.kicker")}</span>
                <h4>{t("tableOp.open.title")}</h4>
                <p>{t("tableOp.drawer.openBody")}</p>
              </div>
              <div className="table-party-control">
                <label>
                  {t("tableOp.open.people")}
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={partySize}
                    onChange={(event) =>
                      setPartySize(Number(event.target.value))
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void openSession()}
                >
                  <Users size={17} />
                  {t("tableOp.open.title")}
                </button>
              </div>
              <div className="table-start-secondary">
                <button
                  type="button"
                  className="table-secondary-link"
                  disabled={submitting}
                  onClick={() => setReserveOpen((open) => !open)}
                >
                  <CalendarClock size={15} />
                  {reserveOpen
                    ? t("tableOp.reserve.closeForm")
                    : t("tableOp.reserve.open")}
                </button>
                <button
                  type="button"
                  className="table-secondary-link"
                  disabled={submitting}
                  onClick={() =>
                    void updateTableStatus(
                      "BLOCKED",
                      t("tableOp.toasts.tableBlocked"),
                    )
                  }
                >
                  <Lock size={15} />
                  {t("tableOp.actions.blockTable")}
                </button>
              </div>

              {reserveOpen && (
                <div className="table-reserve-form">
                  <div className="table-service-section-title">
                    <span>{t("tableOp.reserve.kicker")}</span>
                    <h4>{t("tableOp.reserve.scheduleTitle")}</h4>
                  </div>
                  <div className="table-reserve-grid">
                    <label className="table-reserve-wide">
                      {t("tableOp.reserve.customer")}
                      <input
                        value={reserveDraft.name}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            name: event.target.value,
                          }))
                        }
                        placeholder={t("tableOp.reserve.namePlaceholder")}
                      />
                    </label>
                    <label>
                      {t("tableOp.reserve.phone")}
                      <input
                        value={reserveDraft.phone}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            phone: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label>
                      {t("tableOp.reserve.people")}
                      <input
                        type="number"
                        min={1}
                        value={reserveDraft.partySize}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            partySize: Number(event.target.value),
                          }))
                        }
                      />
                    </label>
                    <label>
                      {t("tableOp.reserve.date")}
                      <input
                        type="date"
                        value={reserveDraft.date}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            date: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label>
                      {t("tableOp.reserve.time")}
                      <input
                        type="time"
                        value={reserveDraft.time}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            time: event.target.value,
                          }))
                        }
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="table-reserve-submit"
                    disabled={submitting}
                    onClick={() => void createReservationForTable()}
                  >
                    <CalendarClock size={16} />
                    {t("tableOp.reserve.create")}
                  </button>
                </div>
              )}
            </section>
          ) : draftOrder && !paymentStage ? (
            <OrderComposer
              token={token as string}
              products={availableProducts}
              order={draftOrder}
              busy={submitting}
              onAdd={addItem}
              onSend={sendOrder}
              onCancel={cancelDraftOrder}
            />
          ) : paymentStage ? (
            <PaymentWorkspace
              bill={bill}
              remainingCents={remainingCents}
              paymentMethod={paymentMethod}
              paymentAmount={paymentAmount}
              busy={submitting}
              canRegister={canRegisterPayment}
              canResume={canResumeBill}
              canCloseBill={canCloseBill}
              canCloseSession={canCloseSession}
              // Cortesia perdoa ate 100% da conta e agora tem chave propria.
              // Sem esta metade, o operador escolhe "Cortesia" e leva 403 sem
              // explicacao — a autoridade fechada viraria beco sem saida.
              allowCourtesy={flags.allowCourtesy && can("bill.courtesy.apply")}
              onMethodChange={setPaymentMethod}
              onAmountChange={updatePaymentAmount}
              onUseRemaining={() => setPaymentAmount(formatMoney(remainingCents))}
              onClearAmount={() => setPaymentAmount("")}
              onRegister={() => void registerPayment()}
              onResume={() => void resumeBill()}
              onCloseBill={() => void closeBill()}
              onCloseSession={() => void closeSession()}
            />
          ) : productionPending ? (
            <section className="table-production-state">
              <div className="table-service-section-title">
                <span>{t("tableOp.drawer.productionEyebrow")}</span>
                <h4>{t("tableOp.drawer.productionTitle")}</h4>
                <p>{t("tableOp.drawer.productionBody")}</p>
              </div>
              <div className="table-production-metrics">
                <div>
                  <span>{t("tableOp.drawer.kitchen")}</span>
                  <strong>{productionSummary.kitchen}</strong>
                </div>
                <div>
                  <span>{t("tableOp.drawer.bar")}</span>
                  <strong>{productionSummary.bar}</strong>
                </div>
                <div>
                  <span>{t("tableOp.drawer.ready")}</span>
                  <strong>{productionSummary.ready}</strong>
                </div>
              </div>
              {canDeliverReadyTickets && (
                <button
                  type="button"
                  className="table-deliver-ready"
                  disabled={submitting}
                  onClick={() => void deliverReadyItems()}
                >
                  <PackageCheck size={18} />
                  {t("tableOp.drawer.deliverReady", { count: readyItemCount })}
                </button>
              )}
              {canCreateOrder && (
                <button
                  type="button"
                  className="table-production-order-button"
                  disabled={submitting}
                  onClick={() => void createOrder()}
                >
                  <Plus size={17} />
                  {t("tableOp.actions.newOrder")}
                </button>
              )}
              <div className="table-production-note">
                <RefreshCcw size={18} />
                <span>{t("tableOp.drawer.productionNote")}</span>
              </div>
            </section>
          ) : (
            <section className="table-next-actions">
              <div className="table-service-section-title">
                <span>{t("tableOp.drawer.inProgressEyebrow")}</span>
                <h4>{t("tableOp.drawer.nextTitle")}</h4>
                <p>{t("tableOp.drawer.nextBody")}</p>
              </div>
              <div className="table-next-action-grid">
                <button
                  type="button"
                  disabled={submitting || billStatus !== "OPEN"}
                  onClick={() => void createOrder()}
                >
                  <Plus size={20} />
                  <span>
                    <strong>{t("tableOp.actions.newOrder")}</strong>
                    <small>{t("tableOp.drawer.newOrderHint")}</small>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={submitting || !canRequestBill}
                  onClick={() => void requestBill()}
                >
                  <FileText size={20} />
                  <span>
                    <strong>{t("tableOp.actions.closeBill")}</strong>
                    <small>{t("tableOp.drawer.closeBillHint")}</small>
                  </span>
                </button>
              </div>
              {canCancelEmptySession && (
                <button
                  type="button"
                  className="table-secondary-link"
                  disabled={submitting}
                  onClick={() => void cancelEmptySession()}
                >
                  {t("tableOp.actions.cancelEmptySession")}
                </button>
              )}
            </section>
          )}
        </main>

        {hasSession && (
          <button
            type="button"
            className={
              mobileDetailsOpen
                ? "table-mobile-details-toggle is-open"
                : "table-mobile-details-toggle"
            }
            aria-expanded={mobileDetailsOpen}
            onClick={() => setMobileDetailsOpen((open) => !open)}
          >
            <span>{t("tableOp.drawer.mobileSummaryToggle")}</span>
            <ChevronDown size={18} />
          </button>
        )}

        <div
          className={
            mobileDetailsOpen
              ? "table-context-mobile-wrap is-open"
              : "table-context-mobile-wrap"
          }
        >
          <TableContext
            sessionOpenedAt={session?.openedAt}
            partySize={session?.partySize ?? null}
            bill={bill}
            orders={openOrders}
            events={session?.events ?? []}
            token={token}
            hasSession={Boolean(tableSessionId)}
            customer={session?.customer ?? null}
            customerBusy={submitting}
            onSetCustomer={(customerId) => void setSessionCustomer(customerId)}
          />
        </div>
      </div>

      {mobilePrimaryAction && (
        <div className="table-mobile-sticky-action">
          <button
            type="button"
            disabled={mobilePrimaryAction.disabled}
            onClick={() => void mobilePrimaryAction.run()}
          >
            {mobilePrimaryAction.icon}
            {mobilePrimaryAction.label}
          </button>
        </div>
      )}

      <DialogPresence>{noCashRegister && (
        <NoCashRegisterDialog
          amountCents={noCashRegister.amountCents}
          busy={submitting}
          canOpenRegister={can("cash_register.manage")}
          onOpenRegister={() => {
            // Abrir caixa e uma tela propria (valor de abertura, responsavel,
            // turno). Levar o operador ate ela e melhor que replicar aqui um
            // formulario que ele ja conhece de outro lugar.
            setNoCashRegister(null);
            window.location.assign(dashboardSectionPath("cash"));
          }}
          onSendToWallet={(reason) => void registerPayment(reason)}
          onClose={() => setNoCashRegister(null)}
        />
      )}</DialogPresence>
    </section>
  );
}

function StateAction({
  icon,
  eyebrow,
  title,
  description,
  actionLabel,
  actionIcon,
  busy,
  onAction,
}: {
  icon: React.ReactNode;
  eyebrow: string;
  title: string;
  description: string;
  actionLabel: string;
  actionIcon: React.ReactNode;
  busy: boolean;
  onAction: () => void;
}) {
  return (
    <section className="table-state-action">
      <div className="table-state-icon">{icon}</div>
      <span>{eyebrow}</span>
      <h4>{title}</h4>
      <p>{description}</p>
      <button type="button" disabled={busy} onClick={onAction}>
        {actionIcon}
        {actionLabel}
      </button>
    </section>
  );
}

function PaymentWorkspace({
  bill,
  remainingCents,
  paymentMethod,
  paymentAmount,
  busy,
  canRegister,
  canResume,
  canCloseBill,
  canCloseSession,
  allowCourtesy,
  onMethodChange,
  onAmountChange,
  onUseRemaining,
  onClearAmount,
  onRegister,
  onResume,
  onCloseBill,
  onCloseSession,
}: {
  bill: Bill | null;
  remainingCents: number;
  paymentMethod: PaymentMethod;
  paymentAmount: string;
  busy: boolean;
  canRegister: boolean;
  canResume: boolean;
  canCloseBill: boolean;
  canCloseSession: boolean;
  allowCourtesy: boolean;
  onMethodChange: (method: PaymentMethod) => void;
  onAmountChange: (value: string) => void;
  onUseRemaining: () => void;
  onClearAmount: () => void;
  onRegister: () => void;
  onResume: () => void;
  onCloseBill: () => void;
  onCloseSession: () => void;
}) {
  const { t } = useTranslation();
  const paymentMethods = getPaymentMethods(t);
  const status = bill?.status ?? "OPEN";
  const billId = bill?.id ?? null;
  const payments = bill?.payments ?? [];
  const parsedPaymentAmount = paymentAmount
    ? parseMoneyInput(paymentAmount, { minCents: 1 })
    : null;
  const finalReady = status === "PAID" || status === "CLOSED";
  const paymentTitle =
    status === "PAID" || status === "CLOSED"
      ? t("tableOp.drawer.paymentReceivedTitle")
      : t("tableOp.drawer.paymentReceiveTitle");
  const paymentDescription =
    status === "PAID" || status === "CLOSED"
      ? t("tableOp.drawer.paymentReceivedBody")
      : t("tableOp.drawer.paymentReceiveBody");

  return (
    <section className="table-payment-workspace">
      <div className="table-service-section-title">
        <span>{t("tableOp.drawer.paymentEyebrow")}</span>
        <h4>{paymentTitle}</h4>
        <p>{paymentDescription}</p>
      </div>

      <div className="table-payment-total">
        <span>
          {remainingCents > 0
            ? t("tableOp.drawer.remainingLabel")
            : t("tableOp.drawer.settledLabel")}
        </span>
        <strong>{formatMoney(remainingCents)}</strong>
        <small>
          {t("tableOp.drawer.billTotal", {
            amount: formatMoney(bill?.totalCents ?? 0),
          })}
        </small>
      </div>

      {billId && status !== "CANCELLED" && (
        <div className="table-payment-docs">
          <span className="table-payment-docs-label">
            {t("tableOp.drawer.documents")}
          </span>
          <div className="table-payment-docs-actions">
            <PrintButton
              load={(token) => api.documents.preBill(token, billId)}
              escposPath={`bills/${billId}/pre-bill`}
              reference={{ type: "bill", id: billId }}
              permission="document.print_bill"
              label={t("tableOp.conta.preBill")}
              icon={<ReceiptText size={15} />}
            />
            {finalReady && (
              <PrintButton
                load={(token) => api.documents.finalBill(token, billId)}
                escposPath={`bills/${billId}/final-bill`}
                reference={{ type: "bill", id: billId }}
                permission="document.print_bill"
                label={t("tableOp.conta.finalBill")}
                variant="primary"
                icon={<FileText size={15} />}
              />
            )}
          </div>
          {payments.length > 0 && (
            <ul className="table-payment-receipts">
              {payments.map((payment) => (
                <li key={payment.id}>
                  <span>
                    {documentPaymentMethodLabel(payment.method)} ·{" "}
                    {formatMoney(payment.amountCents)}
                  </span>
                  <PrintButton
                    load={(token) =>
                      api.documents.paymentReceipt(token, payment.id)
                    }
                    escposPath={`payments/${payment.id}/receipt`}
                    reference={{ type: "payment", id: payment.id }}
                    permission="document.print_bill"
                    label={t("tableOp.conta.receiptLabel")}
                    variant="chip"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canRegister && (
        <div className="table-payment-entry">
          <div className="table-payment-quick-actions">
            <button type="button" disabled={busy} onClick={onUseRemaining}>
              {t("tableOp.drawer.useRemaining")}
            </button>
            {paymentAmount && (
              <button type="button" disabled={busy} onClick={onClearAmount}>
                {t("tableOp.drawer.clearAmount")}
              </button>
            )}
          </div>
          <div className="table-payment-form">
            <label>
              {t("tableOp.payment.method")}
              <select
                value={paymentMethod}
                onChange={(event) =>
                  onMethodChange(event.target.value as PaymentMethod)
                }
              >
                {paymentMethods
                  .filter((m) => m.value !== "COURTESY" || allowCourtesy)
                  .map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t("tableOp.payment.amountReceived")}
              <input
                value={paymentAmount}
                onChange={(event) => onAmountChange(event.target.value)}
                placeholder={formatMoney(remainingCents)}
                inputMode="decimal"
                aria-invalid={Boolean(
                  parsedPaymentAmount && !parsedPaymentAmount.ok,
                )}
              />
              {parsedPaymentAmount && !parsedPaymentAmount.ok && (
                <small role="alert">
                  {t(moneyInputErrorKey(parsedPaymentAmount.code))}
                </small>
              )}
            </label>
            <button type="button" disabled={busy} onClick={onRegister}>
              <CreditCard size={17} />
              {t("tableOp.actions.registerPayment")}
            </button>
          </div>
        </div>
      )}

      {canResume && (
        <button
          type="button"
          className="table-payment-secondary"
          disabled={busy}
          onClick={onResume}
        >
          <RefreshCcw size={17} />
          {t("tableOp.actions.resumeBill")}
        </button>
      )}

      {canCloseBill && (
        <button
          type="button"
          className="table-payment-primary"
          disabled={busy}
          onClick={onCloseBill}
        >
          <CheckCircle2 size={17} />
          {t("tableOp.actions.closeBill")}
        </button>
      )}

      {canCloseSession && (
        <button
          type="button"
          className="table-payment-primary"
          disabled={busy}
          onClick={onCloseSession}
        >
          <RefreshCcw size={17} />
          {t("tableOp.actions.closeSession")}
        </button>
      )}

      {!canRegister && !canResume && !canCloseBill && !canCloseSession && (
        <div className="table-production-note">
          <AlertTriangle size={18} />
          <span>{t("tableOp.drawer.waitBillUpdate")}</span>
        </div>
      )}
    </section>
  );
}

function TableContext({
  sessionOpenedAt,
  partySize,
  bill,
  orders,
  events,
  token,
  hasSession,
  customer,
  customerBusy,
  onSetCustomer,
}: {
  sessionOpenedAt?: string;
  partySize: number | null;
  bill: Bill | null;
  orders: Order[];
  events: Array<{
    id: string;
    message: string;
    type: string;
    createdAt: string;
  }>;
  token: string | null;
  hasSession: boolean;
  customer: Customer | null;
  customerBusy: boolean;
  onSetCustomer: (customerId: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className="table-service-context">
      <section>
        <header>
          <strong>{t("tableOp.drawer.contextSummary")}</strong>
          <CircleDollarSign size={18} />
        </header>
        <div className="table-context-metrics">
          <div>
            <span>{t("tableOp.header.people")}</span>
            <strong>{partySize ?? "-"}</strong>
          </div>
          <div>
            <span>{t("tableOp.drawer.timeLabel")}</span>
            <strong>{formatElapsed(sessionOpenedAt)}</strong>
          </div>
          <div>
            <span>{t("tableOp.conta.paid")}</span>
            <strong>{formatMoney(bill?.paidCents ?? 0)}</strong>
          </div>
          <div>
            <span>{t("tableOp.header.bill")}</span>
            <strong>{billStatusLabel(t, bill?.status ?? "OPEN")}</strong>
          </div>
        </div>
      </section>

      {hasSession && token && (
        <section className="table-context-customer">
          <header>
            <strong>{t("tableOp.conta.customer")}</strong>
            <Users size={16} />
          </header>
          <SessionCustomerPicker
            token={token}
            customer={customer}
            busy={customerBusy}
            onSelect={onSetCustomer}
          />
        </section>
      )}

      <section>
        <header>
          <strong>{t("tableOp.header.rounds")}</strong>
          <span>{orders.length}</span>
        </header>
        <div className="table-context-orders">
          {orders.length === 0 && <p>{t("tableOp.drawer.noOrders")}</p>}
          {orders.map((order) => (
            <details key={order.id} open={order.status === "DRAFT"}>
              <summary>
                <span>
                  <strong>#{order.id.slice(-4).toUpperCase()}</strong>
                  <small>{orderStatusLabel(t, order.status)}</small>
                </span>
                <b>{formatMoney(getOrderTotal(order))}</b>
              </summary>
              <div>
                {(order.items ?? []).map((item) => (
                  <article key={item.id}>
                    <span>
                      {item.quantity}x{" "}
                      {item.product?.name ??
                        t("tableOp.comanda.productFallback")}
                    </span>
                    <ModifierSummary modifiers={item.modifiers ?? []} />
                    {item.notes && (
                      <small>
                        {t("tableOp.cart.notes", { notes: item.notes })}
                      </small>
                    )}
                  </article>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>

      {events.length > 0 && (
        <details className="table-context-history">
          <summary>{t("tableOp.drawer.recentActivity")}</summary>
          <div>
            {events
              .slice(-5)
              .reverse()
              .map((event) => (
                <span key={event.id}>
                  <small>{formatTime(event.createdAt)}</small>
                  <strong>{event.message || event.type}</strong>
                </span>
              ))}
          </div>
        </details>
      )}
    </aside>
  );
}

function getOrderTotal(order: Order) {
  return (order.items ?? []).reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
}

function formatMoney(cents: number) {
  return formatCurrency(cents);
}

/**
 * O servidor recusou por falta de caixa aberto?
 *
 * A checagem e pelo `code`, nunca pela frase: mensagem e texto para gente e
 * muda com traducao, revisao ou virgula. Um `if` que depende de texto quebra em
 * silencio na primeira reescrita — e aqui quebrar em silencio significa mostrar
 * de novo o beco sem saida que este codigo existe para eliminar.
 */
function formatOperationalError(error: unknown, t: TFunction) {
  const message = operatorErrorMessage(
    error,
    t,
    t("tableOp.toasts.operationalError"),
  );
  return message.replace(/Restante:\s*(\d+)(?![\d,.])/i, (_, cents) => {
    return `Restante: ${formatMoney(Number(cents))}`;
  });
}

function formatTime(value?: string | null) {
  if (!value) return "-";
  return fmtTime(value);
}

function formatElapsed(value?: string | null) {
  if (!value) return "-";
  const elapsed = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60000),
  );
  // "0 min" nao e uma duracao: e o relogio antes de comecar a contar.
  if (elapsed < 1) return i18n.t("ui.time.underMinute");
  if (elapsed < 60) return `${elapsed} min`;
  const hours = Math.floor(elapsed / 60);
  const minutes = elapsed % 60;
  return minutes ? `${hours}h ${minutes}min` : `${hours}h`;
}

function statusClass(status: string) {
  return `table-status-${status.toLowerCase().replaceAll("_", "-")}`;
}

function localDateString() {
  return currentBranchDateKey();
}
