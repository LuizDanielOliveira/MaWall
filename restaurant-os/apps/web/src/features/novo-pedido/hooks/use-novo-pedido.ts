import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ModifierGroup, type Order, type OrderCustomerSuggestion, type PaymentMethod, type Product, type RestaurantTable } from "../../../lib/api";
import { invalidateDeliveryQueries } from "../../../realtime/delivery-query-invalidation";
import { RealtimeConnectionContext } from "../../../realtime/use-realtime";
import { useBranchSettingsContext } from "../../../app/use-branch-settings-context";
import { useOperationalFlags } from "../../../lib/use-operational-flags";
import { useAuth } from "../../../auth/use-auth";
import { markSelfStepUp, reuseSelfStepUp } from "../model/self-step-up";
import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { isCashRegisterRequired } from "../../../lib/payment-error-code.js";
import { operatorErrorMessage } from "../../../lib/operator-error";
import { panelChangeLimit } from "../../../components/orders/payment-choice";
import { flyTo } from "../../../ui/fly-to";
import { formatCurrency, formatTime } from "../../../ui/formatters";
import {
  addTableItem,
  adjustBillDiscount,
  adjustBillService,
  approveOnThisDevice,
  approversFor,
  createDelivery,
  createDirect,
  createTableOrder,
  fixedKey,
  INTAKE_FEATURE,
  intakeContext,
  NO_INTAKE_CONTEXT,
  openTable,
  releaseKey,
  releasePaymentKey,
  releaseTableKeys,
  resumeTableBill,
  sendTableOrder,
  sessionBill,
  sessionOrders,
  tableOrder,
} from "../api/novo-pedido-client";
import { novoPedidoAbilities, type NovoPedidoAbilities } from "../model/abilities";
import { adjustedTotal, approvalLive, DEFAULT_DISCOUNT_POLICY, discountCentsOf, discountState, feeState, NO_ADJUSTMENTS, servicePct, serviceState, type Adjustments, type AdjustPerms, type Approval, type DiscountAdj, type DiscountPolicy } from "../model/adjust";

import { adjustFeaturesOf, billDiscountBody, NO_ADJUST_FEATURES, serviceBody } from "../model/adjust-payload";
import type { SectionAccessContext } from "../../../lib/section-access";
import {
  addLine,
  frozenSent,
  isFrozen,
  newDraft,
  randomKey,
  reduceDraft,
  sentKeys,
  type Channel,
  type Draft,
  type HeldBuild,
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
  storedDraft,
  subscribeHeld,
  takeDraft,
  peekDraft,
  emitHeld,
} from "../model/draft-store";
import {
  ALL,
  brandsOfProduct,
  catalogEntries,
  fold,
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
  cancelledIds,
  contextRefusal,
  draftItemIds,
  EMPTY_PROGRESS,
  foreignIds,
  foreignLines,
  itemsAfterAdd,
  liveCharge,
  mergeProgress,
  mesaIdentity,
  mesaStarted,
  newMesa,
  orderFate,
  paidOf,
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
  tableTurn,
  tableView,
  togetherLines,
  type MesaDraft,
  type SessionBill,
  type TableProjection,
  type TableProgress,
} from "../model/mesa";
import { classifyError, type AdjustRefusal, type ApprovalReason } from "../model/refusal";
import { classifyPaymentError, paymentFate, type PaymentFate } from "../model/payment-outcome";
import {
  cashAmountToRegister,
  changeDue,
  chargesNow,
  hasContent,
  missing as missingOf,
  primaryLabel,
  totalOf,
  itemCount,
  itemsTotal,
  pickupWhoDone,
  deliveryClientMissing,
  onlyDigits,
} from "../model/rules";
import type { AddGuard, KeyBridge } from "./use-modal-keys";
import { gestureTime } from "./gesture-time";

/** O retangulo do elemento sem a escala do :active (o `scale(0.97)` do `.np-btn`). */
function unscaledRect(element: HTMLElement | null): AddGuard["rect"] {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const match = /matrix\(([-\d.e]+)/.exec(getComputedStyle(element).transform ?? "");
  const scale = match ? Number(match[1]) : 1;
  const grow = (size: number) => (scale > 0 && scale < 1 ? (size / scale - size) / 2 : 0);
  const dx = grow(rect.width);
  const dy = grow(rect.height);
  return { left: rect.left - dx, top: rect.top - dy, right: rect.right + dx, bottom: rect.bottom + dy };
}
import { buildHasContent, buildOfHeld, heldOf } from "../model/held-build";
import {
  BUILD_FOCUS,
  modeFor,
  desenhoNovoFor,
  type Actions,
  type BuildState,
  type IntakeState,
  type Mode,
  type Np,
  type Pop,
  type Ui,
  type FocusTarget,
} from "../np-context";

/** Sem permissao nenhuma de ajuste (abilities antigas, sem `adjust`). */
const NO_ADJUST_PERMS: AdjustPerms = { discount: false, discountHigh: false, fee: false, service: false };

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
  /**
   * Comanda viva (>= 1280 px, decisao 6 do dono): com ela, o pedido criado
   * chega ao host NA HORA (uma vez so) e o modal mostra "Pedido criado", que
   * espera o operador (N ou Enter = novo pedido; Esc ou Fechar = fecha com
   * `empty`, o pouso ja aconteceu). Sem ela (e abaixo de 1280 px), o modal
   * fecha sozinho com `created` como sempre.
   */
  onCreated?: (outcome: CreatedOutcome) => void;
};

export type CreatedOutcome = Extract<NovoPedidoOutcome, { kind: "created" }>;

/** O ultimo canal usado nesta aba: o modal abre nele. */
let lastChannel: Channel = "balcao";

/**
 * Abre no passo 1: entrega sem cliente pronto, mesa sem mesa escolhida e,
 * no modo largo abaixo de 1280 px (prototipo aprovado), retirada sem "para
 * quem". Na Comanda viva (`novo`) a retirada nao tem passo 1: o nome e o
 * telefone moram no cartao da comanda.
 */
function needsStep1(draft: Draft, mode: Mode, novo: boolean) {
  if (draft.channel === "entrega") return !clientDone(draft);
  if (draft.channel === "mesa") return !draft.table;
  if (draft.channel === "retirada") return mode === "wide" && !novo && !pickupWhoDone(draft);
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
  adoptFailed: false,
  heldUndo: null,
};

/** Quanto o botao principal espera depois que a montagem fecha (toque duplo, Enter repetido). */
export const SUBMIT_AFTER_BUILD_MS = 400;
/*
 * Depois de ADICIONAR (nunca depois de Voltar/Esc), por 750 ms (ADD_GUARD_MS,
 * em use-modal-keys) o botao principal inteiro e o lugar onde estava o
 * "Adicionar" (24 px de folga) nao aceitam ponteiro: cobre o toque duplo lento
 * do toque (o Chrome zera a contagem em ~300 ms e o 2o toque chega com
 * `detail` 1) e o duplo clique do Windows (ate 500 ms), sem depender de
 * `detail`. Vale para a barra de cima do nivel 2 (busca, "Em espera", X).
 */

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
  // Mesa que mudou de atendimento: o gesto ("Usar a conta nova", "Ir para a mesa").
  turn: "#np-adopt",
};

