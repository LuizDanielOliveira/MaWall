import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ModifierGroup, type OrderCustomerSuggestion, type PaymentMethod, type Product, type RestaurantTable } from "../../../lib/api";
import { invalidateDeliveryQueries } from "../../../realtime/delivery-query-invalidation";
import { useBranchSettingsContext } from "../../../app/use-branch-settings-context";
import { useOperationalFlags } from "../../../lib/use-operational-flags";
import { useAuth } from "../../../auth/use-auth";
import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { isCashRegisterRequired } from "../../../lib/payment-error-code.js";
import { operatorErrorMessage } from "../../../lib/operator-error";
import { panelChangeLimit } from "../../../components/orders/payment-choice";
import { flyTo } from "../../../ui/fly-to";
import { formatCurrency, formatTime } from "../../../ui/formatters";
import {
  addTableItem,
  createDelivery,
  createDirect,
  createTableOrder,
  fixedKey,
  INTAKE_FEATURE,
  intakeContext,
  NO_INTAKE_CONTEXT,
  openTable,
  releaseKey,
  resumeTableBill,
  sendTableOrder,
  sessionBill,
  sessionOrders,
} from "../api/novo-pedido-client";
import { novoPedidoAbilities, type NovoPedidoAbilities } from "../model/abilities";
import type { SectionAccessContext } from "../../../lib/section-access";
import {
  addLine,
  frozenSent,
  isFrozen,
  newDraft,
  randomKey,
  reduceDraft,
  type Channel,
  type Draft,
  type Line,
  type LineProblem,
  type Owner,
  type SentBody,
} from "../model/draft";
import {
  dropDraft,
  createdCode,
  heldCount,
  heldKey,
  markCreated,
  whereIs,
  heldVersion,
  holdDraft,
  discardDraft,
  saveLive,
  subscribeHeld,
  takeDraft,
} from "../model/draft-store";
import {
  ALL,
  brandsOfProduct,
  catalogEntries,
  inBrand,
  sellableIds,
  type CatalogEntry,
} from "../model/catalog-model";
import {
  buildMissing,
  choicesOf,
  describeChoices,
  unitPrice,
} from "../model/builder-model";
import { deliveryBody, deliveryIdentity, directBody, directIdentity } from "../model/payload";
import {
  addressOf,
  clientDone,
  composeAddress,
  deliveryFee,
  EMPTY_ADDRESS,
  needsApproxCheck,
  needsNumber,
  placeFromSaved,
  pointOf,
  unconfirmed,
  type DeliveryAddress,
  type Place,
  type Point,
} from "../model/entrega";
import { rememberPlace } from "../model/recent-places";
import { formatPhone } from "../model/phone";
import {
  billLocked,
  draftItemIds,
  foreignIds,
  foreignLines,
  mesaIdentity,
  mesaStarted,
  newMesa,
  PEOPLE_MAX,
  PEOPLE_MIN,
  pendingLines,
  reopenAtSend,
  billLines as billLinesOf,
  centsToBill,
  projectBill,
  sessionLines,
  sortTables,
  tableItemBody,
  tableSendBody,
  tableView,
  type TableProgress,
} from "../model/mesa";
import { classifyError } from "../model/refusal";
import {
  cashAmountToRegister,
  changeDue,
  chargesNow,
  hasContent,
  missing as missingOf,
  primaryLabel,
  totalOf,
  itemCount,
  pickupWhoDone,
  deliveryClientMissing,
  onlyDigits,
} from "../model/rules";
import type { KeyBridge } from "./use-modal-keys";
import {
  modeFor,
  type Actions,
  type BuildState,
  type IntakeState,
  type Mode,
  type Np,
  type Pop,
  type Ui,
  type FocusTarget,
} from "../np-context";

/*
 * O CONTROLE DO MODAL: rascunho, tela, dados e acoes. A tela (`*.tsx`) so
 * desenha o que esta aqui. Comentario sem acento (catraca de i18n).
 */

export type NovoPedidoOutcome =
  | { kind: "held" | "empty" | "discarded" }
  | {
      kind: "created";
      orderId: string;
      code: string;
      channel: Channel;
      tone: "ok" | "warn";
      feedback: string;
    };

export type NovoPedidoProps = {
  token: string;
  owner: Owner;
  /** As permissoes da sessao: as abas e o "Cobrar agora" saem dos manifestos. */
  accessContext?: SectionAccessContext;
  /** Decisao pronta (testes); sem ela, sai de `accessContext`. */
  abilities?: NovoPedidoAbilities;
  /** Retomar este rascunho em espera (em vez de abrir um novo). */
  resumeKey?: string | null;
  onClose: (outcome: NovoPedidoOutcome) => void;
};

/** O ultimo canal usado nesta aba: o modal abre nele. */
let lastChannel: Channel = "balcao";

/**
 * Abre no passo 1: entrega sem cliente pronto, mesa sem mesa escolhida e,
 * no modo largo (prototipo aprovado), retirada sem "para quem".
 */
function needsStep1(draft: Draft, mode: Mode) {
  if (draft.channel === "entrega") return !clientDone(draft);
  if (draft.channel === "mesa") return !draft.table;
  if (draft.channel === "retirada") return mode === "wide" && !pickupWhoDone(draft);
  return false;
}

const INITIAL_UI: Ui = {
  view: "menu",
  tab: "menu",
  category: ALL,
  query: "",
  page: 0,
  pageDir: 1,
  hl: 0,
  build: null,
  pop: null,
  popAnchor: null,
  removed: null,
  brandUndo: null,
  tileWarn: null,
  noteOpen: false,
  whoOpen: false,
  qtyKey: null,
  fresh: null,
  tick: null,
  recheck: null,
  walletAsk: false,
  walletReason: "",
  holdFailed: false,
  notice: null,
  cartFull: null,
  phoneSwap: null,
  outForbidden: false,
  tableQuery: "",
  tablePage: null,
};

/** Recusa do servidor (4xx): tentar de novo sozinho nao muda nada. */
function clientRefusal(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

const PAY_METHOD: Record<string, PaymentMethod> = {
  dinheiro: "CASH",
  pix: "PIX_EXTERNAL",
  // Vale: registrado como a Conta e o Vender registram (metodo VOUCHER).
  vale: "VOUCHER",
};

/** O foco pendente vale enquanto o pedaco do passo chega (rede lenta). */
const PENDING_FOCUS_MS = 5_000;

/**
 * O alvo do foco: um seletor, ou o primeiro de uma lista em ordem de
 * preferencia que existe, nao esta desabilitado e recebe foco (63).
 */
function focusable(root: HTMLElement | null | undefined, target: FocusTarget): HTMLElement | null {
  if (!root) return null;
  if (typeof target === "string") return root.querySelector<HTMLElement>(target);
  for (const selector of target) {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) continue;
    if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
    if (!element.matches("input, button, select, textarea, a[href], [tabindex]")) continue;
    return element;
  }
  return null;
}

/** Onde cada falta do passo 1 leva o foco (goClient e o Enter do passo). */
const CLIENT_FOCUS: Record<string, FocusTarget> = {
  phone: "#np-phone",
  name: "#np-name",
  addr: "#np-addr",
  num: "#np-num",
  approx: "#np-approx",
  confirm: "#np-confirm",
  quote: ["#np-quote-retry", "#np-phone"],
  out: "#np-out-first",
  reason: "#np-reason",
  table: [".np-table[aria-checked='true']", "#np-table-first"],
  reopen: "#np-reopen",
  foreign: "#np-together",
};

