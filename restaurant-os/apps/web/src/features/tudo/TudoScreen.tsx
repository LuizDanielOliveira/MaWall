import "./tudo-locale";
import "./tudo.css";
import "./tudo-bar.css";
import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, type Product } from "../../lib/api";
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
import {
  TUDO_ORDERS_LIMIT,
  ordersWindowStart,
  readyClockRefetchMs,
  tudoOrdersBudget,
  useServerOffset,
  useTudoClock,
  useWakeAt,
} from "./use-tudo-data";
import { useTudoActions, type BatchResult } from "./use-tudo-actions";
import { useTudoReady } from "./use-tudo-ready";
import { useTudoChannels } from "./use-tudo-channels";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { tudoReadyApi } from "./tudo-client";
import { ensureTudoReadyLocale, tudoReadyLocaleLoaded } from "./tudo-ready-locale";
import {
  READY_ARM_MS,
  READY_FB_MS,
  READY_HOLD_MS,
  awaitingOwnDelivery,
  buildBoard,
  buildCourierPanel,
  cardMatches,
  confirmWhyOf,
  counterOwes,
  courierChoices,
  nextClockChangeAt,
  readyClockConfigOf,
  selectionActions,
  selectionConfirm,
  type TudoBoard,
  type TudoBoardHints,
  type TudoCard,
  ticketLane,
} from "./tudo-model";
import { firstName, prefersReducedMotion, useFitViewport, useTudoFlip } from "./tudo-view";
import { TudoCardView, TudoColumn, type CardAbilities, type CardHandlers, type ColumnId } from "./TudoBoard";
import {
  ReadyGroupHead,
  ReadyListSections,
  ReadyMore,
  TudoThumb,
  type CardReady,
  type ReadyHandlers,
  type ReadySheetSeq,
} from "./TudoReady";
import { TudoCouriers, TudoTables, type CourierAbilities, type CourierHandlers } from "./TudoSide";
import { TudoSelectionBar, TudoTop, type TudoBarPanel } from "./TudoTop";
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
 *
 * PRONTO PELO TEMPO (15/11/2026): o modo da filial e a hora do servidor vem
 * de `["ready-clock"]` (a mesma consulta do KDS); o gesto de confirmar mora em
 * `use-tudo-ready.ts`, o unico que grava, e so depois de um toque. Aqui a tela
 * monta o grupo no topo de Preparando ("Deve estar pronto · 3", "Confirmar os
 * 3", o divisor "no fogo" e o "+ N" ambar), a folha em sequencia, o Despachar
 * com "Falta confirmar o pronto", os motoboys, o ponto na aba e a barra do
 * polegar do celular. O relogio nunca grava pronto nem leva pedido a Prontos.
 * Sem atalho de teclado novo: o pronto e um toque de quem olhou a cozinha.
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
  /** Fechar a entrega sem o codigo da porta (`delivery.code.waive`), com um aviso. */
  waiveCode: boolean;
  collect: boolean;
  /** Registrar pagamento em Contas (o "Receber" do balcao e da retirada). */
  receive: boolean;
  /** Ler o retrato das lojas dos parceiros (`settings.view`): os canais na barra. */
  channels: boolean;
  /** Pausar e reabrir loja de parceiro (`settings.manage`). */
  partners: boolean;
  /** Tirar produto de venda e voltar (`product.manage`): os Esgotados. */
  soldOut: boolean;
};

type SheetState =
  | {
      kind: "detail";
      key: string;
      /** O grupo como estava ao abrir: a folha anda em sequencia ("1 de 3"). */
      seq?: readonly string[] | null;
    }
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
    waiveCode: can("delivery", "delivery-code-waive"),
    collect: can("delivery", "delivery-confirm") && can("delivery", "delivery-return"),
    receive: can("billing", "bill-payment"),
    channels: sees("integrations", "integration-readiness"),
    partners: can("integrations", "integration-configure"),
    soldOut: can("menu", "product-manage"),
  };
}

/** Retaguarda do tempo real: com socket vivo 30 s; sem ele, 5 s (pedidos). */
const LIVE_POLL_MS = 30_000;
const FAST_POLL_MS = 5_000;
const DELIVERY_FALLBACK_MS = 10_000;
const STALE_AFTER_MS = 60_000;
const SLOW_POLL_MS = 45_000;
/** O modo do pronto muda raramente: o evento invalida; sem socket, confere neste passo. */
const READY_CLOCK_MS = 5 * 60_000;

/*
 * A MESMA chave de `openingHoursKey` (components/settings/storefront-hours-state),
 * escrita aqui: importar aquele modulo so pela chave tirava-o de dentro de
 * Configuracoes para um pedaco proprio, e cada pedaco novo e uma resposta a
 * mais em toda rota. `lib/tudo-model.test.mjs` reprova se as duas divergirem.
 */
/*
 * Os paineis da barra (canais, esgotados, prazo) so chegam com o primeiro
 * toque -- ou quando o ponteiro chega perto do botao (`warmTudoPanels`).
 */
const loadTudoPanels = () => import("./TudoPanels");
const TudoPanels = retryableLazyComponent(loadTudoPanels);
const warmTudoPanels = () => {
  void loadTudoPanels().catch(() => undefined);
};
const NO_PRODUCTS: readonly Product[] = [];

const tudoOpeningHoursKey = (branchId: string | null) =>
  ["storefront-opening-hours", branchId] as const;