/** Outra aba levou o rascunho no meio do lancamento da mesa: para tudo aqui. */
const TAKEN = new Error("np-mesa-taken");
/** A mesa segue com o mesmo atendimento (ou nao se sabe ainda). */
const TURN_OK = { kind: "ok" } as const;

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
  const onCreatedRef = useRef(props.onCreated);
  onCreatedRef.current = props.onCreated;

  const [mode, setMode] = useState<Mode>(() => modeFor(window.innerWidth));
  const [wideEnough, setWideEnough] = useState(() => desenhoNovoFor(window.innerWidth));
  /** O desenho novo (Quadro do cardapio): modo largo e >= 1280 px. */
  const desenhoNovo = mode === "wide" && wideEnough;
  const desenhoNovoRef = useRef(desenhoNovo);
  desenhoNovoRef.current = desenhoNovo;
  useEffect(() => {
    const onResize = () => {
      setMode(modeFor(window.innerWidth));
      setWideEnough(desenhoNovoFor(window.innerWidth));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const channels = useMemo<Channel[]>(
    () => ["balcao", "retirada", ...(abilities.delivery ? (["entrega"] as const) : []), ...(abilities.table ? (["mesa"] as const) : [])],
    [abilities.delivery, abilities.table],
  );

  const [draft, dispatch] = useReducer(reduceDraft, null, () => {
    const owner = ownerRef.current;
    // Sem efeito na renderizacao (B1): o React pode descartar esta (um pedaco
    // do modal ainda chegando, o modo estrito) e rodar o inicializador de
    // novo, que tem de achar o mesmo rascunho. Tomar o rascunho (vivo desta
    // aba) e avisar a espera ficam para a montagem.
    const resumed = props.resumeKey ? peekDraft(owner, props.resumeKey) : null;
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
    needsStep1(draft, modeFor(window.innerWidth), modeFor(window.innerWidth) === "wide" && desenhoNovoFor(window.innerWidth))
      ? { ...INITIAL_UI, tab: "client" }
      : INITIAL_UI,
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
  // Retomado: a montagem o toma (vivo desta aba) e avisa a espera.
  const persistedRef = useRef(Boolean(props.resumeKey) && draft.key === props.resumeKey);
  /** O rascunho continua desta aba: aberto, com conteudo, nada concluido. */
  // A montagem aberta guardada no rascunho, para o `pagehide` (definida mais abaixo).
  const withOpenBuildRef = useRef<(current: Draft) => Draft>((current) => current);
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
      // Recarregar com a montagem aberta: ela vai junto (Quadro), mesmo que
      // seja a unica coisa feita.
      const current = withOpenBuildRef.current(draftRef.current);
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
    if (persistedRef.current && isLive(draftRef.current)) {
      keepLive(draftRef.current);
      // Retomado (ou remontado): a espera do host deixa de oferecer este. O
      // aviso sai depois da montagem, nunca no meio da renderizacao do modal
      // ("Cannot update a component while rendering", B1).
      emitHeld();
    }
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
  // Os Ajustes: cada secao so com o recurso anunciado (contrato 7.1).
  const adjustFeatures = intakeState === "known" ? adjustFeaturesOf(intake.features) : NO_ADJUST_FEATURES;
  const adjustPerms = abilities.adjust ?? NO_ADJUST_PERMS;
  const retryIntake = useCallback(() => void intakeQuery.refetch(), [intakeQuery]);

  /* --------------------------------- mesa --------------------------------- */

  // As mesas do painel (a mesma chave da Tela de Tudo e do salao: um
  // observador a mais, nenhum pedido a mais) e o que ja esta na conta da
  // escolhida. So com o canal Mesa aberto.
  const onMesa = draft.channel === "mesa" && abilities.table;
  // Sem o tempo real (socket caido), a mesa le de novo a cada 3 s, como o
  // salao: a conta de outro aparelho nunca fica velha na tela.
  const realtime = useContext(RealtimeConnectionContext);
  const poll = onMesa && realtime && !realtime.connected ? 3_000 : false;
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token),
    enabled: onMesa,
    staleTime: 5_000,
    refetchInterval: poll,
  });
  // "Lancar depois da conta pedida" vem das flags operacionais (como o
  // Vender), com o estado a vista: enquanto nao chegam, a regra e
  // DESCONHECIDA (nem trava a mesa, nem reabre a conta: o servidor decide).
  // A recusa do servidor ("a conta ja foi solicitada") prova a trava.
  const flagsQuery = useQuery({
    queryKey: ["operational-flags"],
    queryFn: () => api.operationalFlags(token),
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  const allowAfterKnown =
    draft.submit.code === "billRequested"
      ? false
      : typeof flagsQuery.data?.allowNewOrdersAfterBillRequested === "boolean"
        ? flagsQuery.data.allowNewOrdersAfterBillRequested
        : null;
  const allowAfterRequest = allowAfterKnown !== false;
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
    refetchInterval: poll,
  });
  // A conta do servidor (itens, servico, desconto, total, o que ja recebeu e
  // as cobrancas): so com `bill.view` (o mesmo sinal que faz a lista de mesas
  // trazer a conta). A chave esta no roteador do tempo real: desconto, envio
  // de outro aparelho, conta pedida ou reaberta e cancelamento a releem.
  const billVisible = Boolean(mesaView?.billId);
  const billQuery = useQuery({
    queryKey: ["table-session-bill", sessionId],
    queryFn: () => sessionBill(token, sessionId as string),
    enabled: onMesa && Boolean(sessionId) && billVisible,
    staleTime: 5_000,
    retry: false,
    refetchInterval: poll,
  });
  /*
   * A CONTA E OS PEDIDOS DA MESMA EPOCA. A projecao junta duas leituras (a
   * conta e os pedidos da sessao) que chegam cada uma no seu tempo: conta nova
   * com pedidos velhos soma o envio duas vezes; pedidos novos com conta velha
   * nao o somam. So vale o par lido junto: nenhuma das duas buscando, nenhuma
   * com erro mais novo que o dado. No meio de uma releitura fica o ultimo par
   * coerente (a linha nao pisca nem mente); com erro, so os fatos.
   */
  // O par tambem precisa ser lido DEPOIS do ultimo passo do lancamento: o
  // progresso (o que ja entrou no rascunho) e o rascunho lido tem de contar a
  // mesma historia, senao a linha recem-enviada some dos dois lados.
  // Marcado por cada passo do lancamento (e pelo gesto da mesa virada), na
  // hora do passo; outro rascunho (retomado) zera: o progresso dele nao nasceu
  // agora.
  const progressAt = useRef(0);
  const progressKey = useRef(draft.key);
  if (progressKey.current !== draft.key) {
    progressKey.current = draft.key;
    progressAt.current = 0;
  }
  const pairRef = useRef<{ sessionId: string; bill: SessionBill | null; orders: Order[] | null; at: number } | null>(null);
  const settled = (query: { isFetching: boolean; isError: boolean; errorUpdatedAt: number; dataUpdatedAt: number }) =>
    !query.isFetching && !(query.isError && query.errorUpdatedAt >= query.dataUpdatedAt);
  const billSettled = !billVisible || (settled(billQuery) && billQuery.data !== undefined);
  // Sem `order.view` os pedidos da mesa nunca chegam (403): a conta vale
  // sozinha no cartao, e a projecao nao existe (o rascunho da sessao e
  // desconhecido). A falha dessa leitura nao prende o cartao em erro.
  const linesReadable = abilities.tableLines;
  const ordersSettled = !linesReadable || (Boolean(sessionQuery.data) && settled(sessionQuery));
  if (sessionId && ordersSettled && billSettled) {
    const bill = billVisible ? billQuery.data ?? null : null;
    const orders = linesReadable ? sessionQuery.data ?? null : null;
    const old = pairRef.current;
    if (!old || old.sessionId !== sessionId || old.bill !== bill || old.orders !== orders) {
      const stamps = [linesReadable ? sessionQuery.dataUpdatedAt : null, billVisible ? billQuery.dataUpdatedAt : null].filter(
        (stamp): stamp is number => stamp !== null,
      );
      pairRef.current = { sessionId, bill, orders, at: stamps.length ? Math.min(...stamps) : 0 };
    }
  }
  const failed =
    (billVisible && billQuery.isError && billQuery.errorUpdatedAt >= billQuery.dataUpdatedAt) ||
    (linesReadable && sessionQuery.isError && sessionQuery.errorUpdatedAt >= sessionQuery.dataUpdatedAt);
  const pair = sessionId && !failed && pairRef.current?.sessionId === sessionId ? pairRef.current : null;
  // O par serve o cartao (a conta e uma leitura so); a projecao exige ainda
  // que ele seja mais novo que o ultimo passo do lancamento.
  const freshPair = pair && pair.at > progressAt.current ? pair : null;
  const orderLines = useMemo(
    () => (sessionId ? (sessionQuery.data ? sessionLines(sessionQuery.data) : null) : []),
    [sessionId, sessionQuery.data],
  );
  const draftFallback = mesaView?.draftItems;
  const cancelled = useMemo(() => cancelledIds(sessionQuery.data), [sessionQuery.data]);
  const foreignPending = useMemo(
    () => foreignIds(orderLines, draft.table, draftFallback ?? [], cancelled),
    [orderLines, draft.table, draftFallback, cancelled],
  );
  const foreign = useMemo(() => foreignLines(orderLines, foreignPending), [orderLines, foreignPending]);
  const together = useMemo(() => togetherLines(orderLines, draft.table), [orderLines, draft.table]);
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
  const billNow = billVisible ? pair?.bill ?? null : null;
  // A cobranca viva vem da leitura mais nova da conta (nunca da guardada).
  const charge = billVisible ? liveCharge(billQuery.data) : null;
  const servicePercent =
    typeof (settings as { serviceFeePercent?: unknown } | null | undefined)?.serviceFeePercent === "number"
      ? (settings as { serviceFeePercent: number }).serviceFeePercent
      : null;
  // O servico DESTA conta (Ajustes): so com o recurso anunciado; vale na
  // projecao como no servidor (vence o da filial, tambem com a conta pedida).
  const serviceOverride = adjustFeatures.service && draft.adjust?.service ? servicePct(draft.adjust.service, null) : null;
  // O desconto DESTA conta (Ajustes da Mesa): sobre a conta depois de lancar.
  const tableDiscount = adjustFeatures.discount && draft.channel === "mesa" ? draft.adjust?.discount ?? null : null;
  const cartCents = useMemo(() => draft.lines.reduce((sum, line) => sum + line.unitCents * line.qty, 0), [draft.lines]);
  const pendingCents = useMemo(
    () => pendingLines({ lines: draft.lines, table: draft.table }).reduce((sum, line) => sum + line.unitCents * line.qty, 0),
    [draft.lines, draft.table],
  );
  // A mesa mudou de atendimento desde a escolha? (no meio do envio, quem
  // decide e o proprio envio, que le a mesa de novo).
  const frozenNow = isFrozen(draft);
  const tablesLoaded = Boolean(tablesQuery.data);
  // A mesa como esta agora, mesmo no meio do envio: a projecao e o descartar
  // nunca contam com a sessao velha quando a mesa ja e de outro cliente (B2).
  const turnNow = useMemo(
    () => (tablesLoaded ? tableTurn(draft.table, mesaView, tableViews) : TURN_OK),
    [draft.table, mesaView, tableViews, tablesLoaded],
  );
  const turn = frozenNow ? TURN_OK : turnNow;
  // Congelado (envio no meio, ou sem resposta): quem confere o rascunho alheio
  // e o proprio envio, com o rascunho inteiro que o servidor devolve (e os
  // itens deste modal que a mesma chave traz de volta). A tela nao pede
  // "Enviar junto" por um item que pode ser deste mesmo pedido.
  const foreignWaiting = frozenNow ? 0 : foreignPending.length;
  // A projecao exata da conta depois de lancar (a regra do servidor); sem os
  // dados para ela, `null` e a sacola mostra so os fatos. Durante o envio
  // fica a de antes (o progresso anda antes de a leitura voltar).
  const lastProjection = useRef<TableProjection | null>(null);
  // A conta com um servico qualquer (o editor do servico mostra o "fica").
  const projectFor = useCallback(
    (override: number | null, discount: Pick<DiscountAdj, "mode" | "value"> | null = null) => {
      const mesa = draft.table;
      if (!mesa || !draft.lines.length) return null;
      // A mesa virou (outro cliente, ou livre de novo): ate o gesto do operador
      // nao se sabe em que conta as linhas entram; nunca na do cliente novo (B2).
      if (turnNow.kind !== "ok") return null;
      // Conta pedida com a regra da filial ainda desconhecida: nao se sabe se a
      // taxa trava ou se a conta reabre.
      if (mesaView?.requested && allowAfterKnown === null) return null;
      return projectBill({
        bill: billVisible ? freshPair?.bill ?? null : null,
        free: !sessionId,
        percent: servicePercent,
        reopening: reopenAtSend(mesa, mesaView, allowAfterRequest),
        servicePct: override,
        discountOf: discount ? (subtotal: number) => discountCentsOf(discount, subtotal) : null,
        addCents: centsToBill({
          pendingCents,
          orders: sessionId ? freshPair?.orders ?? null : [],
          mesa,
          hasSession: Boolean(sessionId),
        }),
      });
    },
    [allowAfterKnown, allowAfterRequest, billVisible, draft.lines.length, draft.table, freshPair, mesaView, pendingCents, servicePercent, sessionId, turnNow],
  );
  // Durante o envio fica a de antes (o progresso anda antes de a leitura voltar).
  const projection = useMemo(
    () => (draft.submit.state === "sending" ? lastProjection.current : projectFor(serviceOverride, tableDiscount)),
    [draft.submit.state, projectFor, serviceOverride, tableDiscount],
  );
  if (draft.submit.state !== "sending") lastProjection.current = projection;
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
      : billNow
        ? ("ready" as const)
        : failed
          ? ("error" as const)
          : ("loading" as const),
    retryBill: () => {
      if (billQuery.isError) void billQuery.refetch();
      if (sessionQuery.isError) void sessionQuery.refetch();
    },
    servicePercent,
    projection,
    cartCents,
    foreign: frozenNow ? [] : foreign,
    foreignCount: foreignWaiting,
    foreignUnits: frozenNow ? null : foreignUnits,
    together,
    onBill: billNow ? billNow.totalCents : mesaView?.billCents ?? null,
    paid: billNow ? paidOf(billNow) : mesaView?.paidCents ?? 0,
    splits: billNow?.splits?.length ?? 0,
    charge,
    turn,
    allowAfterRequest,
    allowAfterKnown,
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
      // O pausado no lugar e do quadro (>= 1280 px); abaixo, o fim (a main).
      pausedInPlace: desenhoNovo,
      // Com varias marcas, a categoria que nao vende em loja nenhuma nao entra
      // (so na Comanda viva; abaixo de 1280 px o cardapio e o da main).
      orphansOut: desenhoNovo && brandOptions.length > 0,
    });
    if (!keepInPlace.current && products.length) keepInPlace.current = sellableIds(list);
    return list;
  }, [brandOptions.length, desenhoNovo, effBrand, products, streetSale]);
  // Comanda viva: o trilho esconde os pausados, menos os que vendiam na abertura (B5).
  const soldAtOpen = useMemo(() => {
    void entries;
    return keepInPlace.current;
  }, [entries]);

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
    // Linha que ja esta no servidor (rascunho da mesa) tem o preco e a vez que
    // o servidor gravou: nao se reconfere (nada a aceitar, nada a tirar daqui).
    const onServer = sentKeys({ table: draft.table });
    // Confere pela lista INTEIRA (ativo + disponivel), nunca pela grade: com
    // varias marcas a grade tira o orfao (`orphansOut`), que existe, esta ativo
    // e o servidor aceita; marca-lo "acabou" mentiria. A marca e do "Falta".
    const whole = catalogEntries(products, { brandId: null, streetSale, pausedInPlace: true });
    for (const line of draft.lines) {
      if (onServer.has(line.key)) continue;
      const product = productById.get(line.productId);
      const entry = whole.find((item) => item.product.id === line.productId);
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
  }, [draft.created, draft.lines, draft.submit.state, draft.table, productById, products, productsQuery.isSuccess, setUi, streetSale]);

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
  // O limite da filial e o "desconto ligado" (flags operacionais; contrato 7.3).
  const flagValues = (flagsQuery.data ?? {}) as { allowDiscounts?: unknown; defaultDiscountLimitPercent?: unknown };
  // As regras do desconto: o `intake-context` (quando o servidor anuncia) vence
  // as flags operacionais; sem nenhum, R$ 50 e limite desconhecido.
  const discountLimitPct =
    typeof intake.defaultDiscountLimitPercent === "number"
      ? intake.defaultDiscountLimitPercent
      : typeof flagValues.defaultDiscountLimitPercent === "number"
        ? flagValues.defaultDiscountLimitPercent
        : null;
  const allowDiscounts = (intake.allowDiscounts ?? flagValues.allowDiscounts) !== false;
  const discountPolicy: DiscountPolicy = { approvalCents: intake.discountApprovalCents ?? DEFAULT_DISCOUNT_POLICY.approvalCents, limitPct: discountLimitPct };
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
        ? {
            view: mesaView,
            locked: tableIsLocked,
            canReopen,
            foreign: foreignWaiting ? foreignUnits ?? foreignWaiting : 0,
            turn: turn.kind === "ok" ? null : turn.kind,
            turnTo: turn.kind === "moved" ? turn.to.code : undefined,
            charge: Boolean(charge),
          }
        : undefined,
    channelOff: draft.channel === "mesa" && !channels.includes("mesa"),
    intake: intakeState,
    adjust: {
      perms: adjustPerms,
      discount: adjustFeatures.discount && allowDiscounts,
      fee: adjustFeatures.fee,
      surcharge: adjustFeatures.surcharge,
      service: adjustFeatures.service,
      limitPct: discountLimitPct,
      approvalCents: discountPolicy.approvalCents,
      mesaBase: draft.channel === "mesa" ? projection?.subtotalCents ?? null : null,
    },
  });
  const primary = primaryLabel(draft, canReceive, reopenAtSend(draft.table, mesaView, allowAfterRequest));
  // Os Ajustes como a tela os ve: as secoes deste canal, o desconto contra os
  // itens de agora e os totais (o mesmo calculo do total e do corpo).
  const quotedFee = draft.channel === "entrega" ? deliveryFee({ channel: "entrega", address: draft.address ?? null }) : null;
  // A taxa trocada vale sobre a cotacao em que o gerente a trocou: o endereco
  // mudou (outra cotacao), a troca sai e a sacola avisa no lugar (Metade de
  // uma cotacao velha nunca fica calada).
  const feeAdj = draft.adjust?.fee ?? null;
  const feeBase = feeAdj?.quotedCents;
  useEffect(() => {
    if (draft.channel !== "entrega" || !feeAdj || feeBase === undefined || quotedFee === null || quotedFee === feeBase || isFrozen(draft)) return;
    dispatch({ type: "adjust", patch: { fee: null } });
    setUi({ feeReset: feeAdj.feeCents });
  }, [draft, feeAdj, feeBase, quotedFee, setUi]);
  const adjustTotals = adjustedTotal({
    itemsCents: itemsTotal(draft.lines),
    quotedFeeCents: quotedFee,
    adjust: draft.adjust,
    perms: adjustPerms,
    channel: draft.channel,
  });
  // A base do desconto: os itens; na Mesa, a conta depois de lancar.
  const discountBase = draft.channel === "mesa" ? projection?.subtotalCents ?? itemsTotal(draft.lines) : itemsTotal(draft.lines);
  const adjustCtx = {
    features: adjustFeatures,
    perms: adjustPerms,
    limitPct: discountLimitPct,
    allowDiscounts,
    // Na Mesa, o servico e o desconto DESTA conta (as rotas pedem
    // `bill.discount.apply`).
    any:
      draft.channel === "mesa"
        ? (adjustFeatures.service || (adjustFeatures.discount && allowDiscounts)) && adjustPerms.discount && abilities.table
        : // Sem `bill.discount.apply` o botao fica: o painel diz por que nao ha desconto.
          (adjustFeatures.discount && allowDiscounts) || adjustFeatures.surcharge || (draft.channel === "entrega" && adjustFeatures.fee),
    discount: discountState(draft.adjust?.discount, discountBase, adjustPerms, discountPolicy),
    policy: discountPolicy,
    discountBase,
    // O total com outro desconto em R$ (o "fica" do editor).
    discountAfter: (cents: number) =>
      draft.channel === "mesa"
        ? projectFor(serviceOverride, { mode: "brl", value: cents })?.totalCents ?? null
        : adjustTotals.totalCents + adjustTotals.discountCents - cents,
    fee: draft.channel === "entrega" ? feeState(draft.adjust?.fee, quotedFee, adjustPerms) : null,
    service: draft.channel === "mesa" ? serviceState(draft.adjust?.service, adjustPerms) : null,
    housePct: servicePercent,
    serviceAfter: (pct: number | null) => (draft.channel === "mesa" ? projectFor(pct, tableDiscount) : null),
    totals: adjustTotals,
    quotedFeeCents: quotedFee,
    approvers: (action: string) => approversFor(token, action),
    selfId: auth.user?.id ?? null,
    selfReuse: (amountCents: number) => reuseSelfStepUp(auth.user?.id ?? null, auth.user?.name ?? "", amountCents),
    approve: async (input: { approverId: string; code: string; action: string; amountCents: number }): Promise<Approval> => {
      // O PROPRIO LOGADO (decisao do coordenador, 11/11): o segundo fator do
      // painel (`POST /auth/mfa/step-up`, o mesmo do estorno), um codigo que
      // vale 300 s; o ajuste segue sem comprovante. Outra pessoa: o comprovante
      // por ajuste da rota de aprovacao.
      if (input.approverId === auth.user?.id) {
        await api.mfaStepUp("totp", input.code);
        return markSelfStepUp(input.approverId, auth.user?.name ?? "", input.amountCents);
      }
      const reply = await approveOnThisDevice(token, {
        approverUserId: input.approverId,
        code: input.code,
        action: input.action,
        amountCents: input.amountCents,
      });
      return {
        token: reply.approvalToken,
        byId: reply.approver.id,
        byName: reply.approver.name,
        upToCents: reply.maxAmountCents,
        at: Date.now(),
        ...(Number.isFinite(Date.parse(reply.expiresAt)) ? { expiresAt: Date.parse(reply.expiresAt) } : {}),
      };
    },
  };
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

  // B1: a montagem e o Conferir pegam o foco ao abrir. A busca (ou o menu)
  // que os abriu desmonta e o foco caia no body por mais de 1 s: sem anel, o
  // Tab recomecava do comeco e o leitor de tela perdia o lugar. So quando o
  // foco se perdeu; quem abriu por um botao que fica continua nele.
  const viewSeen = useRef(ui.view);
  useEffect(() => {
    if (viewSeen.current === ui.view) return;
    viewSeen.current = ui.view;
    const active = document.activeElement;
    if (active && active !== document.body && dialogRef.current?.contains(active)) return;
    if (ui.view === "build") focus(BUILD_FOCUS);
    else if (ui.view === "conferir") focus("#np-full-back");
  }, [ui.view, dialogRef, focus]);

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

  /**
   * O pedido criado (e, cobrando agora, recebido). Sem `onCreated` (ou abaixo
   * de 1280 px): o "{code} na cozinha" do botao e o modal fecha sozinho com o
   * pedido (como sempre). Com ele (decisao 6): o host recebe o pedido NA HORA,
   * uma vez so, e a tela "Pedido criado" espera o operador.
   */
  const landedRef = useRef(false);
  const landCreated = useCallback(
    (outcome: CreatedOutcome, current: Draft, totalCents: number, extraItems = 0) => {
      const host = onCreatedRef.current;
      if (!host || !desenhoNovoRef.current) {
        later(() => finish(outcome), window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650);
        return;
      }
      if (landedRef.current || closedRef.current) return;
      landedRef.current = true;
      // "Novo pedido" nasce no mesmo canal deste.
      lastChannel = current.channel;
      const mesa = current.channel === "mesa" ? current.table : null;
      setUi({
        done: {
          code: outcome.code,
          channel: current.channel,
          who: mesa ? mesa.code : current.customer.name.trim(),
          brand: mesa ? "" : brandName(current.brandId),
          count: itemCount(current.lines) + extraItems,
          totalCents,
          note: outcome.feedback,
          tone: outcome.tone,
        },
        pop: null,
        popAnchor: null,
        noteOpen: false,
      });
      host(outcome);
    },
    [brandName, finish, later, setUi],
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

  /** Poe a linha na sacola; `false` = a sacola esta cheia (50 linhas) e nada entrou. */
  const pushLine = useCallback(
    (line: Line, from: HTMLElement | null, product: Product): boolean => {
      const { key, full } = addLine(draftRef.current, line);
      if (full) {
        const at = Date.now();
        setUi({ cartFull: at });
        later(() => setUi((u) => (u.cartFull === at ? { cartFull: null } : {})), 4_200);
        return false;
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
      return true;
    },
    [autoBrand, flyToLine, later, setUi],
  );

  // A montagem aberta com algo feito nunca se perde ao sair dela (outra
  // montagem, o Conferir, os Ajustes, voltar ao cardapio): fica guardada no
  // rascunho. A edicao de uma linha nao guarda (a linha fica). A guardada so
  // sai do rascunho quando vira linha (Adicionar) ou e descartada; retomar a
  // deixa la (R2). `consumedRef`: so o que foi ADICIONADO de verdade (R3).
  const consumedRef = useRef(new Set<string>());
  /** A montagem aberta como fica guardada (null: nada a guardar). */
  // ABAIXO DE 1280 NAO SE CRIA "MONTANDO" (regra do coordenador, 12/11): sem
  // o desenho novo, Voltar/Esc/Ajustes/outro produto descartam a montagem como
  // a producao (7848e4af). Excecao unica: a que veio de uma guardada (criada
  // acima do corte) volta a ser guardada ao sair.
  const holdable = useCallback((build: BuildState) => desenhoNovo || Boolean(build.fromHeld), [desenhoNovo]);
  const openHeld = useCallback((): HeldBuild | null => {
    const open = uiRef.current.build;
    if (!open || open.editKey || !holdable(open) || !buildHasContent(open)) return null;
    if (open.holdKey && consumedRef.current.has(open.holdKey)) return null;
    const name = productById.get(open.productId)?.name ?? "";
    return heldOf(open, name, open.holdKey ?? randomKey());
  }, [holdable, productById]);
  const stashBuild = useCallback(() => {
    const held = openHeld();
    if (held) dispatch({ type: "hold", build: held });
  }, [openHeld]);
  /** O rascunho com a montagem aberta ja guardada (para gravar de uma vez: fechar, espera, recarregar). */
  const withOpenBuild = useCallback(
    (current: Draft): Draft => {
      if (isFrozen(current)) return current;
      const held = openHeld();
      if (held) return reduceDraft(current, { type: "hold", build: held });
      // A retomada esvaziada (B7) sai da espera junto: nunca volta como era.
      const open = uiRef.current.build;
      if (open && !open.editKey && open.holdKey && !buildHasContent(open)) return reduceDraft(current, { type: "unhold", key: open.holdKey });
      return current;
    },
    [openHeld],
  );
  withOpenBuildRef.current = withOpenBuild;
  // Toda saida da montagem guarda o que tem conteudo (o dono: dado digitado
  // nunca se perde), inclusive as que nao passam pelo Voltar/X: canal
  // desligado no meio, passo do cliente, Conferir, Ajustes.
  const lastBuildRef = useRef<BuildState | null>(null);
  // A tela trocou da montagem para o cardapio/sacola: o botao principal da
  // sacola fica no mesmo canto do "Adicionar"; o 2o toque de um toque duplo
  // (ou o Enter repetido) nunca lanca o pedido (ver `submit`).
  const leftBuildAt = useRef(Number.NEGATIVE_INFINITY);
  const addGuard = useRef<AddGuard>({ rect: null, at: Number.NEGATIVE_INFINITY });
  const activeBuild = ui.view === "build" ? ui.build : null;
  useLayoutEffect(() => {
    const prev = lastBuildRef.current;
    lastBuildRef.current = activeBuild;
    // A hora do GESTO que saiu da montagem (o clique no Adicionar), nao a do efeito.
    if (prev && !activeBuild) leftBuildAt.current = gestureTime();
    if (!prev || prev.editKey || !prev.holdKey || activeBuild?.holdKey === prev.holdKey) return;
    // Saiu da montagem sem limpar a montagem (a vista mudou): limpa, para ela
    // nunca voltar duas vezes (aberta e guardada).
    if (uiRef.current.build === prev) setUi({ build: null });
    if (consumedRef.current.has(prev.holdKey) || isFrozen(draftRef.current) || !holdable(prev)) return;
    if (!buildHasContent(prev)) {
      // Retomada e esvaziada (tirou o sabor) e saiu: a guardada antiga NAO
      // volta como era nem trava o pedido; sai com o mesmo Desfazer do X (B7).
      const list = draftRef.current.held ?? [];
      const index = list.findIndex((item) => item.key === prev.holdKey);
      if (index < 0) return;
      dispatch({ type: "unhold", key: prev.holdKey });
      const at = Date.now();
      setUi({ heldUndo: { build: list[index], index, at } });
      later(() => setUi((u) => (u.heldUndo?.at === at ? { heldUndo: null } : {})), 6_000);
      return;
    }
    // A mesma chave: atualiza a guardada no lugar (retomada e mexida).
    dispatch({ type: "hold", build: heldOf(prev, productById.get(prev.productId)?.name ?? "", prev.holdKey) });
  }, [activeBuild, holdable, later, productById, setUi]);

  const openBuilder = useCallback(
    (product: Product, options: { editKey?: string; fromConferir?: boolean; qty?: number } = {}) => {
      const current = draftRef.current;
      if (isFrozen(current)) return;
      stashBuild();
      const line = options.editKey ? current.lines.find((item) => item.key === options.editKey) : null;
      const build: BuildState = {
        productId: product.id,
        editKey: options.editKey ?? null,
        fromConferir: Boolean(options.fromConferir),
        // "2 calabresa" + Enter (a busca do cardapio): a montagem abre com 2.
        qty: line?.qty ?? Math.max(1, Math.min(99, options.qty ?? 1)),
        qty0: line?.qty ?? Math.max(1, Math.min(99, options.qty ?? 1)),
        holdKey: randomKey(),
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
    [setUi, stashBuild],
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
        // "2 smash" abre a montagem com 2 so no desenho novo; abaixo de 1280,
        // como a main, abre com 1.
        openBuilder(product, desenhoNovo ? { qty } : {});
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
    [desenhoNovo, later, openBuilder, pushLine, setUi],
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
      // O retangulo do "Adicionar" (ver ADD_GUARD_MS): o 2o toque ali nao vale.
      // A hora do GESTO que adicionou (sem gesto: a adicao automatica, o agora).
      addGuard.current = { rect: unscaledRect(from), at: gestureTime() };
      if (build.editKey) {
        dispatch({ type: "replace", key: build.editKey, line });
        setUi({ fresh: { key: line.key, n: Date.now() } });
        backFromBuild(line.key);
        return;
      }
      // Sacola cheia (R4): a montagem NAO fecha nem se perde; o aviso aparece
      // no proprio rodape (Quadro) e na sacola.
      if (!pushLine(line, from, detail)) {
        setUi({ build: { ...build, hint: { kind: "full" } } });
        return;
      }
      if (build.holdKey) {
        consumedRef.current.add(build.holdKey);
        dispatch({ type: "unhold", key: build.holdKey });
      }
      setUi({ build: null, view: "menu" });
      focus("#np-search", true);
    },
    [backFromBuild, focus, pushLine, setUi, t],
  );

  const removeLine = useCallback(
    (key: string) => {
      const current = draftRef.current;
      const index = current.lines.findIndex((line) => line.key === key);
      // A linha que ja esta na mesa nao sai daqui: nada de "Desfazer" falso.
      if (index < 0 || isFrozen(current) || sentKeys(current).has(key)) return;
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
      // Comanda viva (pagamento sempre aberto): o Vale e so da Entrega com a
      // loja que o aceita; no canal que nao o aceita a forma volta a vazia (o
      // botao nao existe la). Abaixo de 1280 px fica como hoje (o resumo).
      if (desenhoNovo && current.payment.method === "vale" && !(channel === "entrega" && settings?.publicOrderAcceptsVoucher === true)) {
        dispatch({ type: "payment", patch: { method: null, cashCents: null, cardKind: null, editing: false } });
      }
      const toClient = needsStep1({ ...current, channel }, mode, desenhoNovo);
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
      // Retirada sem "para quem": o Telefone (no passo 1, ou no cartao da Comanda viva).
      focus(channel === "retirada" && (toClient || (desenhoNovo && !pickupWhoDone(current))) ? "#np-who-phone" : "#np-search");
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
      // Mesa com a conta travada (sem a intencao de reabrir): "Ir para os itens"
      // nao anda, nem por aqui (M3; a trava nao mora so no botao).
      const current = draftRef.current;
      const mesa = current.channel === "mesa" ? current.table : null;
      if (mesa && tableIsLocked && !mesa.reopen && !mesa.progress.resumed) return;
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
        if (uiRef.current.adoptFailed) setUi({ adoptFailed: false });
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
      // Com cobranca viva na conta, reabrir quebraria a cobranca (M2-2).
      if (!canReopen || !draftRef.current.table || charge) return;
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
    adoptTable: () => void adoptTable(),

    tapProduct,
    stashBuild,
    openBuilder,
    confirmBuild,
    cancelBuild: () => {
      stashBuild();
      backFromBuild(uiRef.current.build?.editKey ?? null);
    },
    resumeBuild: (key) => {
      const held = (draftRef.current.held ?? []).find((item) => item.key === key);
      if (!held || isFrozen(draftRef.current)) return;
      stashBuild();
      // A guardada FICA no rascunho ate virar linha ou ser descartada (R2).
      setUi({ view: "build", build: buildOfHeld(held, performance.now()), tab: "menu", pop: null, popAnchor: null, qtyKey: null, heldUndo: null });
      // Quadro: o campo do sabor (ou o Adicionar, ja semeada). Builder antigo:
      // o foco de sempre da montagem (o 1o grupo), nunca o Adicionar (um Enter
      // em seguida adicionaria a retomada sem olhar).
      focus(desenhoNovo ? ["#np-flv-q", "#np-build-add"] : [".np-group:not([hidden]) [data-rv][tabindex='0']", ".np-group:not([hidden]) button", "#np-build-back"]);
    },
    discardBuild: (key) => {
      const list = draftRef.current.held ?? [];
      const index = list.findIndex((item) => item.key === key);
      if (index < 0) return;
      dispatch({ type: "unhold", key });
      const at = Date.now();
      setUi({ heldUndo: { build: list[index], index, at } });
      later(() => setUi((u) => (u.heldUndo?.at === at ? { heldUndo: null } : {})), 6_000);
      focus("#np-undo-held");
    },
    undoDiscardBuild: () => {
      const undo = uiRef.current.heldUndo;
      if (!undo) return;
      dispatch({ type: "hold", build: undo.build, index: undo.index });
      setUi({ heldUndo: null });
      focus(`[data-held="${undo.build.key}"] .np-held-resume`);
    },
    dropEdited: () => {
      const build = uiRef.current.build;
      if (!build?.editKey) return;
      const fromConferir = build.fromConferir;
      setUi({ build: null, view: fromConferir ? "conferir" : "menu" });
      removeLine(build.editKey);
    },
    incLine: (key, delta) => {
      const line = draftRef.current.lines.find((item) => item.key === key);
      if (!line || isFrozen(draftRef.current) || sentKeys(draftRef.current).has(key)) return;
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
      if (!line || sentKeys(draftRef.current).has(key)) return;
      const product =
        productById.get(line.productId) ??
        ({ id: line.productId, name: line.name, priceCents: line.baseCents } as Product);
      openBuilder(product, { editKey: key, fromConferir });
    },
    swapLine: (key) => {
      const line = draftRef.current.lines.find((item) => item.key === key);
      if (!line || isFrozen(draftRef.current) || sentKeys(draftRef.current).has(key)) return;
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
      if (sentKeys(draftRef.current).has(key)) return;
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
      // Itens deste pedido ja no rascunho da mesa: descartar daqui os deixaria
      // orfaos na comanda (o garcom os enviaria; o caixa nao pede a conta). O
      // menu nem oferece; o caminho e lancar, ou o Salao tira (30/32/57). A
      // mesa que virou (sessao velha fechada ou cancelada) nao tem rascunho
      // vivo com eles: descarta (B2).
      if (current.channel === "mesa" && current.table?.progress.sent.length && turnNow.kind !== "turned") return;
      discardDraft(ownerRef.current, current);
      // As chaves dos passos da mesa voltam com o "Desfazer" (moram no progresso).
      void releaseTableKeys(current.table?.progress.keys);
      finish({ kind: "discarded" });
    },
    close: () => {
      const current = draftRef.current;
      if (current.submit.state === "ok") {
        // "Pedido criado" na tela (decisao 6): o host ja pousou o pedido; so fecha.
        if (uiRef.current.done) finish({ kind: "empty" });
        return;
      }
      // Mesa lancando: o passo em voo e os seguintes acabam aqui, com a tela
      // aberta (o prototipo nao fecha no envio; o botao diz "Lancando...").
      if (current.channel === "mesa" && current.submit.state === "sending") return;
      // Criado, aberto ou apagado em outra aba: a outra cuida; aqui so sai.
      if (current.submit.state === "elsewhere") {
        finish({ kind: "empty" });
        return;
      }
      // Recebendo, ou relendo a conta antes de dizer se entrou: o dinheiro
      // esta no meio; o botao diz "Recebendo..." ou "Conferindo...".
      if (current.submit.state === "sending" && (current.submit.stage === "receive" || current.submit.stage === "check")) return;
      if (current.created) {
        actions.payLater();
        return;
      }
      if (hasContent(withOpenBuild(current))) {
        // A montagem aberta vai junto para a espera (fechar pelo X ou pelo veu).
        const kept = withOpenBuild(current);
        // Sem espaco no aparelho: avisa no proprio modal e so fecha no
        // segundo toque (o rascunho fica so nesta aba ate recarregar).
        if (!holdDraft(kept) && !uiRef.current.holdFailed) {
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
    // Hora de evento contra hora de evento, sem limite inferior.
    justLeftBuild: (stamp = performance.now()) => stamp - leftBuildAt.current < SUBMIT_AFTER_BUILD_MS,
    addGuard: () => addGuard.current,
    receive: () => void receive(),
    payLater: () => void payLater(),
    otherMethod: () => void otherMethod(),
    openAdjust: () => {
      const current = draftRef.current;
      if (current.created || isFrozen(current)) return;
      stashBuild();
      setUi({ view: "ajustes", build: null, pop: null, popAnchor: null, qtyKey: null, ...(mode !== "wide" ? { tab: "menu" as const } : {}) });
      focus(["#aj-row-disc", "#aj-row-svc", "#aj-back"]);
    },
    closeAdjust: () => {
      setUi({ view: "menu" });
      focus(["#np-adj-btn", "#np-search"]);
    },
    setAdjust: (patch: Partial<Adjustments>) => dispatch({ type: "adjust", patch }),
    goToMissing: () => {
      const lack = missing;
      if (!lack) return;
      if (lack.focus === "adjust") {
        setUi({ view: "ajustes", build: null, pop: null, ...(mode !== "wide" ? { tab: "menu" as const } : {}) });
        focus(["#aj-row-disc", "#aj-row-svc", "#aj-back"]);
        return;
      }
      const toCart = ["who", "pay", "cash", "wallet", "lines", "brand", "note"].includes(lack.focus);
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
        // as deixa numa linha so (68), entao ela fecha (o texto fica). A
        // observacao longa demais abre, com o contador a vista (A3).
        noteOpen: lack.focus === "note" ? true : ["pay", "cash", "wallet"].includes(lack.focus) ? false : u.noteOpen,
      }));
      const targets: Record<string, FocusTarget> = {
        build: "#np-build-add",
        // A linha com problema: o conserto, ou a propria linha (que abre a edicao).
        lines: [".np-line[data-bad] .np-fix", ".np-line[data-bad] .np-line-main"],
        who: "#np-who-name",
        search: "#np-search",
        brand: "#np-brandfix",
        pay: "#np-pay-first",
        // O "Outro" recusado (ou curto, ou acima do teto) e onde se corrige.
        cash: ['#np-cash-other[aria-invalid="true"]', "#np-cash-first"],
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
        turn: "#np-adopt",
        channel: ".np-primary",
        intake: ["#np-intake-retry", ".np-primary"],
        pickBrand: "#np-brand",
        note: ["#np-note", "#np-note-btn"],
      };
      // Montagem guardada (Quadro): o Retomar dela, na sacola ou no Conferir.
      const target = lack.code === "finishHeld" ? ["[data-hold] .np-held-resume", "[data-hold] .np-held-x"] : targets[lack.focus];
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
      // "Pedido criado" na tela: o pedido ja foi para a cozinha; nunca vai
      // para a espera (seria refeito a mao, em dobro).
      if (current.submit.state === "sending" || current.submit.state === "ok") return;
      const next = takeDraft(ownerRef.current, key);
      if (!next) return;
      // O que estava aberto vai para a espera, inclusive o pedido criado que
      // falta receber (retomado, volta direto para o recebimento) e a montagem
      // aberta (Quadro).
      const kept = withOpenBuild(current);
      // A montagem aberta foi junto com o rascunho que saiu: o efeito de
      // "toda saida guarda" esquece ela (nunca a poe no rascunho que entra) e
      // nada vira "consumido" (R3: so o que foi adicionado).
      lastBuildRef.current = null;
      if (hasContent(kept)) holdDraft(kept);
      else dropDraft(ownerRef.current, current.key);
      persistedRef.current = true;
      rechecked.current = false;
      dispatch({ type: "load", draft: next });
      // O rascunho que entra e outro pedido: o pouso dele ainda nao aconteceu.
      landedRef.current = false;
      const toClient = needsStep1(next, mode, desenhoNovo);
      setUiState({ ...INITIAL_UI, tab: toClient ? "client" : "menu" });
      focus(toClient ? (next.channel === "mesa" ? CLIENT_FOCUS.table : "#np-phone") : "#np-search");
    },
    focus,
  };

  /* --------------------------------- envio --------------------------------- */

  const sendingRef = useRef(false);

  async function send() {
    if (sendingRef.current) return;
    // Balcao, Retirada e Entrega: o comprovante do gerente que venceu (300 s)
    // no rascunho editavel nao vai ao servidor; o gerente confirma de novo.
    // (Congelado reenvia o corpo gravado: o servidor decide.)
    const ahead = draftRef.current;
    if (ahead.channel !== "mesa" && !isFrozen(ahead)) {
      const kept = ahead.adjust;
      const now = Date.now();
      const stale = [kept?.discount?.approval, ahead.channel === "entrega" ? kept?.fee?.approval : null].some(
        (approval) => approval && !approvalLive(approval, now),
      );
      if (stale) {
        approvalRefused(ahead, ahead.submit.tries);
        return;
      }
    }
    if (draftRef.current.channel === "entrega") {
      await sendDelivery();
      return;
    }
    if (draftRef.current.channel === "mesa") {
      // A Mesa sumiu para esta pessoa (M2-9): nada sai pelo canal que ela nao tem.
      if (channels.includes("mesa")) await sendTable();
      return;
    }
    sendingRef.current = true;
    const current = draftRef.current;
    // Congelado (resposta que nao voltou): o MESMO corpo do primeiro envio, e a
    // chave dele. So um rascunho editavel refaz o corpo com o contexto da hora.
    const frozen = frozenSent(current, "direct");
    const body = frozen ? frozen.body : directBody(current, { itemNotes, counterChangeLimit, adjust: adjustFeatures });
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
      landCreated(
        { kind: "created", orderId: order.id, code, channel: current.channel, tone: "ok", feedback: t("novoPedido.landed.created") },
        current,
        order.bill?.totalCents ?? totalOf(current),
      );
    } catch (error) {
      const verdict = classifyError(error, current.lines);
      if (verdict.kind === "approval") {
        approvalRefused(current, tries, verdict.why, verdict.reason);
      } else if (verdict.kind === "adjust") {
        adjustRefused(current, tries, verdict.group, verdict.phrase);
      } else if (verdict.kind === "refused") {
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

  /**
   * A aprovacao do gerente venceu (300 s), ja foi usada ou faltou: o servidor
   * recusou SEM criar o pedido. As aprovacoes saem do rascunho, o envio volta a
   * ser editavel e o Falta pede o gerente de novo. A chave do envio nao muda
   * (o token fica fora da identidade, contrato 2).
   */
  function approvalRefused(current: Draft, tries: number, why: "invalid" | "required" = "invalid", reason?: ApprovalReason) {
    // O porque do servidor (contrato 2.5): acima do limite, R$ 50 ou mais, sem permissao.
    const msgKey =
      why === "invalid"
        ? "novoPedido.adjust.approvalExpired"
        : reason === "OVER_BRANCH_LIMIT"
          ? "novoPedido.adjust.approvalOverLimit"
          : reason === "HIGH_AMOUNT"
            ? "novoPedido.adjust.approvalHigh"
            : reason === "NO_DISCOUNT_PERMISSION"
              ? "novoPedido.adjust.approvalNoPermission"
              : "novoPedido.adjust.approvalRequired";
    const submit = { state: "refused" as const, tries, msg: t(msgKey) };
    dispatch({ type: "submit", submit });
    const adjust = current.adjust ?? NO_ADJUSTMENTS;
    // `required`: o servidor diz que falta o gerente (o teto em R$ do ambiente,
    // o limite da filial): o ajuste so sai com o comprovante (`force`), e o
    // Falta pede o gerente (sem laco de "venceu").
    // Sem permissao de desconto o gerente nao e caminho (quem pede precisa de
    // `bill.discount.apply`): a frase diz e nada forca o teclado do gerente.
    const asks = why === "required" && reason !== "NO_DISCOUNT_PERMISSION";
    const discountForce = asks && Boolean(adjust.discount);
    const feeForce = asks && !adjust.discount && Boolean(adjust.fee);
    dispatch({
      type: "adjust",
      patch: {
        discount: adjust.discount ? { ...adjust.discount, approval: null, ...(discountForce ? { force: true } : {}) } : null,
        fee: adjust.fee ? { ...adjust.fee, approval: null, ...(feeForce ? { force: true } : {}) } : null,
        service: adjust.service ? { ...adjust.service, approval: null } : null,
      },
    });
    if (closedRef.current || unmountedRef.current) holdDraft({ ...current, submit });
    focus(["#np-adj-btn", ".np-primary"]);
  }

  /**
   * Um ajuste recusado na criacao (desconto que nao bate, acrescimo, motivo,
   * taxa, desconto desligado na filial): nada foi criado; a frase e nossa (no
   * idioma da tela), e os Ajustes abrem para corrigir.
   */
  function adjustRefused(current: Draft, tries: number, group: AdjustRefusal, phrase: string) {
    const submit = { state: "refused" as const, tries, msg: t(`novoPedido.adjust.refused.${phrase}`) };
    dispatch({ type: "submit", submit });
    if (group === "disabled") void queryClient.invalidateQueries({ queryKey: ["operational-flags"] });
    if (group === "discount" || group === "disabled") void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
    if (closedRef.current || unmountedRef.current) {
      holdDraft({ ...current, submit });
      return;
    }
    setUi({ view: "ajustes", build: null, pop: null, ...(mode !== "wide" ? { tab: "menu" as const } : {}) });
    focus(["#aj-row-disc", "#aj-row-extra", "#aj-row-fee", "#aj-back"]);
  }

  /** Entrega: `POST /delivery` com a chave do rascunho; a forma ja vai junto. */
  async function sendDelivery() {
    if (sendingRef.current) return;
    sendingRef.current = true;
    const current = draftRef.current;
    const frozen = frozenSent(current, "delivery");
    const body = frozen ? frozen.body : deliveryBody(current, { itemNotes, deliveryNote, adjust: adjustFeatures });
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
      // A taxa do gerente vale como foi (o servidor nao a recota).
      const override = (body as { deliveryFeeOverrideCents?: unknown }).deliveryFeeOverrideCents;
      const promisedFee = typeof override === "number" ? override : deliveryFee(current);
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
      landCreated(
        { kind: "created", orderId: result.orderId, code, channel: "entrega", tone: recalculated ? "warn" : "ok", feedback: landing },
        current,
        result.totalCents,
      );
    } catch (error) {
      const verdict = classifyError(error, current.lines);
      if (verdict.kind === "approval") {
        // A aprovacao venceu: nada foi criado; o gerente confirma de novo (a
        // cadeia de baixo e outra: sem o return, virava "sem resposta").
        approvalRefused(current, tries, verdict.why, verdict.reason);
        return;
      }
      if (verdict.kind === "adjust") {
        adjustRefused(current, tries, verdict.group, verdict.phrase);
        return;
      }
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
   *
   * A CHAVE DE CADA PASSO e gravada no progresso ANTES de o passo sair e so e
   * solta quando o rascunho acaba (lancado ou descartado). Qualquer copia do
   * rascunho que repetir um passo (outra aba, recarregar, a espera, uma
   * gravacao que nao coube) repete a chave, e o servidor devolve o recibo em
   * vez de criar a linha de novo.
   *
   * Antes de sair, o envio confere o que pode ter mudado: outra aba (abriu,
   * criou ou levou o rascunho mais longe), a mesa (outro cliente, conta para
   * outra mesa), o rascunho de pedido (o garcom pode te-lo enviado ou
   * cancelado), a conta (pedida de novo, cobranca viva na maquininha ou no
   * Pix) e, logo antes do envio, o rascunho inteiro (item de outra pessoa que
   * chegou no meio pede "Enviar junto").
   */
  /**
   * Os pedidos da sessao que o rascunho usou. Com a sessao ja fechada ou
   * cancelada (o servidor recusa ler a sessao), o proprio rascunho de pedido
   * deste modal: cancelado com ela, ou enviado por alguem antes (B2). Pedido
   * que nao existe mais conta como cancelado. Sem contato (ou sem permissao de
   * ler o pedido), falha: nada se decide no escuro.
   */
  async function ordersOfSession(sessionId: string, orderId: string | null): Promise<Order[]> {
    try {
      return await queryClient.fetchQuery({
        queryKey: ["orders", "session", sessionId],
        queryFn: () => sessionOrders(token, sessionId),
        staleTime: 0,
      });
    } catch (error) {
      if (!orderId || !clientRefusal(error)) throw error;
      try {
        return [await tableOrder(token, orderId)];
      } catch (inner) {
        if ((inner as { status?: unknown } | null)?.status === 404) return [];
        throw inner;
      }
    }
  }

  async function sendTable() {
    if (sendingRef.current) return;
    const start = draftRef.current;
    if (!start.table) return;
    const owner = ownerRef.current;
    // Outra aba criou, abriu ou apagou este rascunho: nada sai daqui.
    const createdThere = createdCode(owner, start.key);
    if (createdThere) {
      leftElsewhere("created", createdThere);
      return;
    }
    const where = whereIs(owner, start.key);
    if (where === "taken" || (where === "gone" && persistedRef.current)) {
      leftElsewhere(where === "gone" ? "dropped" : "taken", null);
      return;
    }
    // Os ajustes DESTA conta (servico e desconto) vao depois dos itens. Um
    // comprovante do gerente que ja venceu (300 s): nada sai; ele confirma de novo.
    const svc = adjustFeatures.service ? start.adjust?.service ?? null : null;
    const disc = adjustFeatures.discount ? start.adjust?.discount ?? null : null;
    const now = Date.now();
    if ((svc?.approval && !approvalLive(svc.approval, now)) || (disc?.approval && !approvalLive(disc.approval, now))) {
      approvalRefused(start, start.submit.tries);
      return;
    }
    sendingRef.current = true;
    const tries = start.submit.tries + 1;
    // O que vai junto (itens de outra pessoa no rascunho da mesa), como o botao
    // mostrava no toque: entra no total e na contagem do tiquete.
    const togetherCents = together.reduce((sum, line) => sum + line.cents, 0);
    const togetherQty = together.reduce((sum, line) => sum + line.qty, 0);
    let mesa: MesaDraft = start.table;
    // A copia gravada no aparelho pode ter ido mais longe (outra aba levou o
    // rascunho, lancou um pedaco e o pos em espera): o que um passo fez no
    // servidor nunca e esquecido.
    const stored = storedDraft(owner, start.key)?.table;
    let progress: TableProgress = mergeProgress(
      { ...mesa.progress, sent: [...mesa.progress.sent] },
      stored && stored.tableId === mesa.tableId ? stored.progress : null,
    );
    let stage: "resume" | "create" = "create";
    let lineKey: string | null = null;
    const round = () => progress.round ?? 0;
    const snapshot = (submit: Draft["submit"]): Draft => ({ ...start, table: { ...mesa, progress }, submit });
    const save = (next: Draft) => {
      // O flush do `pagehide` le o ref: ele ve o passo recem-feito.
      draftRef.current = next;
      if (closedRef.current || unmountedRef.current) {
        // A tela saiu: em espera, so por cima da propria copia (nunca da que
        // outra aba abriu, nem ressuscitando a que outra aba lancou).
        if (whereIs(owner, start.key) === "here" && !createdCode(owner, start.key)) holdDraft(next);
        return;
      }
      const result = saveLive(next);
      if (result === "taken") {
        leftElsewhere("taken", null);
        throw TAKEN;
      }
      persistedRef.current = true;
      // Sem espaco no aparelho: o progresso fica so nesta aba (a chave de cada
      // passo tambem); recarregar no meio perde a protecao. Avisa no topo.
      if (result === "memory") setUi({ notice: "tableMemory" });
    };
    const record = (patch: Partial<TableProgress>) => {
      progress = { ...progress, ...patch };
      // A conta e os pedidos lidos antes deste passo nao contam a historia dele.
      progressAt.current = Date.now();
      dispatch({ type: "progress", patch });
      save(snapshot({ state: "sending", stage, tries }));
    };
    const sync = (patch: Partial<Pick<MesaDraft, "together" | "reopen">>) => {
      mesa = { ...mesa, ...patch };
      dispatch({ type: "tableSync", patch });
    };
    /** A chave do passo: a gravada (outra copia ja a usou) ou uma nova, gravada antes de sair. */
    const stepKey = async (identity: string, extra: Partial<TableProgress> = {}) => {
      const kept = progress.keys?.[identity];
      const key = kept ?? (await fixedKey(identity));
      record({ ...extra, ...(kept ? {} : { keys: { ...(progress.keys ?? {}), [identity]: key } }) });
      return key;
    };
    const sending = (next: "resume" | "create") => {
      stage = next;
      dispatch({ type: "submit", submit: { state: "sending", stage: next, tries } });
    };
    const stop = (submit: Draft["submit"], target: FocusTarget) => {
      dispatch({ type: "submit", submit });
      try {
        save(snapshot(submit));
      } catch {
        /* outra aba o levou: ela cuida */
      }
      // A conta e os pedidos da mesa podem ter mudado no meio (reaberta, um
      // item ja no rascunho, outra pessoa): a projecao le de novo, depois do
      // ultimo passo.
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void queryClient.invalidateQueries({ queryKey: ["orders", "session"] });
      void queryClient.invalidateQueries({ queryKey: ["table-session-bill"] });
      focus(target);
    };
    const freshTables = () =>
      queryClient.fetchQuery({ queryKey: ["tables"], queryFn: () => api.tables(token), staleTime: 0 });
    const freshOrders = (session: string) =>
      queryClient.fetchQuery({ queryKey: ["orders", "session", session], queryFn: () => sessionOrders(token, session), staleTime: 0 });
    // A regra da filial lida agora; sem resposta, desconhecida (nunca reabre por padrao).
    const freshAllowAfter = () =>
      queryClient
        .fetchQuery({ queryKey: ["operational-flags"], queryFn: () => api.operationalFlags(token), staleTime: 0 })
        .then((value) =>
          typeof value?.allowNewOrdersAfterBillRequested === "boolean" ? value.allowNewOrdersAfterBillRequested : null,
        )
        .catch(() => null);
    const body = (line: (typeof start.lines)[number]) => tableItemBody(line);
    const itemIdentity = (orderId: string, line: (typeof start.lines)[number]) =>
      mesaIdentity("item", start, [orderId, line.key, body(line)], round());
    /**
     * O rascunho de pedido deste modal ainda e rascunho? O garcom pode te-lo
     * enviado (as linhas dele ja estao na cozinha) ou alguem pode te-lo
     * cancelado (as linhas dele nao foram a lugar nenhum). Linha em duvida
     * (`POST /items` sem resposta) repete a MESMA chave no pedido velho: o
     * recibo diz se ela entrou antes do envio.
     */
    const reconcile = async (orders: Order[]): Promise<"draft" | "left" | "cancelled"> => {
      const orderId = progress.orderId;
      if (!orderId) return "draft";
      const fate = orderFate(orders, orderId);
      if (fate === "draft") return fate;
      let sent = progress.sent;
      const doubt = progress.doubt ? start.lines.find((line) => line.key === progress.doubt) : null;
      if (fate === "left" && doubt) {
        const key = progress.keys?.[itemIdentity(orderId, doubt)];
        if (key) {
          try {
            await addTableItem(token, orderId, body(doubt), key);
            sent = [...sent, doubt.key];
          } catch (error) {
            // Recusa do servidor: a linha nao entrou no pedido velho (segue pendente).
            if (classifyError(error, []).kind !== "refused") throw error;
          }
        }
      }
      record({
        orderId: null,
        base: null,
        own: [],
        sent: [],
        doubt: null,
        gone: [...(progress.gone ?? []), orderId],
        ...(fate === "left" ? { launched: [...(progress.launched ?? []), ...sent] } : {}),
      });
      if (mesa.together.length) sync({ together: [] });
      return fate;
    };
    /** O rascunho inteiro no servidor: item de outra pessoa que nao foi mandado junto para aqui. */
    const strangers = (order: Pick<Order, "items">) => {
      const ok = new Set([...(progress.own ?? []), ...mesa.together]);
      return draftItemIds(order).filter((id) => !ok.has(id));
    };
    const askTogether = (ids: string[]) => {
      record({ base: [...new Set([...(progress.base ?? []), ...ids])] });
      setUi({ tab: "client", view: "menu" });
      stop({ state: "idle", tries }, "#np-together");
    };
    /**
     * 10. Os ajustes DESTA conta (Ajustes da Mesa), depois do envio: o
     * lancamento recalcula a conta pela taxa da filial, entao o servico vai
     * por ultimo; o desconto sai sobre a conta de AGORA. Valores absolutos: o
     * que ja esta na conta nao vai de novo (a resposta perdida da primeira
     * tentativa). Falhou: os itens ja estao na cozinha; o rascunho fica, e
     * "Tentar de novo" refaz SO o ajuste (a reconciliacao ve o pedido enviado).
     */
    const adjustTable = async (session: string): Promise<"expired" | "required" | "failed" | null> => {
      if (!svc && !disc) return null;
      const verdictOf = (error: unknown) => {
        const verdict = classifyError(error, []);
        if (verdict.kind !== "approval") return "failed" as const;
        return verdict.why === "required" ? ("required" as const) : ("expired" as const);
      };
      let bill: SessionBill;
      try {
        bill = await sessionBill(token, session);
      } catch (error) {
        return verdictOf(error);
      }
      if (svc) {
        const want = svc.mode === "house" ? null : svc.mode === "none" ? 0 : svc.pct;
        if ((bill.serviceFeeOverridePercent ?? null) !== want) {
          try {
            const key = await stepKey(mesaIdentity("service", start, [bill.id, want], round()));
            await adjustBillService(token, bill.id, serviceBody(svc), key);
          } catch (error) {
            const again = await sessionBill(token, session).catch(() => null);
            if (!again || (again.serviceFeeOverridePercent ?? null) !== want) return verdictOf(error);
          }
        }
      }
      if (disc) {
        const fresh = await sessionBill(token, session).catch(() => bill);
        const cents = discountCentsOf(disc, fresh.subtotalCents);
        if (fresh.discountCents !== cents) {
          try {
            const key = await stepKey(mesaIdentity("discount", start, [fresh.id, cents, disc.reason.code, disc.reason.other.trim()], round()));
            await adjustBillDiscount(token, fresh.id, billDiscountBody(disc, cents), key);
          } catch (error) {
            const again = await sessionBill(token, session).catch(() => null);
            if (!again || again.discountCents !== cents) return verdictOf(error);
          }
        }
      }
      return null;
    };
    /** Os ajustes e o pouso; `false` = parou (o motivo no lugar, os itens ja lancados). */
    const finishTable = async (orderId: string, session: string | null): Promise<boolean> => {
      const failed = session ? await adjustTable(session) : null;
      if (!failed) {
        land(orderId);
        return true;
      }
      const approval = failed !== "failed";
      stop({ state: "refused", tries, code: approval ? "adjustExpired" : "adjustFailed" }, approval ? ["#np-adj-btn", ".np-primary"] : ".np-primary");
      if (approval) {
        const adjust = draftRef.current.adjust ?? NO_ADJUSTMENTS;
        dispatch({
          type: "adjust",
          patch: {
            discount: adjust.discount ? { ...adjust.discount, approval: null, ...(failed === "required" ? { force: true } : {}) } : null,
            service: adjust.service ? { ...adjust.service, approval: null } : null,
          },
        });
      }
      return false;
    };
    const land = (orderId: string) => {
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["table-session-bill"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      void queryClient.invalidateQueries({ queryKey: ["bar"] });
      dropDraft(owner, start.key);
      const code = t("novoPedido.mesa.code", { code: mesa.code });
      markCreated(owner, start.key, orderId, code);
      // O rascunho acabou: as chaves dos passos podem sair do aparelho.
      void releaseTableKeys(progress.keys);
      if (closedRef.current || unmountedRef.current) return;
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: code } });
      const reopened = progress.resumed;
      const now = draftRef.current;
      landCreated(
        {
          kind: "created",
          orderId,
          code,
          channel: "mesa",
          tone: "ok",
          feedback: t(reopened ? "novoPedido.landed.tableReopened" : "novoPedido.landed.table"),
        },
        { ...now, table: now.table ? { ...now.table, progress } : now.table },
        totalOf(now) + togetherCents,
        togetherQty,
      );
    };

    /** Uma passada inteira. `false` = parou (com o motivo ja na tela). */
    const run = async (): Promise<boolean> => {
      const [tables, allowAfter] = await Promise.all([freshTables(), freshAllowAfter()]);
      // 1. O rascunho de pedido deste modal (so numa retomada).
      let lastOrder: Order | null = null;
      if (progress.orderId && progress.sessionId) {
        const orders = await ordersOfSession(progress.sessionId, progress.orderId);
        if ((await reconcile(orders)) === "draft") lastOrder = orders.find((order) => order.id === progress.orderId) ?? null;
      }
      // Tudo ja foi para a cozinha (pelo envio de outra pessoa): pousa.
      const lastGone = progress.gone?.at(-1) ?? null;
      if (!progress.orderId && lastGone && !pendingLines({ lines: start.lines, table: { ...mesa, progress } }).length) {
        return finishTable(lastGone, progress.sessionId ?? null);
      }
      // 2. A mesa como esta AGORA (a sessao e a conta podem ter mudado).
      const views = sortTables(tables).map(viewOf);
      const view = views.find((table) => table.id === mesa.tableId) ?? null;
      const openable = Boolean(view?.openable && abilities.tableOpen);
      if (!view || view.closed || (!view.sessionId && !progress.sessionId && !openable)) {
        stop({ state: "refused", tries, msg: t("novoPedido.mesa.gone", { code: mesa.code }) }, ".np-primary");
        return false;
      }
      // O cliente da mesa mudou (ou a conta foi para outra mesa): nunca troca
      // sozinho. O cartao da mesa diz o que houve e oferece o gesto. Vale o
      // progresso DESTA passada: a sessao que este envio abriu (e que alguem
      // cancelou no meio) prende o rascunho, e nao a mesa livre da escolha.
      if (tableTurn({ ...mesa, progress }, view, views).kind !== "ok") {
        setUi({ tab: "client", view: "menu" });
        stop({ state: "idle", tries }, "#np-adopt");
        return false;
      }
      // 3. Cobranca viva na conta (maquininha esperando, Pix pendente): nada
      // pode mudar o total enquanto o provedor cobra o valor de agora (M2-2).
      if (view.sessionId && view.billId) {
        const bill = await queryClient
          .fetchQuery({ queryKey: ["table-session-bill", view.sessionId], queryFn: () => sessionBill(token, view.sessionId as string), staleTime: 0 })
          .catch(() => null);
        const live = liveCharge(bill);
        if (live) {
          stop(
            { state: "refused", tries, code: "chargeLive", msg: t(live === "terminal" ? "novoPedido.mesa.chargeTerminal" : "novoPedido.mesa.chargeOnline") },
            ".np-primary",
          );
          return false;
        }
      }
      // 4. Conta pedida. A regra da filial lida agora; desconhecida, o servidor
      // decide (nunca reabre por um valor padrao).
      if (progress.resumed && view.requested) {
        // Pediram a conta de novo depois de este rascunho reabri-la: a
        // decisao volta ao operador.
        record({ resumed: false });
        sync({ reopen: false });
      }
      if (view.requested && allowAfter === false && !progress.resumed) {
        if (!mesa.reopen) {
          stop({ state: "idle", tries }, ["#np-reopen", ".np-primary"]);
          return false;
        }
        if (!view.billId || !abilities.tableReopen) {
          stop({ state: "refused", tries, code: "resumeFailed", msg: t("novoPedido.mesa.managerOnly") }, ".np-primary");
          return false;
        }
        sending("resume");
        const key = await stepKey(mesaIdentity("resume", start, [view.billId, progress.resumes ?? 0], round()));
        try {
          await resumeTableBill(token, view.billId, key);
        } catch (error) {
          const verdict = classifyError(error, []);
          stop(
            verdict.kind === "refused"
              ? { state: "refused", tries, code: contextRefusal(error) === "charge" ? "chargeLive" : "resumeFailed", msg: verdict.message }
              : { state: "unknown", tries, code: "resumeFailed" },
            ".np-primary",
          );
          return false;
        }
        record({ resumed: true, resumes: (progress.resumes ?? 0) + 1 });
        sending("create");
      }
      // 5. A sessao: a aberta (a mesma de antes: a virada parou acima) ou abrir a livre agora.
      let session = view.sessionId;
      if (!session) {
        const key = await stepKey(mesaIdentity("open", start, [view.id, mesa.people], round()));
        try {
          session = (await openTable(token, { tableId: view.id, partySize: mesa.people }, key)).id;
          record({ sessionId: session, opened: true });
        } catch (error) {
          // "Mesa ja possui sessao aberta": a primeira tentativa abriu (o
          // recibo responde) ou alguem abriu agora. Os itens entram na sessao
          // que existe (a escolhida estava livre: e o caso do garcom que abriu
          // para a mesma familia).
          if ((error as { status?: unknown })?.status !== 409) throw error;
          session = (await freshTables()).find((table) => table.id === view.id)?.currentSessionId ?? null;
          if (!session) throw error;
          record({ sessionId: session });
        }
      } else if (progress.sessionId !== session) {
        record({ sessionId: session });
      }
      // 6. O rascunho da sessao. O servidor devolve o que ja existe: com itens
      // que nao sao deste modal, mostra e pede "Enviar junto" antes (Q4).
      let orderId = progress.orderId;
      if (!orderId) {
        const key = await stepKey(mesaIdentity("order", start, [session, lastGone], round()));
        const order = await createTableOrder(token, session, key);
        orderId = order.id;
        lastOrder = order;
        const own = new Set(progress.own ?? []);
        record({ orderId, base: draftItemIds(order).filter((id) => !own.has(id)) });
        const waiting = strangers(order);
        if (waiting.length) {
          askTogether(waiting);
          return false;
        }
      }
      // 7. As linhas que faltam, uma por `POST /items`. A resposta e o rascunho
      // inteiro: dela sai o item deste modal (e quem mais pos item no meio).
      for (const line of pendingLines({ lines: start.lines, table: { ...mesa, progress } })) {
        lineKey = line.key;
        const key = await stepKey(itemIdentity(orderId, line), { doubt: line.key });
        const order = await addTableItem(token, orderId, body(line), key);
        lastOrder = order;
        const known = new Set([...(progress.base ?? []), ...(progress.own ?? []), ...mesa.together]);
        const { mine, others } = itemsAfterAdd(order, known, body(line));
        record({
          sent: [...progress.sent, line.key],
          own: mine ? [...(progress.own ?? []), mine] : progress.own ?? [],
          base: others.length ? [...(progress.base ?? []), ...others] : progress.base,
          doubt: null,
        });
      }
      lineKey = null;
      // 8. Logo antes do envio: o rascunho inteiro como o servidor o tem.
      // Item de outra pessoa que chegou no meio (o garcom lanca item a item no
      // mesmo rascunho) nunca vai para a cozinha sem "Enviar junto" (Q4).
      if (!lastOrder) lastOrder = (await freshOrders(session)).find((order) => order.id === orderId) ?? null;
      const waiting = lastOrder ? strangers(lastOrder) : [];
      if (waiting.length) {
        askTogether(waiting);
        return false;
      }
      // 9. O envio: o rascunho inteiro vai para a cozinha e para a conta.
      const sendBody = tableSendBody(start);
      const key = await stepKey(mesaIdentity("send", start, [orderId, sendBody], round()));
      await sendTableOrder(token, orderId, sendBody, key);
      return finishTable(orderId, session);
    };

    sending("create");
    try {
      save(snapshot({ state: "sending", stage: "create", tries }));
      for (let attempt = 0; ; attempt += 1) {
        try {
          await run();
          return;
        } catch (error) {
          // O rascunho de pedido deixou de ser rascunho no meio (o garcom o
          // enviou, ou alguem o cancelou): concilia e passa de novo, uma vez.
          const orderId = progress.orderId;
          const session = progress.sessionId;
          if (error === TAKEN || attempt > 0 || contextRefusal(error) !== "order" || !orderId || !session) throw error;
          const orders = await ordersOfSession(session, orderId).catch(() => null);
          if (!orders || orderFate(orders, orderId) === "draft") throw error;
          await reconcile(orders);
          lineKey = null;
        }
      }
    } catch (error) {
      if (error === TAKEN) return;
      const verdict = classifyError(error, start.lines);
      // Reabriu e nada entrou ainda: a mensagem diz que a conta segue reaberta.
      const reopened = progress.resumed && !progress.sent.length ? ("reopenedNoItems" as const) : undefined;
      if (verdict.kind === "refused") {
        const context = contextRefusal(error);
        // So recusa de ITEM marca linha (a da frase, ou a que estava saindo); a
        // da conta, da sessao ou do pedido fica na faixa do botao. E nunca
        // marca linha que ja esta no servidor.
        const done = new Set([...progress.sent, ...(progress.launched ?? [])]);
        const keys = context ? [] : (verdict.lineKeys.length ? verdict.lineKeys : lineKey ? [lineKey] : []).filter((key) => !done.has(key));
        const kind: LineProblem["kind"] = /indispon|estoque|disponivel agora|inativa/.test(fold(verdict.message)) ? "soldout" : "refused";
        if (progress.doubt) {
          // Recusa: o passo nao gravou nada (a linha nao esta em duvida).
          progress = { ...progress, doubt: null };
          dispatch({ type: "progress", patch: { doubt: null } });
        }
        if (keys.length) dispatch({ type: "mark", problems: Object.fromEntries(keys.map((key) => [key, { kind }])) });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        const code = context === "billRequested" ? "billRequested" : context === "charge" ? "chargeLive" : reopened;
        // O rascunho de pedido ou a sessao mudaram e nao deu para conciliar:
        // a frase e nossa, nunca a crua do servidor ("Pedido em draft...", B2),
        // e o cartao da mesa (com o gesto, se ela virou) vem para a frente.
        const changed = context === "order" || context === "session";
        const msg = changed ? t("novoPedido.mesa.changed", { code: mesa.code }) : verdict.message || t("novoPedido.submit.refused");
        if (changed) setUi({ tab: "client", view: "menu" });
        stop(
          { state: "refused", tries, code, msg },
          keys.length ? ".np-line[data-bad] .np-fix" : changed ? ["#np-adopt", ".np-primary"] : ".np-primary",
        );
      } else {
        stop({ state: "unknown", tries, code: reopened }, ".np-primary");
      }
    } finally {
      sendingRef.current = false;
    }
  }

  /**
   * "Usar a conta nova" / "Abrir de novo" / "Ir para a mesa 05": o gesto que a
   * mesa virada pede. A conta que foi para outra mesa segue o cliente. A mesa
   * com outro cliente (ou fechada) recomeca os passos do lancamento na sessao
   * de agora; o que ja foi para a cozinha fica, e o que estava no rascunho da
   * sessao velha volta a faltar so se aquele rascunho foi cancelado.
   */
  async function adoptTable() {
    const current = draftRef.current;
    const mesa = current.table;
    if (!mesa || isFrozen(current) || sendingRef.current) return;
    const tables = await queryClient
      .fetchQuery({ queryKey: ["tables"], queryFn: () => api.tables(token), staleTime: 0 })
      .catch(() => null);
    if (!tables) {
      setUi({ adoptFailed: true });
      return;
    }
    const views = sortTables(tables).map(viewOf);
    const view = views.find((table) => table.id === mesa.tableId) ?? null;
    const turn = tableTurn(mesa, view, views);
    if (!view || turn.kind === "ok") return;
    if (turn.kind === "moved") {
      setUi({ adoptFailed: false });
      dispatch({ type: "table", table: { ...mesa, tableId: turn.to.id, code: turn.to.code } });
      focus([".np-table[aria-checked='true']", ".np-primary"]);
      return;
    }
    const progress = mesa.progress;
    let launched = progress.launched ?? [];
    if (progress.orderId && progress.sessionId && progress.sent.length) {
      // As linhas no rascunho da sessao velha: foram com o envio de alguem
      // (ficam) ou foram canceladas com ela (voltam a faltar e vao para a conta
      // nova, agora que o operador tocou)? A sessao velha ja fechada ou
      // cancelada nao se le: le-se o proprio pedido (B2).
      const orders = await ordersOfSession(progress.sessionId, progress.orderId).catch(() => null);
      const fate = orders ? orderFate(orders, progress.orderId) : null;
      // Sem saber (sem contato), ou o pedido velho ainda e rascunho em algum
      // lugar: nada muda, e o cartao diz que nao deu (nunca calado).
      if (!fate || fate === "draft") {
        setUi({ adoptFailed: true });
        focus("#np-adopt");
        return;
      }
      if (fate === "left") launched = [...launched, ...progress.sent];
    }
    const next: MesaDraft = {
      ...mesa,
      seen: view.sessionId,
      reopen: false,
      together: [],
      progress: progress.sessionId
        ? {
            ...EMPTY_PROGRESS,
            sent: [],
            launched,
            keys: progress.keys,
            gone: [...(progress.gone ?? []), ...(progress.orderId ? [progress.orderId] : [])],
            resumes: progress.resumes,
            round: (progress.round ?? 0) + 1,
          }
        : progress,
    };
    progressAt.current = Date.now();
    setUi({ adoptFailed: false });
    dispatch({ type: "table", table: next });
    if (current.submit.state === "refused") dispatch({ type: "submit", submit: { state: "idle", tries: current.submit.tries } });
    // A conta e os pedidos da sessao de agora, lidos depois do gesto.
    void queryClient.invalidateQueries({ queryKey: ["orders", "session"] });
    void queryClient.invalidateQueries({ queryKey: ["table-session-bill"] });
    focus(current.lines.length ? ".np-primary" : ["#np-go-menu", ".np-primary"]);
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
      landReceived(current, { kind: "received", ours: true }, tries);
    } catch (error) {
      const verdict = isCashRegisterRequired(error) ? ({ kind: "wallet" } as const) : classifyPaymentError(error);
      if (verdict.kind === "wallet") {
        dispatch({ type: "submit", submit: { state: "created", tries } });
        setUi({ walletAsk: true });
        focus("#np-wallet");
        return;
      }
      if (verdict.kind === "check") {
        // Sem resposta, 5xx ou "conta ja paga" (A2): a conta diz se entrou.
        // Nunca "nao passou" sem ler; paga ou coberta pousa recebido.
        dispatch({ type: "submit", submit: { state: "sending", stage: "check", tries } });
        const fate = await readFate(created.billId, body);
        if (fate?.kind === "received") {
          await releasePaymentKey(created.billId, body).catch(() => undefined);
          landReceived(current, fate, tries);
          return;
        }
        payUnknown(tries, fate === null);
        return;
      }
      // Recusa definitiva (4xx com motivo): o pagamento nao entrou.
      const submit = { state: "payfail" as const, tries, msg: operatorErrorMessage(error, t, "") };
      dispatch({ type: "submit", submit });
      // A tela saiu no meio do recebimento: fica em espera, "falta receber".
      if (closedRef.current || unmountedRef.current) holdDraft({ ...draftRef.current, submit });
      focus("#np-retry-pay");
    } finally {
      sendingRef.current = false;
    }
  }

  /**
   * A conta como esta agora, para dizer se o recebimento entrou (A2). `null`
   * = nao deu para ler (sem rede de novo).
   */
  async function readFate(billId: string, attempt: { method: string; amountCents: number } | null) {
    try {
      return paymentFate(await api.bill(token, billId), attempt);
    } catch {
      return null;
    }
  }

  /** Incerto e a conta ainda deve (ou nao deu para ler): mesma chave no retry. */
  function payUnknown(tries: number, unread: boolean) {
    const submit = { state: "payunknown" as const, tries, ...(unread ? { msg: "unread" } : {}) };
    dispatch({ type: "submit", submit });
    if (closedRef.current || unmountedRef.current) holdDraft({ ...draftRef.current, submit });
    focus("#np-retry-pay");
  }

  /**
   * Recebido: pela resposta, ou pela conta relida (paga ou coberta). O troco
   * so quando o pagamento e desta tela; paga por outro caminho, o cartao diz
   * "Conta ja paga" (e o caixa nao cobra de novo).
   */
  function landReceived(current: Draft, fate: Extract<PaymentFate, { kind: "received" }>, tries: number) {
    const created = current.created;
    if (!created) return;
    void queryClient.invalidateQueries({ queryKey: ["cash-register-current"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["bills"] });
    dropDraft(ownerRef.current, current.key);
    const pay = current.payment;
    const changeCents =
      fate.ours && pay.method === "dinheiro" && pay.cashCents && pay.cashCents > created.totalCents
        ? pay.cashCents - created.totalCents
        : 0;
    dispatch({ type: "submit", submit: { state: "ok", tries, msg: created.code } });
    landCreated(
      {
        kind: "created",
        orderId: created.orderId,
        code: created.code,
        channel: current.channel,
        tone: "ok",
        feedback: !fate.ours
          ? t("novoPedido.landed.alreadyPaid")
          : changeCents
            ? t("novoPedido.landed.change", { amount: formatCurrency(changeCents) })
            : t("novoPedido.landed.paid"),
      },
      current,
      created.totalCents,
    );
  }

  /**
   * X ou "Cobrar depois" com o pedido criado: rele a conta ANTES de dizer
   * "Falta receber" (A2). Paga: pousa recebida. Devendo: o que a conta diz
   * que falta. Sem conseguir ler, depois de uma tentativa de receber: "a
   * conferir", nunca "Falta receber".
   */
  async function payLater() {
    if (sendingRef.current) return;
    const current = draftRef.current;
    const created = current.created;
    if (!created) return;
    const tries = current.submit.tries;
    const attempt = created.paying?.body ?? null;
    let fate: PaymentFate | null = null;
    if (created.billId) {
      sendingRef.current = true;
      dispatch({ type: "submit", submit: { state: "sending", stage: "check", tries } });
      try {
        fate = await readFate(created.billId, attempt);
      } finally {
        sendingRef.current = false;
      }
    }
    if (fate?.kind === "received") {
      if (attempt && created.billId) await releasePaymentKey(created.billId, attempt).catch(() => undefined);
      landReceived(current, fate, tries);
      return;
    }
    // So o recebimento INCERTO impede o "Falta receber" sem a conta: a recusa
    // definitiva (e a carteira) provam que nada entrou por esta tela.
    const uncertain = current.submit.state === "payunknown";
    dropDraft(ownerRef.current, current.key);
    finish({
      kind: "created",
      orderId: created.orderId,
      code: created.code,
      channel: current.channel,
      tone: "warn",
      feedback:
        fate?.kind === "due"
          ? t("novoPedido.landed.due", { amount: formatCurrency(fate.remainingCents) })
          : fate?.kind === "cancelled"
            ? t("novoPedido.landed.billCancelled")
            : uncertain && created.billId
              ? t("novoPedido.landed.payCheck")
              : t("novoPedido.landed.due", { amount: formatCurrency(created.totalCents) }),
    });
  }

  /**
   * "Outra forma". Depois de um recebimento incerto, so com a conta relida:
   * paga, pousa recebida (nunca uma segunda cobranca); sem conseguir ler,
   * fica no incerto ("Tentar de novo" e a mesma chave).
   */
  async function otherMethod() {
    if (sendingRef.current) return;
    const current = draftRef.current;
    const created = current.created;
    const tries = current.submit.tries;
    if (created?.billId && current.submit.state === "payunknown") {
      sendingRef.current = true;
      dispatch({ type: "submit", submit: { state: "sending", stage: "check", tries } });
      const fate = await readFate(created.billId, created.paying?.body ?? null).finally(() => {
        sendingRef.current = false;
      });
      if (fate?.kind === "received") {
        if (created.paying) await releasePaymentKey(created.billId, created.paying.body).catch(() => undefined);
        landReceived(current, fate, tries);
        return;
      }
      if (fate === null) {
        payUnknown(tries, true);
        return;
      }
    }
    // O estado volta a "criado" ANTES da forma: com "Conferindo..." no ar, o
    // redutor recusaria a troca da forma.
    dispatch({ type: "submit", submit: { state: "created", tries } });
    dispatch({ type: "payment", patch: { method: null, cashCents: null, cardKind: null, editing: true, mode: "agora" } });
    setUi({ walletAsk: false });
    focus("#np-pay-first");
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
    desenhoNovo,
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
    soldAtOpen,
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
    adjust: adjustCtx,
    otherBrandKeys,
    heldCount: held,
    act: actions,
    keys,
  };
}
