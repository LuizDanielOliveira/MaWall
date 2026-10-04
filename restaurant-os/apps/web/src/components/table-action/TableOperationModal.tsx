/* -------------------------------------------------------------------------- */
/* Modal "Operacao da mesa" — redesign (Claude Design 2026-07).                */
/* Um unico modal para toda a operacao da mesa:                                */
/*   livre → abrir atendimento (stepper de pessoas, reservar, bloquear)       */
/*   suja/bloqueada → acao unica centralizada                                  */
/*   com sessao → abas Comanda (cardapio + pedido real) e Conta (fechamento)  */
/* Todos os fluxos usam as APIs reais (sessao/pedido/modificadores/conta/     */
/* pagamento/documentos/cliente) — nada simulado.                              */
/* -------------------------------------------------------------------------- */

import { operatorErrorMessage } from "../../lib/operator-error";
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
  ShoppingBag,
  Users,
  WifiOff,
  X,
  ArrowLeft,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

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
import { useRealtime } from "../../realtime/use-realtime";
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
import { decideRoundSend } from "../../lib/table-round-send";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useToast } from "../../ui/components";
import { ConfirmDialog } from "../../ui/components/ConfirmDialog";
import { SessionCustomerPicker } from "./SessionCustomerPicker";
import { OrderPad } from "./OrderPad";
import { PaymentPanel } from "./PaymentPanel";
import {
  getProductionTickets,
  getRemainingCents,
  hasPendingProduction,
} from "./table-action.utils";

/**
 * Item que o dedo ja lancou e a rede ainda nao confirmou.
 *
 * Ele carrega o payload INTEIRO, e nao so o rotulo, porque e ele que vira o
 * pedido de novo quando a rede falha e alguem toca em "Repetir": guardar
 * apenas o nome deixaria a repeticao sem o que enviar.
 */
type LinhaPendente = {
  key: string;
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  modifiers: ModifierSelection[];
  notes?: string;
  failed: boolean;
};

type TableOperationModalProps = {
  token: string | null;
  table: RestaurantTable;
  products: Product[];
  permissions: readonly string[];
  /** Decisao da IA que trouxe o operador ate aqui → acao concluida vira ACCEPTED. */
  aiDecisionId?: string | null;
  onClose: () => void;
  onRefresh: () => Promise<void> | void;
};

/*
 * TRES EIXOS, TRES RESPOSTAS.
 *
 * O dono apontou que "Ocupada", "Em preparo" e "Pagamento" apareciam como se
 * fossem o mesmo tipo de estado. Nao sao: a MESA esta ocupada, a PRODUCAO
 * esta preparando e a CONTA esta em aberto — e uma coisa nao anula a outra.
 * O enum do servidor mistura as tres (`WAITING_SERVICE` e `ORDER_IN_PROGRESS`
 * sao producao; `WAITING_PAYMENT` e financeiro), entao a pilula do cabecalho
 * dizia "Em preparo" e a pessoa perdia de vista que a mesa seguia ocupada.
 *
 * Trocar o enum e migracao de banco. Apresentar os eixos separados nao e —
 * e e disso que a tela precisa. Aqui a pilula volta a responder UMA pergunta:
 * o que esta acontecendo com a MESA. Producao e dinheiro tem cada um o seu
 * lugar no quadro ao lado.
 */
const eixoDaMesa: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  // Producao andando nao muda o fato de a mesa estar em atendimento.
  WAITING_SERVICE: "occupied",
  ORDER_IN_PROGRESS: "occupied",
  // Este e de fato um estado da MESA: ela pediu a conta e nao recebe mais
  // pedido novo sem uma acao explicita.
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function rotuloDaMesa(t: TFunction, status: TableStatus) {
  return t(`tableOp.status.${eixoDaMesa[status]}`);
}

/*
 * O eixo financeiro reusa `billing.status.*`, que ja existe e ja e traduzido
 * nos dois catalogos. Inventar `tableOp.payment.*` criaria um segundo
 * vocabulario para a mesma coisa — exatamente a inconsistencia de linguagem
 * que o diagnostico lista.
 */
