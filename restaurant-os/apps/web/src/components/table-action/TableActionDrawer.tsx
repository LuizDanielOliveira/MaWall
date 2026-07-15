import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCurrency, formatTime as fmtTime } from "../../ui/formatters";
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
import { SessionCustomerPicker } from "./SessionCustomerPicker";
import { usePermissions } from "../../auth/permissions";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel as documentPaymentMethodLabel } from "../documents/documents.utils";
import { OrderComposer } from "./OrderComposer";
import { useRealtime } from "../../realtime/RealtimeProvider";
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

const statusLabel: Record<string, string> = {
  AVAILABLE: "Disponível",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Chamando atendimento",
  ORDER_IN_PROGRESS: "Pedido em preparo",
  WAITING_PAYMENT: "Aguardando pagamento",
  DIRTY: "Suja",
  BLOCKED: "Bloqueada",
};

const orderStatusLabel: Record<string, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  PARTIALLY_READY: "Parcialmente pronto",
  READY: "Pronto",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
};

const billStatusLabel: Record<string, string> = {
  OPEN: "Aberta",
  PAYMENT_REQUESTED: "Conta solicitada",
  PARTIALLY_PAID: "Parcialmente paga",
  PAID: "Paga",
  CLOSED: "Fechada",
  CANCELLED: "Cancelada",
};

const paymentMethods: Array<{ value: PaymentMethod; label: string }> = [
  { value: "CASH", label: "Dinheiro" },
  { value: "CREDIT_MACHINE", label: "Crédito na maquininha" },
  { value: "DEBIT_MACHINE", label: "Débito na maquininha" },
  { value: "PIX_EXTERNAL", label: "Pix externo" },
  { value: "VOUCHER", label: "Voucher" },
  { value: "COURTESY", label: "Cortesia" },
];

