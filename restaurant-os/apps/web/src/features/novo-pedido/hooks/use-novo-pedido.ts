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
import { api, type ModifierGroup, type OrderCustomerSuggestion, type PaymentMethod, type Product } from "../../../lib/api";
import { invalidateDeliveryQueries } from "../../../realtime/delivery-query-invalidation";
import { useBranchSettingsContext } from "../../../app/use-branch-settings-context";
import { useAuth } from "../../../auth/use-auth";
import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { isCashRegisterRequired } from "../../../lib/payment-error-code.js";
import { operatorErrorMessage } from "../../../lib/operator-error";
import { panelChangeLimit } from "../../../components/orders/payment-choice";
import { flyTo } from "../../../ui/fly-to";
import { formatCurrency, formatTime } from "../../../ui/formatters";
import {
  createDelivery,
  createDirect,
  fixedKey,
  INTAKE_FEATURE,
  intakeContext,
  NO_INTAKE_CONTEXT,
  releaseKey,
} from "../api/novo-pedido-client";
import { novoPedidoAbilities, type NovoPedidoAbilities } from "../model/abilities";
import type { SectionAccessContext } from "../../../lib/section-access";
import {
  addLine,
  isFrozen,
  newDraft,
  randomKey,
  reduceDraft,
  type Channel,
  type Draft,
  type Line,
  type LineProblem,
  type Owner,
} from "../model/draft";
import {
  dropDraft,
  heldCount,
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
import { classifyError } from "../model/refusal";
import {
  cashAmountToRegister,
  changeDue,
  chargesNow,
  hasContent,
  missing as missingOf,
  primaryLabel,
  totalOf,
} from "../model/rules";
import type { KeyBridge } from "./use-modal-keys";
import { modeFor, type Actions, type BuildState, type Mode, type Np, type Pop, type Ui } from "../np-context";

/*
 * O CONTROLE DO MODAL: rascunho, tela, dados e acoes. A tela (`*.tsx`) so
 * desenha o que esta aqui. Comentario sem acento (catraca de i18n).
 */

export type NovoPedidoOutcome =
  | { kind: "held" | "empty" | "discarded" }
  | { kind: "handoff"; to: "floor" }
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
};