export function useNovoPedido(
  props: NovoPedidoProps,
  dialogRef: RefObject<HTMLElement | null>,
  keys: RefObject<KeyBridge>,
): Np {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { settings } = useBranchSettingsContext();
  const lens = useBrandLens();
  const auth = useAuth();
  const streetSale = auth.user?.operationalView === "STREET";
  const { token } = props;
  // Regras da filial que o operador precisa: as do Vender (flags operacionais,
  // abertas a quem opera, sem `settings.view`).
  const flags = useOperationalFlags(token);
  const contextAbilities = useMemo(
    () => novoPedidoAbilities(props.accessContext ?? {}),
    [props.accessContext],
  );
  const abilities = props.abilities ?? contextAbilities;
  const ownerRef = useRef(props.owner);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  const [mode, setMode] = useState<Mode>(() => modeFor(window.innerWidth));
  useEffect(() => {
    const onResize = () => setMode(modeFor(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const channels = useMemo<Channel[]>(
    () => ["balcao", "retirada", ...(abilities.delivery ? (["entrega"] as const) : []), ...(abilities.table ? (["mesa"] as const) : [])],
    [abilities.delivery, abilities.table],
  );

  const [draft, dispatch] = useReducer(reduceDraft, null, () => {
    const owner = ownerRef.current;
    const resumed = props.resumeKey ? takeDraft(owner, props.resumeKey) : null;
    if (resumed) return resumed;
    const start = lastChannel === "balcao" || lastChannel === "retirada" || channels.includes(lastChannel) ? lastChannel : "balcao";
    return newDraft({
      owner,
      channel: start,
      brandId: lens.enabled ? lens.activeBrandId : null,
    });
  });
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const [ui, setUiState] = useState<Ui>(() =>
    needsStep1(draft, modeFor(window.innerWidth)) ? { ...INITIAL_UI, tab: "client" } : INITIAL_UI,
  );
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const setUi = useCallback((patch: Partial<Ui> | ((ui: Ui) => Partial<Ui>)) => {
    setUiState((current) => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) }));
  }, []);

  /* ----------------------------- persistencia ----------------------------- */

  const closedRef = useRef(false);
  // Desmontado sem fechar (o host saiu da tela, a permissao caiu): o rascunho
  // ja foi para a espera; o envio em voo nao o grava mais como vivo nem cobra.
  const unmountedRef = useRef(false);
  // Esta aba ja gravou este rascunho (sumir do aparelho depois e obra de outra).
  const persistedRef = useRef(Boolean(props.resumeKey));
  /** O rascunho continua desta aba: aberto, com conteudo, nada concluido. */
  const isLive = useCallback(
    (current: Draft) =>
      !closedRef.current &&
      !unmountedRef.current &&
      hasContent(current) &&
      current.submit.state !== "ok" &&
      current.submit.state !== "elsewhere",
    [],
  );
  /** A outra aba criou, abriu ou apagou este rascunho: congela e diz. */
  const leftElsewhere = useCallback(
    (where: "created" | "taken" | "dropped", code: string | null) => {
      dispatch({
        type: "submit",
        submit: { state: "elsewhere", where, tries: draftRef.current.submit.tries, ...(code ? { msg: code } : {}) },
      });
      setUi({ pop: null, popAnchor: null });
    },
    [setUi],
  );
  const keepLive = useCallback(
    (current: Draft) => {
      if (saveLive(current) === "taken") leftElsewhere("taken", null);
      else persistedRef.current = true;
    },
    [leftElsewhere],
  );
  /** Gravar o rascunho no meio de um envio: vivo, ou em espera se a tela saiu. */
  const persist = useCallback(
    (next: Draft) => {
      if (closedRef.current || unmountedRef.current) holdDraft(next);
      else keepLive(next);
    },
    [keepLive],
  );
  useEffect(() => {
    if (closedRef.current) return;
    const timer = window.setTimeout(() => {
      if (closedRef.current || unmountedRef.current || draft.submit.state === "ok" || draft.submit.state === "elsewhere") return;
      if (hasContent(draft)) keepLive(draft);
      else {
        dropDraft(ownerRef.current, draft.key);
        persistedRef.current = false;
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draft, keepLive]);
  useEffect(() => {
    // Batimento: o rascunho aberto continua "desta aba" para as outras.
    const beat = window.setInterval(() => {
      const current = draftRef.current;
      if (isLive(current)) keepLive(current);
    }, 10_000);
    // Recarregar: o rascunho vai para a espera ja (a aba nova mostra
    // "Retomar" na hora). Pagina guardada pelo navegador ("voltar"): viva.
    const hide = (event: PageTransitionEvent) => {
      const current = draftRef.current;
      if (!isLive(current)) return;
      if (event.persisted) keepLive(current);
      else holdDraft(current);
    };
    const show = (event: PageTransitionEvent) => {
      const current = draftRef.current;
      if (event.persisted && isLive(current)) keepLive(current);
    };
    // Outra aba criou, abriu ou apagou ESTE rascunho: congela aqui.
    const owner = ownerRef.current;
    const prefix = heldKey(owner);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && !event.key.startsWith(prefix)) return;
      const current = draftRef.current;
      if (closedRef.current || current.submit.state === "ok" || current.submit.where === "created") return;
      const code = createdCode(owner, current.key);
      const where = code ? "created" : whereIs(owner, current.key);
      // Ja congelado (aberto ou apagado la): so a noticia de criado muda o texto.
      if (current.submit.state === "elsewhere" && where !== "created") return;
      if (where === "here" || (where === "gone" && !persistedRef.current)) return;
      leftElsewhere(where === "gone" ? "dropped" : where, code);
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(beat);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("storage", onStorage);
    };
  }, [isLive, keepLive, leftElsewhere]);
  useEffect(() => {
    // Desmontar sem fechar (o host saiu, a permissao caiu): o rascunho vai
    // para a espera, nunca fica "vivo" escondido. No modo estrito do React
    // (desenvolvimento) a remontagem devolve o vivo na hora.
    unmountedRef.current = false;
    if (persistedRef.current && isLive(draftRef.current)) keepLive(draftRef.current);
    const owner = ownerRef.current;
    return () => {
      unmountedRef.current = true;
      const current = draftRef.current;
      if (closedRef.current || current.submit.state === "ok" || current.submit.state === "elsewhere") return;
      if (hasContent(current)) holdDraft(current);
      else dropDraft(owner, current.key);
    };
  }, [isLive, keepLive]);

  /* --------------------------------- dados -------------------------------- */

  const productsQuery = useQuery({
    queryKey: ["products", "direct-order-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    staleTime: 30_000,
  });
  const products = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // Rascunho num canal que esta pessoa nao tem mais (permissao ou recurso
  // perdido, ou retomado de antes): vira retirada (a mesa, balcao) com aviso;
  // o endereco e a mesa ficam guardados. Congelado (envio no meio) nao muda.
  useEffect(() => {
    const current = draftRef.current;
    if (channels.includes(current.channel) || isFrozen(current)) return;
    if (current.channel === "mesa" && mesaStarted(current.table)) return;
    const to: Channel = current.channel === "mesa" ? "balcao" : "retirada";
    dispatch({ type: "channel", channel: to });
    setUi({ notice: current.channel === "mesa" ? "tableOff" : "deliveryOff", tab: "menu", view: "menu" });
  }, [channels, draft.channel, setUi]);

  const intakeQuery = useQuery({
    queryKey: ["orders", "intake-context"],
    queryFn: () => intakeContext(token),
    staleTime: 60_000,
    // Sem contato (5xx, rede, tempo esgotado): mais duas tentativas, curtas.
    // Recusa do servidor (4xx) nao se repete.
    retry: (count, error) => count < 2 && !clientRefusal(error),
    retryDelay: (attempt) => 500 * 2 ** attempt,
  });
  // Tres estados: "known" (o servidor respondeu, inclusive o 404 de API
  // antiga, que e "sem recursos"), "loading" e "error" (sem contato). So o
  // conhecido decide o que vai no corpo; sem contato, o campo de observacao
  // continua na tela e o pedido com observacao espera (Falta + Tentar de novo).
  const intakeState: IntakeState = intakeQuery.data ? "known" : intakeQuery.isError ? "error" : "loading";
  const intake = intakeQuery.data ?? NO_INTAKE_CONTEXT;
  const itemNotes = intakeState === "known" && intake.features.includes(INTAKE_FEATURE.itemNotes);
  const deliveryNote = intakeState === "known" && intake.features.includes(INTAKE_FEATURE.deliveryNote);
  // S3: o servidor anunciou a chave propria? Entao so ela libera fora do raio.
  const outOfRangeServer = intakeState === "known" && intake.features.includes(INTAKE_FEATURE.outOfRangePermission);
  const outOfRangeAllowed = (outOfRangeServer ? abilities.outOfRangeServer : abilities.outOfRange) && !ui.outForbidden;
  const retryIntake = useCallback(() => void intakeQuery.refetch(), [intakeQuery]);

  /* --------------------------------- mesa --------------------------------- */

  // As mesas do painel (a mesma chave da Tela de Tudo e do salao: um
  // observador a mais, nenhum pedido a mais) e o que ja esta na conta da
  // escolhida. So com o canal Mesa aberto.
  const onMesa = draft.channel === "mesa" && abilities.table;
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token),
    enabled: onMesa,
    staleTime: 5_000,
  });
  const allowAfterRequest = flags.allowNewOrdersAfterBillRequested;
  const cleanRequired =
    (settings as { requireCleanBeforeNewSession?: boolean } | null | undefined)?.requireCleanBeforeNewSession !== false;
  const viewOf = useCallback(
    (table: RestaurantTable) => tableView(table, { canOpen: abilities.tableOpen, cleanRequired }),
    [abilities.tableOpen, cleanRequired],
  );
  const tableViews = useMemo(() => sortTables(tablesQuery.data ?? []).map(viewOf), [tablesQuery.data, viewOf]);
  const mesaView = draft.table ? tableViews.find((view) => view.id === draft.table?.tableId) ?? null : null;
  const sessionId = mesaView?.sessionId ?? draft.table?.progress.sessionId ?? null;
  const sessionQuery = useQuery({
    queryKey: ["orders", "session", sessionId],
    queryFn: () => sessionOrders(token, sessionId as string),
    enabled: onMesa && Boolean(sessionId),
    staleTime: 5_000,
    retry: false,
  });
  // A conta do servidor (itens, servico, desconto e total): so com `bill.view`
  // (o mesmo sinal que faz a lista de mesas trazer a conta).
  const billVisible = Boolean(mesaView?.billId);
  const billQuery = useQuery({
    queryKey: ["table-session-bill", sessionId],
    queryFn: () => sessionBill(token, sessionId as string),
    enabled: onMesa && Boolean(sessionId) && billVisible,
    staleTime: 5_000,
    retry: false,
  });
  const orderLines = useMemo(
    () => (sessionId ? (sessionQuery.data ? sessionLines(sessionQuery.data) : null) : []),
    [sessionId, sessionQuery.data],
  );
  const draftFallback = mesaView?.draftItems;
  const foreign = useMemo(() => foreignLines(orderLines, draft.table), [orderLines, draft.table]);
  const foreignPending = useMemo(
    () => foreignIds(orderLines, draft.table, draftFallback ?? []),
    [orderLines, draft.table, draftFallback],
  );
  // O aviso e o "Falta" contam UNIDADES ("2 itens" para "2× Frango"); a
  // logica (o bloco, o Falta, "Enviar junto") segue nas linhas pendentes. Sem
  // as linhas carregadas, so se sabe quantas linhas sao.
  const foreignUnits = useMemo(
    () =>
      foreign.length && foreign.length === foreignPending.length
        ? foreign.reduce((sum, line) => sum + line.qty, 0)
        : null,
    [foreign, foreignPending],
  );
  const tableIsLocked = billLocked(mesaView, allowAfterRequest);
  const canReopen = abilities.tableReopen && Boolean(mesaView?.billId);
  const billNow = billVisible ? billQuery.data ?? null : null;
  const servicePercent =
    typeof (settings as { serviceFeePercent?: unknown } | null | undefined)?.serviceFeePercent === "number"
      ? (settings as { serviceFeePercent: number }).serviceFeePercent
      : null;
  const cartCents = useMemo(() => draft.lines.reduce((sum, line) => sum + line.unitCents * line.qty, 0), [draft.lines]);
  // A projecao exata da conta depois de lancar (a regra do servidor); sem os
  // dados para ela, `null` e a sacola mostra so os fatos.
  const projection = useMemo(() => {
    const mesa = draft.table;
    if (!mesa || !draft.lines.length) return null;
    return projectBill({
      bill: billNow,
      free: !sessionId,
      percent: servicePercent,
      reopening: reopenAtSend(mesa, mesaView, allowAfterRequest),
      addCents: centsToBill({
        cartCents,
        orders: sessionId ? sessionQuery.data ?? null : [],
        mesa,
        hasSession: Boolean(sessionId),
      }),
    });
  }, [allowAfterRequest, billNow, cartCents, draft.lines.length, draft.table, mesaView, servicePercent, sessionId, sessionQuery.data]);
  const mesaState = {
    tables: tableViews,
    tablesState:
      tablesQuery.isError && !tablesQuery.data ? ("error" as const) : tablesQuery.data ? ("ready" as const) : ("loading" as const),
    retryTables: () => void tablesQuery.refetch(),
    view: mesaView,
    lines: orderLines,
    linesState: !sessionId
      ? ("idle" as const)
      : sessionQuery.isError && !sessionQuery.data
        ? ("error" as const)
        : sessionQuery.data
          ? ("ready" as const)
          : ("loading" as const),
    bill: billNow,
    billLines: billLinesOf(billNow),
    billState: !billVisible || !sessionId
      ? ("none" as const)
      : billQuery.isError && !billQuery.data
        ? ("error" as const)
        : billQuery.data
          ? ("ready" as const)
          : ("loading" as const),
    retryBill: () => {
      if (billQuery.isError) void billQuery.refetch();
      if (sessionQuery.isError) void sessionQuery.refetch();
    },
    servicePercent,
    projection,
    cartCents,
    foreign,
    foreignCount: foreignPending.length,
    foreignUnits,
    onBill: billNow ? billNow.totalCents : mesaView?.billCents ?? null,
    allowAfterRequest,
    locked: tableIsLocked,
    canReopen,
    started: mesaStarted(draft.table),
  };

  const canReceive = abilities.receive;
  const canSeeCash = (auth.user?.permissions ?? []).includes("cash_register.view");
  const cashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token),
    enabled: canReceive && canSeeCash,
    retry: false,
    staleTime: 30_000,
  });
  const cashClosed =
    cashQuery.isSuccess && (cashQuery.data === null || cashQuery.data?.cashRegister?.status !== "OPEN");

  /* ---------------------------------- marca -------------------------------- */

  const brandOptions = useMemo(() => {
    if (lens.enabled && lens.brands.length >= 2) {
      return lens.brands.map((brand) => ({ id: brand.id, name: brand.name }));
    }
    if (intake.brands.length) {
      return [{ id: MAIN_STORE_ID, name: t("novoPedido.brand.main") }, ...intake.brands];
    }
    return [];
  }, [intake.brands, lens.brands, lens.enabled, t]);
  const brandIds = useMemo(() => brandOptions.map((brand) => brand.id), [brandOptions]);
  const effBrand = brandOptions.length && draft.channel !== "mesa" ? draft.brandId : null;

  const keepInPlace = useRef<Set<string> | null>(null);
  const entries = useMemo(() => {
    const list = catalogEntries(products, {
      brandId: effBrand,
      streetSale,
      keepInPlace: keepInPlace.current,
    });
    if (!keepInPlace.current && products.length) keepInPlace.current = sellableIds(list);
    return list;
  }, [effBrand, products, streetSale]);

  const brands = useMemo(
    () =>
      brandOptions.map((brand) => ({
        ...brand,
        count: products.filter((p) => p.isActive && inBrand(p, brand.id)).length,
      })),
    [brandOptions, products],
  );
  const brandName = useCallback(
    (id: string | null) => brandOptions.find((brand) => brand.id === id)?.name ?? "",
    [brandOptions],
  );

  const otherBrandKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!effBrand) return keys;
    for (const line of draft.lines) {
      const product = productById.get(line.productId);
      if (product && !inBrand(product, effBrand)) keys.add(line.key);
    }
    return keys;
  }, [draft.lines, effBrand, productById]);
  // Regra das marcas (#500): sem marca escolhida, o pedido iria para a loja
  // principal; item que a principal nao vende (categoria escondida dela) e que
  // e de duas ou mais marcas pede a marca antes de sair. Nunca sai sem marca.
  const mainExcluded = useMemo(() => {
    if (brandIds.length < 2 || draft.channel === "mesa" || draft.brandId !== null) return 0;
    return draft.lines.filter((line) => {
      const product = productById.get(line.productId);
      return product ? !inBrand(product, MAIN_STORE_ID) : false;
    }).length;
  }, [brandIds.length, draft.brandId, draft.channel, draft.lines, productById]);

  /* ------------------------- reconferencia ao retomar ----------------------- */

  const rechecked = useRef(false);
  useEffect(() => {
    if (rechecked.current || !productsQuery.isSuccess || !draft.lines.length || draft.created) return;
    rechecked.current = true;
    if (draft.submit.state !== "idle" && draft.submit.state !== "refused") return;
    const problems: Record<string, LineProblem | null> = {};
    let price = 0;
    let gone = 0;
    for (const line of draft.lines) {
      const product = productById.get(line.productId);
      const entry = entries.find((item) => item.product.id === line.productId);
      if (!product || !entry || entry.unavailable) {
        problems[line.key] = { kind: "soldout" };
        gone += 1;
      } else if (product.priceCents !== line.baseCents) {
        problems[line.key] = { kind: "price", toCents: line.unitCents + (product.priceCents - line.baseCents) };
        price += 1;
      }
    }
    if (price || gone) {
      dispatch({ type: "mark", problems });
      setUi({ recheck: { price, gone } });
    }
  }, [draft.created, draft.lines, draft.submit.state, entries, productById, productsQuery.isSuccess, setUi]);

  /* --------------------------------- regras -------------------------------- */

  const building = ui.view === "build" && ui.build ? productById.get(ui.build.productId)?.name ?? "" : null;
  // Sobrepagamento vem das flags (como no Vender). O teto do troco so vem das
  // configuracoes: sem `settings.view` ele e desconhecido, e a tela nao barra
  // (o servidor decide e a recusa aparece no proprio pedido).
  const allowOverpayment = flags.allowOverpayment;
  const payRules = {
    publicOrderMaxChangeCents: settings?.publicOrderMaxChangeCents ?? Number.POSITIVE_INFINITY,
    allowOverpayment,
  };
  const changeLimit = panelChangeLimit(payRules, "delivery");
  const counterChangeLimit = panelChangeLimit(payRules, "counter");
  const missing = missingOf(draft, {
    building: building || null,
    canReceive,
    otherBrandLines: otherBrandKeys.size,
    mainExcludedLines: mainExcluded,
    walletNeeded: ui.walletAsk,
    walletReason: ui.walletReason,
    changeLimit,
    counterChangeLimit,
    mesa:
      draft.channel === "mesa" && tablesQuery.data
        ? { view: mesaView, locked: tableIsLocked, canReopen, foreign: foreignUnits ?? foreignPending.length }
        : undefined,
    intake: intakeState,
  });
  const primary = primaryLabel(draft, canReceive, reopenAtSend(draft.table, mesaView, allowAfterRequest));
  const total = totalOf(draft);
  const change = changeDue(draft, canReceive);

  const heldTick = useSyncExternalStore(subscribeHeld, heldVersion, heldVersion);
  const held = useMemo(() => {
    void heldTick;
    return heldCount(ownerRef.current);
  }, [heldTick]);

  const pause = queryClient.getQueryData<{ pause?: { until: string } | null }>([
    "storefront-opening-hours",
    ownerRef.current.branchId,
  ])?.pause;
  const storeBanner = useMemo(() => {
    const store = intake.store;
    const until = store?.pausedUntil ?? pause?.until ?? null;
    const paused = Boolean(store?.paused) || Boolean(pause && Date.parse(pause.until) > Date.now());
    if (paused) return until ? t("novoPedido.banner.paused", { time: formatTime(until) }) : t("novoPedido.banner.pausedNoTime");
    if (store && store.openNow === false) return t("novoPedido.banner.closed");
    return null;
  }, [intake.store, pause, t]);

  const prepMinutes = intake.prepMinutes?.max ?? null;

  /* --------------------------------- foco ---------------------------------- */

  // O foco pedido para um elemento que ainda nao chegou (o passo da entrega
  // vem num pedaco sob demanda; a grade da mesa, depois de `GET /tables`):
  // fica pendente por pouco tempo e o passo o cumpre UMA vez, ao montar.
  // Nunca depois: um foco velho cumprido no meio da digitacao tirava o caixa
  // do campo (Referencia -> Numero). So o pedido MAIS NOVO vale: a seta no
  // interruptor de canal pede a grade e logo depois o proprio radio, e o
  // primeiro nao pode sobrar pendente para roubar o foco do radio quando as
  // mesas chegarem.
  const pendingFocus = useRef<{ selector: FocusTarget; select: boolean; at: number; from: Element | null } | null>(null);
  const focusTurn = useRef(0);
  const focus = useCallback(
    (selector: FocusTarget, select = false) => {
      pendingFocus.current = null;
      const turn = ++focusTurn.current;
      const from = document.activeElement;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (turn !== focusTurn.current) return;
          const element = focusable(dialogRef.current, selector);
          if (!element) {
            pendingFocus.current = { selector, select, at: Date.now(), from };
            return;
          }
          element.focus({ preventScroll: true });
          if (select && element instanceof HTMLInputElement) element.select();
        }),
      );
    },
    [dialogRef],
  );
  const flushFocus = useCallback(() => {
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (!pending || Date.now() - pending.at >= PENDING_FOCUS_MS) return;
    // So cumpre se o operador nao foi para outro lugar enquanto o passo
    // chegava: o foco segue onde o pedido o deixou, caiu no corpo (o campo de
    // antes desmontou) ou esta no proprio dialogo, no canal ou nas abas.
    const active = document.activeElement;
    const stayed =
      !active ||
      active === document.body ||
      active === dialogRef.current ||
      active === pending.from ||
      Boolean(active.closest(".np-seg, .np-tabs"));
    if (stayed) focus(pending.selector, pending.select);
  }, [dialogRef, focus]);

  const flyToLine = useCallback(
    (from: HTMLElement | null, key: string) => {
      requestAnimationFrame(() => {
        const root = dialogRef.current;
        const target =
          root?.querySelector<HTMLElement>(`.np-lines [data-k="${key}"]:not([data-off])`) ??
          root?.querySelector<HTMLElement>(".np-more") ??
          root?.querySelector<HTMLElement>(".np-carthead") ??
          root?.querySelector<HTMLElement>("#np-next");
        flyTo(from, target ?? null, { className: "np-fly" });
      });
    },
    [dialogRef],
  );

  /* -------------------------------- acoes ---------------------------------- */

  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const id of pending) window.clearTimeout(id);
      pending.clear();
    };
  }, []);
  const later = useCallback((callback: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      callback();
    }, ms);
    timers.current.add(id);
  }, []);

  const finish = useCallback(
    (outcome: Parameters<NovoPedidoProps["onClose"]>[0]) => {
      if (closedRef.current) return;
      closedRef.current = true;
      onCloseRef.current(outcome);
    },
    [],
  );

  const autoBrand = useCallback(
    (product: Product) => {
      const current = draftRef.current;
      if (brandIds.length < 2 || current.brandId || current.channel === "mesa") return;
      const owners = brandsOfProduct(product, brandIds);
      if (owners.length === 1) dispatch({ type: "brand", brandId: owners[0], auto: true });
    },
    [brandIds],
  );

  const pushLine = useCallback(
    (line: Line, from: HTMLElement | null, product: Product) => {
      const { key, full } = addLine(draftRef.current, line);
      if (full) {
        const at = Date.now();
        setUi({ cartFull: at });
        later(() => setUi((u) => (u.cartFull === at ? { cartFull: null } : {})), 4_200);
        return;
      }
      const merged = key !== line.key;
      autoBrand(product);
      dispatch({ type: "add", line });
      const n = Date.now();
      setUi({
        fresh: { key, n },
        tick: merged ? { key, dir: "up", n } : null,
        removed: null,
      });
      flyToLine(from, key);
    },
    [autoBrand, flyToLine, later, setUi],
  );

  const openBuilder = useCallback(
    (product: Product, options: { editKey?: string; fromConferir?: boolean } = {}) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      const line = options.editKey ? current.lines.find((item) => item.key === options.editKey) : null;
      const build: BuildState = {
        productId: product.id,
        editKey: options.editKey ?? null,
        fromConferir: Boolean(options.fromConferir),
        qty: line?.qty ?? 1,
        note: line?.note ?? "",
        picks: {},
        pizza: null,
        sizeId: null,
        hint: null,
        tried: false,
        seeded: false,
        page: 0,
        flavorQuery: "",
        openedAt: performance.now(),
      };
      setUi({ view: "build", build, tab: "menu", pop: null, popAnchor: null, qtyKey: null });
    },
    [setUi],
  );

  const tapProduct = useCallback(
    (entry: CatalogEntry, from: HTMLElement | null, qty = 1) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      const product = entry.product;
      if (entry.unavailable || entry.otherBrand) {
        const kind = entry.unavailable ? ("paused" as const) : ("brand" as const);
        const at = Date.now();
        setUi({ tileWarn: { productId: product.id, kind, at } });
        later(() => setUi((u) => (u.tileWarn?.at === at ? { tileWarn: null } : {})), kind === "paused" ? 2_800 : 4_200);
        return;
      }
      if (entry.hasChoices) {
        openBuilder(product);
        return;
      }
      pushLine(
        {
          key: randomKey(),
          productId: product.id,
          name: product.name,
          qty,
          modifiers: [],
          summary: "",
          note: "",
          unitCents: product.priceCents,
          baseCents: product.priceCents,
        },
        from,
        product,
      );
    },
    [later, openBuilder, pushLine, setUi],
  );

  const backFromBuild = useCallback(
    (key?: string | null) => {
      const fromConferir = uiRef.current.build?.fromConferir;
      setUi({ build: null, view: fromConferir && draftRef.current.lines.length ? "conferir" : "menu" });
      if (fromConferir) focus(key ? `.np-full [data-k="${key}"] .np-line-main` : "#np-full-back");
      else focus("#np-search");
    },
    [focus, setUi],
  );

  const confirmBuild = useCallback(
    (groups: ModifierGroup[], detail: Product, from: HTMLElement | null) => {
      const build = uiRef.current.build;
      if (!build) return;
      const lack = buildMissing(groups, build.picks, build.pizza, build.sizeId);
      if (lack) {
        setUi({ build: { ...build, tried: true } });
        focus([".np-group[data-miss] button:not([aria-disabled='true'])", "#np-build-add"]);
        return;
      }
      const choices = choicesOf(build.picks, build.pizza, build.sizeId);
      const unit = unitPrice(detail, groups, choices);
      const line: Line = {
        key: build.editKey ?? randomKey(),
        productId: detail.id,
        name: detail.name,
        qty: build.qty,
        modifiers: choices,
        summary: describeChoices(groups, choices, build.pizza, {
          half: t("novoPedido.build.halfShort"),
          whole: t("novoPedido.build.whole"),
        }),
        note: build.note.trim(),
        unitCents: unit,
        baseCents: detail.priceCents,
        // Meio a meio com os dois sabores: "Cobra o sabor mais caro" (38).
        ...(build.pizza?.half === "meio" && build.pizza.flavors[0] && build.pizza.flavors[1] ? { rule: "max" as const } : {}),
      };
      if (build.editKey) {
        dispatch({ type: "replace", key: build.editKey, line });
        setUi({ fresh: { key: line.key, n: Date.now() } });
        backFromBuild(line.key);
        return;
      }
      pushLine(line, from, detail);
      setUi({ build: null, view: "menu" });
      focus("#np-search", true);
    },
    [backFromBuild, focus, pushLine, setUi, t],
  );

  const removeLine = useCallback(
    (key: string) => {
      const current = draftRef.current;
      const index = current.lines.findIndex((line) => line.key === key);
      if (index < 0 || isFrozen(current)) return;
      const line = current.lines[index];
      const at = Date.now();
      dispatch({ type: "remove", key });
      setUi({ removed: { line, index, at }, qtyKey: null });
      later(() => setUi((u) => (u.removed?.at === at ? { removed: null } : {})), 6_000);
      focus(["#np-undo-full", "#np-undo-line"]);
    },
    [focus, later, setUi],
  );

  /* ------------------------------- entrega -------------------------------- */

  // A cotacao e do servidor e so vale a ultima pedida: cada pedido leva uma
  // epoca, e a resposta de uma epoca velha (ponto anterior, numero anterior)
  // e descartada em vez de sobrescrever a taxa da casa nova.
  const quoteEpoch = useRef(0);
  // O Enter pediu para seguir com a taxa calculando (19): a resposta cumpre.
  const advanceAsked = useRef(false);
  const patchAddress = useCallback((patch: Partial<DeliveryAddress>) => {
    if (patch.confirmed === false || patch.place !== undefined || patch.pin !== undefined) {
      quoteEpoch.current += 1;
      advanceAsked.current = false;
    }
    dispatch({ type: "address", patch });
  }, []);

  // A cotacao chegou. O passo NUNCA muda sozinho: quem ainda digita
  // (complemento, referencia, nome) nao perde o campo nem a tela. Ir para os
  // itens e sempre um gesto (Enter no ultimo campo, "Ir para os itens", o
  // cliente salvo aceito). Aqui so o foco anda, e so quando ninguem esta num
  // campo de texto: para o proximo gesto obvio.
  const afterQuote = useCallback(
    (out: boolean) => {
      // O Enter pediu para seguir (19): a guarda de quem digita nao vale, o
      // gesto foi dele. Sem o pedido, o foco nunca sai de um campo de texto.
      const asked = advanceAsked.current;
      advanceAsked.current = false;
      if (uiRef.current.tab !== "client") return;
      const root = dialogRef.current;
      const active = document.activeElement;
      if (!asked) {
        if (active instanceof HTMLElement && active !== root && active.matches("input, textarea, select, [contenteditable]")) return;
        const idle = !active || active === document.body || active === root || Boolean(active.closest(".np-client"));
        if (!idle) return;
      }
      if (out) {
        focus("#np-out-first");
        return;
      }
      const named = draftRef.current.customer.name.trim().length >= 2;
      if (asked && named) {
        setUi({ tab: "menu", view: "menu" });
        focus("#np-search");
        return;
      }
      focus(named ? "#np-go-menu" : "#np-name");
    },
    [dialogRef, focus, setUi],
  );

  const runQuote = useCallback(
    async (address: DeliveryAddress, advance = false) => {
      const point = pointOf(address);
      if (!address.place || !point) return;
      const mine = ++quoteEpoch.current;
      dispatch({ type: "address", patch: { quote: { state: "loading" } } });
      try {
        const quote = await api.deliveryQuotePoint(token, composeAddress(address), point);
        if (mine !== quoteEpoch.current) return;
        const km = quote.distanceKm;
        const fee = quote.feeCents;
        if (
          typeof km !== "number" ||
          !Number.isFinite(km) ||
          km < 0 ||
          typeof fee !== "number" ||
          !Number.isInteger(fee) ||
          fee < 0 ||
          typeof quote.outOfRange !== "boolean"
        ) {
          throw new Error(quote.originConfigured === false ? "NO_ORIGIN" : "BAD_QUOTE");
        }
        dispatch({
          type: "address",
          patch: {
            quote: {
              state: "ready",
              km,
              feeCents: fee,
              etaMinutes: typeof quote.etaMinutes === "number" ? quote.etaMinutes : null,
              out: quote.outOfRange,
              estimated: quote.estimated === true,
              maxKm: quote.maxKm,
            },
          },
        });
        if (advance || advanceAsked.current) afterQuote(quote.outOfRange);
      } catch {
        if (mine !== quoteEpoch.current) return;
        // A cotacao falhou: o ponto continua valido, a taxa nao. Nunca zero.
        dispatch({ type: "address", patch: { quote: { state: "error" } } });
        // Quem pediu para seguir vai ao "Tentar de novo" (19).
        if (advanceAsked.current) {
          advanceAsked.current = false;
          focus("#np-quote-retry");
        }
      }
    },
    [afterQuote, focus, token],
  );

  const confirmAddress = useCallback(
    (auto = false, patch?: Partial<DeliveryAddress>) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      if (patch) patchAddress(patch);
      const address = { ...addressOf(current), ...patch };
      if (!address.place) {
        focus("#np-addr");
        return;
      }
      if (needsNumber(address)) {
        patchAddress({ tried: true });
        focus("#np-num");
        return;
      }
      if (needsApproxCheck(address)) {
        patchAddress({ tried: true });
        focus("#np-approx");
        return;
      }
      // O botao some com a confirmacao: o foco vai ao campo vizinho AGORA, com
      // o botao e os campos ainda na tela. Num quadro depois, uma cotacao que
      // voltasse antes acharia o foco no body e o levaria embora (61).
      if (!auto && document.activeElement?.id === "np-confirm") {
        focusable(dialogRef.current, ["#np-num", "#np-compl"])?.focus({ preventScroll: true });
      }
      const next = { ...address, confirmed: true, tried: false };
      dispatch({ type: "address", patch: { confirmed: true, tried: false } });
      void runQuote(next, true);
    },
    [dialogRef, focus, patchAddress, runQuote],
  );

  // Rascunho retomado (ou reaberto) com o endereco confirmado: a taxa pode ter
  // mudado desde entao. Cota de novo uma vez por rascunho.
  const requotedFor = useRef<string | null>(null);
  useEffect(() => {
    if (draft.channel !== "entrega" || requotedFor.current === draft.key || isFrozen(draft)) return;
    requotedFor.current = draft.key;
    const address = addressOf(draft);
    if (address.confirmed && address.place) void runQuote(address);
  }, [draft, runQuote]);

  const actions: Actions = {
    setChannel: (channel) => {
      const current = draftRef.current;
      if (current.channel === channel || isFrozen(current) || !channels.includes(channel)) return;
      // A mesa ja aberta (ou a conta reaberta) por este rascunho prende o canal:
      // trocar deixaria a mesa aberta sem o pedido.
      if (current.channel === "mesa" && mesaStarted(current.table)) return;
      lastChannel = channel;
      dispatch({ type: "channel", channel });
      const toClient = needsStep1({ ...current, channel }, mode);
      setUi((u) => ({
        pop: null,
        popAnchor: null,
        page: 0,
        tableQuery: "",
        tablePage: null,
        tab: toClient ? "client" : u.tab === "client" ? "menu" : u.tab,
        view: toClient && u.view === "conferir" ? "menu" : u.view,
      }));
      if (channel === "entrega") {
        const address = addressOf(current);
        if (address.confirmed && address.place && address.quote?.state !== "ready") void runQuote(address);
        focus(toClient ? "#np-phone" : "#np-search");
        return;
      }
      if (channel === "mesa") {
        focus(toClient ? [".np-table[aria-checked='true']", "#np-table-first", "#np-tables-retry"] : "#np-search");
        return;
      }
      focus(channel === "retirada" && toClient ? "#np-who-phone" : "#np-search");
    },
    address: (patch) => {
      if (isFrozen(draftRef.current)) return;
      patchAddress(patch);
    },
    pickPlace: (place: Place, number?: string, noNumber?: boolean) => {
      if (isFrozen(draftRef.current)) return;
      const typed = number ?? place.houseNumber ?? "";
      patchAddress(
        unconfirmed({
          place,
          query: "",
          number: typed,
          noNumber: Boolean(noNumber),
          pin: null,
          approxOk: false,
        }),
      );
      const next: DeliveryAddress = {
        ...addressOf(draftRef.current),
        place,
        number: typed,
        noNumber: Boolean(noNumber),
        pin: null,
        approxOk: false,
        confirmed: false,
      };
      // A1: sem numero, o foco vai para o Numero (que existe agora); com tudo
      // certo, espera no "Confirmar endereco" (Enter confirma).
      focus(needsNumber(next) ? "#np-num" : needsApproxCheck(next) ? "#np-approx" : "#np-confirm");
    },
    changeAddress: () => {
      if (isFrozen(draftRef.current)) return;
      patchAddress(unconfirmed({ place: null, query: "", pin: null, approxOk: false, number: "", noNumber: false }));
      focus("#np-addr");
    },
    confirmAddress: (auto, patch) => confirmAddress(auto, patch),
    requote: () => {
      const current = draftRef.current;
      const address = addressOf(current);
      if (!address.confirmed || isFrozen(current)) return;
      // O "Tentar de novo" sai da tela com o "Calculando": o foco vai a um
      // campo estavel do passo, nunca ao body nem aos itens (71).
      if (document.activeElement?.id === "np-quote-retry") {
        focusable(dialogRef.current, ["#np-num", "#np-compl"])?.focus({ preventScroll: true });
      }
      void runQuote(address);
    },
    movePin: (point: Point) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      const address = addressOf(current);
      if (!address.place) return;
      patchAddress({ pin: point, approxOk: true });
      if (address.confirmed) void runQuote({ ...address, pin: point, approxOk: true });
    },
    forceOut: () => {
      patchAddress({ force: true });
      focus("#np-reason");
    },
    toPickup: () => {
      // "Virar retirada": a sacola, o nome e o telefone ficam; o endereco fica
      // guardado no rascunho (voltar para Entrega o traz de volta).
      actions.setChannel("retirada");
    },
    acceptCustomer: (customer: OrderCustomerSuggestion) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      // O telefone completo que o caixa digitou e de outra pessoa (a busca
      // casa por trecho): aceitar troca, mas fica no passo e o campo diz o
      // de antes (4). Nunca troca calado e pula para os itens.
      const typed = onlyDigits(current.customer.phone);
      const theirs = (customer.phone ?? "").replace(/\D/g, "");
      const swapped = typed.length >= 10 && theirs !== typed;
      setUi({ phoneSwap: swapped ? formatPhone(typed) : null });
      dispatch({
        type: "customer",
        patch: { name: customer.name, phone: theirs, customerId: customer.id },
      });
      const saved = customer.lastDelivery;
      const here = addressOf(current);
      if (current.channel === "entrega" && saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
        const next: DeliveryAddress = {
          ...EMPTY_ADDRESS,
          ...here,
          place: placeFromSaved(saved, customer.id),
          query: "",
          number: "",
          // O complemento e a referencia eram do endereco de antes (41).
          complement: "",
          reference: "",
          noNumber: false,
          pin: null,
          approxOk: false,
          confirmed: true,
          tried: false,
          force: false,
          reason: "",
          quote: null,
        };
        quoteEpoch.current += 1;
        dispatch({ type: "address", patch: next });
        // Cliente salvo: cota pelo ponto do ultimo endereco, sem nova busca.
        // Aceitar o cartao (Enter ou toque) e o gesto de seguir: o endereco ja
        // esta confirmado, entao vai para os itens agora, com a taxa a caminho
        // (a sacola mostra "calculando" e, fora da area, o "Falta" diz o que
        // decidir). Nada muda de passo quando a resposta chega.
        void runQuote(next);
        if (swapped) {
          focus("#np-phone");
        } else if (customer.name.trim().length >= 2) {
          setUi({ tab: "menu", view: "menu" });
          focus("#np-search");
        } else {
          focus("#np-name");
        }
        return;
      }
      // Sem endereco salvo: o endereco salvo de OUTRO cliente nao fica com
      // este (41). O lugar escolhido pelo caixa fica.
      if (current.channel === "entrega" && here.place?.id.startsWith("saved:") && here.place.id !== `saved:${customer.id}`) {
        patchAddress({ place: null, query: "", number: "", noNumber: false, complement: "", reference: "", pin: null, approxOk: false, confirmed: false, tried: false, quote: null, force: false, reason: "" });
      }
      focus(swapped ? (current.channel === "entrega" ? "#np-phone" : "#np-who-phone") : current.channel === "entrega" ? "#np-addr" : "#np-search");
    },
    goClient: () => {
      setUi({ tab: "client", view: "menu", pop: null, popAnchor: null });
      const lack = missing?.client ? missing.focus : null;
      const fallback = draftRef.current.channel === "mesa" ? CLIENT_FOCUS.table : "#np-phone";
      focus((lack && CLIENT_FOCUS[lack]) || fallback);
    },
    flushFocus,
    advanceClient: () => {
      const lack = deliveryClientMissing(draftRef.current);
      if (!lack) {
        actions.toItems();
        return;
      }
      if (lack.code === "quoting") {
        advanceAsked.current = true;
        return;
      }
      focus(lack.focus === "quote" ? ["#np-quote-retry"] : CLIENT_FOCUS[lack.focus] ?? "#np-phone");
    },
    toItems: () => {
      setUi({ tab: "menu", view: "menu" });
      focus(uiRef.current.view === "build" ? ".np-build [data-first]" : "#np-search");
    },

    pickTable: (tableId, options = {}) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      const view = tableViews.find((item) => item.id === tableId);
      if (!view || !view.selectable) return;
      const same = current.table?.tableId === tableId;
      if (!same) {
        if (mesaStarted(current.table)) return;
        dispatch({ type: "table", table: newMesa(view) });
      }
      // Enter ou Espaco na mesa e o gesto de seguir (como "Ir para os itens"):
      // vai aos itens quando nada trava (conta pedida sem reabrir, rascunho
      // alheio esperando o "Enviar junto").
      if (options.advance) {
        const mesa = same ? current.table : null;
        const locked = billLocked(view, allowAfterRequest) && !(mesa && (mesa.reopen || mesa.progress.resumed));
        const waiting = same ? foreignPending.length > 0 : view.draftItems.length > 0;
        if (!locked && !waiting) {
          setUi({ tab: "menu", view: "menu" });
          focus("#np-search");
          return;
        }
      }
      focus(".np-table[aria-checked='true']");
    },
    setPeople: (people) => {
      if (!draftRef.current.table) return;
      dispatch({
        type: "tablePatch",
        patch: { people: Math.max(PEOPLE_MIN, Math.min(PEOPLE_MAX, Math.trunc(people) || PEOPLE_MIN)) },
      });
    },
    reopenBill: () => {
      if (!canReopen || !draftRef.current.table) return;
      // So a intencao: nada sai agora. Desistir (outra mesa, Esc, espera)
      // deixa a conta pedida como estava.
      dispatch({ type: "tablePatch", patch: { reopen: true } });
      focus(["#np-go-menu", "#np-keepbill"]);
    },
    keepBill: () => {
      dispatch({ type: "tablePatch", patch: { reopen: false } });
      focus("#np-reopen");
    },
    sendTogether: () => {
      const current = draftRef.current;
      if (!current.table || !foreignPending.length) return;
      dispatch({ type: "tablePatch", patch: { together: [...current.table.together, ...foreignPending] } });
      focus(current.lines.length ? ".np-primary" : ["#np-go-menu", "#np-skip"]);
    },

    tapProduct,
    openBuilder,
    confirmBuild,
    cancelBuild: () => backFromBuild(uiRef.current.build?.editKey ?? null),
    dropEdited: () => {
      const build = uiRef.current.build;
      if (!build?.editKey) return;
      const fromConferir = build.fromConferir;
      setUi({ build: null, view: fromConferir ? "conferir" : "menu" });
      removeLine(build.editKey);
    },
    incLine: (key, delta) => {
      const line = draftRef.current.lines.find((item) => item.key === key);
      if (!line || isFrozen(draftRef.current)) return;
      if (delta < 0 && line.qty <= 1) {
        removeLine(key);
        return;
      }
      dispatch({ type: "qty", key, delta });
      setUi({ tick: { key, dir: delta > 0 ? "up" : "down", n: Date.now() } });
    },
    removeLine,
    undoRemove: () => {
      const removed = uiRef.current.removed;
      if (!removed) return;
      dispatch({ type: "insert", line: removed.line, index: removed.index });
      setUi({ removed: null, fresh: { key: removed.line.key, n: Date.now() } });
    },
    editLine: (key, fromConferir) => {
      const line = draftRef.current.lines.find((item) => item.key === key);
      if (!line) return;
      const product =
        productById.get(line.productId) ??
        ({ id: line.productId, name: line.name, priceCents: line.baseCents } as Product);
      openBuilder(product, { editKey: key, fromConferir });
    },
    swapLine: (key) => {
      const line = draftRef.current.lines.find((item) => item.key === key);
      if (!line) return;
      const product = productById.get(line.productId);
      removeLine(key);
      setUi({
        category: product?.category?.id ?? product?.categoryId ?? ALL,
        query: "",
        page: 0,
        view: "menu",
        tab: "menu",
      });
      focus("#np-search");
    },
    acceptPrice: (key) => {
      dispatch({ type: "acceptPrice", key });
      setUi({ recheck: null });
      focus(".np-primary");
    },
    setBrand: (brandId) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      const out = brandId
        ? current.lines.filter((line) => {
            const product = productById.get(line.productId);
            return product ? !inBrand(product, brandId) : false;
          })
        : [];
      if (out.length) {
        const at = Date.now();
        setUi({
          brandUndo: { lines: current.lines, brandId: current.brandId, auto: current.brandAuto, count: out.length, at, reason: "brand" },
        });
        later(() => setUi((u) => (u.brandUndo?.at === at ? { brandUndo: null } : {})), 8_000);
        dispatch({ type: "lines", lines: current.lines.filter((line) => !out.includes(line)) });
      }
      dispatch({ type: "brand", brandId, auto: false });
      setUi({ category: ALL, query: "", page: 0, pop: null, popAnchor: null });
      focus("#np-brand");
    },
    undoBrand: () => {
      const undo = uiRef.current.brandUndo;
      if (!undo) return;
      dispatch({ type: "lines", lines: undo.lines });
      dispatch({ type: "brand", brandId: undo.brandId, auto: undo.auto });
      setUi({ brandUndo: null });
      focus("#np-brand");
    },
    removeOtherBrand: () => {
      const current = draftRef.current;
      const at = Date.now();
      const kept = current.lines.filter((line) => !otherBrandKeys.has(line.key));
      setUi({
        brandUndo: {
          lines: current.lines,
          brandId: current.brandId,
          auto: current.brandAuto,
          count: itemCount(current.lines) - itemCount(kept),
          at,
          reason: "conflict",
        },
        removed: null,
      });
      later(() => setUi((u) => (u.brandUndo?.at === at ? { brandUndo: null } : {})), 8_000);
      dispatch({ type: "lines", lines: kept });
    },
    emptyCart: () => {
      const current = draftRef.current;
      const at = Date.now();
      setUi({
        brandUndo: { lines: current.lines, brandId: current.brandId, auto: current.brandAuto, count: itemCount(current.lines), at, reason: "empty" },
        removed: null,
        pop: null,
        popAnchor: null,
        view: "menu",
      });
      later(() => setUi((u) => (u.brandUndo?.at === at ? { brandUndo: null } : {})), 8_000);
      dispatch({ type: "lines", lines: [] });
      focus("#np-undo-brand");
    },
    discard: () => {
      const current = draftRef.current;
      if (current.submit.state === "sending") return;
      discardDraft(ownerRef.current, current);
      finish({ kind: "discarded" });
    },
    close: () => {
      const current = draftRef.current;
      if (current.submit.state === "ok") return;
      // Criado, aberto ou apagado em outra aba: a outra cuida; aqui so sai.
      if (current.submit.state === "elsewhere") {
        finish({ kind: "empty" });
        return;
      }
      // Recebendo: o dinheiro esta no meio; o botao diz "Recebendo...".
      if (current.submit.state === "sending" && current.submit.stage === "receive") return;
      if (current.created) {
        actions.payLater();
        return;
      }
      if (hasContent(current)) {
        // Sem espaco no aparelho: avisa no proprio modal e so fecha no
        // segundo toque (o rascunho fica so nesta aba ate recarregar).
        if (!holdDraft(current) && !uiRef.current.holdFailed) {
          setUi({ holdFailed: true });
          return;
        }
        finish({ kind: "held" });
      } else {
        dropDraft(ownerRef.current, current.key);
        finish({ kind: "empty" });
      }
    },
    submit: () => {
      const current = draftRef.current;
      const state = current.submit.state;
      if (state === "sending" || state === "ok") return;
      if (state === "elsewhere") {
        actions.close();
        return;
      }
      if (missing) {
        actions.goToMissing();
        return;
      }
      if (current.created) {
        void receive();
        return;
      }
      void send();
    },
    receive: () => void receive(),
    payLater: () => {
      const current = draftRef.current;
      const created = current.created;
      if (!created) return;
      dropDraft(ownerRef.current, current.key);
      finish({
        kind: "created",
        orderId: created.orderId,
        code: created.code,
        channel: current.channel,
        tone: "warn",
        feedback: t("novoPedido.landed.due", { amount: formatCurrency(created.totalCents) }),
      });
    },
    otherMethod: () => {
      dispatch({ type: "payment", patch: { method: null, cashCents: null, cardKind: null, editing: true, mode: "agora" } });
      dispatch({ type: "submit", submit: { state: "created", tries: draftRef.current.submit.tries } });
      setUi({ walletAsk: false });
      focus("#np-pay-first");
    },
    goToMissing: () => {
      const lack = missing;
      if (!lack) return;
      const toCart = ["who", "pay", "cash", "wallet", "lines", "brand"].includes(lack.focus);
      setUi((u) => ({
        tab: lack.client
          ? "client"
          : mode === "wide"
            ? u.tab === "client" && lack.focus === "search"
              ? "menu"
              : u.tab
            : toCart
              ? "cart"
              : "menu",
        view: (u.view === "conferir" && lack.focus === "search") || lack.client ? "menu" : u.view,
        whoOpen: lack.focus === "who" ? true : u.whoOpen,
        // A forma (ou o valor) que falta mora nas opcoes: a observacao aberta
        // as deixa numa linha so (68), entao ela fecha (o texto fica).
        noteOpen: ["pay", "cash", "wallet"].includes(lack.focus) ? false : u.noteOpen,
      }));
      const targets: Record<string, FocusTarget> = {
        build: "#np-build-add",
        lines: ".np-line[data-bad] .np-fix",
        who: "#np-who-name",
        search: "#np-search",
        brand: "#np-brandfix",
        pay: "#np-pay-first",
        cash: "#np-cash-first",
        wallet: "#np-wallet",
        phone: "#np-phone",
        name: "#np-name",
        addr: "#np-addr",
        num: "#np-num",
        approx: "#np-approx",
        confirm: "#np-confirm",
        // A taxa calculando nao tem alvo: o foco fica onde esta (63).
        quote: ["#np-quote-retry"],
        out: "#np-out-first",
        reason: "#np-reason",
        table: CLIENT_FOCUS.table,
        reopen: "#np-reopen",
        foreign: "#np-together",
        intake: ["#np-intake-retry", ".np-primary"],
        pickBrand: "#np-brand",
        note: ["#np-note", "#np-note-btn"],
      };
      const target = targets[lack.focus];
      if (target) focus(target);
    },
    openPop: (pop: Pop, anchor) => {
      setUi((u) => (u.pop?.id === pop.id && !("confirm" in pop && pop.confirm) ? { pop: null, popAnchor: null } : { pop, popAnchor: anchor ?? u.popAnchor }));
    },
    closePop: () => {
      const anchor = uiRef.current.popAnchor;
      setUi({ pop: null, popAnchor: null });
      if (anchor?.isConnected) anchor.focus({ preventScroll: true });
    },
    resumeHeld: (key) => {
      const current = draftRef.current;
      if (current.submit.state === "sending") return;
      const next = takeDraft(ownerRef.current, key);
      if (!next) return;
      // O que estava aberto vai para a espera, inclusive o pedido criado que
      // falta receber (retomado, volta direto para o recebimento).
      if (hasContent(current)) holdDraft(current);
      else dropDraft(ownerRef.current, current.key);
      persistedRef.current = true;
      rechecked.current = false;
      dispatch({ type: "load", draft: next });
      const toClient = needsStep1(next, mode);
      setUiState({ ...INITIAL_UI, tab: toClient ? "client" : "menu" });
      focus(toClient ? (next.channel === "mesa" ? CLIENT_FOCUS.table : "#np-phone") : "#np-search");
    },
    focus,
  };

  /* --------------------------------- envio --------------------------------- */

  const sendingRef = useRef(false);

  async function send() {
    if (sendingRef.current) return;
    if (draftRef.current.channel === "entrega") {
      await sendDelivery();
      return;
    }
    if (draftRef.current.channel === "mesa") {
      await sendTable();
      return;
    }
    sendingRef.current = true;
    const current = draftRef.current;
    // Congelado (resposta que nao voltou): o MESMO corpo do primeiro envio, e a
    // chave dele. So um rascunho editavel refaz o corpo com o contexto da hora.
    const frozen = frozenSent(current, "direct");
    const body = frozen ? frozen.body : directBody(current, { itemNotes, counterChangeLimit });
    const charging = frozen ? frozen.charging : chargesNow(current, canReceive);
    const sent: SentBody = { kind: "direct", body, charging };
    const identity = directIdentity(current, body);
    const tries = current.submit.tries + 1;
    let handedOff = false;
    dispatch({ type: "submit", submit: { state: "sending", stage: "create", tries, sent } });
    keepLive({ ...current, submit: { state: "sending", stage: "create", tries, sent } });
    try {
      const key = await fixedKey(identity);
      const result = await createDirect(token, body, key);
      await releaseKey(identity, key).catch(() => undefined);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      void queryClient.invalidateQueries({ queryKey: ["bar"] });
      const order = result.order;
      const code = order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`;
      markCreated(ownerRef.current, current.key, order.id, code);
      if (charging && order.bill?.id) {
        const created = {
          orderId: order.id,
          billId: order.bill.id,
          code,
          totalCents: Math.max(0, (order.bill.totalCents ?? totalOf(current)) - (order.bill.paidCents ?? 0)),
        };
        if (closedRef.current || unmountedRef.current) {
          // Fechado durante o envio: o pedido existe e fica em espera para
          // receber. Nunca cobra com a tela fechada.
          holdDraft({ ...current, created, submit: { state: "created", tries, sent } });
          return;
        }
        dispatch({ type: "created", created });
        dispatch({ type: "submit", submit: { state: "created", tries, sent } });
        keepLive({ ...current, created, submit: { state: "created", tries, sent } });
        // A trava passa ao recebimento: ele a liga antes de qualquer espera e
        // a solta no proprio fim; o `finally` daqui nao a solta no meio.
        sendingRef.current = false;
        handedOff = true;
        void receive({ ...current, created });
        return;
      }
      if (closedRef.current || unmountedRef.current) {
        dropDraft(ownerRef.current, current.key);
        return;
      }
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: code } });
      dropDraft(ownerRef.current, current.key);
      later(
        () =>
          finish({
            kind: "created",
            orderId: order.id,
            code,
            channel: current.channel,
            tone: "ok",
            feedback: t("novoPedido.landed.created"),
          }),
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650,
      );
    } catch (error) {
      const verdict = classifyError(error, current.lines);
      if (verdict.kind === "refused") {
        const kind: LineProblem["kind"] = /indispon|estoque|disponivel agora|inativa/.test(
          verdict.message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
        )
          ? "soldout"
          : "refused";
        const problems: Record<string, LineProblem> = {};
        for (const key of verdict.lineKeys) problems[key] = { kind };
        const submit = { state: "refused" as const, tries, msg: verdict.message || t("novoPedido.submit.refused") };
        dispatch({ type: "submit", submit });
        if (verdict.lineKeys.length) dispatch({ type: "mark", problems });
        if (closedRef.current || unmountedRef.current) holdDraft({ ...current, submit });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        focus(verdict.lineKeys.length ? ".np-line[data-bad] .np-fix" : ".np-primary");
      } else {
        dispatch({ type: "submit", submit: { state: "unknown", tries, sent } });
        persist({ ...current, submit: { state: "unknown", tries, sent } });
        focus(".np-primary");
      }
    } finally {
      if (!handedOff) sendingRef.current = false;
    }
  }

  /** Entrega: `POST /delivery` com a chave do rascunho; a forma ja vai junto. */
  async function sendDelivery() {
    if (sendingRef.current) return;
    sendingRef.current = true;
    const current = draftRef.current;
    const frozen = frozenSent(current, "delivery");
    const body = frozen ? frozen.body : deliveryBody(current, { itemNotes, deliveryNote });
    const sent: SentBody = { kind: "delivery", body };
    const identity = deliveryIdentity(current, body);
    const tries = current.submit.tries + 1;
    dispatch({ type: "submit", submit: { state: "sending", stage: "create", tries, sent } });
    keepLive({ ...current, submit: { state: "sending", stage: "create", tries, sent } });
    try {
      const key = await fixedKey(identity);
      const result = await createDelivery(token, body, key);
      await releaseKey(identity, key).catch(() => undefined);
      void invalidateDeliveryQueries(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      void queryClient.invalidateQueries({ queryKey: ["bar"] });
      rememberPlace(ownerRef.current, current);
      dropDraft(ownerRef.current, current.key);
      const code = result.code || `#${result.orderId.slice(0, 6).toUpperCase()}`;
      markCreated(ownerRef.current, current.key, result.orderId, code);
      if (closedRef.current || unmountedRef.current) return;
      // O servidor mede a distancia de novo ao criar: se a taxa mudou, o
      // operador fica sabendo o total (e o troco) que vale (L2-8).
      const promisedFee = deliveryFee(current);
      const recalculated = promisedFee != null && result.deliveryFeeCents != null && result.deliveryFeeCents !== promisedFee;
      const cash = current.payment.method === "dinheiro" ? current.payment.cashCents ?? 0 : 0;
      const landing = recalculated
        ? cash > result.totalCents
          ? t("novoPedido.landed.feeChangedCash", {
              change: formatCurrency(cash - result.totalCents),
              was: formatCurrency(Math.max(0, cash - totalOf(current))),
            })
          : t("novoPedido.landed.feeChanged", { total: formatCurrency(result.totalCents), was: formatCurrency(totalOf(current)) })
        : t("novoPedido.landed.delivery", { amount: formatCurrency(result.totalCents) });
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: code } });
      later(
        () =>
          finish({
            kind: "created",
            orderId: result.orderId,
            code,
            channel: "entrega",
            tone: recalculated ? "warn" : "ok",
            feedback: landing,
          }),
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650,
      );
    } catch (error) {
      const verdict = classifyError(error, current.lines);
      if (verdict.kind === "outForbidden") {
        // S3: so gerente libera fora do raio. Nada foi criado: o pedido volta
        // a ser editavel, a liberacao sai e a caixa do fora da area diz por
        // que, com "Virar retirada" no foco (no proprio elemento, sem toast).
        dispatch({ type: "submit", submit: { state: "idle", tries } });
        patchAddress({ force: false, tried: false });
        setUi({ outForbidden: true, tab: "client", view: "menu" });
        if (closedRef.current || unmountedRef.current) holdDraft({ ...current, submit: { state: "idle", tries } });
        focus("#np-out-first");
        return;
      }
      if (verdict.kind === "refused") {
        const kind: LineProblem["kind"] = /indispon|estoque|disponivel agora|inativa/.test(
          verdict.message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
        )
          ? "soldout"
          : "refused";
        const problems: Record<string, LineProblem> = {};
        for (const key of verdict.lineKeys) problems[key] = { kind };
        const submit = { state: "refused" as const, tries, msg: verdict.message || t("novoPedido.submit.refused") };
        dispatch({ type: "submit", submit });
        if (verdict.lineKeys.length) dispatch({ type: "mark", problems });
        if (closedRef.current || unmountedRef.current) holdDraft({ ...current, submit });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        focus(verdict.lineKeys.length ? ".np-line[data-bad] .np-fix" : ".np-primary");
      } else {
        dispatch({ type: "submit", submit: { state: "unknown", tries, sent } });
        persist({ ...current, submit: { state: "unknown", tries, sent } });
        focus(".np-primary");
      }
    } finally {
      sendingRef.current = false;
    }
  }

  /*
   * MESA: abrir a sessao (livre) -> reabrir a conta (so com a intencao) ->
   * `POST /orders` (o rascunho da sessao) -> uma linha por `POST /items` ->
   * `PATCH /send` com a nota real. Cada passo concluido vai para o rascunho
   * (`tableProgress`) antes do proximo: uma falha no meio retoma do ponto
   * exato, sem abrir de novo, sem reabrir duas vezes e sem duplicar linha.
   * Cada passo tem a sua chave fixa.
   */
  async function sendTable() {
    if (sendingRef.current) return;
    const start = draftRef.current;
    const mesa = start.table;
    if (!mesa) return;
    sendingRef.current = true;
    const tries = start.submit.tries + 1;
    let progress: TableProgress = { ...mesa.progress, sent: [...mesa.progress.sent] };
    let stage: "resume" | "create" = "create";
    let lineKey: string | null = null;
    const snapshot = (submit: Draft["submit"]): Draft => ({ ...start, table: { ...mesa, progress }, submit });
    const record = (patch: Partial<TableProgress>) => {
      progress = { ...progress, ...patch };
      dispatch({ type: "progress", patch });
      persist(snapshot({ state: "sending", stage, tries }));
    };
    const sending = (next: "resume" | "create") => {
      stage = next;
      dispatch({ type: "submit", submit: { state: "sending", stage: next, tries } });
    };
    const stop = (submit: Draft["submit"], target: string) => {
      dispatch({ type: "submit", submit });
      persist(snapshot(submit));
      focus(target);
    };
    const freshTables = () =>
      queryClient.fetchQuery({ queryKey: ["tables"], queryFn: () => api.tables(token), staleTime: 0 });
    sending("create");
    keepLive(snapshot({ state: "sending", stage: "create", tries }));
    try {
      // A mesa como esta AGORA (a sessao e a conta podem ter mudado).
      const raw = (await freshTables()).find((table) => table.id === mesa.tableId);
      const view = raw ? viewOf(raw) : null;
      if (!view || view.closed || (!view.sessionId && !progress.sessionId && !view.openable)) {
        stop({ state: "refused", tries, msg: t("novoPedido.mesa.gone", { code: mesa.code }) }, ".np-primary");
        return;
      }
      if (billLocked(view, allowAfterRequest) && !progress.resumed) {
        if (!mesa.reopen) {
          // A conta foi pedida enquanto o operador lancava: a decisao e dele.
          stop({ state: "idle", tries }, "#np-reopen, .np-primary");
          return;
        }
        if (!view.billId || !abilities.tableReopen) {
          stop({ state: "refused", tries, code: "resumeFailed", msg: t("novoPedido.mesa.managerOnly") }, ".np-primary");
          return;
        }
        sending("resume");
        try {
          const identity = mesaIdentity("resume", start, view.billId);
          const key = await fixedKey(identity);
          await resumeTableBill(token, view.billId, key);
          await releaseKey(identity, key).catch(() => undefined);
        } catch (error) {
          const verdict = classifyError(error, []);
          stop(
            verdict.kind === "refused"
              ? { state: "refused", tries, code: "resumeFailed", msg: verdict.message }
              : { state: "unknown", tries, code: "resumeFailed" },
            ".np-primary",
          );
          return;
        }
        record({ resumed: true });
        sending("create");
      }
      // A sessao: a aberta, a que este rascunho abriu, ou abrir a livre agora.
      let session = view.sessionId ?? progress.sessionId;
      if (!session) {
        const identity = mesaIdentity("open", start, [view.id, mesa.people]);
        const key = await fixedKey(identity);
        try {
          session = (await openTable(token, { tableId: view.id, partySize: mesa.people }, key)).id;
        } catch (error) {
          // "Mesa ja possui sessao aberta": a primeira tentativa abriu (ou
          // alguem abriu agora). Os itens entram na sessao que existe.
          if ((error as { status?: unknown })?.status !== 409) throw error;
          session = (await freshTables()).find((table) => table.id === view.id)?.currentSessionId ?? null;
          if (!session) throw error;
        }
        await releaseKey(identity, key).catch(() => undefined);
        record({ sessionId: session, opened: true });
      } else if (progress.sessionId !== session) {
        record({ sessionId: session });
      }
      // O rascunho da sessao. O servidor devolve o que ja existe: com itens
      // que nao sao deste modal, mostra e pede "Enviar junto" antes (Q4).
      let orderId = progress.orderId;
      if (!orderId) {
        const identity = mesaIdentity("order", start, session);
        const key = await fixedKey(identity);
        const order = await createTableOrder(token, session, key);
        await releaseKey(identity, key).catch(() => undefined);
        orderId = order.id;
        const base = draftItemIds(order);
        record({ orderId, base });
        const together = new Set(mesa.together);
        if (base.some((id) => !together.has(id))) {
          void queryClient.invalidateQueries({ queryKey: ["orders", "session", session] });
          setUi({ tab: "client", view: "menu" });
          stop({ state: "idle", tries }, "#np-together");
          return;
        }
      }
      for (const line of pendingLines({ lines: start.lines, table: { ...mesa, progress } })) {
        lineKey = line.key;
        const body = tableItemBody(line);
        const identity = mesaIdentity("item", start, [line.key, body]);
        const key = await fixedKey(identity);
        await addTableItem(token, orderId, body, key);
        await releaseKey(identity, key).catch(() => undefined);
        record({ sent: [...progress.sent, line.key] });
      }
      lineKey = null;
      const sendBody = tableSendBody(start);
      const identity = mesaIdentity("send", start, [orderId, sendBody]);
      const key = await fixedKey(identity);
      await sendTableOrder(token, orderId, sendBody, key);
      await releaseKey(identity, key).catch(() => undefined);
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["table-session-bill"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      void queryClient.invalidateQueries({ queryKey: ["bar"] });
      dropDraft(ownerRef.current, start.key);
      const code = t("novoPedido.mesa.code", { code: mesa.code });
      markCreated(ownerRef.current, start.key, orderId, code);
      if (closedRef.current || unmountedRef.current) return;
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: code } });
      const finalId = orderId;
      later(
        () =>
          finish({
            kind: "created",
            orderId: finalId,
            code,
            channel: "mesa",
            tone: "ok",
            feedback: t("novoPedido.landed.table"),
          }),
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650,
      );
    } catch (error) {
      // A conta e os pedidos da mesa podem ter mudado no meio (reaberta, um
      // item ja no rascunho): a projecao le de novo.
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void queryClient.invalidateQueries({ queryKey: ["orders", "session"] });
      void queryClient.invalidateQueries({ queryKey: ["table-session-bill"] });
      const verdict = classifyError(error, start.lines);
      // Reabriu e nada entrou ainda: a mensagem diz que a conta segue reaberta.
      const code = progress.resumed && !progress.sent.length ? ("reopenedNoItems" as const) : undefined;
      if (verdict.kind === "refused") {
        const kind: LineProblem["kind"] = /indispon|estoque|disponivel agora|inativa/.test(
          verdict.message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
        )
          ? "soldout"
          : "refused";
        const keys = verdict.lineKeys.length ? verdict.lineKeys : lineKey ? [lineKey] : [];
        const problems: Record<string, LineProblem> = {};
        for (const key of keys) problems[key] = { kind };
        if (keys.length) dispatch({ type: "mark", problems });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        stop(
          { state: "refused", tries, code, msg: verdict.message || t("novoPedido.submit.refused") },
          keys.length ? ".np-line[data-bad] .np-fix" : ".np-primary",
        );
      } else {
        stop({ state: "unknown", tries, code }, ".np-primary");
      }
    } finally {
      sendingRef.current = false;
    }
  }


  async function receive(base?: Draft) {
    if (sendingRef.current) return;
    const current = base ?? draftRef.current;
    const created = current.created;
    if (!created) return;
    if (!created.billId) {
      actions.payLater();
      return;
    }
    const pay = current.payment;
    const method: PaymentMethod | undefined =
      pay.method === "cartao"
        ? pay.cardKind === "DEBIT"
          ? "DEBIT_MACHINE"
          : "CREDIT_MACHINE"
        : pay.method
          ? PAY_METHOD[pay.method]
          : undefined;
    if (!method) {
      // Nunca mudo: abre a escolha da forma (o Falta diz o que falta).
      dispatch({ type: "payment", patch: { editing: true } });
      focus("#np-pay-first");
      return;
    }
    const reason = uiRef.current.walletAsk ? uiRef.current.walletReason.trim() : "";
    // A mesma escolha do operador recebe com o MESMO corpo da primeira
    // tentativa (e a mesma chave), mesmo que a regra da filial mude no meio.
    const pick = JSON.stringify([pay.method, pay.cardKind, pay.cashCents, reason]);
    const kept = created.paying?.pick === pick ? created.paying.body : null;
    const body = kept
      ? { ...kept, method: kept.method as PaymentMethod }
      : {
          method,
          amountCents:
            pay.method === "dinheiro"
              ? cashAmountToRegister(created.totalCents, pay.cashCents, allowOverpayment)
              : created.totalCents,
          ...(reason ? { walletReason: reason } : {}),
        };
    sendingRef.current = true;
    const tries = current.submit.tries;
    if (!kept) {
      const paying = { ...created, paying: { pick, body } };
      dispatch({ type: "created", created: paying });
      persist({ ...current, created: paying, submit: { state: "sending", stage: "receive", tries } });
    }
    dispatch({ type: "submit", submit: { state: "sending", stage: "receive", tries } });
    try {
      const { idempotencyKey } = await api.registerBillPayment(token, created.billId, body);
      await api.confirmBillPaymentIntent(created.billId, body, idempotencyKey);
      void queryClient.invalidateQueries({ queryKey: ["cash-register-current"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["bills"] });
      dropDraft(ownerRef.current, current.key);
      const changeCents =
        pay.method === "dinheiro" && pay.cashCents && pay.cashCents > created.totalCents
          ? pay.cashCents - created.totalCents
          : 0;
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: created.code } });
      later(
        () =>
          finish({
            kind: "created",
            orderId: created.orderId,
            code: created.code,
            channel: current.channel,
            tone: "ok",
            feedback: changeCents
              ? t("novoPedido.landed.change", { amount: formatCurrency(changeCents) })
              : t("novoPedido.landed.paid"),
          }),
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650,
      );
    } catch (error) {
      if (isCashRegisterRequired(error)) {
        dispatch({ type: "submit", submit: { state: "created", tries } });
        setUi({ walletAsk: true });
        focus("#np-wallet");
      } else {
        const submit = { state: "payfail" as const, tries, msg: operatorErrorMessage(error, t, t("novoPedido.receive.failed")) };
        dispatch({ type: "submit", submit });
        // A tela saiu no meio do recebimento: fica em espera, "falta receber".
        if (closedRef.current || unmountedRef.current) holdDraft({ ...draftRef.current, submit });
        focus("#np-retry-pay");
      }
    } finally {
      sendingRef.current = false;
    }
  }

  const productsState: Np["productsState"] = productsQuery.isError && !productsQuery.data
    ? "error"
    : productsQuery.data
      ? "ready"
      : "loading";

  return {
    t,
    money: formatCurrency,
    mode,
    token,
    draft,
    dispatch,
    ui,
    setUi,
    abilities,
    channels,
    products,
    productsState,
    retryProducts: () => void productsQuery.refetch(),
    entries,
    productById,
    brands,
    brandName,
    missing,
    primary,
    total,
    change,
    canReceive,
    allowOverpayment,
    cashClosed,
    prepMinutes,
    // O campo de observacao so some quando o servidor DISSE que nao tem o
    // recurso (404 de API antiga); sem contato ele fica (o envio espera).
    itemNotes: intakeState !== "known" || itemNotes,
    deliveryNote: intakeState !== "known" || deliveryNote,
    intakeState,
    retryIntake,
    changeLimit,
    counterChangeLimit,
    outOfRangeAllowed,
    acceptsVoucher: settings?.publicOrderAcceptsVoucher === true,
    storeBanner,
    mesa: mesaState,
    otherBrandKeys,
    heldCount: held,
    act: actions,
    keys,
  };
}
