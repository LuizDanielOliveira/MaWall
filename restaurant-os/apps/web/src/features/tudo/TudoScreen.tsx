import "./tudo-locale";
import "./tudo.css";
import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { channelOrdersQueryPolicy } from "../../lib/effective-feature-flags";
import { DialogPresence } from "../../ui/dialog-presence";
import { deriveRemoteDataState, oldestRemoteUpdate, type RemoteDataState } from "../../lib/remote-data-state";
import {
  sectionAllowsAction,
  sectionAllowsQuery,
  type SectionAccessContext,
} from "../../lib/section-access";
import type { DashboardSection } from "../../lib/dashboard-route";
import { useAuth } from "../../auth/use-auth";
import { useRealtimeConnection } from "../../realtime/use-realtime";
import { RemoteDataBoundary } from "../../components/remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../../components/remote-data/use-online-status";
import { TUDO_ORDERS_LIMIT, ordersWindowStart, useMinuteClock } from "./use-tudo-data";
import { useTudoActions, type BatchResult } from "./use-tudo-actions";
import {
  buildBoard,
  buildCourierPanel,
  cardMatches,
  counterOwes,
  courierChoices,
  selectionActions,
  type TudoCard,
  ticketLane,
} from "./tudo-model";
import { useFitViewport, useTudoFlip } from "./tudo-view";
import { TudoCardView, TudoColumn, type CardAbilities, type CardHandlers, type ColumnId } from "./TudoBoard";
import { TudoCouriers, TudoTables, type CourierAbilities, type CourierHandlers } from "./TudoSide";
import { TudoSelectionBar, TudoTop } from "./TudoTop";
import {
  TudoDetailSheet,
  TudoHandOffSheet,
  TudoListSheet,
  TudoResultSheet,
} from "./TudoSheet";
import {
  TudoCollectSheet,
  TudoDispatchSheet,
  TudoRemoveSheet,
  TudoSettleSheet,
  TudoSwapSheet,
} from "./TudoDeliverySheets";
import { TudoCancelSheet } from "./TudoCancelSheet";
import {
  HeldDraftsPopover,
  NovoPedidoModal,
  prefetchNovoPedido,
  useDraftOwner,
  useHeldDrafts,
} from "../novo-pedido/novo-pedido-door";
import { useLandingSeen } from "../../lib/use-landing-seen";

/*
 * TELA DE TUDO (07/11/2026, prototipo "Limpo" aprovado pelo dono).
 *
 * Uma tela so para a operacao inteira: os pedidos novos (iFood e link), a
 * cozinha, os prontos, os motoboys e as mesas -- e as acoes de cada um sem
 * trocar de tela: aceitar, recusar, despachar com troco, trocar o motoboy
 * (na fila e na rua), tirar o pedido dele, dar entregue, recolher, cancelar
 * por canal e agir em varios de uma vez.
 *
 * A tela cabe inteira (sem rolagem): coluna que enche esconde o resto e diz
 * "+ N pedidos · ver todos". As decisoes moram em `tudo-model.ts` (puro e
 * testado); as chamadas em `use-tudo-actions.ts`; os dados (cada
 * fonte uma `useQuery`, para o contrato de cadencia enxergar) ficam aqui.
 */

export type TudoAccess = {
  orders: boolean;
  channelAwaiting: boolean;
  storefrontInbox: boolean;
  storefrontPause: boolean;
  delivery: boolean;
  tables: boolean;
  cash: boolean;
  create: boolean;
  cancel: boolean;
  acceptChannel: boolean;
  reviewLink: boolean;
  notifyReady: boolean;
  kitchenReady: boolean;
  barReady: boolean;
  pause: boolean;
  assign: boolean;
  dispatch: boolean;
  deliver: boolean;
  collect: boolean;
  /** Registrar pagamento em Contas (o "Receber" do balcao e da retirada). */
  receive: boolean;
};

type SheetState =
  | { kind: "detail"; key: string }
  | { kind: "list"; column: ColumnId }
  | { kind: "dispatch"; deliveryIds: string[]; courierId: string | null }
  | { kind: "swap"; deliveryIds: string[] }
  | { kind: "remove"; deliveryIds: string[] }
  | { kind: "settle"; deliveryId: string }
  | { kind: "cancel"; keys: string[] }
  | { kind: "collect"; courierId: string }
  | { kind: "handOff"; key: string }
  | { kind: "couriers" }
  | { kind: "result"; title: string; result: BatchResult };

type MobileTab = "novos" | "prep" | "ready" | "side";

/**
 * O que esta pessoa pode ver e fazer aqui: as MESMAS decisoes das telas donas
 * de cada coisa (manifestos de `lib/section-access.js`). Quem nao despacha em
 * Entregas nao despacha aqui; quem nao cancela em Pedidos nao cancela aqui.
 * A capacidade de entregas (DELIVERY_ENABLED) vem junto com o manifesto de
 * Entregas. Revisar o link segue a regra da campainha (StorefrontAlert): quem
 * ve a caixa de entrada decide.
 */