const PAY_METHOD: Record<string, PaymentMethod> = {
  dinheiro: "CASH",
  pix: "PIX_EXTERNAL",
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
    const start =
      lastChannel === "balcao" || lastChannel === "retirada" || (lastChannel === "entrega" && channels.includes("entrega"))
        ? lastChannel
        : "balcao";
    return newDraft({
      owner,
      channel: start,
      brandId: lens.enabled ? lens.activeBrandId : null,
    });
  });
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const [ui, setUiState] = useState<Ui>(() =>
    draft.channel === "entrega" && !clientDone(draft) ? { ...INITIAL_UI, tab: "client" } : INITIAL_UI,
  );
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const setUi = useCallback((patch: Partial<Ui> | ((ui: Ui) => Partial<Ui>)) => {
    setUiState((current) => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) }));
  }, []);

  /* ----------------------------- persistencia ----------------------------- */

  const closedRef = useRef(false);
  useEffect(() => {
    if (closedRef.current) return;
    const timer = window.setTimeout(() => {
      if (closedRef.current || draft.submit.state === "ok") return;
      if (hasContent(draft)) saveLive(draft);
      else dropDraft(ownerRef.current, draft.key);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    // Recarregar com o modal aberto: o ultimo toque nao espera os 250 ms.
    const flush = () => {
      const current = draftRef.current;
      if (!closedRef.current && hasContent(current) && current.submit.state !== "ok") saveLive(current);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  /* --------------------------------- dados -------------------------------- */

  const productsQuery = useQuery({
    queryKey: ["products", "direct-order-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    staleTime: 30_000,
  });
  const products = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const intakeQuery = useQuery({
    queryKey: ["orders", "intake-context"],
    queryFn: () => intakeContext(token),
    staleTime: 60_000,
    retry: false,
  });
  const intake = intakeQuery.data ?? NO_INTAKE_CONTEXT;
  const itemNotes = intake.features.includes(INTAKE_FEATURE.itemNotes);
  const deliveryNote = intake.features.includes(INTAKE_FEATURE.deliveryNote);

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
  const changeLimit = panelChangeLimit(settings, "delivery");
  const missing = missingOf(draft, {
    building: building || null,
    canReceive,
    otherBrandLines: otherBrandKeys.size,
    walletNeeded: ui.walletAsk,
    walletReason: ui.walletReason,
    changeLimit,
  });
  const primary = primaryLabel(draft, canReceive);
  const total = totalOf(draft);
  const change = changeDue(draft, canReceive);
  const allowOverpayment = settings?.allowOverpayment === true;
  const counterChangeLimit = panelChangeLimit(settings, "counter");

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

  const focus = useCallback(
    (selector: string, select = false) => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const element = dialogRef.current?.querySelector<HTMLElement>(selector);
          if (!element) return;
          element.focus({ preventScroll: true });
          if (select && element instanceof HTMLInputElement) element.select();
        }),
      );
    },
    [dialogRef],
  );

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
      const { key } = addLine(draftRef.current, line);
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
    [autoBrand, flyToLine, setUi],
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
        focus(".np-group[data-miss] button:not([aria-disabled='true']), #np-build-add");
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
      focus(uiRef.current.view === "conferir" ? "#np-undo-full" : "#np-undo-line");
    },
    [focus, later, setUi],
  );

  /* ------------------------------- entrega -------------------------------- */

  // A cotacao e do servidor e so vale a ultima pedida: cada pedido leva uma
  // epoca, e a resposta de uma epoca velha (ponto anterior, numero anterior)
  // e descartada em vez de sobrescrever a taxa da casa nova.
  const quoteEpoch = useRef(0);
  const patchAddress = useCallback((patch: Partial<DeliveryAddress>) => {
    if (patch.confirmed === false || patch.place !== undefined || patch.pin !== undefined) quoteEpoch.current += 1;
    dispatch({ type: "address", patch });
  }, []);

  const afterQuote = useCallback(
    (out: boolean) => {
      if (uiRef.current.tab !== "client") return;
      const root = dialogRef.current;
      const active = document.activeElement;
      const idle = !active || active === document.body || active === root || Boolean(active.closest(".np-client"));
      if (!idle) return;
      if (out) {
        focus("#np-out-first");
        return;
      }
      if (draftRef.current.customer.name.trim().length < 2) {
        focus("#np-name");
        return;
      }
      if (mode === "wide") {
        setUi({ tab: "menu", view: "menu" });
        focus("#np-search");
      } else {
        focus("#np-go-menu");
      }
    },
    [dialogRef, focus, mode, setUi],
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
        if (advance) afterQuote(quote.outOfRange);
      } catch {
        if (mine !== quoteEpoch.current) return;
        // A cotacao falhou: o ponto continua valido, a taxa nao. Nunca zero.
        dispatch({ type: "address", patch: { quote: { state: "error" } } });
      }
    },
    [afterQuote, token],
  );

  const confirmAddress = useCallback(
    (auto = false) => {
      const current = draftRef.current;
      const address = addressOf(current);
      if (isFrozen(current)) return;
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
      const next = { ...address, confirmed: true, tried: false };
      dispatch({ type: "address", patch: { confirmed: true, tried: false } });
      void runQuote(next, true);
      if (!auto && document.activeElement?.id === "np-confirm") focus("#np-num, #np-name");
    },
    [focus, patchAddress, runQuote],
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
      if (channel === "mesa") {
        // Provisorio (ate a W4): a mesa abre no salao, como hoje. Nada se
        // perde: o rascunho fica em espera.
        if (hasContent(current)) holdDraft(current);
        else dropDraft(ownerRef.current, current.key);
        finish({ kind: "handoff", to: "floor" });
        return;
      }
      lastChannel = channel;
      dispatch({ type: "channel", channel });
      const toClient = channel === "entrega" && !clientDone(current);
      setUi((u) => ({
        pop: null,
        popAnchor: null,
        page: 0,
        tab: toClient ? "client" : u.tab === "client" ? "menu" : u.tab,
        view: toClient && u.view === "conferir" ? "menu" : u.view,
      }));
      if (channel === "entrega") {
        const address = addressOf(current);
        if (address.confirmed && address.place && address.quote?.state !== "ready") void runQuote(address);
        focus(toClient ? "#np-phone" : "#np-search");
        return;
      }
      focus(channel === "retirada" && mode !== "wide" ? "#np-search" : channel === "retirada" ? "#np-who-name" : "#np-search");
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
    confirmAddress: (auto) => confirmAddress(auto),
    requote: () => {
      const address = addressOf(draftRef.current);
      if (address.confirmed) void runQuote(address);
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
      dispatch({
        type: "customer",
        patch: { name: customer.name, phone: (customer.phone ?? "").replace(/\D/g, ""), customerId: customer.id },
      });
      const saved = customer.lastDelivery;
      if (current.channel === "entrega" && saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
        const next: DeliveryAddress = {
          ...EMPTY_ADDRESS,
          ...addressOf(current),
          place: placeFromSaved(saved, customer.id),
          query: "",
          number: "",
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
        void runQuote(next, true);
        return;
      }
      focus(current.channel === "entrega" ? "#np-addr" : "#np-search");
    },
    goClient: () => {
      setUi({ tab: "client", view: "menu", pop: null, popAnchor: null });
      const lack = missing?.client ? missing.focus : null;
      const target: Record<string, string> = {
        name: "#np-name",
        addr: "#np-addr",
        num: "#np-num",
        approx: "#np-approx",
        confirm: "#np-confirm",
        quote: "#np-quote-retry, #np-phone",
        out: "#np-out-first",
        reason: "#np-reason",
      };
      focus((lack && target[lack]) || "#np-phone");
    },
    toItems: () => {
      setUi({ tab: "menu", view: "menu" });
      focus(uiRef.current.view === "build" ? ".np-build [data-first]" : "#np-search");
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
          brandUndo: { lines: current.lines, brandId: current.brandId, auto: current.brandAuto, count: out.length, at },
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
        brandUndo: { lines: current.lines, brandId: current.brandId, auto: current.brandAuto, count: current.lines.length - kept.length, at },
      });
      later(() => setUi((u) => (u.brandUndo?.at === at ? { brandUndo: null } : {})), 8_000);
      dispatch({ type: "lines", lines: kept });
    },
    emptyCart: () => {
      const current = draftRef.current;
      const at = Date.now();
      setUi({
        brandUndo: { lines: current.lines, brandId: current.brandId, auto: current.brandAuto, count: current.lines.length, at },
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
      if (current.created) {
        actions.payLater();
        return;
      }
      if (hasContent(current)) {
        holdDraft(current);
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
      }));
      const target = {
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
        quote: "#np-quote-retry, .np-fee",
        out: "#np-out-first",
        reason: "#np-reason",
      }[lack.focus];
      focus(target);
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
      if (hasContent(current) && !current.created) holdDraft(current);
      else dropDraft(ownerRef.current, current.key);
      rechecked.current = false;
      dispatch({ type: "load", draft: next });
      const toClient = next.channel === "entrega" && !clientDone(next);
      setUiState({ ...INITIAL_UI, tab: toClient ? "client" : "menu" });
      focus(toClient ? "#np-phone" : "#np-search");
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
    sendingRef.current = true;
    const current = draftRef.current;
    const body = directBody(current, { itemNotes, counterChangeLimit, canReceive });
    const identity = directIdentity(current, body);
    const tries = current.submit.tries + 1;
    const charging = chargesNow(current, canReceive);
    dispatch({ type: "submit", submit: { state: "sending", stage: "create", tries } });
    saveLive({ ...current, submit: { state: "sending", stage: "create", tries } });
    try {
      const key = await fixedKey(identity);
      const result = await createDirect(token, body, key);
      await releaseKey(identity, key).catch(() => undefined);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      void queryClient.invalidateQueries({ queryKey: ["bar"] });
      const order = result.order;
      const code = order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`;
      if (charging && order.bill?.id) {
        const created = {
          orderId: order.id,
          billId: order.bill.id,
          code,
          totalCents: Math.max(0, (order.bill.totalCents ?? totalOf(current)) - (order.bill.paidCents ?? 0)),
        };
        dispatch({ type: "created", created });
        dispatch({ type: "submit", submit: { state: "created", tries } });
        saveLive({ ...current, created, submit: { state: "created", tries } });
        sendingRef.current = false;
        void receive({ ...current, created });
        return;
      }
      if (closedRef.current) {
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
        dispatch({ type: "submit", submit: { state: "refused", tries, msg: verdict.message || t("novoPedido.submit.refused") } });
        if (verdict.lineKeys.length) dispatch({ type: "mark", problems });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        focus(verdict.lineKeys.length ? ".np-line[data-bad] .np-fix" : ".np-primary");
      } else {
        dispatch({ type: "submit", submit: { state: "unknown", tries } });
        if (!closedRef.current) saveLive({ ...current, submit: { state: "unknown", tries } });
        focus(".np-primary");
      }
    } finally {
      sendingRef.current = false;
    }
  }

  /** Entrega: `POST /delivery` com a chave do rascunho; a forma ja vai junto. */
  async function sendDelivery() {
    if (sendingRef.current) return;
    sendingRef.current = true;
    const current = draftRef.current;
    const body = deliveryBody(current, { itemNotes, deliveryNote });
    const identity = deliveryIdentity(current, body);
    const tries = current.submit.tries + 1;
    dispatch({ type: "submit", submit: { state: "sending", stage: "create", tries } });
    saveLive({ ...current, submit: { state: "sending", stage: "create", tries } });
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
      if (closedRef.current) return;
      const code = result.code || `#${result.orderId.slice(0, 6).toUpperCase()}`;
      dispatch({ type: "submit", submit: { state: "ok", tries, msg: code } });
      later(
        () =>
          finish({
            kind: "created",
            orderId: result.orderId,
            code,
            channel: "entrega",
            tone: "ok",
            feedback: t("novoPedido.landed.delivery", { amount: formatCurrency(result.totalCents) }),
          }),
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 250 : 650,
      );
    } catch (error) {
      const verdict = classifyError(error, current.lines);
      if (verdict.kind === "refused") {
        const kind: LineProblem["kind"] = /indispon|estoque|disponivel agora|inativa/.test(
          verdict.message.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(),
        )
          ? "soldout"
          : "refused";
        const problems: Record<string, LineProblem> = {};
        for (const key of verdict.lineKeys) problems[key] = { kind };
        dispatch({ type: "submit", submit: { state: "refused", tries, msg: verdict.message || t("novoPedido.submit.refused") } });
        if (verdict.lineKeys.length) dispatch({ type: "mark", problems });
        void queryClient.invalidateQueries({ queryKey: ["products", "direct-order-picker"] });
        focus(verdict.lineKeys.length ? ".np-line[data-bad] .np-fix" : ".np-primary");
      } else {
        dispatch({ type: "submit", submit: { state: "unknown", tries } });
        if (!closedRef.current) saveLive({ ...current, submit: { state: "unknown", tries } });
        focus(".np-primary");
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
      focus("#np-pay-first");
      return;
    }
    const amountCents =
      pay.method === "dinheiro"
        ? cashAmountToRegister(created.totalCents, pay.cashCents, allowOverpayment)
        : created.totalCents;
    const reason = uiRef.current.walletAsk ? uiRef.current.walletReason.trim() : "";
    const body = { method, amountCents, ...(reason ? { walletReason: reason } : {}) };
    sendingRef.current = true;
    const tries = current.submit.tries;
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
        dispatch({
          type: "submit",
          submit: {
            state: "payfail",
            tries,
            msg: operatorErrorMessage(error, t, t("novoPedido.receive.failed")),
          },
        });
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
    itemNotes,
    deliveryNote,
    changeLimit,
    acceptsVoucher: settings?.publicOrderAcceptsVoucher === true,
    storeBanner,
    otherBrandKeys,
    heldCount: held,
    act: actions,
    keys,
  };
}