export function TableActionDrawer({
  token,
  table,
  products,
  onRefresh,
}: TableActionDrawerProps) {
  const queryClient = useQueryClient();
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
        <strong>Selecione uma mesa</strong>
        <span>O atendimento completo aparecerá aqui, sem sair do mapa.</span>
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
      setMessage("Sessão expirada. Faça login novamente.");
      return null;
    }

    setSubmitting(true);
    setMessage(null);
    try {
      const result = await action();
      await refreshDrawer();
      return result;
    } catch (error) {
      setMessage(formatOperationalError(error));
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
        note: `Atendimento aberto pelo mapa para ${partySize} pessoa(s)`,
      }),
    );
    if (!created) return;
    setActiveSessionId(created.id);
    setCurrentOrder(null);
    setMessage("Atendimento aberto.");
  }

  async function createReservationForTable() {
    if (!reserveDraft.name.trim()) {
      setMessage("Informe o nome de quem reservou.");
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
    setMessage(`Reserva criada para ${reserveDraft.time}.`);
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
    setMessage("Pedido pronto para receber itens.");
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
    setMessage("Item adicionado ao pedido.");
    return true;
  }

  async function sendOrder() {
    if (!draftOrder) return;
    const updated = await runAction(() =>
      api.sendOrder(
        token as string,
        draftOrder.id,
        "Pedido enviado pelo mapa operacional",
      ),
    );
    if (!updated) return;
    setCurrentOrder(updated);
    setMessage("Pedido enviado para preparo.");
  }

  async function cancelDraftOrder() {
    if (!draftOrder) return;
    if (
      (draftOrder.items ?? []).length > 0 &&
      !window.confirm("Cancelar este pedido em rascunho?")
    ) {
      return;
    }

    const cancelled = await runAction(() =>
      api.cancelOrder(token as string, draftOrder.id, {
        reason: "Pedido em rascunho cancelado pelo mapa operacional",
      }),
    );
    if (!cancelled) return;
    setCurrentOrder(null);
    setMessage("Pedido cancelado. Atendimento mantido aberto.");
  }

  async function requestBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.requestBill(token as string, bill.id, {
        note: "Conta solicitada pelo mapa operacional",
      }),
    );
    if (!updated) return;
    setCurrentOrder(null);
    setPaymentAmount("");
    setMessage("Fechamento aberto. Registre o pagamento para concluir.");
  }

  async function resumeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.resumeBill(token as string, bill.id),
    );
    if (!updated) return;
    setPaymentAmount("");
    setMessage("Conta retomada para novo consumo.");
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
    setMessage(
      readyItemCount === 1
        ? "Item entregue à mesa."
        : `${readyItemCount} itens entregues à mesa.`,
    );
  }

  async function setSessionCustomer(customerId: string | null) {
    if (!tableSessionId) return;
    const updated = await runAction(() =>
      api.setTableSessionCustomer(token as string, tableSessionId, customerId),
    );
    if (!updated) return;
    setMessage(
      customerId ? "Cliente vinculado à mesa." : "Cliente removido da mesa.",
    );
  }

  async function registerPayment() {
    if (!bill?.id) return;
    const amountCents = paymentAmount.trim()
      ? parseMoneyToCents(paymentAmount)
      : remainingCents;
    if (amountCents <= 0) {
      setMessage("Informe um valor de pagamento válido.");
      return;
    }
    if (amountCents > remainingCents) {
      setMessage(
        `Pagamento maior que o valor restante. Restante: ${formatMoney(remainingCents)}.`,
      );
      return;
    }

    const payment = {
      method: paymentMethod,
      amountCents,
      note: "Pagamento externo registrado pelo mapa operacional",
    };
    const updated = await runAction(() =>
      api.registerBillPayment(token as string, bill.id, payment),
    );
    if (!updated) return;
    await api.confirmBillPaymentIntent(
      bill.id,
      payment,
      updated.idempotencyKey,
    );
    setPaymentAmount("");
    setMessage("Pagamento registrado.");
  }

  function updatePaymentAmount(value: string) {
    setPaymentAmount(value.replace(/[^\d,.]/g, "").slice(0, 14));
  }

  async function closeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.closeBill(token as string, bill.id),
    );
    if (!updated) return;
    setMessage("Conta fechada. Encerre o atendimento.");
  }

  async function closeSession() {
    if (!session?.id) return;
    const updated = await runAction(() =>
      api.closeTableSession(token as string, session.id, {
        note: "Atendimento encerrado pelo mapa operacional",
      }),
    );
    if (!updated) return;
    setActiveSessionId(null);
    setCurrentOrder(null);
    setMessage("Atendimento encerrado. Mesa enviada para limpeza.");
  }

  async function cancelEmptySession() {
    if (!session?.id) return;
    if (
      !window.confirm(
        "Cancelar este atendimento sem consumo? Esta ação não pode ser desfeita.",
      )
    ) {
      return;
    }
    const updated = await runAction(() =>
      api.cancelTableSession(token as string, session.id, {
        reason: "Atendimento sem consumo cancelado pelo mapa",
      }),
    );
    if (!updated) return;
    setActiveSessionId(null);
    setCurrentOrder(null);
    setMessage("Atendimento cancelado.");
  }

  async function updateTableStatus(status: TableStatus, reason: string) {
    if (
      status === "BLOCKED" &&
      !window.confirm("Bloquear esta mesa e retirá-la da operação?")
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
        label:
          readyItemCount === 1
            ? "Entregar item pronto"
            : `Entregar ${readyItemCount} itens prontos`,
        icon: <PackageCheck size={19} />,
        disabled: submitting,
        run: deliverReadyItems,
      };
    }

    if (selectedTable.status === "BLOCKED") {
      return {
        label: "Liberar mesa",
        icon: <Unlock size={19} />,
        disabled: submitting,
        run: () => updateTableStatus("AVAILABLE", "Mesa liberada."),
      };
    }

    if (selectedTable.status === "DIRTY") {
      return {
        label: "Marcar como limpa",
        icon: <Sparkles size={19} />,
        disabled: submitting,
        run: () =>
          updateTableStatus("AVAILABLE", "Mesa limpa e disponível."),
      };
    }

    if (!hasSession) {
      return {
        label: "Abrir atendimento",
        icon: <Users size={19} />,
        disabled: submitting,
        run: openSession,
      };
    }

    if (paymentStage) {
      if (canRegisterPayment) {
        return {
          label: `Registrar ${formatMoney(remainingCents)}`,
          icon: <CreditCard size={19} />,
          disabled: submitting,
          run: registerPayment,
        };
      }
      if (canCloseBill) {
        return {
          label: "Fechar conta",
          icon: <CheckCircle2 size={19} />,
          disabled: submitting,
          run: closeBill,
        };
      }
      if (canCloseSession) {
        return {
          label: "Encerrar atendimento",
          icon: <RefreshCcw size={19} />,
          disabled: submitting,
          run: closeSession,
        };
      }
      return null;
    }

    if (canCreateOrder) {
      return {
        label: "Novo pedido",
        icon: <Plus size={19} />,
        disabled: submitting,
        run: createOrder,
      };
    }

    if (canRequestBill) {
      return {
        label: "Fechar conta",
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
          <span>Mesa selecionada</span>
          <h3>{selectedTable.name || `Mesa ${selectedTable.code}`}</h3>
          <div>
            <b
              className={`table-service-status ${statusClass(selectedTable.status)}`}
            >
              {statusLabel[selectedTable.status] ?? selectedTable.status}
            </b>
            <span>{selectedTable.capacity} lugares</span>
            {session && (
              <span>
                {session.partySize ?? selectedTable.capacity} pessoas ·{" "}
                {formatElapsed(session.openedAt)}
              </span>
            )}
          </div>
        </div>

        <div className="table-service-header-actions">
          <div className="table-service-totals">
            <span>
              Pedidos <strong>{openOrders.length}</strong>
            </span>
            <span>
              Conta <strong>{formatMoney(bill?.totalCents ?? 0)}</strong>
            </span>
            <span>
              Restante <strong>{formatMoney(remainingCents)}</strong>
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
              Novo pedido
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
              eyebrow="Mesa indisponível"
              title="Mesa bloqueada"
              description="Libere a mesa quando ela puder voltar à operação."
              actionLabel="Liberar mesa"
              actionIcon={<Unlock size={17} />}
              busy={submitting}
              onAction={() =>
                void updateTableStatus("AVAILABLE", "Mesa liberada.")
              }
            />
          ) : selectedTable.status === "DIRTY" ? (
            <StateAction
              icon={<Sparkles size={23} />}
              eyebrow="Limpeza"
              title="Preparar para o próximo atendimento"
              description="Confirme a limpeza para deixar a mesa disponível."
              actionLabel="Marcar como limpa"
              actionIcon={<CheckCircle2 size={17} />}
              busy={submitting}
              onAction={() =>
                void updateTableStatus("AVAILABLE", "Mesa limpa e disponível.")
              }
            />
          ) : !hasSession ? (
            <section className="table-start-service">
              <div className="table-service-section-title">
                <span>Próxima ação</span>
                <h4>Abrir atendimento</h4>
                <p>Informe quantas pessoas estão na mesa para começar.</p>
              </div>
              <div className="table-party-control">
                <label>
                  Pessoas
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
                  Abrir atendimento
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
                  {reserveOpen ? "Fechar reserva" : "Reservar mesa"}
                </button>
                <button
                  type="button"
                  className="table-secondary-link"
                  disabled={submitting}
                  onClick={() =>
                    void updateTableStatus("BLOCKED", "Mesa bloqueada.")
                  }
                >
                  <Lock size={15} />
                  Bloquear mesa
                </button>
              </div>

              {reserveOpen && (
                <div className="table-reserve-form">
                  <div className="table-service-section-title">
                    <span>Reserva nesta mesa</span>
                    <h4>Agendar chegada</h4>
                  </div>
                  <div className="table-reserve-grid">
                    <label className="table-reserve-wide">
                      Cliente
                      <input
                        value={reserveDraft.name}
                        onChange={(event) =>
                          setReserveDraft((draft) => ({
                            ...draft,
                            name: event.target.value,
                          }))
                        }
                        placeholder="Nome de quem reservou"
                      />
                    </label>
                    <label>
                      Telefone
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
                      Pessoas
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
                      Data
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
                      Hora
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
                    Criar reserva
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
              allowCourtesy={flags.allowCourtesy}
              onMethodChange={setPaymentMethod}
              onAmountChange={updatePaymentAmount}
              onUseRemaining={() =>
                setPaymentAmount(formatInputMoney(remainingCents))
              }
              onClearAmount={() => setPaymentAmount("")}
              onRegister={() => void registerPayment()}
              onResume={() => void resumeBill()}
              onCloseBill={() => void closeBill()}
              onCloseSession={() => void closeSession()}
            />
          ) : productionPending ? (
            <section className="table-production-state">
              <div className="table-service-section-title">
                <span>Produção</span>
                <h4>Pedido em preparo</h4>
                <p>
                  Cozinha e bar atualizam esta mesa automaticamente. Novas
                  rodadas continuam liberadas.
                </p>
              </div>
              <div className="table-production-metrics">
                <div>
                  <span>Cozinha</span>
                  <strong>{productionSummary.kitchen}</strong>
                </div>
                <div>
                  <span>Bar</span>
                  <strong>{productionSummary.bar}</strong>
                </div>
                <div>
                  <span>Prontos</span>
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
                  {readyItemCount === 1
                    ? "Entregar item pronto"
                    : `Entregar ${readyItemCount} itens prontos`}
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
                  Novo pedido
                </button>
              )}
              <div className="table-production-note">
                <RefreshCcw size={18} />
                <span>
                  Você pode lançar outro pedido agora. A conta fica disponível
                  quando todos os itens forem entregues.
                </span>
              </div>
            </section>
          ) : (
            <section className="table-next-actions">
              <div className="table-service-section-title">
                <span>Atendimento em andamento</span>
                <h4>O que a mesa precisa agora?</h4>
                <p>Continue o consumo ou avance para o fechamento.</p>
              </div>
              <div className="table-next-action-grid">
                <button
                  type="button"
                  disabled={submitting || billStatus !== "OPEN"}
                  onClick={() => void createOrder()}
                >
                  <Plus size={20} />
                  <span>
                    <strong>Novo pedido</strong>
                    <small>Adicionar produtos à mesa</small>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={submitting || !canRequestBill}
                  onClick={() => void requestBill()}
                >
                  <FileText size={20} />
                  <span>
                    <strong>Fechar conta</strong>
                    <small>Encerrar o consumo da mesa</small>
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
                  Cancelar atendimento sem consumo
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
            <span>Resumo e pedidos da mesa</span>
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
  const status = bill?.status ?? "OPEN";
  const billId = bill?.id ?? null;
  const payments = bill?.payments ?? [];
  const finalReady = status === "PAID" || status === "CLOSED";
  const paymentTitle =
    status === "PAID" || status === "CLOSED"
      ? "Pagamento recebido"
      : "Receber pagamento";
  const paymentDescription =
    status === "PAID" || status === "CLOSED"
      ? "Conferência concluída. Feche a conta e encerre o atendimento."
      : "Registre o recebimento real feito na maquininha, dinheiro ou Pix.";

  return (
    <section className="table-payment-workspace">
      <div className="table-service-section-title">
        <span>Fechamento</span>
        <h4>{paymentTitle}</h4>
        <p>{paymentDescription}</p>
      </div>

      <div className="table-payment-total">
        <span>{remainingCents > 0 ? "Valor restante" : "Conta quitada"}</span>
        <strong>{formatMoney(remainingCents)}</strong>
        <small>Total da conta: {formatMoney(bill?.totalCents ?? 0)}</small>
      </div>

      {billId && status !== "CANCELLED" && (
        <div className="table-payment-docs">
          <span className="table-payment-docs-label">Documentos</span>
          <div className="table-payment-docs-actions">
            <PrintButton
              load={(token) => api.documents.preBill(token, billId)}
              reference={{ type: "bill", id: billId }}
              permission="document.print_bill"
              label="Pré-conta"
              icon={<ReceiptText size={15} />}
            />
            {finalReady && (
              <PrintButton
                load={(token) => api.documents.finalBill(token, billId)}
                reference={{ type: "bill", id: billId }}
                permission="document.print_bill"
                label="Conta final"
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
                    reference={{ type: "payment", id: payment.id }}
                    permission="document.print_bill"
                    label="Recibo"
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
              Receber restante
            </button>
            {paymentAmount && (
              <button type="button" disabled={busy} onClick={onClearAmount}>
                Limpar valor
              </button>
            )}
          </div>
          <div className="table-payment-form">
            <label>
              Forma de pagamento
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
              Valor recebido
              <input
                value={paymentAmount}
                onChange={(event) => onAmountChange(event.target.value)}
                placeholder={formatMoney(remainingCents)}
                inputMode="decimal"
              />
            </label>
            <button type="button" disabled={busy} onClick={onRegister}>
              <CreditCard size={17} />
              Registrar pagamento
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
          Retomar consumo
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
          Fechar conta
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
          Encerrar atendimento
        </button>
      )}

      {!canRegister && !canResume && !canCloseBill && !canCloseSession && (
        <div className="table-production-note">
          <AlertTriangle size={18} />
          <span>Aguarde a atualização da conta para continuar.</span>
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
  return (
    <aside className="table-service-context">
      <section>
        <header>
          <strong>Resumo da mesa</strong>
          <CircleDollarSign size={18} />
        </header>
        <div className="table-context-metrics">
          <div>
            <span>Pessoas</span>
            <strong>{partySize ?? "-"}</strong>
          </div>
          <div>
            <span>Tempo</span>
            <strong>{formatElapsed(sessionOpenedAt)}</strong>
          </div>
          <div>
            <span>Pago</span>
            <strong>{formatMoney(bill?.paidCents ?? 0)}</strong>
          </div>
          <div>
            <span>Conta</span>
            <strong>{billStatusLabel[bill?.status ?? "OPEN"] ?? "-"}</strong>
          </div>
        </div>
      </section>

      {hasSession && token && (
        <section className="table-context-customer">
          <header>
            <strong>Cliente</strong>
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
          <strong>Pedidos</strong>
          <span>{orders.length}</span>
        </header>
        <div className="table-context-orders">
          {orders.length === 0 && <p>Nenhum pedido nesta mesa.</p>}
          {orders.map((order) => (
            <details key={order.id} open={order.status === "DRAFT"}>
              <summary>
                <span>
                  <strong>#{order.id.slice(-4).toUpperCase()}</strong>
                  <small>
                    {orderStatusLabel[order.status] ?? order.status}
                  </small>
                </span>
                <b>{formatMoney(getOrderTotal(order))}</b>
              </summary>
              <div>
                {(order.items ?? []).map((item) => (
                  <article key={item.id}>
                    <span>
                      {item.quantity}x {item.product?.name ?? "Produto"}
                    </span>
                    <ModifierSummary modifiers={item.modifiers ?? []} />
                    {item.notes && <small>Obs: {item.notes}</small>}
                  </article>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>

      {events.length > 0 && (
        <details className="table-context-history">
          <summary>Últimas atividades</summary>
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

function formatInputMoney(cents: number) {
  return (Math.max(cents, 0) / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatOperationalError(error: unknown) {
  const message = error instanceof Error ? error.message : "Erro operacional";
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
  if (elapsed < 60) return `${elapsed} min`;
  const hours = Math.floor(elapsed / 60);
  const minutes = elapsed % 60;
  return minutes ? `${hours}h ${minutes}min` : `${hours}h`;
}

function parseMoneyToCents(value: string) {
  const parsed = Number(
    value
      .replace(/\s/g, "")
      .replace("R$", "")
      .replace(/\./g, "")
      .replace(",", ".")
      .replace(/[^\d.]/g, ""),
  );
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

function statusClass(status: string) {
  return `table-status-${status.toLowerCase().replaceAll("_", "-")}`;
}

function localDateString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}