/**
 * Marcas que se apagam sozinhas, por chave de cartao: o contorno de 2 px de
 * quem mudou de lugar (1,4 s) e quem acabou de subir ao grupo (2,4 s, o nome
 * no "+ N"). Sem toast: a marca mora no proprio elemento.
 */
function useFading<T>(ms: number): [ReadonlyMap<string, T>, (keys: readonly string[], value: T) => void] {
  const [marks, setMarks] = useState<ReadonlyMap<string, T>>(() => new Map());
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const live = timers.current;
    return () => {
      for (const id of live.values()) window.clearTimeout(id);
      live.clear();
    };
  }, []);
  const mark = useCallback(
    (keys: readonly string[], value: T) => {
      if (keys.length === 0) return;
      setMarks((current) => {
        const next = new Map(current);
        for (const key of keys) next.set(key, value);
        return next;
      });
      for (const key of keys) {
        window.clearTimeout(timers.current.get(key));
        timers.current.set(
          key,
          window.setTimeout(() => {
            timers.current.delete(key);
            setMarks((current) => {
              if (!current.has(key)) return current;
              const next = new Map(current);
              next.delete(key);
              return next;
            });
          }, ms),
        );
      }
    },
    [ms],
  );
  return [marks, mark];
}

export function TudoScreen({
  accessContext,
  onOpenTable,
  onGoTo,
  onOpenBill,
  onRemoteStateChange,
  focusOrderId = null,
}: {
  accessContext: SectionAccessContext;
  onOpenTable: (tableId: string) => void;
  onGoTo: (section: "orders" | "delivery" | "billing" | "floor") => void;
  /** Abre a conta em Contas, onde o pagamento e registrado (#21). */
  onOpenBill?: (billId: string) => void;
  onRemoteStateChange?: (section: "tudo", state: RemoteDataState, updatedAt: number) => void;
  /**
   * O pedido em foco vindo da Central (o pronto que passou do prazo sem
   * confirmacao): abre o detalhe dele uma vez e leva ao cartao. Fora do
   * quadro (mais de 24 h), nada -- o servidor ja manda esses para a cozinha.
   */
  focusOrderId?: string | null;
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
  // O relogio do APARELHO. A hora da tela (`now`) e a do servidor: soma a
  // diferenca medida nas respostas, mais abaixo (o prazo de cada comanda e um
  // instante do servidor).
  const tick = useTudoClock(true);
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
  const [outlines, outline] = useFading<"warn" | "ok">(READY_HOLD_MS);
  const [risers, rise] = useFading<true>(READY_FB_MS);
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

  // A janela de 24 h pela hora do SERVIDOR (H3a-4): o aparelho com a data
  // errada esvaziava a tela (ou trazia pedidos de mais de 24 h). A diferenca
  // chega das respostas, mais abaixo, e entra aqui no render seguinte; a chave
  // segue arredondada a 5 min e so gira quando a diferenca muda de verdade.
  const [windowOffsetMs, setWindowOffsetMs] = useState(0);
  const from = useMemo(() => ordersWindowStart(tick.now + windowOffsetMs), [tick.now, windowOffsetMs]);
  const ordersOn = Boolean(token && access.orders);
  const channelPolicy = channelOrdersQueryPolicy(useEffectiveFeatureFlags());
  const canQueryChannel = access.channelAwaiting && channelPolicy === "mount";
  // As 4 leituras passam pelo teto do GET /orders (X-H5a-1, `tudoOrdersBudget`).
  const ordersFor =
    (status: "SENT" | "IN_PREPARATION" | "PARTIALLY_READY" | "READY") => async () => {
      await tudoOrdersBudget.take();
      return api.orders(token as string, { status, from, sort: "oldest", limit: TUDO_ORDERS_LIMIT });
    };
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
  /*
   * O MODO DO PRONTO E A HORA DO SERVIDOR (pronto pelo tempo). A MESMA chave
   * do KDS (`["ready-clock"]`, a mesma resposta de GET /kitchen/ready-clock):
   * o evento do modo invalida as duas telas juntas. Fica fora do estado
   * remoto de proposito: sem ela, ou com erro antes da primeira resposta boa,
   * vale o comportamento de antes (modo "kitchen", "Pedido atrasado apos" de
   * 20 min), nunca um quadro preso em "carregando".
   */
  const readyClockQuery = useQuery({
    queryKey: ["ready-clock"],
    queryFn: ({ signal }) => tudoReadyApi.clock(token as string, { signal }),
    enabled: ordersOn,
    staleTime: READY_CLOCK_MS,
    // Falha passageira (API reiniciando) tenta de novo em 15 s, tambem com o
    // tempo real ligado (H5b-1): o erro so cobre o intervalo da falha.
    refetchInterval: (query) => readyClockRefetchMs(query.state, realtimeActive, READY_CLOCK_MS),
    refetchIntervalInBackground: false,
  });
  // A releitura que falha guarda a ultima resposta boa (o TanStack a mantem em
  // `data`): um tropeco da API nao troca o modo "sem tela" pelo "com tela"
  // (H5b-2). Sem nenhuma resposta boa, o modo de antes.
  const readyClock = readyClockQuery.data;
  const clockConfig = useMemo(() => readyClockConfigOf(readyClock), [readyClock]);
  // A diferenca servidor - aparelho pela resposta que chegou por ultimo (o
  // relogio do pronto ou uma pagina de pedidos); sem medida, 0.
  const offsetMs = useServerOffset([
    readyClock ? { serverNow: readyClock.serverNow, receivedAt: readyClockQuery.dataUpdatedAt } : null,
    ...[sentQuery, preparingQuery, partialQuery, readyQuery].map((source) => ({
      serverNow: source.data?.serverNow,
      receivedAt: source.dataUpdatedAt,
    })),
  ]);
  const now = tick.now + offsetMs;
  // A janela de 24 h passa a contar pela diferenca nova (estavel: so muda acima de 2 s).
  useEffect(() => setWindowOffsetMs(offsetMs), [offsetMs]);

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
  /*
   * O QUADRO, EM DOIS PASSOS. O gancho do pronto le os cartoes (a espera ve o
   * pedido mudar) e o quadro le as dicas do gancho (o "Pronto" segurado no
   * lugar, o +5, o recusado no topo, o confirmado no topo de Prontos). Sem
   * dica nenhuma, o quadro e o mesmo objeto do primeiro passo. O motoboy do
   * cartao sai da visao de Entregas, a mesma do bloco dele (T-5, 16/11).
   */
  const overview = access.delivery ? (overviewQuery.data ?? null) : null;
  const boardFor = useCallback(
    (hints?: TudoBoardHints) =>
      buildBoard({
        orders,
        awaiting: canQueryChannel ? (awaitingItems ?? []) : [],
        tickets: access.storefrontInbox ? (inboxItems ?? []) : [],
        now,
        landedKey: actions.landed,
        clock: clockConfig,
        hints,
        deliveries: overview?.deliveries ?? null,
      }),
    [access.storefrontInbox, awaitingItems, canQueryChannel, clockConfig, orders, inboxItems, now, actions.landed, overview],
  );
  const plainBoard = useMemo(() => boardFor(), [boardFor]);
  const courierNames = useMemo(
    () => new Map((overview?.couriers ?? []).map((courier) => [courier.id, courier.name])),
    [overview],
  );
  // "Sai com Zeca" e "Pronto. Zeca ja pode sair.": o primeiro nome, como no bloco.
  const courierName = useCallback(
    (courierId: string) => {
      const name = courierNames.get(courierId);
      return name ? firstName(name) || name : null;
    },
    [courierNames],
  );
  const deliveriesById = useMemo(
    () => new Map((overview?.deliveries ?? []).map((delivery) => [delivery.id, delivery])),
    [overview],
  );

  /* ---------------------------- Pronto pelo tempo ------------------------ */

  // Os cartoes so vao ao gancho depois que as consultas de pedidos responderam:
  // restaurar a espera guardada (F5) contra um quadro vazio a descartaria.
  const ordersAnswered = [sentPage, preparingPage, partialPage, readyPage].every((page) => page !== undefined);
  const ready = useTudoReady({
    token,
    scope: auth.user && branchId ? { tenantId: auth.user.tenantId, branchId, userId: auth.user.id } : null,
    cards: ordersOn && ordersAnswered ? plainBoard.byKey : null,
    mode: clockConfig.mode,
    offsetMs,
    say: actions.say,
    clearFeedback: actions.clearFeedback,
    refresh: actions.refresh,
    courierName,
  });
  const { confirm: confirmReady, confirmMany, undo: undoReady, undoAll, snooze, unsnooze, armPosition, releaseTop } =
    ready;
  const hints = useMemo(() => {
    // O "Pronto" (1,4 s), "A cozinha marcou" e a espera ja enviada seguram o
    // cartao no lugar dele em Preparando: o servidor pode ja te-lo dado pronto.
    const holdReady = new Set(ready.flash.keys());
    for (const [key, wait] of ready.waits) if (wait.sending) holdReady.add(key);
    return { ...ready.hints, holdReady };
  }, [ready]);
  const hintless =
    hints.holdReady.size === 0 &&
    !hints.holdPrep?.size &&
    !hints.failTop?.size &&
    !hints.snoozedFirst?.size &&
    !hints.readyTop?.length;
  const board = useMemo(
    () => (hintless ? plainBoard : boardFor(hints)),
    [boardFor, hintless, hints, plainBoard],
  );
  const panel = useMemo(() => buildCourierPanel(overview, board), [board, overview]);

  // O despertador: o cartao muda de selo no instante certo (chegando, deve
  // estar pronto, passou do prazo), sem esperar o tique de 15 s.
  const wakeAt = useMemo(() => nextClockChangeAt(board.byKey.values(), now, clockConfig), [board, clockConfig, now]);
  useWakeAt(wakeAt, tick.tick, offsetMs);

  const readyCan = useMemo(
    () => ({ kitchen: access.kitchenReady, bar: access.barReady }),
    [access.barReady, access.kitchenReady],
  );
  // "Despachar · Zeca livre": quem esta na loja agora (livre ou com fila).
  const freeCouriers = useMemo(
    () =>
      panel.blocks
        .filter((block) => block.phase === "free" || block.phase === "queue")
        .map((block) => firstName(block.courier.name) || block.courier.name),
    [panel],
  );
  const cardReady: CardReady = useMemo(
    () => ({ view: ready, mode: clockConfig.mode, online, freeCouriers, courierName }),
    [clockConfig.mode, courierName, freeCouriers, online, ready],
  );
  const readyHandlers: ReadyHandlers = useMemo(
    () => ({
      confirm: (card, via) => void confirmReady(card, via),
      undo: (card) => void undoReady(card.key),
      snooze: (card, via) => void snooze(card, via),
      unsnooze: (card) => void unsnooze(card),
      markAll: (card) => void confirmReady(card, "sheet"),
    }),
    [confirmReady, snooze, undoReady, unsnooze],
  );
  // As entregas da loja que esperam o pronto: o Despachar e o motoboy livre dizem.
  const awaitingOwn = useMemo(() => awaitingOwnDelivery(board.prep), [board.prep]);
  const dueCount = board.prep.filter((card) => card.inGroup).length;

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
  /*
   * A JANELA DE 24 H ANDA A CADA 5 MIN (Integrar, 16/11/2026). A chave das 4
   * consultas leva o inicio da janela; quando ele anda, a consulta nova mostra a
   * resposta da janela anterior (placeholder), buscando e sem hora propria, e o
   * estado remoto chamava isso de "Atualizacao pendente -- dado anterior
   * preservado": a faixa piscava a cada 5 minutos (e quebrava em 3 linhas a
   * 768). Cinco minutos numa janela de 24 h e a mesma resposta: vale a hora da
   * leitura anterior daquele status, e o "desatualizado" segue os 60 s.
   */
  const ordersReadAt = useRef(new Map<string, number>());
  const stateSignals = [
    ...(
      [
        ["SENT", sentQuery],
        ["IN_PREPARATION", preparingQuery],
        ["PARTIALLY_READY", partialQuery],
        ["READY", readyQuery],
      ] as const
    ).map(([status, query]): typeof sentQuery => {
      if (!query.isPlaceholderData) {
        if (query.dataUpdatedAt > 0) ordersReadAt.current.set(status, query.dataUpdatedAt);
        return query;
      }
      const at = ordersReadAt.current.get(status) ?? 0;
      return at > 0 ? { ...query, isPlaceholderData: false, dataUpdatedAt: at } : query;
    }),
    ...remoteSignals.slice(4),
  ];
  // O vazio da Tela de Tudo e por coluna ("Nenhum pedido novo", "Cozinha
  // livre"): a moldura nunca troca o quadro inteiro por um aviso de vazio.
  const remoteState = deriveRemoteDataState({
    signals: stateSignals,
    hasData,
    isEmpty: false,
    online,
    staleAfterMs: STALE_AFTER_MS,
  });
  const updatedAt = oldestRemoteUpdate(stateSignals);
  useEffect(() => {
    onRemoteStateChange?.("tudo", remoteState, updatedAt);
  }, [onRemoteStateChange, remoteState, updatedAt]);
  const retry = () => Promise.all(remoteSignals.map((query) => query.refetch()));

  /* ------------------------------ Movimento ------------------------------ */

  const flipEvent = useMemo(
    () =>
      [
        ...board.novos.map((card) => `${card.key}@n`),
        // Subir ao grupo (deu o tempo) tambem e mudar de lugar: o cartao desliza.
        ...board.prep.map((card) => `${card.key}@p${card.inGroup ? "g" : ""}`),
        ...board.ready.map((card) => `${card.key}@r`),
        ...panel.blocks.flatMap((block) => [
          `${block.courier.id}:${block.phase}`,
          ...block.stops.map((stop) => `${stop.delivery.id}@s${stop.done ? "d" : ""}`),
          ...block.queue.map((stop) => `${stop.delivery.id}@q`),
        ]),
      ].join("|"),
    [board, panel],
  );
  // A volta da aba oculta entra na chave de leiaute: o que mudou com ela
  // escondida aparece no lugar, sem deslize.
  useTudoFlip(
    boardRef,
    flipEvent,
    `${picking ? 1 : 0}:${mobileTab}:${search}:${tick.resumeEpoch}`,
    // O cartao que chegou sob o dedo so aceita toque depois do pouso e da guarda.
    (ids, slideMs) => armPosition(ids, slideMs + READY_ARM_MS),
  );

  /*
   * VISTO AO VIVO (espec. 7): quem sobe ao grupo fica nomeado no "+ N" por
   * 2,4 s quando a coluna o esconde. No movimento reduzido nada desliza: quem
   * mudou de lugar ganha o contorno de 2 px por 1,4 s -- ambar ao vencer (e ao
   * passar do prazo), verde ao chegar a Prontos. A primeira carga e a volta da
   * aba oculta mostram o estado final, sem marca.
   */
  const lastBoard = useRef<{ board: TudoBoard; epoch: number } | null>(null);
  useEffect(() => {
    const before = lastBoard.current;
    lastBoard.current = { board, epoch: tick.resumeEpoch };
    if (!before || before.board === board || before.epoch !== tick.resumeEpoch) return;
    const was = new Map(before.board.prep.map((card) => [card.key, card]));
    const rose = board.prep
      .filter((card) => card.inGroup && was.get(card.key)?.inGroup === false)
      .map((card) => card.key);
    rise(rose, true);
    if (!prefersReducedMotion()) return;
    const late = board.prep
      .filter((card) => {
        const old = was.get(card.key);
        return card.inGroup && card.due === "overdue" && Boolean(old?.inGroup) && old?.due !== "overdue";
      })
      .map((card) => card.key);
    outline([...rose, ...late], "warn");
    outline(
      board.ready.filter((card) => was.has(card.key)).map((card) => card.key),
      "ok",
    );
  }, [board, outline, rise, tick.resumeEpoch]);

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
  // "Confirmar pronto (N)": todos devem estar prontos e esta pessoa confirma
  // todos. Senao, o porque: o fogo misturado, ou quem cuida da praca confirma.
  const bulkReady = selectionConfirm(selectedCards, readyCan);
  const bulkReadyWhy =
    bulkReady.why ??
    (!bulkReady.confirm &&
    selectedCards.length > 0 &&
    selectedCards.every((card) => card.inGroup && card.confirmable)
      ? (selectedCards.map((card) => confirmWhyOf(card, readyCan)).find((why) => why !== null) ?? null)
      : null);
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

  // A parte preguicosa dos textos do pronto chega no ocioso: a folha, a recusa
  // e o resultado do lote ja a encontram (nunca chave crua).
  useEffect(() => {
    const warm = () => void ensureTudoReadyLocale().catch(() => undefined);
    if (window.requestIdleCallback) {
      const handle = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(warm, 1_500);
    return () => window.clearTimeout(handle);
  }, []);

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
   * O DETALHE DO PEDIDO. Aberto de um cartao do grupo, a folha anda em
   * sequencia ("Deve estar pronto · 1 de 3") pelos cartoes do grupo como
   * estavam no toque. A parte preguicosa dos textos chega antes de a folha
   * abrir (sem chave crua); se ela falhar, a folha abre como antes.
   */
  const openDetail = useCallback(
    (card: TudoCard) => {
      const seq =
        card.stage === "prep" && card.inGroup
          ? board.prep.filter((entry) => entry.inGroup).map((entry) => entry.key)
          : null;
      const show = () => setSheet({ kind: "detail", key: card.key, seq });
      if (tudoReadyLocaleLoaded() || !(card.clock || card.readyHow)) show();
      else void ensureTudoReadyLocale().then(show, show);
    },
    [board.prep],
  );
  // Da linha do Despachar e do motoboy livre: fecha a folha, vai a Preparando
  // e acende o contorno dos cartoes que esperam a confirmacao.
  const showAwaiting = useCallback(
    (cards: readonly TudoCard[]) => {
      setSheet(null);
      outline(
        cards.map((card) => card.key),
        "warn",
      );
      setMobileTab("prep");
    },
    [outline],
  );

  /*
   * Cada botao com a MESMA permissao que o servidor cobra:
   *  - recusar do iFood/canal: `order.item.cancel` (channel-orders.controller);
   *    recusar do link: quem ve a caixa de entrada (`order.create`);
   *  - despachar: atribuir E dar o "Saiu" (sem o segundo, o pedido ficaria na
   *    fila e o "Saiu" voltaria 403);
   *  - entregar ao cliente: a permissao de CADA praca pronta do pedido
   *    (cozinha e bar sao rotas diferentes);
   *  - confirmar o pronto: a permissao de CADA praca viva (`confirmWhyOf`).
   */
  const cardAbilities = useCallback(
    (card: TudoCard): CardAbilities => {
      const lanes = new Set(
        card.tickets.filter((ticket) => ticket.status === "READY").map(ticketLane),
      );
      const why = confirmWhyOf(card, readyCan);
      return {
        accept: canAcceptCard(card),
        reject: card.ticketId ? access.reviewLink : access.cancel,
        dispatch: access.delivery && access.assign && access.dispatch,
        handOff:
          lanes.size > 0 &&
          (!lanes.has("kitchen") || access.kitchenReady) &&
          (!lanes.has("bar") || access.barReady),
        notify: access.notifyReady,
        confirm: why === null,
        confirmWhy: why,
      };
    },
    [access, canAcceptCard, readyCan],
  );

  const cardHandlers: CardHandlers = useMemo(
    () => ({
      open: openDetail,
      toggle,
      accept: (card) => void actions.accept(card),
      reject: (card) => setSheet({ kind: "cancel", keys: [card.key] }),
      // Agir no recem-confirmado devolve ele a ordem de Prontos.
      dispatch: (card) => {
        releaseTop(card.key);
        setSheet({ kind: "dispatch", deliveryIds: card.deliveryId ? [card.deliveryId] : [], courierId: null });
      },
      handOff: (card) => {
        releaseTop(card.key);
        // Mesa paga no fim (a conta segue aberta por natureza): servir nao
        // pergunta nada. Balcao e retirada com saldo avisam antes; pago no
        // link (mesmo com a conta sem o registro) nao deve nada.
        if (card.kind !== "table" && !card.prepaid && card.remainingCents !== null && card.remainingCents > 0) {
          setSheet({ kind: "handOff", key: card.key });
        } else {
          void actions.handOff(card);
        }
      },
      notifyIfood: (card) => {
        releaseTop(card.key);
        void actions.notifyIfood(card);
      },
      ...readyHandlers,
    }),
    [actions, openDetail, readyHandlers, releaseTop, toggle],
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
        if (stop.card) openDetail(stop.card);
      },
      settle: (delivery) => setSheet({ kind: "settle", deliveryId: delivery.id }),
      swap: (deliveries) => setSheet({ kind: "swap", deliveryIds: deliveries.map((delivery) => delivery.id) }),
      remove: (deliveries) => setSheet({ kind: "remove", deliveryIds: deliveries.map((delivery) => delivery.id) }),
      cancel: (card) => setSheet({ kind: "cancel", keys: [card.key] }),
      toggle,
    }),
    [onGoTo, openDetail, toggle],
  );

  /* ------------------------------ Desenho -------------------------------- */

  const renderCard = useCallback(
    (card: TudoCard, index: number, inSheet = false) => (
      <TudoCardView
        key={`${card.key}:${card.stage}`}
        card={card}
        now={now}
        lead={!inSheet && index === 0}
        // Na folha "ver todos" o Selecionar continua (prototipo aprovado,
        // H5a-2): caixa em cada cartao, sem as acoes avulsas; o toque marca.
        picking={picking}
        picked={selected.has(card.key)}
        busy={actions.busy.has(card.key)}
        feedback={actions.feedback.get(card.key)}
        dimmed={Boolean(search) && !cardMatches(card, search)}
        abilities={cardAbilities(card)}
        handlers={cardHandlers}
        ready={cardReady}
        outline={outlines.get(card.key) ?? null}
      />
    ),
    [actions.busy, actions.feedback, cardAbilities, cardHandlers, cardReady, now, outlines, picking, search, selected],
  );

  const revision = (cards: readonly TudoCard[]) =>
    `${cards.map((card) => card.key).join(",")}|${picking}|${actions.busy.size}|${actions.feedback.size}|${ready.revision}`;

  const partial = (statuses: readonly string[]) => {
    const rows = truncated.filter((row) => statuses.includes(row.status));
    if (rows.length === 0) return null;
    const shown = rows.reduce((sum, row) => sum + row.shown, 0);
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return t("tudo.columns.partial", { shown, total });
  };

  const pause = hoursQuery.data?.pause ?? null;
  const pausedUntil = pause && Date.parse(pause.until) > now ? pause.until : null;
  // Os canais na barra: a loja online (este link) mais as lojas dos parceiros.
  const linkReady = hasStorefront && access.storefrontPause && Boolean(hoursQuery.data);
  const channels = useTudoChannels({
    token,
    enabled: access.channels,
    canManagePartners: access.partners,
    hasStorefront: linkReady,
    linkPausedUntil: pausedUntil,
    nowMs: now,
    pauseLink: actions.pauseStore,
    errorText: actions.errorText,
  });
  const showChannels = access.channels && channels.ready && channels.channels.length > 0;
  // O numero da barra: so os produtos fora de venda, nunca o cardapio inteiro.
  const soldOutQuery = useQuery({
    queryKey: ["products", "tudo", "unavailable"],
    queryFn: () => api.products(token as string, { isActive: true, isAvailable: false }),
    enabled: Boolean(token && access.soldOut),
    refetchInterval: SLOW_POLL_MS,
    refetchIntervalInBackground: false,
  });
  const unavailable = soldOutQuery.data ?? NO_PRODUCTS;
  const config = storefrontQuery.data;
  // O prazo que o cliente LE: o preparo mais o caminho da entrega.
  const leadTime =
    hasStorefront && access.pause && config
      ? {
          min: config.prepMinutesMin + config.deliveryExtraMinutes,
          max: config.prepMinutesMax + config.deliveryExtraMinutes,
        }
      : null;
  const [barPanel, setBarPanel] = useState<{ name: TudoBarPanel; anchor: HTMLElement } | null>(null);
  // A dica da coluna Novos diz o que esta chegando: com os canais na barra, ela
  // fala de todos eles; sem o retrato das lojas, so do link, como antes.
  const novosHint = !showChannels
    ? {
        // O mesmo que `store?.paused`, que so e montado mais abaixo.
        text: linkReady && pausedUntil ? t("tudo.columns.novosHintPaused") : t("tudo.columns.novosHint"),
        warn: Boolean(linkReady && pausedUntil),
      }
    : channels.pending
      ? { text: t("tudo.columns.novosHintPending"), warn: true }
      : channels.pill.kind === "open"
        ? { text: t("tudo.columns.novosHint"), warn: false }
        : channels.pill.kind === "allPaused" || channels.pill.kind === "idle"
          ? { text: t("tudo.columns.novosHintStopped"), warn: true }
          : { text: t("tudo.columns.novosHintPartial"), warn: true };
  const closePanel = useCallback((restoreFocus: boolean) => {
    setBarPanel((current) => {
      if (restoreFocus) current?.anchor.focus({ preventScroll: true });
      return null;
    });
  }, []);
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

  // Preparando: o pouso do Novo pedido fica acima do grupo; o divisor "no
  // fogo" separa o grupo do resto, so quando existem os dois.
  const prepLeadAt =
    board.prep.length > 0 && board.prep[0].key === actions.landed && !board.prep[0].inGroup ? 1 : 0;
  const prepRest = board.prep.findIndex((card, index) => index >= prepLeadAt && !card.inGroup);
  const prepDividerAt = prepRest > prepLeadAt ? prepRest : null;

  const columns: Array<{
    id: ColumnId;
    cards: TudoCard[];
    title: string;
    hint: string;
    hintTone?: "warn";
    empty: string;
    partial: string | null;
    lead?: (hidden: ReadonlySet<string>) => ReactNode;
    leadAt?: number;
    dividerAt?: number | null;
    more?: (hidden: ReadonlySet<string>) => ReactNode;
    fresh?: readonly string[];
  }> = [
    {
      id: "novos",
      cards: board.novos,
      title: t("tudo.columns.novos"),
      hint: novosHint.text,
      hintTone: novosHint.warn ? "warn" : undefined,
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
      // "Deve estar pronto · 3" com o "Confirmar os 3" (so os A VISTA).
      lead: (hidden) => (
        <ReadyGroupHead
          cards={board.prep}
          hidden={hidden}
          can={readyCan}
          ready={cardReady}
          picking={picking}
          onConfirmAll={(cards) => void confirmMany(cards, "batch")}
          onUndoAll={() => void undoAll()}
        />
      ),
      leadAt: prepLeadAt,
      dividerAt: prepDividerAt,
      // "+ 2 a confirmar · ver todos" (ambar), com o nome de quem acabou de subir.
      more: (hidden) => (
        <ReadyMore
          cards={board.prep}
          hidden={hidden}
          riserName={
            board.prep.find((card) => card.inGroup && hidden.has(card.key) && risers.has(card.key))?.name || null
          }
          onShowAll={() => setSheet({ kind: "list", column: "prep" })}
        />
      ),
    },
    {
      id: "ready",
      cards: board.ready,
      title: t("tudo.columns.ready"),
      hint: t("tudo.columns.readyHint"),
      empty: t("tudo.columns.readyEmpty"),
      partial: partial(["READY"]),
      // Recem-confirmado escondido: "2 acabaram de chegar" e o "+ N" verde com o nome.
      fresh: hints.readyTop,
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

  /** "Deve estar pronto · 1 de 3": o anterior e o proximo pulam quem ja saiu do quadro. */
  const seqOf = (key: string, seq: readonly string[] | null | undefined): ReadySheetSeq | null => {
    const index = seq ? seq.indexOf(key) : -1;
    if (!seq || index < 0) return null;
    const step = (keys: readonly string[]) => {
      const target = keys.find((entry) => board.byKey.has(entry));
      return target ? () => setSheet({ kind: "detail", key: target, seq }) : null;
    };
    return {
      index,
      total: seq.length,
      onPrev: step(seq.slice(0, index).reverse()),
      onNext: step(seq.slice(index + 1)),
    };
  };

  /*
   * A barra do Selecionar: no topo e, com a folha "ver todos" aberta, tambem
   * no pe dela (prototipo aprovado, H5a-2), com os mesmos gestos.
   */
  const acceptSelected = async () => {
    if (bulkBusy) return;
    setBulkBusy(true);
    const cards = selectedCards.filter((card) => card.stage === "new");
    const result = await actions.acceptMany(cards);
    setBulkBusy(false);
    if (result.failures.length > 0) showResult(t("tudo.selection.accept", { count: cards.length }), result);
    else endPicking();
  };
  const confirmSelected = () => {
    // Na ordem de Preparando, com a mesma espera de 5 s do lote.
    const cards = board.prep.filter((card) => selected.has(card.key));
    endPicking();
    void confirmMany(cards, "selection");
  };
  const selectionBar = {
    count: selectedCards.length,
    actions: bulk,
    busy: bulkBusy,
    confirm: { can: bulkReady.confirm && online, why: bulkReadyWhy },
    onDispatch: () =>
      setSheet({
        kind: "dispatch",
        deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
        courierId: null,
      }),
    onSwap: () =>
      setSheet({
        kind: "swap",
        deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
      }),
    onRemove: () =>
      setSheet({
        kind: "remove",
        deliveryIds: selectedCards.map((card) => card.deliveryId).filter((id): id is string => Boolean(id)),
      }),
    onCancel: () => setSheet({ kind: "cancel", keys: selectedCards.map((card) => card.key) }),
    onDone: endPicking,
  };

  const renderSheet = () => {
    if (!sheet) return null;
    switch (sheet.kind) {
      case "detail": {
        // Segurando o "Pronto" no lugar, o cartao e a copia de Preparando.
        const card = board.prep.find((entry) => entry.key === sheet.key) ?? board.byKey.get(sheet.key);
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
            ready={cardReady}
            readyHandlers={readyHandlers}
            seq={seqOf(card.key, sheet.seq)}
            now={now}
            onClose={closeSheet}
            onAccept={async () => {
              if (await actions.accept(card)) closeSheet();
            }}
            onReject={() => setSheet({ kind: "cancel", keys: [card.key] })}
            onDispatch={() => {
              releaseTop(card.key);
              setSheet({ kind: "dispatch", deliveryIds: card.deliveryId ? [card.deliveryId] : [], courierId: null });
            }}
            onHandOff={() => {
              releaseTop(card.key);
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
        const render = (card: TudoCard, index: number) => renderCard(card, index, true);
        return (
          <TudoListSheet
            title={column.title}
            count={column.cards.length}
            onClose={closeSheet}
            // Com o Selecionar ligado, a folha abre em modo de selecao, com a
            // barra das acoes no pe (H5a-2). Aceitar e Confirmar fecham a folha.
            subtitle={picking ? t("tudo.sheet.list.picking") : undefined}
            footer={
              picking ? (
                <TudoSelectionBar
                  {...selectionBar}
                  placement="sheet"
                  onAccept={() => {
                    closeSheet();
                    void acceptSelected();
                  }}
                  onConfirm={() => {
                    closeSheet();
                    confirmSelected();
                  }}
                />
              ) : undefined
            }
          >
            {/* Preparando: "Deve estar pronto (N)" e "No fogo (M)", com os mesmos cartoes. */}
            {column.id === "prep" ? (
              <ReadyListSections cards={column.cards} mode={clockConfig.mode} render={render} />
            ) : (
              column.cards.map((card, index) => render(card, index))
            )}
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
            awaiting={awaitingOwn}
            onShowAwaiting={(card) => showAwaiting([card])}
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
            canCloseWithoutCode={access.waiveCode}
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
              dueCount={awaitingOwn.length}
              onShowDue={() => showAwaiting(awaitingOwn)}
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

  /*
   * DEPOIS DO "PRONTO" NA FOLHA (espec. 3.4): ela passa ao proximo do grupo
   * que ainda deve estar pronto ("2 de 3"); no ultimo, ou aberta fora do
   * grupo, fecha sozinha. O novo Confirmar so aceita toque depois de 300 ms
   * (a folha arma ao trocar de pedido).
   */
  const sheetFlash = sheet?.kind === "detail" && ready.flash.get(sheet.key) === "done" ? sheet.key : null;
  const flashedRef = useRef<string | null>(null);
  useEffect(() => {
    if (sheetFlash) {
      flashedRef.current = sheetFlash;
      return;
    }
    const done = flashedRef.current;
    flashedRef.current = null;
    if (!done || sheet?.kind !== "detail" || sheet.key !== done) return;
    const seq = sheet.seq ?? [];
    const at = seq.indexOf(done);
    const next = [...seq.slice(at + 1), ...seq.slice(0, Math.max(0, at))].find((key) => {
      const card = board.byKey.get(key);
      return card?.stage === "prep" && card.inGroup;
    });
    setSheet(next ? { kind: "detail", key: next, seq } : null);
  }, [board, sheet, sheetFlash]);

  const sideVisible = access.delivery || access.tables;

  /*
   * O PEDIDO EM FOCO (a Central): abre o detalhe uma vez por pedido e leva ao
   * cartao (no celular, a aba dele). Fora do quadro, depois de tudo
   * responder, nada -- e nunca abre mais tarde, de surpresa.
   */
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusOrderId || focusedRef.current === focusOrderId) return;
    const card = board.byKey.get(`order:${focusOrderId}`) ?? board.byKey.get(`awaiting:${focusOrderId}`);
    if (!card) {
      if (hasData) focusedRef.current = focusOrderId;
      return;
    }
    focusedRef.current = focusOrderId;
    if (card.stage === "new") setMobileTab("novos");
    else if (card.stage === "prep" || card.stage === "ready") setMobileTab(card.stage);
    else if (sideVisible) setMobileTab("side");
    openDetail(card);
    // A tela nao rola: so traz o cartao para a vista onde a coluna permite.
    window.setTimeout(() => {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-tudo-flip="${card.key}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
    }, 120);
  }, [board, focusOrderId, hasData, openDetail, sideVisible]);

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
        <TudoSelectionBar {...selectionBar} onAccept={() => void acceptSelected()} onConfirm={confirmSelected} />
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
          onStartPicking={() => {
            // O painel aberto fecha de vez: ele nao volta sozinho ao sair do Selecionar.
            setBarPanel(null);
            setPicking(true);
          }}
          onPause={(minutes) => void actions.pauseStore(minutes)}
          channels={
            showChannels
              ? {
                  list: channels.channels,
                  pill: channels.pill,
                  pending: channels.pending,
                  // "Tente de novo" so quando tentar de novo adianta: a pausa de
                  // outra origem (`foreign`) avisa na linha do canal, no painel.
                  failed: [...channels.issues.values()].some((issue) => issue.kind !== "foreign"),
                  onUndo: channels.undo,
                }
              : null
          }
          panel={barPanel?.name ?? null}
          onPanel={(name, anchor) => setBarPanel((current) => (current?.name === name ? null : { name, anchor }))}
          onWarmPanels={warmTudoPanels}
          soldOut={access.soldOut && soldOutQuery.data ? unavailable.length : null}
          leadTime={leadTime}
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
            // "Preparando, 8, 2 devem estar prontos": o ponto ambar e so visual.
            aria-label={
              tab.id === "prep" && dueCount > 0
                ? t("tudo.ready.tab.dueAria", { label: tab.label, total: tab.count, count: dueCount })
                : undefined
            }
            onClick={() => setMobileTab(tab.id)}
          >
            {tab.label}
            {tab.id === "prep" && dueCount > 0 ? <i className="tudo-tab-dot" aria-hidden="true" /> : null}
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
              lead={column.lead}
              leadAt={column.leadAt}
              dividerAt={column.dividerAt}
              more={column.more}
              fresh={column.fresh}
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
                  dueCount={awaitingOwn.length}
                  onShowDue={() => showAwaiting(awaitingOwn)}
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

      {/* A barra do polegar (celular, so sem tela na cozinha): fora da aba
          Preparando, onde o mesmo pedido ja tem o proprio Confirmar. Mora na
          altura medida da tela, que continua sem rolar. */}
      {ordersOn && clockConfig.mode === "clock" && mobileTab !== "prep" ? (
        <TudoThumb
          cards={board.prep}
          now={now}
          can={readyCan}
          ready={cardReady}
          handlers={readyHandlers}
          quiet={(mobileTab === "novos" && board.novos.length > 0) || (mobileTab === "ready" && board.ready.length > 0)}
          onShowPrep={() => setMobileTab("prep")}
        />
      ) : null}

      <DialogPresence>{sheetNode}</DialogPresence>

      {barPanel && token && !picking ? (
        <Suspense fallback={null}>
          <TudoPanels
            name={barPanel.name}
            anchor={barPanel.anchor}
            onClose={closePanel}
            token={token}
            channels={channels}
            canPauseLink={access.pause}
            unavailable={unavailable}
            config={config}
            errorText={actions.errorText}
          />
        </Suspense>
      ) : null}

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