function tudoAccess(context: SectionAccessContext): TudoAccess {
  const can = (section: DashboardSection, action: string) =>
    sectionAllowsAction(section, action, context);
  const sees = (section: DashboardSection, query: string) =>
    sectionAllowsQuery(section, query, context);
  const inbox = sees("orders", "storefront-inbox");
  return {
    orders: sees("tudo", "orders"),
    channelAwaiting: sees("orders", "orders"),
    storefrontInbox: inbox,
    storefrontPause: can("orders", "storefront-pause"),
    delivery: sees("delivery", "delivery-overview"),
    tables: sees("tables", "tables"),
    cash: sees("cash", "cash-current"),
    create: can("orders", "order-create"),
    cancel: can("orders", "order-cancel"),
    acceptChannel: can("orders", "order-send"),
    reviewLink: inbox,
    notifyReady: can("orders", "order-notify"),
    kitchenReady: can("kitchen", "kitchen-ready") || can("tables", "deliver-kitchen"),
    barReady: can("bar", "bar-ready") || can("tables", "deliver-bar"),
    pause: can("orders", "storefront-pause"),
    assign: can("delivery", "delivery-assign"),
    dispatch: can("delivery", "delivery-dispatch"),
    deliver: can("delivery", "delivery-confirm"),
    collect: can("delivery", "delivery-confirm") && can("delivery", "delivery-return"),
    receive: can("billing", "bill-payment"),
  };
}

/** Retaguarda do tempo real: com socket vivo 30 s; sem ele, 5 s (pedidos). */
const LIVE_POLL_MS = 30_000;
const FAST_POLL_MS = 5_000;
const DELIVERY_FALLBACK_MS = 10_000;
const STALE_AFTER_MS = 60_000;
const SLOW_POLL_MS = 45_000;

/*
 * A MESMA chave de `openingHoursKey` (components/settings/storefront-hours-state),
 * escrita aqui: importar aquele modulo so pela chave tirava-o de dentro de
 * Configuracoes para um pedaco proprio, e cada pedaco novo e uma resposta a
 * mais em toda rota. `lib/tudo-model.test.mjs` reprova se as duas divergirem.
 */
const tudoOpeningHoursKey = (branchId: string | null) =>
  ["storefront-opening-hours", branchId] as const;

