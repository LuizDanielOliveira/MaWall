import { fiscalFormUpdated } from './strings-fiscal';
import { ShopShellProvider, type ShopShell, type ShopNotification } from "./state/shop-shell";
import { useCustomerSession } from './state/customer-session';
import { readCustomerAction, captureCustomerAction } from './state/customer-action';
import { apiCustomer } from './api-customer';
import { enqueueModal, removeModal, type ShopModal } from "./state/modal-queue";
import { captureTableTabProof,adoptTableTabCandidate,liveTableTabToken,liveTableReceiptToken,tableOptionOffered,type TableTabProof } from "./state/table-tab-proof";
import { tableSnapshotOf,tableIntentsFor,isTableIntent,tableFailureDisposition,type TableOrderSnapshot,type TableReceiptPresence } from "./state/table-order";
// So TIPO (02/10/2026): o modulo da mesa chega pelo `import()` de quem o usa
// (resolver, conferir recibo, repetir pedido). Com o import estatico aqui, os
// `import()` eram inocuos e a mesa inteira viajava na entrada da Home.
import type { TableProof } from "./state/table-lifecycle";
import { restoredTableSelection } from "./state/table-navigation";
import { distanceKm, type Coordinates } from "./state/branches";
import { prefersReducedMotion } from "./state/motion";
import { flavorGroupOf, supportsQuickAdd } from "./state/menu-view";
import { homeEta, homePickupAddress } from "./state/home-view";
import { homeLocality } from "./state/home-facts";
import { TabBar } from "./components/TabBar";
import { NotificationBanner } from "./components/NotificationBanner";
import { HomeContent } from "./components/HomeContent";
import { LoyaltyTeaser } from "./components/LoyaltyTeaser";
import { Icon } from "./components/Icon";
import { ta } from "./strings-app";
import { tcap } from "./strings-captcha";
import { CaptchaCancelled, prefetchCaptcha, useCheckoutCaptcha } from "./state/checkout-captcha";
import type { CaptchaDescriptor } from "./state/turnstile";
import { showToast } from "./state/toasts";
import {
  Suspense,
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
} from "@restaurant-os/money-core";
import {
  api,
  newClientRequestId,
  SHOP_REFUSED,
  ShopError,
  type Fulfillment,
  type MenuCategory,
  type MenuItem,
  type CardChallenge,
  type OnlineCharge,
  type OrderStatus,
  type PaymentIntent,
  type PlaceOrderPayload,
  type PlaceOrderResult,
  type Quote,
  type SealedCard,
  type Store,
} from "./api";
import type { ConfiguratorDraft } from "./components/ProductConfigurator";
import { Sheet } from "./components/Sheet";
import {
  StoreBar,
  StoreHero,
  useStickyHeader,
} from "./components/StoreIdentity";
import { hasServerVerdict } from "./state/checkout-failure";
import { installViewportSettle } from "./state/visual-viewport";
import { RecentOrderStrip } from "./components/RecentOrders";
import { ActiveOrderStrips } from "./components/ActiveOrders";
import { PublicErrorBoundary } from "./components/PublicErrorBoundary";
import { LazyScreenBoundary, ScreenLoading } from "./components/LazyScreenBoundary";
import { OfflineBanner, ToastHost } from "./components/Toast";
import { money,parseMoney,isValidPhone,brazilPhoneDigits } from "./format";
import { tv } from "./strings-home";
import { PRIVACY_NOTICE_VERSION } from "./privacy-notice";
import { afterMotion, preferredScrollBehavior } from "./state/motion";
import {
  EMPTY_ADDRESS_FORM,
  type AddressForm,
} from "./state/address-form";
/*
 * As três telas de DEPOIS da escolha chegam sob demanda — ver
 * `state/lazy-screens.ts` para o porquê e para o pré-carregamento que evita a
 * espera cair em cima do gesto de pagar. O cardápio, não: ele é a razão de a
 * pessoa ter aberto o link.
 */
import {
  AddressStep,
  StoreInfoDrawer,
  CheckoutScreen,
  TableCheckoutScreen,
  DoneScreen,
  OrdersScreen,
  CouponsScreen,
  AccountScreen,
  LoginScreen,
  ProductScreen,
  BuilderScreen,
  FlavorScreen,
  CartScreen,
  PixScreen,
  TrackingScreen,
  RateScreen,
  BranchSwitcher,
  WelcomeCouponPopup,
  prefetchAfterOrder,
  prefetchCheckout,
  prefetchWelcomeCoupon,
  welcomeCouponVerdict,
} from "./state/lazy-screens";
import { hasSeenWelcomeCoupon, markWelcomeCouponSeen } from './state/welcome-visit';
import { doneViewFor } from './state/order-view';
import { guardDeployReload } from "./state/lazy-recovery";
import { MenuScreen } from "./screens/MenuScreen";
import {
  ACCENT_STYLE_ID,
  accentStyleSheet,
  applyTheme,
  resolveTheme,
} from "./state/accent";
import { bootOpenedAt } from "./state/boot-clock";
import { checkoutTotals, couponFloors, couponNeedsRefresh, couponRefusalOf, couponRefusalText, couponSelectionState, normalizeCouponCode, rememberAskedCoupon, requestedCouponApplied } from "./state/coupon";
import { readChosenCoupon, writeChosenCoupon } from "./state/chosen-coupon";
import { createCheckoutDraft } from "./state/checkout-draft";
import { allowsOrderAtAvailability, changeLimitFor,submitBlock,validateChange } from "./state/checkout-rules";
import { submittedScheduleProblem, scheduleProblemMessage } from "./state/schedule";
import {
  addCartLine,
  cartSubtotalCents,
  reconcileLines,
  useCart,
  type CartChange,
} from "./state/cart";
import {
  forgetCustomer,
  readCustomer,
  writeCustomer,
  type CustomerMemory,
  type SavedAddress,
} from "./state/customer";
import { stepFromOrderStatus } from "./state/journey";
import {
  maximumOrderState,
  minimumOrderState,
} from "./state/menu-view";
import { allSatisfied, groupStates, configuredUnitCents, fromChoices, summarize } from "./state/modifiers";
import {
  paymentCardsFor,
  paymentLabelOf,
  paymentPolicy,
} from "./state/online-payment";
import {
  forgetOrders,
  readOrders,
  rebuildCart,
  rememberOrder,
  type PastOrder,
} from "./state/order-history";
import { createQuoteMemory } from "./state/quote-session";
import { customerContextOf } from './state/customer-context';
import {
  createOrderTransaction,
  forgetOrderTransaction,
  isReplayOrderTransaction,
  markAttempt,
  markConfirmed,
  markRejected,
  markUnknown,
  orderTransactionStorageKey,
  readConfirmedOrders,
  readOrderState,
  readOrderTransaction,
  settleConfirmedOrder,
  verifyOrderTransaction,
  withOrderSubmissionLock,
  writeOrderTransaction,
  type ConfirmedOrderTransaction,
  type PublicOrderTransaction,
  type ReplayOrderTransaction,
} from "./state/public-order-transaction";
import { reconcilePublicCapabilities } from "./state/public-capabilities";
import {
  observeAvailability,
  canScheduleFromClosedStore,
  staleAvailability,
  UNKNOWN_AVAILABILITY,
  type StoreAvailabilityObservation,
} from "./state/store-availability";
import { startSerialPolling } from "./state/serial-poll";
import {
  shouldRefreshMenu,
  type MenuRefreshTrigger,
} from "./state/menu-refresh";
import { fontsSettled } from "./state/fonts";
import { useMediaQuery, useOnline } from "./state/viewport";
/*
 * O seletor de modalidade tem DUAS casas por viewport (Tela 04 do mockup): no
 * desktop ele mora na coluna direita do cartao de identidade; no celular, no
 * topo do cardapio (dentro do MenuScreen). Um por vez — dois montados ao mesmo
 * tempo colidiriam no name= dos radios nativos.
 */
import { FulfillmentPicker } from "./screens/FulfillmentPicker";
import {
  bootRoute,
  enforceAddressBoot,
  pathFor,
  restoredFulfillment,
  routeFromPath,
  slugFromPath,
  type Step,
  type Route,
} from "./state/steps";
import { currentTrafficOrigin, reachedFunnelRung } from "./telemetry";
import { t } from "./strings";

/**
 * Tolerância entre o `staleAfter` do servidor e o rebaixamento visual para
 * "indisponível" — ver o comentário no cronômetro do poll de disponibilidade.
 */
const STALE_GRACE_MS = 10_000;