function rotuloDaConta(
  t: TFunction,
  billStatus: string | null | undefined,
  paidCents: number,
  totalCents: number,
) {
  if (!billStatus) return null;
  if (billStatus === "PAID" || billStatus === "CLOSED") {
    return t("billing.status.paid");
  }
  if (paidCents > 0 && paidCents < totalCents) {
    return t("billing.status.partiallyPaid");
  }
  if (billStatus === "PAYMENT_REQUESTED") {
    return t("billing.status.paymentRequested");
  }
  return t("billing.status.open");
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

export function TableOperationModal({
  token,
  table,
  products,
  permissions,
  aiDecisionId = null,
  onClose,
  onRefresh,
}: TableOperationModalProps) {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { connected: realtimeConnected } = useRealtime();
  const permissionsRef = useRef(permissions);
  permissionsRef.current = permissions;
  const can = (permission: string) => permissions.includes(permission);
  const canNow = (permission: string) =>
    permissionsRef.current.includes(permission);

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
  const lastTableIdRef = useRef(table.id);
  const dialogRef = useRef<HTMLDivElement>(null);
  const customizerRef = useRef<HTMLDivElement>(null);
  /*
   * A OPERACAO DE MESA DEIXOU DE SER UM DIALOGO.
   *
   * Ela era um portal no `<body>` com backdrop, `role="dialog"` e
   * `aria-modal="true"`. Isso e o que o dono chamou de "sensacao de
   * aprisionamento": a tela inteira sumia atras de um blur, o menu lateral e o
   * estado de rede desapareciam, e voltar exigia achar um X.
   *
   * Agora ela e a TELA da rota `/dashboard/{floor|tables}/table/:id`, que ja
   * existia e ja sobrevivia ao botao voltar do navegador — so nao tinha
   * conteudo proprio. Como tela, ela nao pode declarar `aria-modal`: nao ha
   * nada atras dela para tornar inerte.
   *
   * O que o ciclo de vida de dialogo dava e precisa continuar existindo:
   *   - Esc volta para o mapa (abaixo);
   *   - o foco entra na tela ao abrir, em vez de ficar no botao que sumiu.
   * O que ele dava e NAO deve mais existir: trava de scroll do body e
   * armadilha de foco. Uma tela nao aprisiona o teclado.
   *
   * O personalizador de produto continua sendo dialogo de verdade — ele SE
   * sobrepoe a esta tela — e mantem o ciclo completo.
   */
  useDialogLifecycle(
    customizerRef,
    () => setCustomizingProductId(null),
    Boolean(customizingProductId),
  );

  useEffect(() => {
    const tela = dialogRef.current;
    if (!tela) return;
    // Foco no proprio painel: quem clicou na mesa perdeu o botao de origem,
    // entao o leitor de tela precisa de um ponto de entrada nomeado.
    tela.focus({ preventScroll: true });
  }, []);

  /*
   * O Esc sai pela MESMA porta que o botao, com a mesma guarda de rascunho.
   *
   * Via ref, e nao via dependencia: o efeito so reassina quando o
   * personalizador abre ou fecha, entao uma funcao capturada na assinatura
   * envelheceria junto com a contagem de itens — o aviso deixaria de aparecer
   * exatamente para quem acabou de lancar alguma coisa.
   */
  /*
   * CONFIRMACAO EM COMPONENTE, NAO NO NAVEGADOR.
   *
   * `window.confirm` aparece com o chrome do navegador ("o site X diz"), so
   * aceita "OK" e "Cancelar", e BLOQUEIA a thread — num terminal de salao isso
   * congela o relogio do atendimento e a fila de lancamento no meio da acao.
   * E, pior, ele nao tem onde explicar a CONSEQUENCIA: "Tem certeza?" nao da
   * ao operador nada para conferir contra a mesa que ele esta olhando.
   *
   * O `confirm` era sincrono; o dialogo nao. Em vez de reescrever cada chamada
   * como maquina de estados, `pedirConfirmacao` devolve uma promessa que o
   * dialogo resolve — as chamadas continuam lendo como antes, com `await`.
   */
  type PedidoDeConfirmacao = {
    title: string;
    body: string;
    consequences?: readonly string[];
    footnote?: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
  };
  const [confirmacao, setConfirmacao] = useState<PedidoDeConfirmacao | null>(
    null,
  );
  const respostaRef = useRef<((aceitou: boolean) => void) | null>(null);

  function pedirConfirmacao(pedido: PedidoDeConfirmacao): Promise<boolean> {
    return new Promise<boolean>((resolver) => {
      respostaRef.current = resolver;
      setConfirmacao(pedido);
    });
  }

  function responderConfirmacao(aceitou: boolean) {
    const resolver = respostaRef.current;
    respostaRef.current = null;
    setConfirmacao(null);
    resolver?.(aceitou);
  }

  const sairRef = useRef<() => void>(onClose);
  useEffect(() => {
    function aoTeclar(evento: KeyboardEvent) {
      if (evento.key !== "Escape") return;
      /*
       * QUEM ESTA POR CIMA GANHA A TECLA.
       *
       * A primeira versao testava so `customizingProductId`, e o gate mostrou
       * dois furos: fechar a previa de documento fechava a operacao junto, e
       * o Esc sobre o personalizador levava os dois. A razao e que este e um
       * ouvinte de `window` — o `stopPropagation` que os dialogos usam nao
       * alcanca outro ouvinte no mesmo alvo, e a tela nao tem como conhecer,
       * uma a uma, as camadas que podem se abrir sobre ela.
       *
       * A pergunta certa nao e "qual dialogo esta aberto", e sim "existe
       * ALGUM". `dialog-lifecycle` ja publica isso na raiz desde que o botao
       * flutuante precisou da mesma informacao. Uma camada aberta — esta,
       * futura, de quem for — cala o Esc da tela.
       *
       * E a pergunta tem de ser feita na CAPTURA, nao na bolha. Perguntando na
       * bolha a resposta chega tarde: o handler do dialogo de cima ja rodou,
       * o React ja processou o fechamento dele de forma sincrona (keydown e
       * evento discreto), a limpeza ja liberou a trava e o marcador ja saiu da
       * raiz. A tela entao lia "nenhuma camada aberta" e se fechava junto —
       * era assim que fechar a previa de documento levava a operacao de mesa
       * embora. Na captura a tela pergunta ANTES de qualquer camada reagir.
       */
      if (document.documentElement.dataset.overlayOpen) return;
      /*
       * E o marcador nao basta sozinho. Ele nasce dentro de um efeito, entao
       * existe uma janela entre o dialogo aparecer e a raiz saber disso; o
       * gate mediu exatamente essa janela, com o personalizador visivel e a
       * operacao fechando junto. A presenca de um `role="dialog"` no documento
       * e verdade no mesmo instante em que o dialogo existe, sem depender de
       * efeito nenhum — e todo dialogo desta base declara o papel.
       *
       * Menos o de uma tela GUARDADA (rodada 3, 04/10/2026,
       * components/layout/SectionSwap.tsx): o Salao guardado com a gaveta da
       * mesa aberta continua no DOM, oculto, e calaria o Esc daqui para sempre.
       */
      const dialogos = document.querySelectorAll('[role="dialog"]');
      for (const dialogo of dialogos) {
        if (!dialogo.closest('[data-section-kept="hidden"]')) return;
      }
      if (customizingProductId) return;
      sairRef.current();
    }
    window.addEventListener("keydown", aoTeclar, true);
    return () => window.removeEventListener("keydown", aoTeclar, true);
  }, [customizingProductId]);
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
    enabled: Boolean(token && tableSessionId && can("table.view")),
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
    !productionPending &&
    can("table.session.close");
  const canAddItems =
    hasSession &&
    billStatus === "OPEN" &&
    !paymentStage &&
    table.status !== "BLOCKED" &&
    table.status !== "DIRTY" &&
    can("product.view") &&
    can("order.item.add") &&
    (Boolean(draftOrder) || can("order.create"));
  const canOpenSession = can("table.session.open");
  const canManageTable = can("table.manage");
  const canManageReservations = can("reservation.manage");
  const canEditDraft = can("order.item.add");
  const canCancelDraft = can("order.item.cancel");
  const canSendDraft = can("order.send_to_kitchen");
  const canSetSessionCustomer =
    can("table.session.open") && can("customer.view");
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
    enabled: Boolean(
      token && customizingProductId && canAddItems && can("product.view"),
    ),
  });
  const customizingProduct = customizingQuery.data ?? null;
  useEffect(() => {
    if (!canManageReservations) setReserveOpen(false);
    if (!canAddItems) setCustomizingProductId(null);
  }, [canAddItems, canManageReservations]);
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
    const id = window.setInterval(
      () => setClockTick((tick) => tick + 1),
      30_000,
    );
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
        operatorErrorMessage(error, t, t("tableOp.toasts.operationalError")),
      );
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  function hasCurrentAuthority(...required: string[]) {
    const allowed = Boolean(token) && required.every(canNow);
    if (!allowed) toast.warning(t("common.accessRestricted"));
    return allowed;
  }

  /* ----- Acoes: abrir / reservar / bloquear / limpar ----------------------- */

  async function openSession() {
    if (!hasCurrentAuthority("table.session.open")) return;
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
    if (!hasCurrentAuthority("reservation.manage")) return;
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
    if (!hasCurrentAuthority("table.manage")) return;
    if (status === "BLOCKED") {
      const aceitou = await pedirConfirmacao({
        title: t("tableOp.confirm.blockTitle"),
        body: t("tableOp.confirm.blockTable"),
        consequences: [
          t("tableOp.confirm.blockNoNewOrders"),
          t("tableOp.confirm.blockUntilUnblocked"),
        ],
        confirmLabel: t("tableOp.confirm.blockAction"),
        cancelLabel: t("tableOp.confirm.keepAvailable"),
        danger: true,
      });
      if (!aceitou) return;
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
    if (
      !tableSessionId ||
      !canAddItems ||
      !hasCurrentAuthority("order.create", "order.item.add", "product.view")
    ) {
      return null;
    }
    return runAction(() => api.createOrder(token as string, tableSessionId));
  }

  /* ----- Lancamento rapido: o dedo na frente, a rede atras ------------------ */

  /**
   * O RASCUNHO PELO ID, EM REF — e nao pela variavel de render.
   *
   * A fila de escrita e assincrona: quando a segunda tarefa roda, o `draftOrder`
   * capturado no fechamento dela pode ser o de antes de a primeira tarefa ter
   * criado o pedido. Duas tarefas lendo `null` criariam DOIS rascunhos para a
   * mesma mesa, e metade dos itens sumiria da comanda. A ref e escrita assim
   * que o pedido nasce, dentro da propria fila, entao a proxima tarefa ja o ve.
   */
  const rascunhoIdRef = useRef<string | null>(null);
  useEffect(() => {
    rascunhoIdRef.current = draftOrder?.id ?? null;
  }, [draftOrder?.id]);

  const filaRef = useRef<Promise<void>>(Promise.resolve());
  const atualizacaoRef = useRef<number | null>(null);
  const bufferRef = useRef(
    new Map<string, { key: string; product: Product; quantity: number }>(),
  );
  const descargaRef = useRef<number | null>(null);
  /**
   * Quando a ultima descarga saiu. E o que distingue "primeiro toque" de
   * "toque no meio de uma rajada" — um sinalizador de timer nao serve, porque
   * ele volta a ficar vazio assim que a descarga roda, e ai TODO toque viraria
   * uma escrita.
   */
  const ultimaDescargaRef = useRef(0);
  /**
   * Chaves das linhas otimistas que a fila NAO conseguiu gravar. Vive num ref,
   * e nao no estado, porque quem pergunta e o `sendDraft` DEPOIS de um `await`:
   * a essa altura o `pendentes` capturado no render pode ser de antes da falha,
   * e ler o valor velho e como nao ter a guarda.
   */
  const falhasRef = useRef(new Set<string>());
  /** Um envio de rodada por vez: dois toques nao fecham duas rodadas. */
  const enviandoRef = useRef(false);
  const [pendentes, setPendentes] = useState<LinhaPendente[]>([]);

  useEffect(
    () => () => {
      if (atualizacaoRef.current) window.clearTimeout(atualizacaoRef.current);
      if (descargaRef.current) window.clearTimeout(descargaRef.current);
    },
    [],
  );

  /*
   * TROCAR DE MESA ESVAZIA A FILA OTIMISTA.
   *
   * O reset de troca de mesa la em cima zerava sessao, aba, pessoas, busca e
   * categoria — e deixava `pendentes` e `bufferRef` de pe. Os dois guardam
   * item que o dedo ja lancou e a rede ainda nao confirmou, com o `rascunhoId`
   * da mesa ANTERIOR. Sair da Mesa 8 para a Mesa 3 com um hamburguer no buffer
   * de 320 ms lancava o hamburguer na conta errada, sem nenhum aviso.
   *
   * Nao ha o que salvar: o `descarregarBuffer` pendente aponta para um
   * rascunho que nao e mais o desta tela. Cancelar o timer e limpar as duas
   * estruturas e a unica saida honesta — e o operador ainda ve o rascunho
   * inteiro ao voltar para a mesa de origem, porque o que ja subiu esta no
   * servidor.
   */
  useEffect(() => {
    if (descargaRef.current) {
      window.clearTimeout(descargaRef.current);
      descargaRef.current = null;
    }
    bufferRef.current.clear();
    falhasRef.current.clear();
    setPendentes([]);
  }, [table.id]);

  /**
   * Uma atualizacao para VARIAS escritas. Antes cada item lancado disparava um
   * `refreshAll` proprio, e dez itens custavam dez rodadas de refetch — a mesa
   * pagando por um trabalho que so precisava acontecer uma vez, no fim.
   */
  function agendarAtualizacao() {
    if (atualizacaoRef.current) window.clearTimeout(atualizacaoRef.current);
    atualizacaoRef.current = window.setTimeout(() => {
      atualizacaoRef.current = null;
      void refreshAll();
    }, 420);
  }

  async function garantirRascunhoId(): Promise<string | null> {
    if (rascunhoIdRef.current) return rascunhoIdRef.current;
    if (
      !tableSessionId ||
      !canAddItems ||
      !token ||
      !hasCurrentAuthority("order.create", "order.item.add", "product.view")
    ) {
      return null;
    }
    const criado = await api.createOrder(token, tableSessionId);
    rascunhoIdRef.current = criado.id;
    return criado.id;
  }

  function enfileirar(entrada: LinhaPendente) {
    filaRef.current = filaRef.current.then(async () => {
      try {
        if (!canNow("order.item.add") || !canNow("product.view")) {
          throw new Error("authorization_revoked");
        }
        const orderId = await garantirRascunhoId();
        if (!orderId) throw new Error("sem_rascunho");
        await api.addOrderItem(token as string, orderId, {
          productId: entrada.productId,
          quantity: entrada.quantity,
          notes: entrada.notes,
          modifiers: entrada.modifiers,
        });
        falhasRef.current.delete(entrada.key);
        setPendentes((lista) =>
          lista.filter((item) => item.key !== entrada.key),
        );
        agendarAtualizacao();
      } catch {
        // Falhou: a linha CONTINUA na tela, marcada. Some-la faria o item
        // desaparecer da comanda sem ninguem perceber — o pior desfecho
        // possivel num lancamento otimista. E a partir de 02/09/2026 ela
        // tambem SEGURA o envio da rodada: mandar a comanda sem ela e mandar
        // a cozinha preparar menos do que o cliente pediu, com toast de
        // sucesso por cima.
        falhasRef.current.add(entrada.key);
        setPendentes((lista) =>
          lista.map((item) =>
            item.key === entrada.key ? { ...item, failed: true } : item,
          ),
        );
      }
    });
  }

  /** Manda o que estiver no buffer para a fila de rede. */
  function descarregarBuffer() {
    if (descargaRef.current) {
      window.clearTimeout(descargaRef.current);
      descargaRef.current = null;
    }
    const acumulado = [...bufferRef.current.values()];
    bufferRef.current.clear();
    for (const item of acumulado) {
      enfileirar({
        key: item.key,
        productId: item.product.id,
        name: item.product.name,
        quantity: item.quantity,
        unitPriceCents: item.product.priceCents,
        modifiers: [],
        failed: false,
      });
    }
  }

  /**
   * TOCAR TRES VEZES NO MESMO PRATO VIRA UMA CHAMADA, NAO TRES.
   *
   * O garcom que lanca "3 do mesmo" bate tres vezes rapido. Sem a janela de
   * acumulo isso eram tres POSTs em fila; com ela, e um `addOrderItem` com
   * `quantity: 3`. A tela mostra o 3 no primeiro toque de qualquer jeito — o
   * acumulo economiza rede, nao tempo de resposta, porque tempo de resposta
   * ja deixou de depender da rede.
   */
  function lancarRapido(product: Product) {
    if (!canAddItems) return;
    const exigeEscolha = Boolean(
      product.modifierGroups?.some(
        ({ modifierGroup }) =>
          modifierGroup.isRequired || modifierGroup.minSelected > 0,
      ),
    );
    if (exigeEscolha) {
      setCustomizingProductId(product.id);
      return;
    }
    const anterior = bufferRef.current.get(product.id);
    const proximo = anterior
      ? { ...anterior, quantity: anterior.quantity + 1 }
      : {
          key: `pend:${product.id}:${Date.now()}`,
          product,
          quantity: 1,
        };
    bufferRef.current.set(product.id, proximo);
    setPendentes((lista) => {
      const linha: LinhaPendente = {
        key: proximo.key,
        productId: product.id,
        name: product.name,
        quantity: proximo.quantity,
        unitPriceCents: product.priceCents,
        modifiers: [],
        failed: false,
      };
      const indice = lista.findIndex((item) => item.key === proximo.key);
      if (indice === -1) return [...lista, linha];
      const copia = [...lista];
      copia[indice] = linha;
      return copia;
    });
    /*
     * O PRIMEIRO TOQUE NAO ESPERA; A RAJADA CONTINUA AGRUPANDO.
     *
     * O acumulo existe para que dez toques virem UMA escrita, e isso continua
     * valendo. Mas a versao anterior era so de borda de saida: mesmo um toque
     * solitario — o caso mais comum, um item por vez — ficava 320 ms parado
     * antes de a requisicao sair. Somado a ida e volta da rede, era isso que o
     * dono descreveu como "fica carregando" antes de poder mandar para a
     * cozinha.
     *
     * Agora a descarga tem borda de ENTRADA tambem: se nao ha rajada em curso,
     * o item sai na hora. Toques seguintes dentro da janela reagendam o
     * agrupamento normalmente, entao o ganho de uma escrita por rajada
     * permanece — o que sai e a espera do caso de um item so.
     */
    const JANELA_DE_RAJADA = 320;
    const agora = Date.now();
    const desdeAUltima = agora - ultimaDescargaRef.current;

    if (descargaRef.current) window.clearTimeout(descargaRef.current);

    if (desdeAUltima >= JANELA_DE_RAJADA) {
      // Fora de rajada: sai agora. E o caso comum, um item por vez.
      ultimaDescargaRef.current = agora;
      descarregarBuffer();
      return;
    }

    /*
     * Dentro da janela: agrupa. O tempo restante, e nao a janela inteira —
     * senao cada toque novo empurraria a descarga para frente e uma sequencia
     * rapida de dez itens nunca sairia.
     */
    descargaRef.current = window.setTimeout(() => {
      ultimaDescargaRef.current = Date.now();
      descarregarBuffer();
    }, JANELA_DE_RAJADA - desdeAUltima);
  }

  function repetirPendente(key: string) {
    if (!canAddItems || !canNow("order.item.add")) return;
    const alvo = pendentes.find((item) => item.key === key);
    if (!alvo) return;
    falhasRef.current.delete(key);
    setPendentes((lista) =>
      lista.map((item) =>
        item.key === key ? { ...item, failed: false } : item,
      ),
    );
    enfileirar({ ...alvo, failed: false });
  }

  function descartarPendente(key: string) {
    falhasRef.current.delete(key);
    setPendentes((lista) => lista.filter((item) => item.key !== key));
  }

  async function addCustomizedItem() {
    if (!hasCurrentAuthority("order.item.add", "product.view")) return;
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
      if (!hasCurrentAuthority("order.item.cancel")) return;
      /*
       * `cancelOrderItem`, e NAO `removeOrderItem`.
       *
       * `removeOrderItem` fazia `DELETE /orders/:id/items/:itemId` — uma rota
       * que NUNCA existiu no servidor. O controller so expoe
       * `PATCH :id/items/:itemId` e `PATCH :id/items/:itemId/cancel`. Tirar um
       * item do rascunho respondia "Cannot DELETE /api/orders/.../items/..."
       * e o item ficava na comanda.
       *
       * Nada no repo enxergava: o cliente de API declara o metodo como string
       * e o servidor descreve as rotas por decorator — os dois lados nunca se
       * conferem em tempo de build, e nenhum teste exercitava esta chamada.
       *
       * `cancelItem` no servidor e exatamente o que esta acao quer: exige que
       * o item esteja em `DRAFT`, marca CANCELLED sob lock da comanda, e cobra
       * a mesma permissao `order.item.cancel` que esta linha ja checou.
       */
      await runAction(() =>
        api.cancelOrderItem(token as string, draftOrder.id, item.id),
      );
      return;
    }
    if (!hasCurrentAuthority("order.item.add")) return;
    await runAction(() =>
      api.updateOrderItem(token as string, draftOrder.id, item.id, {
        quantity: next,
      }),
    );
  }

  /**
   * ESPERA A FILA DRENAR ANTES DE UMA ACAO QUE FECHA A RODADA.
   *
   * Enviar ou limpar enquanto ainda ha item subindo produziria o pior tipo de
   * defeito: o item chega no servidor DEPOIS do envio e fica orfao num pedido
   * ja fechado — cobrado sem ter ido para a producao, ou produzido sem estar
   * na conta. A espera aqui e curta (o que estava em voo), e so acontece nas
   * duas acoes que nao podem conviver com escrita pendente.
   */
  async function aguardarFila() {
    descarregarBuffer();
    await filaRef.current;
  }

  async function clearDraft() {
    if (!hasCurrentAuthority("order.item.cancel")) return;
    await aguardarFila();
    falhasRef.current.clear();
    setPendentes([]);
    if (!draftOrder) return;
    const naoEnviados = (draftOrder.items ?? []).filter(
      (item) => item.status !== "CANCELLED",
    );
    const somaNaoEnviados = naoEnviados.reduce(
      (soma, item) =>
        soma + (item.totalCents ?? item.unitPriceCents * item.quantity),
      0,
    );
    if (
      naoEnviados.length > 0 &&
      !(await pedirConfirmacao({
        title: t("tableOp.confirm.clearTitle"),
        body: t("tableOp.confirm.clearDraft"),
        // Os numeros que o operador confere contra a mesa antes de decidir.
        consequences: [
          t("tableOp.confirm.clearItems", {
            count: naoEnviados.reduce((soma, item) => soma + item.quantity, 0),
          }),
          t("tableOp.confirm.clearValue", {
            value: formatCurrency(somaNaoEnviados),
          }),
        ],
        footnote: t("tableOp.confirm.clearIrreversible"),
        confirmLabel: t("tableOp.confirm.clearAction"),
        cancelLabel: t("tableOp.confirm.keepOrder"),
        danger: true,
      }))
    ) {
      return;
    }
    const cancelled = await runAction(() =>
      api.cancelOrder(token as string, draftOrder.id, {
        reason: t("tableOp.reasons.draftCancelled"),
      }),
    );
    if (cancelled) {
      rascunhoIdRef.current = null;
      toast.success(t("tableOp.toasts.draftCleared"));
    }
  }

  /**
   * RELE O RASCUNHO DA FONTE DA VERDADE.
   *
   * O `draftOrder` do render vem de `sessionQuery`, refeito por um `refreshAll`
   * agendado com 420 ms MAIS a ida e volta da rede. Decidir por ele e decidir
   * pelo passado — e era assim que o toque em "Enviar" caia num `return` mudo
   * mesmo com o item ja gravado no servidor. `fetchQuery` espera a resposta de
   * agora e ainda alimenta o cache que a tela usa.
   */
  async function relerRascunho() {
    if (!token || !tableSessionId) return null;
    const atual = await queryClient.fetchQuery({
      queryKey: ["table-session-detail", tableSessionId],
      queryFn: () => api.tableSession(token, tableSessionId),
    });
    const abertos = (atual.orders ?? []).filter(
      (order) => order.status !== "CANCELLED",
    );
    return abertos.find((order) => order.status === "DRAFT") ?? null;
  }

  async function sendDraft() {
    if (!hasCurrentAuthority("order.send_to_kitchen")) return;
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    let rascunhoAtual: Awaited<ReturnType<typeof relerRascunho>>;
    try {
      await aguardarFila();
      rascunhoAtual = await relerRascunho();
    } catch {
      // A releitura falhou (rede, sessao). Nao da para afirmar que nao ha
      // rascunho — entao a tela diz que NAO SABE, em vez de calar ou de
      // enviar no escuro.
      toast.danger(t("tableOp.toasts.sendDraftUnknown"));
      return;
    } finally {
      enviandoRef.current = false;
    }

    const decisao = decideRoundSend({
      falhas: falhasRef.current.size,
      rascunho: rascunhoAtual,
    });
    if (decisao.acao === "bloqueado-por-falha") {
      // Item que o dedo lancou e a rede recusou. A tela ja mostra "repetir" e
      // "descartar" em cada linha falha; a decisao e do operador.
      toast.danger(
        t("tableOp.toasts.sendBlockedByFailedItems", {
          count: decisao.falhas,
        }),
      );
      return;
    }
    if (decisao.acao === "sem-rascunho") {
      toast.danger(t("tableOp.toasts.sendWithoutDraft"));
      return;
    }
    const roundNumber = String(sentOrders.length + 1).padStart(2, "0");
    const sentRoutingLabel = routingLabel;
    const sent = await runAction(() =>
      api.sendOrder(
        token as string,
        decisao.orderId,
        t("tableOp.reasons.orderSent"),
      ),
    );
    if (sent) {
      // A rodada fechou: o proximo item precisa nascer num rascunho NOVO.
      // Sem isto a fila continuaria escrevendo no pedido que acabou de ir
      // para a producao.
      rascunhoIdRef.current = null;
      recordAiResolution();
      toast.success(
        sentRoutingLabel
          ? t("tableOp.toasts.roundSent", {
              number: roundNumber,
              routing: sentRoutingLabel,
            })
          : t("tableOp.toasts.orderSent"),
      );
    }
  }

  async function deliverReadyItems() {
    if (
      !canDeliverReadyTickets ||
      readyProductionTickets.some((ticket) =>
        ticket.kitchenStation?.type === "BAR"
          ? !canNow("bar.item.ready")
          : !canNow("kitchen.item.ready"),
      )
    ) {
      return;
    }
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
    if (!session?.id || !hasCurrentAuthority("table.session.close")) return;
    const aceitou = await pedirConfirmacao({
      title: t("tableOp.confirm.cancelSessionTitle"),
      body: t("tableOp.confirm.cancelEmptySession"),
      consequences: [
        t("tableOp.confirm.cancelReleasesTable", { table: table.code }),
        t("tableOp.confirm.cancelNoItemsSent"),
      ],
      footnote: t("tableOp.confirm.cancelIrreversible"),
      confirmLabel: t("tableOp.confirm.cancelAction"),
      cancelLabel: t("tableOp.confirm.keepSession"),
      danger: true,
    });
    if (!aceitou) return;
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
    if (!bill?.id || !hasCurrentAuthority("bill.request_payment")) return;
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
    if (!bill?.id || !hasCurrentAuthority("bill.request_payment")) return;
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
    const required = billClosed
      ? ["table.session.close"]
      : ["bill.close", "table.session.close"];
    if (!hasCurrentAuthority(...required)) return;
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
    toast.success(t("tableOp.toasts.attendanceClosed"));
    onClose();
  }

  async function closeBill() {
    if (!bill?.id || !hasCurrentAuthority("bill.close")) return;
    const updated = await runAction(() =>
      api.closeBill(token as string, bill.id),
    );
    if (updated) {
      recordAiResolution();
      toast.success(t("tableOp.toasts.billClosed"));
    }
  }

  async function setSessionCustomer(customerId: string | null) {
    if (
      !tableSessionId ||
      !hasCurrentAuthority("table.session.open", "customer.view")
    ) {
      return;
    }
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

  /*
   * Item cancelado sai da comanda.
   *
   * Remover um item do rascunho nao apaga a linha: marca `CANCELLED`, para o
   * historico saber que ela existiu. Sem este filtro a linha voltava para a
   * lista com a quantidade intacta e continuava somando no total — o item
   * "removido" seguia sendo cobrado. `sentItems` ja filtrava; o rascunho nao.
   */
  const draftItems = (draftOrder?.items ?? []).filter(
    (item) => item.status !== "CANCELLED",
  );
  const draftTotal = draftItems.reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
  const draftCount = draftItems.reduce(
    (total, item) => total + item.quantity,
    0,
  );

  /*
   * SAIR COM ITEM NAO ENVIADO AVISA — E O AVISO DIZ A VERDADE.
   *
   * O criterio de aceite pede aviso claro ao fechar a tela com itens nao
   * enviados. O aviso facil seria "voce vai perder os itens", e seria MENTIRA:
   * o rascunho e um pedido `DRAFT` no servidor e continua la ao reabrir a
   * mesa. O que a pessoa perde de verdade e outra coisa — ela sai achando que
   * mandou para a cozinha, e a cozinha nunca viu.
   *
   * Entao a frase fala do que realmente acontece: os itens ficam guardados na
   * mesa, mas a producao nao comecou. Sem isso o garcom volta vinte minutos
   * depois procurando um prato que ninguem esta fazendo.
   */
  const temItemNaoEnviado = draftCount > 0 || pendentes.length > 0;

  async function sairDaTela() {
    if (temItemNaoEnviado) {
      const seguir = await pedirConfirmacao({
        title: t("tableOp.confirm.leaveTitle"),
        body: t("tableOp.leaveWithDraft", {
          count: draftCount + pendentes.length,
        }),
        /*
          A frase facil seria "voce vai perder os itens", e seria MENTIRA: o
          rascunho e um pedido `DRAFT` no servidor e continua la ao reabrir a
          mesa. O que a pessoa perde de verdade e outra coisa — ela sai achando
          que mandou para a cozinha, e a cozinha nunca viu.
        */
        consequences: [
          t("tableOp.confirm.leaveStaysSaved"),
          t("tableOp.confirm.leaveKitchenBlind"),
        ],
        confirmLabel: t("tableOp.confirm.leaveAction"),
        cancelLabel: t("tableOp.confirm.leaveStay"),
      });
      if (!seguir) return;
    }
    onClose();
  }
  sairRef.current = () => void sairDaTela();

  const sentItems = sentOrders.flatMap((order) =>
    (order.items ?? []).filter((item) => item.status !== "CANCELLED"),
  );
  const finalReady = billStatus === "PAID" || billStatus === "CLOSED";

  // Roteamento do rascunho por estacao (cozinha / bar / direto na conta).
  const stationOfItem = (item: { productId: string; product?: Product }) => {
    const product =
      productsById.get(item.productId) ?? (item.product as Product | undefined);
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
      ? t("tableOp.cart.routeKitchen", { count: draftRouting.kitchen })
      : null,
    draftRouting.bar > 0
      ? t("tableOp.cart.routeBar", { count: draftRouting.bar })
      : null,
    draftRouting.direct > 0
      ? t("tableOp.cart.routeDirect", { count: draftRouting.direct })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Pedidos ja enviados, em ordem cronologica, para a lista persistente.
  const sentRounds = [...sentOrders].sort((a, b) =>
    (a.sentAt ?? a.createdAt).localeCompare(b.sentAt ?? b.createdAt),
  );

  /*
   * A LINHA DO TEMPO DOS PEDIDOS ENVIADOS.
   *
   * A comanda tem tres partes, e ate agora tinha uma e meia: o pedido atual, o
   * rodape, e uma FRASE onde deveria estar o historico ("1 pedido ja enviado ·
   * 1 item"). Uma frase nao responde as perguntas que se faz olhando para a
   * comanda: a que horas foi, o que ja saiu, o que ainda esta na praca.
   *
   * O estado vem dos tickets do proprio pedido, e nao do status do pedido:
   * `READY` e comida PRONTA no balcao e ainda nao entregue — o unico estado em
   * que a regra de producao pendente morde. Ler do lugar errado aqui repetiria
   * o defeito que `waiter-authority-honesty` documenta.
   */
  const padSentTimeline = sentRounds.map((order, indice) => {
    const tickets = order.kitchenTickets ?? [];
    const prontos = tickets.filter((ticket) => ticket.status === "READY");
    const emPreparo = tickets.filter(
      (ticket) =>
        ticket.status === "OPEN" || ticket.status === "IN_PREPARATION",
    );
    const itens = (order.items ?? []).filter(
      (item) => item.status !== "CANCELLED",
    );
    return {
      key: order.id,
      number: indice + 1,
      at: formatTime(order.sentAt ?? order.createdAt),
      itemCount: itens.reduce((soma, item) => soma + item.quantity, 0),
      statusKey:
        prontos.length > 0
          ? ("ready" as const)
          : emPreparo.length > 0
            ? ("preparing" as const)
            : ("served" as const),
    };
  });

  /* ----- O que o teclado de pedidos mostra ---------------------------------- */

  const padDraftLines = draftItems.map((item) => {
    const detalhe = [
      (item.modifiers ?? [])
        .map((modificador) => modificador.nameSnapshot)
        .filter(Boolean)
        .join(", "),
      item.notes ?? "",
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      key: item.id,
      name: item.product?.name ?? t("tableOp.comanda.productFallback"),
      quantity: item.quantity,
      totalCents: item.totalCents ?? item.unitPriceCents * item.quantity,
      unitPriceCents: item.unitPriceCents,
      detail: detalhe || null,
      item,
    };
  });

  /*
    O TOTAL E A CONTAGEM SOMAM O QUE AINDA NAO SUBIU.
    Mostrar so o que o servidor confirmou faria o total piscar para baixo a
    cada item lancado e voltar meio segundo depois — exatamente a sensacao de
    lentidao que o lancamento otimista existe para eliminar.
  */
  const pendentesValidos = pendentes.filter((linha) => !linha.failed);
  const padTotalCents =
    draftTotal +
    pendentesValidos.reduce(
      (soma, linha) => soma + linha.unitPriceCents * linha.quantity,
      0,
    );
  const padItemCount =
    draftCount +
    pendentesValidos.reduce((soma, linha) => soma + linha.quantity, 0);
  const padPendingLines = pendentes.map((linha) => ({
    key: linha.key,
    productId: linha.productId,
    name: linha.name,
    quantity: linha.quantity,
    totalCents: linha.unitPriceCents * linha.quantity,
    failed: linha.failed,
  }));
  /*
    O QUE JA FOI PARA A PRODUCAO, EM UMA LINHA.

    A lista de pedidos enviados item a item saiu do lancamento: ela crescia sem
    limite e era metade do motivo de a tela nao caber. O que dela importa
    enquanto se monta o proximo pedido e um numero — quantos ainda estao na
    praca. O detalhe continua inteiro na aba Conta, a um toque daqui.

    A frase e montada em DUAS chamadas porque ha DOIS numeros: o i18next
    pluraliza pelo `count` e por mais nada, entao pedidos e itens nao podem
    dividir a mesma chave (era assim que nascia "1 pedidos" e "1 itens").
  */
  const padSentSummary =
    sentRounds.length > 0
      ? [
          t("pad.sentSummary", {
            orders: t("pad.sentOrders", { count: sentRounds.length }),
            count: sentItems.length,
          }),
          preparingTicketCount > 0
            ? t("pad.sentPreparing", { count: preparingTicketCount })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div
      className="table-operation-v2-shell"
      data-table-operation-state={view}
      data-ui-version="2"
      data-ui-scope="workspace"
    >
      <div
        ref={dialogRef}
        className={
          view === "work"
            ? "salon-modal table-operation-v2 is-work"
            : "salon-modal table-operation-v2"
        }
        role="region"
        aria-labelledby="table-operation-title"
        aria-describedby="table-operation-context"
        aria-busy={submitting || sessionQuery.isFetching}
        tabIndex={-1}
        style={{ "--tone": tone } as CSSProperties}
      >
        {/* Cabecalho */}
        <header
          className="salon-modal-head"
          inert={customizingProductId ? true : undefined}
          aria-hidden={customizingProductId ? true : undefined}
        >
          {/*
            Voltar ao mapa e uma NAVEGACAO, nao um "fechar". O X dizia que a
            tela era descartavel e escondia para onde a pessoa ia parar.
          */}
          <button
            type="button"
            className="salon-modal-back"
            onClick={() => void sairDaTela()}
            aria-label={t("tableOp.actions.backToMap")}
          >
            <ArrowLeft size={17} aria-hidden="true" />
            <span>{t("tableOp.actions.backToMapShort")}</span>
          </button>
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
                  {rotuloDaMesa(t, table.status)}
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
                <span>{t("tableOp.header.rounds")}</span>
                <strong>
                  {t("tableOp.header.roundCount", {
                    count: sentOrders.length,
                  })}
                  {" · "}
                  {t("tableOp.header.itemCount", { count: sentItemCount })}
                </strong>
              </div>
              <i aria-hidden="true" />
              <div>
                <span>{t("tableOp.header.production")}</span>
                <strong>
                  {preparingTicketCount === 0 &&
                  readyProductionTickets.length === 0
                    ? t("tableOp.header.productionIdle")
                    : [
                        preparingTicketCount > 0
                          ? t("tableOp.header.productionPreparing", {
                              count: preparingTicketCount,
                            })
                          : null,
                        readyProductionTickets.length > 0
                          ? t("tableOp.header.productionReady", {
                              count: readyProductionTickets.length,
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
                  {/*
                    O dinheiro tem dois numeros: quanto e, e se ja foi pago.
                    Sem o segundo, "R$ 55,00" no cabecalho nao distingue uma
                    conta intocada de uma quitada.
                  */}
                  {(() => {
                    const estado = rotuloDaConta(
                      t,
                      bill?.status,
                      bill?.paidCents ?? 0,
                      bill?.totalCents ?? 0,
                    );
                    return estado ? (
                      <em className="salon-stat-sub">{estado}</em>
                    ) : null;
                  })()}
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
            onClick={() => void sairDaTela()}
            aria-label={t("tableOp.actions.backToMap")}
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

            {canOpenSession && (
              <button
                type="button"
                className="ds-btn ds-btn-primary ds-btn-lg table-operation-v2-primary-action"
                disabled={submitting}
                onClick={() => void openSession()}
              >
                <ArrowRight size={18} />
                {t("tableOp.open.openAndOrder")}
              </button>
            )}

            <div className="salon-abrir-secondary">
              {canManageReservations && (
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
              )}
              {canManageTable && (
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
              )}
            </div>

            {canManageReservations && reserveOpen && (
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
            {canManageTable && (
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
            )}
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
                      ? t("tableOp.offline.title")
                      : t("tableOp.offline.realtimeDown")}
                  </span>
                  {lastSyncLabel && (
                    <small>
                      {t("tableOp.offline.lastSync", { time: lastSyncLabel })}
                    </small>
                  )}
                  {!browserOnline && (
                    <small>{t("tableOp.offline.financialHint")}</small>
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
                className="salon-comanda-pad"
                role="tabpanel"
                aria-labelledby="table-operation-tab-comanda"
                tabIndex={customizingProductId ? -1 : 0}
              >
                {/*
                  O CARDAPIO ROLAVEL SAIU DAQUI. Ver `OrderPad`: a grade mede o
                  espaco livre e pagina, entao nunca sobra produto abaixo da
                  borda — que era o motivo de precisar dar zoom out para pedir.
                  O toque tambem deixou de esperar a rede: ele escreve na
                  rodada na hora e a chamada vai para uma fila em segundo
                  plano.
                */}
                <div
                  className="salon-pad-host"
                  inert={customizingProductId ? true : undefined}
                  aria-hidden={customizingProductId ? true : undefined}
                >
                  <OrderPad
                    products={filteredProducts}
                    categories={categories}
                    categoryId={categoryId}
                    onCategoryChange={setCategoryId}
                    search={menuSearch}
                    onSearchChange={setMenuSearch}
                    draftLines={padDraftLines}
                    pendingLines={padPendingLines}
                    onQuickAdd={lancarRapido}
                    onCustomize={(product) =>
                      setCustomizingProductId(product.id)
                    }
                    onChangeQty={(item, delta) =>
                      void changeDraftItemQty(item, delta)
                    }
                    onRetryPending={repetirPendente}
                    onDiscardPending={descartarPendente}
                    onClearDraft={() => void clearDraft()}
                    canEditDraft={canEditDraft}
                    canCancelDraft={canCancelDraft}
                    totalCents={padTotalCents}
                    itemCount={padItemCount}
                    routingLabel={routingLabel}
                    onSend={() => void sendDraft()}
                    canSend={canSendDraft}
                    sending={submitting}
                    lockedReason={
                      canAddItems
                        ? null
                        : paymentStage
                          ? t("tableOp.comanda.lockedPaymentStage")
                          : t("tableOp.comanda.lockedGeneric")
                    }
                    sentSummary={padSentSummary}
                    sentTimeline={padSentTimeline}
                    onOpenSent={() => setWorkTab("conta")}
                    footerExtra={
                      <>
                        {canRequestBill && (
                          <button
                            type="button"
                            className="ds-btn ds-btn-secondary ds-btn-md ds-btn-block"
                            onClick={() => setWorkTab("conta")}
                          >
                            {t("tableOp.actions.reviewBill")}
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
                      </>
                    }
                  />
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
                            setCustomQty((current) => Math.max(1, current - 1))
                          }
                          aria-label={t("tableOp.customizer.decreaseQty")}
                        >
                          <Minus size={14} />
                        </button>
                        <strong>{customQty}</strong>
                        <button
                          type="button"
                          onClick={() =>
                            setCustomQty((current) => Math.min(99, current + 1))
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
                        {t("tableOp.docs.title")}
                        <small>
                          {billClosed
                            ? t("tableOp.docs.closed")
                            : t("tableOp.docs.stillOpen")}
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
                                api.documents.paymentReceipt(
                                  printToken,
                                  payment.id,
                                )
                              }
                              escposPath={`payments/${payment.id}/receipt`}
                              reference={{ type: "payment", id: payment.id }}
                              permission="document.print_bill"
                              label={t("tableOp.conta.receipt", {
                                method: documentPaymentMethodLabel(
                                  payment.method,
                                ),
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
                  {/*
                    A ROLAGEM E DE UMA REGIAO, E O RODAPE FICA FORA DELA.

                    Antes a coluna inteira rolava e o rodape era `sticky`
                    dentro dela. Sticky flutua POR CIMA do conteudo: o cartao
                    de pagamentos registrados aparecia cortado ao meio, com
                    meia linha visivel debaixo do botao — parecia defeito de
                    renderizacao. E, com pouco conteudo, o rodape descia para a
                    base e deixava um buraco no meio da coluna.

                    Com a regiao propria os dois somem de uma vez: o que rola
                    rola dentro dela, e o rodape e um irmao que ocupa a base
                    sem cobrir nada.
                  */}
                  <div className="salon-conta-scroll">
                    <div className="salon-resumo">
                      {/* A margem zero virou regra: `.salon-resumo > .salon-pane-kicker`.
                          Estilo em linha num titulo que ja tem folha propria e o
                          tipo de ajuste que some da busca quando alguem procura
                          por que este bloco espaca diferente dos outros. */}
                      <div className="salon-pane-kicker">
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
                      <div
                        className="salon-resumo-divider"
                        aria-hidden="true"
                      />
                      <div className="salon-resumo-total">
                        <span>{t("tableOp.conta.total")}</span>
                        <strong>{formatCurrency(bill?.totalCents ?? 0)}</strong>
                      </div>
                      {/*
                        MARCADAS PORQUE ELAS SAEM QUANDO O PAGAMENTO ABRE.

                        "Pago" e "Restante" aparecem DUAS vezes na mesma coluna
                        assim que o painel de pagamento entra: aqui em texto
                        pequeno, e logo abaixo em numero grande com barra de
                        progresso. Numero de dinheiro repetido nao e reforco —
                        e uma segunda fonte de verdade que ocupa altura e obriga
                        a rolar para ver a acao. A folha esconde estas duas
                        quando ha painel (`:has(.paypanel)`), e nunca quando
                        nao ha: com a conta so aberta, elas sao a unica fonte.
                      */}
                      <div className="salon-resumo-line is-paid">
                        <span>{t("tableOp.conta.paid")}</span>
                        <b>{formatCurrency(bill?.paidCents ?? 0)}</b>
                      </div>
                      <div className="salon-resumo-line is-remaining">
                        <span>{t("tableOp.conta.remaining")}</span>
                        <b>{formatCurrency(remainingCents)}</b>
                      </div>

                      {hasSession && token && canSetSessionCustomer && (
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
                      [
                        "PAYMENT_REQUESTED",
                        "PARTIALLY_PAID",
                        "PAID",
                        "CLOSED",
                      ].includes(billStatus) && (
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
                  </div>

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
                        {t("tableOp.actions.goToPayment")}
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
                          : t("tableOp.actions.closeAttendance")}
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
                        {t("tableOp.actions.resumeConsumption")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/*
        Fica FORA do painel de trabalho, como irmao: ele e um dialogo de
        verdade que se sobrepoe a tela, e nao mais um bloqueio do navegador.
        Por ser `role="dialog"`, a guarda de Esc da tela o reconhece e devolve
        a tecla a ele.
      */}
      {confirmacao ? (
        <ConfirmDialog
          title={confirmacao.title}
          description={confirmacao.body}
          consequences={confirmacao.consequences}
          footnote={confirmacao.footnote}
          confirmLabel={confirmacao.confirmLabel}
          cancelLabel={confirmacao.cancelLabel}
          tone={confirmacao.danger ? "danger" : "primary"}
          busy={submitting}
          onConfirm={() => responderConfirmacao(true)}
          onClose={() => responderConfirmacao(false)}
        />
      ) : null}
    </div>
  );
}

function localDateString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}
