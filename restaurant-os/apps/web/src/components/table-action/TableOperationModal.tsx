/* -------------------------------------------------------------------------- */
/* Modal "Operação da mesa" — redesign (Claude Design 2026-07).                */
/* Um único modal para toda a operação da mesa:                                */
/*   livre → abrir atendimento (stepper de pessoas, reservar, bloquear)       */
/*   suja/bloqueada → ação única centralizada                                  */
/*   com sessão → abas Comanda (cardápio + pedido real) e Conta (fechamento)  */
/* Todos os fluxos usam as APIs reais (sessão/pedido/modificadores/conta/     */
/* pagamento/documentos/cliente) — nada simulado.                              */
/* -------------------------------------------------------------------------- */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Lock,
  Minus,
  PackageCheck,
  Plus,
  ReceiptText,
  RefreshCcw,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import "./table-operation-v2.css";
import {
  api,
  type Order,
  type OrderItem,
  type PaymentMethod,
  type Product,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import {
  formatCurrency,
  formatElapsed,
  minutesSince,
} from "../../ui/formatters";
import { usePermissions } from "../../auth/permissions";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { useRealtime } from "../../realtime/RealtimeProvider";
import { ModifierSelector } from "../modifiers/ModifierSelector";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import type { ModifierSelection } from "../modifiers/modifiers.types";
import {
  getActiveProductModifierGroups,
  getModifierSelectionError,
  getSelectedModifiersTotal,
} from "../modifiers/modifiers.utils";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel as documentPaymentMethodLabel } from "../documents/documents.utils";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { SessionCustomerPicker } from "./SessionCustomerPicker";
import {
  getProductionTickets,
  getRemainingCents,
  hasPendingProduction,
} from "./table-action.utils";

type TableOperationModalProps = {
  token: string | null;
  table: RestaurantTable;
  products: Product[];
  /** Decisão da IA que trouxe o operador até aqui → ação concluída vira ACCEPTED. */
  aiDecisionId?: string | null;
  onClose: () => void;
  onRefresh: () => Promise<void> | void;
};

const statusLabel: Record<TableStatus, string> = {
  AVAILABLE: "Livre",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Chamando",
  ORDER_IN_PROGRESS: "Em preparo",
  WAITING_PAYMENT: "Pagamento",
  DIRTY: "Suja",
  BLOCKED: "Bloqueada",
};

const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--st-available)",
  OCCUPIED: "var(--st-occupied)",
  WAITING_SERVICE: "var(--st-service)",
  ORDER_IN_PROGRESS: "var(--st-progress)",
  WAITING_PAYMENT: "var(--st-payment)",
  DIRTY: "var(--st-dirty)",
  BLOCKED: "var(--st-blocked)",
};

const paymentMethods: Array<{ value: PaymentMethod; label: string }> = [
  { value: "CASH", label: "Dinheiro" },
  { value: "CREDIT_MACHINE", label: "Crédito na maquininha" },
  { value: "DEBIT_MACHINE", label: "Débito na maquininha" },
  { value: "PIX_EXTERNAL", label: "Pix externo" },
  { value: "VOUCHER", label: "Voucher" },
  { value: "COURTESY", label: "Cortesia" },
];

/* Tiles pastéis dos itens do cardápio — determinístico por id. */
const PRODUCT_TILES = [
  ["var(--accent-soft)", "var(--accent-strong)"],
  ["var(--success-soft)", "var(--success)"],
  ["var(--warning-soft)", "var(--warning)"],
  ["var(--info-soft)", "var(--info)"],
  ["var(--danger-soft)", "var(--danger)"],
  ["var(--surface-2)", "var(--text-soft)"],
] as const;

function productTile(id: string) {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) | 0;
  }
  return PRODUCT_TILES[Math.abs(hash) % PRODUCT_TILES.length];
}

function productInitials(name: string) {
  const words = name
    .replace(/[^\p{L}\s]/gu, "")
    .trim()
    .split(/\s+/);
  return (
    (((words[0] ?? "")[0] ?? "") + ((words[1] ?? "")[0] ?? "")).toUpperCase() ||
    "?"
  );
}

