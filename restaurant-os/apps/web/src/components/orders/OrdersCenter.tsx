import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../features/commerce/commerce-v2.css";
/*
 * Folha da ROTA, nao do aplicativo. `OrdersCenter` ja entra por
 * `retryableLazyComponent` e o vite do painel tem `cssCodeSplit`, entao ela
 * viaja no chunk da rota e nunca toca o CSS do entry (que desce em TODA tela).
 * Vem DEPOIS de commerce-v2.css de proposito: assim os empates de
 * especificidade caem para a folha nova, sem precisar de @layer — que aqui
 * REBAIXARIA as regras, porque as folhas vizinhas sao todas unlayered.
 */
import "./orders-v3.css";
import "../../ui/operation-workspace.css";
import "./orders-workbench.css";
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { playAlertSound, primeAlertSound } from "../../lib/alert-sound";
import { StoreStatusPill } from "../../features/commerce/StoreStatusPill";
import { useTranslation } from "react-i18next";
import {
  api,
  type AutoPrintCandidate,
  type Order,
  type OrdersQuery,
  type OrderStatus,
  type RestaurantTable,
} from "../../lib/api";
import {
  ChevronLeft,
  ChevronRight,
  Handshake,
  MoreHorizontal,
  Plus,
  Printer,
} from "lucide-react";
import { usePermissions } from "../../auth/permissions";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { channelOrdersQueryPolicy } from "../../lib/effective-feature-flags";
import { PrintButton } from "../documents/PrintButton";
import { centralPrintingSupported } from "../../lib/desktop-bridge";
import { CENTRAL_PRINT_CHANGE_EVENT } from "../../lib/central-print-preference";
import { PrintFeedWatchBadge } from "../documents/PrintFeedWatchBadge";
import { useAuth } from "../../auth/use-auth";
import type { SectionAccessContext } from "../../lib/section-access";
import {
  HeldDraftsPopover,
  NovoPedidoModal,
  prefetchNovoPedido,
  useDraftOwner,
  useHeldDrafts,
} from "../../features/novo-pedido/novo-pedido-door";

import { orderIsEditable } from "./order-edit";
import { withoutCentralTaken } from "../../lib/central-print-grace";
import { withOrderEditLocale } from "./order-edit-locale";
import { OrderDetailPanel } from "./OrderDetailPanel";
import { OrdersList, type OrdersListGroup } from "./OrdersList";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { OrdersMetrics, type OrdersChipKey } from "./OrdersMetrics";
import { OrdersToolbar } from "./OrdersToolbar";
import { OrdersDisclosure } from "./OrdersDisclosure";
import {
  attentionInHand,
  disputesOutOfSight,
  disputeToOpen,
  exactQueueCounts,
  isViewUnsupported,
  queueGroupsOf,
  searchQueueCount,
  viewOfTab,
  viewQueueCounts,
  withQueueView,
  type QueueTab,
  type QueueView,
} from "./orders-queue";
import { useOrdersQueuePages } from "./use-orders-queue-pages";
import {
  activeByOriginFromSummary,
  activeFromSummary,
  buildOriginCounts,
} from "./orders-origin-counts";
import { useOriginSummaries } from "./use-origin-summaries";
import {
  buildOrdersGroups,
  orderRunningDeadline,
  summaryScopeOf,
} from "./orders-summary-scope";
import { useStorefrontTickets } from "./use-storefront-tickets";
import {
  queueTicketsOf,
  ticketCountOf,
  withTicketCounts,
  withTicketRows,
} from "./orders-queue-tickets";
import {
  ordersListSettled,
  ordersRowSourceOf,
  ordersRowSourcesKey,
} from "./use-orders-row-flip";
import type { OrdersFilters, OrdersSortMode } from "./orders.types";
import {
  channelAcceptanceDeadlineMs,
  formatOrderTime,
  getOrderErrorMessage,
  getOrderPeriodRange,
  getOrderScheduledStart,
} from "./orders.utils";
import {
  AUTO_PRINT_CLAIM_KEY,
  AUTO_PRINT_CLAIM_TTL_MS,
  AUTO_PRINT_DONE_KEY,
  AUTO_PRINT_DONE_LIMIT,
  AUTO_PRINT_ENABLED_KEY,
  AUTO_PRINT_MAX_CURSOR_PAGES,
  AUTO_PRINT_MAX_AGE_MS,
  AUTO_PRINT_PAGE_SIZE,
  AUTO_PRINT_SINCE_KEY,
  planChannelAutoPrint,
  podeCarimbarImpressao,
  pruneAutoPrintClaims,
  pruneAutoPrintDone,
  type ChannelAutoPrintJob,
} from "../../lib/channel-auto-print";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useLandingSeen } from "../../lib/use-landing-seen";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import { isMarketplaceOrigin, originQueryOf } from "../../lib/channel-origin.js";

/**
 * Quantos pedidos PRONTOS a consulta propria do grupo baixa por batida.
 *
 * Esta consulta existe porque "comida pronta esperando saida" nao pode ficar na
 * pagina 2: ela SUPLEMENTA a lista paginada, nunca a substitui — todo pedido do
 * recorte continua alcancavel pela paginacao da lista, inclusive o PRONTO que
 * passar deste lote.
 *
 * O LIMITE E O DA TELA, e nao o do DTO: esta consulta baixava 200 PEDIDOS a
 * cada batida (5 s sem realtime) so para poder escrever um numero no cabecalho,
 * e o gate `check-integration-request-budget.mjs` reprova isso por escrito.
 *
 * O TOTAL do grupo NAO sai daqui: ele vem do agregado do servidor
 * (`summary.byStatus.READY`), e o cabecalho anuncia a diferenca ("24 de 41").
 * Numero de cabecalho nao se paga com objeto baixado.
 */
// O modal de EDITAR o pedido (06/11/2026) chega sob demanda, com o proprio
// texto: a rota de Pedidos nao paga por ele ate alguem tocar em "Editar".
const EditOrderModal = lazy(
  withOrderEditLocale(() =>
    import("./EditOrderModal").then((module) => ({
      default: module.EditOrderModal,
    })),
  ),
);

/*
 * A COLUNA DA ACAO DO PEDIDO DO LINK QUE AINDA ESPERA ACEITE (modo ticket,
 * Onda 2) chega sob demanda: a rota so paga por ela quando alguem abre um
 * ticket na fila.
 */
const StorefrontTicketSheet = lazy(() =>
  import("./StorefrontTicketSheet").then((module) => ({
    default: module.StorefrontTicketSheet,
  })),
);

const READY_GROUP_PAGE_SIZE = 24;

/** O vazio de cada aba, com os textos do prototipo aprovado. */
const QUEUE_EMPTY = {
  agora: ["orders.queue.agora", "orders.queue.agoraBody"],
  agendados: ["orders.queue.agendados", "orders.queue.agendadosBody"],
  concluidos: ["orders.queue.concluidos", "orders.queue.concluidosBody"],
} as const;

const initialFilters: OrdersFilters = {
  status: "ALL",
  origin: "ALL",
  tableId: "ALL",
  period: "today",
  lateOnly: false,
  search: "",
  sort: "recent",
};

/* ========================================================================== */
/* Impressao automatica da comanda do pedido de canal — POR DISPOSITIVO        */
/* ========================================================================== */

/*
 * Por que localStorage e nao configuracao de filial: quem imprime e o
 * NAVEGADOR. A impressora termica esta ligada no PC do caixa; o notebook do
 * dono e o celular do gerente abrem a mesma central com o mesmo usuario e a
 * mesma filial. Uma chave no servidor faria o notebook do dono cuspir um
 * dialogo de impressao a cada pedido do iFood. A filial ja tem
 * `autoPrintKitchenOnOrderSent`, que serve as telas de producao/KDS — este
 * interruptor e do aparelho, e por isso mora aqui.
 */
function readAutoPrintEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_PRINT_ENABLED_KEY) === "1";
  } catch {
    // Navegador anonimo/quota: sem memoria, o padrao seguro e nao imprimir.
    return false;
  }
}

function writeAutoPrintEnabled(value: boolean) {
  try {
    window.localStorage.setItem(AUTO_PRINT_ENABLED_KEY, value ? "1" : "0");
    window.dispatchEvent(new Event(CENTRAL_PRINT_CHANGE_EVENT));
  } catch {
    /* sem persistencia: vale so nesta aba */
  }
}

type AutoPrintDoneState = {
  tickets: Map<string, number>;
  legacyOrders: Set<string>;
  legacyCutoff: number | null;
};

function persistAutoPrintDone(state: AutoPrintDoneState, now: number) {
  try {
    const tickets = pruneAutoPrintDone(state.tickets, now);
    window.localStorage.setItem(
      AUTO_PRINT_DONE_KEY,
      JSON.stringify({
        version: 2,
        tickets: Object.fromEntries(tickets),
        legacyOrders: [...state.legacyOrders].slice(-AUTO_PRINT_DONE_LIMIT),
        legacyCutoff: state.legacyCutoff,
      }),
    );
  } catch {
    /* sem persistencia: a dedupe vale so nesta aba */
  }
}

function readAutoPrintDone(now = Date.now()): AutoPrintDoneState {
  const empty = {
    tickets: new Map<string, number>(),
    legacyOrders: new Set<string>(),
    legacyCutoff: null,
  };
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_DONE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    // Formato V1: IDs de pedido sem timestamp. O corte de migracao garante
    // que eles protejam apenas comandas que ja existiam agora; ticket criado
    // depois passa, e o legado expira junto com a janela de 15 minutos.
    if (Array.isArray(parsed)) {
      const migrated = {
        tickets: new Map<string, number>(),
        legacyOrders: new Set(
          parsed.filter((item): item is string => typeof item === "string"),
        ),
        legacyCutoff: now,
      };
      persistAutoPrintDone(migrated, now);
      return migrated;
    }
    if (!parsed || typeof parsed !== "object") return empty;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 2) return empty;
    const tickets = new Map<string, number>();
    if (
      record.tickets &&
      typeof record.tickets === "object" &&
      !Array.isArray(record.tickets)
    ) {
      for (const [ticketId, printedAt] of Object.entries(
        record.tickets as Record<string, unknown>,
      )) {
        if (typeof printedAt === "number") tickets.set(ticketId, printedAt);
      }
    }
    const legacyCutoff =
      typeof record.legacyCutoff === "number" ? record.legacyCutoff : null;
    const keepLegacy =
      legacyCutoff !== null && now - legacyCutoff <= AUTO_PRINT_MAX_AGE_MS;
    return {
      tickets: pruneAutoPrintDone(tickets, now),
      legacyOrders: new Set(
        keepLegacy && Array.isArray(record.legacyOrders)
          ? record.legacyOrders.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      ),
      legacyCutoff: keepLegacy ? legacyCutoff : null,
    };
  } catch {
    return empty;
  }
}

function writeAutoPrintDone(state: AutoPrintDoneState, now = Date.now()) {
  state.tickets = pruneAutoPrintDone(state.tickets, now);
  persistAutoPrintDone(state, now);
}

/** Reservas de impressao em andamento, com validade (`id` -> vence em). */
function readAutoPrintClaims(): Map<string, number> {
  const claims = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_CLAIM_KEY);
    if (!raw) return claims;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return claims;
    }
    for (const [orderId, expiresAt] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (typeof expiresAt === "number") claims.set(orderId, expiresAt);
    }
  } catch {
    /* rastro ilegivel: a reserva vale so nesta aba */
  }
  return claims;
}

function writeAutoPrintClaims(claims: Map<string, number>) {
  try {
    window.localStorage.setItem(
      AUTO_PRINT_CLAIM_KEY,
      JSON.stringify(Object.fromEntries(claims)),
    );
  } catch {
    /* sem persistencia: a reserva vale so nesta aba */
  }
}

/**
 * Desde quando ESTE aparelho e responsavel por imprimir.
 *
 * Persistido: e o que substitui o antigo carimbo de "primeira leitura", que
 * marcava como impresso — para sempre — tudo o que estava na tela a cada
 * MONTAGEM do componente. Como a central e desmontada a cada troca de aba do
 * painel, bastavam 30s no mapa do salao para tres pedidos do iFood serem
 * dados como impressos sem nunca ter saido papel.
 */
