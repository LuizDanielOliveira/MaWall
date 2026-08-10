/* -------------------------------------------------------------------------- */
/* Modal "Operacao da mesa" — redesign (Claude Design 2026-07).                */
/* Um unico modal para toda a operacao da mesa:                                */
/*   livre → abrir atendimento (stepper de pessoas, reservar, bloquear)       */
/*   suja/bloqueada → acao unica centralizada                                  */
/*   com sessao → abas Comanda (cardapio + pedido real) e Conta (fechamento)  */
/* Todos os fluxos usam as APIs reais (sessao/pedido/modificadores/conta/     */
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
  WifiOff,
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
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import "./table-operation-v2.css";
import {
  api,
  type Order,
  type OrderItem,
  type Product,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import {
  formatCurrency,
  formatElapsed,
  formatTime,
  formatTimeWithSeconds,
  minutesSince,
} from "../../ui/formatters";
import { usePermissions } from "../../auth/permissions";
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
import { useToast } from "../../ui/components";
import { SessionCustomerPicker } from "./SessionCustomerPicker";
import { PaymentPanel } from "./PaymentPanel";
import {
  getProductionTickets,
  getRemainingCents,
  hasPendingProduction,
} from "./table-action.utils";

type TableOperationModalProps = {
  token: string | null;
  table: RestaurantTable;
  products: Product[];
  /** Decisao da IA que trouxe o operador ate aqui → acao concluida vira ACCEPTED. */
  aiDecisionId?: string | null;
  onClose: () => void;
  onRefresh: () => Promise<void> | void;
};

const statusLabelKey: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function statusLabel(t: TFunction, status: TableStatus) {
  return t(`tableOp.status.${statusLabelKey[status]}`);
}

function roundItemStatus(t: TFunction, status: OrderItem["status"]) {
  switch (status) {
    case "READY":
      return {
        label: t("tableOp.rounds.statusReady", "Pronto"),
        cls: "is-status st-ready",
      };
    case "DELIVERED":
      return {
        label: t("tableOp.rounds.statusDelivered", "Entregue"),
        cls: "is-status",
      };
    case "CANCELLED":
      return {
        label: t("tableOp.rounds.statusCancelled", "Cancelado"),
        cls: "is-status st-cancelled",
      };
    case "IN_PREPARATION":
      return {
        label: t("tableOp.rounds.statusPreparing", "Em preparo"),
        cls: "is-status st-preparing",
      };
    default:
      return {
        label: t("tableOp.rounds.statusQueued", "Na fila"),
        cls: "is-status st-preparing",
      };
  }
}

const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--ros-table-available)",
  OCCUPIED: "var(--ros-table-occupied)",
  WAITING_SERVICE: "var(--ros-table-service)",
  ORDER_IN_PROGRESS: "var(--ros-table-progress)",
  WAITING_PAYMENT: "var(--ros-table-payment)",
  DIRTY: "var(--ros-table-dirty)",
  BLOCKED: "var(--ros-table-blocked)",
};