export function TableOperationModal({
  token,
  table,
  products,
  aiDecisionId = null,
  onClose,
  onRefresh,
}: TableOperationModalProps) {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const flags = useOperationalFlags(token);
  const { connected: realtimeConnected } = useRealtime();

  const [partySize, setPartySize] = useState(() =>
    Math.min(Math.max(table.capacity || 2, 1), 30),
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    table.currentSessionId ?? table.sessions?.[0]?.id ?? null,
  );
  const [workTab, setWorkTab] = useState<"comanda" | "conta" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [reserveDraft, setReserveDraft] = useState(() => ({
    name: "",
    phone: "",
    date: localDateString(),
    time: "20:00",
    partySize: 2,
  }));
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("CREDIT_MACHINE");
  const [paymentAmount, setPaymentAmount] = useState("");

  // Personalização de item (modificadores).
  const [customizingProductId, setCustomizingProductId] = useState<
    string | null
  >(null);
  const [customQty, setCustomQty] = useState(1);
  const [customNotes, setCustomNotes] = useState("");
  const [selections, setSelections] = useState<ModifierSelection[]>([]);
  const [selectionsTouched, setSelectionsTouched] = useState(false);

  const [menuSearch, setMenuSearch] = useState("");
  const [categoryId, setCategoryId] = useState("ALL");

  const lastTableIdRef = useRef(table.id);
  const dialogRef = useRef<HTMLDivElement>(null);
  const customizerRef = useRef<HTMLDivElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  useDialogLifecycle(
    customizerRef,
    () => setCustomizingProductId(null),
    Boolean(customizingProductId),
  );
  useEffect(() => {
    if (lastTableIdRef.current === table.id) return;
    lastTableIdRef.current = table.id;
    setActiveSessionId(
      table.currentSessionId ?? table.sessions?.[0]?.id ?? null,
    );
    setWorkTab(null);
    setPartySize(Math.min(Math.max(table.capacity || 2, 1), 30));
    setPaymentAmount("");
    setCustomizingProductId(null);
    setMenuSearch("");
    setCategoryId("ALL");
  }, [table]);

  useEffect(() => {
    setActiveSessionId(
      (current) =>
        current ?? table.currentSessionId ?? table.sessions?.[0]?.id ?? null,
    );
  }, [table]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const tableSessionId =
    activeSessionId ??
    table.currentSessionId ??
    table.sessions?.[0]?.id ??
    null;

  const sessionQuery = useQuery({
    queryKey: ["table-session-detail", tableSessionId],
    queryFn: () => api.tableSession(token as string, tableSessionId as string),
    enabled: Boolean(token && tableSessionId),
    refetchInterval: realtimeConnected ? false : 3_000,
  });

  const session = sessionQuery.data ?? null;
  const bill = session?.bill ?? null;
  const orders = session?.orders ?? [];
  const openOrders = orders.filter((order) => order.status !== "CANCELLED");
  const draftOrder =
    openOrders.find((order) => order.status === "DRAFT") ?? null;
  const sentOrders = openOrders.filter((order) => order.status !== "DRAFT");
  const productionTickets = getProductionTickets(openOrders);
  const readyProductionTickets = productionTickets.filter(
    (ticket) => ticket.status === "READY",
  );
  const productionPending = hasPendingProduction(openOrders, productionTickets);
  const remainingCents = getRemainingCents(bill);
  const billStatus = bill?.status ?? "OPEN";
  const billClosed = billStatus === "CLOSED" || Boolean(bill?.closedAt);
  const paymentStage =
    table.status === "WAITING_PAYMENT" ||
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
  const canAddItems =
    hasSession &&
    billStatus === "OPEN" &&
    !paymentStage &&
    table.status !== "BLOCKED" &&
    table.status !== "DIRTY";
  const canDeliverReadyTickets =
    readyProductionTickets.length > 0 &&
    readyProductionTickets.every((ticket) =>
      ticket.kitchenStation?.type === "BAR"
        ? can("bar.item.ready")
        : can("kitchen.item.ready"),
    );

  const readyItemCount =
    readyProductionTickets.reduce(
      (total, ticket) =>
        total +
        (ticket.items ?? []).reduce(
          (ticketTotal, item) => ticketTotal + (item.orderItem?.quantity ?? 1),
          0,
        ),
      0,
    ) || readyProductionTickets.length;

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

  const categories = useMemo(() => {
    const byId = new Map<string, string>();
    availableProducts.forEach((product) => {
      if (product.category?.id && product.category.name) {
        byId.set(product.category.id, product.category.name);
      }
    });
    return [...byId.entries()];
  }, [availableProducts]);

  const filteredProducts = useMemo(() => {
    const term = menuSearch.trim().toLocaleLowerCase();
    return availableProducts.filter((product) => {
      if (categoryId !== "ALL" && product.categoryId !== categoryId)
        return false;
      return (
        !term ||
        product.name.toLocaleLowerCase().includes(term) ||
        (product.description ?? "").toLocaleLowerCase().includes(term) ||
        product.category?.name.toLocaleLowerCase().includes(term)
      );
    });
  }, [availableProducts, categoryId, menuSearch]);

  // Detalhe do produto em personalização (traz grupos de modificadores completos).
  const customizingQuery = useQuery({
    queryKey: ["product-detail", customizingProductId],
    queryFn: () => api.product(token as string, customizingProductId as string),
    enabled: Boolean(token && customizingProductId),
  });
  const customizingProduct = customizingQuery.data ?? null;
  const modifierGroups = getActiveProductModifierGroups(
    customizingProduct?.modifierGroups,
  ).sort(
    (left, right) =>
      Number(right.isRequired || right.minSelected > 0) -
      Number(left.isRequired || left.minSelected > 0),
  );
  const modifierErrors = modifierGroups
    .map((group) => getModifierSelectionError(group, selections))
    .filter(Boolean);
  const modifiersTotal = getSelectedModifiersTotal(modifierGroups, selections);
  const customUnitCents =
    (customizingProduct?.priceCents ?? 0) + modifiersTotal;

  useEffect(() => {
    setCustomQty(1);
    setCustomNotes("");
    setSelections([]);
    setSelectionsTouched(false);
  }, [customizingProductId]);

  const activeTab: "comanda" | "conta" =
    workTab ?? (paymentStage || billClosed ? "conta" : "comanda");

  function handleWorkTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentTab: "comanda" | "conta",
  ) {
    const tabs = ["comanda", "conta"] as const;
    const currentIndex = tabs.indexOf(currentTab);
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setWorkTab(nextTab);
    window.requestAnimationFrame(() =>
      document
        .getElementById(`table-operation-tab-${nextTab}`)
        ?.focus({ preventScroll: true }),
    );
  }

  const tone = statusToneVar[table.status];
  const tableName = table.name ?? `Mesa ${table.code}`;
  const areaName = table.floorArea?.name ?? "Salão principal";
  const elapsedLabel = session
    ? formatElapsed(minutesSince(session.openedAt))
    : null;

  async function refreshAll() {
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

  // Feedback IMPLÍCITO para a IA: se a abertura veio de uma recomendação do
  // cérebro e o operador concluiu uma ação resolutiva aqui, a decisão vira
  // ACCEPTED — é assim que a operação real ensina o aprendizado da filial.
  const aiFeedbackSentRef = useRef(false);
  function recordAiResolution() {
    if (!aiDecisionId || aiFeedbackSentRef.current || !token) return;
    if (!can("report.view")) return;
    aiFeedbackSentRef.current = true;
    api
      .assistantFeedback(token, {
        decisionLogId: aiDecisionId,
        verdict: "ACCEPTED",
        note: `Resolvido pela operação no mapa do salão (${tableName})`,
      })
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
        queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
      })
      .catch(() => {
        aiFeedbackSentRef.current = false;
      });
  }

  async function runAction<T>(action: () => Promise<T>): Promise<T | null> {
    if (!token) {
      setToast("Sessão expirada. Faça login novamente.");
      return null;
    }
    setSubmitting(true);
    try {
      const result = await action();
      await refreshAll();
      return result;
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Erro operacional");
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  /* ----- Ações: abrir / reservar / bloquear / limpar ----------------------- */

  async function openSession() {
    const created = await runAction(() =>
      api.openTableSession(token as string, {
        tableId: table.id,
        partySize,
        note: `Atendimento aberto pelo mapa para ${partySize} pessoa(s)`,
      }),
    );
    if (!created) return;
    recordAiResolution();
    setActiveSessionId(created.id);
    setWorkTab("comanda");
    setToast("Mesa aberta · pronto para o pedido");
  }

  async function createReservationForTable() {
    if (!reserveDraft.name.trim()) {
      setToast("Informe o nome de quem reservou.");
      return;
    }
    const created = await runAction(() =>
      api.createReservation(token as string, {
        name: reserveDraft.name.trim(),
        phone: reserveDraft.phone.trim() || null,
        partySize: reserveDraft.partySize,
        tableId: table.id,
        startsAt: new Date(
          `${reserveDraft.date}T${reserveDraft.time}`,
        ).toISOString(),
        durationMinutes: 90,
      }),
    );
    if (!created) return;
    setReserveOpen(false);
    setReserveDraft((draft) => ({ ...draft, name: "", phone: "" }));
    setToast(`Reserva criada para ${reserveDraft.time}.`);
  }

  async function updateTableStatus(status: TableStatus, message: string) {
    if (
      status === "BLOCKED" &&
      !window.confirm("Bloquear esta mesa e retirá-la da operação?")
    ) {
      return;
    }
    const updated = await runAction(() =>
      api.updateTableStatus(token as string, table.id, status, message),
    );
    if (!updated) return;
    if (status === "AVAILABLE") recordAiResolution();
    setToast(message);
    if (
      status === "AVAILABLE" &&
      (table.status === "DIRTY" || table.status === "BLOCKED")
    ) {
      onClose();
    }
  }

  /* ----- Ações: comanda ------------------------------------------------------ */

  async function ensureDraftOrder(): Promise<Order | null> {
    if (draftOrder) return draftOrder;
    if (!tableSessionId || !canAddItems) return null;
    return runAction(() => api.createOrder(token as string, tableSessionId));
  }

  async function quickAddProduct(product: Product) {
    const hasRequired = Boolean(
      product.modifierGroups?.some(
        ({ modifierGroup }) =>
          modifierGroup.isRequired || modifierGroup.minSelected > 0,
      ),
    );
    if (hasRequired) {
      setCustomizingProductId(product.id);
      return;
    }
    const order = await ensureDraftOrder();
    if (!order) return;
    const updated = await runAction(() =>
      api.addOrderItem(token as string, order.id, {
        productId: product.id,
        quantity: 1,
        modifiers: [],
      }),
    );
    if (updated) setToast("Item adicionado à comanda");
  }

  async function addCustomizedItem() {
    setSelectionsTouched(true);
    if (!customizingProduct || modifierErrors.length > 0) return;
    const order = await ensureDraftOrder();
    if (!order) return;
    const updated = await runAction(() =>
      api.addOrderItem(token as string, order.id, {
        productId: customizingProduct.id,
        quantity: customQty,
        notes: customNotes.trim() || undefined,
        modifiers: selections,
      }),
    );
    if (updated) {
      setCustomizingProductId(null);
      setToast("Item adicionado à comanda");
    }
  }

  async function changeDraftItemQty(item: OrderItem, delta: number) {
    if (!draftOrder) return;
    const next = item.quantity + delta;
    if (next <= 0) {
      await runAction(() =>
        api.removeOrderItem(token as string, draftOrder.id, item.id),
      );
      return;
    }
    await runAction(() =>
      api.updateOrderItem(token as string, draftOrder.id, item.id, {
        quantity: next,
      }),
    );
  }

  async function clearDraft() {
    if (!draftOrder) return;
    if (
      (draftOrder.items ?? []).length > 0 &&
      !window.confirm("Limpar todos os itens deste pedido?")
    ) {
      return;
    }
    const cancelled = await runAction(() =>
      api.cancelOrder(token as string, draftOrder.id, {
        reason: "Pedido em rascunho cancelado pelo mapa operacional",
      }),
    );
    if (cancelled) setToast("Comanda limpa. Atendimento mantido aberto.");
  }

  async function sendDraft() {
    if (!draftOrder || (draftOrder.items ?? []).length === 0) return;
    const sent = await runAction(() =>
      api.sendOrder(
        token as string,
        draftOrder.id,
        "Pedido enviado pelo mapa operacional",
      ),
    );
    if (sent) {
      recordAiResolution();
      setToast("Pedido enviado para a cozinha");
    }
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
    if (delivered) {
      recordAiResolution();
      setToast(
        readyItemCount === 1
          ? "Item entregue à mesa."
          : `${readyItemCount} itens entregues à mesa.`,
      );
    }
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
    const cancelled = await runAction(() =>
      api.cancelTableSession(token as string, session.id, {
        reason: "Atendimento sem consumo cancelado pelo mapa",
      }),
    );
    if (!cancelled) return;
    setToast("Atendimento cancelado.");
    onClose();
  }

  /* ----- Ações: conta -------------------------------------------------------- */

  async function requestBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.requestBill(token as string, bill.id, {
        note: "Conta solicitada pelo mapa operacional",
      }),
    );
    if (updated) {
      recordAiResolution();
      setPaymentAmount("");
      setToast("Fechamento aberto. Registre o pagamento para concluir.");
    }
  }

  async function registerPayment() {
    if (!bill?.id) return;
    const amountCents = paymentAmount.trim()
      ? parseMoneyToCents(paymentAmount)
      : remainingCents;
    if (amountCents <= 0) {
      setToast("Informe um valor de pagamento válido.");
      return;
    }
    if (amountCents > remainingCents) {
      setToast(
        `Pagamento maior que o restante (${formatCurrency(remainingCents)}).`,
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
    if (updated) {
      await api.confirmBillPaymentIntent(
        bill.id,
        payment,
        updated.idempotencyKey,
      );
      recordAiResolution();
      setPaymentAmount("");
      setToast("Pagamento registrado");
    }
  }

  async function resumeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.resumeBill(token as string, bill.id),
    );
    if (updated) {
      setPaymentAmount("");
      setWorkTab("comanda");
      setToast("Conta retomada para novo consumo.");
    }
  }

  async function closeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.closeBill(token as string, bill.id),
    );
    if (updated) {
      recordAiResolution();
      setToast("Conta fechada. Encerre o atendimento.");
    }
  }

  async function closeSession() {
    if (!session?.id) return;
    const updated = await runAction(() =>
      api.closeTableSession(token as string, session.id, {
        note: "Atendimento encerrado pelo mapa operacional",
      }),
    );
    if (!updated) return;
    recordAiResolution();
    setToast("Mesa liberada · marcada para limpeza");
    onClose();
  }

  async function setSessionCustomer(customerId: string | null) {
    if (!tableSessionId) return;
    const updated = await runAction(() =>
      api.setTableSessionCustomer(token as string, tableSessionId, customerId),
    );
    if (updated) {
      setToast(
        customerId ? "Cliente vinculado à mesa." : "Cliente removido da mesa.",
      );
    }
  }

  /* ----- Derivações de exibição ---------------------------------------------- */

  const view: "abrir" | "suja" | "bloqueada" | "work" = hasSession
    ? "work"
    : table.status === "DIRTY"
      ? "suja"
      : table.status === "BLOCKED"
        ? "bloqueada"
        : "abrir";

  const draftItems = draftOrder?.items ?? [];
  const draftTotal = draftItems.reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
  const draftCount = draftItems.reduce(
    (total, item) => total + item.quantity,
    0,
  );

  const sentItems = sentOrders.flatMap((order) => order.items ?? []);
  const finalReady = billStatus === "PAID" || billStatus === "CLOSED";

  return createPortal(
    <div
      className="salon-modal-backdrop table-operation-v2-backdrop"
      onMouseDown={onClose}
      data-table-operation-state={view}
      data-ui-version="2"
    >
      <div
        ref={dialogRef}
        className={
          view === "work"
            ? "salon-modal table-operation-v2 is-work"
            : "salon-modal table-operation-v2"
        }
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-operation-title"
        aria-describedby="table-operation-context"
        aria-busy={submitting || sessionQuery.isFetching}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        style={{ "--tone": tone } as CSSProperties}
      >
        {/* Cabeçalho */}
        <header
          className="salon-modal-head"
          inert={customizingProductId ? true : undefined}
          aria-hidden={customizingProductId ? true : undefined}
        >
          <div className="salon-modal-id">
            <div className="salon-modal-code">{table.code}</div>
            <div className="salon-modal-titles">
              <div className="salon-modal-kicker">Operação da mesa</div>
              <div className="salon-modal-title-row">
                <strong id="table-operation-title">{tableName}</strong>
                <span className="salon-status-pill">
                  <i aria-hidden="true" />
                  {statusLabel[table.status]}
                </span>
                <span id="table-operation-context" className="salon-modal-area">
                  {areaName}
                </span>
              </div>
            </div>
          </div>

          {view === "work" && (
            <div className="salon-stat-trio">
              <div>
                <span>Pedidos</span>
                <strong>{sentOrders.length}</strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>Conta</span>
                <strong className="is-accent">
                  {formatCurrency(bill?.totalCents ?? 0)}
                </strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>Pessoas</span>
                <strong>{session?.partySize ?? table.capacity}</strong>
              </div>
            </div>
          )}

          <button
            type="button"
            className={
              view === "work"
                ? "salon-modal-close is-tight"
                : "salon-modal-close"
            }
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={17} />
          </button>
        </header>

        {view === "work" && sessionQuery.isLoading && (
          <div
            className="table-operation-v2-query-state"
            role="status"
            inert={customizingProductId ? true : undefined}
            aria-hidden={customizingProductId ? true : undefined}
          >
            <span className="table-operation-v2-spinner" aria-hidden="true" />
            <span>
              <strong>Sincronizando atendimento</strong>
              Buscando comanda, produção e conta desta mesa.
            </span>
          </div>
        )}

        {view === "work" && sessionQuery.isError && (
          <div
            className="table-operation-v2-query-state is-error"
            role="alert"
            inert={customizingProductId ? true : undefined}
            aria-hidden={customizingProductId ? true : undefined}
          >
            <AlertTriangle size={18} aria-hidden="true" />
            <span>
              <strong>Não foi possível carregar o atendimento</strong>
              Verifique a conexão e tente novamente.
            </span>
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-sm"
              onClick={() => void sessionQuery.refetch()}
            >
              <RefreshCcw size={15} />
              Tentar novamente
            </button>
          </div>
        )}

        {/* ===== Abrir atendimento ===== */}
        {view === "abrir" && (
          <div className="salon-abrir">
            <div className="salon-abrir-icon">
              <Users size={28} />
            </div>
            <div className="salon-abrir-kicker">Próxima ação</div>
            <h3>Abrir atendimento</h3>
            <p>
              Quantas pessoas estão na mesa? Você já pode lançar o primeiro
              pedido em seguida.
            </p>

            <div className="salon-stepper-row">
              <span>Pessoas</span>
              <div className="salon-stepper">
                <button
                  type="button"
                  onClick={() =>
                    setPartySize((current) => Math.max(1, current - 1))
                  }
                  disabled={submitting || partySize <= 1}
                  aria-label="Menos pessoas"
                >
                  <Minus size={18} />
                </button>
                <strong>{partySize}</strong>
                <button
                  type="button"
                  onClick={() =>
                    setPartySize((current) => Math.min(30, current + 1))
                  }
                  disabled={submitting || partySize >= 30}
                  aria-label="Mais pessoas"
                >
                  <Plus size={18} />
                </button>
              </div>
            </div>

            <button
              type="button"
              className="ds-btn ds-btn-primary ds-btn-lg table-operation-v2-primary-action"
              disabled={submitting}
              onClick={() => void openSession()}
            >
              <ArrowRight size={18} />
              Abrir e lançar pedido
            </button>

            <div className="salon-abrir-secondary">
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-md"
                disabled={submitting}
                aria-expanded={reserveOpen}
                aria-controls="table-operation-reservation"
                onClick={() => setReserveOpen((open) => !open)}
              >
                <CalendarClock size={15} />
                {reserveOpen ? "Fechar reserva" : "Reservar mesa"}
              </button>
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-md"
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
              <div
                id="table-operation-reservation"
                className="salon-reserve-form"
              >
                <label className="ds-field is-wide">
                  <span className="ds-field-label">Cliente</span>
                  <span className="ds-input">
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
                  </span>
                </label>
                <label className="ds-field">
                  <span className="ds-field-label">Telefone</span>
                  <span className="ds-input">
                    <input
                      value={reserveDraft.phone}
                      onChange={(event) =>
                        setReserveDraft((draft) => ({
                          ...draft,
                          phone: event.target.value,
                        }))
                      }
                    />
                  </span>
                </label>
                <label className="ds-field">
                  <span className="ds-field-label">Pessoas</span>
                  <span className="ds-input">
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
                  </span>
                </label>
                <label className="ds-field">
                  <span className="ds-field-label">Data</span>
                  <span className="ds-input">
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
                  </span>
                </label>
                <label className="ds-field">
                  <span className="ds-field-label">Hora</span>
                  <span className="ds-input">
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
                  </span>
                </label>
                <button
                  type="button"
                  className="ds-btn ds-btn-primary ds-btn-md is-wide"
                  disabled={submitting}
                  onClick={() => void createReservationForTable()}
                >
                  <CalendarClock size={16} />
                  Criar reserva
                </button>
              </div>
            )}
          </div>
        )}

        {/* ===== Suja / Bloqueada ===== */}
        {(view === "suja" || view === "bloqueada") && (
          <div className="salon-simple">
            <div className="salon-simple-icon">
              {view === "suja" ? <Check size={26} /> : <Lock size={24} />}
            </div>
            <h3>
              {view === "suja" ? "Mesa aguardando limpeza" : "Mesa bloqueada"}
            </h3>
            <p>
              {view === "suja"
                ? "Marque a mesa como limpa para liberá-la ao próximo cliente."
                : "Desbloqueie a mesa para voltar a recebê-la na operação."}
            </p>
            <button
              type="button"
              className="ds-btn ds-btn-primary ds-btn-lg"
              disabled={submitting}
              onClick={() =>
                void updateTableStatus(
                  "AVAILABLE",
                  view === "suja"
                    ? "Mesa limpa e disponível."
                    : "Mesa desbloqueada.",
                )
              }
            >
              {view === "suja" ? "Marcar como limpa" : "Desbloquear mesa"}
            </button>
          </div>
        )}

        {/* ===== Comanda / Conta ===== */}
        {view === "work" && (
          <>
            <div
              className="salon-work-tabs"
              inert={customizingProductId ? true : undefined}
              aria-hidden={customizingProductId ? true : undefined}
            >
              <div
                className="ds-tabs"
                role="tablist"
                aria-label="Operação da mesa"
                aria-orientation="horizontal"
              >
                <button
                  type="button"
                  role="tab"
                  id="table-operation-tab-comanda"
                  aria-controls="table-operation-panel-comanda"
                  aria-selected={activeTab === "comanda"}
                  tabIndex={activeTab === "comanda" ? 0 : -1}
                  className={
                    activeTab === "comanda" ? "ds-tab is-active" : "ds-tab"
                  }
                  onClick={() => setWorkTab("comanda")}
                  onKeyDown={(event) => handleWorkTabKeyDown(event, "comanda")}
                >
                  <ShoppingBag size={14} />
                  Comanda
                </button>
                <button
                  type="button"
                  role="tab"
                  id="table-operation-tab-conta"
                  aria-controls="table-operation-panel-conta"
                  aria-selected={activeTab === "conta"}
                  tabIndex={activeTab === "conta" ? 0 : -1}
                  className={
                    activeTab === "conta" ? "ds-tab is-active" : "ds-tab"
                  }
                  onClick={() => setWorkTab("conta")}
                  onKeyDown={(event) => handleWorkTabKeyDown(event, "conta")}
                >
                  <ReceiptText size={14} />
                  Conta
                </button>
              </div>
              {elapsedLabel && (
                <div className="salon-work-time">
                  <Clock size={14} />
                  {elapsedLabel} de atendimento
                </div>
              )}
            </div>

            {canDeliverReadyTickets && (
              <div
                className="salon-ready-strip"
                inert={customizingProductId ? true : undefined}
                aria-hidden={customizingProductId ? true : undefined}
              >
                <PackageCheck size={16} />
                {readyItemCount === 1
                  ? "1 item pronto na praça"
                  : `${readyItemCount} itens prontos na praça`}
                <button
                  type="button"
                  className="ds-btn ds-btn-secondary ds-btn-sm"
                  disabled={submitting}
                  onClick={() => void deliverReadyItems()}
                >
                  Entregar agora
                </button>
              </div>
            )}

            {activeTab === "comanda" ? (
              <div
                id="table-operation-panel-comanda"
                className="salon-comanda"
                role="tabpanel"
                aria-labelledby="table-operation-tab-comanda"
                tabIndex={customizingProductId ? -1 : 0}
              >
                {/* Cardápio */}
                <div className="salon-menu-pane">
                  <div
                    className="salon-menu-controls"
                    inert={customizingProductId ? true : undefined}
                    aria-hidden={customizingProductId ? true : undefined}
                  >
                    <span className="ds-input" style={{ minHeight: 44 }}>
                      <span className="ds-input-icon">
                        <Search size={16} />
                      </span>
                      <input
                        value={menuSearch}
                        onChange={(event) => setMenuSearch(event.target.value)}
                        placeholder="Buscar no cardápio…"
                      />
                    </span>
                    <div className="salon-cats">
                      <button
                        type="button"
                        className={
                          categoryId === "ALL"
                            ? "salon-cat is-active"
                            : "salon-cat"
                        }
                        onClick={() => setCategoryId("ALL")}
                      >
                        Tudo
                      </button>
                      {categories.map(([id, name]) => (
                        <button
                          key={id}
                          type="button"
                          className={
                            categoryId === id
                              ? "salon-cat is-active"
                              : "salon-cat"
                          }
                          onClick={() => setCategoryId(id)}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className="salon-menu-scroll"
                    inert={customizingProductId ? true : undefined}
                    aria-hidden={customizingProductId ? true : undefined}
                  >
                    {!canAddItems ? (
                      <div className="salon-menu-empty">
                        {paymentStage
                          ? "Conta em fechamento. Retome o consumo na aba Conta para lançar novos itens."
                          : "Não é possível lançar itens agora."}
                      </div>
                    ) : (
                      <>
                        <div className="salon-prod-grid">
                          {filteredProducts.map((product) => {
                            const [tileBg, tileFg] = productTile(product.id);
                            const hasModifiers = Boolean(
                              product.modifierGroups?.length,
                            );
                            return (
                              <article key={product.id} className="salon-prod">
                                <button
                                  type="button"
                                  className="salon-prod-main"
                                  disabled={submitting}
                                  onClick={() => void quickAddProduct(product)}
                                  aria-label={`Adicionar ${product.name} por ${formatCurrency(product.priceCents)}`}
                                >
                                  <span
                                    className="salon-prod-tile"
                                    style={{
                                      background: tileBg,
                                      color: tileFg,
                                    }}
                                  >
                                    {productInitials(product.name)}
                                  </span>
                                  <span className="salon-prod-copy">
                                    <strong>{product.name}</strong>
                                    <small>
                                      {product.description ??
                                        product.category?.name ??
                                        "Sem categoria"}
                                    </small>
                                    <span className="salon-prod-price-row">
                                      <b>
                                        {formatCurrency(product.priceCents)}
                                      </b>
                                      <span
                                        className="salon-prod-add"
                                        aria-hidden="true"
                                      >
                                        <Plus size={15} />
                                      </span>
                                    </span>
                                  </span>
                                </button>
                                {hasModifiers && (
                                  <button
                                    type="button"
                                    className="salon-prod-config"
                                    aria-label={`Personalizar ${product.name}`}
                                    title={`Personalizar ${product.name}`}
                                    disabled={submitting}
                                    onClick={() =>
                                      setCustomizingProductId(product.id)
                                    }
                                  >
                                    <SlidersHorizontal size={13} />
                                  </button>
                                )}
                              </article>
                            );
                          })}
                        </div>
                        {filteredProducts.length === 0 && (
                          <div className="salon-menu-empty">
                            Nenhum item encontrado.
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Personalização (modificadores/observação) */}
                  {customizingProductId && (
                    <div
                      ref={customizerRef}
                      className="salon-customizer"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="table-operation-customizer-title"
                      tabIndex={-1}
                    >
                      <div className="salon-customizer-head">
                        <button
                          type="button"
                          className="salon-modal-close"
                          style={{ marginLeft: 0 }}
                          onClick={() => setCustomizingProductId(null)}
                          aria-label="Voltar ao cardápio"
                        >
                          <X size={15} />
                        </button>
                        <div>
                          <strong id="table-operation-customizer-title">
                            {customizingProduct?.name ?? "Carregando…"}
                          </strong>{" "}
                          <small>
                            {customizingProduct
                              ? formatCurrency(customUnitCents)
                              : ""}
                          </small>
                        </div>
                      </div>
                      <div className="salon-customizer-body">
                        {customizingQuery.isLoading ? (
                          <div className="salon-menu-empty">
                            Carregando opções…
                          </div>
                        ) : customizingQuery.isError || !customizingProduct ? (
                          <div className="salon-menu-empty">
                            Não foi possível carregar este produto.
                          </div>
                        ) : (
                          <>
                            <ModifierSelector
                              groups={modifierGroups}
                              selections={selections}
                              touched={selectionsTouched}
                              onChange={setSelections}
                            />
                            <label className="ds-field">
                              <span className="ds-field-label">Observação</span>
                              <textarea
                                className="ds-textarea"
                                rows={2}
                                value={customNotes}
                                onChange={(event) =>
                                  setCustomNotes(event.target.value)
                                }
                                placeholder="Ex.: cortar ao meio"
                              />
                            </label>
                            {modifierErrors.length > 0 && selectionsTouched && (
                              <span className="ds-field-error">
                                Selecione as opções obrigatórias para adicionar.
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <div className="salon-customizer-foot">
                        <div className="salon-qty">
                          <button
                            type="button"
                            disabled={customQty <= 1}
                            onClick={() =>
                              setCustomQty((current) =>
                                Math.max(1, current - 1),
                              )
                            }
                            aria-label="Diminuir quantidade"
                          >
                            <Minus size={14} />
                          </button>
                          <strong>{customQty}</strong>
                          <button
                            type="button"
                            onClick={() =>
                              setCustomQty((current) =>
                                Math.min(99, current + 1),
                              )
                            }
                            aria-label="Aumentar quantidade"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="ds-btn ds-btn-primary ds-btn-md"
                          disabled={
                            submitting ||
                            customizingQuery.isLoading ||
                            !customizingProduct ||
                            modifierErrors.length > 0
                          }
                          onClick={() => void addCustomizedItem()}
                        >
                          <Check size={15} />
                          Adicionar ·{" "}
                          {formatCurrency(customUnitCents * customQty)}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Comanda (rascunho real) */}
                <div
                  className="salon-cart-pane"
                  inert={customizingProductId ? true : undefined}
                  aria-hidden={customizingProductId ? true : undefined}
                >
                  <div className="salon-cart-head">
                    <div className="salon-cart-head-id">
                      <span className="salon-cart-head-icon">
                        <ShoppingBag size={16} />
                      </span>
                      <div>
                        <strong>Novo pedido</strong>
                        <span>
                          {draftCount === 0
                            ? "Nenhum item"
                            : `${draftCount} ${draftCount === 1 ? "item" : "itens"}`}
                        </span>
                      </div>
                    </div>
                    {draftItems.length > 0 && (
                      <button
                        type="button"
                        className="salon-cart-clear"
                        disabled={submitting}
                        onClick={() => void clearDraft()}
                      >
                        Limpar
                      </button>
                    )}
                  </div>

                  <div className="salon-cart-items">
                    {draftItems.length === 0 ? (
                      <div className="salon-cart-empty">
                        <span className="salon-cart-empty-icon">
                          <ShoppingBag size={30} />
                        </span>
                        <strong>Comanda vazia</strong>
                        <small>
                          Toque nos itens do cardápio à esquerda para montar o
                          pedido.
                        </small>
                      </div>
                    ) : (
                      draftItems.map((item) => {
                        const [tileBg, tileFg] = productTile(item.productId);
                        return (
                          <div key={item.id} className="salon-cart-line">
                            <span
                              className="salon-cart-line-tile"
                              style={{ background: tileBg, color: tileFg }}
                            >
                              {productInitials(item.product?.name ?? "Produto")}
                            </span>
                            <span className="salon-cart-line-copy">
                              <strong>{item.product?.name ?? "Produto"}</strong>
                              <small>
                                {formatCurrency(item.unitPriceCents)} / un
                              </small>
                              <ModifierSummary
                                modifiers={item.modifiers ?? []}
                              />
                              {item.notes && <small>Obs: {item.notes}</small>}
                            </span>
                            <span className="salon-qty">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() =>
                                  void changeDraftItemQty(item, -1)
                                }
                                aria-label="Diminuir quantidade"
                              >
                                <Minus size={14} />
                              </button>
                              <strong>{item.quantity}</strong>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void changeDraftItemQty(item, 1)}
                                aria-label="Aumentar quantidade"
                              >
                                <Plus size={14} />
                              </button>
                            </span>
                            <b>
                              {formatCurrency(
                                item.totalCents ??
                                  item.unitPriceCents * item.quantity,
                              )}
                            </b>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="salon-cart-foot">
                    <div className="salon-cart-total">
                      <span>Total do pedido</span>
                      <strong>{formatCurrency(draftTotal)}</strong>
                    </div>
                    <button
                      type="button"
                      className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                      disabled={submitting || draftItems.length === 0}
                      onClick={() => void sendDraft()}
                    >
                      <Send size={17} />
                      Enviar para a cozinha
                    </button>
                    {canCancelEmptySession && (
                      <button
                        type="button"
                        className="salon-cart-cancel-session"
                        disabled={submitting}
                        onClick={() => void cancelEmptySession()}
                      >
                        Cancelar atendimento sem consumo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div
                id="table-operation-panel-conta"
                className="salon-conta"
                role="tabpanel"
                aria-labelledby="table-operation-tab-conta"
                tabIndex={0}
                inert={customizingProductId ? true : undefined}
                aria-hidden={customizingProductId ? true : undefined}
              >
                {/* Itens enviados + documentos */}
                <div className="salon-sent-pane">
                  <div className="salon-pane-kicker">Itens enviados</div>
                  {sentItems.length === 0 ? (
                    <div className="salon-sent-empty">
                      Nenhum item enviado ainda. Lance um pedido na comanda.
                    </div>
                  ) : (
                    <div className="salon-sent-list">
                      {sentItems.map((item) => (
                        <div key={item.id} className="salon-sent-line">
                          <span className="salon-sent-qty">
                            {item.quantity}×
                          </span>
                          <span className="salon-sent-name">
                            {item.product?.name ?? "Produto"}
                            {(item.modifiers?.length ?? 0) > 0 && (
                              <small>
                                <ModifierSummary
                                  modifiers={item.modifiers ?? []}
                                />
                              </small>
                            )}
                          </span>
                          <b>
                            {formatCurrency(
                              item.totalCents ??
                                item.unitPriceCents * item.quantity,
                            )}
                          </b>
                        </div>
                      ))}
                    </div>
                  )}

                  {bill?.id && billStatus !== "CANCELLED" && (
                    <div className="salon-docs-row">
                      <PrintButton
                        load={(printToken) =>
                          api.documents.preBill(printToken, bill.id)
                        }
                        reference={{ type: "bill", id: bill.id }}
                        permission="document.print_bill"
                        label="Pré-conta"
                        icon={<ReceiptText size={15} />}
                      />
                      {finalReady && (
                        <PrintButton
                          load={(printToken) =>
                            api.documents.finalBill(printToken, bill.id)
                          }
                          reference={{ type: "bill", id: bill.id }}
                          permission="document.print_bill"
                          label="Conta final"
                          variant="primary"
                          icon={<FileText size={15} />}
                        />
                      )}
                      {(bill.payments ?? []).map((payment) => (
                        <PrintButton
                          key={payment.id}
                          load={(printToken) =>
                            api.documents.paymentReceipt(printToken, payment.id)
                          }
                          reference={{ type: "payment", id: payment.id }}
                          permission="document.print_bill"
                          label={`Recibo · ${documentPaymentMethodLabel(payment.method)}`}
                          variant="chip"
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Resumo + fechamento */}
                <div className="salon-conta-side">
                  <div className="salon-resumo">
                    <div
                      className="salon-pane-kicker"
                      style={{ marginBottom: 0 }}
                    >
                      Resumo
                    </div>
                    <div className="salon-resumo-line">
                      <span>Subtotal</span>
                      <b>{formatCurrency(bill?.subtotalCents ?? 0)}</b>
                    </div>
                    {(bill?.serviceFeeCents ?? 0) > 0 && (
                      <div className="salon-resumo-line">
                        <span>Serviço</span>
                        <b>{formatCurrency(bill?.serviceFeeCents ?? 0)}</b>
                      </div>
                    )}
                    {(bill?.discountCents ?? 0) > 0 && (
                      <div className="salon-resumo-line">
                        <span>Desconto</span>
                        <b>-{formatCurrency(bill?.discountCents ?? 0)}</b>
                      </div>
                    )}
                    <div className="salon-resumo-divider" aria-hidden="true" />
                    <div className="salon-resumo-total">
                      <span>Total</span>
                      <strong>{formatCurrency(bill?.totalCents ?? 0)}</strong>
                    </div>
                    {(bill?.paidCents ?? 0) > 0 && (
                      <>
                        <div className="salon-resumo-line">
                          <span>Pago</span>
                          <b>{formatCurrency(bill?.paidCents ?? 0)}</b>
                        </div>
                        <div className="salon-resumo-line">
                          <span>Restante</span>
                          <b>{formatCurrency(remainingCents)}</b>
                        </div>
                      </>
                    )}

                    {canRegisterPayment && (
                      <div className="salon-payment-form">
                        <label>
                          Forma de pagamento
                          <select
                            className="ds-select"
                            value={paymentMethod}
                            onChange={(event) =>
                              setPaymentMethod(
                                event.target.value as PaymentMethod,
                              )
                            }
                          >
                            {paymentMethods
                              .filter(
                                (method) =>
                                  method.value !== "COURTESY" ||
                                  flags.allowCourtesy,
                              )
                              .map((method) => (
                                <option key={method.value} value={method.value}>
                                  {method.label}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          Valor recebido
                          <span className="ds-input">
                            <input
                              value={paymentAmount}
                              onChange={(event) =>
                                setPaymentAmount(
                                  event.target.value
                                    .replace(/[^\d,.]/g, "")
                                    .slice(0, 14),
                                )
                              }
                              placeholder={formatCurrency(remainingCents)}
                              inputMode="decimal"
                            />
                          </span>
                        </label>
                      </div>
                    )}

                    {hasSession && token && (
                      <div className="salon-customer-block">
                        <span>Cliente</span>
                        <SessionCustomerPicker
                          token={token}
                          customer={session?.customer ?? null}
                          busy={submitting}
                          onSelect={(customerId) =>
                            void setSessionCustomer(customerId)
                          }
                        />
                      </div>
                    )}
                  </div>

                  <div className="salon-conta-foot">
                    {productionPending && billStatus === "OPEN" && (
                      <div className="salon-conta-hint">
                        <AlertTriangle size={15} />
                        Aguarde a produção terminar para fechar a conta.
                      </div>
                    )}
                    {canRequestBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting}
                        onClick={() => void requestBill()}
                      >
                        <ReceiptText size={17} />
                        Fechar conta
                      </button>
                    )}
                    {canRegisterPayment && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting}
                        onClick={() => void registerPayment()}
                      >
                        <CreditCard size={17} />
                        Registrar pagamento
                      </button>
                    )}
                    {canCloseBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting}
                        onClick={() => void closeBill()}
                      >
                        <CheckCircle2 size={17} />
                        Fechar conta
                      </button>
                    )}
                    {canCloseSession && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting}
                        onClick={() => void closeSession()}
                      >
                        <RefreshCcw size={17} />
                        Encerrar e liberar mesa
                      </button>
                    )}
                    {canResumeBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-secondary ds-btn-md ds-btn-block"
                        disabled={submitting}
                        onClick={() => void resumeBill()}
                      >
                        Retomar consumo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {toast && (
        <div
          className="salon-toast"
          role="status"
          inert={customizingProductId ? true : undefined}
          aria-hidden={customizingProductId ? true : undefined}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <i aria-hidden="true">
            <Check size={13} color="#fff" />
          </i>
          {toast}
        </div>
      )}
    </div>,
    document.body,
  );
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

function localDateString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}