export function App() {
  const [customerAction, setCustomerAction] = useState(() => readCustomerAction(window.location.hash));
  useLayoutEffect(() => { if (customerAction) captureCustomerAction(window.location, window.history); }, [customerAction]);
  const { request: requestCaptcha, pending: captchaPending, dialog: captchaDialog } = useCheckoutCaptcha();
  const slug = useMemo(() => slugFromPath(window.location.pathname), []);
  const [campaignVisit] = useState(() => ({ search: window.location.search, at: Date.now() }));
  const [tableBoot]=useState(()=>{
    const saved=slug?readOrderTransaction(slug):null;
    let selected=false;
    if(saved&&isReplayOrderTransaction(saved)){try{selected=tableSnapshotOf(saved.snapshot,saved.id)!==null;}catch{selected=true;}}
    if(!slug)return{selected,activeTable:selected,token:null,candidateToken:null,expiresAt:null};
    let proof:TableTabProof;
    try{proof=captureTableTabProof(slug,window.location,window.history,sessionStorage,selected);}catch{proof=captureTableTabProof(slug,window.location,window.history,{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},selected);}
    return{...proof,activeTable:selected,selected:selected||proof.token!==null};
  });
  const [tableProof,setTableProof]=useState<TableTabProof>(tableBoot);
  const tableProofRef=useRef(tableProof);tableProofRef.current=tableProof;
  const captureTableFragmentRef=useRef<(()=>void)|null>(null);
  const tableToken=liveTableTabToken(tableProof);
  const [tableSelected,setTableSelected]=useState(tableBoot.selected&&(tableBoot.activeTable||bootRoute(window.location.pathname).step!=='address'));
  const [table, setTable] = useState<Omit<ShopShell["table"],'selected'>>({ token: tableToken,contextRef:null,label: null, sessionOpen: false, state: tableToken ? "loading" : "none" });
  const tableStateRef=useRef(table);tableStateRef.current=table;
  const [tablePresence,setTablePresence]=useState<TableReceiptPresence|null>(null);
  const [tableError,setTableError]=useState<string|null>(null);
  const [tablePrivacy,setTablePrivacy]=useState(false);
  const [tableAttempt, setTableAttempt] = useState(0);
  const [geoLocation, setGeoLocation] = useState<Coordinates | null>(null);
  const [routeParam, setRouteParam] = useState<string | undefined>(() => bootRoute(window.location.pathname).param);
  const [categoryRequest, setCategoryRequest] = useState<{ id: string; sequence: number } | null>(null);
  const [modalQueue, setModalQueue] = useState<ShopModal[]>([]);
  const [notification, setNotification] = useState<ShopNotification | null>(null);
  const notificationSeq = useRef(0);
  const welcomeSeen = useRef(false);
  /**
   * A ROTA DE ABERTURA, resolvida uma vez.
   *
   * `/enviado` cai no cardapio (a confirmacao dele vive em memoria e nao
   * sobrevive ao F5); `/pedir/:slug/p/:token` NAO cai: o token e o comprovante,
   * e a tela nasce buscando o pedido no servidor. A regra inteira mora em
   * `bootRoute`, que e funcao pura e tem teste — ver o comentario de lá sobre o
   * gate de navegador que nao alcanca esta loja.
   */
  const boot = useMemo<Route>(() => customerAction ? { step: 'login' } : bootRoute(window.location.pathname), [customerAction]);
  /**
   * A CONEXAO DO APARELHO (B-01). Estado, e nao consulta pontual: a faixa
   * offline nasce e some com os eventos do navegador, e a raiz `.shop` ganha
   * a classe que empurra a pilha sticky para baixo da faixa.
   */
  const online = useOnline();
  const [store, setStore] = useState<Store | null>(null);
  const { account, setAccount, loading: accountLoading, restoreIssue: accountRestoreIssue, retryRestore: retryAccountRestore, continueAsVisitor, expireAccount, logout: logoutAccount } = useCustomerSession(store);
  const accountRef = useRef(account); accountRef.current = account;
  const storeStateRef=useRef(store);storeStateRef.current=store;
  const [categories, setCategories] = useState<MenuCategory[] | null>(null);
  /**
   * O ESQUELETO E ADIADO — só aparece se a carga demorar de verdade.
   *
   * Quando os dados chegam rápido (revisita com cache, rede boa), pintar o
   * esqueleto por um quadro e trocá-lo pelo conteúdo é PURO custo: as alturas
   * das barras nunca batem com as do texto real em toda largura e escala —
   * a 200% de texto o gate mediu a troca como 0,55 de CLS, a página inteira
   * pulando meia tela sem gesto nenhum. Nesses casos a primeira pintura já é
   * o cardápio de verdade, e não existe troca nenhuma.
   *
   * Quando a carga é lenta, o esqueleto entra DEPOIS deste prazo — sobre uma
   * página ainda vazia, onde nada existente se move — e cumpre o papel dele:
   * dizer a forma do que vem. O prazo é o clássico anti-flash de spinner,
   * não uma duração de animação; por isso não vem dos tokens de movimento.
   */
  const [skeletonVisible, setSkeletonVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSkeletonVisible(true), 200);
    return () => window.clearTimeout(timer);
  }, []);
  const [availability, setAvailability] =
    useState<StoreAvailabilityObservation>(UNKNOWN_AVAILABILITY);
  const orderingEnabled = Boolean(
    store?.fulfillment.pickup || store?.fulfillment.delivery || store?.capabilities.table&&store?.fulfillment.table,
  );
  // "Na mesa" so com o QR lido nesta aba ou a mesa ja escolhida (R3, m28): a
  // regra e o motivo moram em `tableOptionOffered`.
  const tableOffered = tableOptionOffered(store, tableToken, tableSelected);
  // So com a loja ABERTA (R3, C9): o "pedir com a loja fechada para um horario"
  // saiu junto com o agendamento da loja (decisao do dono, 02/10/2026). O
  // servidor continua aceitando `scheduledFor`; quem nao manda mais e a tela.
  const canOrder = orderingEnabled && availability.state === "open";
  const [loadError, setLoadError] = useState<ShopError | null>(null);
  const [step, setStep] = useState<Step>(boot.step);
  const stepRef = useRef(step); stepRef.current = step;
  const addressReturnStep = useRef<Step>("menu");
  const [ratingOpen, setRatingOpen] = useState(() => boot.step === "done" && window.history.state?.rate === true);
  /**
   * O TOKEN DO ACOMPANHAMENTO que esta na URL.
   *
   * Nasce do caminho (quem reabriu o link) ou do envio (quem acabou de pedir),
   * e e o que faz o comprovante sobreviver a fechar a aba. Separado de `placed`
   * de proposito: `placed` e memoria desta sessao e some no F5; o token esta na
   * barra de enderecos e no historico, e pode ser colado em qualquer aparelho.
   */
  const [trackToken, setTrackToken] = useState<string | null>(
    boot.token ?? null,
  );
  /**
   * O item aberto no configurador. `editingIndex` distingue ADICIONAR de
   * EDITAR: sem ele, editar viraria um segundo item na sacola — que é o bug que
   * o cliente só percebe no total.
   */
  const [sheet, setSheet] = useState<{
    item: MenuItem;
    editingIndex: number | null;
    draft?: ConfiguratorDraft;
  } | null>(null);
  const acceptedConfigurationRef = useRef(false);
  const productReturnRef = useRef<Step>("menu");
  const productOpenerRef = useRef<{ id: string; element: HTMLElement; selector: ".shop-card__hit" | ".shop-card__add" } | null>(null);
  /**
   * A gaveta de "Informações" — onde foram parar "Sobre o restaurante",
   * endereço, telefone, prazo e o histórico deste aparelho. Fechada por padrão:
   * é consulta, e consulta não pode custar rolagem a quem veio pedir.
   */
  const [infoOpen, setInfoOpen] = useState(false);
  /** O que a reconciliação com o cardápio mudou, para explicar ao cliente. */
  const [changes, setChanges] = useState<CartChange[]>([]);
  /** Anúncio discreto para leitor de tela ao somar ou remover item. */
  const [announcement, setAnnouncement] = useState("");
  const [announcementSequence, setAnnouncementSequence] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /**
   * O pedido enviado. Guarda o TOTAL e a forma de pagamento devolvidos/usados
   * no envio: a tela de confirmação precisa mostrá-los depois de a sacola ter
   * sido limpa, e reconstruí-los da sacola vazia daria zero.
   */
  const [placed, setPlaced] = useState<{
    token: string;
    status: OrderStatus;
    totalCents: number;
    paymentIntent: PaymentIntent | null;
    fulfillment: Fulfillment | null;
    /**
     * O QR do Pix, quando o pedido nasceu para ser pago agora. Fica SO em
     * memoria: nada de pagamento vai para o `localStorage`, e quem recarrega
     * continua vendo o ESTADO do pagamento (que vem do servidor) sem carregar
     * um codigo de cobranca guardado no aparelho.
     */
    charge: OnlineCharge | null;
    /**
     * O desafio do banco emissor, pela MESMA regra do QR acima: so em memoria.
     *
     * Aqui a regra e ainda mais estrita, e o motivo e outro: o `creq` e de uso
     * UNICO. Guarda-lo sobreviveria ao recarregamento e ofereceria ao cliente
     * um botao que abre uma pagina que o emissor ja consumiu — ele concluiria
     * que o banco recusou. Perdido o desafio, o caminho honesto e o mesmo do
     * Pix: a tela acompanha o pagamento, e a expiracao devolve o dinheiro se
     * ninguem confirmar.
     */
    cardChallenge: CardChallenge | null;
    /**
     * PARA QUANDO o pedido foi agendado — devolvido pelo SERVIDOR, e nao a
     * copia do que a tela mandou: quem grava a hora aceita e ele, e o replay
     * de um recibo congelado devolve exatamente a mesma. `null` = para agora.
     */
    scheduledFor: string | null;
  } | null>(null);

  // Optional association follows the confirmed receipt, outside the payment rail.
  // Capture the original query before internal navigation canonicalizes the URL.
  useEffect(() => {
    if (!slug || (!campaignVisit.search.includes("mc=") && !placed?.token)) return;
    const controller = new AbortController();
    void import("./api-marketing").then(({ recordMarketingReceipt }) =>
      recordMarketingReceipt(slug, campaignVisit, placed?.token ?? null,
        store?.capabilities.marketingAttribution === true, controller.signal),
    ).catch(() => { /* Optional telemetry cannot interrupt checkout. */ });
    return () => controller.abort();
  }, [slug, campaignVisit, placed?.token, store?.capabilities.marketingAttribution]);

  // Retirada e o padrao porque e o que toda loja consegue fazer; entrega
  // depende de area e de cotacao.
  const [fulfillment, setFulfillment] = useState<Fulfillment>("PICKUP");
  // O rascunho do endereco sobrevive ao envio (quem pede de novo nao redigita);
  // a cotacao NAO — o token e de uso unico e a taxa envelhece.
  //
  // E agora sobrevive tambem ao FECHAMENTO DA ABA: nasce do que o aparelho
  // lembra. Pino e GPS ficam de fora de proposito — sao leituras de um momento,
  // e restaurar um pino de semana passada colocaria o entregador num ponto que
  // ninguem confirmou hoje. O texto do endereco volta; a coordenada e refeita.
  const [addressForm, setAddressForm] = useState<AddressForm | null>(() => {
    const saved = readCustomer().address;
    return saved
      ? {
          ...EMPTY_ADDRESS_FORM,
          ...saved,
          withoutNumber: saved.number.trim().toUpperCase() === "S/N",
        }
      : null;
  });
  const [quote, setQuote] = useState<Quote | null>(null);
  /**
   * O CUPOM ESCOLHIDO nesta sessao (D1; regra nova de 02/10/2026).
   *
   * Mora aqui, e nao no checkout, pelo mesmo motivo do token da cotacao:
   * aplicar um cupom significa REFAZER A COTACAO — o desconto viaja assinado,
   * junto da taxa — e quem tem o endereco e a memoria de cotacao e este
   * componente. Nao vai para o `localStorage`: um codigo guardado de semana
   * passada seria aplicado sozinho num pedido novo e o cliente veria um
   * desconto sumir no envio, quando o servidor descobrisse que ele venceu.
   *
   * E O CODIGO QUE A PESSOA ESCOLHEU, e nao "o que pegou" (02/10/2026). Ate
   * aqui ele era apagado em silencio pela troca de modalidade e pela recusa de
   * uma cotacao refeita em segundo plano; o cliente novo da loja que exige
   * conta escolhia o boas-vindas, trocava para entrega, se cadastrava e pagava
   * o preco cheio sem uma palavra. Agora ele so sai por ato da pessoa
   * ("Remover"), pelo pedido concluido ou por parede declarada (mesa). O que a
   * cotacao disse sobre ele e DERIVADO (`couponSelectionState`): aplicado,
   * recusado (com o motivo, para a conta dona) ou ainda conferindo.
   */
  // E sobrevive ao RECARREGAR da aba (02/10/2026, `state/chosen-coupon.ts`):
  // o boas-vindas do aparelho novo nao some num puxar-para-atualizar. Volta
  // "conferindo" — quem decide continua sendo a cotacao. Mesa nao tem cupom.
  const [couponCode, setCouponCode] = useState(() => (tableBoot.selected ? "" : readChosenCoupon(slug)));
  const couponCodeRef = useRef(couponCode); couponCodeRef.current = couponCode;
  useEffect(() => { writeChosenCoupon(slug, couponCode); }, [slug, couponCode]);
  const [checkoutDraft, setCheckoutDraft] = useState(createCheckoutDraft);
  const [checkoutLoginPending, setCheckoutLoginPending] = useState(false);
  const saveCheckoutAddressForAccount = useRef(false);
  const accountAddressQuote = useRef<{ token: string; context: string } | null>(null);
  const couponAttempt = useRef(0);
  /**
   * Os pedidos que ESTE APARELHO ja fez nesta loja (D3).
   *
   * Lido uma vez na abertura, e nao a cada render: a lista so muda quando um
   * pedido novo e enviado ou quando o cliente a apaga, e os dois passam por
   * aqui.
   */
  const [pastOrders, setPastOrders] = useState<PastOrder[]>(() =>
    slug ? readOrders(slug) : [],
  );
  /** O que "pedir de novo" nao trouxe de volta ou pos em revisao. */
  const [rebuilt, setRebuilt] = useState<{
    missing: string[];
    review: string[];
  } | null>(null);
  /**
   * A FILA DE REVISAO do "pedir de novo".
   *
   * Linha cuja configuracao guardada nao se sustenta no cardapio de hoje NAO
   * entra na sacola sozinha (ver `rebuildCart`): ela abre o configurador com o
   * que sobreviveu preenchido, e o cliente confirma. Uma ref, e nao estado —
   * so as aberturas SEGUINTES a consomem, e um `setState` dentro de updater
   * rodaria duas vezes sob StrictMode.
   */
  const reviewQueueRef = useRef<
    Array<{ item: MenuItem; draft: ConfiguratorDraft }>
  >([]);
  /** Abre o proximo item da fila de revisao, ou fecha a camada. */

  /**
   * O token da última cotação ACEITA, guardado pela sessão inteira.
   *
   * Mora aqui, e não dentro de `AddressStep`, porque aquela tela é montada e
   * desmontada a cada ida ao checkout: uma memória nascida lá esqueceria o
   * token exatamente quando o cliente volta em "Editar endereço". É o que
   * permite o servidor devolver de graça a cotação que ele já pagou quando a
   * loja estoura o teto de consultas da hora — ver `createQuoteMemory`.
   */
  const quoteMemory = useMemo(() => createQuoteMemory({
    /*
     * DE ONDE A SESSAO VEM — a rota `/session`, e nao mais o cabecalho.
     *
     * Ela e usada em dois momentos: a PRIMEIRA vez que a loja precisa de uma
     * (nao ha mais sessao vindo de graca no cabecalho — desde 02/09/2026 ela
     * saiu de la, porque um token assinado novo por chamada e o que impedia
     * aquele corpo de ser cacheavel) e quando o servidor RECUSA a atual: a
     * tela ficou velha (aba aberta desde ontem, chave trocada no servidor), e o
     * caminho honesto e buscar outra e refazer a cotacao UMA vez, sem nada
     * disso aparecer para o cliente, que nao fez nada errado.
     *
     * Buscar o cabecalho INTEIRO para isso, como era antes, tambem deixou de
     * fazer sentido: aquele corpo hoje e cacheavel e pode voltar do cache do
     * navegador — sem sessao nenhuma dentro.
     */
    refreshSession: () =>
      slug
        ? api.session(slug).then((fresh) => fresh.cartSession)
        : Promise.resolve(null),
  }), [slug, account?.customerContextRef]);
  /*
   * IDENTIDADE NOVA, PERGUNTA NOVA — com o MESMO cupom. A cotacao da tela foi
   * dada a outra pessoa (o anonimo antes do login/cadastro, ou a conta
   * anterior) e cai; o codigo escolhido fica, e as cotacoes refeitas com o
   * Bearer novo o levam junto. Se a conta nao puder usa-lo (1o pedido ja
   * feito), a recusa — com o motivo — aparece aqui, antes do envio.
   */
  useEffect(() => { setQuote(null); }, [account?.customerContextRef]);

  const cart = useCart(slug ?? "none");
  const quoteItems = useMemo(() => cart.lines.map(line => ({ productId: line.productId, quantity: line.quantity })), [cart.lines]);
  const cartComposition = JSON.stringify(quoteItems);
  const couponContext = JSON.stringify([slug, fulfillment, addressForm, cartComposition,
    store?.capabilities.coupon, store?.capabilities.addressMap,tableSelected,account?.customerContextRef,account?.token]);
  const couponContextRef = useRef(couponContext); couponContextRef.current = couponContext;
  const quotedComposition = useRef(cartComposition);
  useEffect(() => {
    if (quotedComposition.current === cartComposition) return;
    quotedComposition.current = cartComposition; couponAttempt.current += 1;
    // Sacola nova, conta nova: o desconto (e a recusa por valor minimo) e
    // reperguntado com o mesmo codigo na cotacao refeita.
    if (couponCode || quote?.coupon) setQuote(null);
  }, [cartComposition, couponCode, quote]);
  const [initialCustomer] = useState(readCustomer);
  const [customer, setCustomer] = useState<
    Pick<CustomerMemory, "name" | "phone">
  >({
    name: initialCustomer.name,
    phone: initialCustomer.phone,
  });
  useEffect(() => {
    if (!account || submissionLockedRef.current) return;
    setCustomer({ name: account.name ?? "", phone: account.phone ? account.phone.replace(/^\+55/, "") : "" });
  }, [account?.customerContextRef, account?.name, account?.phone]);
  const [rememberCustomer, setRememberCustomer] = useState(
    initialCustomer.remembered,
  );
  const [deviceMemory, setDeviceMemory] = useState<Pick<CustomerMemory, "address" | "addresses">>(() => ({ address: initialCustomer.address, addresses: initialCustomer.addresses }));
  const [notificationsEnabled, setNotificationsEnabledState] = useState(() => {
    try { return localStorage.getItem(`shop:notifications:v1:${slug}`) !== "false"; }
    catch { return true; }
  });
  /*
   * O RELOGIO DA ISCA ATRAVESSA O F5 (S-10, 29/09/2026). `elapsedMs` e
   * calculado no bloco congelado `submit` como `performance.now() -
   * openedAt.current`, e aquele bloco nao muda (hash em
   * payment-rail-freeze.test.mjs). O que muda e SO este inicializador: em vez
   * do instante desta carga da pagina, a primeira abertura da loja nesta aba,
   * traduzida para a linha do tempo do `performance.now()` (ver
   * state/boot-clock.ts). Sem isso, "Pedir de novo" a partir de um boot frio
   * chegaria ao envio com `elapsedMs < 3000` e o servidor engoliria o pedido
   * em silencio.
   */
  const openedAt = useRef(bootOpenedAt());
  const [transaction, setTransaction] = useState<PublicOrderTransaction | null>(
    () => (slug ? readOrderTransaction(slug) : null),
  );
  const transactionRef = useRef(transaction);
  transactionRef.current = transaction;
  const tableRecoveryNavigation=useRef<(()=>void)|null>(null);
  /**
   * Os pedidos CONFIRMADOS ainda em andamento nesta loja (Onda 5).
   *
   * Lidos SINCRONAMENTE no boot: a faixa de acompanhamento nasce na primeira
   * pintura do cardapio, e nao num efeito depois dela — inserir a faixa apos a
   * pintura empurraria o cardapio inteiro sem gesto nenhum, que e exatamente o
   * CLS que o gate mede. A lista muda por tres portas, todas explicitas:
   * confirmacao de envio (`completePlacement`), baixa por tracking
   * (`settleActiveOrder`) e escrita de outra aba (o evento de storage abaixo).
   */
  const [activeOrders, setActiveOrders] = useState<ConfirmedOrderTransaction[]>(
    () => (slug ? readConfirmedOrders(slug) : []),
  );
  const [transactionState, setTransactionState] = useState<
    "idle" | "sending" | "unknown" | "recovering"
  >(() =>
    transaction?.outcome.state === "prepared" ||
    transaction?.outcome.state === "unknown"
      ? "recovering"
      : "idle",
  );
  const submissionLocked =
    transactionState === "sending" ||
    transactionState === "unknown" ||
    transactionState === "recovering";
  const submissionLockedRef = useRef(submissionLocked);
  submissionLockedRef.current = submissionLocked;
  // X13: a recarga automatica depois de um deploy nunca atravessa um envio de
  // pedido — com o comando no ar quem decide e o trilho de pagamento.
  guardDeployReload(() => !submissionLockedRef.current);

  // Outra aba pode iniciar ou resolver o mesmo comando. O evento de storage
  // atualiza imediatamente a trava desta aba; ela nunca continua editavel com
  // uma visao velha enquanto o POST da irma esta em voo. Desde a Onda 5 o
  // mesmo evento tambem sincroniza a LISTA de pedidos confirmados — a faixa do
  // cardapio desta aba acompanha o que a irma confirmou ou deu baixa.
  useEffect(() => {
    if (!slug) return;
    const key = orderTransactionStorageKey(slug);
    const synchronize = (event: StorageEvent) => {
      if (event.key !== key) return;
      const stored = readOrderState(slug);
      setActiveOrders(stored.confirmed);
      if (!stored.active && transactionRef.current?.outcome.state === "confirmed") {
        // ESTA aba acabou de confirmar e pode estar em "unknown" ate o proprio
        // tracking resolver o token (`resolveTrackedOrder`). Uma escrita de
        // OUTRA aba — baixa de um tombstone alheio, por exemplo — nao e
        // evidencia sobre esse POST, e rebaixar a trava aqui liberaria uma
        // segunda UUID antes da verificacao terminar.
        return;
      }
      transactionRef.current = stored.active;
      setTransaction(stored.active);
      if(stored.active){try{if(tableSnapshotOf(stored.active.snapshot,stored.active.id)){setTableSelected(true);tableRecoveryNavigation.current?.();}}catch{setTableSelected(true);tableRecoveryNavigation.current?.();}}
      if (!stored.active) {
        // Sem comando ativo nao ha trava: tombstone confirmado deixou de
        // bloquear pedido novo — o lock vale por ENVIO, nao por pedido ativo.
        setTransactionState("idle");
      } else if (stored.active.outcome.state === "unknown") {
        setTransactionState("unknown");
      } else {
        setTransactionState("recovering");
      }
    };
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [slug]);

  /**
   * CADA PASSO TEM ENDERECO.
   *
   * Sem isto o Voltar do Android no checkout SAIA do site levando a sacola
   * junto — o gesto mais natural do celular era o unico que destruia o pedido.
   * `pushState` por passo e `popstate` de volta resolvem os dois sentidos.
   */
  const goTo = useCallback(
    (destination: Step | Route, options?: { replace?: boolean; token?: string | null }) => {
      const route = typeof destination === "string" ? { step: destination } : destination;
      const next = route.step;
      const pending = transactionRef.current;
      const accountRecovery = next === 'login' && pending && isReplayOrderTransaction(pending) && pending.outcome.state === 'unknown' && customerContextOf(pending.snapshot) !== null;
      if (submissionLockedRef.current && next !== "checkout" && next !== "done" && !accountRecovery)
        return;
      /*
       * OS OUTROS DOIS DEGRAUS DO MEIO DO FUNIL.
       *
       * `goTo` é o único lugar por onde o cliente AVANÇA de passo, e é por isso
       * que a medição mora aqui e não nos botões: cada tela que ganhar um botão
       * novo de "Fechar pedido" já nasce contada.
       *
       * `menu` e `done` ficam de fora, e as razões são diferentes. `menu` é para
       * onde o Voltar leva — contá-lo mediria arrependimento como progresso.
       * `done` é o pedido enviado, que o servidor JÁ conta a partir da tabela de
       * tickets; um contador nosso seria uma segunda verdade sobre o mesmo
       * número, que é exatamente o que `StorefrontFunnelService` recusa fazer.
       *
       * O `popstate` (mais abaixo) chama `setStep` direto e não passa por aqui —
       * também de propósito, pelo mesmo motivo do `menu`.
       */
      if (next === "checkout" || next === "address") reachedFunnelRung(next);
      /*
       * A SESSAO DE CARRINHO NASCE AQUI, e nao na primeira cotacao.
       *
       * Ela e buscada por demanda desde 02/09/2026 (ver `refreshSession`), e
       * este e o instante certo: o cliente acabou de escolher entrega e vai
       * digitar CEP e numero — segundos de folga em que a ida a rede corre
       * sozinha, fora do caminho critico da cotacao. Buscar so na cotacao
       * funcionaria igual, mas somaria uma ida ao tempo que o cliente PASSA
       * esperando a taxa.
       *
       * Sem `await` e sem tratamento: a memoria busca UMA vez por carga de
       * pagina e engole a falha sozinha — sem sessao, a cotacao sai assim
       * mesmo, que e o caminho que o servidor tolera e conta.
       */
      if (next === "address") { if (stepRef.current !== "address") addressReturnStep.current = stepRef.current === "card" ? "checkout" : stepRef.current; void quoteMemory.ensureSession(); }
      setStep(next);
      setRatingOpen(false);
      setRouteParam(route.param);
      if (next === "done" && (route.token || options?.token))
        setTrackToken(route.token ?? options?.token ?? null);
      if (!slug) return;
      // O token entra no CAMINHO quando existe: `/pedir/:slug/p/:token` e o
      // endereco que sobrevive ao F5, e e ele que o botao "copiar link" copia.
      // O servidor estático promove o tracking para `no-referrer`; o bearer
      // nunca viaja para terceiros.
      const url = pathFor(slug, {
        step: next,
        token: route.token ?? options?.token ?? undefined,
        param: route.param,
      });
      // `replace` para a confirmacao: depois de enviar, o passo anterior e um
      // checkout de sacola VAZIA. Voltar para ele seria oferecer ao cliente uma
      // tela morta em vez do cardapio.
      const depth = Number.isInteger(window.history.state?.shopDepth) && window.history.state.shopDepth >= 0 ? window.history.state.shopDepth : 0;
      if (options?.replace)
        window.history.replaceState({ step: next, fulfillment,tableSelected, shopDepth: depth }, "", url);
      else window.history.pushState({ step: next, fulfillment,tableSelected, shopDepth: depth + 1 }, "", url);
    },
    [quoteMemory, slug, fulfillment,tableSelected],
  );
  tableRecoveryNavigation.current=()=>goTo('checkout',{replace:true});
  useEffect(()=>{window.history.replaceState({...window.history.state,tableSelected},'',window.location.pathname+window.location.search);},[tableSelected]);

  /**
   * Reabrir um pedido antigo pelo token que o aparelho guardou.
   *
   * Extraído do bloco que morava no cardápio: a faixa compacta e a lista dentro
   * de "Informações" precisam do MESMO comportamento, e duplicá-lo garantiria
   * que um dos dois divergisse na primeira correção.
   */
  const trackPastOrder = useCallback(
    (order: PastOrder) => {
      setTrackToken(order.token);
      goTo("done", { token: order.token });
    },
    [goTo],
  );

  /**
   * "Pedir de novo" — o cardápio de HOJE decide o que volta e por quanto.
   *
   * Restaurar preço do histórico somaria uma sacola de março e receberia a conta
   * de agosto. O que não existe mais é dito com nome, e a linha cujas opções
   * mudaram NÃO entra sozinha: ela vai para uma fila e o cliente confirma no
   * configurador, uma por vez.
   */
  const openNextReview = useCallback(() => {
    const [next, ...rest] = reviewQueueRef.current;
    reviewQueueRef.current = rest;
    if (next) {
      acceptedConfigurationRef.current = false;
      setSheet({ item: next.item, editingIndex: null, draft: next.draft });
      goTo({ step: next.item.builderKind === "HALF_AND_HALF" ? "builder" : "product", param: next.item.id }, { replace: true });
    } else setSheet(null);
  }, [goTo]);

  const reorderPastOrder = useCallback(
    (order: PastOrder) => {
      if (!categories || submissionLockedRef.current) return;
      const available = new Map(
        categories
          .flatMap((category) => category.items)
          .map((item) => [item.id, item] as const),
      );
      const { lines, missing, review } = rebuildCart(order, available);
      const projected = lines.reduce((current, line) => addCartLine(current, line, line.quantity), cart.lines);
      if (maximumOrderState(cartSubtotalCents(projected), projected.reduce((sum, line) => sum + line.quantity, 0), store?.maxOrderCents, store?.maxItems).blocked) {
        showToast("bad", t.errors.maximumOrder); return;
      }
      productReturnRef.current = "cart";
      productOpenerRef.current = null;
      for (const line of lines) {
        const item = available.get(line.productId);
        cart.add(
          {
            ...line,
            // O resumo ("Mal passado · 2× Bacon") é o que faz duas linhas do
            // mesmo produto se distinguirem na sacola. Recalculado do cardápio
            // de hoje, como o preço.
            modifierSummary: item
              ? summarize(item, fromChoices(line.modifiers ?? [])) || null
              : null,
          },
          line.quantity,
        );
      }
      setRebuilt({ missing, review: review.map((line) => line.name) });
      const queue = review.flatMap((line) => {
        const item = available.get(line.productId);
        return item
          ? [
              {
                item,
                draft: {
                  quantity: line.quantity,
                  note: line.note ?? "",
                  modifiers: line.modifiers,
                },
              },
            ]
          : [];
      });
      reviewQueueRef.current = queue;
      // A gaveta precisa sair da frente: ela é `inert` por cima da página, e o
      // configurador que vem a seguir nasceria atrás dela.
      setInfoOpen(false);
      if (queue.length > 0) {
        openNextReview();
      } else {
        if (lines.length > 0) goTo("cart"); else goTo("menu");
      }
    },
    [categories, cart, openNextReview, goTo, store?.maxOrderCents, store?.maxItems],
  );

  /**
   * Trocar de modalidade, de onde quer que a pessoa tenha trocado.
   *
   * O seletor existe agora em DOIS lugares — no topo da loja, onde a escolha
   * pertence, e no fechamento, onde ela ainda pode ser corrigida. A regra de
   * invalidação é a mesma nos dois e não pode divergir: modalidade nova derruba
   * o token de cotação da anterior, porque ele foi assinado para a modalidade
   * antiga e o servidor o recusaria no envio.
   *
   * O CUPOM ESCOLHIDO FICA (02/10/2026). Ate aqui ele caia junto com o token,
   * calado — e era exatamente o caminho do cliente novo que via o desconto na
   * sacola (retirada), escolhia entrega no checkout e pagava o preco cheio. O
   * codigo e reperguntado na cotacao da modalidade nova (o endereco, na
   * entrega); se nao valer nela, a recusa aparece ao lado dele.
   */
  const changeFulfillment = useCallback(
    (next: Fulfillment) => {
      if(submissionLockedRef.current)return;
      setTableSelected(false);setTableError(null);setTablePrivacy(false);
      setFulfillment(next);
      // O texto do endereço fica como rascunho; nunca é cobrado em retirada.
      setQuote(null);
      if (next === "DELIVERY") goTo("address");
    },
    [goTo],
  );
  /*
   * A MESA NAO ACEITA CUPOM (revisao 1c/M4): o desconto iria para a conta
   * compartilhada da mesa. Unica parede que tira o codigo escolhido sem a
   * pessoa tocar em "Remover" — e por isso ela e DITA na regiao viva, em vez
   * de o cupom sumir calado.
   */
  const dropCouponForTable = useCallback(() => {
    const dropped = couponCodeRef.current;
    setCouponCode("");
    if (dropped) { setAnnouncement(ta.coupon.tableDropped(dropped)); setAnnouncementSequence((sequence) => sequence + 1); }
  }, []);
  const selectTable=useCallback(()=>{
    if(submissionLockedRef.current||!tableOffered)return;
    setTableSelected(true);setQuote(null);dropCouponForTable();setTablePrivacy(false);setTableError(null);
    setCheckoutDraft(previous=>({...previous,couponDraft:'',needsChange:null,tendered:'',cashChangeContext:null}));
  },[tableOffered,dropCouponForTable]);

  /**
   * O PRIMEIRO ITEM NA SACOLA É O SINAL DE QUE VAI HAVER FECHAMENTO.
   *
   * A partir daqui o pedaço das telas de pagamento deixa de ser hipotético e é
   * buscado em segundo plano. O gesto que o cliente faz depois — tocar "Ver
   * pedido" e "Continuar" — encontra o código já na memória, e a divisão do
   * pacote não custa nenhuma espera no momento em que ela seria mais cara.
   */
  useEffect(() => {
    if (cart.count > 0) prefetchCheckout();
    // M7 (UX da R1): o CAPTCHA do envio vem junto — um deploy no meio do
    // fechamento nao pode deixar o "Fazer pedido" sem o pedaco dele.
    if (cart.count > 0 && store?.captcha) prefetchCaptcha();
  }, [cart.count, store?.captcha]);
  // Com o fechamento aberto, a confirmacao e o acompanhamento vem junto (um
  // deploy no meio do fechamento nao pode deixar a tela pos-pedido em 404).
  useEffect(() => {
    if (step === "checkout" && cart.count > 0) prefetchAfterOrder();
  }, [step, cart.count]);

  /**
   * ADIÇÃO RÁPIDA — o "+" do card e a sugestão que fecha o pedido mínimo.
   *
   * Era um handler inline dentro do `<MenuScreen>`. Virou callback nomeado
   * porque a sugestão do mínimo, que vive na sacola, precisa somar item do
   * MESMO jeito: uma segunda cópia divergiria no primeiro ajuste, e o sintoma
   * seria o teto do pedido valendo num caminho e não no outro.
   */
  const quickAdd = useCallback(
    (item: MenuItem): boolean => {
      // Devolve se o item ENTROU: o voo até a sacola (Onda 3) só pode tocar
      // quando a resposta é sim — um clone voando para uma sacola que recusou
      // seria a tela afirmando o contrário do que aconteceu.
      if (!store || !canOrder || submissionLocked || !item.available) return false;
      const line = {
        productId: item.id,
        name: item.name,
        priceCents: item.priceCents,
        note: null,
      };
      const projected = addCartLine(cart.lines, line);
      if (projected === cart.lines) {
        setAnnouncement(t.errors.maximumOrder);
        return false;
      }
      cart.add(line);
      setAnnouncement(
        t.item.added(item.name, money(cartSubtotalCents(projected), store)),
      );
      return true;
    },
    [store, cart, canOrder, submissionLocked],
  );

  /**
   * ABRIR O PRODUTO — estavel entre renders (PERF-007, 02/09/2026).
   *
   * Era uma seta escrita direto no JSX do `onPick` do MenuScreen, ou seja,
   * uma funcao NOVA a cada render do `App`. Com o `ProductCard` memoizado isso
   * seria o pior dos mundos: a comparacao rasa falharia sempre por causa desta
   * prop, os quarenta cards re-renderizariam do mesmo jeito e o `memo` so
   * acrescentaria o custo da comparacao.
   */
  const openItem = useCallback((item: MenuItem) => {
    if (!canOrder || submissionLocked || !item.available) return;
    const opener = document.activeElement;
    productOpenerRef.current = opener instanceof HTMLElement && opener.matches(".shop-card__hit, .shop-card__add") && opener.closest<HTMLElement>("[data-product-id]")?.dataset.productId === item.id
      ? { id: item.id, element: opener, selector: opener.matches(".shop-card__add") ? ".shop-card__add" : ".shop-card__hit" } : null;
    acceptedConfigurationRef.current = false;
    productReturnRef.current = step;
    setSheet({ item, editingIndex: null });
    goTo({ step: item.builderKind === "HALF_AND_HALF" ? "builder" : "product", param: item.id });
  }, [canOrder, submissionLocked, step, goTo]);

  /** Ficha do sabor (Loja 2.0): o trilho e a busca entregam o produto do montador e o NOME do sabor. */
  const openFlavor = useCallback((productId: string, optionName: string) => {
    if (!canOrder || submissionLocked) return;
    const item = (categories ?? []).flatMap((category) => category.items).find((candidate) => candidate.id === productId);
    const option = item ? flavorGroupOf(item)?.options.find((candidate) => candidate.name === optionName) : undefined;
    if (!item || !option) { if (item) openItem(item); return; }
    productReturnRef.current = step;
    // Mesmo formato de `flavorParam` (state/pizza-builder): sem importar o montador na entrada.
    goTo({ step: "flavor", param: `${item.id}~${option.id}` });
  }, [canOrder, submissionLocked, step, goTo, openItem, categories]);
  const [welcomeGift, setWelcomeGift] = useState(false);
  const markGiftTaken = useCallback(() => {
    if (slug && storeStateRef.current?.welcomeCoupon) markWelcomeCouponSeen(slug, storeStateRef.current.welcomeCoupon);
  }, [slug]);

  const placedRef = useRef(false);
  placedRef.current = placed !== null;

  useEffect(() => {
    if (!slug) return;
    // Carimba a entrada atual do historico com o passo em que a pagina abriu:
    // sem isso o primeiro Voltar cairia numa entrada sem estado. O caminho
    // reescrito e o da ROTA DE ABERTURA inteira, com token: montar so o passo
    // apagaria o token da barra de enderecos no primeiro render — o
    // comprovante morreria exatamente na tela que existe para guarda-lo.
    window.history.replaceState(
      { step: boot.step, fulfillment,tableSelected, shopDepth: 0 },
      "",
      pathFor(slug, boot),
    );
    const onPop = (event: PopStateEvent) => {
      // Fragment navigation emits popstate before hashchange. Capture D28
      // before a locked checkout rewrite can remove a newly scanned QR.
      captureTableFragmentRef.current?.();
      const active=transactionRef.current;let activeTable=false;
      if(active&&isReplayOrderTransaction(active)){try{activeTable=tableSnapshotOf(active.snapshot,active.id)!==null;}catch{activeTable=true;}}
      if (submissionLockedRef.current) {
        window.history.pushState(
          { step: "checkout",tableSelected:activeTable },
          "",
          pathFor(slug, { step: "checkout" }),
        );
        return;
      }
      const next = routeFromPath(window.location.pathname);
      const currentStore=storeStateRef.current,currentTable=tableStateRef.current;
      setTableSelected(restoredTableSelection({activeTable,step:next.step,historic:event.state?.tableSelected,available:currentStore?.capabilities.table===true&&currentStore.fulfillment.table===true,proofLive:liveTableTabToken(tableProofRef.current)!==null,sessionOpen:currentTable.sessionOpen&&currentTable.contextRef!==null}));
      if(activeTable){tableRecoveryNavigation.current?.();return;}
      // `/endereco` IMPOE a entrega; os outros passos restauram o que o
      // historico carimbou. A regra mora em `steps.ts`, onde tem teste — um
      // deep link em `/endereco` com a memoria em retirada nao pode cotar uma
      // entrega que o cliente nao escolheu.
      setFulfillment((current) =>
        restoredFulfillment(next.step, event.state?.fulfillment, current),
      );
      setTrackToken(next.token ?? null);
      setRouteParam(next.param);
      setRatingOpen(next.step === "done" && window.history.state?.rate === true);
      // Voltar para `/enviado` sem pedido em memoria cai no cardapio; voltar
      // para `/p/:token` continua valendo, porque o token se reidrata sozinho.
      const dead = next.step === "done" && !next.token && !placedRef.current;
      setStep(dead ? "menu" : next.step);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // Uma vez por slug: reexecutar reescreveria a entrada do historico a cada
    // troca de passo e o Voltar deixaria de funcionar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  /*
   * "SAIR DO SITE?" SO QUANDO SAIR PODE CUSTAR (revisao de UX da R1, M7; fora
   * dos blocos congelados, lido pelo integrador como mudanca do trilho).
   *
   * O aviso nativo protege o comando que JA cruzou a rede (ou pode ter
   * cruzado): ali so a resposta do servidor diz se houve pedido. O comando
   * gravado que NUNCA saiu (`prepared` com zero tentativas — o CAPTCHA do envio
   * ainda aberto) nao corre risco: a pagina nova retoma os mesmos bytes e envia
   * UMA vez. Era justamente o "Recarregar" da tela de falha depois de um deploy
   * que caia no "Sair do site?" e assustava quem estava pedindo.
   *
   * O CARTAO CONTINUA COM O AVISO: o token selado nao fica no aparelho, e a
   * pagina nova teria de pedir o cartao de novo. Nenhum caminho de dinheiro
   * muda aqui — o aviso so pergunta; aceitar ja levava a esta mesma retomada.
   */
  useEffect(() => {
    if (!submissionLocked) return;
    const guard = (event: BeforeUnloadEvent) => {
      const pending = transactionRef.current;
      if (pending && "snapshot" in pending && pending.outcome.state === "prepared" && pending.outcome.attempts === 0 && !pending.snapshot.includes('"CARD_ONLINE"')) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [submissionLocked]);

  /**
   * A troca de passo devolve a tela ao topo e o foco ao titulo do passo novo.
   *
   * Antes o `scrollY` do cardapio continuava valendo: quem rolava ate o meio da
   * lista e tocava em "Continuar" via o checkout montar no fim da propria
   * pagina, sem o CTA a vista. E o foco de teclado caia no `body`, porque a
   * camada devolvia foco a um botao ja desmontado.
   */
  const firstStep = useRef(true);
  const previousVisualStep = useRef(step);
  useEffect(() => {
    const previous = previousVisualStep.current;
    previousVisualStep.current = step;
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    // The address is a sheet over the same checkout. Its focus trap restores
    // the opener; resetting the page here would lose the customer's place.
    if (step === "address" || previous === "address") return;
    window.scrollTo(0, 0);
    const productOpener = productOpenerRef.current;
    if (step === "menu" && productOpener) {
      productOpenerRef.current = null;
      const equivalent = productOpener.element.isConnected ? productOpener.element
        : [...document.querySelectorAll<HTMLElement>(".shop-card[data-product-id]")].find(card => card.dataset.productId === productOpener.id)?.querySelector<HTMLElement>(productOpener.selector);
      if (equivalent && !equivalent.closest("[inert]")) {
        equivalent.focus({ preventScroll: true });
        equivalent.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        return;
      }
    }
    if (step !== "product" && step !== "builder" && step !== "flavor") productOpenerRef.current = null;
    // `preventScroll`: sem ele o `focus` rola o titulo para dentro da vista e
    // DESFAZ o `scrollTo` da linha acima — medido, a tela abria em 285px. O
    // efeito seria o defeito de volta, so que por outro caminho.
    document
      .querySelector<HTMLElement>(`[data-step-title="${step}"]`)
      ?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    const controller = new AbortController();

    // As duas requisições em PARALELO. Encadeá-las somaria uma ida-e-volta de
    // rede móvel ao tempo até o cliente ver comida na tela.
    //
    // `fontsSettled` espera junto (com teto curto): o conteúdo real precisa
    // nascer nas métricas FINAIS da tipografia. Deixar o cardápio pintar na
    // fonte reserva e re-metrificar quando o woff2 chega move a página sem
    // gesto nenhum do cliente — o gate mediu 0,125 de CLS exatamente nisso.
    Promise.all([
      /*
       * A ORIGEM VIAJA COM O CABEÇALHO, e só com ele.
       *
       * Esta é a requisição em que o servidor conta a visita — o topo do funil.
       * Mandar a origem aqui a coloca no mesmo instante em que a visita existe,
       * sem uma segunda ida à rede por visitante anônimo. A OUTRA chamada de
       * `api.store` desta tela (a que renova a sessão de carrinho, em
       * `quoteMemory`) NÃO manda origem de propósito: ela é uma recuperação de
       * sessão, e mandar de novo contaria a mesma pessoa duas vezes.
       *
       * O que sai é uma das seis palavras de `TRAFFIC_ORIGINS`, nunca o
       * `document.referrer` — ver o comentário de `trafficOriginOf`.
       */
      api.store(slug, {
        signal: controller.signal,
        from: currentTrafficOrigin(),
      }),
      api.menu(slug, { signal: controller.signal }),
      fontsSettled(),
    ])
      .then(([loadedStore, loadedMenu]) => {
        if (cancelled) return;
        setStore(loadedStore);
        setCategories(loadedMenu.categories);
        /*
         * SO ADOTA SE O CABECALHO AINDA TROUXER — e ele deixou de trazer.
         *
         * Desde 02/09/2026 a sessao vem de `/session`, buscada por demanda. A
         * linha continua aqui para o caso de a loja publicada estar falando
         * com uma API ANTERIOR (rollback, deploy pela metade): ali o campo
         * chega e adota-lo poupa uma ida a rede.
         *
         * A condicao e o ponto: `adoptSession(undefined)` significa "o
         * servidor respondeu que nao ha sessao" e DESARMA a busca por demanda
         * — chamar isso com a ausencia do campo novo faria a loja nunca mais
         * pedir sessao nenhuma, e a defesa que ela habilita ficaria teorica
         * para sempre.
         */
        if (loadedStore.cartSession) {
          quoteMemory.adoptSession(loadedStore.cartSession);
        }
        // Um cupom restaurado da aba (`chosen-coupon.ts`) numa loja que
        // desligou o cupom nao fica "conferindo" para sempre: sai aqui — e
        // sai DITO, uma vez, na regiao viva (revisao de UX da onda R0, m10).
        if (!loadedStore.capabilities.coupon) {
          if (couponCodeRef.current) {
            setAnnouncement(ta.coupon.unavailable(couponCodeRef.current));
            setAnnouncementSequence((sequence) => sequence + 1);
          }
          setCouponCode("");
        }
        const pickupAvailable = loadedStore.fulfillment?.pickup === true;
        const deliveryAvailable = loadedStore.fulfillment?.delivery === true;
        const tableAvailable=loadedStore.capabilities.table===true&&loadedStore.fulfillment.table===true;
        if (!pickupAvailable && !deliveryAvailable&&!tableAvailable&&!tableBoot.selected) {
          // O cardapio continua legivel e a sacola continua local, mas nenhum
          // passo de pedido pode nascer de uma modalidade que o payload
          // autoritativo acabou de negar.
          setQuote(null);
          setCouponCode("");
          setFulfillment("PICKUP");
          if (boot.step !== "menu") {
            setStep("menu");
            window.history.replaceState(
              { step: "menu", fulfillment: "PICKUP" },
              "",
              pathFor(slug, { step: "menu" }),
            );
          }
          return;
        }
        if(tableBoot.activeTable){setTableSelected(true);return;}
        // O padrao e retirada, mas `/endereco` so existe na entrega: o boot
        // nesse caminho impoe a modalidade, e loja sem entrega degrada o passo
        // para o checkout. A regra mora em `steps.ts` (`enforceAddressBoot`),
        // onde tem teste — e o cabecalho e a primeira e unica chance de
        // corrigir isso antes de o cliente montar a sacola inteira e levar uma
        // recusa no envio.
        const enforced = enforceAddressBoot(
          boot.step,
          loadedStore.fulfillment?.delivery === true,
        );
        if (enforced.fulfillment) {
          setTableSelected(false);
          setFulfillment(enforced.fulfillment);
        } else if (enforced.step !== boot.step) {
          setStep(enforced.step);
          window.history.replaceState(
            { step: enforced.step, fulfillment: "PICKUP" },
            "",
            pathFor(slug, { step: enforced.step }),
          );
        } else if (
          loadedStore.fulfillment?.pickup === false &&
          loadedStore.fulfillment?.delivery === true
        ) {
          // Existe loja que SO entrega: a modalidade padrao corrige aqui.
          setFulfillment("DELIVERY");
        }
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          error instanceof ShopError &&
          error.code !== "request_aborted"
        ) {
          setLoadError(error);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [slug, quoteMemory]);

  // O cardapio e revalidado ao voltar para a aba/focar a janela. O navegador
  // negocia o ETag; esta tela so adota a representacao validada e reconcilia.
  // A DECISAO de revalidar mora em `shouldRefreshMenu` — pura e com teste por
  // gatilho; aqui ficam so os listeners.
  useEffect(() => {
    if (!slug || step === "done") return;
    let cancelled = false;
    let running = false;
    const refresh = async (trigger: MenuRefreshTrigger) => {
      if (
        !shouldRefreshMenu({
          trigger,
          step,
          visibility: document.visibilityState,
          inFlight: running,
        })
      )
        return;
      running = true;
      try {
        const fresh = await api.menu(slug);
        if (!cancelled) setCategories(fresh.categories);
      } catch {
        // A copia atual continua visivel; o submit revalida e falha fechado.
      } finally {
        running = false;
      }
    };
    const onFocus = () => void refresh("focus");
    const onVisible = () => void refresh("visibility");
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug, step]);

  /**
   * A cor da filial vira o acento da página: o link é da marca do restaurante.
   *
   * Os CINCO tokens, e não dois. Antes só `--ros-brand` e `--ros-brand-action`
   * atravessavam, e os outros três ficavam no terracota padrão — inclusive
   * `--ros-on-brand`, que é a cor do TEXTO sobre o accent. Uma filial que
   * escolhesse amarelo recebia texto branco sobre amarelo no botão de enviar o
   * pedido. Não é estética: é o último passo do fluxo ilegível. A derivação
   * mede contraste WCAG e está em `state/accent.ts`.
   *
   * Uma FOLHA injetada, e não `style.setProperty` no `<html>`: a loja tem tema
   * claro e escuro por `prefers-color-scheme`, e estilo inline no elemento não
   * tem media query — ele venceria os dois temas com o mesmo valor.
   */
  useEffect(() => {
    const sheet = accentStyleSheet(store?.accentColor);
    const existing = document.getElementById(ACCENT_STYLE_ID);
    if (!sheet) {
      existing?.remove();
      return;
    }
    const element =
      (existing as HTMLStyleElement | null) ?? document.createElement("style");
    element.id = ACCENT_STYLE_ID;
    element.textContent = sheet;
    // Fim do `<head>` por convencao; o que faz esta folha vencer os tokens e
    // ela ficar FORA de camada (shop-tokens.css mora em `@layer tokens`, e
    // regra fora de camada vence todas as camadas). Ver state/accent.ts.
    document.head.appendChild(element);
  }, [store?.accentColor]);

  /**
   * O TEMA DA LOJA — escolha da marca, não do sistema operacional do cliente.
   *
   * Vem antes do `document.title` de propósito: é a decisão que pinta a tela
   * inteira, e trocá-la depois de a pessoa já estar lendo é o pior dos dois
   * mundos. O `:root` puro de `shop.css` já é o claro, então a loja nasce clara
   * e só muda se a filial pediu outra coisa — quem não configurou nada nunca vê
   * a troca.
   */
  useEffect(() => {
    applyTheme(resolveTheme(store?.theme));
  }, [store?.theme]);

  useEffect(() => {
    if (store) document.title = `${store.name} · Peça online`;
  }, [store]);

  // A loja pode fechar enquanto o cliente escolhe. Descobrir isso só no envio
  // seria a pior hora possível.
  useEffect(() => {
    if (!slug || step === "done") return;
    let cancelled = false;
    let controller: AbortController | null = null;
    let staleTimer = 0;
    const check = async () => {
      controller = new AbortController();
      try {
        const result = await api.status(slug, { signal: controller.signal });
        if (cancelled) return;
        const receivedAt = performance.now();
        const observed = observeAvailability(result, receivedAt);
        setAvailability(observed);
        window.clearTimeout(staleTimer);
        if (observed.state === "open" && observed.staleAt !== null) {
          /*
           * CARÊNCIA sobre o prazo do servidor (veredito 28/08, 3ª rodada):
           * o poll é SERIAL de 25s e o staleAfter do servidor também é 25s —
           * sem carência o cronômetro vence a corrida contra a latência da
           * resposta seguinte e, a CADA ciclo, o pill piscava "indisponível"
           * e o CTA trocava de cara por meio segundo ("uns tiltes",
           * captura do dono). O cronômetro existe para quando as respostas
           * PARAM de chegar — e o erro de rede já rebaixa na hora, no catch;
           * dez segundos de tolerância não mentem sobre loja aberta.
           */
          staleTimer = window.setTimeout(
            () => setAvailability((current) => staleAvailability(current)),
            Math.max(0, observed.staleAt - receivedAt) + STALE_GRACE_MS,
          );
        }
      } catch (caught) {
        if (
          !cancelled &&
          (!(caught instanceof ShopError) || caught.code !== "request_aborted")
        ) {
          setAvailability((current) => staleAvailability(current));
        }
      }
    };
    const stopPolling = startSerialPolling(check, 25_000);
    return () => {
      cancelled = true;
      stopPolling();
      controller?.abort();
      window.clearTimeout(staleTimer);
    };
  }, [slug, step]);

  // O cardápio muda durante o serviço. Reconciliar aqui remove da sacola o que
  // esgotou e corrige preço alterado, antes de o cliente se comprometer.
  useEffect(() => {
    if (!categories) return;
    // O ITEM inteiro, e não o preço base. A linha da sacola já traz os
    // complementos somados, então um Map de preços base marcava toda linha com
    // complemento pago como "mudou de preço" e a rebaixava — alerta falso e
    // sacola somando menos do que o servidor cobra. Ver `reconcileLines`.
    const available = new Map(
      categories
        .flatMap((category) => category.items)
        .filter((item) => item.available)
        .map((item) => [item.id, item] as const),
    );
    const applied = cart.reconcile(available);
    // Mudou alguma coisa? O cliente precisa LER o que mudou antes de pagar.
    // Sumir com um item em silêncio é como o total muda sem explicação.
    if (applied.length > 0) setChanges(applied);
    // `cart.reconcile` é estável (useCallback sem dependências); incluí-lo
    // criaria um laço a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  /*
   * QUANTAS COTACOES ESTAO NO AR (02/10/2026). E o que separa, na tela, o
   * cupom "conferindo…" (espere um instante) do cupom que ficou sem resposta
   * (a rede caiu: "Conferir cupom" de novo). Conta TODA cotacao desta casca —
   * a recotacao de fundo depois do login inclusive —, ate a que perdeu a
   * corrida: ela ainda esta ocupando a rede.
   */
  const [quotesInFlight, setQuotesInFlight] = useState(0);
  /*
   * O CODIGO CUJA ULTIMA CONFERENCIA FALHOU NA REDE (revisao de UX da onda R0,
   * m9). Sem ele, logo depois do login o cartao nascia "Não conseguimos
   * conferir…" por um render — a recotacao ainda nao tinha disparado — e so
   * depois virava "Conferindo…". Agora "nao conseguimos" so aparece depois de
   * uma conferencia que de fato falhou.
   */
  const [couponCheckFailed, setCouponCheckFailed] = useState("");
  const trackQuote = useCallback(<T,>(work: Promise<T>): Promise<T> => {
    setQuotesInFlight((count) => count + 1);
    return work.finally(() => setQuotesInFlight((count) => Math.max(0, count - 1)));
  }, []);

  /**
   * APLICA (ou remove) UM CUPOM — refazendo a cotacao.
   *
   * POR QUE UMA COTACAO INTEIRA, e nao uma chamada so de cupom: porque cupom
   * NAO TEM ROTA PROPRIA. Uma rota anonima "validar cupom" seria um oraculo de
   * enumeracao com resposta binaria — um dicionario e um laco levantam o
   * catalogo de promocoes da loja. O desconto entra na mesma porta da taxa e
   * volta dentro do mesmo token assinado, e e por isso que aplicar um cupom
   * custa exatamente o mesmo que confirmar um endereco.
   *
   * DEVOLVE `false` EM VEZ DE LEVANTAR. Para a tela, "o servidor nao aplicou" e
   * um estado do formulario, nao um erro de rede. A falha de REDE tambem cai em
   * `false` e NAO mexe no cupom escolhido: o cliente tenta de novo.
   *
   * O CODIGO PERGUNTADO VIRA O ESCOLHIDO, pegue ou nao (02/10/2026). Antes so
   * o aplicado era guardado, e uma recusa vinda de uma cotacao refeita em
   * segundo plano apagava o codigo calado. Agora a recusa fica a vista, ao lado
   * do codigo e com o motivo quando a conta dona o recebe, e a proxima cotacao
   * (endereco, login, sacola nova) repergunta — a conta nova pode valer o que o
   * anonimo nao valia, e o valor minimo pode ter sido alcancado. Sair, so pelo
   * "Remover" (`removeCoupon`).
   */
  const applyCoupon = useCallback(
    async (code: string): Promise<boolean> => {
      if (!slug || !store || tableSelected || (code && !store.capabilities.coupon)) return false;
      if (fulfillment === "DELIVERY" && !addressForm) return false;
      const asked = normalizeCouponCode(code);
      const attempt = ++couponAttempt.current;
      const context = couponContextRef.current;

      const fresh = await trackQuote(quoteMemory
        .quote((request) => accountRef.current ? apiCustomer.quote(slug, accountRef.current, request) : api.quote(slug, request), {
          fulfillment,
          postalCode:
            fulfillment === "DELIVERY" ? addressForm?.postalCode : undefined,
          number:
            fulfillment === "DELIVERY"
              ? addressForm?.withoutNumber
                ? "S/N"
                : addressForm?.number.trim()
              : undefined,
          complement:
            fulfillment === "DELIVERY"
              ? addressForm?.complement.trim() || undefined
              : undefined,
          reference:
            fulfillment === "DELIVERY"
              ? addressForm?.reference.trim() || undefined
              : undefined,
          pin:
            fulfillment === "DELIVERY" && store.capabilities.addressMap
              ? (addressForm?.pin ?? undefined)
              : undefined,
          gps:
            fulfillment === "DELIVERY" && store.capabilities.addressMap
              ? (addressForm?.gps ?? undefined)
              : undefined,
          subtotalCents: cart.subtotalCents,
          items: quoteItems,
          couponCode: asked || undefined,
        })
        .catch(() => null));

      // A ULTIMA PERGUNTA VENCE: uma resposta atrasada (outro codigo, outra
      // conta, outro endereco) nao escreve nada.
      const current = attempt === couponAttempt.current && context === couponContextRef.current;
      if (!fresh) {
        if (current) setCouponCheckFailed(asked);
        return false;
      }
      if (!current) return false;
      setCouponCheckFailed("");
      setQuote(fresh);
      if (accountRef.current) accountAddressQuote.current = { token: fresh.quoteToken, context: accountRef.current.customerContextRef };
      setCouponCode(asked);
      return asked ? requestedCouponApplied(asked, fresh) : true;
    },
    [slug, store, addressForm, fulfillment, cart.subtotalCents, quoteItems, quoteMemory,tableSelected, trackQuote],
  );

  /*
   * TIRAR O CUPOM ESCOLHIDO — o unico caminho, alem do pedido concluido e da
   * mesa, pelo qual o codigo sai (02/10/2026).
   *
   *   - APLICADO: o token carrega o desconto, entao a cotacao e refeita sem ele
   *     (o envio nunca sai com um token que a tela ja nao mostra);
   *   - RECUSADO: o token da cotacao que recusou NAO carrega cupom digitado
   *     nenhum (no maximo a promocao automatica, que a tela ja mostra), entao
   *     ele vale como esta para o pedido sem cupom — sem esperar outra ida a
   *     rede, e e isso que deixa "Remover cupom e fazer o pedido" imediato;
   *   - CONFERINDO: a resposta que vier com o codigo velho e descartada (nova
   *     tentativa) e a cotacao e refeita sem ele.
   */
  const removeCoupon = useCallback(async (): Promise<boolean> => {
    if (submissionLockedRef.current) return false;
    const state = couponSelectionState(couponCode, quote);
    if (state.kind === "none") return true;
    if (state.kind === "applied") return applyCoupon("");
    couponAttempt.current += 1;
    if (state.kind === "refused" && quote) rememberAskedCoupon(quote, "");
    else setQuote(null);
    setCouponCode("");
    return true;
  }, [couponCode, quote, applyCoupon]);

  // A mesma autoridade de cupom atende retirada; sem esta cotacao inicial o
  // campo ficaria escondido apesar de o servidor suportar a modalidade. E e
  // ELA que repergunta o cupom escolhido depois do login: cada disparo leva o
  // codigo de agora, e a limpeza do efeito descarta a resposta de uma pergunta
  // ja superada (outro codigo, outra conta, outra sacola).
  useEffect(() => {
    if (
      !slug ||
      (step !== "checkout" && step !== "cart") ||
      fulfillment !== "PICKUP" ||
      tableSelected ||
      cart.count === 0 ||
      !store?.capabilities.coupon ||
      quote
    )
      return;
    let cancelled = false;
    void trackQuote(quoteMemory
      .quote((request) => accountRef.current ? apiCustomer.quote(slug, accountRef.current, request) : api.quote(slug, request), {
        fulfillment: "PICKUP",
        subtotalCents: cart.subtotalCents,
        items: quoteItems,
        couponCode: couponCode || undefined,
      }))
      .then((fresh) => {
        if (!cancelled) { setCouponCheckFailed(""); setQuote(fresh); }
      })
      .catch(() => { if (!cancelled) setCouponCheckFailed(couponCode); });
    return () => {
      cancelled = true;
    };
  }, [
    slug,
    step,
    fulfillment,
    cart.count,
    cart.subtotalCents,
    quoteItems,
    couponCode,
    quote,
    quoteMemory,
    store,
    tableSelected,
    trackQuote,
  ]);
  useEffect(() => {
    if (!quote && addressForm && fulfillment === 'DELIVERY' && !tableSelected && (step === 'checkout' || step === 'cart')) void applyCoupon(couponCode);
  }, [quote, couponCode, addressForm, fulfillment, tableSelected, step, applyCoupon]);
  useEffect(() => {
    if (!slug || !saveCheckoutAddressForAccount.current || !account || !quote || fulfillment !== 'DELIVERY' || accountAddressQuote.current?.token !== quote.quoteToken || accountAddressQuote.current.context !== account.customerContextRef) return;
    saveCheckoutAddressForAccount.current = false;
    if (account.addresses.length >= 5 || account.addresses.some(address => address.postalCode.replace(/\D/g, '') === addressForm?.postalCode.replace(/\D/g, '') && address.number === (addressForm?.withoutNumber ? 'S/N' : addressForm?.number))) return;
    const expected = account.customerContextRef;
    void apiCustomer.saveAddress(slug, account.token, 'Entrega', quote.quoteToken, crypto.randomUUID())
      .then(() => apiCustomer.me(slug, account.token)).then(profile => { if (accountRef.current?.customerContextRef === expected) setAccount({ ...accountRef.current, ...profile }); })
      .catch(() => { showToast('bad', ta.session.addressSaveFailed); });
  }, [account, quote, fulfillment, slug, addressForm, setAccount]);
  useEffect(()=>{
    if(!slug||!tableSelected||step!=='checkout'||!store?.capabilities.table||!store.fulfillment.table||cart.count===0)return;
    const controller=new AbortController();setQuote(null);
    void import('./api-order-context').then(({apiOrderContext})=>apiOrderContext.quoteTable(slug,{subtotalCents:cart.subtotalCents,items:quoteItems},controller.signal,accountRef.current))
      .then(fresh=>{if(!controller.signal.aborted)setQuote(fresh);}).catch(()=>{if(!controller.signal.aborted)setTableError(ta.table.unavailable);});
    return()=>controller.abort();
  },[slug,tableSelected,step,store?.capabilities.table,store?.fulfillment.table,cart.subtotalCents,quoteItems,cart.count,account?.customerContextRef,account?.token]);

  // [freeze:completePlacement:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs
  const completePlacement = useCallback(
    async (
      result: PlaceOrderResult,
      submittedPayload: PlaceOrderPayload | TableOrderSnapshot | null = null,
    ) => {
      if (!slug) return;
      let trackedPlacedAt: number | null = null;
      let trackedFulfillment: Fulfillment | null = null;
      try {
        // Um outcome antes incerto so libera nova chave depois de o token
        // idempotente tambem resolver no tracking.
        const tracked = await api.track(slug, result.trackingToken);
        const parsed = Date.parse(tracked.placedAt);
        if (Number.isFinite(parsed)) trackedPlacedAt = parsed;
        trackedFulfillment = tracked.fulfillment;
      } catch {
        // O POST confirmou o ticket. O envelope `confirmed` permanece para o
        // proximo F5 refazer esta verificacao sem gerar uma chave nova.
      }

      if (trackedPlacedAt !== null && rememberCustomer) {
        rememberOrder({
          slug,
          token: result.trackingToken,
          placedAt: trackedPlacedAt,
          totalCents: result.totalCents,
          lines: cart.lines.map((line) => ({
            productId: line.productId,
            name: line.name,
            quantity: line.quantity,
            note: line.note,
            modifiers: line.modifiers ?? [],
          })),
        });
        setPastOrders(readOrders(slug));
      }

      // O payload ainda em memoria sustenta a primeira pintura; quando o
      // tracking respondeu, o ticket e a autoridade inclusive apos F5.
      const resolvedFulfillment =
        trackedFulfillment ?? (submittedPayload?.fulfillment==='TABLE'?'PICKUP':submittedPayload?.fulfillment) ?? null;
      if (resolvedFulfillment) setFulfillment(resolvedFulfillment);
      setTrackToken(result.trackingToken);
      setPlaced({
        token: result.trackingToken,
        status: result.status,
        totalCents: result.totalCents,
        paymentIntent: submittedPayload?.paymentIntent ?? null,
        fulfillment: resolvedFulfillment,
        charge: submittedPayload&&submittedPayload.fulfillment!=='TABLE' ? (result.payment ?? null) : null,
        /*
         * O DESAFIO DO BANCO — so do envio REAL, nunca do replay.
         *
         * O `creq` e de uso unico: o emissor o consome na primeira submissao.
         * Reabrir o desafio a partir de um recibo congelado mandaria a pessoa
         * para uma pagina que ja morreu, e ela concluiria que o banco recusou.
         * `submittedPayload` e exatamente "este envio saiu agora", que e a
         * mesma guarda que o QR do Pix ja usa na linha acima.
         */
        cardChallenge: submittedPayload&&submittedPayload.fulfillment!=='TABLE' ? (result.cardChallenge ?? null) : null,
        // Sem a guarda do `submittedPayload`: ao contrario do QR e do desafio
        // do banco, o agendamento nao e segredo nem de uso unico — ele e o
        // fato central do pedido, e o replay do recibo o devolve de proposito.
        scheduledFor: result.scheduledFor ?? null,
      });
      cart.clear();
      setCheckoutDraft(createCheckoutDraft());
      setTablePrivacy(false);setTablePresence(null);setTableError(null);
      setQuote(null);
      setCouponCode("");
      // O tombstone deste pedido ja esta na lista (gravado por `sendFrozen`
      // antes de chegar aqui, ou por um envio anterior no caminho de
      // recuperacao): a faixa do cardapio precisa refletir isso ja.
      setActiveOrders(readConfirmedOrders(slug));
      goTo("done", { replace: true, token: result.trackingToken });
      if (trackedPlacedAt !== null) {
        // Mantem o tombstone confirmado ate "Novo pedido" explicito. Outra aba
        // que ficou com a sacola antiga encontra este tombstone e abre o mesmo
        // tracking, em vez de gerar outra UUID.
        setTransactionState("idle");
      } else {
        setTransactionState("unknown");
      }
    },
    [slug, cart, goTo, rememberCustomer],
  );
  // [freeze:completePlacement:end]

  // [freeze:sendFrozen:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs
  const sendFrozen = useCallback(
    /**
     * `sealedCard` NAO faz parte do congelado — e essa e a coisa mais
     * importante desta assinatura.
     *
     * O `frozen` e o comando gravado em `localStorage` por sete dias, para que
     * um timeout no meio do envio possa ser refeito byte a byte. O cartao
     * tokenizado nao pode morar la: e dado de portador sobrevivendo ao pedido,
     * ao F5 e a quem pegar o celular depois — e o token e de uso unico,
     * entao guarda-lo nao compra nem a recuperacao que justificaria o risco.
     *
     * Ele viaja como parametro separado, vivo so nesta chamada, e a costura
     * com o corpo acontece dentro de `api.placeOrderSnapshot`.
     */
    async (frozen: ReplayOrderTransaction, sealedCard?: SealedCard | null,tableProof?:TableProof,captchaDescriptor?:CaptchaDescriptor|null) => {
      if (!slug) return;
      const tablePayload=tableSnapshotOf(frozen.snapshot,frozen.id);
      const frozenAccount = customerContextOf(frozen.snapshot);
      if (frozenAccount && accountRef.current?.customerContextRef !== frozenAccount) {
        setTransactionState('unknown');
        throw new ShopError(401, 'Entre novamente na mesma conta para recuperar este pedido.', null, 'validation', 'CUSTOMER_SESSION_REQUIRED');
      }
      if(tablePayload&&(!tableProof||tableProof.contextRef!==tablePayload.tableContextRef||sealedCard))throw new ShopError(SHOP_REFUSED,ta.table.proofRequired);
      const hadPreviousAttempt = frozen.outcome.state === 'unknown' || frozen.outcome.attempts > 0;
      let captchaToken: string | null;
      try {
        // Undefined is recovery: fetch the current policy. Explicit null is a fresh disabled policy.
        const descriptor = captchaDescriptor === undefined ? (await api.store(slug)).captcha : captchaDescriptor;
        captchaToken = await requestCaptcha(descriptor);
      } catch (caught) {
        // No new POST occurred. Only a command that has NEVER been dispatched may be discarded.
        if (!hadPreviousAttempt) {
          const rejected = markRejected(frozen, SHOP_REFUSED, 'captcha_not_dispatched');
          writeOrderTransaction(slug, rejected); transactionRef.current = rejected; setTransaction(rejected); setTransactionState('idle');
        } else { transactionRef.current = frozen; setTransaction(frozen); setTransactionState('unknown'); }
        throw caught instanceof CaptchaCancelled ? new ShopError(SHOP_REFUSED, tcap.cancelled) : caught;
      }
      if (frozenAccount && accountRef.current?.customerContextRef !== frozenAccount) {
        setTransactionState('unknown');
        throw new ShopError(401, 'Entre novamente na mesma conta para recuperar este pedido.', null, 'validation', 'CUSTOMER_SESSION_REQUIRED');
      }
      const attempted = markAttempt(frozen);
      const submittedPayload = JSON.parse(
        attempted.snapshot,
      ) as PlaceOrderPayload|TableOrderSnapshot;
      // A transicao para `attempts > 0` precisa estar duravel antes do POST.
      // Se ela falhar, nenhum byte cruza a rede: caso contrario um F5 tardio
      // poderia tratar como descartavel um comando que talvez tenha sido aceito.
      if (!writeOrderTransaction(slug, attempted)) {
        transactionRef.current = frozen;
        setTransaction(frozen);
        setTransactionState(
          frozen.outcome.state === "unknown" || frozen.outcome.attempts > 0
            ? "unknown"
            : "idle",
        );
        throw new ShopError(SHOP_REFUSED, t.errors.storageRequired);
      }
      transactionRef.current = attempted;
      setTransaction(attempted);
      let confirmedOutcome:ConfirmedOrderTransaction|null=null;
      const dispatchedAccount = accountRef.current;
      try {
        const result = tablePayload
          ? await import('./api-order-context').then(({apiOrderContext})=>apiOrderContext.placeTableSnapshot(slug,attempted,tableProof!,captchaToken,dispatchedAccount))
          : JSON.parse(attempted.snapshot).customerContextRef
          ? await apiCustomer.placeSnapshot(slug, dispatchedAccount, attempted, sealedCard, captchaToken)
          : await api.placeOrderSnapshot(
          slug,
          attempted.snapshot,
          attempted.key,
          sealedCard,
          captchaToken,
        );
        if (result.totalCents <= 0) {
          if(tablePayload||hadPreviousAttempt)throw new ShopError(SHOP_REFUSED,t.errors.notPlaced);
          const rejected = markRejected(
            attempted,
            SHOP_REFUSED,
            "opaque_zero_total",
          );
          writeOrderTransaction(slug, rejected);
          transactionRef.current = rejected;
          setTransaction(rejected);
          setTransactionState("idle");
          throw new ShopError(SHOP_REFUSED, t.errors.notPlaced);
        }
        const confirmed = markConfirmed(attempted, result);
        confirmedOutcome=confirmed;
        // Fecha a janela resposta -> F5 antes de qualquer navegacao/render.
        writeOrderTransaction(slug, confirmed);
        transactionRef.current = confirmed;
        setTransaction(confirmed);
        await completePlacement(result, submittedPayload);
      } catch (caught) {
        // A resposta confirmada já é um recibo: uma falha de apresentação
        // depois dela não pode voltar a classificar o POST nem trocar sua UUID.
        if(confirmedOutcome){transactionRef.current=confirmedOutcome;setTransaction(confirmedOutcome);setTransactionState('unknown');throw caught;}
        if (frozenAccount && caught instanceof ShopError && caught.status === 401 && accountRef.current?.token === dispatchedAccount?.token) expireAccount();
        if(tablePayload||hadPreviousAttempt){
          if(hadPreviousAttempt||tableFailureDisposition(frozen,caught)==='unknown'){
            const unknown=markUnknown(attempted);writeOrderTransaction(slug,unknown);transactionRef.current=unknown;setTransaction(unknown);setTransactionState('unknown');
          }else{
            const rejected=markRejected(attempted,caught instanceof ShopError?caught.status:-1,caught instanceof ShopError?caught.code:'client_error');writeOrderTransaction(slug,rejected);transactionRef.current=rejected;setTransaction(rejected);setTransactionState('idle');
          }
          throw caught;
        }
        // Sem VEREDITO do servidor o desfecho e desconhecido. Um 503 com
        // `code` declarado (ex.: teto de pedidos da loja) e recusa, nao
        // incerteza: nada nasceu, e a chave pode ser reutilizada.
        if (
          caught instanceof ShopError &&
          !hasServerVerdict(caught) &&
          (caught.status === 0 ||
            caught.status >= 500 ||
            caught.kind === "malformed" ||
            caught.kind === "unavailable")
        ) {
          const unknown = markUnknown(attempted);
          writeOrderTransaction(slug, unknown);
          transactionRef.current = unknown;
          setTransaction(unknown);
          setTransactionState("unknown");
        } else if (!(
          caught instanceof ShopError && caught.status === SHOP_REFUSED
        )) {
          const rejected = markRejected(
            attempted,
            caught instanceof ShopError ? caught.status : -1,
            caught instanceof ShopError ? caught.code : "client_error",
          );
          writeOrderTransaction(slug, rejected);
          transactionRef.current = rejected;
          setTransaction(rejected);
          setTransactionState("idle");
        }
        throw caught;
      }
    },
    [slug, completePlacement, requestCaptcha, expireAccount],
  );
  // [freeze:sendFrozen:end]

  // [freeze:recoverOrder:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs
  const recoverOrder = useCallback(async () => {
    if (!slug) return;
    await withOrderSubmissionLock(slug, async () => {
      const saved = readOrderTransaction(slug) ?? transactionRef.current;
      if (!saved) return setTransactionState("idle");
      let tablePayload:TableOrderSnapshot|null=null;
      if(isReplayOrderTransaction(saved)){try{tablePayload=tableSnapshotOf(saved.snapshot,saved.id);}catch{setTableSelected(true);setTransactionState('unknown');setTableError(ta.table.unavailable);return;}}
      if (!(await verifyOrderTransaction(saved))) {
        if(tablePayload){setTableSelected(true);setTransactionState('unknown');setTableError(ta.table.unavailable);return;}
        forgetOrderTransaction(slug);
        transactionRef.current = null;
        setTransaction(null);
        setTransactionState("idle");
        throw new ShopError(SHOP_REFUSED, t.errors.notPlaced);
      }
      if (saved.outcome.state === "confirmed") {
        setTransactionState("recovering");
        await completePlacement(saved.outcome.result as PlaceOrderResult);
      } else if (isReplayOrderTransaction(saved)) {
        setTransactionState("recovering");
        if(tablePayload){
          setTableSelected(true);setTableError(null);
          try{
            const {inspectTableReceipt}=await import('./state/table-lifecycle');
            const presence=await inspectTableReceipt(slug,saved,liveTableReceiptToken(tableProofRef.current),undefined,accountRef.current);setTablePresence(presence);
            if(presence.state==='COMPLETED'){
              const confirmed=markConfirmed(saved,presence.receipt);writeOrderTransaction(slug,confirmed);transactionRef.current=confirmed;setTransaction(confirmed);
              await completePlacement(presence.receipt);
            }else{setTransactionState('unknown');setTableError(presence.state==='IN_PROGRESS'?ta.table.waiting:ta.table.absent);}
          }catch{setTransactionState('unknown');setTableError(liveTableReceiptToken(tableProofRef.current)?ta.table.unavailable:ta.table.proofRequired);}
          return;
        }
        try {
          await sendFrozen(saved);
        } catch {
          // `sendFrozen` classificou e persistiu o desfecho.
        }
      } else {
        setTransactionState("idle");
      }
    });
  }, [slug, completePlacement, sendFrozen]);
  // [freeze:recoverOrder:end]
  const retryTableOrder=useCallback(async()=>{
    if(!slug)return;
    setTableError(null);
    await withOrderSubmissionLock(slug,async()=>{
      const saved=readOrderTransaction(slug)??transactionRef.current;
      if(!saved||!isReplayOrderTransaction(saved))return;
      const payload=tableSnapshotOf(saved.snapshot,saved.id);
      if(!payload||!(await verifyOrderTransaction(saved)))throw new ShopError(SHOP_REFUSED,t.errors.notPlaced);
      transactionRef.current=saved;setTransaction(saved);setTableSelected(true);setTransactionState('recovering');
      try{
        const token=liveTableTabToken(tableProofRef.current);
        if(!token)throw new ShopError(SHOP_REFUSED,ta.table.proofRequired);
        const fresh=await api.store(slug);setStore(fresh);
        if(!fresh.capabilities.table||!fresh.fulfillment.table)throw new ShopError(SHOP_REFUSED,ta.table.disabled);
        const {resolveTableContext}=await import('./state/table-lifecycle');
        const resolved=await resolveTableContext(slug,token,payload.tableContextRef);
        if(!resolved.proof)throw new ShopError(SHOP_REFUSED,ta.table.changed);
        if(tablePresence?.state==='IN_PROGRESS')throw new ShopError(SHOP_REFUSED,ta.table.waiting);
        setTablePresence(null);setTransactionState('sending');
        await sendFrozen(saved,null,resolved.proof,fresh.captcha??null);
      }catch(caught){setTransactionState((transactionRef.current as PublicOrderTransaction|null)?.outcome.state==='rejected'?'idle':'unknown');setTableError(caught instanceof ShopError&&caught.status===SHOP_REFUSED?caught.message:ta.table.unavailable);}
    });
  },[slug,sendFrozen,tablePresence]);

  useEffect(() => {
    /*
     * INVARIANTE DE DINHEIRO — intocada pela Onda 5.
     *
     * Transacao NAO-resolvida (prepared/unknown) continua sequestrando o boot
     * para a recuperacao do checkout: os mesmos bytes, a mesma UUID, nenhuma
     * edicao ate uma resposta autoritativa.
     *
     * O que mudou de DESTINO foi so o CONFIRMADO: `readOrderTransaction`
     * devolve apenas o comando ativo, entao tombstone confirmado nunca chega a
     * este efeito. Em vez de a tela done sequestrar `/pedir/:slug`, o cardapio
     * abre liberado com a faixa persistente por pedido em andamento
     * (`ActiveOrderStrips`) — e `/p/:token` segue reidratando sozinho.
     */
    const saved = transactionRef.current;
    if (
      !slug ||
      !saved ||
      (saved.outcome.state !== "prepared" && saved.outcome.state !== "unknown")
    ) {
      return;
    }
    goTo("checkout", { replace: true });
    void recoverOrder();
    // Executa uma vez no boot; a rotina muda o proprio envelope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // [freeze:submit:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs
  const submit = useCallback(
    async (form: {
      fiscalRecipientTaxId?: string;
      name: string;
      phone: string;
      note: string;
      trap: string;
      /** ISO com fuso, ja resolvido pelo relogio da loja. `null` = para agora. */
      scheduledFor: string | null;
      /** Versao do aviso aceita no checkout. `null` = nenhum aviso aceito. */
      privacyNoticeVersion: string | null;
      privacyNoticePresentedVersion?: string | null;
      payment: {
        intent: PaymentIntent;
        tenderedCents: number | null;
        note: string;
        /** Token emitido no navegador. Nao ha PAN em lugar nenhum daqui. */
        card?: SealedCard | null;
      };
    }, tableProof?:TableProof) => {
      if (!slug) return;
      if (accountLoading || accountRestoreIssue) throw new ShopError(SHOP_REFUSED, 'Confirme sua conta ou escolha continuar como visitante antes de enviar o pedido.');
      const submittingAccount = accountRef.current;
      const wantsTable=tableProof!==undefined;
      await withOrderSubmissionLock(slug, async () => {
        /*
         * Comando NAO-resolvido deixado por outra aba ou por um F5 no meio do
         * envio: replay dos MESMOS bytes, nunca uma segunda UUID. Tombstone
         * CONFIRMADO nao entra mais aqui (Onda 5): pedido confirmado nao
         * bloqueia pedido novo — a sacola nova e permitida por construcao, e o
         * lock desta funcao vale por ENVIO, nao por pedido ativo.
         */
        const stored = readOrderTransaction(slug);
        if (stored) {
          transactionRef.current = stored;
          setTransaction(stored);
          setTransactionState("recovering");
          if(tableSnapshotOf(stored.snapshot,stored.id)){setTableSelected(true);setTransactionState('unknown');goTo('checkout',{replace:true});throw new ShopError(SHOP_REFUSED,ta.table.waiting);}
          await sendFrozen(stored);
          return;
        }

        const [freshStore, freshMenu, freshStatus] = await Promise.all([
          api.store(slug),
          api.menu(slug),
          api.status(slug),
        ]);
        const observed = observeAvailability(freshStatus, performance.now());
        setStore(freshStore);
        setCategories(freshMenu.categories);
        setAvailability(observed);
        // New commands require the account; unresolved journals above replay their original bytes.
        if (freshStore.requireCustomerAccountBeforePayment === true && !submittingAccount) throw new ShopError(401, 'Entre na sua conta para continuar ao pagamento.', null, 'auth', 'CUSTOMER_SESSION_REQUIRED');
        let tableExecutionProof:TableProof|null=null;
        let orderQuote=quote;
        if(wantsTable){
          if(!freshStore.capabilities.table||!freshStore.fulfillment.table||form.scheduledFor!==null)throw new ShopError(SHOP_REFUSED,ta.table.disabled);
          const token=liveTableTabToken(tableProofRef.current);
          if(!token||token!==tableProof.token)throw new ShopError(SHOP_REFUSED,ta.table.proofRequired);
          const {resolveTableContext}=await import('./state/table-lifecycle');
          const resolved=await resolveTableContext(slug,token,tableProof.contextRef);
          if(!resolved.proof)throw new ShopError(SHOP_REFUSED,resolved.table.sessionOpen?ta.table.reopened:ta.table.closed);
          tableExecutionProof=resolved.proof;
          const {apiOrderContext}=await import('./api-order-context');
          orderQuote=await apiOrderContext.quoteTable(slug,{subtotalCents:cart.subtotalCents,items:quoteItems},undefined,accountRef.current);
          if(!orderQuote.totals||orderQuote.totals.subtotalCents!==cart.subtotalCents||orderQuote.totals.feeCents!==0||orderQuote.totals.discountCents!==0||orderQuote.coupon?.applied===true)throw new ShopError(SHOP_REFUSED,t.coupon.refreshHint);
          setQuote(orderQuote);
        }
        const scheduleProblem = submittedScheduleProblem(form.scheduledFor, freshStatus.serverNow, freshStore.schedule);
        if (scheduleProblem) {
          throw new ShopError(400, scheduleProblemMessage(scheduleProblem, freshStore.schedule), null,
            "validation", "PUBLIC_ORDER_SCHEDULE_REFUSED");
        }
        if (!allowsOrderAtAvailability(observed.state,
          form.scheduledFor !== null && canScheduleFromClosedStore(observed))) {
          throw new ShopError(409, t.errors.storeUnavailable);
        }

        const capabilityState = reconcilePublicCapabilities({
          store: freshStore,
          fulfillment,
          couponCode,
          quoteCouponApplied: quote?.coupon?.applied,
          quotePrecisionSource: quote?.precision.source,
          hasPin: Boolean(addressForm?.pin),
          hasGps: Boolean(addressForm?.gps),
        });
        if (!freshStore.capabilities.coupon) setCouponCode("");
        if (!freshStore.capabilities.addressMap && addressForm) {
          setAddressForm({ ...addressForm, pin: null, gps: null });
        }
        if (!wantsTable&&(capabilityState.couponRevoked || capabilityState.mapRevoked)) {
          // O snapshot que assinou token/cupom perdeu autoridade enquanto o
          // cliente preenchia o checkout. Preserve sacola e dados de contato,
          // descarte apenas o envelope revogado e exija nova confirmacao.
          setQuote(null);
          throw new ShopError(409, t.errors.fulfillmentUnavailable);
        }

        if (!wantsTable && form.fiscalRecipientTaxId && !freshStore.capabilities.fiscalReceipt) {
          throw new ShopError(409, fiscalFormUpdated);
        }
        const available = new Map(
          freshMenu.categories
            .flatMap((category) => category.items)
            .filter((item) => item.available)
            .map((item) => [item.id, item] as const),
        );
        const reconciled = reconcileLines(cart.lines, available);
        if (reconciled.changes.length > 0) {
          cart.reconcile(available);
          setChanges(reconciled.changes);
          throw new ShopError(400, t.cart.changedTitle);
        }
        if (
          !minimumOrderState(cart.subtotalCents, freshStore.minOrderCents)
            .reached ||
          maximumOrderState(
            cart.subtotalCents,
            cart.count,
            freshStore.maxOrderCents,
            freshStore.maxItems,
          ).blocked
        ) {
          throw new ShopError(400, t.errors.itemGone);
        }
        if (!wantsTable&&(
          (fulfillment === "PICKUP" && !freshStore.fulfillment.pickup) ||
          (fulfillment === "DELIVERY" && !freshStore.fulfillment.delivery) ||
          (fulfillment === "DELIVERY" && !quote?.quoteToken) ||
          (Boolean(couponCode) && !quote?.quoteToken)
        )) {
          throw new ShopError(409, t.errors.fulfillmentUnavailable);
        }
        if (!wantsTable&&couponNeedsRefresh(quote, cart.subtotalCents)) {
          throw new ShopError(422, t.coupon.refreshHint, null,
            "validation", "PUBLIC_COUPON_UNAVAILABLE");
        }
        /*
         * O CUPOM ESCOLHIDO TEM DE ESTAR NO TOKEN QUE VAI SAIR (02/10/2026).
         *
         * O envio obedece so ao cupom de dentro do token, e em 01/10 o token da
         * cotacao refeita no login saiu sem o codigo: o pedido nasceu pelo
         * preco cheio, calado. Escolhido e ainda nao conferido (a cotacao da
         * tela perguntou por outro codigo, ou por nenhum) ou recusado: o
         * comando NAO nasce, e o checkout mostra a saida ao lado do cupom —
         * conferir de novo, ou tirar o cupom e pedir pelo total que a tela
         * mostra. Antes do journal: nada a recuperar, nada cobrado.
         */
        const couponCheck = wantsTable ? null : couponSelectionState(couponCode, quote);
        if (couponCheck?.kind === "pending" || couponCheck?.kind === "refused") {
          const unsettled = new ShopError(422,
            couponCheck.kind === "refused" ? ta.coupon.refused(couponCheck.code, couponRefusalText(couponCheck.reason)) : ta.coupon.pending,
            null, "validation", "PUBLIC_COUPON_UNAVAILABLE");
          unsettled.couponReason = couponCheck.kind === "refused" ? couponCheck.reason : "QUOTE_STALE";
          throw unsettled;
        }
        const totals = checkoutTotals({
          subtotalCents: cart.subtotalCents,
          feeCents:
            !wantsTable&&fulfillment === "DELIVERY" ? (quote?.delivery.feeCents ?? 0) : 0,
          quote:orderQuote,
          items: quoteItems,
        });
        if (totals.totalCents > MAX_PUBLIC_ORDER_CENTS) {
          throw new ShopError(400, t.errors.maximumOrder);
        }
        /*
         * A CONFERENCIA FINAL USA A LOJA RECEM-LIDA, e por isso ela pega o
         * vale-refeicao que a filial desligou enquanto o cliente escolhia: a
         * forma some da lista permitida e o envio para aqui, com uma frase, em
         * vez de virar um 400 do servidor depois do formulario inteiro.
         */
        const policy = paymentPolicy(
          freshStore.onlinePayment,
          freshStore.onDeliveryPayment,
          totals.totalCents,
        );
        if (
          wantsTable?!tableIntentsFor(policy).some(intent=>intent===form.payment.intent):!paymentCardsFor(policy, fulfillment === "PICKUP").some(
            (option) => option.intent === form.payment.intent,
          )
        ) {
          throw new ShopError(400, t.errors.paymentUnavailable);
        }
        const tendered = form.payment.tenderedCents;
        if (form.payment.intent === "CASH_ON_DELIVERY") {
          if (
            tendered !== null &&
            (!Number.isSafeInteger(tendered) ||
              tendered < totals.totalCents ||
              tendered > MAX_MONEY_INPUT_CENTS ||
              tendered - totals.totalCents > changeLimitFor(freshStore, wantsTable?'PICKUP':fulfillment))
          ) {
            throw new ShopError(400, t.payment.changeInvalid);
          }
        } else if (tendered !== null) {
          throw new ShopError(400, t.payment.changeInvalid);
        }

        /*
         * O CARTAO E A FORMA TEM DE CONCORDAR — nos dois sentidos.
         *
         * Cartao online sem token significaria pedido nascido sem pagamento
         * nenhum: a loja separaria a comida, o entregador sairia, e o dinheiro
         * nao existiria em lugar nenhum. E token viajando com QUALQUER outra
         * forma seria uma cobranca de cartao em cima de quem escolheu pagar em
         * dinheiro na porta.
         *
         * As duas travas ficam AQUI, e nao so na tela: este handler tambem e
         * alcancado por Enter e por chamada programatica, e o `disabled` de um
         * botao nunca pode ser a unica guarda de dinheiro.
         */
        const sealedCard = form.payment.card ?? null;
        if (
          (form.payment.intent === 'CARD_ONLINE') !==
          (sealedCard !== null)
        ) {
          throw new ShopError(400, t.errors.paymentUnavailable);
        }

        if(wantsTable&&(!tableExecutionProof||!isTableIntent(form.payment.intent)))throw new ShopError(SHOP_REFUSED,ta.table.proofRequired);
        const frozen = wantsTable
          ? await import('./state/table-order').then(({prepareTableOrder})=>prepareTableOrder({
            customerName:form.name,customerPhone:form.phone,note:form.note||undefined,
            customerContextRef:submittingAccount?.customerContextRef,
            paymentIntent:form.payment.intent as import('./state/table-order').TableIntent,cashTenderedCents:form.payment.tenderedCents,paymentIntentNote:form.payment.note||undefined,
            website:form.trap||undefined,privacyNoticeVersion:form.privacyNoticeVersion??undefined,privacyNoticePresentedVersion:form.privacyNoticePresentedVersion??undefined,
            elapsedMs:Math.max(0,Math.round(performance.now()-openedAt.current)),
            items:cart.lines.map(line=>({productId:line.productId,quantity:line.quantity,note:line.note??undefined,modifiers:line.modifiers?.length?[...line.modifiers].sort((a,b)=>a.modifierId.localeCompare(b.modifierId)):undefined})),
          },tableExecutionProof!.contextRef,newClientRequestId()))
          : await createOrderTransaction(
          (clientRequestId) =>
            ({
              clientRequestId,
              ...(submittingAccount ? { orderProtocol: 'v5' as const, customerContextRef: submittingAccount.customerContextRef } : {}),
              customerName: form.name,
              customerPhone: form.phone,
              fiscalRecipientTaxId: freshStore.capabilities.fiscalReceipt
                ? form.fiscalRecipientTaxId : undefined,
              note: form.note || undefined,
              fulfillment,
              quoteToken: quote?.quoteToken ?? undefined,
              // O CUPOM QUE A TELA MOSTROU APLICADO (02/10/2026): o servidor
              // confere que o token acima o carrega e recusa com QUOTE_STALE
              // antes de qualquer escrita se nao carregar. So quando a API
              // anuncia que entende o campo (`couponConfirmation`): contra uma
              // API anterior, com `forbidNonWhitelisted`, ele seria 400 em
              // todo pedido com cupom. `undefined` some do JSON canonico, e o
              // pedido sem cupom congela o mesmo corpo de sempre.
              confirmedCouponCode: freshStore.capabilities.couponConfirmation === true && couponCheck?.kind === "applied"
                ? quote?.coupon?.code ?? undefined : undefined,
              paymentIntent: form.payment.intent,
              cashTenderedCents: form.payment.tenderedCents,
              paymentIntentNote: form.payment.note || undefined,
              website: form.trap || undefined,
              // `undefined` some do JSON canonico (ver `canonicalJson`): o
              // pedido para agora congela o MESMO corpo de sempre, byte a
              // byte, e a impressao digital de idempotencia nao muda por causa
              // de um campo que ninguem escolheu.
              scheduledFor: form.scheduledFor ?? undefined,
              // Mesma disciplina do `scheduledFor` logo acima: `undefined`
              // some do JSON canonico, entao o pedido de um bundle sem aviso
              // congela o MESMO corpo de sempre e a impressao digital de
              // idempotencia nao muda por causa de um campo ausente.
              privacyNoticeVersion: form.privacyNoticeVersion ?? undefined,
              privacyNoticePresentedVersion: form.privacyNoticePresentedVersion ?? undefined,
              // Monotonic e congelado: o retry nunca recalcula elapsedMs.
              elapsedMs: Math.max(
                0,
                Math.round(performance.now() - openedAt.current),
              ),
              items: cart.lines.map((line) => ({
                productId: line.productId,
                quantity: line.quantity,
                note: line.note ?? undefined,
                modifiers: line.modifiers?.length
                  ? [...line.modifiers].sort((a, b) =>
                      a.modifierId.localeCompare(b.modifierId),
                    )
                  : undefined,
              })),
            }) satisfies PlaceOrderPayload,
          { id: newClientRequestId() },
        );
        if (accountRef.current?.customerContextRef !== submittingAccount?.customerContextRef) throw new ShopError(SHOP_REFUSED, 'Sua conta mudou. Confira o pedido e envie novamente.');
        // Persistido antes do primeiro byte de rede.
        if (!writeOrderTransaction(slug, frozen)) {
          // Sem uma copia duravel, F5/timeout nao tem como reenviar os mesmos
          // bytes. O comando nao cruza a rede nesse estado.
          throw new ShopError(SHOP_REFUSED, t.errors.storageRequired);
        }
        transactionRef.current = frozen;
        setTransaction(frozen);
        setTransactionState("sending");
        await sendFrozen(frozen, sealedCard,tableExecutionProof??undefined,freshStore.captcha??null);
      });
    },
    [
      slug,
      cart,
      fulfillment,
      quote,
      couponCode,
      addressForm,
      sendFrozen,
      goTo,
      accountLoading,
      accountRestoreIssue,
    ],
  );
  // [freeze:submit:end]

  const minimum = minimumOrderState(
    cart.subtotalCents,
    store?.minOrderCents ?? 0,
  );
  // Os tetos que o servidor aplica no envio, medidos aqui: o bloqueio nasce na
  // sacola, e nao depois de o cliente ter digitado tudo.
  const maximum = maximumOrderState(
    cart.subtotalCents,
    cart.count,
    store?.maxOrderCents,
    store?.maxItems,
  );
  const tableTotal=quote?.totals?.totalCents??cart.subtotalCents;
  const tablePolicy=paymentPolicy(store?.onlinePayment,store?.onDeliveryPayment,tableTotal);
  const tableMethods=tableIntentsFor(tablePolicy);
  const tableIntent=isTableIntent(checkoutDraft.intent)&&tableMethods.includes(checkoutDraft.intent)?checkoutDraft.intent:tableMethods[0]??null;
  const tableContact={name:customer.name,phone:account?(account.phone?.replace(/^\+55/, '')??''):customer.phone};
  const tableCashError=store&&tableIntent==='CASH_ON_DELIVERY'?validateChange({needsChange:checkoutDraft.needsChange,tendered:checkoutDraft.tendered,totalCents:tableTotal,maxChangeCents:changeLimitFor(store,'PICKUP'),currency:store.currency,locale:store.locale}):null;
  const tableBlock=submitBlock({availability:availability.state,hasStore:store!==null,itemCount:cart.count,minimumReached:minimum.reached,maximumBlocked:maximum.blocked,fulfillment:'PICKUP',storeFulfillment:{pickup:store?.capabilities.table===true&&store.fulfillment.table===true,delivery:false},addressReady:true,phoneValid:isValidPhone(tableContact.phone),nameValid:account!==null||tableContact.name.trim().length>=2,changeError:tableCashError,privacyAccepted:tablePrivacy});
  const submitTable=async()=>{
    setTableError(null);
    if(tableBlock||!tableIntent||!table.contextRef){setTableError(tableBlock?.title??ta.table.unavailable);return;}
    const token=liveTableTabToken(tableProofRef.current);
    if(!token){setTableError(ta.table.proofRequired);return;}
    const parsed=tableIntent==='CASH_ON_DELIVERY'&&checkoutDraft.needsChange===true&&store?parseMoney(checkoutDraft.tendered,store,{minCents:0,maxCents:MAX_MONEY_INPUT_CENTS,allowNegative:false}):null;
    if(parsed&&!parsed.ok){setTableError(t.payment.changeInvalid);return;}
    // A conta ainda restaurando (ou com problema) recusa o envio dentro do
    // `submit` congelado, com uma frase de 80 caracteres que dava 3 linhas no
    // aviso da mesa (regra do dono: no maximo 2). A MESMA condicao, conferida
    // aqui antes, diz a saida em uma frase curta; nada e gravado nem enviado.
    if(accountLoading||accountRestoreIssue){setTableError(ta.table.account);return;}
    setTransactionState('sending');
    try{await submit({name:tableContact.name.trim()||(account?'Cliente da loja':''),phone:brazilPhoneDigits(tableContact.phone),note:checkoutDraft.note.trim(),trap:'',scheduledFor:null,privacyNoticeVersion:null,privacyNoticePresentedVersion:tablePrivacy?PRIVACY_NOTICE_VERSION:undefined,payment:{intent:tableIntent,tenderedCents:parsed?.ok?parsed.cents:null,note:tableIntent==='CARD_ON_DELIVERY'?(checkoutDraft.terminalCardKind==='DEBIT'?ta.table.debit:ta.table.credit):'',card:null}},{token,contextRef:table.contextRef});}
    catch(caught){
      const saved=transactionRef.current;
      if(saved&&isReplayOrderTransaction(saved)&&(saved.outcome.state==='unknown'||saved.outcome.attempts>0))setTransactionState('unknown');else setTransactionState('idle');
      setTableError(caught instanceof ShopError?caught.message:ta.table.unavailable);
    }
  };

  /*
   * A GAVETA DA SACOLA ("bag") SAIU EM 02/10/2026 (achado m19): desde a sacola
   * v5 (`CartScreen`, passo proprio) nada a abria — nenhum `openSheet("bag")`
   * existia e o estado dela nunca virava verdadeiro —, mas o `BagDrawer`, as
   * sugestoes do minimo calculadas para ela e o JSX da camada seguiam viajando
   * na entrada de toda Home. As sugestoes do minimo continuam no painel do
   * desktop e na sacola (`MenuScreen`/`CartScreen`).
   */


  /** Abre o configurador para EDITAR uma linha que já está na sacola. */
  const editLine = (index: number) => {
    if (submissionLocked) return;
    const line = cart.lines[index];
    if (!line || !categories) return;
    const item = categories
      .flatMap((category) => category.items)
      .find((candidate) => candidate.id === line.productId);
    if (!item) return;
    acceptedConfigurationRef.current = false;
    productReturnRef.current = step;
    productOpenerRef.current = null;
    setSheet({
      item,
      editingIndex: index,
      draft: {
        quantity: line.quantity,
        note: line.note ?? "",
        // Reabre com as escolhas marcadas: pedir para o cliente reconfigurar
        // tudo ao editar a quantidade seria punir quem só queria mais um.
        modifiers: line.modifiers ?? [],
      },
    });
    goTo({ step: item.builderKind === "HALF_AND_HALF" ? "builder" : "product", param: item.id });
  };

  const removeLine = (index: number) => {
    if (submissionLocked) return;
    const removed = cart.removeAt(index);
    if (removed) {
      setAnnouncement(t.cart.removed(removed.line.name));
      // Duas configurações do mesmo produto precisam de duas mutações na
      // região estável, mesmo quando o texto anunciado é igual.
      setAnnouncementSequence((sequence) => sequence + 1);
    }
  };

  const enterCheckout = async () => {
    if (!slug || submissionLocked || !canOrder) return;
    // O pre-checkout SEMPRE revalida (ver `shouldRefreshMenu`): e o ultimo
    // instante antes de o cliente digitar nome e telefone.
    if (
      shouldRefreshMenu({
        trigger: "checkout",
        step,
        visibility: document.visibilityState,
        inFlight: false,
      })
    ) {
      try {
        const fresh = await api.menu(slug);
        setCategories(fresh.categories);
        const available = new Map(
          fresh.categories
            .flatMap((category) => category.items)
            .filter((item) => item.available)
            .map((item) => [item.id, item] as const),
        );
        const reconciled = reconcileLines(cart.lines, available);
        if (reconciled.changes.length > 0) {
          cart.reconcile(available);
          setChanges(reconciled.changes);
          return;
        }
      } catch {
        // O submit faz a mesma leitura e falha fechado; a sacola nao se perde.
      }
    }
    goTo("checkout");
  };

  /* A casa do seletor de modalidade muda com o viewport — ver o import. */
  const wideViewport = useMediaQuery("(min-width: 62rem)");
  /*
   * A barra compacta e observada AQUI e o sentinela mora no MenuScreen,
   * DEPOIS da busca do fluxo (veredito 28/08): a barra — que traz a propria
   * lupa — so nasce quando a busca do hero ja saiu da tela. No desktop o
   * sentinela nem monta (a Tela 04 nao tem barra compacta) e `compact` fica
   * false para sempre.
   */
  const { compact, sentinelRef } = useStickyHeader();

  /* O empurrao de assentamento do iOS — ver o modulo. */
  useEffect(() => installViewportSettle(), []);
  const updateCustomer = useCallback(
    (next: { name: string; phone: string }) => {
      setCustomer(next);
      if (!accountRef.current) writeCustomer(next, undefined, rememberCustomer);
    },
    [rememberCustomer],
  );
  const updateDeviceProfile = useCallback((patch: Partial<CustomerMemory>) => {
    if (submissionLockedRef.current) return;
    const next = { ...readCustomer(), ...deviceMemory, ...customer, remembered: rememberCustomer, ...patch };
    setCustomer({ name: next.name, phone: next.phone });
    setDeviceMemory({ address: next.address, addresses: next.addresses });
    setRememberCustomer(next.remembered);
    writeCustomer(next, undefined, next.remembered);
    if (patch.phone !== undefined && patch.phone !== customer.phone) { setAddressForm(null); setQuote(null); }
  }, [customer, deviceMemory, rememberCustomer]);
  const forgetDeviceProfile = useCallback(() => {
    if (submissionLockedRef.current) return;
    forgetCustomer(); forgetOrders();
    setRememberCustomer(false); setCustomer({ name: "", phone: "" });
    setDeviceMemory({ address: null, addresses: [] }); setPastOrders([]);
    setAddressForm(null); setQuote(null); setCouponCode("");
    setNotificationsEnabledState(true); setNotification(null);
    try { localStorage.removeItem(`shop:notifications:v1:${slug}`); } catch { /* storage unavailable */ }
  }, [slug]);
  const resolveTrackedOrder = useCallback((resolvedToken: string) => {
    const saved = transactionRef.current;
    if (
      saved?.outcome.state === "confirmed" &&
      saved.outcome.result.trackingToken === resolvedToken
    ) {
      setTransactionState("idle");
    }
  }, []);

  /**
   * Baixa de um pedido em andamento (Onda 5): o tracking — na faixa do
   * cardapio ou na tela done — disse que ele TERMINOU (entregue, retirado,
   * cancelado) ou que o token nao existe mais. O tombstone sai da lista e a
   * faixa correspondente sai com ele. Nada aqui toca o comando ativo: a
   * maquina de dinheiro nao participa da baixa.
   */
  const settleActiveOrder = useCallback(
    (token: string) => {
      if (!slug) return;
      settleConfirmedOrder(slug, token);
      setActiveOrders(readConfirmedOrders(slug));
    },
    [slug],
  );

  const modal = modalQueue[0] ?? null;
  const closeSheet = useCallback((id?: ShopModal) => {
    const closing = id ?? modal;
    if (closing === "product") { reviewQueueRef.current = []; setSheet(null); }
    if (closing === "info") setInfoOpen(false);
    setModalQueue((queue) => removeModal(queue, closing ?? undefined));
  }, [modal]);
  const dismissWelcome = useCallback(() => {
    welcomeSeen.current = true;
    if (slug && storeStateRef.current?.welcomeCoupon) markWelcomeCouponSeen(slug, storeStateRef.current.welcomeCoupon);
    setModalQueue((queue) => removeModal(queue, "welcome"));
    // O pop-up abre sozinho, entao nao ha botao de origem para a folha
    // devolver o foco: ele caia no `body` e o proximo Tab recomecava do topo
    // do documento. Depois de a folha sair, o foco vai ao titulo da home —
    // so se ninguem mais o pegou (R3, UX m12).
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      document.querySelector<HTMLElement>('[data-step-title="menu"]')?.focus({ preventScroll: true });
    });
  }, [slug]);
  const openSheet = useCallback((id: ShopModal) => {
    if (submissionLockedRef.current) return;
    if (id === "branches") {
      welcomeSeen.current = true;
      if (slug && storeStateRef.current?.welcomeCoupon) markWelcomeCouponSeen(slug, storeStateRef.current.welcomeCoupon);
    }
    if (id === "info") setInfoOpen(true);
    setModalQueue((queue) => enqueueModal(queue, id));
  }, [slug]);
  useEffect(() => {
    setModalQueue((queue) => {
      let next = queue.filter((id) => id === "product" ? sheet !== null : id === "info" ? infoOpen : true);
      if (sheet) next = enqueueModal(next, "product");
      if (infoOpen) next = enqueueModal(next, "info");
      return next;
    });
  }, [sheet, infoOpen]);
  useEffect(() => {
    // `accountLoading`: a conta restaurada chega depois da primeira pintura, e
    // decidir antes dela mostraria o presente a quem ja pediu (R3, UX m6).
    if (!slug || step !== "menu" || accountLoading || !store?.welcomeCoupon || !store.capabilities.coupon || welcomeSeen.current) return;
    if (hasSeenWelcomeCoupon(slug, store.welcomeCoupon)) { welcomeSeen.current = true; return; }
    let cancelled = false;
    const coupon = store.welcomeCoupon;
    // Keep the menu interactive while the optional campaign chunk loads. A
    // conferencia da conta acontece ANTES de a fila ganhar o pop-up: enquanto
    // ela dura nada fica na frente do cardapio nem de outra folha.
    void prefetchWelcomeCoupon()
      .then(ready => ready ? welcomeCouponVerdict(slug, account?.token ?? null, coupon.code) : null)
      .then(verdict => {
        if (cancelled || verdict === null || welcomeSeen.current) return;
        if (verdict === 'show') { setWelcomeGift(true); return; }
        // `used` e definitivo para este cupom neste aparelho; `unknown` (falha
        // ou 2 s sem resposta) so poupa esta visita.
        welcomeSeen.current = true;
        if (verdict === 'used') markWelcomeCouponSeen(slug, coupon);
      });
    return () => { cancelled = true; };
  }, [slug, step, accountLoading, account?.token, store?.welcomeCoupon, store?.capabilities.coupon]);
  useEffect(() => {
    if (step === "product" || step === "builder" || step === "flavor") { setModalQueue((queue) => queue.filter((id) => id === "product")); setInfoOpen(false); return; }
    if (step === "menu") { setSheet(null); return; }
    if (step === "cart") { setModalQueue((queue) => queue.filter((id) => id === "cart-address")); setInfoOpen(false); setSheet(null); return; }
    setModalQueue([]); setInfoOpen(false); setSheet(null);
  }, [step]);
  useEffect(() => {
    if (!slug || !store) return;
    if(!tableToken){setTable({token:null,contextRef:null,label:null,sessionOpen:false,state:tableSelected?'unavailable':'none'});return;}
    if (!store.capabilities.table || !store.fulfillment.table) { setTable({ token: tableToken,contextRef:null,label: null, sessionOpen: false, state: "unavailable" }); return; }
    const controller = new AbortController();
    setTable({ token: tableToken,contextRef:null,label: null, sessionOpen: false, state: "loading" });
    void import("./api-order-context").then(({ apiOrderContext }) => apiOrderContext.resolveTable(slug, tableToken, controller.signal))
      .then((result) => { if (!controller.signal.aborted) setTable({ token: tableToken,contextRef:result.tableContextRef,label: result.tableLabel, sessionOpen: result.sessionOpen, state: "resolved" }); })
      .catch(() => { if (!controller.signal.aborted) setTable({ token: tableToken,contextRef:null,label: null, sessionOpen: false, state: "unavailable" }); });
    return () => controller.abort();
  // `store === null` nas dependencias (03/10/2026, achado da regra das duas
  // linhas): numa filial SEM mesa, `capabilities.table` vai de undefined a
  // undefined quando a loja chega, o efeito nao rodava de novo e o QR lido
  // ficava em "Identificando a mesa…" para sempre, em vez de dizer que a filial
  // nao aceita pedido na mesa.
  }, [slug, store === null, tableToken, store?.capabilities.table, store?.fulfillment.table, tableAttempt,tableSelected]);
  useEffect(()=>{
    if(!slug)return;
    const capture=()=>{
      if(!window.location.hash.startsWith('#mesa='))return;
      const active=transactionRef.current;let protect=false;
      if(active&&isReplayOrderTransaction(active)){try{protect=tableSnapshotOf(active.snapshot,active.id)!==null;}catch{protect=true;}}
      let next:TableTabProof;
      try{next=captureTableTabProof(slug,window.location,window.history,sessionStorage,protect);}catch{next=captureTableTabProof(slug,window.location,window.history,{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},protect);}
      setTableProof(current=>protect?{...current,candidateToken:next.candidateToken,candidateExpiresAt:next.candidateExpiresAt}:next);
      if(!protect&&next.token){setTableSelected(true);setQuote(null);dropCouponForTable();}
    };
    captureTableFragmentRef.current=capture;
    window.addEventListener('hashchange',capture);return()=>{window.removeEventListener('hashchange',capture);if(captureTableFragmentRef.current===capture)captureTableFragmentRef.current=null;};
  },[slug]);
  useEffect(()=>{
    const candidate=tableProof.candidateToken;
    if(!slug||!candidate||!store?.capabilities.table||!store.fulfillment.table)return;
    const controller=new AbortController();
    void Promise.all([import('./api-order-context').then(({apiOrderContext})=>apiOrderContext.resolveTable(slug,candidate,controller.signal)),import('./state/table-lifecycle')]).then(([resolved,{tableCandidateMatches}])=>{
      if(controller.signal.aborted)return;
      const active=transactionRef.current;
      if(active&&isReplayOrderTransaction(active)&&!tableCandidateMatches(active,resolved)){setTableError(ta.table.changed);return;}
      if(!resolved.sessionOpen||!resolved.tableContextRef){setTableError(ta.table.unavailable);return;}
      let adopted:TableTabProof;
      try{adopted=adoptTableTabCandidate(slug,candidate,{pathname:window.location.pathname,search:window.location.search},window.history,sessionStorage);}catch{adopted=adoptTableTabCandidate(slug,candidate,{pathname:window.location.pathname,search:window.location.search},window.history,{getItem:()=>null,setItem:()=>{},removeItem:()=>{}});}
      setTableProof(adopted);setTableSelected(true);setTableError(null);
    }).catch(()=>{if(!controller.signal.aborted)setTableError(ta.table.unavailable);});
    return()=>controller.abort();
  },[slug,tableProof.candidateToken,store?.capabilities.table,store?.fulfillment.table,tableAttempt]);
  /*
   * "REPETIR O MESMO PEDIDO" NA MESA — decidido pelo modulo da mesa, que chega
   * sob demanda (02/10/2026). So existe com a mesa escolhida e um comando de
   * mesa sem desfecho; ate o modulo responder, a tela oferece so "Conferir".
   */
  const [tableCanRetry,setTableCanRetry]=useState(false);
  useEffect(()=>{
    if(!tableSelected||transaction===null||!isReplayOrderTransaction(transaction)){setTableCanRetry(false);return;}
    let live=true;
    const replay=transaction;
    void import('./state/table-lifecycle').then(({canRetryTableOrder})=>{
      if(live)setTableCanRetry(canRetryTableOrder(replay,{tableLabel:table.label??ta.table.mode,sessionOpen:table.sessionOpen,tableContextRef:table.contextRef},tableToken,tablePresence));
    }).catch(()=>{if(live)setTableCanRetry(false);});
    return()=>{live=false;};
  },[tableSelected,transaction,table.label,table.sessionOpen,table.contextRef,tableToken,tablePresence]);
  useEffect(() => {
    if (!slug) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem("shop:switched-from:v1") ?? "null");
      sessionStorage.removeItem("shop:switched-from:v1");
      if (saved && saved.to === slug && typeof saved.label === "string" && saved.label.length <= 120 && saved.expiresAt > Date.now() && saved.expiresAt <= Date.now() + 60000)
        showToast("ok", ta.branches.switched(saved.label));
    } catch { /* private mode or old handoff */ }
  }, [slug]);
  const dismissNotification = useCallback(() => setNotification(null), []);
  const notify = useCallback((title: string, text: string) => { if (notificationsEnabled) setNotification({ id: ++notificationSeq.current, title, text }); }, [notificationsEnabled]);
  /*
   * ESCOLHER UM CUPOM SEM COTAR AGORA (pop-up de boas-vindas, banner, lista
   * com a sacola vazia, recompensa do Clube). A cotacao cai e a proxima — a da
   * sacola, do checkout ou do endereco — sai com o codigo; uma resposta ainda no
   * ar, pedida com o codigo anterior, perde a vez (nova tentativa).
   */
  const setShellCoupon = useCallback((code: string) => { if(tableSelected&&code)return; couponAttempt.current += 1; setCouponCode(normalizeCouponCode(code)); setQuote(null); }, [tableSelected]);
  /*
   * O CUPOM ESCOLHIDO, DERIVADO DA COTACAO DA TELA (02/10/2026): aplicado,
   * recusado (com o motivo da conta dona) ou ainda conferindo. Nunca estado a
   * parte — o que a tela mostra e o que o token que vai no envio carrega.
   */
  const couponSelection = tableSelected ? { kind: "none" as const } : couponSelectionState(couponCode, quote);
  const couponRefusal = couponRefusalOf(couponSelection);
  // Conferindo: uma cotacao no ar, OU nenhuma cotacao ainda e nenhuma falha
  // registrada para este codigo — a recotacao vai disparar (m9).
  const couponChecking = couponSelection.kind === "pending" &&
    (quotesInFlight > 0 || (quote === null && couponCheckFailed !== couponCode));
  /*
   * A RECUSA E DITA UMA VEZ, na regiao viva da casca — na transicao, e nao a
   * cada recotacao que confirma a mesma recusa (endereco corrigido, item a
   * mais). Vale tambem quando ela chega em segundo plano, como depois do
   * login da conta que ja pediu.
   */
  // M6 (UX da R1): o piso PUBLICO do cupom de boas-vindas tambem fica a mao
  // para a recusa do visitante dizer quanto falta.
  if (store?.welcomeCoupon) couponFloors.set(store.welcomeCoupon.code, store.welcomeCoupon.minSubtotalCents);
  const refusalKey = couponRefusal ? `${couponRefusal.code}|${couponRefusal.reason ?? ""}` : couponSelection.kind === "applied" ? couponSelection.code : "";
  const announcedRefusal = useRef("");
  useEffect(() => {
    if (refusalKey && refusalKey !== announcedRefusal.current && couponRefusal) {
      setAnnouncement(ta.coupon.refused(couponRefusal.code, couponRefusalText(couponRefusal.reason, couponRefusal.missingCents && store ? money(couponRefusal.missingCents, store) : null)));
      setAnnouncementSequence((sequence) => sequence + 1);
    } else if (couponSelection.kind === "applied" && announcedRefusal.current.startsWith(`${refusalKey}|`) && quote?.coupon && store) {
      // m9 (UX da R1): a recusa virou aplicado (mais um item cobriu o piso).
      // A regiao viva diz isso — antes continuava repetindo "nao aplicado".
      setAnnouncement(ta.coupon.applied(refusalKey, money(quote.coupon.discountCents, store)));
      setAnnouncementSequence((sequence) => sequence + 1);
    }
    announcedRefusal.current = refusalKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusalKey]);
  // m13 (UX da R1): no acompanhamento, a frase velha da sacola ("... adicionado
  // ao pedido") nao volta a ser lida quando a casca troca de tela.
  useEffect(() => { if (step === "done") setAnnouncement(""); }, [step]);
  const shellTotals = checkoutTotals({ items: quoteItems, subtotalCents: cart.subtotalCents, feeCents: !tableSelected&&fulfillment === "DELIVERY" ? quote?.delivery.feeCents ?? 0 : 0, quote });
  const deliveryAddresses: SavedAddress[] = account ? account.addresses.map(address => ({ ...address, complement: '', reference: '' })) : deviceMemory.addresses ?? [];
  const useDeliveryAddress = async (address: SavedAddress) => {
    if (submissionLockedRef.current || !store?.fulfillment.delivery || !slug) return;
    const proof = accountRef.current;
    try {
      const selected = proof ? await apiCustomer.address(slug, proof.token, address.id) : address;
      if (submissionLockedRef.current || accountRef.current?.token !== proof?.token) return;
      setTableSelected(false); setAddressForm({ ...EMPTY_ADDRESS_FORM, ...selected, postalCode: selected.postalCode.replace(/\D/g, ''), complement: selected.complement ?? '', reference: selected.reference ?? '', withoutNumber: selected.number === 'S/N' });
      setQuote(null); setFulfillment('DELIVERY'); goTo('address');
    } catch { if (accountRef.current?.token === proof?.token) showToast('bad', ta.session.addressOpenFailed); }
  };
  const savedCustomer = readCustomer();
  const catalogVisible = step === "menu" || (step === "address" && addressReturnStep.current === "menu") || (step === "product" && (wideViewport || store?.variants?.product !== "PAGE"));
  const upsell = useMemo(() => {
    const curated = store?.upsellProductIds ?? [];
    if (!curated.length) return [];
    const items = categories?.flatMap((category) => category.items) ?? [];
    return curated.flatMap((id) => cart.lines.some((line) => line.productId === id) ? [] : items.filter((item) => item.id === id && item.available)).slice(0, 4);
  }, [categories, store?.upsellProductIds, cart.lines]);
  const shell: ShopShell = {
    store, categories, availability, capabilities: store?.capabilities ?? null, canOrder,
    fulfillment, changeFulfillment, table:{...table,selected:tableSelected},selectTable, retryTable: () => setTableAttempt((attempt) => attempt + 1), cart,
    addConfigured: (item, draft, editingIndex) => {
      const current = categories?.flatMap((category) => category.items).find((candidate) => candidate.id === item.id);
      if (submissionLocked || !canOrder || !current?.available) return false;
      if (!Number.isSafeInteger(draft.quantity) || draft.quantity < 1 || draft.quantity > 20 || draft.note.length > 280 || (editingIndex !== undefined && (!Number.isSafeInteger(editingIndex) || !cart.lines[editingIndex] || cart.lines[editingIndex].productId !== current.id))) return false;
      const optionIds = new Set(current.modifierGroups.flatMap((group) => group.options.filter((option) => option.available).map((option) => option.id)));
      if (new Set(draft.modifiers.map((choice) => choice.modifierId)).size !== draft.modifiers.length || !draft.modifiers.every((choice) => optionIds.has(choice.modifierId) && Number.isSafeInteger(choice.quantity) && choice.quantity >= 1 && choice.quantity <= 10)) return false;
      const selection = fromChoices(draft.modifiers);
      if (!allSatisfied(groupStates(current, selection))) return false;
      const unitCents = configuredUnitCents(current, selection);
      const line = { productId: current.id, name: current.name, priceCents: unitCents, modifiers: draft.modifiers, modifierSummary: summarize(current, selection) || null, note: draft.note || null };
      const projected = editingIndex === undefined ? addCartLine(cart.lines, line, draft.quantity) : cart.lines.map((entry, index) => index === editingIndex ? { ...line, quantity: draft.quantity } : entry);
      if (maximumOrderState(cartSubtotalCents(projected), projected.reduce((sum, entry) => sum + entry.quantity, 0), store?.maxOrderCents, store?.maxItems).blocked) { showToast("bad", t.errors.maximumOrder); return false; }
      if (editingIndex === undefined) cart.add(line, draft.quantity); else cart.replace(editingIndex, line, draft.quantity);
      acceptedConfigurationRef.current = true;
      setAnnouncement(editingIndex === undefined && store ? t.item.added(current.name, money(cartSubtotalCents(projected), store)) : current.name);
      return true;
    },
    quickAdd, openProduct: openItem, giftWaiting: welcomeGift && Boolean(store?.welcomeCoupon) && couponCode !== store?.welcomeCoupon?.code,
    openCategory: (id) => { if (!submissionLockedRef.current && categories?.some((category) => category.id === id)) { if (step !== "menu") goTo("menu"); setCategoryRequest((previous) => ({ id, sequence: (previous?.sequence ?? 0) + 1 })); } },
    editLine, removeLine, couponCode, setCouponCode: setShellCoupon, applyCoupon, removeCoupon, couponSelection, couponChecking, couponRefusal, dismissCouponRefusal: () => void removeCoupon(), quote, totals: shellTotals,
    feeLabel: tableSelected?ta.table.mode:fulfillment === "DELIVERY" ? ta.home.deliveryFee : ta.home.pickup,
    pointsPreview: account && store?.capabilities.loyalty && store.loyalty ? Math.floor(Math.max(0, shellTotals.subtotalCents - shellTotals.discountCents) / 100 * store.loyalty.pointsPerReal) : null,
    freeDeliveryRemainingCents: !tableSelected&&fulfillment === "DELIVERY" && store?.delivery?.freeAboveCents != null ? Math.max(0, store.delivery.freeAboveCents - cart.subtotalCents) : null,
    inCart: (productId) => cart.lines.reduce((sum, line) => sum + (line.productId === productId ? line.quantity : 0), 0),
    supportsQuickAdd, upsell,
    customer: { ...savedCustomer, ...deviceMemory, ...customer, addresses: deliveryAddresses, remembered: rememberCustomer }, updateCustomer,
    updateDeviceProfile, forgetDeviceProfile,
    useSavedAddress: address => { void useDeliveryAddress(address); },
    notificationsEnabled, setNotificationsEnabled: (enabled) => { setNotificationsEnabledState(enabled); if (!enabled) setNotification(null); try { localStorage.setItem(`shop:notifications:v1:${slug}`, String(enabled)); } catch { /* storage unavailable */ } },
    account, setAccount, accountLoading,
    logoutAccount: async () => { if (await logoutAccount()) forgetDeviceProfile(); },
    accountRecovery: transactionState === 'unknown' && transaction !== null && isReplayOrderTransaction(transaction) && customerContextOf(transaction.snapshot) !== null,
    route: { step, param: routeParam, token: step === "done" ? trackToken ?? undefined : undefined }, goTo: (route, options) => goTo(route, options),
    back: () => { if (!submissionLockedRef.current) { if (window.history.state?.shopDepth > 0) window.history.back(); else goTo("menu", { replace: true }); } },
    pushHistoryState: (state) => { if (!submissionLockedRef.current) { const depth = Number.isInteger(window.history.state?.shopDepth) ? window.history.state.shopDepth : 0; window.history.pushState({ ...window.history.state, ...state, shopDepth: depth + 1 }, "", window.location.pathname + window.location.search); setRatingOpen(state.rate); } },
    enterCheckout, toast: showToast, notify, notification, dismissNotification, modal, openSheet, closeSheet,
    activeOrders, pastOrders, wideViewport, reducedMotion: prefersReducedMotion(), paymentOpen: submissionLocked,
  };

  if (!slug || loadError?.status === 404) {
    return <><Fallback title={t.errors.notFound} body={t.errors.notFoundHint} />{captchaDialog}</>;
  }

  if (loadError) {
    return (
      <><Fallback
        title={t.errors.network}
        body={t.errors.networkHint}
        action={{ label: t.errors.retry, onClick: () => location.reload() }}
      />{captchaDialog}</>
    );
  }

  const trackingToken = trackToken ?? placed?.token ?? null;

  // Quem abre o link com token chega aqui ANTES de o cabecalho da loja voltar
  // da rede. Sem este ramo a tela caia no `else` do render principal e piscava
  // um CHECKOUT DE SACOLA VAZIA por alguns instantes — para quem so queria ver
  // se a comida saiu.
  if (step === "done" && trackingToken && !store) {
    return <Fallback title={t.track.loadingTitle} body={t.track.loadingBody} />;
  }

  // O acompanhamento abre com o que HOUVER: a memoria de quem acabou de enviar,
  // ou so o token de quem reabriu o link. As duas metades sao a mesma tela, e a
  // segunda e a razao de tudo aqui poder ser nulo — ver `DoneScreen`.
  if (step === "done" && store && (placed || trackToken)) {
    const token = trackingToken;
    // Onda 5: "fazer outro pedido" NAO apaga mais o tombstone. O pedido
    // continua em andamento e vira faixa no cardapio; o que se limpa e so a
    // memoria de sessao desta tela. Quem remove o tombstone e o tracking,
    // quando o pedido termina. Enquanto nem o tracking confirmou o token, uma
    // segunda UUID continua proibida — os botoes nem chegam aqui destravados.
    const leaveOrder = () => {
      if (submissionLockedRef.current) return false;
      transactionRef.current = null;
      setTransaction(null);
      setTransactionState("idle");
      setPlaced(null);
      setTrackToken(null);
      setActiveOrders(readConfirmedOrders(slug));
      goTo("menu");
      return true;
    };
    /*
     * O CARTAO RECUSADO (onda R4): "Pedir de novo" e um pedido NOVO — chave,
     * ticket e cobranca novos, pelo mesmo envio de sempre — com os itens deste
     * (do historico do aparelho) na sacola. Nada do pedido recusado e
     * reaproveitado: ele morreu sem cobranca. O Pix vem pre-escolhido SO
     * quando a filial o recebe (revisao de UX da R4, M2: a saida "com Pix"
     * prometia Pix a loja sem Pix e escondia o caminho do outro cartao); sem
     * os itens guardados aqui, a tela oferece "Fazer outro pedido".
     */
    const refusedOrder = pastOrders.find((order) => order.token === token);
    const pixOnline = (store.onlinePayment?.pix ?? "disabled") !== "disabled" && store.onlinePayment?.unavailable !== true;
    return token ? (
      <ShopShellProvider value={shell}><LazyScreenBoundary
        surface="public-done"
        resetKey={`done:${token}`}
        contactPhone={store.contactPhone}
      >
        <DoneScreen
          slug={slug}
          store={store}
          token={token}
          initialStep={placed ? stepFromOrderStatus(placed.status) : null}
          initialTotalCents={placed?.totalCents ?? null}
          // Modalidade vem do tracking autoritativo. A forma de pagamento da
          // primeira pintura fica só em memória; após F5 a tela não a inventa.
          fulfillment={placed?.fulfillment ?? null}
          paymentLabel={
            placed?.paymentIntent && placed.fulfillment
              ? paymentLabelOf(
                  placed.paymentIntent,
                  placed.fulfillment === "PICKUP",
                )
              : null
          }
          charge={placed?.charge ?? null}
          cardChallenge={placed?.cardChallenge ?? null}
          /*
           * O AGENDAMENTO DESTA SESSAO — que desde 29/08 e a SEMENTE e nao a
           * unica fonte.
           *
           * Ate aqui o comentario daqui dizia que quem reabrisse o link noutro
           * aparelho veria a tela sem a linha, e chamava isso de honesto. Era
           * honesto e era uma perda: o link de acompanhamento existe justamente
           * para circular, e o pedido de amanha as 20:30 ficava sem hora
           * nenhuma para quem o abrisse fora desta aba. O acompanhamento passou
           * a devolver `scheduledFor` (allow-list de onze campos), e a tela
           * sobrescreve esta prop com o que o servidor disser.
           *
           * A prop CONTINUA existindo porque ela chega ANTES: o primeiro poll
           * demora, e quem acabou de agendar precisa ver a hora na primeira
           * pintura, nao quinze segundos depois.
           */
          scheduledFor={placed?.scheduledFor ?? null}
          awaitingOnlinePayment={placed?.paymentIntent === "PIX_ONLINE"}
          /*
           * QUAL pagamento online, e nao SE. `awaitingOnlinePayment` responde
           * "o cliente ainda tem algo a fazer?" — verdadeiro no Pix, onde ele
           * precisa abrir o banco e colar o codigo, e falso no cartao, que
           * termina no envio. Sem esta segunda pergunta o bloco de pagamento
           * dizia "Pagamento por Pix" para quem acabou de pagar no cartao.
           */
          onlineMethod={
            placed?.paymentIntent === "CARD_ONLINE"
              ? "CARD"
              : placed?.paymentIntent === "PIX_ONLINE"
                ? "PIX"
                : null
          }
          newOrderBlocked={submissionLocked}
          onTrackingConfirmed={resolveTrackedOrder}
          onOrderSettled={settleActiveOrder}
          onRate={() => shell.pushHistoryState({ rate: true })}
          onBackFromRate={() => { if (window.history.state?.rate === true && window.history.state.shopDepth > 0) window.history.back(); else { window.history.replaceState({ ...window.history.state, rate: false }, "", window.location.href); setRatingOpen(false); } }}
          // A escolha da tela e `doneViewFor` (funcao pura, com a matriz de
          // estados em state/order-view.test.ts — revisao de engenharia da R3, E9).
          renderView={(view) => { const shown = doneViewFor(view, ratingOpen); return <Suspense fallback={<ScreenLoading />}>{shown === "rate" ? <RateScreen view={view} /> : shown === "pix" ? <PixScreen view={view} /> : <TrackingScreen view={view} celebratePayment={placed?.paymentIntent === "CARD_ONLINE" || placed?.paymentIntent === "PIX_ONLINE"} />}</Suspense>; }}
          // O circulo de voltar do ck-head (Tela 03): devolve ao cardapio SEM
          // mexer no pedido — a faixa de pedido ativo continua apontando de
          // volta para ca.
          onViewMenu={() => goTo("menu")}
          onNewOrder={leaveOrder}
          pixOnline={pixOnline}
          onReorder={refusedOrder ? () => {
            if (!leaveOrder()) return;
            if (pixOnline) setCheckoutDraft((draft) => ({ ...draft, intent: "PIX_ONLINE" }));
            reorderPastOrder(refusedOrder);
          } : null}
        />
      </LazyScreenBoundary></ShopShellProvider>
    ) : null;
  }


  return (
    <ShopShellProvider value={shell}><div
      className={[
        "shop",
        "shop-app",
        online ? "" : "is-offline",
        // O rail de categorias so desce (top 3.25rem) quando a barra
        // compacta esta DE FATO visivel — antes ficava um vao de 52px com
        // conteudo passando por tras (veredito 28/08).
        compact ? "is-condensed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* A faixa offline global (B-01): fixa no topo, por cima de tudo, e a
          classe `is-offline` acima empurra a página e a pilha sticky. */}
      {!online ? <OfflineBanner /> : null}
      {accountRestoreIssue ? <section className="shop-account-recovery" role="status"><strong>{accountRestoreIssue === 'expired' ? ta.session.expired : ta.session.unavailable}</strong><p>{store?.requireCustomerAccountBeforePayment ? ta.session.required : ta.session.optional}</p><div>
        <button type="button" className="shop-action" onClick={() => { if (accountRestoreIssue === 'expired') { setCheckoutLoginPending(step === 'checkout' || step === 'card'); goTo('login'); } else retryAccountRestore(); }}>{accountRestoreIssue === 'expired' ? ta.session.login : ta.session.retry}</button>
        {!store?.requireCustomerAccountBeforePayment ? <button type="button" className="shop-action" disabled={submissionLocked} onClick={continueAsVisitor}>{ta.session.visitor}</button> : null}
      </div></section> : null}
      {/*
        O TOPO SÓ EXISTE NO CARDÁPIO.
        Fechamento e confirmação têm o cabeçalho DELES — com o botão de voltar,
        o título do passo e o nome da loja numa linha. Repetir capa, logo,
        estado e "Sobre" ali custava 532px medidos (66% de um viewport de
        celular) de rolagem antes de a pessoa ver o primeiro campo do pagamento.
      */}
      {catalogVisible ? (
        <>
          <StoreHero
            store={store}
            availability={availability}
            fulfillment={fulfillment}
            skeletonVisible={skeletonVisible}
            onOpenInfo={() => openSheet("info")}
            onOpenBranch={store?.capabilities.branches ? () => openSheet("branches") : undefined}
            distance={store?.location && geoLocation ? distanceKm(store.location, geoLocation) : null}
            onSearch={() => {
              setSearchOpen(true);
              window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
              afterMotion(() => searchRef.current?.focus(), 220);
            }}
            controls={<div className="shop-branch-pill">{store?.capabilities.branches ? <button type="button" aria-haspopup="dialog" onClick={() => openSheet("branches")}><Icon name="pin" /><span>{store.branchLabel ?? store.name}</span><Icon name="chevron-down" /></button> : <span><Icon name="pin" />{homeLocality(store?.addressLabel) ?? store?.branchLabel ?? store?.name ?? ta.home.branch}</span>}</div>}
            side={
              wideViewport ? (
                <FulfillmentPicker
                  value={fulfillment}
                  available={store?.fulfillment ?? null}
                  disabled={!canOrder||submissionLocked}
                  onChange={changeFulfillment}
                  onReselectDelivery={() => goTo("address")}
                  note={!tableSelected && fulfillment === "PICKUP" ? homePickupAddress(store?.addressLabel) ?? undefined : undefined}
                  noteCompact={!tableSelected && fulfillment === "PICKUP"}
                  table={{available:tableOffered,selected:tableSelected,label:table.label,failed:table.state==="unavailable"}}
                  onTable={selectTable}
                />
              ) : null
            }
          />
          {wideViewport && store ? <TabBar desktop /> : null}
          <StoreBar
            store={store}
            availability={availability}
            itemCount={cart.count}
            compact={compact}
            onSearch={() => {
              setSearchOpen(true);
              window.scrollTo({
                top: 0,
                behavior: preferredScrollBehavior(),
              });
              afterMotion(() => searchRef.current?.focus(), 220);
            }}
            onOpenOrder={() => {
              if (!submissionLocked) goTo("cart");
            }}
          />
        </>
      ) : null}

      {/*
        A FAIXA DE PEDIDO ATIVO (Onda 5) — entre a barra compacta e o conteúdo.
        =====================================================================
        Tombstone confirmado deixou de sequestrar o cardápio para a tela done:
        quem volta ao link com pedido pendente vê o cardápio LIBERADO e o
        pedido acompanhável numa faixa persistente (1-2 pedidos = uma faixa
        cada; 3 = agregada abrindo a lista). Tocar leva a /p/:token.

        EM FLUXO, nunca sticky — e é isso que mantém o scroll-spy alinhado: a
        linha de leitura do spy (offset fixo em `activeSectionId`) cobre só a
        PILHA STICKY (barra compacta + rail de categorias), e a faixa não entra
        nela; por estar no fluxo, o `offsetTop` de cada seção já a inclui, e a
        categoria ativa não desalinha com a faixa montada. A lista nasce da
        leitura SÍNCRONA do storage no boot, então a faixa está na primeira
        pintura (zero CLS); a saída é fade (`is-leaving`) antes da baixa.
      */}

      {/* O pedido mudou por causa do cardápio: explica ANTES do checkout. */}
      {changes.length > 0 && step === "menu" && store ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <div className="shop-changed" role="alert">
            <strong>{t.cart.changedTitle}</strong>
            <ul>
              {changes.map((change, index) => (
                <li key={index}>
                  {change.kind === "removed"
                    ? t.cart.changedRemoved(change.name)
                    : change.kind === "invalid"
                      ? t.cart.changedInvalid(change.name)
                      : t.cart.changedRepriced(
                          change.name,
                          money(change.fromCents, store),
                          money(change.toCents, store),
                        )}
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setChanges([])}>
              {t.cart.changedAck}
            </button>
          </div>
        </div>
      ) : null}

      {/*
        D3 — "PEDIR DE NOVO", no cardápio e sem conta.
        ==============================================
        Vive AQUI e não numa rota nova por duas razões. A primeira é de
        produto: o cliente que volta decide o que vai pedir no cardápio, e um
        "meus pedidos" escondido atrás de um menu é um caminho que ele não
        percorre. A segunda é de superfície: nada disto fala com o servidor —
        a lista é do aparelho, e o único jeito de reabrir um pedido é o token
        que ele já tem. Não existe (e não vai existir) busca por telefone: o
        telefone é enumerável e indexado, e o formulário "digite seu telefone"
        seria um dump da agenda de clientes da loja.
      */}

      {/* O que "pedir de novo" NÃO conseguiu trazer. Sumir com um item em
          silêncio é como o cliente confere o total, acha estranho e não tem
          como descobrir o que mudou — a mesma regra da reconciliação da
          sacola, logo acima. */}
      {rebuilt && (step === "menu" || step === "cart") ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <div className="shop-changed" role="status">
            <strong>
              {rebuilt.missing.length > 0 &&
              rebuilt.review.length === 0 &&
              cart.count === 0
                ? t.orders.missingAll
                : t.orders.rebuilt}
            </strong>
            {rebuilt.missing.length > 0 || rebuilt.review.length > 0 ? (
              <ul>
                {rebuilt.missing.length > 0 ? (
                  <li>{t.orders.missing(rebuilt.missing.join(", "))}</li>
                ) : null}
                {/* O que NAO entrou sozinho porque as opcoes mudaram. Sem esta
                    linha, o item em revisao parece ter sumido sem motivo. */}
                {rebuilt.review.length > 0 ? (
                  <li>{t.orders.review(rebuilt.review.join(", "))}</li>
                ) : null}
              </ul>
            ) : null}
            <button type="button" onClick={() => setRebuilt(null)}>
              {t.cart.changedAck}
            </button>
          </div>
        </div>
      ) : null}

      {catalogVisible ? (
        <PublicErrorBoundary
          surface="public-menu"
          resetKey={`menu:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <MenuScreen
            categoryRequest={categoryRequest}
            searchOpen={searchOpen}
            onSearchClose={() => setSearchOpen(false)}
            beforeMode={<HomeContent beforeMode />}
            afterMode={<HomeContent gift={welcomeGift} onGiftTaken={markGiftTaken} />}
            recentOrder={step === "menu" && store && (activeOrders.length > 0 || pastOrders.length > 0) ? <>
              {activeOrders.length > 0 ? <ActiveOrderStrips slug={slug} store={store} orders={activeOrders}
                onOpen={(token) => { setTrackToken(token); goTo("done", { token }); }} onSettled={settleActiveOrder} /> : null}
              {pastOrders.length > 0 ? <RecentOrderStrip order={pastOrders[0]} store={store}
                onTrack={trackPastOrder} onReorder={reorderPastOrder} /> : null}
            </> : null}
            loyaltyTeaser={<LoyaltyTeaser />}
            store={store}
            categories={categories}
            skeletonVisible={skeletonVisible}
            cart={cart}
            availability={availability.state}
            orderingEnabled={orderingEnabled}
            // QUALQUER camada aberta esconde a pill — nao so a da sacola: a
            // captura do dono (28/08) mostra a pill flutuando POR CIMA da
            // gaveta de Informacoes; com o configurador aberto era igual.
            orderOpen={modal !== null || step === "product" || step === "address"}
            fulfillment={fulfillment}
            deliveryAddressLabel={addressForm?.postalCode ? (quote?.address?.street ? `${quote.address.street}, ${addressForm.withoutNumber ? "S/N" : addressForm.number}${store && quote.delivery?.withinRange ? ` · ${quote.delivery.feeCents > 0 ? tv.feeLine(money(quote.delivery.feeCents, store)) : tv.feeFree}` : ""}` : `CEP ${addressForm.postalCode.slice(0, 5)}-${addressForm.postalCode.slice(5)} · ${addressForm.withoutNumber ? "S/N" : addressForm.number}`) : null}
            onFulfillmentChange={changeFulfillment}
            onReselectDelivery={() => { if (!submissionLocked) goTo("address"); }}
            table={{available:tableOffered,selected:tableSelected,label:table.label,failed:table.state==="unavailable"}}
            onTable={selectTable}
            searchRef={searchRef}
            stickySentinelRef={sentinelRef}
            onPick={openItem}
            onOpenFlavor={openFlavor}
            onQuickAdd={quickAdd}
            onOpenOrder={() => goTo("cart")}
            onEditLine={editLine}
            onRemoveLine={removeLine}
            onCheckout={() => void enterCheckout()}
          />
        </PublicErrorBoundary>
      ) : (step === "cart" || (step === "address" && addressReturnStep.current === "cart")) && store ? (
        <LazyScreenBoundary surface="public-cart" resetKey={`cart:${slug}`} contactPhone={store.contactPhone}>
          <CartScreen couponsReady={true} onStepQuantity={(index, delta) => {
            if (submissionLocked || (delta > 0 && !canOrder)) return false;
            const line = cart.lines[index]; if (!line || line.quantity + delta < 1 || line.quantity + delta > 20) return false;
            const projected = cart.lines.map((entry, at) => at === index ? { ...entry, quantity: entry.quantity + delta } : entry);
            if (delta > 0 && maximumOrderState(cartSubtotalCents(projected), projected.reduce((sum, entry) => sum + entry.quantity, 0), store.maxOrderCents, store.maxItems).blocked) { showToast("bad", t.errors.maximumOrder); return false; }
            cart.stepQuantity(index, delta); return true;
          }}
          addressSheetOpen={modal === "cart-address"} onOpenAddressSheet={() => openSheet("cart-address")} onCloseAddressSheet={() => closeSheet("cart-address")}
          onNewAddress={() => { if (submissionLocked) return; closeSheet("cart-address"); setAddressForm(null); setQuote(null); goTo("address"); }}
          addressLabel={addressForm?.postalCode ? `CEP ${addressForm.postalCode.slice(0, 5)}-${addressForm.postalCode.slice(5)} · ${addressForm.withoutNumber ? "S/N" : addressForm.number}` : null} />
        </LazyScreenBoundary>
      ) : step === "product" || step === "builder" || step === "flavor" ? null : step === "orders" && store ? (
        <LazyScreenBoundary surface="public-orders" resetKey={`orders:${slug}`} contactPhone={store.contactPhone}>
          <OrdersScreen account={account} accountLoading={accountLoading} orders={pastOrders} store={store} activeOrders={activeOrders} disabled={submissionLocked}
            onTrack={trackPastOrder} onOpenActive={(token) => goTo("done", { token })}
            onSettled={settleActiveOrder}
            onRate={(order) => { trackPastOrder(order); window.history.replaceState({ ...window.history.state, rate: true }, "", location.href); setRatingOpen(true); }}
            onReorder={reorderPastOrder} onForget={() => { forgetOrders(); setPastOrders([]); }} onBack={() => goTo("menu")} />
        </LazyScreenBoundary>
      ) : step === "coupons" && store ? (
        <LazyScreenBoundary surface="public-coupons" resetKey={`coupons:${slug}`} contactPhone={store.contactPhone}>
          <CouponsScreen />
        </LazyScreenBoundary>
      ) : (step === "account" || step === "login" || (step === "address" && addressReturnStep.current === "account")) && store ? (
        <LazyScreenBoundary surface={`public-${step}`} resetKey={`${step}:${slug}`} contactPhone={store.contactPhone}>
          {step !== "login" ? <AccountScreen /> : <LoginScreen action={customerAction} onActionConsumed={() => setCustomerAction(null)} allowVisitor={!checkoutLoginPending} checkoutEntry={checkoutLoginPending} onAuthenticated={() => {
            // Fora do fechamento, quem entrou (pela aba Conta, pelo cadastro ou
            // pelo link "redefinir acesso" da loja) vai para a CONTA: ate
            // 02/10/2026 este retorno nao navegava, e a pessoa ja conectada
            // ficava olhando o formulario de entrada vazio.
            if (!checkoutLoginPending) { goTo(shell.accountRecovery ? 'checkout' : 'account', { replace: true }); return; }
            setCheckoutLoginPending(false); saveCheckoutAddressForAccount.current = fulfillment === 'DELIVERY' && addressForm !== null;
            setCheckoutDraft(previous => ({ ...previous, stepIndex: 1 })); goTo('checkout', { replace: true });
          }} />}
        </LazyScreenBoundary>
      ) : step !== "checkout" && step !== "card" && step !== "address" ? (
        // Toda tela da v5 existe. Este ramo so e alcancado enquanto a loja
        // ainda nao chegou (`store` nulo) numa aba aberta direto (/pedidos,
        // /cupons, /conta): a frase "ainda nao esta disponivel nesta versao"
        // da onda 0 mentia sobre uma tela que so estava carregando (R3, C6).
        <ScreenLoading />
      ) : store?.requireCustomerAccountBeforePayment && !account && !accountLoading && !accountRestoreIssue && !submissionLocked && (step === 'card' || (step === 'checkout' && (checkoutDraft.stepIndex > 0 || tableSelected))) ? (
        <LazyScreenBoundary surface="public-checkout-login" resetKey={`checkout-login:${slug}`} contactPhone={store.contactPhone}>
          <LoginScreen allowVisitor={false} checkoutEntry={true} onAuthenticated={() => { saveCheckoutAddressForAccount.current = fulfillment === 'DELIVERY' && addressForm !== null; setCheckoutDraft(previous => ({ ...previous, stepIndex: 1 })); goTo('checkout', { replace: true }); }} />
        </LazyScreenBoundary>
      ) : tableSelected&&store ? (
        <LazyScreenBoundary surface="public-table-checkout" resetKey={`table:${slug}`} contactPhone={store.contactPhone}>
            <TableCheckoutScreen store={store} table={table} contact={tableContact} accountContact={account!==null} rememberContact={rememberCustomer} lines={cart.lines} subtotalCents={cart.subtotalCents} quote={quote}
              policy={tablePolicy} paymentIntent={tableIntent} terminalCardKind={checkoutDraft.terminalCardKind} onTerminalCardKind={terminalCardKind=>setCheckoutDraft(previous=>({...previous,terminalCardKind}))}
              cash={{needsChange:checkoutDraft.needsChange,tendered:checkoutDraft.tendered,error:tableCashError}} note={checkoutDraft.note} privacyAccepted={tablePrivacy} online={online} busy={transactionState==='sending'||transactionState==='recovering'}
              canSubmit={tableBlock===null&&tableToken!==null&&table.contextRef!==null&&table.sessionOpen} blockedMessage={tableBlock?.title??null}
              recovery={{state:transactionState==='unknown'?'unknown':transactionState==='recovering'?'recovering':'none',message:tableError,canRetry:tableCanRetry}} error={tableError}
              onContact={updateCustomer} onRemember={remembered=>updateDeviceProfile({remembered})} onPayment={intent=>setCheckoutDraft(previous=>({...previous,intent}))}
              onNeedsChange={needsChange=>setCheckoutDraft(previous=>({...previous,needsChange,tendered:needsChange?previous.tendered:''}))} onTendered={tendered=>setCheckoutDraft(previous=>({...previous,tendered}))}
              onNote={note=>setCheckoutDraft(previous=>({...previous,note}))} onPrivacy={setTablePrivacy} onRetryTable={()=>setTableAttempt(previous=>previous+1)}
              onChangeTable={()=>showToast('ok',ta.table.hint)} onBack={()=>goTo('cart')} onSubmit={submitTable} onRecover={recoverOrder} onRetrySameOrder={retryTableOrder}/>
        </LazyScreenBoundary>
      ) : (
        <LazyScreenBoundary
          surface="public-checkout"
          resetKey={`checkout:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <CheckoutScreen
            customerAccount={account}
            onBeforePayment={() => { setCheckoutLoginPending(true); goTo('login'); }}
            accountBusy={accountLoading || accountRestoreIssue !== null}
            store={store}
            cardPage={step === "card"}
            onCardPageChange={(open) => goTo(open ? "card" : "checkout", { replace: true })}
            checkoutStep={checkoutDraft.stepIndex}
            onCheckoutStepChange={(next) => setCheckoutDraft((previous) => ({ ...previous, stepIndex: next }))}
            savedAddresses={deliveryAddresses}
            onSelectAddress={shell.useSavedAddress}
            onNewAddress={() => { if (submissionLocked) return; setAddressForm(null); setQuote(null); goTo("address"); }}
            cart={cart}
            availability={availability.state}
            fulfillment={fulfillment}
            onFulfillmentChange={changeFulfillment}
            deliveryForm={addressForm}
            deliveryQuote={quote}
            couponCode={couponCode}
            onApplyCoupon={applyCoupon}
            couponSelection={couponSelection}
            couponChecking={couponChecking}
            onRemoveCoupon={removeCoupon}
            onEditAddress={() => goTo("address")}
            onBack={() => goTo("menu")}
            onEditLine={editLine}
            onRemoveLine={removeLine}
            customer={customer}
            draft={checkoutDraft}
            onDraftChange={setCheckoutDraft}
            rememberCustomer={rememberCustomer}
            onCustomerChange={updateCustomer}
            onRememberCustomer={(remember) => {
              updateDeviceProfile({ remembered: remember,
                address: addressForm?.postalCode ? { postalCode: addressForm.postalCode, number: addressForm.withoutNumber ? "S/N" : addressForm.number, complement: addressForm.complement, reference: addressForm.reference } : deviceMemory.address,
              });
            }}
            transactionState={transactionState}
            captchaPending={captchaPending}
            onRecover={async () => {
              const current = transactionRef.current;
              const expected = current && isReplayOrderTransaction(current) ? customerContextOf(current.snapshot) : null;
              if (expected && accountRef.current?.customerContextRef !== expected && store?.capabilities.customerLogin) { goTo('login'); return; }
              await recoverOrder();
            }}
            hasActiveOrder={activeOrders.length > 0}
            onForget={forgetDeviceProfile}
            onSubmit={submit}
          />
        </LazyScreenBoundary>
      )}

      {step === "address" && store ? (
        <PublicErrorBoundary
          surface="public-address"
          resetKey={`address:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <Sheet title={t.address.title} onClose={() => goTo(addressReturnStep.current, { replace: true })}><Suspense fallback={<ScreenLoading />}>
          <AddressStep
            savedAddresses={deliveryAddresses}
            onSelectAddress={shell.useSavedAddress}
            onNewAddress={() => { setAddressForm(null); setQuote(null); }}
            account={account}
            slug={slug}
            currency={store.currency}
            locale={store.locale}
            initial={addressForm}
            memory={quoteMemory}
            allowMap={store.capabilities.addressMap}
            allowPickup={store.fulfillment.pickup}
            etaFallback={`${homeEta(store, "DELIVERY").min}–${homeEta(store, "DELIVERY").max} min`}
            // A sacola viaja com a cotacao para o desconto poder ser calculado na
            // MESMA porta que calcula a taxa (D1): cupom nao ganha rota propria.
            cart={{ subtotalCents: cart.subtotalCents, couponCode, items: quoteItems }}
            onConfirm={(confirmed, confirmedQuote) => {
              setAddressForm(confirmed);
              // O endereço CONFIRMADO é o que o aparelho lembra — não o
              // rascunho. Guardar cada tecla faria o próximo pedido nascer com
              // um CEP que o cliente estava justamente corrigindo.
              updateDeviceProfile(
                {
                  address: {
                    postalCode: confirmed.postalCode,
                    number: confirmed.withoutNumber ? "S/N" : confirmed.number,
                    complement: confirmed.complement,
                    reference: confirmed.reference,
                  },
                },
              );
              // O cupom escolhido viajou nesta cotacao (a memoria registrou o
              // codigo perguntado): o veredito dela aparece sozinho no checkout.
              setQuote(confirmedQuote);
              goTo(addressReturnStep.current, { replace: true });
            }}
            onPickup={() => {
              if (!store.fulfillment.pickup) return;
              // Fora da área não é beco sem saída: a retirada continua de pé e o
              // cliente volta com a sacola intacta.
              setFulfillment("PICKUP");
              setQuote(null);
              goTo(addressReturnStep.current, { replace: true });
            }}
          />
          </Suspense></Sheet>
        </PublicErrorBoundary>
      ) : null}

      {modal === "info" && infoOpen && store ? (
        <PublicErrorBoundary surface="public-info" resetKey={`info:${slug}`} contactPhone={store.contactPhone}>
        <Suspense fallback={<Sheet title={t.store.infoTitle} onClose={() => setInfoOpen(false)}><p role="status">{t.a11y.loading}</p></Sheet>}>
        {/* Sem "Pedidos anteriores" na gaveta (R3, C5): a lei v5 nao tem essa
            lista aqui, e a aba Pedidos ja mostra o historico deste aparelho
            com o "apagar" confirmado. Duas copias da mesma lista eram bytes
            na entrada e um segundo lugar para a correcao esquecer. */}
        <StoreInfoDrawer store={store} onClose={() => setInfoOpen(false)} />
        </Suspense></PublicErrorBoundary>
      ) : null}

      {(step === "product" || step === "builder") && store ? (
        <LazyScreenBoundary surface="public-product" resetKey={routeParam ?? sheet?.item.id ?? "product"} contactPhone={store.contactPhone}>
          {createElement(step === "builder" ? BuilderScreen : ProductScreen, {
            key: routeParam ?? sheet?.item.id,
            itemId: routeParam ?? sheet?.item.id, initial: sheet?.draft,
            editingIndex: sheet?.editingIndex ?? undefined,
            onClose: () => {
              if (acceptedConfigurationRef.current && reviewQueueRef.current.length) { acceptedConfigurationRef.current = false; openNextReview(); return; }
              acceptedConfigurationRef.current = false; closeSheet("product");
              goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true });
            },
          })}
        </LazyScreenBoundary>
      ) : null}

      {step === "flavor" && store ? (
        <LazyScreenBoundary surface="public-product" resetKey={routeParam ?? "flavor"} contactPhone={store.contactPhone}>
          <FlavorScreen key={routeParam} onClose={() => goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true })} />
        </LazyScreenBoundary>
      ) : null}

      {/* A fila de avisos (B-02): qualquer código chama `showToast`; quem
          estiver montado mostra, um por vez. */}
      {modal === "branches" ? <PublicErrorBoundary surface="public-branches" resetKey={`branches:${slug}`} contactPhone={store?.contactPhone}><Suspense fallback={<Sheet title={ta.branches.title} onClose={() => closeSheet("branches")}><p role="status">{ta.branches.loading}</p></Sheet>}><BranchSwitcher onLocated={setGeoLocation} /></Suspense></PublicErrorBoundary> : null}
      {modal === "welcome" ? <PublicErrorBoundary surface="public-welcome" resetKey={`welcome:${slug}`} contactPhone={store?.contactPhone}><Suspense fallback={<Sheet title={ta.welcome.title} onClose={dismissWelcome}><p role="status">{t.a11y.loading}</p></Sheet>}><WelcomeCouponPopup dismiss={dismissWelcome} /></Suspense></PublicErrorBoundary> : null}
      {store && (step === "menu" || step === "orders" || step === "coupons" || step === "account" || step === "login") ? <TabBar /> : null}
      <NotificationBanner />
      {captchaDialog}
      <ToastHost paused={notification !== null && modal === null && !submissionLocked} />

      {/* Live region: quem usa leitor de tela ouve as alterações sem precisar
          navegar até a sacola. */}
      <span className="shop-sr" role="status" aria-live="polite" aria-atomic="true">
        <span key={announcementSequence}>{announcement}</span>
      </span>
    </div></ShopShellProvider>
  );
}

function Fallback({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <main className="shop" id="conteudo-principal">
      <div className="shop-wrap shop-state">
        <p className="shop-state__title">{title}</p>
        <p className="shop-state__body">{body}</p>
        {action ? (
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            onClick={action.onClick}
            style={{ maxWidth: "16rem", margin: "0 auto" }}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </main>
  );
}