export function TudoScreen({
  accessContext,
  onOpenTable,
  onGoTo,
  onOpenBill,
  onRemoteStateChange,
}: {
  accessContext: SectionAccessContext;
  onOpenTable: (tableId: string) => void;
  onGoTo: (section: "orders" | "delivery" | "billing" | "floor") => void;
  /** Abre a conta em Contas, onde o pagamento e registrado (#21). */
  onOpenBill?: (billId: string) => void;
  onRemoteStateChange?: (section: "tudo", state: RemoteDataState, updatedAt: number) => void;
}) {
  const { t } = useTranslation();
  const access = useMemo(() => tudoAccess(accessContext), [accessContext]);
  // Sessao e conexao pelos ganchos da casa (menos bytes no painel, que toda
  // rota baixa): o mesmo `token` e o mesmo `connected` que o painel repassaria.
  const auth = useAuth();
  const token = auth.token;
  const branchId = auth.user?.branchId ?? null;
  const realtimeActive = useRealtimeConnection().connected;
  const rootRef = useRef<HTMLElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const online = useOnlineStatus();
  const now = useMinuteClock(true);
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim());
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [novoPedido, setNovoPedido] = useState<{ resumeKey: string | null } | null>(null);
  const [heldAnchor, setHeldAnchor] = useState<HTMLElement | null>(null);
  const owner = useDraftOwner(auth.user);
  const held = useHeldDrafts(owner);

  const [mobileTab, setMobileTab] = useState<MobileTab>("novos");
  /** "Aceitar N" em andamento: o segundo toque nao repete o lote. */
  const [bulkBusy, setBulkBusy] = useState(false);
  useFitViewport(rootRef, true);

  // A secao nao fica montada entre visitas (fora de KEEP_ALIVE_SECTIONS):
  // cada visita comeca sem selecao e sem folha aberta.

  const actions = useTudoActions({ token, branchId });

  /*
   * A loja online existe? Mesma chave e mesma leitura do painel e de
   * Configuracoes (`storefront-config`): quem ja abriu uma delas nao paga
   * outra. Sem permissao de pausar, o controle da loja nem aparece.
   */
  const storefrontQuery = useQuery({
    queryKey: ["storefront-config"],
    queryFn: () => api.storefront.config(token as string),
    enabled: Boolean(token && access.storefrontPause),
    staleTime: 5 * 60_000,
  });
  const hasStorefront = Boolean(storefrontQuery.data?.slug);
  // As mesmas mesas do painel (mesma chave, mesmo intervalo): um observador a mais.
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && access.tables),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const tables = useMemo(() => tablesQuery.data ?? [], [tablesQuery.data]);

  /* ------------------------------ Dados ---------------------------------- */

  const from = useMemo(() => ordersWindowStart(now), [now]);
  const ordersOn = Boolean(token && access.orders);
  const channelPolicy = channelOrdersQueryPolicy(useEffectiveFeatureFlags());
  const canQueryChannel = access.channelAwaiting && channelPolicy === "mount";
  const ordersFor =
    (status: "SENT" | "IN_PREPARATION" | "PARTIALLY_READY" | "READY") => () =>
      api.orders(token as string, { status, from, sort: "oldest", limit: TUDO_ORDERS_LIMIT });
  const sentQuery = useQuery({
    queryKey: ["orders", "tudo", "SENT", from],
    queryFn: ordersFor("SENT"),
    enabled: ordersOn,
    refetchInterval: realtimeActive ? LIVE_POLL_MS : FAST_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
  const preparingQuery = useQuery({
    queryKey: ["orders", "tudo", "IN_PREPARATION", from],
    queryFn: ordersFor("IN_PREPARATION"),
    enabled: ordersOn,
    refetchInterval: realtimeActive ? LIVE_POLL_MS : FAST_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
  const partialQuery = useQuery({
    queryKey: ["orders", "tudo", "PARTIALLY_READY", from],
    queryFn: ordersFor("PARTIALLY_READY"),
    enabled: ordersOn,
    refetchInterval: realtimeActive ? LIVE_POLL_MS : FAST_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
  const readyQuery = useQuery({
    queryKey: ["orders", "tudo", "READY", from],
    queryFn: ordersFor("READY"),
    enabled: ordersOn,
    refetchInterval: realtimeActive ? LIVE_POLL_MS : FAST_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
  // A MESMA chave do StorefrontAlert e de Pedidos: um observador a mais.
  const awaitingQuery = useQuery({
    queryKey: ["channel-orders", "awaiting", "cursor-v1", "oldest", 100],
    queryFn: () => api.channelOrdersAwaitingCursor(token as string, { limit: 100, sort: "oldest" }),
    enabled: Boolean(token && canQueryChannel),
    refetchInterval: LIVE_POLL_MS,
    refetchIntervalInBackground: false,
  });
  const inboxQuery = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token && access.storefrontInbox),
    refetchInterval: LIVE_POLL_MS,
    refetchIntervalInBackground: false,
  });
  const overviewQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: ({ signal }) => api.deliveryOverview(token as string, { signal }),
    enabled: Boolean(token && access.delivery),
    refetchInterval: realtimeActive ? LIVE_POLL_MS : DELIVERY_FALLBACK_MS,
    refetchIntervalInBackground: false,
  });
  const hoursQuery = useQuery({
    queryKey: tudoOpeningHoursKey(branchId),
    queryFn: ({ signal }) => api.storefront.openingHours(token as string, signal),
    enabled: Boolean(token && access.storefrontPause && hasStorefront),
    refetchInterval: SLOW_POLL_MS,
    refetchIntervalInBackground: false,
  });
  const cashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && access.cash),
    retry: false,
    refetchInterval: SLOW_POLL_MS,
    refetchIntervalInBackground: false,
  });

  const sentPage = sentQuery.data;
  const preparingPage = preparingQuery.data;
  const partialPage = partialQuery.data;
  const readyPage = readyQuery.data;
  const listed = useMemo(
    () => [sentPage, preparingPage, partialPage, readyPage].flatMap((page) => page?.data ?? []),
    [sentPage, preparingPage, partialPage, readyPage],
  );
  // O pedido do pouso fora da pagina da coluna (mais de TUDO_ORDERS_LIMIT na
  // cozinha, os mais antigos primeiro): busca so ele, para o cartao existir e
  // ir ao topo (8/43). Quando a lista o traz, a busca para.
  const landedOrderId = actions.landed?.startsWith("order:") ? actions.landed.slice("order:".length) : null;
  const landedMissing = Boolean(landedOrderId) && !listed.some((order) => order.id === landedOrderId);
  const landedQuery = useQuery({
    queryKey: ["orders", "tudo", "landed", landedOrderId],
    queryFn: () => api.order(token as string, landedOrderId as string),
    enabled: ordersOn && landedMissing,
    staleTime: 5_000,
  });
  const landedOrder = landedMissing ? (landedQuery.data ?? null) : null;
  const orders = useMemo(() => (landedOrder ? [...listed, landedOrder] : listed), [landedOrder, listed]);
  const truncated = (
    [
      ["SENT", sentPage],
      ["IN_PREPARATION", preparingPage],
      ["PARTIALLY_READY", partialPage],
      ["READY", readyPage],
    ] as const
  )
    .filter(([, page]) => page && page.total > page.data.length)
    .map(([status, page]) => ({ status, shown: page?.data.length ?? 0, total: page?.total ?? 0 }));

  const awaitingItems = awaitingQuery.data?.items;
  const inboxItems = inboxQuery.data;
  const board = useMemo(
    () =>
      buildBoard({
        orders,
        awaiting: canQueryChannel ? (awaitingItems ?? []) : [],
        tickets: access.storefrontInbox ? (inboxItems ?? []) : [],
        now,
        landedKey: actions.landed,
      }),
    [access.storefrontInbox, awaitingItems, canQueryChannel, orders, inboxItems, now, actions.landed],
  );
  const overview = access.delivery ? (overviewQuery.data ?? null) : null;
  const panel = useMemo(() => buildCourierPanel(overview, board), [board, overview]);
  const courierNames = useMemo(
    () => new Map((overview?.couriers ?? []).map((courier) => [courier.id, courier.name])),
    [overview],
  );
  const deliveriesById = useMemo(
    () => new Map((overview?.deliveries ?? []).map((delivery) => [delivery.id, delivery])),
    [overview],
  );

  /* ---------------------------- Estado remoto ---------------------------- */

  // So as fontes LIGADAS entram: uma consulta desligada (sem permissao ou
  // sem a capacidade) nunca tem dado, e prenderia a tela em "carregando".
  const remoteSignals = [
    sentQuery,
    preparingQuery,
    partialQuery,
    readyQuery,
    ...(canQueryChannel ? [awaitingQuery] : []),
    ...(access.storefrontInbox ? [inboxQuery] : []),
    ...(access.delivery ? [overviewQuery] : []),
  ];
  const hasData = remoteSignals.every((signal) => signal.data !== undefined);
  // O vazio da Tela de Tudo e por coluna ("Nenhum pedido novo", "Cozinha
  // livre"): a moldura nunca troca o quadro inteiro por um aviso de vazio.
  const remoteState = deriveRemoteDataState({
    signals: remoteSignals,
    hasData,
    isEmpty: false,
    online,
    staleAfterMs: STALE_AFTER_MS,
  });
  const updatedAt = oldestRemoteUpdate(remoteSignals);
  useEffect(() => {
    onRemoteStateChange?.("tudo", remoteState, updatedAt);
  }, [onRemoteStateChange, remoteState, updatedAt]);
  const retry = () => Promise.all(remoteSignals.map((query) => query.refetch()));

  /* ------------------------------ Movimento ------------------------------ */

  const flipEvent = useMemo(
    () =>
      [
        ...board.novos.map((card) => `${card.key}@n`),
        ...board.prep.map((card) => `${card.key}@p`),
        ...board.ready.map((card) => `${card.key}@r`),
        ...panel.blocks.flatMap((block) => [
          `${block.courier.id}:${block.phase}`,
          ...block.stops.map((stop) => `${stop.delivery.id}@s${stop.done ? "d" : ""}`),
          ...block.queue.map((stop) => `${stop.delivery.id}@q`),
        ]),
      ].join("|"),
    [board, panel],
  );
  useTudoFlip(boardRef, flipEvent, `${picking ? 1 : 0}:${mobileTab}:${search}`);

  /* ------------------------------ Selecao -------------------------------- */

  const selectedCards = useMemo(
    () => [...selected].map((key) => board.byKey.get(key)).filter((card): card is TudoCard => Boolean(card)),
    [board, selected],
  );
  // Pedido que saiu da tela (aceito em outro aparelho, cancelado) sai da selecao.
  useEffect(() => {
    if (selected.size === 0) return;
    const alive = [...selected].filter((key) => board.byKey.has(key));
    if (alive.length !== selected.size) setSelected(new Set(alive));
  }, [board, selected]);

  const canAcceptCard = useCallback(
    (card: TudoCard) => (card.ticketId ? access.reviewLink : access.acceptChannel),
    [access.acceptChannel, access.reviewLink],
  );
  const bulk = selectionActions(selectedCards, {
    accept: selectedCards.length > 0 && selectedCards.every(canAcceptCard),
    dispatch: access.dispatch && access.delivery,
    assign: access.assign && access.delivery,
    cancel: access.cancel,
  });
  const toggle = useCallback((card: TudoCard) => {
    setPicking(true);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(card.key)) next.delete(card.key);
      else next.add(card.key);
      return next;
    });
  }, []);
  const endPicking = useCallback(() => {
    setPicking(false);
    setSelected(new Set());
  }, []);

  /* ------------------------------ Teclado -------------------------------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet || novoPedido) return;
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
      if (
        (event.key === "n" || event.key === "N") &&
        !typing &&
        access.create &&
        owner &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !document.querySelector("[role='dialog'][aria-modal='true']")
      ) {
        event.preventDefault();
        setNovoPedido({ resumeKey: null });
        return;
      }
      if (event.key === "/" && !typing) {
        const input = rootRef.current?.querySelector<HTMLInputElement>(".tudo-search input");
        if (input) {
          event.preventDefault();
          input.focus();
        }
      } else if (event.key === "Escape" && picking && !typing) {
        endPicking();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [access.create, endPicking, novoPedido, owner, picking, sheet]);

  // O modal do Novo pedido aquece no ocioso: o primeiro toque ja o encontra.
  useEffect(() => {
    if (!access.create) return;
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 1_500));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => prefetchNovoPedido());
    return () => cancel(handle);
  }, [access.create]);

  /* ------------------------------ Acoes ---------------------------------- */

  const closeSheet = useCallback(() => setSheet(null), []);
  // O pouso sai quando o operador abre aquele pedido e depois sai dele.
  useLandingSeen(actions.landed, sheet?.kind === "detail" ? sheet.key : null, actions.clearLanding);
  const finishSheet = useCallback(
    (feedbackKey: string | null, text: string, tone: "ok" | "warn" = "ok") => {
      setSheet(null);
      if (feedbackKey) actions.say(feedbackKey, tone, text);
      if (picking) endPicking();
    },
    [actions, endPicking, picking],
  );
  const showResult = useCallback(
    (title: string, result: BatchResult) => {
      if (picking) endPicking();
      setSheet({ kind: "result", title, result });
    },
    [endPicking, picking],
  );

  /*
   * Cada botao com a MESMA permissao que o servidor cobra:
   *  - recusar do iFood/canal: `order.item.cancel` (channel-orders.controller);
   *    recusar do link: quem ve a caixa de entrada (`order.create`);
   *  - despachar: atribuir E dar o "Saiu" (sem o segundo, o pedido ficaria na
   *    fila e o "Saiu" voltaria 403);
   *  - entregar ao cliente: a permissao de CADA praca pronta do pedido
   *    (cozinha e bar sao rotas diferentes).
   */
  const cardAbilities = useCallback(
    (card: TudoCard): CardAbilities => {
      const lanes = new Set(
        card.tickets.filter((ticket) => ticket.status === "READY").map(ticketLane),
      );
      return {
        accept: canAcceptCard(card),
        reject: card.ticketId ? access.reviewLink : access.cancel,
        dispatch: access.delivery && access.assign && access.dispatch,
        handOff:
          lanes.size > 0 &&
          (!lanes.has("kitchen") || access.kitchenReady) &&
          (!lanes.has("bar") || access.barReady),
        notify: access.notifyReady,
      };
    },
    [access, canAcceptCard],
  );

  const cardHandlers: CardHandlers = useMemo(
    () => ({
      open: (card) => setSheet({ kind: "detail", key: card.key }),
      toggle,
      accept: (card) => void actions.accept(card),
      reject: (card) => setSheet({ kind: "cancel", keys: [card.key] }),
      dispatch: (card) =>
        setSheet({ kind: "dispatch", deliveryIds: card.deliveryId ? [card.deliveryId] : [], courierId: null }),
      handOff: (card) => {
        // Mesa paga no fim (a conta segue aberta por natureza): servir nao
        // pergunta nada. Balcao e retirada com saldo avisam antes; pago no
        // link (mesmo com a conta sem o registro) nao deve nada.
        if (card.kind !== "table" && !card.prepaid && card.remainingCents !== null && card.remainingCents > 0) {
          setSheet({ kind: "handOff", key: card.key });
        } else {
          void actions.handOff(card);
        }
      },
      notifyIfood: (card) => void actions.notifyIfood(card),
    }),
    [actions, toggle],
  );

  const courierAbilities: CourierAbilities = {
    dispatch: access.dispatch && access.assign,
    assign: access.assign,
    deliver: access.deliver,
    collect: access.collect,
    cancel: access.cancel,
  };
  const courierHandlers: CourierHandlers = useMemo(
    () => ({
      dispatchFor: (block) => setSheet({ kind: "dispatch", deliveryIds: [], courierId: block.courier.id }),
      collect: (block) => setSheet({ kind: "collect", courierId: block.courier.id }),
      openDelivery: () => onGoTo("delivery"),
      openStop: (stop) => {
        if (stop.card) setSheet({ kind: "detail", key: stop.card.key });
      },
      settle: (delivery) => setSheet({ kind: "settle", deliveryId: delivery.id }),
      swap: (deliveries) => setSheet({ kind: "swap", deliveryIds: deliveries.map((delivery) => delivery.id) }),
      remove: (deliveries) => setSheet({ kind: "remove", deliveryIds: deliveries.map((delivery) => delivery.id) }),
      cancel: (card) => setSheet({ kind: "cancel", keys: [card.key] }),
      toggle,
    }),
    [onGoTo, toggle],
  );

  /* ------------------------------ Desenho -------------------------------- */

  const renderCard = useCallback(
    (card: TudoCard, index: number, inSheet = false) => (
      <TudoCardView
        key={`${card.key}:${card.stage}`}
        card={card}
        now={now}
        lead={!inSheet && index === 0}
        picking={picking && !inSheet}
        picked={selected.has(card.key)}
        busy={actions.busy.has(card.key)}
        feedback={actions.feedback.get(card.key)}
        dimmed={Boolean(search) && !cardMatches(card, search)}
        abilities={cardAbilities(card)}
        handlers={
          inSheet
            ? { ...cardHandlers, open: (target) => setSheet({ kind: "detail", key: target.key }) }
            : cardHandlers
        }
      />
    ),
    [actions.busy, actions.feedback, cardAbilities, cardHandlers, now, picking, search, selected],
  );

  const revision = (cards: readonly TudoCard[]) =>
    `${cards.map((card) => card.key).join(",")}|${picking}|${actions.busy.size}|${actions.feedback.size}`;

  const partial = (statuses: readonly string[]) => {
    const rows = truncated.filter((row) => statuses.includes(row.status));
    if (rows.length === 0) return null;
    const shown = rows.reduce((sum, row) => sum + row.shown, 0);
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return t("tudo.columns.partial", { shown, total });
  };

  const pause = hoursQuery.data?.pause ?? null;
  const pausedUntil = pause && Date.parse(pause.until) > now ? pause.until : null;
  const store =
    hasStorefront && access.storefrontPause && hoursQuery.data
      ? { paused: Boolean(pausedUntil), until: pausedUntil }
      : null;

  const cash = access.cash ? cashQuery.data : undefined;
  const drawer =
    cash === undefined
      ? null
      : cash === null || cash.cashRegister.status !== "OPEN"
        ? { open: false, cents: 0 }
        : { open: true, cents: cash.cash.expectedCashCents };

  const columns: Array<{
    id: ColumnId;
    cards: TudoCard[];
    title: string;
    hint: string;
    hintTone?: "warn";
    empty: string;
    partial: string | null;
  }> = [
    {
      id: "novos",
      cards: board.novos,
      title: t("tudo.columns.novos"),
      hint: store?.paused ? t("tudo.columns.novosHintPaused") : t("tudo.columns.novosHint"),
      hintTone: store?.paused ? "warn" : undefined,
      empty: t("tudo.columns.novosEmpty"),
      partial: null,
    },
    {
      id: "prep",
      cards: board.prep,
      title: t("tudo.columns.prep"),
      hint: t("tudo.columns.prepHint"),
      empty: t("tudo.columns.prepEmpty"),
      partial: partial(["SENT", "IN_PREPARATION", "PARTIALLY_READY"]),
    },
    {
      id: "ready",
      cards: board.ready,
      title: t("tudo.columns.ready"),
      hint: t("tudo.columns.readyHint"),
      empty: t("tudo.columns.readyEmpty"),
      partial: partial(["READY"]),
    },
  ];
  const matchCount = search
    ? [...board.byKey.values()].filter((card) => cardMatches(card, search)).length
    : null;

  /* ------------------------------ Folhas --------------------------------- */

  const deliveriesOf = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const delivery = deliveriesById.get(id);
      return delivery ? [delivery] : [];
    });

  const renderSheet = () => {
    if (!sheet) return null;
    switch (sheet.kind) {
      case "detail": {
        const card = board.byKey.get(sheet.key);
        if (!card) return null;
        const courier =
          card.courierId && overview
            ? (overview.couriers.find((entry) => entry.id === card.courierId)?.name ?? null)
            : null;
        const abilities = cardAbilities(card);
        const billId = card.order?.bill?.id ?? null;
        return (
          <TudoDetailSheet
            card={card}
            courierName={courier}
            abilities={{
              ...abilities,
              cancel: card.stage === "new" ? abilities.reject : access.cancel,
              kitchenReady: access.kitchenReady,
              barReady: access.barReady,
            }}
            actions={actions}
            onClose={closeSheet}
            onAccept={async () => {
              if (await actions.accept(card)) closeSheet();
            }}
            onReject={() => setSheet({ kind: "cancel", keys: [card.key] })}
            onDispatch={() =>
              setSheet({ kind: "dispatch", deliveryIds: card.deliveryId ? [card.deliveryId] : [], courierId: null })
            }
            onHandOff={() => {
              if (card.kind !== "table" && !card.prepaid && card.remainingCents !== null && card.remainingCents > 0) {
                setSheet({ kind: "handOff", key: card.key });
              } else {
                void actions.handOff(card).then((done) => done && closeSheet());
              }
            }}
            onCancel={() => setSheet({ kind: "cancel", keys: [card.key] })}
            onOpenOrders={() => onGoTo("orders")}
            onOpenTable={card.tableId ? () => onOpenTable(card.tableId as string) : null}
            onOpenBill={
              access.receive && onOpenBill && billId && counterOwes(card)
                ? () => {
                    closeSheet();
                    onOpenBill(billId);
                  }
                : null
            }
          />
        );
      }
      case "list": {
        const column = columns.find((entry) => entry.id === sheet.column);
        if (!column) return null;
        return (
          <TudoListSheet title={column.title} count={column.cards.length} onClose={closeSheet}>
            {column.cards.map((card, index) => renderCard(card, index, true))}
          </TudoListSheet>
        );
      }
      case "dispatch":
        return (
          <TudoDispatchSheet
            panel={panel}
            choices={courierChoices(overview, panel)}
            cardsByDelivery={board.byDelivery}
            initialCourierId={sheet.courierId}
            initialDeliveryIds={sheet.deliveryIds}
            actions={actions}
            onDone={(courierId, text, tone) => finishSheet(`courier:${courierId}`, text, tone)}
            onClose={closeSheet}
          />
        );
      case "swap": {
        const deliveries = deliveriesOf(sheet.deliveryIds);
        if (deliveries.length === 0) return null;
        // Quem ja leva QUALQUER um dos pedidos nao e destino: passar para o
        // proprio dono tiraria da saida um pedido que esta na moto dele.
        const owners = deliveries
          .map((delivery) => delivery.courierId)
          .filter((id): id is string => Boolean(id));
        return (
          <TudoSwapSheet
            courierNames={courierNames}
            deliveries={deliveries}
            choices={courierChoices(overview, panel, owners)}
            cardsByDelivery={board.byDelivery}
            actions={actions}
            onDone={(courierId, text) => finishSheet(`courier:${courierId}`, text)}
            onResult={(result) => showResult(t("tudo.sheet.swap.title"), result)}
            onClose={closeSheet}
          />
        );
      }
      case "remove": {
        const deliveries = deliveriesOf(sheet.deliveryIds);
        if (deliveries.length === 0) return null;
        const key = deliveries[0].courierId ? `courier:${deliveries[0].courierId}` : null;
        return (
          <TudoRemoveSheet
            deliveries={deliveries}
            cardsByDelivery={board.byDelivery}
            actions={actions}
            onDone={(text) => finishSheet(key, text)}
            onResult={(result) => showResult(t("tudo.sheet.remove.title"), result)}
            onClose={closeSheet}
          />
        );
      }
      case "settle": {
        const delivery = deliveriesById.get(sheet.deliveryId);
        if (!delivery) return null;
        return (
          <TudoSettleSheet
            delivery={delivery}
            name={board.byDelivery.get(delivery.id)?.name || delivery.customerName}
            actions={actions}
            onDone={(text) => finishSheet(delivery.courierId ? `courier:${delivery.courierId}` : null, text)}
            onClose={closeSheet}
          />
        );
      }
      case "cancel": {
        const cards = sheet.keys
          .map((key) => board.byKey.get(key))
          .filter((card): card is TudoCard => Boolean(card));
        if (cards.length === 0) return null;
        return (
          <TudoCancelSheet
            token={token}
            cards={cards}
            actions={actions}
            onDone={(text) => finishSheet(cards.length === 1 ? cards[0].key : null, text)}
            onResult={(result) => showResult(t("tudo.sheet.cancel.title"), result)}
            onOpenTable={(card) => {
              closeSheet();
              if (card.tableId) onOpenTable(card.tableId);
            }}
            onOpenBilling={() => onGoTo("billing")}
            onRemoveFromCourier={
              access.assign
                ? (card) => {
                    if (card.deliveryId) setSheet({ kind: "remove", deliveryIds: [card.deliveryId] });
                  }
                : null
            }
            onClose={closeSheet}
          />
        );
      }
      case "collect": {
        const block = panel.blocks.find((entry) => entry.courier.id === sheet.courierId);
        if (!block || !block.run) return null;
        return (
          <TudoCollectSheet
            block={block}
            actions={actions}
            onDone={(text) => finishSheet(`courier:${block.courier.id}`, text)}
            onOpenDelivery={() => onGoTo("delivery")}
            onClose={closeSheet}
          />
        );
      }
      case "handOff": {
        const card = board.byKey.get(sheet.key);
        if (!card) return null;
        return (
          <TudoHandOffSheet
            card={card}
            actions={actions}
            onClose={closeSheet}
            onOpenBilling={() => onGoTo("billing")}
          />
        );
      }
      case "couriers":
        return (
          <TudoListSheet
            title={t("tudo.couriers.title")}
            count={panel.blocks.length}
            onClose={closeSheet}
          >
            <TudoCouriers
              panel={panel}
              now={now}
              query={search}
              picking={false}
              selected={selected}
              busy={actions.busy}
              feedback={actions.feedback}
              abilities={courierAbilities}
              handlers={courierHandlers}
            />
          </TudoListSheet>
        );
      case "result":
        return <TudoResultSheet title={sheet.title} result={sheet.result} onClose={closeSheet} />;
    }
  };
  const sheetNode = renderSheet();
  // A folha cujo pedido sumiu (aceito em outro aparelho, entregue) fecha sozinha.
  useEffect(() => {
    if (sheet && !sheetNode) setSheet(null);
  }, [sheet, sheetNode]);

  const sideVisible = access.delivery || access.tables;
  const tabs: Array<{ id: MobileTab; label: string; count: number }> = [
    { id: "novos", label: t("tudo.columns.novos"), count: board.novos.length },
    { id: "prep", label: t("tudo.columns.prep"), count: board.prep.length },
    { id: "ready", label: t("tudo.columns.ready"), count: board.ready.length },
    ...(sideVisible
      ? [{ id: "side" as const, label: access.delivery ? t("tudo.couriers.title") : t("tudo.tables.title"), count: panel.blocks.length }]
      : []),
  ];

  return (
    <section
      ref={rootRef}
      className="tudo"
      aria-label={t("tudo.aria")}
      data-picking={picking ? "" : undefined}
      data-searching={search ? "" : undefined}
    >
      {picking ? (
        <TudoSelectionBar
          count={selectedCards.length}
          actions={bulk}
          busy={bulkBusy}
          onAccept={async () => {
            if (bulkBusy) return;
            setBulkBusy(true);
            const cards = selectedCards.filter((card) => card.stage === "new");
            const result = await actions.acceptMany(cards);
            setBulkBusy(false);
            if (result.failures.length > 0) showResult(t("tudo.selection.accept", { count: cards.length }), result);
            else endPicking();
          }}
          onDispatch={() =>
            setSheet({
              kind: "dispatch",
              deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
              courierId: null,
            })
          }
          onSwap={() =>
            setSheet({
              kind: "swap",
              deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
            })
          }
          onRemove={() =>
            setSheet({
              kind: "remove",
              deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
            })
          }
          onCancel={() => setSheet({ kind: "cancel", keys: selectedCards.map((card) => card.key) })}
          onDone={endPicking}
        />
      ) : (
        <TudoTop
          store={store}
          storeBusy={actions.busy.has("store")}
          storeFeedback={actions.feedback.get("store")}
          canPause={access.pause}
          query={query}
          onQuery={setQuery}
          drawer={drawer}
          canCreate={access.create}
          noBranch={access.create && !owner}
          onNewOrder={() => setNovoPedido({ resumeKey: null })}
          held={held.count}
          heldOpen={Boolean(heldAnchor)}
          onResumeHeld={(anchor) => setHeldAnchor(heldAnchor ? null : anchor)}
          canUndoDiscard={Boolean(held.discarded)}
          onUndoDiscard={() => held.undo()}
          picking={picking}
          onStartPicking={() => setPicking(true)}
          onPause={(minutes) => void actions.pauseStore(minutes)}
        />
      )}

      {matchCount === 0 ? (
        <p className="tudo-nomatch" role="status">
          {t("tudo.top.noMatch", { query: search })}
        </p>
      ) : null}

      <nav className="tudo-tabs" aria-label={t("tudo.aria")}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className="tudo-tab"
            aria-pressed={mobileTab === tab.id}
            onClick={() => setMobileTab(tab.id)}
          >
            {tab.label}
            <span className="tudo-count">{tab.count}</span>
          </button>
        ))}
      </nav>

      <RemoteDataBoundary state={remoteState} updatedAt={updatedAt} surface="tudo" onRetry={retry}>
        <div className="tudo-board" ref={boardRef} data-tab={mobileTab} data-side={sideVisible ? "" : undefined}>
          {columns.map((column) => (
            <TudoColumn
              key={column.id}
              id={column.id}
              title={column.title}
              hint={column.hint}
              hintTone={column.hintTone}
              empty={column.empty}
              cards={column.cards}
              revision={revision(column.cards)}
              partial={column.partial}
              onShowAll={() => setSheet({ kind: "list", column: column.id })}
              renderCard={(card, index) => renderCard(card, index)}
            />
          ))}
          {sideVisible ? (
            <div className="tudo-side">
              {access.delivery ? (
                <TudoCouriers
                  panel={panel}
                  now={now}
                  query={search}
                  picking={picking}
                  selected={selected}
                  busy={actions.busy}
                  feedback={actions.feedback}
                  abilities={courierAbilities}
                  handlers={courierHandlers}
                  onShowAll={() => setSheet({ kind: "couriers" })}
                />
              ) : null}
              {access.tables ? (
                <TudoTables
                  tables={tables}
                  onOpen={(table) => onOpenTable(table.id)}
                  onOpenFloor={() => onGoTo("floor")}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </RemoteDataBoundary>

      <DialogPresence>{sheetNode}</DialogPresence>

      {heldAnchor && owner && access.create ? (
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
      <DialogPresence>
        {novoPedido && token && access.create && owner ? (
          <NovoPedidoModal
            token={token}
            owner={owner}
            accessContext={accessContext}
            resumeKey={novoPedido.resumeKey}
            onClose={(outcome) => {
              setNovoPedido(null);
              if (outcome.kind === "held") {
                // Posto em espera: o foco vai para o "Retomar (N)".
                requestAnimationFrame(() =>
                  document.getElementById("tt-retomar")?.focus({ preventScroll: true }),
                );
              }
              if (outcome.kind === "created") {
                // O pouso: o cartao do pedido diz o que aconteceu (troco, falta
                // receber, "Lancado · na cozinha") ate o proximo pouso ou ate o
                // operador abrir o pedido, primeiro na coluna (todo canal,
                // inclusive a Mesa). No retrato, a aba vai a Preparando, onde o
                // pedido feito na casa entra.
                actions.land(`order:${outcome.orderId}`, outcome.tone, outcome.feedback);
                setMobileTab("prep");
              }
            }}
            // Comanda viva ("Pedido criado"): o mesmo pouso, na hora, com o modal aberto.
            onCreated={(outcome) => {
              actions.land(`order:${outcome.orderId}`, outcome.tone, outcome.feedback);
              setMobileTab("prep");
            }}
          />
        ) : null}
      </DialogPresence>
      </Suspense>
    </section>
  );
}