function readAutoPrintSince(): number | null {
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_SINCE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeAutoPrintSince(value: number) {
  try {
    window.localStorage.setItem(AUTO_PRINT_SINCE_KEY, String(value));
  } catch {
    /* sem persistencia: vale so nesta aba */
  }
}

export function OrdersCenter({
  token,
  tables,
  canView,
  canCreate,
  canCancel,
  canEdit = false,
  canReview,
  canSignalReady,
  canConfirmDelivery,
  canDispatch,
  realtimeActive,
  onOpenTable,
  onGoToKitchen,
  onGoToBar,
  onGoToDelivery,
  onGoToBilling,
  onOpenBill,
  onRefreshOperation,
  onRemoteStateChange,
  storefrontInbox,
  activationKey,
  accessContext,
}: {
  /**
   * As permissoes da sessao, para o "Novo pedido" decidir as abas e o
   * "Cobrar agora" pelos mesmos manifestos das telas donas de cada coisa.
   */
  accessContext?: SectionAccessContext;
  /** Identidade da visita; a volta retida renova a mesma janela de uma montagem. */
  activationKey?: object;
  /**
   * OS PEDIDOS DA LOJA ONLINE que ainda esperam aceite. Desde a Onda 2 eles
   * sao linhas da propria fila (a caixa "Pedidos do link" saiu da tela), e
   * `canReview` e a permissao da consulta da caixa no manifesto de Pedidos
   * (`storefront-inbox`). `null` = esta Central nao mostra esses pedidos.
   */
  storefrontInbox?: { canReview: boolean; storeSlug: string | null } | null;
  token: string | null;
  tables: RestaurantTable[];
  canView: boolean;
  canCreate: boolean;
  canCancel: boolean;
  /** Editar o pedido sem mesa ja enviado (`EditOrderModal`). */
  canEdit?: boolean;
  /** Aceitar pedido de canal externo — mesma permissao de enviar para a cozinha. */
  canReview: boolean;
  /**
   * `order.notify_ready`: avisar o canal que o pedido esta pronto
   * (readyToPickup). Permissao PROPRIA porque quem da o passe e a cozinha, e
   * `order.send_to_kitchen` tambem ACEITA pedido de canal.
   */
  canSignalReady: boolean;
  /** `delivery.deliver`: confirmar o codigo na porta conclui no parceiro. */
  canConfirmDelivery: boolean;
  /** `delivery.dispatch`: "saiu para entrega" do pedido do iFood (frota propria). */
  canDispatch: boolean;
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onGoToKitchen: () => void;
  onGoToBar: () => void;
  /** Abre Rotas & Entregas; ausente quando a secao nao e alcancavel. */
  onGoToDelivery?: () => void;
  onGoToBilling: () => void;
  /** Abre a conta do pedido em Contas, onde o pagamento e registrado (#21). */
  onOpenBill?: (billId: string) => void;
  onRefreshOperation: () => Promise<void>;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // O cache continua por consulta, sem token na queryKey. Somente dados reais
  // ja apresentados nesta visita podem virar placeholder de outro recorte.
  const visitDataQueries = useMemo<WeakSet<object>>(
    () => new WeakSet(),
    [activationKey],
  );
  const keepVisitPlaceholder = useCallback(
    <T,>(previous: T | undefined, previousQuery?: object): T | undefined =>
      activationKey === undefined || (previousQuery && visitDataQueries.has(previousQuery))
        ? previous
        : undefined,
    [activationKey, visitDataQueries],
  );
  const workbenchRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = workbenchRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const workspace = root.querySelector<HTMLElement>(".orders-workspace");
        if (!workspace) return;
        const top = Math.max(
          0,
          Math.ceil(workspace.getBoundingClientRect().top),
        );
        const content = root.closest(".app-content");
        const bottom = content
          ? Number.parseFloat(window.getComputedStyle(content).paddingBottom) ||
            0
          : 16;
        // Ler toda a geometria antes de escrever: uma variavel na raiz pode
        // invalidar os filhos antes da leitura seguinte. O mesmo valor da
        // ultima visita/observacao nao precisa ser publicado novamente.
        const topValue = top + "px";
        const bottomValue = bottom + "px";
        if (root.style.getPropertyValue("--orders-workspace-top") !== topValue) {
          root.style.setProperty("--orders-workspace-top", topValue);
        }
        if (
          root.style.getPropertyValue("--orders-content-bottom") !== bottomValue
        ) {
          root.style.setProperty("--orders-content-bottom", bottomValue);
        }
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
  const online = useOnlineStatus();
  const { can } = usePermissions();
  // The orders-only capability mirrors the server guard without exposing the
  // independently gated catalog, finance or logistics surfaces.
  const channelReleasePolicy = channelOrdersQueryPolicy(
    useEffectiveFeatureFlags(),
  );
  const canQueryChannel = channelReleasePolicy === "mount";
  const canPrintKitchen = can("document.print_kitchen");
  const canPrintBar = can("document.print_bar");
  const nativeCentral = centralPrintingSupported();
  const canAutoPrint = canPrintKitchen || canPrintBar || (nativeCentral && can("document.print_bill"));
  // Callbacks entregues ao painel podem ter sido criados antes de uma
  // atualizacao de permissoes. A ref impede que esse closure antigo alcance a
  // API depois de `order.item.cancel` ser revogada.
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const canCancelRef = useRef(canCancel);
  canCancelRef.current = canCancel;
  const canReviewRef = useRef(canReview);
  canReviewRef.current = canReview;
  const [filters, setFilters] = useState(initialFilters);
  const brandLens = useBrandLens();
  const activeBrandId = brandLens.activeBrandId;
  const [page, setPage] = useState(1);
  /*
   * A SELECAO E UM PEDIDO OU UM TICKET DO LINK (Onda 2). O ticket ainda nao e
   * pedido (nao tem conta, comanda nem id de pedido), entao ele nunca entra
   * em `selectedOrderId`: o detalhe do pedido continua carregando so pedido,
   * e o ticket abre a propria coluna da acao.
   */
  const [selection, setSelection] = useState<
    { kind: "order" | "ticket"; id: string } | null
  >(null);
  /*
   * A selecao DE AGORA, para a resposta que chega depois: o aceite de um
   * ticket so leva a coluna ao pedido novo se aquele ticket AINDA esta aberto.
   * Quem ja tocou outro ticket (ou fechou a coluna) nao pode ser arrastado.
   */
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  /*
   * A FALHA DA DECISAO DE UM TICKET, por id do ticket. Mora aqui, e nao na
   * coluna do ticket: a resposta do aceite ou da recusa pode chegar depois de
   * a coluna desmontar, e a falha tem de continuar a vista -- na linha do
   * ticket e na coluna dele quando ele for reaberto. Sai quando o operador
   * dispensa, quando a decisao seguinte da certo, ou com o ticket.
   */
  const [ticketFailures, setTicketFailures] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const setTicketFailure = useCallback(
    (ticketId: string, text: string | null) =>
      setTicketFailures((current) => {
        if (!text && !current.has(ticketId)) return current;
        const next = new Map(current);
        if (text) next.set(ticketId, text);
        else next.delete(ticketId);
        return next;
      }),
    [],
  );
  const selectedOrderId = selection?.kind === "order" ? selection.id : null;
  const selectedTicketId = selection?.kind === "ticket" ? selection.id : null;
  const setSelectedOrderId = useCallback(
    (orderId: string | null) =>
      setSelection(orderId ? { kind: "order", id: orderId } : null),
    [],
  );
  // So a troca feita pela pessoa zera a tela: a marca salva carregando nao conta.
  const seenOrderIdsRef = useRef<Set<string> | null>(null);
  /** Os recortes (`queueView`) cuja lista ja foi lida nesta tela. */
  const seenQueueViewsRef = useRef<Set<string>>(new Set());
  const previousSwitch = useRef(brandLens.switchCount);
  useEffect(() => {
    if (previousSwitch.current === brandLens.switchCount) return;
    previousSwitch.current = brandLens.switchCount;
    setPage(1);
    setSelectedOrderId(null);
    // A lista da outra marca nao "chegou agora".
    seenOrderIdsRef.current = null;
    seenQueueViewsRef.current = new Set();
  }, [brandLens.switchCount, setSelectedOrderId]);
  /*
   * `detailClosed` saiu junto com a selecao automatica.
   *
   * Ele existia para dizer "o operador FECHOU o detalhe de proposito, nao
   * reabra sozinho" — uma trava que so fazia sentido enquanto a tela escolhia
   * um pedido por conta propria. Sem quem reabra, cada chamada dele era um
   * re-render sem efeito nenhum.
   */
  // Cada visita tem uma amostra imutavel; um render abandonado nao publica
  // estado. O primeiro render da volta ja entrega a hora atual aos filhos.
  const visitClock = useMemo(() => ({ now: Date.now() }), [activationKey]);
  const [clockSample, setClockSample] = useState(() => ({
    visit: visitClock,
    now: visitClock.now,
  }));
  const now = clockSample.visit === visitClock ? clockSample.now : visitClock.now;
  const setNow = useCallback((next: number) => {
    setClockSample((current) =>
      current.visit === visitClock && current.now === next
        ? current
        : { visit: visitClock, now: next },
    );
  }, [visitClock]);
  const clockHasCommitted = useRef(false);
  const committedVisitClock = useRef<object | null>(null);
  useLayoutEffect(() => {
    // Chamadores antigos nao fornecem chave de visita. Conservam o catch-up
    // na reconexao, assim como Suspense/Activity na mesma visita. Uma chave
    // nova ja entrega a amostra fresca no render, sem outro commit de relogio.
    if (clockHasCommitted.current &&
        (activationKey === undefined || committedVisitClock.current === visitClock)) {
      setNow(Date.now());
    }
    clockHasCommitted.current = true;
    committedVisitClock.current = visitClock;
  }, [activationKey, setNow, visitClock]);
  /** Chip de acao ativo: recorta a lista, sem esconder o resto da tela. */
  const [chip, setChip] = useState<OrdersChipKey | null>(null);
  /*
   * AS ABAS DA FILA (Onda 1): Agora, Agendados e Concluidos so escolhem quais
   * grupos aparecem. Nenhuma consulta muda, e trocar de aba NAO tira a
   * selecao: o detalhe carrega por id e continua aberto.
   */
  const [tab, setTab] = useState<QueueTab>("agora");
  /*
   * A VISTA DE GRUPO ("todos os pedidos deste estado") NAO entra nesta entrega.
   *
   * Ela era a PORTA de um clipe: a lista media o que cabia, escondia o resto e
   * o cabecalho virava o botao que levava ao que ficou de fora. Sem clipe nao
   * ha porta a construir — a lista rola (o comportamento de hoje), entao todo
   * pedido que a pagina trouxe esta alcancavel, e o que ela nao trouxe esta
   * anunciado no cabecalho ("4 de 9") e alcancavel pela paginacao da lista.
   */
  /**
   * id -> ate quando o selo NOVO vale (120 s, ou ate o pedido ser aberto).
   *
   * Nunca acende na PRIMEIRA leitura: abrir a Central com dez pedidos antigos
   * na tela nao e "chegaram agora".
   */
  const [newUntil, setNewUntil] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  /**
   * O POUSO DO NOVO PEDIDO ("Troco R$ 21,10", "Falta receber R$ 28,90"):
   * frase da sessao (o que o modal fez), nao dado do servidor. Fica no proprio
   * pedido (linha e detalhe) ate o proximo pouso ou ate o operador abrir esse
   * pedido e sair dele. Nunca some por relogio: troco que some antes de o
   * caixa ver e dinheiro sem referencia.
   */
  const [landing, setLanding] = useState<{
    orderId: string;
    tone: "ok" | "warn";
    text: string;
  } | null>(null);
  const clearLanding = useCallback(() => setLanding(null), []);
  /**
   * ERRO DE ACAO, PRESO AO PEDIDO QUE O PRODUZIU.
   *
   * Aqui morava um `message: string | null` que virava cartao flutuante e
   * sumia sozinho em 6 s. O dono reprovou isso por escrito ("nao pode poluir a
   * tela assim"), e ha um motivo alem do visual: recusa, cancelamento no
   * parceiro e aceite sao decisoes com dinheiro atras, e um aviso que se apaga
   * deixa o operador sem saber se o comando saiu.
   *
   * Agora o sucesso nao fala: o pedido MUDA — troca de grupo, o botao dizia
   * "Aceitando…" enquanto ia, o cartao ganha o selo do cancelamento pedido. E
   * o erro vira estado VISIVEL no proprio pedido: uma faixa dentro do detalhe
   * daquele pedido, que fica ali ate o operador agir ou fechar.
   */
  const [actionError, setActionError] = useState<{
    orderId: string;
    text: string;
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  /*
   * NOVO PEDIDO (08/11/2026): um modal so (balcao, retirada, entrega e mesa; a
   * mesa lanca na conta pelo proprio modal, e fechar a conta e a NFC-e seguem
   * no Caixa). `resumeKey` retoma um rascunho em espera. Fechar
   * nunca apaga: o rascunho vai para "Retomar (N)". A entrega so aparece para
   * quem a cria (`novoPedidoAbilities`, pelo manifesto de Pedidos).
   */
  const [novoPedido, setNovoPedido] = useState<{ resumeKey: string | null } | null>(null);
  const [heldAnchor, setHeldAnchor] = useState<HTMLElement | null>(null);
  const owner = useDraftOwner(useAuth().user);
  const held = useHeldDrafts(owner);

  // "N" abre o Novo pedido (fora de campo, sem outra camada aberta). Sem
  // filial ativa nao ha de quem guardar o rascunho: o botao diz por que.
  useEffect(() => {
    if (!canCreate || !owner) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "n" && event.key !== "N") return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector("[role='dialog'][aria-modal='true']")) return;
      event.preventDefault();
      setNovoPedido((current) => current ?? { resumeKey: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canCreate, owner]);

  useEffect(() => {
    if (novoPedido && !canCreate) setNovoPedido(null);
  }, [canCreate, novoPedido]);
  const [autoPrint, setAutoPrint] = useState(readAutoPrintEnabled);
  useEffect(() => {
    const refresh = () => setAutoPrint(readAutoPrintEnabled());
    window.addEventListener(CENTRAL_PRINT_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(CENTRAL_PRINT_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  const [printQueue, setPrintQueue] = useState<ChannelAutoPrintJob[]>([]);
  /** Comandas que JA sairam neste aparelho (rastro persistido e temporal). */
  const printedRef = useRef<AutoPrintDoneState>(readAutoPrintDone());
  /** Comandas que alguma aba esta imprimindo agora (reserva com validade). */
  const claimsRef = useRef<Map<string, number>>(readAutoPrintClaims());
  /**
   * Desde quando este aparelho imprime. Nasce agora na primeira vez e
   * sobrevive a remontagens — trocar de aba do painel nao pode fazer o
   * aparelho "esquecer" que ja era o responsavel pela impressora.
   */
  const [watchingSince, setWatchingSince] = useState<number>(() => {
    const stored = readAutoPrintSince();
    if (stored !== null) return stored;
    const seed = Date.now();
    writeAutoPrintSince(seed);
    return seed;
  });
  const deferredSearch = useDeferredValue(filters.search.trim());
  const wholePeriodRange = useMemo(
    () => getOrderPeriodRange(filters.period),
    [filters.period, activationKey],
  );
  const periodRange = useMemo(
    () =>
      activeBrandId
        ? { ...wholePeriodRange, brandId: activeBrandId }
        : wholePeriodRange,
    [activeBrandId, wholePeriodRange],
  );
  // A faixa "em outras marcas" conta o periodo inteiro, sem recorte de marca.
  const wholeSummaryQuery = useQuery({
    queryKey: ["orders", "summary", wholePeriodRange],
    queryFn: () => api.ordersSummary(token as string, wholePeriodRange),
    enabled: Boolean(token && canView && activeBrandId),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  /*
   * O CHIP PROMETE O QUE O CLIQUE ENTREGA.
   *
   * Os chips contam o SERVIDOR: "Aceitar 9" e o total da fila de aceite, nao a
   * pagina. Ate 12/09/2026 o clique filtrava so NA MEMORIA, entre os 30
   * pedidos ja carregados — o chip dizia 9, o operador clicava, e apareciam 2.
   * Os outros 7 ficavam na pagina 2, invisiveis justamente no recorte que
   * existe para acha-los.
   *
   * Quando o chip corresponde a um status que o servidor filtra, o clique
   * passa a pedir ESSE status ao servidor: a lista traz todos, com a paginacao
   * honesta de sempre. O chip de disputa nao entra aqui porque disputa nao e
   * status do pedido e /orders nao filtra por ela.
   */
  const chipStatus: OrderStatus | undefined =
    chip === "accept" ? "DRAFT" : chip === "ready" ? "READY" : undefined;

  /*
   * O ATIVO ANTIGO NAO CAI NA PAGINA 2. Com a ordenacao padrao ("mais
   * recentes") a pagina de 30 trazia os concluidos da ultima hora e deixava
   * de fora justamente o pedido ativo antigo — o atrasado — e a aba Agora
   * dizia que nao havia nada. Nas abas dos ativos (e na busca, que mostra
   * tudo) a lista pede `status`: o servidor ordena pelo enum, e os cinco
   * status ativos vem antes dos dois encerrados. A ordenacao escolhida em
   * Filtros continua valendo: ela e do operador.
   */
  const searching = deferredSearch !== "";
  /** A ordenacao de Agora e Agendados (a lista deles, e a de `open`). */
  const openSort: OrdersSortMode =
    filters.sort === "recent" ? "status" : filters.sort;
  const listSort: OrdersSortMode =
    tab !== "concluidos" || searching ? openSort : filters.sort;

  /*
   * A ABA E UM RECORTE DO SERVIDOR (Onda 2, PR B): `view=open` para Agora e
   * Agendados, `view=done` para Concluidos. O `total` da resposta passa a ser
   * o numero da aba, e a pagina de 30 de Agora deixa de vir cheia de
   * entregues. Agendados continua separado aqui, pela hora marcada (D1).
   *
   * A BUSCA nao recorta (ela mostra todos os grupos que casam): sem `view`.
   * O recorte so existe dentro de um periodo -- o servidor recusa `view` sem
   * `from` -- e nunca na paginacao por cursor.
   *
   * A API ANTIGA NAO DERRUBA A FILA. O servidor recusa parametro que nao
   * conhece: um painel novo contra uma API sem `view` (um retorno do servidor
   * a versao anterior) leva 400 "property view should not exist". Esse 400, e
   * so ele (`isViewUnsupported`), desliga o recorte NESTA visita: a fila
   * volta a regra de antes (sem `view`, numero so quando exato), sem aviso
   * flutuante e sem pedir `view` de novo a cada batida. A proxima visita a
   * Pedidos (`activationKey` novo) ou a proxima carga da pagina tentam o
   * recorte outra vez. Outro 400 e erro de verdade, pelo caminho de sempre.
   */
  const [viewRejectedIn, setViewRejectedIn] = useState<{
    visit: object | undefined;
  } | null>(null);
  const viewSupported =
    viewRejectedIn === null || viewRejectedIn.visit !== activationKey;
  /*
   * O SEGMENTO "iFood" VIRA "Apps" (iFood e 99Food) so depois que a tela VE um
   * pedido da 99Food nesta visita — no agregado do servidor ou na lista. So um
   * servidor que conhece `originGroup` produz pedido da 99Food, e o servidor
   * recusa parametro desconhecido: ligar antes derrubaria a fila contra uma
   * API antiga. Loja so com iFood nunca liga, e manda a consulta de sempre.
   * Uma vez ligado, fica ligado ate a tela desmontar (sem piscar o rotulo).
   */
  const [marketplaceGrouped, setMarketplaceGrouped] = useState(false);
  const originParams = originQueryOf(filters.origin, marketplaceGrouped);
  const rejectingOldApi = useCallback(
    (error: unknown): never => {
      if (isViewUnsupported(error)) setViewRejectedIn({ visit: activationKey });
      throw error;
    },
    [activationKey],
  );
  const queueView: QueueView | undefined =
    viewSupported && !searching && periodRange.from ? viewOfTab(tab) : undefined;
  const listQueryParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status:
        chipStatus ?? (filters.status === "ALL" ? undefined : filters.status),
      ...originParams,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      lateOnly: filters.lateOnly || undefined,
      view: queueView,
      sort: listSort,
      page,
      limit: 30,
    }),
    [chipStatus, deferredSearch, filters, listSort, marketplaceGrouped, page, periodRange, queueView],
  );

  const listQuery = useQuery({
    queryKey: ["orders", "center", listQueryParams],
    // A resposta leva o recorte que pediu: o placeholder da aba anterior
    // (outro recorte) nunca vira o numero desta.
    queryFn: () =>
      api
        .orders(token as string, listQueryParams)
        .then((result) => withQueueView(result, listQueryParams.view))
        .catch(rejectingOldApi),
    enabled: Boolean(token && canView),
    // Cadencia garantida < staleAfterMs (60s): retaguarda W/2 mesmo com
    // realtime — silencio de eventos nao pode congelar a fila em stale.
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  const summaryQuery = useQuery({
    queryKey: ["orders", "summary", periodRange],
    queryFn: () => api.ordersSummary(token as string, periodRange),
    enabled: Boolean(token && canView),
    // `lateCount` changes when the wall clock crosses the SLA even when no
    // order event is emitted. Realtime alone therefore cannot keep it fresh.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  /*
   * O AGREGADO DO CABECALHO DOS GRUPOS — com os MESMOS filtros da lista.
   *
   * O de cima descreve o PERIODO e alimenta as metricas e os chips: um
   * rascunho de outra origem continua acendendo "Aceitar 3" mesmo com a faixa
   * em "iFood", que e o que aquele numero existe para fazer. O de baixo
   * descreve o RECORTE, e e o unico que pode virar o "4 de 9" de um grupo —
   * senao o cabecalho diz o dia inteiro ao lado de uma lista filtrada.
   *
   * Sem filtro nenhum os dois `queryKey` sao IGUAIS e o react-query serve os
   * dois da mesma entrada: o custo so existe quando o operador recorta.
   */
  const summaryScope = useMemo(
    () =>
      summaryScopeOf({
        status: filters.status,
        origin: filters.origin,
        tableId: filters.tableId,
        search: deferredSearch,
        lateOnly: filters.lateOnly,
        chip,
        marketplaceGrouped,
      }),
    [
      chip,
      deferredSearch,
      filters.lateOnly,
      filters.origin,
      marketplaceGrouped,
      filters.status,
      filters.tableId,
    ],
  );
  const scopedSummaryParams = useMemo(
    () => ({ ...periodRange, ...summaryScope.query }),
    [periodRange, summaryScope],
  );
  const scopedSummaryQuery = useQuery({
    queryKey: ["orders", "summary", scopedSummaryParams],
    queryFn: () => api.ordersSummary(token as string, scopedSummaryParams),
    // Sem `coversList` o agregado nao pode virar numero de cabecalho, entao
    // nem vale a chamada: a tela conta o que tem em maos.
    enabled: Boolean(token && canView && summaryScope.coversList),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  /*
   * O NUMERO DAS OUTRAS ABAS (Onda 2, PR B). A lista ja da o total do recorte
   * da aba aberta; o do outro recorte vem de UMA consulta:
   *
   *  - em Agora e Agendados, o resumo com `view=done` (o numero de
   *    Concluidos), so quando o resumo descreve o recorte da lista;
   *  - em Concluidos, a primeira pagina de `open` -- a MESMA chave da lista de
   *    Agora: o total de `open` e, num dia que cabe numa pagina, os pedidos
   *    que dividem Agora de Agendados pela hora marcada (o resumo so saberia
   *    a soma).
   *
   * Uma das duas por vez. A antiga ponte dos cancelados do iFood saiu: com
   * `view=open`, o cancelamento que o iFood nao fechou ja vem na lista de
   * Agora. A carga da tela continua com o mesmo numero de consultas.
   */
  const doneSummaryParams = useMemo(
    () => ({ ...scopedSummaryParams, view: "done" as const }),
    [scopedSummaryParams],
  );
  const doneSummaryQuery = useQuery({
    queryKey: ["orders", "summary", doneSummaryParams],
    queryFn: () =>
      api
        .ordersSummary(token as string, doneSummaryParams)
        .then((result) => withQueueView(result, doneSummaryParams.view))
        .catch(rejectingOldApi),
    enabled: Boolean(
      token && canView && queueView === "open" && summaryScope.coversList,
    ),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });
  const openPageParams = useMemo<OrdersQuery>(
    () => ({ ...listQueryParams, view: "open", sort: openSort, page: 1 }),
    [listQueryParams, openSort],
  );
  const openPageQuery = useQuery({
    queryKey: ["orders", "center", openPageParams],
    queryFn: () =>
      api
        .orders(token as string, openPageParams)
        .then((result) => withQueueView(result, openPageParams.view))
        .catch(rejectingOldApi),
    enabled: Boolean(token && canView && queueView === "done"),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  /*
   * "PRONTO PARA SAIR" TEM CONSULTA PROPRIA, sem a pagina de 30.
   *
   * Agrupar apenas a pagina corrente esconderia uma comanda pronta na pagina 2
   * — e comida pronta esperando saida e exatamente o que este grupo existe
   * para mostrar.
   *
   * O LIMITE E O DA TELA, NAO O DO DTO. Esta consulta baixava 200 PEDIDOS a
   * cada batida (5 s sem realtime) so para poder escrever um numero no
   * cabecalho — e o gate `check-integration-request-budget.mjs` reprova isso
   * por escrito ("order metrics must not download 200 order objects per
   * heartbeat"). Agora ela baixa apenas o que a lista consegue MOSTRAR; o
   * TOTAL do grupo vem do agregado do servidor (`summary.byStatus`), que ja
   * chega de graca na consulta de resumo. Numero de cabecalho nao se paga com
   * objeto baixado.
   */
  /*
   * ELA OBEDECE O MESMO RECORTE. Sem isso a consulta de PRONTO trazia pedidos
   * de qualquer origem, mesa ou busca: com a faixa em "iFood" a lista mostrava
   * comanda de balcao no grupo "Pronto para sair", contradizendo o filtro que
   * o operador acabou de marcar — e desalinhando a pagina do agregado que
   * escreve o total daquele grupo.
   */
  const readyQueryParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status: "READY",
      ...originParams,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      lateOnly: filters.lateOnly || undefined,
      limit: READY_GROUP_PAGE_SIZE,
    }),
    [
      deferredSearch,
      filters.lateOnly,
      filters.origin,
      marketplaceGrouped,
      filters.tableId,
      periodRange,
    ],
  );
  const readyQuery = useQuery({
    queryKey: ["orders", "ready", readyQueryParams],
    queryFn: () => api.orders(token as string, readyQueryParams),
    // Com um status escolhido na barra, a lista principal ja e a autoridade do
    // recorte: uma segunda consulta presa em READY so poderia contradize-la.
    enabled: Boolean(
      token &&
      canView &&
      (filters.status === "ALL" || filters.status === "READY"),
    ),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  /*
   * "PRECISA DE VOCE" TAMBEM TEM CONSULTA PROPRIA para o rascunho (Onda 2),
   * no molde da de PRONTO.
   *
   * Com `sort=status` o servidor ordena o DRAFT pelo mais NOVO primeiro: com
   * mais de 30 rascunhos, o mais antigo -- o que vence primeiro o aceite de 8
   * minutos -- ficava na pagina 2 do servidor. Com "Mais atrasados" ou "Mesa"
   * em Filtros, o rascunho (sem `sentAt`) podia ir para o fim da lista. Aqui
   * o servidor devolve os 30 MAIS ANTIGOS, com os parametros que ja existem, e
   * o agrupador junta por id (o mesmo rascunho nas duas fontes vira uma linha).
   * O mesmo recorte da lista; desligada quando a barra escolheu outro status.
   */
  const decideQueryParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status: "DRAFT",
      ...originParams,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      lateOnly: filters.lateOnly || undefined,
      sort: "oldest",
      limit: 30,
    }),
    [
      deferredSearch,
      filters.lateOnly,
      filters.origin,
      marketplaceGrouped,
      filters.tableId,
      periodRange,
    ],
  );
  const decideEnabled = Boolean(
    token &&
    canView &&
    (filters.status === "ALL" || filters.status === "DRAFT"),
  );
  const decideQuery = useQuery({
    queryKey: ["orders", "decide", decideQueryParams],
    queryFn: () => api.orders(token as string, decideQueryParams),
    enabled: decideEnabled,
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  /*
   * OS CANCELADOS QUE PEDEM VOCE TEM CONSULTA PROPRIA (no lugar da ponte).
   *
   * A lista de `open` pede `sort=status`, e CANCELLED e o ultimo status do
   * enum: com mais de 30 abertos, o "iFood negou" (e o cancelamento pedido
   * pelo cliente num pedido ja cancelado) cai na pagina 2 -- some de
   * "Precisa de voce", o ponto da aba nao acende e a aba fica sem numero.
   * Aqui vem os cancelados de `open`, exatos (o servidor so devolve os que
   * pedem voce), no mesmo periodo, marca e busca da lista.
   *
   * `status` do servidor e UM valor (`order-query.dto.ts`): o entregue com
   * pedido do cliente pendente ou com disputa continua dependendo da
   * pagina 1 (a disputa ainda tem o selo da Central e a lista de disputas).
   *
   * Contra a API antiga (sem `view`), e a ponte de antes: os cancelados do
   * iFood, e o agrupador so aproveita os que a tabela poe fora de Concluidos.
   * So quando o recorte pode conter um: sem status escolhido (ou CANCELLED),
   * origem livre ou iFood, sem mesa e sem "so atrasados".
   */
  const attentionParams = useMemo<OrdersQuery>(
    () => ({
      ...periodRange,
      status: "CANCELLED",
      origin: "IFOOD",
      search: deferredSearch || undefined,
      view: viewSupported && periodRange.from ? "open" : undefined,
      limit: 30,
    }),
    [deferredSearch, periodRange, viewSupported],
  );
  const attentionEnabled = Boolean(
    token &&
    canView &&
    (filters.status === "ALL" || filters.status === "CANCELLED") &&
    (filters.origin === "ALL" || filters.origin === "IFOOD") &&
    filters.tableId === "ALL" &&
    !filters.lateOnly,
  );
  const attentionQuery = useQuery({
    queryKey: ["orders", "attention", attentionParams],
    queryFn: () =>
      api
        .orders(token as string, attentionParams)
        .then((result) => withQueueView(result, attentionParams.view))
        .catch(rejectingOldApi),
    enabled: attentionEnabled,
    // Cancelamento com problema nao corre contra relogio: a cadencia do resumo.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: keepVisitPlaceholder,
  });

  // Apenas um commit visivel com dados reais permite reutiliza-los nesta visita.
  // Render abandonado ou placeholder de outra chave nunca abre essa permissao.
  useLayoutEffect(() => {
    const cache = queryClient.getQueryCache();
    const presented = [
      { key: ["orders", "center", listQueryParams], result: listQuery },
      { key: ["orders", "summary", periodRange], result: summaryQuery },
      { key: ["orders", "summary", scopedSummaryParams], result: scopedSummaryQuery },
      { key: ["orders", "ready", readyQueryParams], result: readyQuery },
      { key: ["orders", "decide", decideQueryParams], result: decideQuery },
      { key: ["orders", "attention", attentionParams], result: attentionQuery },
      { key: ["orders", "summary", doneSummaryParams], result: doneSummaryQuery },
      { key: ["orders", "center", openPageParams], result: openPageQuery },
    ];
    for (const { key, result } of presented) {
      if (result.data === undefined || result.isPlaceholderData) continue;
      const query = cache.find({ queryKey: key, exact: true });
      if (query) visitDataQueries.add(query);
    }
  }, [
    queryClient, visitDataQueries, listQueryParams, periodRange,
    scopedSummaryParams, readyQueryParams, decideQueryParams,
    doneSummaryParams, openPageParams,
    listQuery.data, listQuery.isPlaceholderData,
    summaryQuery.data, summaryQuery.isPlaceholderData,
    scopedSummaryQuery.data, scopedSummaryQuery.isPlaceholderData,
    doneSummaryQuery.data, doneSummaryQuery.isPlaceholderData,
    openPageQuery.data, openPageQuery.isPlaceholderData,
    readyQuery.data, readyQuery.isPlaceholderData,
    decideQuery.data, decideQuery.isPlaceholderData,
    attentionParams, attentionQuery.data, attentionQuery.isPlaceholderData,
  ]);

  /*
   * O resumo atual inclui os ativos por origem na mesma leitura. APIs antigas
   * ainda precisam das tres consultas abaixo: so as ativamos depois de receber
   * uma resposta sem esse campo (ou com erro), preservando rollouts parciais.
   * `byOrigin` continua incluindo historico e nunca substitui ativos.
   */
  const { ifoodSummary, linkSummary, houseSummary } = useOriginSummaries(
    token ?? null,
    periodRange,
    summaryQuery,
    canView,
  );

  // Auto-print is ticket-root and cursor-drained. Pages remain bounded at 100
  // and are fetched sequentially (natural backpressure), while the server
  // holds one `asOf` snapshot across the chain. This prevents a burst above
  // 100 tickets from silently losing every command after the first page.
  const autoPrintQuery = useQuery({
    queryKey: ["orders", "auto-print", watchingSince],
    queryFn: async () => {
      const requestedAt = Date.now();
      const since = new Date(
        Math.min(
          requestedAt,
          Math.max(watchingSince, requestedAt - AUTO_PRINT_MAX_AGE_MS),
        ),
      ).toISOString();
      const byTicketId = new Map<string, AutoPrintCandidate>();
      let cursor: string | undefined;
      let snapshot: string | null = null;
      let exhausted = false;
      const seenCursors = new Set<string>();

      for (
        let pageIndex = 0;
        pageIndex < AUTO_PRINT_MAX_CURSOR_PAGES;
        pageIndex += 1
      ) {
        const page = await api.orderAutoPrintCandidates(token as string, {
          since,
          limit: AUTO_PRINT_PAGE_SIZE,
          cursor,
        });
        if (snapshot !== null && page.asOf !== snapshot) {
          throw new Error("Auto-print cursor snapshot changed between pages");
        }
        snapshot = page.asOf;

        for (const candidate of page.items) {
          byTicketId.set(candidate.ticketId, candidate);
        }

        const nextCursor = page.nextCursor ?? undefined;
        if (!nextCursor) {
          exhausted = true;
          break;
        }
        if (seenCursors.has(nextCursor)) {
          throw new Error("Auto-print cursor repeated between pages");
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
      if (!exhausted) {
        throw new Error("Auto-print cursor page budget exceeded");
      }

      return [...byTicketId.values()];
    },
    enabled: Boolean(token && canView && canAutoPrint && autoPrint && !nativeCentral),
    // Scheduled production can create a ticket without changing `sentAt`.
    // Keep a temporal safety refresh even while the socket is healthy.
    refetchInterval: realtimeActive ? 30_000 : 5_000,
  });

  const detailQuery = useQuery({
    queryKey: ["orders", "detail", selectedOrderId],
    queryFn: () => api.order(token as string, selectedOrderId as string),
    enabled: Boolean(token && canView && selectedOrderId),
    // Semente da lista: abrir o painel ja pinta o pedido sem esqueleto,
    // datada pelo instante em que a LISTA foi buscada (nao "agora").
    //
    // Olha as DUAS fontes: com o grupo "Pronto para sair" vindo de consulta
    // propria, procurar so na lista paginada faria a linha de um pedido pronto
    // abrir com esqueleto — que parece lentidao do servidor e e a semente
    // perdida. O mesmo vale para a consulta propria do rascunho (Onda 2).
    initialData: () =>
      listQuery.data?.data.find((order) => order.id === selectedOrderId) ??
      readyQuery.data?.data.find((order) => order.id === selectedOrderId) ??
      decideQuery.data?.data.find((order) => order.id === selectedOrderId) ??
      attentionQuery.data?.data.find((order) => order.id === selectedOrderId),
    initialDataUpdatedAt: () => listQuery.dataUpdatedAt,
    // staleTime: 0 e OBRIGATORIO com a semente acima: sem ele, a projecao da
    // lista contaria como "fresca", o refetch de complemento seria pulado e
    // os gates de comando abririam sobre projecao nao confirmada pelo
    // detalhe. Com 0, a semente e pintura imediata + refetch imediato.
    staleTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  // Disputas ABERTAS da Plataforma de Negociacao: tem prazo em minutos e o
  // realtime 'channel.dispute' invalida esta chave — o intervalo e so rede de
  // seguranca para socket caido, porque prazo perdido = iFood decide sozinho.
  const disputesQuery = useQuery({
    queryKey: ["channel-orders", "disputes"],
    queryFn: () => api.channelDisputes(token as string),
    enabled: Boolean(token && canView && canQueryChannel),
    refetchInterval: 60_000,
  });
  const openDisputes = disputesQuery.data ?? [];
  // SOM quando uma disputa NOVA chega (A-02): a disputa tem prazo em minutos
  // e, passado ele, o iFood decide sozinho — e dinheiro. O mesmo bipe duplo
  // do alerta critico, NUNCA na primeira leitura (abrir a central com uma
  // disputa antiga nao e "chegou agora") e uma vez por disputa: a lista e
  // relida a cada 60s/realtime e nao pode bipar de novo pela mesma.
  const seenDisputeIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!disputesQuery.data) return;
    const current = new Set(disputesQuery.data.map((item) => item.disputeId));
    const seen = seenDisputeIdsRef.current;
    seenDisputeIdsRef.current = current;
    if (!seen) return;
    const arrived = [...current].some((id) => !seen.has(id));
    if (arrived) playAlertSound(true);
  }, [disputesQuery.data]);
  // O navegador bloqueia audio ate um gesto: destrava no primeiro.
  useEffect(() => {
    const prime = () => primeAlertSound();
    window.addEventListener("pointerdown", prime, { once: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, []);
  /*
   * O conjunto `disputeOrderIds` existia so para o guard da selecao
   * automatica: ele impedia que a Central devolvesse a selecao para
   * `orders[0]` e tirasse da tela o pedido em disputa com o prazo correndo.
   *
   * Com a selecao automatica removida, nao ha o que guardar — a selecao e
   * sempre um ato do operador e sobrevive ao pedido sair da pagina, porque o
   * detalhe carrega por id. O que sobrou da disputa na lista e o PRAZO por
   * pedido, logo abaixo.
   */
  const nearestDisputeDeadline = useMemo(() => {
    const stamps = (disputesQuery.data ?? [])
      .map((item) => item.expiresAt)
      .filter((value): value is string => Boolean(value))
      .sort();
    return stamps[0] ?? null;
  }, [disputesQuery.data]);
  /** Prazo da disputa POR pedido: a linha mostra o relogio do proprio pedido. */
  const disputeDeadlineByOrderId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const dispute of disputesQuery.data ?? []) {
      if (dispute.orderId) map.set(dispute.orderId, dispute.expiresAt ?? null);
    }
    return map;
  }, [disputesQuery.data]);

  // Fila de aceite compartilha a MESMA queryKey do StorefrontAlert — um
  // observador a mais, zero requisicao a mais. Daqui sai o chip AGENDADO da
  // fila: pedido com hora marcada nao pode ser tratado como "atrasando".
  const awaitingQuery = useQuery({
    queryKey: ["channel-orders", "awaiting", "cursor-v1", "oldest", 100],
    queryFn: () =>
      api.channelOrdersAwaitingCursor(token as string, {
        limit: 100,
        sort: "oldest",
      }),
    enabled: Boolean(token && canView && canReview && canQueryChannel),
    refetchInterval: 30_000,
  });
  const scheduledByOrderId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const awaiting of awaitingQuery.data?.items ?? []) {
      if (awaiting.orderTiming === "SCHEDULED") {
        map.set(awaiting.id, awaiting.scheduledTo ?? null);
      }
    }
    return map;
  }, [awaitingQuery.data]);

  /*
   * `?? []` num `useMemo`: sem ele, a lista vazia era um ARRAY NOVO a cada
   * render, e como ela agora entra nas dependencias do agrupador (e do relogio
   * de prazo), o `useMemo` deles nunca segurava nada — reagrupando a tela
   * inteira uma vez por segundo, que e a cadencia do relogio das linhas.
   */
  const orders = useMemo(() => listQuery.data?.data ?? [], [listQuery.data]);
  // Em Concluidos, a pagina de `open` entra nos grupos que a aba nao desenha:
  // conta Agora e Agendados e acende o ponto de "Precisa de voce".
  const openPageOrders = useMemo(
    () => (queueView === "done" ? (openPageQuery.data?.data ?? []) : []),
    [openPageQuery.data, queueView],
  );
  const readyOrders = useMemo(
    () => readyQuery.data?.data ?? [],
    [readyQuery.data],
  );
  // Desligada (outro status na barra), o cache antigo da chave nao entra.
  const draftOrders = useMemo(
    () => (decideEnabled ? (decideQuery.data?.data ?? []) : []),
    [decideEnabled, decideQuery.data],
  );
  const attentionOrders = useMemo(
    () => (attentionEnabled ? (attentionQuery.data?.data ?? []) : []),
    [attentionEnabled, attentionQuery.data],
  );
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));

  /*
   * A UNIAO DAS DUAS FONTES, agrupada pela TABELA UNICA — e com o cabecalho
   * contando a verdade sobre o RECORTE que esta na tela.
   *
   * A conta mora em `orders-summary-scope.ts`, pura e avaliada em teste.
   * Enquanto ela vivia aqui dentro do `useMemo`, a unica prova possivel era
   * ler o texto-fonte — e foi assim que o cabecalho passou a exibir o agregado
   * do periodo INTEIRO ao lado de uma lista filtrada sem que nada reprovasse.
   */
  // So os que ainda pedem alguma coisa, e nunca com o resumo da marca anterior.
  const otherBrandOrders =
    activeBrandId && !summaryQuery.isPlaceholderData
      ? Math.max(
          0,
          (activeFromSummary(wholeSummaryQuery.data) ?? 0) -
            (activeFromSummary(summaryQuery.data) ?? 0),
        )
      : 0;
  /*
   * OS PEDIDOS DO LINK QUE AINDA ESPERAM ACEITE, NA FILA (Onda 2). As mesmas
   * chaves e a mesma autoridade da caixa: sem permissao de revisar, nada e
   * consultado e nenhum ticket aparece.
   */
  const canReviewTickets = storefrontInbox?.canReview ?? false;
  const ticketsRead = useStorefrontTickets({
    token,
    canReview: canReviewTickets,
    online,
  });
  const ticketBrandMatches = useMemo(
    () =>
      activeBrandId
        ? (brandId: string | null) => (brandId ?? MAIN_STORE_ID) === activeBrandId
        : undefined,
    [activeBrandId],
  );
  const queueTickets = useMemo(
    () =>
      queueTicketsOf({
        now: ticketsRead.now,
        scheduled: ticketsRead.scheduled,
        scope: {
          origin: filters.origin,
          search: deferredSearch,
          chip,
          brandMatches: ticketBrandMatches,
        },
      }),
    [
      chip,
      deferredSearch,
      filters.origin,
      ticketBrandMatches,
      ticketsRead.now,
      ticketsRead.scheduled,
    ],
  );
  /*
   * A leitura dos tickets em falha (dura ou com dado velho), pela mesma regra
   * do kernel (`remote-data-state`) que decide o numero das abas.
   */
  const ticketStates = canReviewTickets
    ? [ticketsRead.nowState, ticketsRead.scheduledState]
    : [];
  const ticketsFailedHard = ticketStates.some(
    (state) =>
      state === "failed" || state === "unavailable" || state === "forbidden",
  );
  const ticketsDegraded =
    !ticketsFailedHard &&
    ticketStates.some(
      (state) => state === "stale-refetch" || state === "offline-stale",
    );
  const ticketsLastSync = Math.min(
    ...[ticketsRead.nowUpdatedAt, ticketsRead.scheduledUpdatedAt].map(
      (at) => at || 0,
    ),
  );
  /** O ticket aberto na coluna da acao, se ele ainda esta na fila. */
  const selectedTicket = useMemo(() => {
    if (!selectedTicketId) return null;
    const current = ticketsRead.now.find((item) => item.id === selectedTicketId);
    if (current) return { ticket: current, scheduled: false };
    const later = ticketsRead.scheduled.find(
      (item) => item.id === selectedTicketId,
    );
    return later ? { ticket: later, scheduled: true } : null;
  }, [selectedTicketId, ticketsRead.now, ticketsRead.scheduled]);
  const groups = useMemo<OrdersListGroup[]>(
    () =>
      buildOrdersGroups({
        orders: openPageOrders.length > 0 ? [...orders, ...openPageOrders] : orders,
        readyOrders,
        draftOrders,
        attentionOrders,
        chip,
        now,
        disputeDeadlineByOrderId,
        summary: scopedSummaryQuery.data,
        coversList: summaryScope.coversList,
        // A ordenacao escolhida em Filtros vale fora de "Precisa de voce".
        operatorOrder: filters.sort !== "recent",
      }),
    [
      attentionOrders,
      chip,
      disputeDeadlineByOrderId,
      draftOrders,
      filters.sort,
      now,
      openPageOrders,
      orders,
      readyOrders,
      scopedSummaryQuery.data,
      summaryScope,
    ],
  );
  /*
   * O ticket entra no grupo que a tabela manda (`ticketNextAction`): agora em
   * "Precisa de voce", agendado em Agendados, na ordem do grupo.
   */
  const rowGroups = useMemo(
    () =>
      // So na PRIMEIRA pagina do servidor: a fila dos tickets e inteira (ate
      // 100) e nao pagina com os pedidos; repeti-la em cada pagina de 30
      // poria os mesmos tickets de novo no topo. Os numeros das abas somam
      // os tickets uma vez so, fora daqui.
      withTicketRows(groups, page === 1 ? queueTickets : [], {
        hasDeadline: (order) =>
          orderRunningDeadline(order, { disputeDeadlineByOrderId }) !== null,
        arrivalOf: (order) =>
          Date.parse(order.sentAt ?? order.createdAt) || 0,
        scheduledAtOf: (order) =>
          getOrderScheduledStart(order)?.getTime() ?? null,
      }),
    [disputeDeadlineByOrderId, groups, page, queueTickets],
  );
  const tabGroups = useMemo(
    () => queueGroupsOf(rowGroups, tab, searching),
    [rowGroups, searching, tab],
  );
  /** O paginador mede linhas: pedidos e tickets, pelo id da linha. */
  const pagingGroups = useMemo(
    () =>
      tabGroups.map((group) => ({
        key: group.key,
        orders: group.rows.map((row) =>
          row.kind === "order" ? row.order : { id: row.id },
        ),
      })),
    [tabGroups],
  );
  /*
   * Quanto os tickets somam nos numeros. A resposta e a fila inteira ate
   * 100: exata, ou nenhum numero (carregando, falha, dado velho, fila cheia).
   */
  const ticketsShown =
    !chip && (filters.origin === "ALL" || filters.origin === "PUBLIC_LINK");
  const nowTicketsInScope = queueTickets.filter((entry) => !entry.scheduled).length;
  const nowTicketCount = ticketCountOf({
    canReview: canReviewTickets,
    shown: ticketsShown,
    authorityKnown: isRemoteAuthorityKnown(ticketsRead.nowState),
    received: ticketsRead.now.length,
    inScope: nowTicketsInScope,
  });
  const scheduledTicketCount = ticketCountOf({
    canReview: canReviewTickets,
    shown: ticketsShown,
    authorityKnown: isRemoteAuthorityKnown(ticketsRead.scheduledState),
    received: ticketsRead.scheduled.length,
    inScope: queueTickets.length - nowTicketsInScope,
  });
  /*
   * O NUMERO DA ABA E EXATO OU NAO EXISTE (orders-queue.ts). Sem a lista
   * medida nao ha numero: zero seria afirmacao.
   */
  const queueCounts = useMemo(() => {
    const data = listQuery.data;
    if (!data) return { agora: null, agendados: null, concluidos: null };
    const tickets = {
      now: nowTicketCount,
      scheduled: scheduledTicketCount,
    };
    /*
     * COM RECORTE DO SERVIDOR: o `total` de cada recorte e o numero. A marca
     * `queueView` da resposta diz de qual recorte ela e. A resposta anterior
     * (placeholder, enquanto a nova chega) tem o total de OUTRO recorte ou de
     * outro filtro: sem numero ate a resposta chegar.
     */
    if (data.queueView) {
      const listFresh = !listQuery.isPlaceholderData;
      const totals: Record<QueueView, number | null> = { open: null, done: null };
      if (listFresh) totals[data.queueView] = data.total;
      const openPage = openPageQuery.data;
      if (
        queueView === "done" &&
        openPage?.queueView === "open" &&
        !openPageQuery.isPlaceholderData
      ) {
        totals.open = openPage.total;
      }
      const doneSummary = doneSummaryQuery.data;
      if (
        queueView === "open" &&
        summaryScope.coversList &&
        doneSummary?.queueView === "done" &&
        !doneSummaryQuery.isPlaceholderData
      ) {
        totals.done = doneSummary.total;
      }
      const openList =
        data.queueView === "open"
          ? listFresh
            ? { page, data }
            : null
          : openPage?.queueView === "open" && !openPageQuery.isPlaceholderData
            ? { page: 1, data: openPage }
            : null;
      return withTicketCounts(
        viewQueueCounts({
          groups,
          openTotal: totals.open,
          doneTotal: totals.done,
          openWholeLoaded: Boolean(
            openList &&
              openList.page === 1 &&
              openList.data.data.length >= openList.data.total,
          ),
          screenOnly: Boolean(chip),
        }),
        tickets,
      );
    }
    const summary =
      summaryScope.coversList && !scopedSummaryQuery.isPlaceholderData
        ? scopedSummaryQuery.data
        : undefined;
    return withTicketCounts(
      exactQueueCounts({
        groups,
        loaded: [...orders, ...readyOrders, ...draftOrders, ...attentionOrders],
        summary,
        wholeLoaded: page === 1 && data.data.length >= data.total,
      }),
      { now: nowTicketCount, scheduled: scheduledTicketCount },
    );
  }, [
    nowTicketCount,
    scheduledTicketCount,
    attentionOrders,
    chip,
    doneSummaryQuery.data,
    doneSummaryQuery.isPlaceholderData,
    draftOrders,
    groups,
    listQuery.data,
    listQuery.isPlaceholderData,
    openPageQuery.data,
    openPageQuery.isPlaceholderData,
    orders,
    page,
    queueView,
    readyOrders,
    scopedSummaryQuery.data,
    scopedSummaryQuery.isPlaceholderData,
    summaryScope.coversList,
  ]);
  /** O numero da fila que esta na tela: a aba, ou as tres juntas na busca. */
  const queueCount = searching ? searchQueueCount(queueCounts) : queueCounts[tab];
  /*
   * O PAGINADOR ANDA PELO RECORTE DO SERVIDOR: sem a divisao exata entre Agora
   * e Agendados, o "N pedidos" de Agora e o total de `open` (o que as setas
   * percorrem, agendados inclusive). Agendados nao herda esse total: ele nao
   * e dela. Atalho de tela e resposta anterior (placeholder) nao contam. O
   * vazio continua lendo so o numero exato da aba (`queueCount`).
   */
  const pagerCount =
    queueCount ??
    (!searching &&
    !chip &&
    tab !== "agendados" &&
    !listQuery.isPlaceholderData &&
    listQuery.data?.queueView &&
    listQuery.data.queueView === queueView
      ? listQuery.data.total
      : null);

  /*
   * O SELO NOVO acende por ID NOVO, e so DEPOIS da primeira leitura
   * autoritativa: abrir a Central com dez pedidos antigos na tela nao e
   * "chegaram agora". Ele vale 120 s, ou ate o operador abrir o pedido.
   *
   * E A PRIMEIRA LEITURA DE CADA RECORTE (Onda 2, PR B): a lista de Agora
   * nunca traz encerrado, entao a primeira ida a Concluidos traria so ids
   * nunca vistos -- e acenderia "Novo" em todos. Recorte novo so registra;
   * "Novo" e o id que aparece num recorte que ja estava carregado.
   */
  useEffect(() => {
    if (!listQuery.data) return;
    const ids = listQuery.data.data.map((order) => order.id);
    const seen = seenOrderIdsRef.current;
    seenOrderIdsRef.current = new Set([...(seen ?? []), ...ids]);
    const recorte = listQuery.data.queueView ?? "*";
    const firstOfRecorte = !seenQueueViewsRef.current.has(recorte);
    seenQueueViewsRef.current.add(recorte);
    if (!seen || firstOfRecorte) return;
    const arrived = ids.filter((id) => !seen.has(id));
    if (arrived.length === 0) return;
    const until = Date.now() + 120_000;
    setNewUntil((current) => {
      const next = new Map(current);
      for (const id of arrived) next.set(id, until);
      return next;
    });
  }, [listQuery.data]);

  // O pouso sai quando o operador abre aquele pedido e depois sai dele.
  useLandingSeen(landing?.orderId ?? null, selectedOrderId, clearLanding);

  const newOrderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, until] of newUntil) {
      if (until > now) ids.add(id);
    }
    return ids;
  }, [newUntil, now]);

  /*
   * ABRIR UM PEDIDO E UMA TRANSICAO (04/10/2026). O toque acende a linha na
   * hora (brasa do proprio botao) e o detalhe chega numa transicao que o
   * navegador interrompe para pintar: antes, o clique esperava a Central
   * inteira re-renderizar (no primeiro pedido da sessao, 140 ms so de
   * render no Mac Intel emulado, CPU 4x). Estavel de proposito: e a MESMA
   * funcao para as 24 linhas memorizadas da lista (OrderCard). Abrir o
   * pedido dispensa o selo NOVO dele, na mesma transicao.
   */
  /** Abrir um ticket do link: a coluna da acao dele, na mesma transicao. */
  const selectTicket = useCallback((ticketId: string) => {
    startTransition(() => {
      setSelection({ kind: "ticket", id: ticketId });
    });
  }, []);

  const selectOrder = useCallback((orderId: string) => {
    startTransition(() => {
      setSelectedOrderId(orderId);
      setNewUntil((current) => {
        if (!current.has(orderId)) return current;
        const next = new Map(current);
        next.delete(orderId);
        return next;
      });
    });
  }, [setSelectedOrderId]);

  /*
   * CHIP AUSENTE NAO E CHIP ZERADO. Sem `canReview`/`canQueryChannel` a fila de
   * aceite nem monta: "Aceitar 0" afirmaria que nao ha pedido esperando, quando
   * a verdade e que esta tela nao pode saber.
   */
  const awaitingOfBrand = activeBrandId
    ? (awaitingQuery.data?.items ?? []).filter(
        (order) => (order.brandId ?? MAIN_STORE_ID) === activeBrandId,
      )
    : null;
  // O que corre contra o prazo do parceiro vem antes da conta geral: e o que a
  // lista recortada nao pode esconder.
  const awaitingElsewhere = awaitingOfBrand
    ? (awaitingQuery.data?.items.length ?? 0) - awaitingOfBrand.length
    : 0;
  const disputesOfBrand = activeBrandId
    ? openDisputes.filter(
        (dispute) => (dispute.brandId ?? MAIN_STORE_ID) === activeBrandId,
      )
    : openDisputes;
  const acceptChip = awaitingQuery.data
    ? {
        count: awaitingOfBrand?.length ?? awaitingQuery.data.summary.total,
        deadline: (() => {
          const oldest = awaitingOfBrand
            ? awaitingOfBrand[0]?.createdAt
            : awaitingQuery.data.summary.oldestCreatedAt;
          if (!oldest) return null;
          const at = channelAcceptanceDeadlineMs({ createdAt: oldest });
          return at === null ? null : new Date(at).toISOString();
        })(),
      }
    : null;
  const disputeChip = disputesQuery.data
    ? {
        count: disputesOfBrand.length,
        deadline: activeBrandId
          ? (disputesOfBrand.find((item) => item.expiresAt)?.expiresAt ?? null)
          : nearestDisputeDeadline,
      }
    : null;
  /**
   * Aceite pendente, disputa e atraso: as tres fontes que nao dependem da
   * pagina. Mais o que a tabela poe em "Precisa de voce" e nenhuma delas conta:
   * o cancelamento que o iFood nao fechou e o do cliente (Onda 2).
   */
  const attentionCount =
    (acceptChip?.count ?? 0) +
    (disputeChip?.count ?? 0) +
    (summaryQuery.data?.lateCount ?? 0) +
    attentionInHand(groups) +
    // O pedido do link esperando aceite tambem pede voce (Onda 2). Sem
    // permissao a lista e vazia; a lente de marca vale como para o aceite.
    (ticketBrandMatches
      ? ticketsRead.now.filter((ticket) =>
          ticketBrandMatches(ticket.brandId ?? null),
        ).length
      : ticketsRead.now.length);

  /**
   * ATIVOS por origem: a soma dos status que ainda pedem alguma coisa. O
   * rotulo do segmentado e a lista abaixo passam a falar do mesmo conjunto.
   *
   * A regra de QUANDO ha numero mora em `orders-origin-counts.ts` (pura,
   * avaliada em teste): consulta com erro, sem resposta ou atrasada em relacao
   * ao agregado dos chips nao afirma numero — e "Todos" so aparece quando as
   * tres partes existem e a soma nao fica abaixo do total do periodo.
   */
  const baseOriginCounts = buildOriginCounts({
    ifood: ifoodSummary,
    link: linkSummary,
    house: houseSummary,
    total: summaryQuery,
    visibleOperationalOrders: groups.flatMap((group) =>
      group.key === "concluidos" ? [] : group.orders,
    ),
  });
  /*
   * A faixa de origem conta os pedidos do link que esperam aceite junto com
   * os pedidos ativos da loja online: sao a mesma fila para quem opera.
   * Sem leitura exata dos tickets, a loja online (e o "Todos") fica sem numero.
   */
  const ticketOriginCount = ticketCountOf({
    canReview: canReviewTickets,
    shown: true,
    authorityKnown:
      isRemoteAuthorityKnown(ticketsRead.nowState) &&
      isRemoteAuthorityKnown(ticketsRead.scheduledState),
    received: Math.max(ticketsRead.now.length, ticketsRead.scheduled.length),
    inScope: ticketBrandMatches
      ? [...ticketsRead.now, ...ticketsRead.scheduled].filter((ticket) =>
          ticketBrandMatches(ticket.brandId ?? null),
        ).length
      : ticketsRead.now.length + ticketsRead.scheduled.length,
  });
  const addTickets = (count: number | undefined) =>
    count === undefined || ticketOriginCount === null
      ? undefined
      : count + ticketOriginCount;
  // Pedido da 99Food visto nesta visita: no agregado ou na lista.
  // So o agregado unico (servidor novo) sabe contar a 99Food.
  const ninetyNineFoodActive = activeByOriginFromSummary(
    summaryQuery.data,
  )?.NINETYNINE_FOOD;
  const seenNinetyNineFood =
    (ninetyNineFoodActive ?? 0) > 0 ||
    groups.some((group) =>
      group.orders.some((order) => order.origin === "NINETYNINE_FOOD"),
    );
  useEffect(() => {
    if (seenNinetyNineFood) setMarketplaceGrouped(true);
  }, [seenNinetyNineFood]);
  // Com o grupo ligado, o segmento "Apps" conta iFood e 99Food juntos.
  const appsCount =
    marketplaceGrouped &&
    baseOriginCounts.IFOOD !== undefined &&
    ninetyNineFoodActive !== undefined
      ? baseOriginCounts.IFOOD + ninetyNineFoodActive
      : marketplaceGrouped
        ? undefined
        : baseOriginCounts.IFOOD;
  const originCounts = {
    ...baseOriginCounts,
    IFOOD: appsCount,
    ALL: addTickets(baseOriginCounts.ALL),
    PUBLIC_LINK: addTickets(baseOriginCounts.PUBLIC_LINK),
  };

  /*
   * OS NUMEROS ACOMPANHAM A LISTA NA MESMA BATIDA.
   *
   * A lista e a consulta de PRONTOS batem a cada 5 s sem realtime; os
   * agregados (chips, faixa de origem, cabecalho dos grupos), a cada 30 s. Um
   * pedido que ficava pronto aparecia no grupo "Pronto para sair" com 6 linhas
   * enquanto o chip ainda dizia "Prontos p/ sair 5" por ate meio minuto.
   *
   * Quando a ASSINATURA do que a lista mostra (id, status e grupo) muda dentro
   * do MESMO recorte, os agregados sao invalidados e relidos agora. Troca de
   * recorte nao conta: ali a lista inteira muda e os agregados do recorte novo
   * ja estao sendo pedidos pela propria chave.
   */
  const listSignature = useMemo(
    () =>
      groups
        .map(
          (group) =>
            `${group.key}=${group.orders.map((order) => `${order.id}:${order.status}`).join(",")}`,
        )
        .join("|"),
    [groups],
  );
  /*
   * AS TRES FONTES DOS GRUPOS respondem em compassos diferentes. Com mais de
   * 30 pedidos no periodo, a pagina nao traz os PRONTOS: eles chegam pela
   * consulta propria, e se ela responde 150 ms depois da lista, as linhas
   * dela pareciam "pedido novo" e a lista inteira deslizava na carga. A regra
   * de quando a lista ASSENTOU mora em `use-orders-row-flip.ts` (pura, avaliada
   * em teste); aqui so se leem as consultas.
   */
  const listSources = {
    list: ordersRowSourceOf(listQuery),
    ready: ordersRowSourceOf(readyQuery),
    disputes: ordersRowSourceOf(disputesQuery),
    decide: ordersRowSourceOf(decideQuery),
    attention: ordersRowSourceOf(attentionQuery),
  };
  /** O recorte em vigor, sem a pagina do servidor. */
  const listScopeKey = [
    activeBrandId ?? "",
    chip ?? "",
    filters.status,
    filters.origin,
    filters.tableId,
    filters.lateOnly ? "late" : "",
    deferredSearch,
    filters.period,
    listSort,
    // A aba e um recorte do servidor: trocar de aba nao e evento de operacao.
    queueView ?? "",
    ordersRowSourcesKey(listSources),
  ].join("|");
  const listLayoutKey = `${listScopeKey}|${page}`;
  const listSettled = ordersListSettled(listSources);
  /*
   * A FILA PAGINA E NAO ROLA (Onda 1). O gancho mede a coluna e as linhas e
   * devolve as que cabem inteiras; as setas passam para a pagina seguinte e,
   * no fim do lote, para a proxima pagina do servidor (30 por vez). A selecao
   * nao e tocada: o detalhe carrega por id.
   */
  /*
   * A faixa de disputas e irma do corpo da fila: com disputa aberta, a
   * paginacao reserva a altura dela SEMPRE (mostrada ou nao), e mostrar ou
   * esconder a faixa nao muda as paginas (sem pisca-pisca).
   */
  const disputeRailRef = useRef<HTMLDivElement | null>(null);
  const queue = useOrdersQueuePages({
    groups: pagingGroups,
    scopeKey: `${listScopeKey}|${searching ? "*" : tab}`,
    serverPage: page,
    totalPages,
    setServerPage: setPage,
    rail: { ref: disputeRailRef, reserve: openDisputes.length > 0 },
  });
  /** A aba Concluidos ja e o grupo aberto; a busca tambem o abre. */
  const queueDoneExpanded = tab === "concluidos" || searching;
  /*
   * A FAIXA DE DISPUTAS FALA DAS DISPUTAS FORA DE VISTA (Onda 3, A6). Com a
   * linha "Negociacao · 12:30" na coluna, a faixa repetia a mesma coisa e
   * tomava o lugar de uma linha. Agora ela aparece so com disputa que a coluna
   * nao mostra, e a contagem, o prazo e o clique sao so dessas.
   */
  const unseenDisputes = disputesOutOfSight({
    disputes: openDisputes,
    groups: tabGroups,
    doneExpanded: queueDoneExpanded,
    visibleIds: queue.visibleIds,
  });
  const unseenElsewhere = activeBrandId
    ? unseenDisputes.filter(
        (dispute) => (dispute.brandId ?? MAIN_STORE_ID) !== activeBrandId,
      ).length
    : 0;
  const unseenDeadline =
    unseenDisputes
      .map((dispute) => dispute.expiresAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? null;
  /** Recorte em vigor: o vazio entao diz "nenhum encontrado", nao "nenhum aguardando". */
  const filtered =
    Boolean(chip) ||
    deferredSearch !== "" ||
    filters.status !== "ALL" ||
    filters.origin !== "ALL" ||
    filters.tableId !== "ALL" ||
    filters.lateOnly ||
    filters.period !== "today";
  const seenSignatureRef = useRef<{ layout: string; signature: string } | null>(
    null,
  );
  useEffect(() => {
    if (!listSettled) return;
    const seen = seenSignatureRef.current;
    seenSignatureRef.current = {
      layout: listLayoutKey,
      signature: listSignature,
    };
    if (!seen || seen.layout !== listLayoutKey) return;
    if (seen.signature === listSignature) return;
    void queryClient.invalidateQueries({ queryKey: ["orders", "summary"] });
  }, [listLayoutKey, listSettled, listSignature, queryClient]);
  // A consulta propria do rascunho tambem e autoridade de "Precisa de voce":
  // se ela falha, a tela nao pode se dizer completa. Desligada, nao conta.
  const ordersSignals = [
    listQuery,
    summaryQuery,
    ...(decideEnabled ? [decideQuery] : []),
    ...(attentionEnabled ? [attentionQuery] : []),
  ];
  const ordersHasData =
    listQuery.data !== undefined && summaryQuery.data !== undefined;
  const ordersState = deriveRemoteDataState({
    signals: ordersSignals,
    hasData: ordersHasData,
    isEmpty: ordersHasData && total === 0,
    online,
    staleAfterMs: 60_000,
  });
  const detailState = selectedOrderId
    ? deriveRemoteDataState({
        signals: [detailQuery],
        hasData: detailQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const orderAuthorityKnown =
    isRemoteAuthorityKnown(ordersState) &&
    (!selectedOrderId || isRemoteAuthorityKnown(detailState));
  const ordersUpdatedAt = oldestRemoteUpdate(ordersSignals);

  useEffect(() => {
    onRemoteStateChange?.(ordersState, ordersUpdatedAt);
  }, [ordersState, ordersUpdatedAt, onRemoteStateChange]);

  // Uma previa por vez: `documents.print.css` isola UMA `.print-area` por
  // impressao. Duas abertas juntas sairiam sobrepostas no mesmo papel.
  const printJob = printQueue[0] ?? null;

  /*
   * NADA E SELECIONADO SOZINHO — nem ao carregar, nem ao trocar de filtro, nem
   * quando o pedido selecionado sai da pagina.
   *
   * A selecao automatica em `orders[0]` abria um pedido que ninguem pediu e,
   * pior, TROCAVA de pedido sob as maos do operador a cada refetch que mudasse
   * a primeira linha — zerando o formulario de recusa ou de cancelamento que
   * ele estava preenchendo. A selecao agora e sempre um ato do operador, e ela
   * SOBREVIVE ao pedido sair da pagina, porque o detalhe carrega por id.
   */

  /*
   * O relogio de 1 s so existe onde ha prazo correndo.
   *
   * A tela inteira batia de 30 em 30 s: o cronometro de aceite do iFood (8 min)
   * andava aos saltos de meio minuto, e um prazo de disputa podia vencer sem o
   * numero nunca ter mudado na tela. Fora dos prazos, 30 s continua sendo a
   * cadencia certa — "ha 12 min" nao precisa de segundos.
   *
   * O "pronto ha 02:15" tambem mostra segundos (prototipo aprovado): com um
   * pedido PRONTO na fila o relogio bate por segundo, senao o mm:ss andava
   * de 30 em 30 s (passe de acabamento, A10).
   */
  const hasRunningDeadline = useMemo(() => {
    if (nearestDisputeDeadline) return true;
    if ((awaitingQuery.data?.summary.total ?? 0) > 0) return true;
    // O pedido aberto sobrevive a sair da pagina (busca, filtro): o "pronto
    // ha" dele tambem anda por segundo (R8).
    if (detailQuery.data?.status === "READY") return true;
    return orders.some(
      (order) =>
        (isMarketplaceOrigin(order.origin) && order.status === "DRAFT") ||
        order.status === "READY",
    );
  }, [awaitingQuery.data, detailQuery.data, nearestDisputeDeadline, orders]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setNow(Date.now()),
      hasRunningDeadline ? 1_000 : 30_000,
    );
    return () => window.clearInterval(timer);
  }, [hasRunningDeadline, setNow]);

  /*
   * Impressao automatica da comanda do pedido de canal.
   *
   * A fonte e uma pagina cursor limitada; as metricas vem de /orders/summary.
   * Ela nao depende dos filtros visiveis, assim um pedido aceito
   * aqui, aceito por outro operador ou aceito sozinho pelo aceite automatico
   * do servidor chega pelo mesmo caminho, e o realtime invalida a chave em
   * todo `order.*`. Usar a lista da esquerda seria pior: ela e paginada e
   * filtrada, e o pedido novo pode nascer fora da pagina que esta na tela.
   */
  useEffect(() => {
    const recent = autoPrintQuery.data;
    if (!recent || !autoPrint || nativeCentral) return;

    const nowTs = Date.now();
    // O rastro do APARELHO e relido a cada passada: uma segunda aba do mesmo
    // navegador pode ter impresso este pedido meio segundo atras, e um Set
    // congelado na montagem so descobriria isso no proximo F5 — duas comandas
    // identicas saindo da mesma impressora termica.
    const persistedDone = readAutoPrintDone(nowTs);
    const inMemoryDone = printedRef.current;
    const memoryLegacyAlive =
      inMemoryDone.legacyCutoff !== null &&
      nowTs - inMemoryDone.legacyCutoff <= AUTO_PRINT_MAX_AGE_MS;
    const legacyCutoffs = [
      memoryLegacyAlive ? inMemoryDone.legacyCutoff : null,
      persistedDone.legacyCutoff,
    ].filter((value): value is number => value !== null);
    const doneState: AutoPrintDoneState = {
      tickets: pruneAutoPrintDone(
        new Map([...inMemoryDone.tickets, ...persistedDone.tickets]),
        nowTs,
      ),
      legacyOrders: new Set([
        ...(memoryLegacyAlive ? inMemoryDone.legacyOrders : []),
        ...persistedDone.legacyOrders,
      ]),
      legacyCutoff:
        legacyCutoffs.length > 0 ? Math.max(...legacyCutoffs) : null,
    };
    printedRef.current = doneState;
    const claims = pruneAutoPrintClaims(
      new Map([...claimsRef.current, ...readAutoPrintClaims()]),
      nowTs,
    );
    // A fila desta aba renova a propria reserva: enquanto a previa estiver
    // aberta aqui, nenhuma outra aba imprime o mesmo pedido — e se ESTA aba
    // morrer, a reserva vence e a comanda volta para a fila de alguem.
    for (const job of printQueue) {
      claims.set(job.ticketId, nowTs + AUTO_PRINT_CLAIM_TTL_MS);
    }

    const fresh = planChannelAutoPrint({
      candidates: withoutCentralTaken(recent, autoPrintQuery.dataUpdatedAt),
      now: nowTs,
      watchingSince,
      done: new Set(doneState.tickets.keys()),
      claims,
      legacyDoneOrders: doneState.legacyOrders,
      legacyCutoff: doneState.legacyCutoff,
      canPrintKitchen,
      canPrintBar,
    });
    for (const job of fresh) {
      claims.set(job.ticketId, nowTs + AUTO_PRINT_CLAIM_TTL_MS);
    }
    claimsRef.current = claims;
    if (fresh.length > 0 || printQueue.length > 0) {
      writeAutoPrintClaims(claims);
    }
    if (fresh.length > 0) setPrintQueue((queue) => [...queue, ...fresh]);
  }, [
    autoPrint,
    nativeCentral,
    canPrintBar,
    canPrintKitchen,
    autoPrintQuery.data,
    autoPrintQuery.dataUpdatedAt,
    // O relogio de 30s tambem e o batimento das reservas: sem ele, a comanda
    // perdida num F5 so voltaria a fila quando chegasse dado novo.
    now,
    printQueue,
    watchingSince,
  ]);

  useEffect(() => {
    setPage(1);
  }, [
    filters.status,
    filters.origin,
    filters.tableId,
    filters.period,
    filters.lateOnly,
    filters.sort,
    deferredSearch,
  ]);

  /**
   * O pedido criado pousa na lista com o selo NOVO por 120 s: no fechar do
   * modal ou, com a tela "Pedido criado" da Comanda viva, na hora (`onCreated`).
   */
  function landNovo(outcome: { orderId: string; tone: string; feedback: string }) {
    setLanding({ orderId: outcome.orderId, tone: outcome.tone === "warn" ? "warn" : "ok", text: outcome.feedback });
    const until = Date.now() + 120_000;
    setNewUntil((current) => new Map(current).set(outcome.orderId, until));
    // Visto: a proxima leitura nao o marca de novo (um selo so).
    seenOrderIdsRef.current?.add(outcome.orderId);
    void refresh();
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      onRefreshOperation(),
    ]);
  }

  /**
   * A FAIXA DO ERRO, PRESA AO PEDIDO. Nunca um cartao que some sozinho.
   */
  function failOn(orderId: string, text: string) {
    setActionError({ orderId, text });
    return false;
  }

  const authorityRequired = () =>
    t("remoteData.authorityRequired", {
      defaultValue: "Atualize os dados antes de alterar este pedido.",
    });

  async function acceptChannelOrder() {
    if (!canReviewRef.current) return false;
    if (!token || !selectedOrderId) return false;
    if (!orderAuthorityKnown) {
      return failOn(selectedOrderId, authorityRequired());
    }
    setReviewing(true);
    setActionError(null);
    try {
      await api.acceptChannelOrder(token, selectedOrderId);
      await refresh();
      // Sem anuncio: o pedido SAI de "Decidir agora" e a linha troca de
      // grupo na propria lista. Essa e a confirmacao, e ela nao expira.
      return true;
    } catch (error) {
      return failOn(selectedOrderId, getOrderErrorMessage(t, error));
    } finally {
      setReviewing(false);
    }
  }

  async function rejectChannelOrder(reason: string, cancellationCode?: string) {
    if (!canCancelRef.current) return false;
    if (!token || !selectedOrderId) return false;
    if (!orderAuthorityKnown) {
      return failOn(selectedOrderId, authorityRequired());
    }
    setReviewing(true);
    setActionError(null);
    try {
      await api.rejectChannelOrder(token, selectedOrderId, {
        reason,
        cancellationCode,
      });
      await refresh();
      // O pedido recusado vira CANCELADO e desce para "Concluidos hoje".
      return true;
    } catch (error) {
      return failOn(selectedOrderId, getOrderErrorMessage(t, error));
    } finally {
      setReviewing(false);
    }
  }

  // Pedido do iFood JA ACEITO: cancela pelo PARCEIRO, nunca por `cancelOrder`
  // (aquele cancela so aqui e o backend recusa com 409 para pedido do iFood).
  // O desfecho no iFood e ASSINCRONO e chega como evento CANCELLED ou
  // CANCELLATION_REQUEST_FAILED no polling — quem conta isso ao operador e o
  // selo do cancelamento no proprio cartao (`ChannelCancellationChip`), que
  // fica ali ate o parceiro responder. Um aviso de 6 s diria "solicitado" e
  // sumiria antes da resposta.
  async function cancelChannelOrder(reason: string, cancellationCode: string) {
    if (!canCancelRef.current) return false;
    if (!token || !selectedOrderId) return false;
    if (!orderAuthorityKnown) {
      return failOn(selectedOrderId, authorityRequired());
    }
    setCancelling(true);
    setActionError(null);
    try {
      await api.cancelChannelOrder(token, selectedOrderId, {
        reason,
        cancellationCode,
      });
      await refresh();
      return true;
    } catch (error) {
      return failOn(selectedOrderId, getOrderErrorMessage(t, error));
    } finally {
      setCancelling(false);
    }
  }

  async function cancelOrder(reason: string) {
    if (!canCancelRef.current) return false;
    if (!token || !selectedOrderId) return false;
    if (!orderAuthorityKnown) {
      return failOn(selectedOrderId, authorityRequired());
    }

    setCancelling(true);
    setActionError(null);

    try {
      // O pedido sem mesa ja enviado nasce "em preparo", e o cancelamento
      // comum so vale antes do preparo: esse cai pela rota que avisa cada
      // praca (comanda CANCELADO na impressora) e derruba conta e corrida.
      const current = detailQuery.data as Order | undefined;
      if (current?.id === selectedOrderId && orderIsEditable(current)) {
        // Sob demanda: o cliente da edicao nao viaja com a abertura de Pedidos.
        const { orderAmendApi } = await import("../../lib/order-amend-client");
        await orderAmendApi.void(token, selectedOrderId, { reason });
      } else {
        await api.cancelOrder(token, selectedOrderId, { reason });
      }
      await refresh();
      // O cartao passa a dizer "Cancelado" e o pedido desce para o grupo
      // recolhido: o estado mudou, e nao ha o que anunciar por cima.
      return true;
    } catch (error) {
      return failOn(selectedOrderId, getOrderErrorMessage(t, error));
    } finally {
      setCancelling(false);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--orders orders-access-state">
        <strong>{t("orders.center.restricted")}</strong>
        <span>{t("orders.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section
      ref={workbenchRef}
      className="commerce-v2 commerce-v2--orders orders-center operation-workspace orders-workbench"
    >
      <header className="orders-center-header">
        <OrdersToolbar
          tabs={{
            label: t("orders.tabs.label"),
            active: tab,
            items: (
              [
                ["agora", "orders.storefrontInbox.queueNow"],
                ["agendados", "orders.groups.agendados"],
                ["concluidos", "orders.tabs.concluidos"],
              ] as const
            ).map(([key, label]) => ({
              key,
              label: t(label),
              count: queueCounts[key],
            })),
            /*
             * O QUE PEDE VOCE APARECE DE QUALQUER ABA E DE QUALQUER PAGINA.
             * As fontes nao dependem da pagina: a fila de aceite, as
             * disputas e o atraso do agregado do periodo.
             */
            attention: {
              key: "agora",
              label: t("orders.groups.decidir"),
              count: attentionCount,
            },
            // Outra aba e outro recorte: primeira pagina, do servidor e da coluna.
            onSelect: (key) => {
              setTab(key as QueueTab);
              setPage(1);
            },
          }}
          shortcuts={
            <OrdersMetrics
              summary={summaryQuery.data}
              accept={acceptChip}
              dispute={disputeChip}
              active={chip}
              now={now}
              onToggle={(next) => {
                setChip(next);
                // O recorte mudou no servidor: a pagina 2 do recorte anterior nao
                // existe no novo.
                setPage(1);
                // O atalho mostra o que pede acao: isso mora na aba Agora.
                if (next) setTab("agora");
              }}
            />
          }
          actionFilter={
            chip
              ? {
                  label: t(
                    {
                      accept: "orders.chips.accept",
                      dispute: "orders.chips.dispute",
                      ready: "orders.chips.readyToGo",
                      late: "orders.chips.lateOrders",
                    }[chip],
                  ),
                  onClear: () => {
                    setChip(null);
                    setPage(1);
                  },
                }
              : null
          }
          actions={
            <>
              {/* A pausa da loja online subiu da faixa dos pedidos do link
                  para a linha de acoes: e o estado da LOJA, nao de uma fila. */}
              {storefrontInbox && (
                <StoreStatusPill
                  token={token}
                  canReview={storefrontInbox.canReview}
                />
              )}
              {canCreate && held.count > 0 && (
                <button
                  className="orders-new-delivery orders-resume-held"
                  aria-haspopup="menu"
                  aria-expanded={Boolean(heldAnchor)}
                  onPointerEnter={prefetchNovoPedido}
                  onClick={(event) =>
                    setHeldAnchor(heldAnchor ? null : event.currentTarget)
                  }
                >
                  {t("orders.center.resumeHeld", { count: held.count })}
                </button>
              )}
              {canCreate && held.discarded && (
                <button
                  className="orders-new-delivery orders-resume-held"
                  onClick={() => held.undo()}
                >
                  {t("orders.center.undoDiscard")}
                </button>
              )}
              {/* Criar pedido nao depende da lista do host: o modal tem os
                  proprios estados (cardapio com Tentar de novo, envio com
                  chave fixa). Igual a Tela de Tudo e a tecla N (47/64). */}
              {canCreate && (
                <button
                  className="orders-new-delivery"
                  disabled={!owner}
                  aria-describedby={owner ? undefined : "orders-new-nobranch"}
                  onPointerEnter={prefetchNovoPedido}
                  onFocus={prefetchNovoPedido}
                  onClick={() => setNovoPedido({ resumeKey: null })}
                >
                  <Plus size={16} /> {t("orders.center.newOrder")}
                </button>
              )}
              {canCreate && !owner ? (
                <span className="orders-new-nobranch" id="orders-new-nobranch" role="status">
                  {t("orders.center.noBranch")}
                </span>
              ) : null}
            </>
          }
          tools={
            <OrdersDisclosure
              className="orders-tools"
              icon={<MoreHorizontal size={19} aria-hidden="true" />}
              label={t("orders.workbench.tools")}
            >
              {/* Interruptor DO APARELHO: quem imprime e o navegador ligado na
            impressora. Uma chave de filial faria o notebook do dono abrir
            dialogo de impressao a cada pedido do iFood. */}
              {canAutoPrint && (
                <label
                  className="orders-autoprint"
                  title={t("orders.center.autoPrint.hint")}
                >
                  <input
                    type="checkbox"
                    checked={autoPrint}
                    aria-describedby="orders-autoprint-hint"
                    onChange={(event) => {
                      const next = event.target.checked;
                      setAutoPrint(next);
                      writeAutoPrintEnabled(next);
                      // Ligar o interruptor recomeca a contagem: o backlog do
                      // turno nao pode virar papel so porque alguem ligou agora.
                      if (next) {
                        const from = Date.now();
                        setWatchingSince(from);
                        writeAutoPrintSince(from);
                      }
                      // Sem aviso: o proprio interruptor E o estado, e ele fica
                      // na tela. Um cartao dizendo "impressao ligada" ao lado de
                      // uma caixa marcada e barulho.
                    }}
                  />
                  <Printer size={14} aria-hidden="true" />
                  <span>{t("orders.center.autoPrint.label")}</span>
                  {/* O aviso "so neste aparelho" nao cabe no cabecalho, mas
                precisa existir para quem le a tela por leitor de tela — o
                `title` sozinho nao e anunciado de forma confiavel. */}
                  <span className="sr-only" id="orders-autoprint-hint">
                    {t("orders.center.autoPrint.hint")}
                  </span>
                </label>
              )}
              <span
                className={
                  realtimeActive ? "orders-live is-active" : "orders-live"
                }
              >
                <i />
                {realtimeActive
                  ? t("orders.center.liveOn")
                  : t("orders.center.liveOff")}
              </span>
            </OrdersDisclosure>
          }
          filters={filters}
          tables={tables}
          refreshing={listQuery.isFetching}
          originCounts={originCounts}
          marketplaceGrouped={marketplaceGrouped}
          onChange={(next) =>
            setFilters((current) => ({ ...current, ...next }))
          }
          onRefresh={() => void refresh()}
        />
      </header>
      <DialogPresence>{editingOrder && token && canEdit && (
        <Suspense fallback={null}>
          <EditOrderModal
            token={token}
            order={editingOrder}
            onClose={(changed) => {
              setEditingOrder(null);
              if (changed) {
                void refresh();
                void detailQuery.refetch();
              }
            }}
          />
        </Suspense>
      )}</DialogPresence>

      {heldAnchor && owner && canCreate ? (
        <Suspense fallback={null}>
          <HeldDraftsPopover
            owner={owner}
            anchor={heldAnchor}
            onClose={() => setHeldAnchor(null)}
            onResume={(resumeKey) => {
              setHeldAnchor(null);
              setNovoPedido({ resumeKey });
            }}
          />
        </Suspense>
      ) : null}

      <Suspense fallback={null}>
      <DialogPresence>{novoPedido && token && canCreate && owner && (
        <NovoPedidoModal
          token={token}
          owner={owner}
          accessContext={accessContext}
          resumeKey={novoPedido.resumeKey}
          /*
           * Sem anuncio de sucesso: o pedido criado ENTRA na lista com o selo
           * NOVO por 120 s. E a mesma prova, no lugar certo — e ela leva o
           * olho do operador ate o pedido, que um cartao no canto nao faz. O
           * selo vem do `outcome.orderId`, nao de "id que a lista nunca viu":
           * a mesa pode lancar sobre o rascunho que ja estava na sessao (M2-6).
           */
          onClose={(outcome) => {
            setNovoPedido(null);
            // Posto em espera: o foco vai para o "Retomar (N)", que acabou de
            // ganhar o rascunho (sem conteudo, ele volta ao "Novo pedido").
            if (outcome.kind === "held") {
              requestAnimationFrame(() =>
                document.querySelector<HTMLElement>(".orders-resume-held")?.focus({ preventScroll: true }),
              );
            }
            if (outcome.kind === "created") landNovo(outcome);
          }}
          onCreated={landNovo}
        />
      )}</DialogPresence>
      </Suspense>

      <div className="orders-workspace">
        {/* A FILA: as faixas dela no alto e, embaixo, a fronteira de pedidos
            envolvendo SO a lista. Com a fronteira em erro, o detalhe e a
            linha de impressao continuam de pe. */}
        <div className="orders-list-panel">
          {brandLens.activeBrand && (awaitingElsewhere > 0 || otherBrandOrders > 0) ? (
            <p className={`orders-brand-strip${awaitingElsewhere > 0 ? " is-urgent" : ""}`}>
              <span>
                {awaitingElsewhere > 0
                  ? t("shell.brand.awaitingElsewhere", {
                      name: brandLens.activeBrand.name,
                      count: awaitingElsewhere,
                    })
                  : t("shell.brand.ordersElsewhere", {
                      name: brandLens.activeBrand.name,
                      count: otherBrandOrders,
                    })}
              </span>
              <button type="button" onClick={() => brandLens.selectBrand(null)}>
                {t("shell.brand.seeAll")}
              </button>
            </p>
          ) : null}
          {unseenDisputes.length > 0 && (
            <div className="orders-priority-rail" ref={disputeRailRef}>
              {/* Badge de disputa: cor do iFood de proposito — e uma pendencia DO
                  parceiro, com prazo do parceiro. So aparece com disputa FORA
                  DE VISTA (outra marca, pagina, filtro, aba ou a busca), e fala
                  so delas. Clicar abre, entre elas, a do prazo mais curto. */}
              {unseenDisputes.length > 0 && (
                <button
                  className="orders-dispute-badge"
                  onClick={() => {
                    /*
                     * Abre a disputa do PRAZO QUE O SELO EXIBE, nao a primeira que
                     * a API devolveu. As duas raramente sao a mesma: o selo mostra
                     * o vencimento mais curto, e clicar nele abria outro pedido —
                     * o operador corria para salvar a disputa errada.
                     */
                    const target = disputeToOpen(unseenDisputes);
                    if (target) {
                      setSelectedOrderId(target);
                      // Com a linha nesta coluna (mesma aba e filtro, outra
                      // pagina), a coluna vai ate ela: a linha selecionada
                      // fica a vista. Fora da lista, so o detalhe abre.
                      queue.revealRow(target);
                    }
                  }}
                >
                  <Handshake size={14} />
                  {t("orders.center.disputes", { count: unseenDisputes.length })}
                  {unseenElsewhere > 0 ? (
                    <small>
                      {t("shell.brand.disputesElsewhere", {
                        count: unseenElsewhere,
                      })}
                    </small>
                  ) : null}
                  {unseenDeadline && (
                    <span>
                      {t("orders.center.disputeDeadline", {
                        time: formatOrderTime(unseenDeadline),
                      })}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}

          {/*
           * OS PEDIDOS DO LINK NAO LIDOS NAO VIRAM "NADA ESPERANDO" (P0-08,
           * agora na fila). A caixa "Pedidos do link" saiu da tela: o ticket
           * e linha da fila. Quando a leitura dele falha, a fila nao pode
           * parecer completa -- o numero das abas some (orders-queue-tickets)
           * e esta faixa diz o que falta, com a hora da ultima lista boa e o
           * caminho de volta. Com o dado velho, a mesma faixa diz que e
           * passado. Sem permissao nao ha leitura, e nada aparece.
           */}
          {ticketsFailedHard || ticketsDegraded ? (
            <p className="orders-brand-strip is-urgent" role="alert">
              <span>
                {ticketsFailedHard
                  ? t("orders.storefrontInbox.loadFailed")
                  : t("orders.storefrontInbox.staleWarn")}
                {ticketsLastSync > 0
                  ? ` ${t("orders.storefrontInbox.lastSync", {
                      timestamp: formatOrderTime(
                        new Date(ticketsLastSync).toISOString(),
                      ),
                    })}`
                  : null}
              </span>
              <button
                type="button"
                disabled={ticketsRead.fetching}
                onClick={() => ticketsRead.refetch()}
              >
                {t("orders.storefrontInbox.retry")}
              </button>
            </p>
          ) : null}
          <RemoteDataBoundary
            state={ordersState}
            updatedAt={ordersUpdatedAt}
            surface="orders"
            onRetry={() =>
              Promise.all([listQuery.refetch(), summaryQuery.refetch()])
            }
          >
            <div className="orders-queue" ref={queue.bodyRef}>
              <OrdersList
                groups={tabGroups}
                selectedOrderId={selectedOrderId}
                selectedTicketId={selectedTicketId}
                ticketFailures={ticketFailures}
                now={now}
                loading={listQuery.isLoading}
                scheduledByOrderId={scheduledByOrderId}
                newOrderIds={newOrderIds}
                landing={landing}
                disputeDeadlineByOrderId={disputeDeadlineByOrderId}
                visibleIds={queue.visibleIds}
                /*
                 * O VAZIO SO AFIRMA COM PROVA: a contagem exata igual a zero.
                 * Sem ela (o recorte nao esta todo em maos) nao ha frase, e o
                 * paginador continua levando ao resto.
                 */
                empty={
                  queueCount !== 0
                    ? null
                    : filtered
                      ? undefined
                      : {
                          title: t(QUEUE_EMPTY[tab][0]),
                          body: t(QUEUE_EMPTY[tab][1]),
                        }
                }
                /* A aba Concluidos ja e o grupo aberto: sem "Recolher". */
                doneExpanded={queueDoneExpanded}
                layoutKey={`${listLayoutKey}|${searching ? "*" : tab}|${queue.page}`}
                settled={listSettled}
                onSelect={selectOrder}
                onSelectTicket={selectTicket}
              />

              {/* "Pagina X de Y · N pedidos": as paginas sao as da coluna, o N
                  e o total da aba. As setas encadeiam com as paginas do
                  servidor, entao nenhum pedido do recorte fica sem caminho. */}
              {queue.showPager && (
                <div className="orders-pagination">
                  {/* A troca de pagina e anunciada; o N so quando e exato
                      (o da aba, ou o total do recorte que as setas andam). */}
                  <span className="orders-pagination-label" aria-live="polite">
                    {t("orders.center.pageOf", {
                      page: queue.page + 1,
                      total: queue.pages,
                    })}
                    {pagerCount !== null
                      ? ` · ${t("orders.center.ordersCount", { count: pagerCount })}`
                      : null}
                  </span>
                  <button
                    type="button"
                    aria-label={t("orders.center.previous")}
                    disabled={!queue.canPrev}
                    onClick={queue.prev}
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("orders.center.next")}
                    disabled={!queue.canNext}
                    onClick={queue.next}
                  >
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </RemoteDataBoundary>
        </div>
        {/* A LINHA DE IMPRESSAO, fora das duas fronteiras: o vigia bate
            enquanto esta montado, e uma fronteira em erro o desmontaria. */}
        <div className="orders-print-line">
          {/* O interruptor acima diz o que ESTE aparelho faz; o selo diz o que
              a FILIAL tem. Sem ele, a queda da aba que imprime e invisivel:
              o pedido entra, a comanda nao sai e nenhuma tela muda. */}
          {canAutoPrint && token && (
            <PrintFeedWatchBadge
              token={token}
              watching={autoPrint && !nativeCentral}
              watchingSinceMs={watchingSince}
            />
          )}
          {/* A previa que abre sozinha precisa se explicar: sem esta faixa o
              operador so ve um dialogo de impressao surgir do nada. A fila anda
              quando a previa fecha — uma comanda por vez. */}
          {printJob && (
            <div className="orders-autoprint-job" role="status">
              <Printer size={14} aria-hidden="true" />
              <span>
                {t("orders.center.autoPrint.printing", {
                  count: printQueue.length,
                })}
              </span>
              <PrintButton
                key={printJob.ticketId}
                load={(printToken) =>
                  printJob.isBar
                    ? api.documents.barTicket(printToken, printJob.ticketId)
                    : api.documents.kitchenTicket(printToken, printJob.ticketId)
                }
                escposPath={
                  printJob.isBar
                    ? `bar-ticket/${printJob.ticketId}`
                    : `kitchen-ticket/${printJob.ticketId}`
                }
                reference={{
                  type: printJob.isBar ? "bar-ticket" : "kitchen-ticket",
                  id: printJob.ticketId,
                }}
                permission={
                  printJob.isBar ? "document.print_bar" : "document.print_kitchen"
                }
                autoOpen
                onClosed={({ impresso }) => {
                  const remaining = printQueue.slice(1);
                  // Carimbo DEPOIS da previa, nunca no enfileiramento: o carimbo
                  // antecipado era persistido no mesmo instante em que o trabalho
                  // so entrava na fila, entao um F5 (ou uma previa que ninguem
                  // fechou) descartava em silencio comandas que nunca sairam.
                  //
                  // E CARIMBO SO COM PAPEL. Ate 09/08/2026 este bloco rodava em
                  // QUALQUER fechamento — Esc, X ou clique no fundo. Fechar a
                  // previa sem imprimir gravava `done`, que e permanente, e o
                  // planejador nunca mais oferecia aquele pedido NESTE aparelho:
                  // comanda de delivery perdida em silencio, com o relogio de SLA
                  // do parceiro correndo. O proprio cabecalho de
                  // `channel-auto-print.js` descreve esse modo de falha como o que
                  // a separacao done/claims existe para impedir — o consumidor e
                  // que nao honrava a distincao.
                  //
                  // Quando NAO imprimiu, nao gravamos nada: nem `done`, nem a
                  // baixa do `claim`. O claim tem validade de 2 minutos
                  // (AUTO_PRINT_CLAIM_TTL_MS), entao o pedido volta a fila sozinho
                  // dentro da janela de 15 minutos — que e exatamente o caminho de
                  // recuperacao que aquele modulo desenhou.
                  if (
                    podeCarimbarImpressao({
                      impresso,
                      aindaNaFila: remaining.some(
                        (next) => next.ticketId === printJob.ticketId,
                      ),
                    })
                  ) {
                    printedRef.current.tickets.set(printJob.ticketId, Date.now());
                    writeAutoPrintDone(printedRef.current);
                    claimsRef.current.delete(printJob.ticketId);
                    writeAutoPrintClaims(claimsRef.current);
                  }
                  setPrintQueue(remaining);
                }}
                label={t("orders.center.autoPrint.open")}
                variant="chip"
              />
            </div>
          )}
        </div>
        <div className="orders-detail-column">
          {/*
           * O TICKET ABERTO: comanda e acao proprias, nunca um pedido falso.
           * Aceito, ele vira pedido e a coluna passa a mostrar o pedido novo
           * (com o aviso da praca, quando o servidor mandou um, no proprio
           * pedido). Recusado ou decidido em outra tela, ele sai da fila e a
           * coluna volta ao vazio.
           */}
          {selectedTicket ? (
            <Suspense fallback={null}>
              <StorefrontTicketSheet
                key={selectedTicket.ticket.id}
                token={token}
                ticket={selectedTicket.ticket}
                scheduled={selectedTicket.scheduled}
                canReview={canReviewTickets}
                storeSlug={storefrontInbox?.storeSlug ?? null}
                now={now}
                onClose={() => setSelection(null)}
                failure={ticketFailures.get(selectedTicket.ticket.id) ?? null}
                onFailure={(text) =>
                  setTicketFailure(selectedTicket.ticket.id, text)
                }
                onAccepted={({ result, ticket: accepted }) => {
                  setTicketFailure(accepted.id, null);
                  if (result.stationNotice) {
                    setLanding({
                      orderId: result.orderId,
                      tone: "warn",
                      text: result.stationNotice,
                    });
                  }
                  // So segue para o pedido novo quem ainda esta no ticket.
                  const current = selectionRef.current;
                  if (current?.kind === "ticket" && current.id === accepted.id) {
                    setSelectedOrderId(result.orderId);
                  }
                }}
              />
            </Suspense>
          ) : (
          <RemoteDataBoundary
            state={detailState}
            updatedAt={detailQuery.dataUpdatedAt}
            surface="order-detail"
            onRetry={selectedOrderId ? () => detailQuery.refetch() : undefined}
          >
            <OrderDetailPanel
              token={token}
              now={now}
              order={(detailQuery.data as Order | undefined) ?? null}
              loading={detailQuery.isLoading}
              canCancel={canCancel && orderAuthorityKnown}
              cancelling={cancelling}
              canReview={canReview && orderAuthorityKnown}
              canSignalReady={canSignalReady && orderAuthorityKnown}
              canConfirmDelivery={canConfirmDelivery && orderAuthorityKnown}
              canDispatch={canDispatch && orderAuthorityKnown}
              remoteAuthorityKnown={orderAuthorityKnown}
              reviewing={reviewing}
              /*
               * O ERRO MORA NO PEDIDO QUE O PRODUZIU. Comparar o id evita o
               * pior caso: o operador troca de pedido e leva consigo a faixa
               * vermelha de outro, que passaria a acusar quem nao errou.
               */
              actionError={
                actionError && actionError.orderId === selectedOrderId
                  ? actionError.text
                  : null
              }
              landing={landing && landing.orderId === selectedOrderId ? landing : null}
              onDismissActionError={() => setActionError(null)}
              onAccept={acceptChannelOrder}
              onReject={rejectChannelOrder}
              onCancel={cancelOrder}
              canEdit={canEdit && orderAuthorityKnown}
              onEdit={(order) => setEditingOrder(order)}
              onCancelChannel={cancelChannelOrder}
              onOpenTable={onOpenTable}
              onGoToKitchen={onGoToKitchen}
              onGoToBar={onGoToBar}
              onGoToDelivery={onGoToDelivery}
              onGoToBilling={onGoToBilling}
              onOpenBill={can("bill.payment.register") && can("bill.view") ? onOpenBill : undefined}
              onClose={() => {
                setSelectedOrderId(null);
              }}
            />
          </RemoteDataBoundary>
          )}
        </div>
      </div>
      {/*
       * AQUI NAO HA MAIS CARTAO FLUTUANTE.
       *
       * Havia um `.orders-message` `position: fixed` alimentado por dez
       * chamadas (aceite, recusa, cancelamento no parceiro, cancelamento
       * local, criacao, interruptor de impressao...), que sumia sozinho em
       * 6 s. O dono reprovou a pilha de cartoes por escrito: "nao pode poluir
       * a tela assim". O sucesso agora e o proprio pedido mudando de estado —
       * troca de grupo, selo de cancelamento, selo NOVO — e o erro e uma
       * faixa DENTRO do pedido que o produziu, que fica ate ser tratada.
       */}
    </section>
  );
}