/* Tiles pasteis dos itens do cardapio — deterministico por id. */
const PRODUCT_TILES = [
  ["var(--ros-brand-soft)", "var(--ros-brand-strong)"],
  ["var(--ros-success-soft)", "var(--ros-success)"],
  ["var(--ros-warning-soft)", "var(--ros-warning)"],
  ["var(--ros-info-soft)", "var(--ros-info)"],
  ["var(--ros-danger-soft)", "var(--ros-danger)"],
  ["var(--ros-color-ivory-200)", "var(--ros-text-soft)"],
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
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { connected: realtimeConnected } = useRealtime();

  // Offline real do navegador: acoes financeiras ficam travadas ate voltar.
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);
  const financialLocked = !browserOnline;

  const [partySize, setPartySize] = useState(() =>
    Math.min(Math.max(table.capacity || 2, 1), 30),
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    table.currentSessionId ?? table.sessions?.[0]?.id ?? null,
  );
  const [workTab, setWorkTab] = useState<"comanda" | "conta" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  const [reserveOpen, setReserveOpen] = useState(false);
  const [reserveDraft, setReserveDraft] = useState(() => ({
    name: "",
    phone: "",
    date: localDateString(),
    time: "20:00",
    partySize: 2,
  }));
  // Personalizacao de item (modificadores).
  const [customizingProductId, setCustomizingProductId] = useState<
    string | null
  >(null);
  const [customQty, setCustomQty] = useState(1);
  const [customNotes, setCustomNotes] = useState("");
  const [selections, setSelections] = useState<ModifierSelection[]>([]);
  const [selectionsTouched, setSelectionsTouched] = useState(false);

  const [menuSearch, setMenuSearch] = useState("");
  const [categoryId, setCategoryId] = useState("ALL");

  // Feedback imediato ao adicionar item (flash de 200ms no card).
  const [justAddedProductId, setJustAddedProductId] = useState<string | null>(
    null,
  );
  const justAddedTimerRef = useRef<number | null>(null);
  function flashAdded(productId: string) {
    setJustAddedProductId(productId);
    if (justAddedTimerRef.current) {
      window.clearTimeout(justAddedTimerRef.current);
    }
    justAddedTimerRef.current = window.setTimeout(
      () => setJustAddedProductId(null),
      280,
    );
  }
  useEffect(
    () => () => {
      if (justAddedTimerRef.current) {
        window.clearTimeout(justAddedTimerRef.current);
      }
    },
    [],
  );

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

  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const availableProducts = useMemo(
    () =>
      products
        .filter(
          (product) =>
            product.isActive &&
            (product.category?.isActive ?? true) &&
            (product.kitchenStation?.isActive ?? true) &&
            (product.type === "SERVICE" || Boolean(product.kitchenStationId)),
        )
        .sort((a, b) => {
          const category =
            (a.category?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
            (b.category?.sortOrder ?? Number.MAX_SAFE_INTEGER);
          if (category) return category;
          const availability = Number(b.isAvailable) - Number(a.isAvailable);
          return availability || a.name.localeCompare(b.name);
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

  // Detalhe do produto em personalizacao (traz grupos de modificadores completos).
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
  const tableName =
    table.name ?? t("tableOp.header.tableFallback", { code: table.code });
  const areaName = table.floorArea?.name ?? t("tableOp.header.mainArea");
  const elapsedLabel = session
    ? formatElapsed(minutesSince(session.openedAt))
    : null;

  // Relogio operacional: mantem o tempo de atendimento vivo no cabecalho.
  const [, setClockTick] = useState(0);
  const sessionId = session?.id ?? null;
  useEffect(() => {
    if (!sessionId) return undefined;
    const id = window.setInterval(() => setClockTick((tick) => tick + 1), 30_000);
    return () => window.clearInterval(id);
  }, [sessionId]);

  const sentItemCount = sentOrders.reduce(
    (total, order) =>
      total +
      (order.items ?? []).reduce(
        (sum, item) =>
          item.status === "CANCELLED" ? sum : sum + item.quantity,
        0,
      ),
    0,
  );
  const preparingTicketCount = productionTickets.filter(
    (ticket) => ticket.status === "OPEN" || ticket.status === "IN_PREPARATION",
  ).length;

  const lastSyncLabel = sessionQuery.dataUpdatedAt
    ? formatTimeWithSeconds(sessionQuery.dataUpdatedAt)
    : null;

  /**
   * A ATUALIZACAO DEPOIS DA ACAO — em duas velocidades, de proposito.
   *
   * O QUE ESTAVA ERRADO. `runAction` fazia `await refreshAll()` antes de
   * liberar o botao, e `refreshAll` esperava `onRefresh()`, que invalida 24
   * prefixos de query do painel inteiro (estoque, fornecedores, compras,
   * turnos, caixa, cerebro...). No react-query o `invalidateQueries` so
   * resolve quando os refetches ATIVOS terminam — entao o garcom ficava
   * olhando o botao travado esperando a lista de fornecedores voltar do
   * servidor. Nada disso muda o que ele esta vendo na mesa.
   *
   * AGORA: o que a mesa MOSTRA e esperado (essas quatro chaves alimentam o
   * proprio modal); o resto do painel e invalidado sem espera. A tela do
   * garcom volta a responder no tempo da acao dele, e as outras telas se
   * atualizam quando o usuario chegar nelas.
   */
  async function refreshAll() {
    const daMesa = [
      tableSessionId
        ? queryClient.invalidateQueries({
            queryKey: ["table-session-detail", tableSessionId],
          })
        : Promise.resolve(),
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
    ];

    // Cozinha, bar e o resto do painel: importam, mas nao para desbloquear o
    // proximo toque. Vao sem `await` — e o `catch` existe porque promessa
    // solta que rejeita derruba o processo.
    void queryClient
      .invalidateQueries({ queryKey: ["kitchen"] })
      .catch(() => undefined);
    void queryClient
      .invalidateQueries({ queryKey: ["bar"] })
      .catch(() => undefined);
    void Promise.resolve(onRefresh()).catch(() => undefined);

    await Promise.all(daMesa);
  }

  // Feedback IMPLICITO para a IA: se a abertura veio de uma recomendacao do
  // cerebro e o operador concluiu uma acao resolutiva aqui, a decisao vira
  // ACCEPTED — e assim que a operacao real ensina o aprendizado da filial.
  const aiFeedbackSentRef = useRef(false);
  function recordAiResolution() {
    if (!aiDecisionId || aiFeedbackSentRef.current || !token) return;
    if (!can("report.view")) return;
    aiFeedbackSentRef.current = true;
    api
      .assistantFeedback(token, {
        decisionLogId: aiDecisionId,
        verdict: "ACCEPTED",
        note: t("tableOp.reasons.aiResolved", { table: tableName }),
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
      toast.danger(t("tableOp.toasts.sessionExpired"));
      return null;
    }
    setSubmitting(true);
    try {
      const result = await action();
      await refreshAll();
      return result;
    } catch (error) {
      toast.danger(
        error instanceof Error
          ? error.message
          : t("tableOp.toasts.operationalError"),
      );
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  /* ----- Acoes: abrir / reservar / bloquear / limpar ----------------------- */

  async function openSession() {
    const created = await runAction(() =>
      api.openTableSession(token as string, {
        tableId: table.id,
        partySize,
        note: t("tableOp.reasons.sessionOpened", { count: partySize }),
      }),
    );
    if (!created) return;
    recordAiResolution();
    setActiveSessionId(created.id);
    setWorkTab("comanda");
    toast.success(t("tableOp.toasts.tableOpened"));
  }

  async function createReservationForTable() {
    if (!reserveDraft.name.trim()) {
      toast.warning(t("tableOp.reserve.nameRequired"));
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
    toast.success(t("tableOp.reserve.created", { time: reserveDraft.time }));
  }

  async function updateTableStatus(status: TableStatus, message: string) {
    if (
      status === "BLOCKED" &&
      !window.confirm(t("tableOp.confirm.blockTable"))
    ) {
      return;
    }
    const updated = await runAction(() =>
      api.updateTableStatus(token as string, table.id, status, message),
    );
    if (!updated) return;
    if (status === "AVAILABLE") recordAiResolution();
    toast.success(message);
    if (
      status === "AVAILABLE" &&
      (table.status === "DIRTY" || table.status === "BLOCKED")
    ) {
      onClose();
    }
  }

  /* ----- Acoes: comanda ------------------------------------------------------ */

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
    if (updated) toast.success(t("tableOp.toasts.itemAdded"));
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
      toast.success(t("tableOp.toasts.itemAdded"));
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
      !window.confirm(t("tableOp.confirm.clearDraft"))
    ) {
      return;
    }
    const cancelled = await runAction(() =>
      api.cancelOrder(token as string, draftOrder.id, {
        reason: t("tableOp.reasons.draftCancelled"),
      }),
    );
    if (cancelled) toast.success(t("tableOp.toasts.draftCleared"));
  }

  async function sendDraft() {
    if (!draftOrder || (draftOrder.items ?? []).length === 0) return;
    const roundNumber = String(sentOrders.length + 1).padStart(2, "0");
    const sentRoutingLabel = routingLabel;
    const sent = await runAction(() =>
      api.sendOrder(
        token as string,
        draftOrder.id,
        t("tableOp.reasons.orderSent"),
      ),
    );
    if (sent) {
      recordAiResolution();
      toast.success(
        sentRoutingLabel
          ? t("tableOp.toasts.roundSent", {
              number: roundNumber,
              routing: sentRoutingLabel,
              defaultValue: "Rodada {{number}} enviada · {{routing}}",
            })
          : t("tableOp.toasts.orderSent"),
      );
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
      toast.success(
        t("tableOp.toasts.itemsDelivered", { count: readyItemCount }),
      );
    }
  }

  async function cancelEmptySession() {
    if (!session?.id) return;
    if (!window.confirm(t("tableOp.confirm.cancelEmptySession"))) {
      return;
    }
    const cancelled = await runAction(() =>
      api.cancelTableSession(token as string, session.id, {
        reason: t("tableOp.reasons.emptySessionCancelled"),
      }),
    );
    if (!cancelled) return;
    toast.success(t("tableOp.toasts.sessionCancelled"));
    onClose();
  }

  /* ----- Acoes: conta -------------------------------------------------------- */

  async function requestBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.requestBill(token as string, bill.id, {
        note: t("tableOp.reasons.billRequested"),
      }),
    );
    if (updated) {
      recordAiResolution();
      toast.success(t("tableOp.toasts.billRequested"));
    }
  }

  async function resumeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.resumeBill(token as string, bill.id),
    );
    if (updated) {
      setWorkTab("comanda");
      toast.success(t("tableOp.toasts.billResumed"));
    }
  }

  // Sequencia final: fechar a conta e encerrar o atendimento em um passo,
  // enviando a mesa para limpeza (status DIRTY vem do backend).
  async function closeAttendance() {
    if (!bill?.id || !session?.id) return;
    const done = await runAction(async () => {
      if (!billClosed) {
        await api.closeBill(token as string, bill.id);
      }
      await api.closeTableSession(token as string, session.id, {
        note: t("tableOp.reasons.sessionClosed"),
      });
      return true;
    });
    if (!done) return;
    recordAiResolution();
    toast.success(
      t(
        "tableOp.toasts.attendanceClosed",
        "Atendimento encerrado · mesa enviada para limpeza",
      ),
    );
    onClose();
  }

  async function closeBill() {
    if (!bill?.id) return;
    const updated = await runAction(() =>
      api.closeBill(token as string, bill.id),
    );
    if (updated) {
      recordAiResolution();
      toast.success(t("tableOp.toasts.billClosed"));
    }
  }

  async function setSessionCustomer(customerId: string | null) {
    if (!tableSessionId) return;
    const updated = await runAction(() =>
      api.setTableSessionCustomer(token as string, tableSessionId, customerId),
    );
    if (updated) {
      toast.success(
        customerId
          ? t("tableOp.toasts.customerLinked")
          : t("tableOp.toasts.customerRemoved"),
      );
    }
  }

  /* ----- Derivacoes de exibicao ---------------------------------------------- */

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

  const sentItems = sentOrders.flatMap((order) =>
    (order.items ?? []).filter((item) => item.status !== "CANCELLED"),
  );
  const finalReady = billStatus === "PAID" || billStatus === "CLOSED";

  // Roteamento do rascunho por estacao (cozinha / bar / direto na conta).
  const stationOfItem = (item: { productId: string; product?: Product }) => {
    const product =
      productsById.get(item.productId) ??
      (item.product as Product | undefined);
    return {
      station: product?.kitchenStation ?? null,
      hasStation: Boolean(product?.kitchenStationId ?? product?.kitchenStation),
    };
  };
  const draftRouting = draftItems.reduce(
    (acc, item) => {
      const { station, hasStation } = stationOfItem(item);
      if (station?.type === "BAR") acc.bar += item.quantity;
      else if (hasStation) acc.kitchen += item.quantity;
      else acc.direct += item.quantity;
      return acc;
    },
    { kitchen: 0, bar: 0, direct: 0 },
  );
  const routingLabel = [
    draftRouting.kitchen > 0
      ? t("tableOp.cart.routeKitchen", {
          count: draftRouting.kitchen,
          defaultValue: "{{count}} para a cozinha",
        })
      : null,
    draftRouting.bar > 0
      ? t("tableOp.cart.routeBar", {
          count: draftRouting.bar,
          defaultValue: "{{count}} para o bar",
        })
      : null,
    draftRouting.direct > 0
      ? t("tableOp.cart.routeDirect", {
          count: draftRouting.direct,
          defaultValue: "{{count}} direto na conta",
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Rodadas enviadas, em ordem cronologica, para a comanda persistente.
  const sentRounds = [...sentOrders].sort((a, b) =>
    (a.sentAt ?? a.createdAt).localeCompare(b.sentAt ?? b.createdAt),
  );

  return createPortal(
    <div
      className="salon-modal-backdrop table-operation-v2-backdrop"
      onMouseDown={onClose}
      data-table-operation-state={view}
      data-ui-version="2"
      data-ui-scope="portal"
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
        {/* Cabecalho */}
        <header
          className="salon-modal-head"
          inert={customizingProductId ? true : undefined}
          aria-hidden={customizingProductId ? true : undefined}
        >
          <div className="salon-modal-id">
            <div className="salon-modal-code">{table.code}</div>
            <div className="salon-modal-titles">
              <div className="salon-modal-kicker">
                {t("tableOp.header.kicker")}
              </div>
              <div className="salon-modal-title-row">
                <strong id="table-operation-title">{tableName}</strong>
                <span className="salon-status-pill">
                  <i aria-hidden="true" />
                  {statusLabel(t, table.status)}
                </span>
                <span id="table-operation-context" className="salon-modal-area">
                  {areaName}
                </span>
              </div>
            </div>
          </div>

          {view === "work" && (
            <div className="salon-stat-quad">
              <div>
                <span>{t("tableOp.header.rounds", "Rodadas")}</span>
                <strong>
                  {t("tableOp.header.roundCount", {
                    count: sentOrders.length,
                    defaultValue: "{{count}} rodada",
                    defaultValue_other: "{{count}} rodadas",
                  })}
                  {" · "}
                  {t("tableOp.header.itemCount", {
                    count: sentItemCount,
                    defaultValue: "{{count}} item",
                    defaultValue_other: "{{count}} itens",
                  })}
                </strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>{t("tableOp.header.production", "Produção")}</span>
                <strong>
                  {preparingTicketCount === 0 &&
                  readyProductionTickets.length === 0
                    ? t("tableOp.header.productionIdle", "—")
                    : [
                        preparingTicketCount > 0
                          ? t("tableOp.header.productionPreparing", {
                              count: preparingTicketCount,
                              defaultValue: "{{count}} em preparo",
                            })
                          : null,
                        readyProductionTickets.length > 0
                          ? t("tableOp.header.productionReady", {
                              count: readyProductionTickets.length,
                              defaultValue: "{{count}} pronto",
                              defaultValue_other: "{{count}} prontos",
                            })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>{t("tableOp.header.bill")}</span>
                <strong className="is-accent">
                  {formatCurrency(bill?.totalCents ?? 0)}
                </strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>{t("tableOp.header.people")}</span>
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
            aria-label={t("tableOp.actions.close")}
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
              <strong>{t("tableOp.loading.title")}</strong>
              {t("tableOp.loading.detail")}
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
              <strong>{t("tableOp.error.title")}</strong>
              {t("tableOp.error.detail")}
            </span>
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-sm"
              onClick={() => void sessionQuery.refetch()}
            >
              <RefreshCcw size={15} />
              {t("tableOp.actions.retry")}
            </button>
          </div>
        )}

        {/* ===== Abrir atendimento ===== */}
        {view === "abrir" && (
          <div className="salon-abrir">
            <div className="salon-abrir-icon">
              <Users size={28} />
            </div>
            <div className="salon-abrir-kicker">{t("tableOp.open.kicker")}</div>
            <h3>{t("tableOp.open.title")}</h3>
            <p>{t("tableOp.open.body")}</p>

            <div className="salon-stepper-row">
              <span>{t("tableOp.open.people")}</span>
              <div className="salon-stepper">
                <button
                  type="button"
                  onClick={() =>
                    setPartySize((current) => Math.max(1, current - 1))
                  }
                  disabled={submitting || partySize <= 1}
                  aria-label={t("tableOp.open.fewerPeople")}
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
                  aria-label={t("tableOp.open.morePeople")}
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
              {t("tableOp.open.openAndOrder")}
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
                {reserveOpen
                  ? t("tableOp.reserve.closeForm")
                  : t("tableOp.reserve.open")}
              </button>
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-md"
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
              <div
                id="table-operation-reservation"
                className="salon-reserve-form"
              >
                <label className="ds-field is-wide">
                  <span className="ds-field-label">
                    {t("tableOp.reserve.customer")}
                  </span>
                  <span className="ds-input">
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
                  </span>
                </label>
                <label className="ds-field">
                  <span className="ds-field-label">
                    {t("tableOp.reserve.phone")}
                  </span>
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
                  <span className="ds-field-label">
                    {t("tableOp.reserve.people")}
                  </span>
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
                  <span className="ds-field-label">
                    {t("tableOp.reserve.date")}
                  </span>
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
                  <span className="ds-field-label">
                    {t("tableOp.reserve.time")}
                  </span>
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
                  {t("tableOp.reserve.create")}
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
              {view === "suja"
                ? t("tableOp.state.dirtyTitle")
                : t("tableOp.state.blockedTitle")}
            </h3>
            <p>
              {view === "suja"
                ? t("tableOp.state.dirtyBody")
                : t("tableOp.state.blockedBody")}
            </p>
            <button
              type="button"
              className="ds-btn ds-btn-primary ds-btn-lg"
              disabled={submitting}
              onClick={() =>
                void updateTableStatus(
                  "AVAILABLE",
                  view === "suja"
                    ? t("tableOp.toasts.tableCleaned")
                    : t("tableOp.toasts.tableUnblocked"),
                )
              }
            >
              {view === "suja"
                ? t("tableOp.actions.markClean")
                : t("tableOp.actions.unblockTable")}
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
                aria-label={t("tableOp.header.kicker")}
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
                  {t("tableOp.tabs.comanda")}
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
                  {t("tableOp.tabs.conta")}
                </button>
              </div>
              {elapsedLabel && (
                <div className="salon-work-time">
                  <Clock size={14} />
                  {t("tableOp.header.elapsed", { elapsed: elapsedLabel })}
                </div>
              )}
            </div>

            {/* Regiao viva SEMPRE montada — leitores de tela so anunciam
                mudancas de conteudo em regioes que ja existem na arvore. */}
            <div
              role="status"
              className={
                !browserOnline || !realtimeConnected
                  ? "salon-offline-strip"
                  : "ros-sr-only"
              }
              inert={customizingProductId ? true : undefined}
              aria-hidden={customizingProductId ? true : undefined}
            >
              {(!browserOnline || !realtimeConnected) && (
                <>
                  <WifiOff size={15} />
                  <span>
                    {!browserOnline
                      ? t("tableOp.offline.title", "Operação offline")
                      : t(
                          "tableOp.offline.realtimeDown",
                          "Tempo real indisponível · atualizando a cada 3s",
                        )}
                  </span>
                  {lastSyncLabel && (
                    <small>
                      {t("tableOp.offline.lastSync", {
                        time: lastSyncLabel,
                        defaultValue: "Última sincronização: {{time}}",
                      })}
                    </small>
                  )}
                  {!browserOnline && (
                    <small>
                      {t(
                        "tableOp.offline.financialHint",
                        "Pagamentos e fechamento exigem conexão.",
                      )}
                    </small>
                  )}
                </>
              )}
            </div>

            {canDeliverReadyTickets && (
              <div
                className="salon-ready-strip"
                inert={customizingProductId ? true : undefined}
                aria-hidden={customizingProductId ? true : undefined}
              >
                <PackageCheck size={16} />
                {t("tableOp.comanda.readyStrip", { count: readyItemCount })}
                <button
                  type="button"
                  className="ds-btn ds-btn-secondary ds-btn-sm"
                  disabled={submitting}
                  onClick={() => void deliverReadyItems()}
                >
                  {t("tableOp.comanda.deliverNow")}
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
                {/* Cardapio */}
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
                        placeholder={t("tableOp.comanda.searchPlaceholder")}
                      />
                    </span>
                    <div className="salon-cats">
                      {categories.length > 1 && (
                        <button
                          type="button"
                          className={
                            categoryId === "ALL"
                              ? "salon-cat is-active"
                              : "salon-cat"
                          }
                          onClick={() => setCategoryId("ALL")}
                        >
                          {t("tableOp.comanda.allCategories")}
                        </button>
                      )}
                      {categories.map(([id, name]) => (
                        <button
                          key={id}
                          type="button"
                          className={
                            categoryId === id || categories.length === 1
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
                          ? t("tableOp.comanda.lockedPaymentStage")
                          : t("tableOp.comanda.lockedGeneric")}
                      </div>
                    ) : (
                      <>
                        <div className="salon-prod-grid">
                          {filteredProducts.map((product) => {
                            const [tileBg, tileFg] = productTile(product.id);
                            const hasModifiers = Boolean(
                              product.modifierGroups?.length,
                            );
                            const soldOut = !product.isAvailable;
                            const prodClass = [
                              "salon-prod",
                              soldOut ? "is-soldout" : null,
                              justAddedProductId === product.id
                                ? "is-just-added"
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" ");
                            return (
                              <article key={product.id} className={prodClass}>
                                <button
                                  type="button"
                                  className="salon-prod-main"
                                  disabled={submitting || soldOut}
                                  onClick={() => {
                                    flashAdded(product.id);
                                    void quickAddProduct(product);
                                  }}
                                  aria-label={t(
                                    "tableOp.comanda.addProductAria",
                                    {
                                      name: product.name,
                                      price: formatCurrency(
                                        product.priceCents,
                                      ),
                                    },
                                  )}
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
                                        t("tableOp.comanda.noCategory")}
                                    </small>
                                    <span className="salon-menu-station">
                                      {product.kitchenStation?.name ??
                                        t(
                                          "tableOp.comanda.serviceDirect",
                                          "Direto na conta",
                                        )}
                                      {soldOut &&
                                        ` · ${t("tableOp.comanda.soldOut", "Esgotado")}`}
                                    </span>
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
                                    aria-label={t(
                                      "tableOp.comanda.customizeAria",
                                      { name: product.name },
                                    )}
                                    title={t("tableOp.comanda.customizeAria", {
                                      name: product.name,
                                    })}
                                    disabled={submitting || soldOut}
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
                            {t("tableOp.comanda.noResults")}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Personalizacao (modificadores/observacao) */}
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
                          aria-label={t("tableOp.customizer.backToMenu")}
                        >
                          <X size={15} />
                        </button>
                        <div>
                          <strong id="table-operation-customizer-title">
                            {customizingProduct?.name ??
                              t("tableOp.customizer.loading")}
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
                            {t("tableOp.customizer.loadingOptions")}
                          </div>
                        ) : customizingQuery.isError || !customizingProduct ? (
                          <div className="salon-menu-empty">
                            {t("tableOp.customizer.loadError")}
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
                              <span className="ds-field-label">
                                {t("tableOp.customizer.notes")}
                              </span>
                              <textarea
                                className="ds-textarea"
                                rows={2}
                                value={customNotes}
                                onChange={(event) =>
                                  setCustomNotes(event.target.value)
                                }
                                placeholder={t(
                                  "tableOp.customizer.notesPlaceholder",
                                )}
                              />
                            </label>
                            {modifierErrors.length > 0 && selectionsTouched && (
                              <span className="ds-field-error">
                                {t("tableOp.customizer.requiredHint")}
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
                            aria-label={t("tableOp.customizer.decreaseQty")}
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
                            aria-label={t("tableOp.customizer.increaseQty")}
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
                          {t("tableOp.customizer.addWithPrice", {
                            price: formatCurrency(customUnitCents * customQty),
                          })}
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
                        <strong>{t("tableOp.cart.title")}</strong>
                        <span>
                          {draftCount === 0
                            ? t("tableOp.cart.empty")
                            : t("tableOp.cart.items", { count: draftCount })}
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
                        {t("tableOp.cart.clear")}
                      </button>
                    )}
                  </div>

                  <div className="salon-cart-items">
                    {draftItems.length === 0 ? (
                      sentRounds.length > 0 ? (
                        <div className="salon-cart-empty is-compact">
                          <span className="salon-cart-empty-icon">
                            <ShoppingBag size={18} />
                          </span>
                          <small>
                            {t(
                              "tableOp.cart.emptyNextRound",
                              "Nenhum item em montagem. Toque no cardápio para iniciar a próxima rodada.",
                            )}
                          </small>
                        </div>
                      ) : (
                        <div className="salon-cart-empty">
                          <span className="salon-cart-empty-icon">
                            <ShoppingBag size={30} />
                          </span>
                          <strong>{t("tableOp.cart.emptyTitle")}</strong>
                          <small>{t("tableOp.cart.emptyBody")}</small>
                        </div>
                      )
                    ) : (
                      draftItems.map((item) => {
                        const [tileBg, tileFg] = productTile(item.productId);
                        return (
                          <div key={item.id} className="salon-cart-line">
                            <span
                              className="salon-cart-line-tile"
                              style={{ background: tileBg, color: tileFg }}
                            >
                              {productInitials(
                                item.product?.name ??
                                  t("tableOp.comanda.productFallback"),
                              )}
                            </span>
                            <span className="salon-cart-line-copy">
                              <strong>
                                {item.product?.name ??
                                  t("tableOp.comanda.productFallback")}
                              </strong>
                              <small>
                                {t("tableOp.cart.perUnit", {
                                  price: formatCurrency(item.unitPriceCents),
                                })}
                              </small>
                              <ModifierSummary
                                modifiers={item.modifiers ?? []}
                              />
                              {item.notes && (
                                <small>
                                  {t("tableOp.cart.notes", {
                                    notes: item.notes,
                                  })}
                                </small>
                              )}
                            </span>
                            <span className="salon-qty">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() =>
                                  void changeDraftItemQty(item, -1)
                                }
                                aria-label={t("tableOp.customizer.decreaseQty")}
                              >
                                <Minus size={14} />
                              </button>
                              <strong>{item.quantity}</strong>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void changeDraftItemQty(item, 1)}
                                aria-label={t("tableOp.customizer.increaseQty")}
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

                    {sentRounds.length > 0 && (
                      <div className="salon-rounds">
                        <span className="salon-rounds-kicker">
                          {t("tableOp.rounds.kicker", "Enviados")}
                        </span>
                        {sentRounds.map((order, roundIndex) => {
                          const sentAtIso = order.sentAt ?? order.createdAt;
                          return (
                            <div key={order.id} className="salon-round">
                              <div className="salon-round-head">
                                {t("tableOp.rounds.title", {
                                  number: String(roundIndex + 1).padStart(
                                    2,
                                    "0",
                                  ),
                                  defaultValue: "Rodada {{number}}",
                                })}
                                <small>{formatTime(sentAtIso)}</small>
                              </div>
                              {(order.items ?? []).map((item) => {
                                const { station, hasStation } =
                                  stationOfItem(item);
                                const stationLabel = hasStation
                                  ? (station?.name ??
                                    (station?.type === "BAR"
                                      ? t("tableOp.rounds.stationBar", "Bar")
                                      : t(
                                          "tableOp.rounds.stationKitchen",
                                          "Cozinha",
                                        )))
                                  : t(
                                      "tableOp.comanda.serviceDirect",
                                      "Direto na conta",
                                    );
                                const status = roundItemStatus(t, item.status);
                                const showElapsed =
                                  item.status !== "DELIVERED" &&
                                  item.status !== "CANCELLED";
                                return (
                                  <div
                                    key={item.id}
                                    className="salon-round-item"
                                  >
                                    <div className="salon-round-item-main">
                                      <b>{item.quantity}×</b>
                                      <span>
                                        {item.product?.name ??
                                          productsById.get(item.productId)
                                            ?.name ??
                                          t("tableOp.comanda.productFallback")}
                                      </span>
                                    </div>
                                    <div className="salon-round-item-meta">
                                      <span>{stationLabel}</span>
                                      <span className={status.cls}>
                                        {status.label}
                                      </span>
                                      {showElapsed && (
                                        <span>
                                          {formatElapsed(
                                            minutesSince(
                                              item.sentAt ?? sentAtIso,
                                            ),
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="salon-cart-foot">
                    <div className="salon-cart-total">
                      <span>{t("tableOp.cart.total")}</span>
                      <strong>{formatCurrency(draftTotal)}</strong>
                    </div>
                    <button
                      type="button"
                      className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                      disabled={submitting || draftItems.length === 0}
                      onClick={() => void sendDraft()}
                    >
                      <Send size={17} />
                      <span>
                        {draftCount > 0
                          ? t("tableOp.cart.sendCount", {
                              count: draftCount,
                              defaultValue: "Enviar {{count}} item",
                              defaultValue_other: "Enviar {{count}} itens",
                            })
                          : t("tableOp.cart.send")}
                        {routingLabel && (
                          <span className="salon-send-sub">{routingLabel}</span>
                        )}
                      </span>
                    </button>
                    {canRequestBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-secondary ds-btn-md ds-btn-block"
                        onClick={() => setWorkTab("conta")}
                      >
                        {t("tableOp.actions.reviewBill", "Revisar conta")}
                      </button>
                    )}
                    {canCancelEmptySession && (
                      <button
                        type="button"
                        className="salon-cart-cancel-session"
                        disabled={submitting}
                        onClick={() => void cancelEmptySession()}
                      >
                        {t("tableOp.actions.cancelEmptySession")}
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
                  <div className="salon-pane-kicker">
                    {t("tableOp.conta.sentItems")}
                  </div>
                  {sentItems.length === 0 ? (
                    <div className="salon-sent-empty">
                      {t("tableOp.conta.sentEmpty")}
                    </div>
                  ) : (
                    <div className="salon-sent-list">
                      {sentItems.map((item) => (
                        <div key={item.id} className="salon-sent-line">
                          <span className="salon-sent-qty">
                            {item.quantity}×
                          </span>
                          <span className="salon-sent-name">
                            {item.product?.name ??
                              t("tableOp.comanda.productFallback")}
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
                    /*
                      `open` por padrao nao e preferencia estetica. O conteudo de
                      um details FECHADO continua medivel e clicavel no Chromium
                      (content-visibility:hidden preserva a geometria), mas o
                      navegador RECUSA foco nele. Colapsado, "Pre-conta" era um
                      botao que responde ao clique e nunca recebe foco: quem
                      abre a previa pelo teclado nao tem para onde voltar ao
                      fechar, e o foco cai no body no meio de fechar a conta.
                      Alem disso a pre-conta e a acao mais usada da aba —
                      esconde-la custava um clique por mesa.
                    */
                    <details className="salon-docs-panel" open>
                      <summary>
                        <FileText size={15} />
                        {t("tableOp.docs.title", "Documentos")}
                        <small>
                          {billClosed
                            ? t("tableOp.docs.closed", "Conta encerrada")
                            : t(
                                "tableOp.docs.stillOpen",
                                "Atendimento ainda aberto",
                              )}
                        </small>
                      </summary>
                      <div className="salon-docs-body">
                        <div className="salon-docs-row">
                          <PrintButton
                        load={(printToken) =>
                          api.documents.preBill(printToken, bill.id)
                        }
                        escposPath={`bills/${bill.id}/pre-bill`}
                        reference={{ type: "bill", id: bill.id }}
                        permission="document.print_bill"
                        label={t("tableOp.conta.preBill")}
                        icon={<ReceiptText size={15} />}
                      />
                      {finalReady && (
                        <PrintButton
                          load={(printToken) =>
                            api.documents.finalBill(printToken, bill.id)
                          }
                          escposPath={`bills/${bill.id}/final-bill`}
                          reference={{ type: "bill", id: bill.id }}
                          permission="document.print_bill"
                          label={t("tableOp.conta.finalBill")}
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
                          escposPath={`payments/${payment.id}/receipt`}
                          reference={{ type: "payment", id: payment.id }}
                          permission="document.print_bill"
                          label={t("tableOp.conta.receipt", {
                            method: documentPaymentMethodLabel(payment.method),
                          })}
                          variant="chip"
                        />
                      ))}
                        </div>
                      </div>
                    </details>
                  )}
                </div>

                {/* Resumo + fechamento */}
                <div className="salon-conta-side">
                  <div className="salon-resumo">
                    <div
                      className="salon-pane-kicker"
                      style={{ marginBottom: 0 }}
                    >
                      {t("tableOp.conta.summary")}
                    </div>
                    <div className="salon-resumo-line">
                      <span>{t("tableOp.conta.subtotal")}</span>
                      <b>{formatCurrency(bill?.subtotalCents ?? 0)}</b>
                    </div>
                    <div className="salon-resumo-line">
                      <span>{t("tableOp.conta.serviceFee")}</span>
                      <b>{formatCurrency(bill?.serviceFeeCents ?? 0)}</b>
                    </div>
                    {(bill?.discountCents ?? 0) > 0 && (
                      <div className="salon-resumo-line">
                        <span>{t("tableOp.conta.discount")}</span>
                        <b>-{formatCurrency(bill?.discountCents ?? 0)}</b>
                      </div>
                    )}
                    <div className="salon-resumo-divider" aria-hidden="true" />
                    <div className="salon-resumo-total">
                      <span>{t("tableOp.conta.total")}</span>
                      <strong>{formatCurrency(bill?.totalCents ?? 0)}</strong>
                    </div>
                    <div className="salon-resumo-line">
                      <span>{t("tableOp.conta.paid")}</span>
                      <b>{formatCurrency(bill?.paidCents ?? 0)}</b>
                    </div>
                    <div className="salon-resumo-line">
                      <span>{t("tableOp.conta.remaining")}</span>
                      <b>{formatCurrency(remainingCents)}</b>
                    </div>

                    {hasSession && token && (
                      <div className="salon-customer-block">
                        <span>{t("tableOp.conta.customer")}</span>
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

                  {bill &&
                    ["PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID", "CLOSED"].includes(
                      billStatus,
                    ) && (
                      <PaymentPanel
                        token={token}
                        bill={bill}
                        canRegister={can("bill.payment.register")}
                        canSplit={can("bill.payment.register")}
                        disabled={submitting || financialLocked || billClosed}
                        onBillChange={() => refreshAll()}
                        onNotify={(message, severity) =>
                          severity === "danger"
                            ? toast.danger(message)
                            : toast.info(message)
                        }
                      />
                    )}

                  <div className="salon-conta-foot">
                    {productionPending && billStatus === "OPEN" && (
                      <div className="salon-conta-hint">
                        <AlertTriangle size={15} />
                        {t("tableOp.conta.productionHint")}
                      </div>
                    )}
                    {canRequestBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting || financialLocked}
                        onClick={() => void requestBill()}
                      >
                        <ReceiptText size={17} />
                        {t("tableOp.actions.goToPayment", "Ir para pagamento")}
                      </button>
                    )}
                    {(canCloseBill || canCloseSession) && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-primary ds-btn-lg ds-btn-block"
                        disabled={submitting || financialLocked}
                        onClick={() =>
                          void (canCloseBill && !can("table.session.close")
                            ? closeBill()
                            : closeAttendance())
                        }
                      >
                        <CheckCircle2 size={17} />
                        {canCloseBill && !can("table.session.close")
                          ? t("tableOp.actions.closeBill")
                          : t(
                              "tableOp.actions.closeAttendance",
                              "Encerrar atendimento e enviar para limpeza",
                            )}
                      </button>
                    )}
                    {canResumeBill && (
                      <button
                        type="button"
                        className="ds-btn ds-btn-secondary ds-btn-md ds-btn-block"
                        disabled={submitting || financialLocked}
                        onClick={() => void resumeBill()}
                      >
                        <RefreshCcw size={15} />
                        {t("tableOp.actions.resumeConsumption", "Retomar consumo")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

    </div>,
    document.body,
  );
}


function localDateString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}
