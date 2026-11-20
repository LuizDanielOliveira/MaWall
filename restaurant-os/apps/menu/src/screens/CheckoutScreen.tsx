import { normalizeFiscalRecipient, validFiscalRecipient } from "../state/fiscal-recipient";
import { tf } from "../strings-fiscal";
import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  createCheckoutDraft,
  type CheckoutDraft,
} from "../state/checkout-draft";
import {
  CARD_DECLINED_CODE,
  ShopError,
  type CardRefusalReason,
  type Fulfillment,
  type PaymentIntent,
  type Quote,
  type SealedCard,
  type Store,
} from "../api";
import type { CardFormHandle } from "../components/CardPaymentForm";
import { CardPaymentForm, prefetchCardForm } from "../state/lazy-screens";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { OrderPanel } from "../components/OrderPanel";
import {
  CashChangeField,
  PaymentSelector,
} from "../components/PaymentSelector";
import { PriceTicker } from "../components/PriceTicker";
import {
  allowsOrderAtAvailability,
  changeLimitFor,
  submitBlock,
  validateChange,
} from "../state/checkout-rules";
import { CHECKOUT_FAILURE_CODES, describeCheckoutFailure } from "../state/checkout-failure";
import {
  PRIVACY_NOTICE_VERSION,
  controllerIdentity,
} from "../privacy-notice";
import { CheckoutPrivacyNotice, PrivacyNotice } from "../components/PrivacyNotice";
import { loadDeviceSession } from "../state/device-session";
import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
  brazilPhoneDigits,
  isValidPhone,
  maskPhone,
  parseMoney,
} from "../format";
import type { AddressForm } from "../state/address-form";
import { FulfillmentPicker } from "./FulfillmentPicker";
import { SavedAddressChoices } from '../components/SavedAddressChoices';
import { ADDRESS_COPY, AddressSummary } from '../components/AddressSheet';
import { CouponPlace, ExtraRow, ExtraSheet } from '../components/CheckoutExtras';
import { ReceiveChoice } from '../components/ReceiveChoice';
import { clockWindow } from '../state/clock-window';
import type { useCart } from "../state/cart";
import type { CustomerMemory } from "../state/customer";
import { StoreContact } from "../components/StoreContact";
import {
  checkoutTotals,
  couponNeedsRefresh,
  couponRefusalOf,
  couponRefusalText,
  requestedCouponApplied,
  serverUnderstandsCoupons,
  totalWithCoupon,
  type CouponRefusal,
  type CouponSelection,
} from "../state/coupon";
import { couponReasonOf } from "../state/coupon-reason";
import { ta } from "../strings-app";
import { CouponPendingNotice, CouponRefusalNotice } from "../components/CouponRefusalNotice";
import { tco } from "../strings-coupons";
import { maximumOrderState, minimumOrderState } from "../state/menu-view";
import {
  coerceIntent,
  intentsFor,
  paymentPolicy,
  paymentTimingNote,
} from "../state/online-payment";
import type { StoreAvailability } from "../state/store-availability";
import { useMediaQuery } from "../state/viewport";
import { money } from "../format";
import { t } from "../strings";
import { tx } from "../strings-checkout";
import { homeEta } from "../state/home-view";
import { CheckoutSteps, type CheckoutStep } from "../components/CheckoutSteps";
import { CheckoutReview } from "../components/CheckoutReview";
import { PaymentOverlay } from "../components/PaymentOverlay";
import { paymentLabelOf } from "../state/online-payment";
import type { SavedAddress } from "../state/customer";
import "../shop-checkout-v5.css";
import { armCaptcha, useCaptchaWarmth } from "../state/captcha-warm";
import { useCatalogFooter } from "../state/catalog-footer";

const AccountCardPaymentForm = lazy(() => import("../components/AccountCardPaymentForm").then(module => ({ default: module.AccountCardPaymentForm })));

type Cart = ReturnType<typeof useCart>;

/**
 * O endereco da loja em UMA linha curta (Tela 02: "Rua do Porto, 12 — Centro").
 *
 * O `addressLabel` vem do geocoder com a hierarquia inteira ("..., Bela
 * Vista, Sao Paulo, Regiao Sudeste, 01310-200, Brasil") — numa seg-note isso
 * vira um paragrafo de tres linhas. Os DOIS primeiros segmentos sao rua e
 * numero no formato que o proprio geocoder emite; menos que tres segmentos
 * passa inteiro, porque ai a etiqueta ja e curta.
 */
/** Nenhum cupom escolhido — o padrao de quem monta o checkout sem o App. */
const NO_COUPON: CouponSelection = { kind: "none" };

/** O texto novo do fechamento 2.0 (prototipo v6, 17/11/2026). */
const CHECKOUT_COPY = {
  who: "Quem vai receber",
  whoPickup: "Quem vai retirar",
  pay: "Como você vai pagar",
  phone: "WhatsApp",
  phoneHint: "Só para avisos do pedido",
  emptyTitle: "Sua sacola está vazia",
  emptyHint: "Escolha alguma coisa no cardápio para fechar o pedido.",
  emptyAction: "Ver o cardápio",
  fiscal: "CPF na nota",
  optional: "opcional",
  changeCap: (value: string) => `A loja leva troco de até ${value}.`,
  count: (n: number) => `${n} ${n === 1 ? "item" : "itens"}`,
} as const;

/**
 * A MARCA DO CABECALHO, SEM REPETIR: "Dom Vitório · Dom Vitório" era a rede e a
 * filial com o MESMO nome (a filial de marca unica). Iguais — ou uma contendo a
 * outra — sai uma so; diferentes, as duas, como a lei da pagina unica pede.
 */
function brandLine(store: Store): string {
  const network = (store.network?.name ?? store.name).trim();
  const branch = store.branchLabel?.trim() ?? "";
  const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!branch || fold(network).includes(fold(branch)) || fold(branch).includes(fold(network))) return branch.length > network.length ? branch : network;
  return `${network} · ${branch}`;
}

function shortAddress(label: string): string {
  const parts = label.split(",").map((part) => part.trim());
  return parts.length > 2 ? `${parts[0]}, ${parts[1]}` : label;
}

/**
 * FINALIZAR O PEDIDO.
 *
 * A versao anterior era um formulario continuo: resumo, modalidade, telefone,
 * nome, pagamento, troco e observacao empilhados numa coluna so, sem nenhuma
 * fronteira. Num celular davam quatro telas de rolagem e o cliente perdia a
 * nocao de quanto faltava.
 *
 * Agora sao dois blocos com objetivo proprio — QUEM E VOCE e COMO VAI PAGAR —
 * com o resumo do pedido preso na lateral no desktop e recolhivel no topo do
 * mobile. Nao virou um stepper de cinco etapas: um checkout de dois campos e um
 * radio nao precisa de assistente, precisa de hierarquia.
 *
 * A LOGICA de envio nao mudou: mesma idempotencia por `clientRequestId`, mesmo
 * token de cotacao, mesma isca de robo, mesmo mapeamento de erro por status.
 */
export function CheckoutScreen({
  store,
  cart,
  availability,
  fulfillment,
  onFulfillmentChange,
  deliveryForm,
  deliveryQuote,
  couponCode,
  onApplyCoupon,
  couponSelection = NO_COUPON,
  couponChecking = false,
  onRemoveCoupon,
  onEditAddress,
  onBack,
  onEditLine,
  onRemoveLine,
  onForget,
  customer,
  rememberCustomer,
  onCustomerChange,
  onRememberCustomer,
  draft,
  onDraftChange,
  transactionState,
  captchaPending = false,
  onRecover,
  hasActiveOrder = false,
  cardPage = false,
  onCardPageChange,
  checkoutStep,
  onCheckoutStepChange,
  customerAccount = null,
  onBeforePayment,
  accountBusy = false,
  savedAddresses = [],
  onSelectAddress,
  onNewAddress,
  onSubmit,
}: {
  store: Store | null;
  cardPage?: boolean;
  onCardPageChange?: (open: boolean) => void;
  checkoutStep?: CheckoutStep;
  onCheckoutStepChange?: (step: CheckoutStep) => void;
  customerAccount?: import("../api-customer").CustomerSession | null;
  onBeforePayment?: () => void;
  accountBusy?: boolean;
  savedAddresses?: SavedAddress[];
  onSelectAddress?: (address: SavedAddress) => void;
  onNewAddress?: () => void;
  cart: Cart;
  /*
   * Desde a onda R3 (decisao do dono, 02/10/2026) a loja nao agenda pedido:
   * com a loja fechada o envio fica bloqueado, como qualquer pedido para agora.
   * Por isso esta tela nao recebe mais a proxima abertura nem o "agendar com a
   * loja fechada" — o servidor continua aceitando `scheduledFor`, que o envio
   * congelado manda sempre nulo.
   */
  availability: StoreAvailability;
  fulfillment: Fulfillment;
  onFulfillmentChange: (next: Fulfillment) => void;
  deliveryForm: AddressForm | null;
  deliveryQuote: Quote | null;
  /** O codigo ESCOLHIDO nesta sessao, ou vazio. Mora no App: ver `onApplyCoupon`. */
  couponCode: string;
  /**
   * Aplica (ou remove, com string vazia) um cupom.
   *
   * Mora no App e nao aqui porque aplicar cupom significa REFAZER A COTACAO —
   * o desconto viaja dentro do token assinado, junto da taxa, e quem tem o
   * endereco e a memoria de cotacao da sessao e o App. Devolve `false` quando o
   * servidor nao aplicou, e e isso que vira a frase generica na tela.
   */
  onApplyCoupon: (code: string) => Promise<boolean>;
  /**
   * O CUPOM ESCOLHIDO perante a cotacao desta tela (02/10/2026): aplicado,
   * recusado (com o motivo, so para a conta dona) ou ainda conferindo. Derivado
   * no App (`couponSelectionState`) — a tela nunca mostra um desconto que o
   * token do envio nao carrega, nem envia um token que ignorou o cupom.
   */
  couponSelection?: CouponSelection;
  /** Uma cotacao esta no ar enquanto o cupom escolhido ainda nao tem veredito. */
  couponChecking?: boolean;
  /** Tira o cupom escolhido; recota sem ele quando o token o carregava. */
  onRemoveCoupon?: () => Promise<boolean>;
  onEditAddress: () => void;
  onBack: () => void;
  /** Corrigir o pedido a partir daqui — ver o resumo, abaixo. */
  onEditLine: (index: number) => void;
  onRemoveLine: (index: number) => void;
  /** Apaga o que este aparelho lembra, incluindo o endereço que mora no App. */
  onForget: () => void;
  customer: Pick<CustomerMemory, "name" | "phone">;
  rememberCustomer: boolean;
  onCustomerChange: (customer: { name: string; phone: string }) => void;
  onRememberCustomer: (remember: boolean) => void;
  /** Owned by the store journey so editing an address does not reset choices. */
  draft?: CheckoutDraft;
  onDraftChange?: Dispatch<SetStateAction<CheckoutDraft>>;
  transactionState: "idle" | "sending" | "unknown" | "recovering";
  /*
   * A recusa do cartao so e dita pelo `catch` do envio direto (`handleSubmit`).
   * A prop `rejectedTransaction` (R3) saiu na revisao de pagamento (m4) e de
   * engenharia (E8): a recuperacao ("Verificar meu pedido") NUNCA produz
   * `rejected` — no `sendFrozen` congelado, toda falha depois de uma tentativa
   * anterior vira `markUnknown` —, entao ela so repetia a recusa que o envio
   * direto ja tinha dito, e a cada remontagem da tela (voltar a sacola e
   * reabrir o fechamento) a frase reaparecia sem envio novo.
   */
  /** The CAPTCHA Sheet owns focus while it obtains the proof before dispatch. */
  captchaPending?: boolean;
  onRecover: () => Promise<void>;
  /**
   * Ha um pedido confirmado em andamento nesta loja, neste aparelho. Decide
   * o que a tela pode afirmar sobre cobranca quando o limite de tentativas de
   * pagamento bate (ver `describeCheckoutFailure`).
   */
  hasActiveOrder?: boolean;
  onSubmit: (form: {
    fiscalRecipientTaxId?: string;
    name: string;
    phone: string;
    note: string;
    trap: string;
    /**
     * PARA QUANDO — sempre `null` ("para agora") desde a onda R3: a loja deixou
     * de oferecer agendamento (decisao do dono, 02/10/2026). O campo fica no
     * contrato porque o envio congelado do App o le e o servidor continua
     * aceitando `scheduledFor`; so a tela parou de perguntar.
     */
    scheduledFor: string | null;
    /**
     * A VERSAO DO AVISO DE PRIVACIDADE ACEITA NESTA TELA, ou `null`.
     *
     * `null` significa "nao aceitou aviso nenhum" e e o que o ticket grava —
     * nunca um default. O instante do aceite NAO sobe daqui: ele e o relogio
     * do servidor, porque um horario escolhido pelo proprio interessado nao
     * prova nada.
     */
    privacyNoticeVersion: string | null;
    privacyNoticePresentedVersion?: string | null;
    payment: {
      intent: PaymentIntent;
      tenderedCents: number | null;
      note: string;
      /**
       * O cartao TOKENIZADO, quando a forma escolhida foi cartao online.
       *
       * Nao ha campo de cartao neste formulario, e nao e omissao: o numero, a
       * validade e o codigo de seguranca sequer existem no nosso JavaScript —
       * sao iframes do provedor dentro do `CardPaymentForm`. O que atravessa
       * esta fronteira e um token de uso unico, e e por isso que ele e a unica
       * coisa de cartao que existe em qualquer tipo acima deste componente.
       */
      card?: SealedCard | null;
    };
  }) => Promise<void>;
}) {
  /**
   * Nome e telefone nascem do que o APARELHO lembra.
   *
   * Antes viviam só em `useState` num componente que o roteador de passos
   * desmonta: ir ao endereço e voltar já zerava os dois. A sacola era
   * persistida com validação defensiva e a identidade não — uma assimetria que
   * cobrava do cliente recorrente, o que sustenta o restaurante, redigitar
   * telefone e nome em todo pedido. Nada disto viaja para o servidor por causa
   * daqui: o envio manda os mesmos campos de sempre, na mesma hora.
   */
  const [name, setName] = useState(customerAccount ? customerAccount.name ?? "" : customer.name);
  const [contactEditing, setContactEditing] = useState(() =>
    !customerAccount && (customer.name.trim().length < 2 || !isValidPhone(customer.phone)));
  const [cardPrepared, setCardPrepared] = useState(false);
  const [localStep, setLocalStep] = useState<CheckoutStep>(0);
  const [stepBack, setStepBack] = useState(false);
  const accountRequired = store?.requireCustomerAccountBeforePayment === true;
  /*
   * A VARIANTE DECIDE A FORMA, A CONTA SO DECIDE O ACESSO (onda R3, m36).
   *
   * Ate aqui exigir conta FORCAVA as etapas: a filial que publicou pagina unica
   * (1j do desenho) recebia o assistente de tres passos (1l-1n) so porque
   * pedia conta. As travas da conta ja moram nos lugares certos — `changeStep`,
   * `handleSubmit` e o cartao online, que nao monta sem conta — e na pagina
   * unica o rodape vira "Entrar para fazer o pedido". A volta da entrada
   * (`stepIndex 1`, App) nao muda nada aqui: sem etapas, o passo e ignorado.
   */
  const steps = store?.variants?.checkout === "STEPS";
  const accountMissing = accountRequired && !customerAccount;
  const currentStep = checkoutStep ?? localStep;
  // ETAPAS v2: o relogio do prazo ("Chega 21:10–21:30") anda de minuto em minuto; e a folha aberta
  // de "Quer incluir algo?" (cupom, CPF na nota, recado), uma por vez.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!steps) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [steps]);
  const [extraSheet, setExtraSheet] = useState<"coupon" | "fiscal" | "note" | null>(null);
  const [fiscalTried, setFiscalTried] = useState(false);
  useEffect(() => {
    if (!extraSheet) return;
    const timer = window.setTimeout(() => {
      const field = extraSheet === "fiscal" ? fiscalRecipientRef.current : extraSheet === "note" ? noteRef.current
        : document.querySelector<HTMLInputElement>(".shop-sheet .shop-co__coupon input");
      field?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [extraSheet]);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  function changeStep(next: CheckoutStep) {
    if (next > 0 && accountRequired && !customerAccount) { onBeforePayment?.(); return; }
    setStepBack(next < currentStep); setLocalStep(next); onCheckoutStepChange?.(next); setError(null);
    requestAnimationFrame(() => { titleRef.current?.focus(); titleRef.current?.scrollIntoView({ block: "start" }); });
  }
  const [phone, setPhone] = useState(() =>
    maskPhone(customerAccount ? customerAccount.phone ?? "" : customer.phone),
  );
  const accountContext = customerAccount?.customerContextRef;
  const accountPhone = customerAccount?.phone;
  const accountName = customerAccount?.name;
  useEffect(() => {
    if (!accountContext) return;
    setPhone(maskPhone(accountPhone ?? ""));
    setName(accountName ?? "");
    setContactEditing(false);
  }, [accountContext, accountPhone, accountName]);
  const [forgotten, setForgotten] = useState(false);
  /** O disclosure de privacidade: fechado o conteudo nem monta. */
  const [privacyOpen, setPrivacyOpen] = useState(false);
  /*
   * O ACEITE DO AVISO — nasce FALSO e nunca vem marcado (02/09/2026).
   *
   * Caixa pre-marcada nao e ato afirmativo: e o formulario decidindo pela
   * pessoa e depois chamando isso de aceite. `useState(false)` aqui e a regra,
   * nao um detalhe de inicializacao — o dia em que alguem semear este estado
   * com o que o aparelho lembra, o registro do ticket deixa de provar que o
   * texto esteve na frente de alguem.
   */
  /** Quem responde pelo dado, tirado do perfil publico da filial. */
  const controller = controllerIdentity(store);
  const [localDraft, setLocalDraft] = useState(createCheckoutDraft);
  const currentDraft = draft ?? localDraft;
  const updateDraft = onDraftChange ?? setLocalDraft;
  const {
    note,
    fiscalRecipientTaxId = "",
    intent,
    terminalCardKind,
    needsChange,
    tendered,
    couponDraft,
  } = currentDraft;
  function patchDraft(patch: Partial<CheckoutDraft>) {
    updateDraft((current) => ({ ...current, ...patch }));
  }
  const setNote = (note: string) => patchDraft({ note });
  const setIntent = (intent: PaymentIntent | null) => patchDraft({ intent });
  const setNeedsChange = (needsChange: boolean | null) =>
    patchDraft({ needsChange });
  const setTendered = (tendered: string) => patchDraft({ tendered });
  const setCouponDraft = (couponDraft: string) => patchDraft({ couponDraft });
  const [noteOpen, setNoteOpen] = useState(() => Boolean(currentDraft.note));
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const fiscalRecipientRef = useRef<HTMLInputElement | null>(null);
  const [trap, setTrap] = useState("");
  /*
   * RECOLHIDO por padrao — divergencia MEDIDA da Tela 02 (28/08). O mockup
   * mostra "Seu pedido" aberto; aberto de verdade, num checkout curto de
   * 390x844, o bloco empurra "Seus dados" para debaixo da barra fixa na
   * primeira pintura e a sonda de cobertura do gate flagra o rotulo do campo
   * inalcancavel (coveredControls 0→1). A roupa do toggle segue a de titulo
   * de bloco do mockup; abrir custa um toque e nada se perde.
   */
  /**
   * O que esta DIGITADO no campo, separado do que foi APLICADO.
   *
   * Dois estados e nao um: o aplicado vem do App (ele e quem refaz a cotacao) e
   * o digitado e desta tela. Colapsar os dois faria o campo se limpar sozinho
   * quando o servidor recusasse — e o cliente perderia o codigo que ele acabou
   * de ler no Instagram, sem poder conferir a digitacao.
   */
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponRefused, setCouponRefused] = useState(false);
  /**
   * O campo de cupom nasce ABERTO desde a loja 2.0 (prototipo v6, 17/11/2026):
   * escondido atras de "Tenho um cupom", quem chegava com o codigo do
   * Instagram nao achava onde digita-lo. O ramo colapsado continua no codigo
   * (e o estado continua aqui) para quem quiser voltar atras com um toque.
   * Uma vez aberto, fica aberto — fechar depois de uma recusa esconderia o
   * campo com o código que a pessoa ainda está conferindo.
   */
  const [couponOpen, setCouponOpen] = useState(true);
  /*
   * O CUPOM QUE NAO VALE NA HORA DE PEDIR (02/10/2026) — duas origens, uma
   * resposta so, AO LADO do cupom e nunca como frase generica no rodape:
   *
   *   - recusado ANTES do envio (a cotacao com a conta ja disse que nao vale)
   *     e a pessoa tocou em "Fazer pedido": nada sai pela rede;
   *   - 422 `PUBLIC_COUPON_UNAVAILABLE` no envio: o pedido NAO nasceu (o
   *     servidor recusou antes de reservar ou cobrar).
   *
   * A saida e a mesma: tirar o cupom, ou tirar e fazer o pedido pelo total que
   * o proprio botao mostra. `resubmit` guarda o codigo tirado e o TETO
   * prometido: o envio refeito so parte quando a cotacao da tela ja nao
   * carrega o cupom e o total nao passou do prometido.
   */
  const [couponFailure, setCouponFailure] = useState<CouponRefusal | null>(null);
  const [resubmit, setResubmit] = useState<{ code: string; ceilingCents: number } | null>(null);
  const [couponReview, setCouponReview] = useState(false);
  /*
   * `QUOTE_STALE` no envio: o token nao carregava o cupom que a tela mostrou.
   * Nao e recusa do cupom — a cotacao e refeita com ele, e a frase pede para
   * conferir o total antes do novo toque.
   */
  const [couponStale, setCouponStale] = useState(false);
  /*
   * O cupom foi reconferido com sucesso ("Conferir cupom" depois da rede cair,
   * ou a recotacao do QUOTE_STALE): a nota diz e o foco vai para o "Fazer
   * pedido" (revisao de UX da onda R0, M4 — antes o botao de conferir sumia e o
   * foco caia no `body`, sem nenhum anuncio).
   */
  const [couponRechecked, setCouponRechecked] = useState(false);
  const [submitFocus, setSubmitFocus] = useState(false);
  const couponStaleRef = useRef<HTMLParagraphElement | null>(null);
  const couponFixRef = useRef<HTMLButtonElement | null>(null);
  // Outro codigo (ou nenhum) no lugar do recusado: a saida perde o objeto.
  useEffect(() => {
    setCouponFailure((failure) => failure && failure.code === couponCode ? failure : null);
    setCouponStale(false);
    setCouponRechecked(false);
  }, [couponCode]);
  const couponRefusal = couponRefusalOf(couponSelection);
  const couponPending = couponSelection.kind === "pending";
  const [couponFixFocus, setCouponFixFocus] = useState(false);
  /**
   * Estados do envio. `slow` existe separado de `sending` porque um envio que
   * demora precisa dizer "nao feche esta pagina" — sem isso o cliente recarrega
   * no meio e fica sem saber se pediu.
   */
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false);
  /*
   * ONDE O CTA MORA (mockup Tela 05): no celular, barra fixa de polegar; no
   * desktop, DENTRO do painel lateral sticky — não uma faixa solta no fim da
   * página. É decisão de DOM via matchMedia, e não um duplicado escondido por
   * CSS, porque o gate toca `.shop-bar button[type='submit']` e precisa achar
   * UM botão visível em qualquer viewport.
   */
  const wide = useMediaQuery("(min-width: 62rem)");
  const checkoutLayoutRef = useRef<HTMLFormElement | null>(null);
  useLayoutEffect(() => {
    const grid = checkoutLayoutRef.current?.querySelector<HTMLElement>('.shop-co__grid');
    if (grid) grid.scrollTop = 0;
    if (!cardPage) titleRef.current?.focus({ preventScroll: true });
  }, [currentStep, cardPage]);
  const { footerRef, footerInFlow } = useCatalogFooter(!wide && !cardPage);
  const [contentNeedsFlow, setContentNeedsFlow] = useState(false);
  useLayoutEffect(() => {
    const form = checkoutLayoutRef.current;
    if (!form || wide || cardPage) { setContentNeedsFlow(false); return; }
    const root = form.closest<HTMLElement>('.shop');
    const measure = () => {
      const topInset = root?.classList.contains('is-offline') && !root.hasAttribute('data-offline-flow') ? Number.parseFloat(getComputedStyle(root).paddingBlockStart) || 0 : 0;
      const height = Math.max(0, (window.visualViewport?.height ?? window.innerHeight) - topInset);
      const blockHeight = (selector: string) => form.querySelector<HTMLElement>(selector)?.getBoundingClientRect().height ?? 0;
      const reserved = blockHeight('.shop-co__head') + blockHeight('.shop-checkout-steps') + blockHeight('.shop-bar');
      const controls = [...form.querySelectorAll<HTMLElement>('.shop-co__grid button,.shop-co__grid input,.shop-co__grid select,.shop-pay__card')];
      const needed = Math.min(height * .4, Math.max(44, ...controls.map(node => node.getBoundingClientRect().height)));
      setContentNeedsFlow(height - reserved < needed);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    for (const node of form.querySelectorAll('.shop-co__head,.shop-checkout-steps,.shop-bar,.shop-co__grid,.shop-co__main')) observer?.observe(node);
    root?.addEventListener('shop:offline-layout', measure);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => { observer?.disconnect(); root?.removeEventListener('shop:offline-layout', measure); window.removeEventListener('resize', measure); window.visualViewport?.removeEventListener('resize', measure); };
  }, [wide, cardPage, currentStep]);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(
    null,
  );
  /*
   * O CARTAO RECUSADO DE VEZ (P0 de 02/10/2026) — o motivo que o servidor
   * mandou com o 402 `PUBLIC_ORDER_CARD_DECLINED`, ou `null`.
   *
   * O teste real do dono: R$ 0,10 no cartao, o provedor recusou a CRIACAO com
   * a causa 4037 (valor) e a loja ficou em "verificando pagamento" sem saida,
   * ate o cliente cancelar a mao. Com a API devolvendo a recusa tipada, esta
   * tela fala o desfecho e oferece as duas saidas que existem — Pix (quando a
   * filial oferece) e outro cartao — em vez da frase generica sem caminho.
   * Mora fora de `error` porque tem acoes proprias e porque o motivo e do
   * SERVIDOR (o mesmo que escolhe a frase por causa), nunca do transporte.
   */
  // `cents`: o total da tentativa — a recusa por VALOR vale para ele, nao
  // para o pedido que a pessoa mudar depois (revisao de UX da R4, M1).
  const [cardRefusal, setCardRefusal] = useState<{ text: string; reason: CardRefusalReason | null; cents: number } | null>(null);
  const [cardRefusalFocus, setCardRefusalFocus] = useState(false);
  const cardRefusalRef = useRef<HTMLDivElement | null>(null);
  /** Trocar a chave remonta o formulario do cartao: campos seguros limpos. */
  const [cardFormKey, setCardFormKey] = useState(0);
  /** Erros de campo, mostrados inline e nao so num toast. */
  const [touched, setTouched] = useState<{ phone: boolean; name: boolean }>({
    phone: false,
    name: false,
  });

  const phoneRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const errorRef = useRef<HTMLParagraphElement | null>(null);

  const digits = brazilPhoneDigits(phone);
  const phoneValid = isValidPhone(phone);
  const nameValid = customerAccount !== null || name.trim().length >= 2;
  const contactTouchedAt = useRef(0);
  // Por etapas os dois campos ficam sempre a vista (rotulo dentro do campo, visto ao acertar):
  // o resumo recolhido e so da pagina unica.
  const showContactSummary = !steps &&
    (currentDraft.contactConfirmed || !contactEditing) && nameValid && phoneValid;

  const delivering = fulfillment === "DELIVERY";
  // Taxa so entra na conta quando a cotacao existe. Somar zero enquanto ela nao
  // voltou mostraria um total que o cliente veria mudar depois de decidir.
  const feeCents = delivering ? (deliveryQuote?.delivery.feeCents ?? 0) : 0;
  /*
   * A CONTA INTEIRA SAI DE UM LUGAR SO (D1).
   *
   * Antes era `subtotal + taxa` escrito aqui e repetido no rodape e no campo de
   * troco. Com o desconto entrando, tres somas soltas viram tres oportunidades
   * de o botao prometer um numero e a conta cobrar outro — e o desconto muda
   * quando a sacola muda, entao elas divergiriam em uso normal, nao em caso
   * raro. `checkoutTotals` recalcula o desconto para a sacola de AGORA a partir
   * da regra que a cotacao devolveu, sem gastar outra consulta paga.
   */
  const totals = checkoutTotals({
    subtotalCents: cart.subtotalCents,
    items: cart.lines.map(line => ({ productId: line.productId, quantity: line.quantity })),
    feeCents,
    // Cupom recusado no ENVIO (a cotacao dizia aplicado) nao desconta mais
    // nada: a conta da tela passa a ser a do pedido sem ele, enquanto a pessoa
    // decide. Recusado ja na cotacao, o token nunca o carregou — a conta dela
    // ja e a certa (inclusive com a promocao automatica, se houver).
    quote: couponFailure && couponSelection.kind === "applied" && deliveryQuote ? { ...deliveryQuote, coupon: null } : deliveryQuote,
  });
  const totalCents = totals.totalCents;
  const discountNeedsRefresh = couponNeedsRefresh(
    deliveryQuote,
    cart.subtotalCents,
  );
  const formattedTotal = store ? money(totalCents, store) : "";
  /*
   * O TOTAL SEM O CUPOM DIGITADO, para o botao do 422 prometer um numero:
   * subtotal + a taxa desta cotacao. A promocao automatica da casa (frete
   * gratis) so consegue BAIXAR este valor, nunca subir — por isso ele e o teto
   * do envio refeito.
   */
  const withoutCouponCents = totalWithCoupon({ subtotalCents: cart.subtotalCents, feeCents, discountCents: 0 });
  // O bloco aparece onde o cupom funciona — ou sempre que ha um ESCOLHIDO,
  // mesmo antes de a cotacao chegar: o "conferindo" tambem precisa de lugar.
  const couponBlockVisible = Boolean(store?.capabilities.coupon &&
    (serverUnderstandsCoupons(deliveryQuote) || couponSelection.kind !== "none"));
  /*
   * RECUSADO OU CONFERINDO APARECE EM QUALQUER ETAPA (revisao de UX da onda R0,
   * M2). Depois do login de quem ja pediu, o total subia de R$ 22,40 para
   * R$ 32,00 no passo "Pagar" sem uma palavra na tela — o motivo so aparecia
   * na revisao. Aplicado ou vazio, o bloco continua so na revisao.
   */
  const couponNeedsAttention = couponSelection.kind === "refused" || couponSelection.kind === "pending";
  const couponBlockShown = couponBlockVisible && !cardPage && (!steps || currentStep === 2 || couponNeedsAttention);
  /*
   * "REMOVER CUPOM E FAZER O PEDIDO": o envio refeito e o MESMO toque em
   * "Fazer pedido" (mesmo `handleSubmit`, mesmas travas, nova chave — o envio
   * recusado nao criou pedido), so que disparado quando a cotacao SEM cupom ja
   * esta na tela e o total nao passou do que o botao mostrou. Total maior (a
   * taxa mudou no meio) para e pede conferencia em vez de enviar.
   */
  useEffect(() => {
    if (!resubmit || couponBusy || sending || couponCode || couponChecking || !deliveryQuote ||
      requestedCouponApplied(resubmit.code, deliveryQuote)) return;
    setResubmit(null);
    if (totalCents > resubmit.ceilingCents) { setError({ title: tco.totalChanged(formattedTotal) }); return; }
    const form = checkoutLayoutRef.current;
    if (typeof form?.requestSubmit === "function") form.requestSubmit();
    else form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }, [resubmit, couponBusy, sending, couponCode, couponChecking, deliveryQuote, totalCents, formattedTotal]);
  // O foco vai para a saida do cupom quando ela PODE recebe-lo (ver
  // `focusCouponFix`): envio fechado, transacao ociosa, nada em andamento.
  useEffect(() => {
    if (!couponFixFocus || !couponFailure || sending || couponBusy || transactionState !== "idle") return;
    setCouponFixFocus(false);
    requestAnimationFrame(() => {
      couponFixRef.current?.scrollIntoView({ block: "center" });
      couponFixRef.current?.focus({ preventScroll: true });
    });
  }, [couponFixFocus, couponFailure, sending, couponBusy, transactionState]);
  // Espera o "Fazer pedido" EXISTIR: ate a cotacao conferida chegar, o rodape
  // ainda e "Conferir cupom".
  useEffect(() => {
    if (!submitFocus || sending || couponBusy || couponChecking || transactionState !== "idle") return;
    const submit = checkoutLayoutRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!submit) return;
    setSubmitFocus(false);
    requestAnimationFrame(() => submit.focus());
  }, [submitFocus, sending, couponBusy, couponChecking, transactionState, couponSelection.kind, deliveryQuote]);
  // Entrega sem cotacao nao pode virar pedido: o servidor grava taxa e distancia
  // a partir do token, e sem token o ticket sairia sem endereco.
  const addressReady = !delivering || deliveryQuote !== null;
  // O teto do link tambem vale AQUI, e nao so na sacola: o cliente pode ter
  // chegado por um endereco direto, ou a loja pode ter baixado o teto enquanto
  // ele preenchia. Bloquear so no cardapio deixaria o envio recusado pelo
  // servidor com o formulario inteiro preenchido.
  const maximum = maximumOrderState(
    cart.subtotalCents,
    cart.count,
    store?.maxOrderCents,
    store?.maxItems,
  );
  const publicTotalOverCents = Math.max(0, totalCents - MAX_PUBLIC_ORDER_CENTS);
  const maximumTotalOverCents = Math.max(
    publicTotalOverCents,
    maximum.reason === "total" ? maximum.overCents : 0,
  );
  const maximumBlocked = maximum.blocked || publicTotalOverCents > 0;
  const maximumReason = maximumTotalOverCents > 0 ? "total" : maximum.reason;
  const minimum = minimumOrderState(
    cart.subtotalCents,
    store?.minOrderCents ?? 0,
  );
  // Tokenization can be waiting on the provider before App freezes the order.
  const locked = sending || transactionState !== "idle" || couponBusy || accountBusy;

  /*
   * A LOJA FECHADA BLOQUEIA O ENVIO — e nao ha mais agendamento que a
   * atravesse (onda R3, decisao do dono de 02/10/2026: a loja nao agenda
   * pedido). O bloco "Quando", o seletor de horarios e a hora sugerida pela
   * reabertura sairam daqui; o envio congelado do App continua mandando
   * `scheduledFor: null` e o servidor continua aceitando o campo, so a tela
   * parou de perguntar. Fechada, a resposta e a mesma do pedido para agora.
   */
  const submitBlockedByClosed = !allowsOrderAtAvailability(availability, false);

  /*
   * A POLITICA DE PRE-PAGAMENTO DA LOJA, recalculada a cada centavo.
   *
   * Ela depende do TOTAL, e o total muda enquanto o cliente mexe na sacola e no
   * endereco: quem escolheu dinheiro com R$ 80 e acrescentou uma sobremesa pode
   * cruzar o piso da filial. `coerceIntent` corrige a escolha na hora, em vez
   * de deixar o servidor recusar depois de o formulario inteiro preenchido.
   */
  const online = paymentPolicy(
    store?.onlinePayment,
    store?.onDeliveryPayment,
    totalCents,
  );
  const effectiveIntent = coerceIntent(intent, online);
  /*
   * A VERIFICACAO DO CLOUDFLARE E PREPARADA ANTES DO TOQUE (pedido do dono, 19/11/2026). Quando o pedido
   * fica pronto para enviar, a prova comeca a ser pedida em segundo plano; no toque ela ja esta na mao e
   * nenhuma folha aparece. Deixou de estar pronto (faltou um dado, a tela fechou), o preparo e desfeito.
   * Ver `state/captcha-warm.ts`.
   */
  const captchaDescriptor = store?.captcha ?? null;
  const captchaKey = captchaDescriptor ? `${captchaDescriptor.provider}:${captchaDescriptor.siteKey}` : "";
  const readyToSend = cart.count > 0 && phoneValid && nameValid && addressReady && effectiveIntent !== null && minimum.reached && !maximumBlocked && !submitBlockedByClosed;
  useEffect(() => {
    armCaptcha(readyToSend ? captchaDescriptor : null);
    // `captchaKey` resume o descritor: o objeto muda de identidade a cada leitura da loja.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyToSend, captchaKey]);
  useEffect(() => () => armCaptcha(null), []);
  const captchaWarmth = useCaptchaWarmth();
  // m5 (02/10/2026): o perfil de dispositivo do provedor (o `security.js`) nasce
  // AQUI, quando o fechamento abre numa loja que cobra cartao online — e nao
  // mais na Home de todo visitante. Ver `state/device-session.ts`.
  const cardOffered = online.card?.offered === true;
  useEffect(() => { if (cardOffered) loadDeviceSession(); }, [cardOffered]);
  useEffect(() => {
    if (effectiveIntent !== intent) setIntent(effectiveIntent);
  }, [effectiveIntent, intent]);

  const isCash = effectiveIntent === "CASH_ON_DELIVERY";
  const maxChangeCents = store ? changeLimitFor(store, fulfillment) : 0;
  /*
   * POR ETAPAS, "NAO PRECISO" JA VEM MARCADO (desenho aprovado pelo dono em 20/11/2026): e a resposta
   * da maioria e tira uma pergunta do caminho. Tres guardas: so depois de o contexto do troco
   * assentar (o efeito abaixo apaga a resposta na montagem e a cada troca de modalidade); nunca para
   * quem PEDIU troco nesta escolha de dinheiro — se a politica muda e a resposta e apagada, quem
   * responde de novo e a pessoa (checkout-continuity). Na loja SEM troco a unica resposta possivel
   * ("levo o valor certinho") tambem ja vem marcada: no teste do dono no iPhone (20/11) ela parecia
   * um campo apagado e o "Revisar o pedido" barrava com "Escolha se precisa de troco".
   */
  const askedChange = useRef(false);
  const changeSettled = currentDraft.cashChangeContext?.fulfillment === fulfillment && currentDraft.cashChangeContext.maxChangeCents === maxChangeCents;
  useEffect(() => {
    if (!isCash) { askedChange.current = false; return; }
    if (needsChange === true) askedChange.current = true;
    if (steps && changeSettled && needsChange === null && !askedChange.current) setNeedsChange(false);
  }, [steps, isCash, needsChange, changeSettled]);
  useEffect(() => {
    if (!store) return;
    // O contexto acompanha o rascunho até a tela de endereço. Remontar com a
    // mesma política preserva a escolha; mudar modalidade ou limite exige
    // confirmá-la novamente, inclusive quando a mudança ocorreu fora daqui.
    updateDraft((current) => {
      if (
        current.cashChangeContext?.fulfillment === fulfillment &&
        current.cashChangeContext.maxChangeCents === maxChangeCents
      )
        return current;
      return {
        ...current,
        cashChangeContext: { fulfillment, maxChangeCents },
        needsChange: null,
        tendered: "",
      };
    });
  }, [
    fulfillment,
    maxChangeCents,
    store,
    updateDraft,
    currentDraft.cashChangeContext,
  ]);
  /*
   * O CARTAO ONLINE — e a razao de este componente NAO ter estado de cartao.
   *
   * `cardRef` e a fronteira: o formulario guarda o titular e o parcelamento
   * dentro dele — e o numero, a validade e o codigo nem sequer estao no alcance
   * dele — e expoe um verbo so, `seal()`, que devolve o token. Um `onChange`
   * que subisse os campos ate aqui poria dado de portador no estado de uma tela
   * de mil linhas, a um registro de depuracao de distancia de virar incidente.
   */
  const isCardOnline = effectiveIntent === "CARD_ONLINE";
  const cardRef = useRef<CardFormHandle | null>(null);
  useEffect(() => {
    if (cardPage && !isCardOnline) onCardPageChange?.(false);
  }, [cardPage, isCardOnline, onCardPageChange]);
  const changeError =
    isCash && store
      ? validateChange({
          needsChange,
          tendered,
          totalCents,
          maxChangeCents,
          currency: store.currency,
          locale: store.locale,
        })
      : null;

  function advanceStep() {
    if (locked) return;
    if (currentStep === 0) {
      if (!addressReady) { setError({ title: tx.checkout.nextAddress }); return; }
      if (submitBlockedByClosed) { setError({ title: t.errors.storeUnavailable }); return; }
      // ENTREGA E CONTATO NA MESMA ETAPA (19/11/2026): quem recebe vem antes de como paga. Com conta
      // exigida e ainda sem entrar, o contato vem da conta, e `changeStep` leva a entrada.
      if (!accountMissing && (!phoneValid || !nameValid)) {
        setTouched({ phone: true, name: true });
        patchDraft({ contactConfirmed: false }); setContactEditing(true);
        const field = phoneValid ? nameRef : phoneRef;
        requestAnimationFrame(() => field.current?.focus());
        return;
      }
      changeStep(1);
    } else if (currentStep === 1) {
      if (effectiveIntent === null) { setError({ title: t.payment.noneAvailable }); return; }
      if (changeError) { setError({ title: changeError }); return; }
      if (isCardOnline) {
        if (!cardRef.current?.validateHolder) { setError({ title: tx.checkout.openingCard }); return; }
        if (!cardRef.current.validateHolder()) return;
      }
      changeStep(2);
    }
  }

  // O aviso de demora entra depois de 6s. Antes disso, um envio normal ja
  // terminou e a frase so assustaria.
  useEffect(() => {
    if (!sending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 6_000);
    return () => window.clearTimeout(timer);
  }, [sending]);

  // Erro de envio rola ate ficar visivel. Com a barra fixa no rodape, um erro
  // logo acima dela some atras do botao — e o cliente aperta "enviar" de novo
  // sem nunca ter lido o motivo.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "center" });
  }, [error]);

  // Grava a cada mudanca, e nao so no envio: a troca de passo pode acontecer a
  // qualquer momento (o cliente toca em "Informar endereco" no meio do nome), e
  // e exatamente essa troca que zerava os campos.
  useEffect(() => {
    onCustomerChange({ name, phone: digits });
  }, [name, digits, onCustomerChange]);

  /**
   * Tira o cupom recusado no envio. `placeOrder` arma o envio refeito (ver o
   * efeito de `resubmit`); no cartao online so tira e devolve o pedido para
   * conferencia, porque o valor de cada parcela muda junto com o total.
   */
  async function removeFailedCoupon(placeOrder: boolean) {
    if (couponBusy || sending || transactionState !== "idle") return;
    const ceilingCents = withoutCouponCents;
    const code = couponFailure?.code ?? couponCode;
    setCouponBusy(true);
    setError(null);
    try {
      if (!(await removeCoupon())) {
        setError({ title: tco.removalFailed });
        return;
      }
      setCouponFailure(null);
      setCouponDraft("");
      setCouponRefused(false);
      if (placeOrder) setResubmit({ code, ceilingCents });
      else {
        setCouponReview(true);
        requestAnimationFrame(() => checkoutLayoutRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus());
      }
    } finally {
      setCouponBusy(false);
    }
  }

  /** Tira o cupom escolhido pelo App (recota so se o token o carregava). */
  function removeCoupon(): Promise<boolean> {
    return onRemoveCoupon ? onRemoveCoupon() : onApplyCoupon("");
  }

  /** Repergunta o cupom escolhido (rede caiu, ou o envio disse QUOTE_STALE). */
  async function recheckCoupon() {
    if (!couponCode || couponBusy || sending) return;
    setCouponBusy(true);
    setCouponRechecked(false);
    try {
      if (await onApplyCoupon(couponCode)) {
        setCouponRechecked(true);
        setSubmitFocus(true);
      }
    } finally {
      setCouponBusy(false);
    }
  }

  /**
   * A saida do cupom que nao vale fica a vista e com o foco (sem toast). O foco
   * espera o botao poder recebe-lo: depois de um 422 o envio ainda esta
   * fechando (o `sending` daqui, a transacao do App), e `focus()` num botao
   * desabilitado nao faz nada — o leitor de tela ficaria no "Fazer pedido".
   */
  function focusCouponFix() {
    setCouponFixFocus(true);
  }

  /*
   * AS DUAS SAIDAS DO CARTAO RECUSADO. Nenhuma envia nada sozinha: o pedido
   * recusado nao nasceu (o servidor recusou o ticket junto), entao a pessoa
   * escolhe o caminho e toca de novo no verbo, que passa a ser o certo.
   *
   *   - Pix: troca a forma e leva o foco ao "Pagar com Pix" do rodape;
   *   - outro cartao: remonta o formulario (a chave nova limpa os campos
   *     seguros e o "cartao pronto") e abre a pagina do cartao.
   *
   * Sem Pix online na filial, a primeira saida vira "Escolher outra forma de
   * pagamento" e leva ao bloco de pagamento — prometer Pix que a loja nao
   * recebe seria a mesma mentira da frase generica.
   */
  function payWithPixAfterRefusal() {
    setCardRefusal(null);
    setError(null);
    setIntent("PIX_ONLINE");
    setSubmitFocus(true);
  }
  function chooseAnotherMethodAfterRefusal() {
    setCardRefusal(null);
    setError(null);
    if (steps) { changeStep(1); return; }
    requestAnimationFrame(() => {
      const block = checkoutLayoutRef.current?.querySelector<HTMLElement>(".shop-checkout-payment");
      block?.scrollIntoView({ block: "start" });
      block?.querySelector<HTMLElement>('input[name="payment"]:checked, input[name="payment"]')?.focus({ preventScroll: true });
    });
  }
  function retryWithAnotherCard() {
    setCardRefusal(null);
    setError(null);
    setCardPrepared(false);
    setCardFormKey((key) => key + 1);
    onCardPageChange?.(true);
  }
  /*
   * AS SAIDAS PELO MOTIVO, NO BLOCO E NO RODAPE (revisao de UX da R4, M1, m1,
   * m2 e nota P3 do pagamento).
   *
   * O rodape seguia "Pagar com cartao" depois de uma recusa por VALOR ou por
   * DADO, e o toque selava outro token com o MESMO corpo e voltava com a
   * MESMA recusa — um laco que gastava tentativa e deixava um ticket recusado
   * por volta no painel da loja (medido: tokens, criacoes e recusas 1 -> 2).
   * Agora, como no cupom recusado, o rodape faz o mesmo que a saida do bloco:
   *   - VALOR, para este total: troca de forma (outro cartao recebe a mesma
   *     recusa);
   *   - DADO (CPF, e-mail, cartao, parcelas): abre a pagina do cartao COM o
   *     que a pessoa digitou (nada remonta) e leva o foco ao campo do motivo.
   *     A saida tambem desfaz o "Confirmar" (nota N1 da revisao final de
   *     pagamento da R4): voltar pela seta SEM mexer em nada deixava o
   *     formulario "pronto", o rodape voltava a "Pagar com cartao" e o toque
   *     repetia a mesma recusa. Agora o rodape fica em "Adicionar cartao" ate
   *     a pessoa conferir e tocar "Confirmar" de novo; o proximo envio sela
   *     um token novo dos mesmos campos montados, como o cartao salvo e a
   *     nova tentativa do emissor ja fazem. O e-mail do pagador mora
   *     NESTE formulario (`payerEmail` do `seal`; o servidor so usa outro no
   *     cartao salvo), por isso a saida alcanca o PAYER_EMAIL;
   *   - token ausente: o formulario renasce (`retryWithAnotherCard`).
   * Nenhuma saida envia nada: so o toque em "Pagar" sela e envia, como antes.
   * Emissor e generico ficam como estavam: tentar de novo pelo rodape e
   * legitimo ("libere a compra no banco"), e a saida do bloco diz o que faz
   * ("Digitar de novo"), sem prometer outro cartao a quem so precisa
   * confirmar no banco.
   */
  const refusedReason = cardRefusal?.reason;
  const pixExit = intentsFor(online).includes("PIX_ONLINE");
  const exitRefusal = pixExit ? payWithPixAfterRefusal : chooseAnotherMethodAfterRefusal;
  const exitLabel = pixExit ? tx.checkout.payWithPix : tx.checkout.otherMethod;
  const refusedAmount = refusedReason === "AMOUNT" && cardRefusal?.cents === totalCents;
  // O campo do motivo, dentro da pagina do cartao ("" = abre sem foco: os
  // dados do cartao moram nos campos do provedor; `:checked` e a parcela
  // escolhida). `undefined` = o formulario renasce (token, emissor, generico).
  const fixField = refusedReason ? ({ PAYER_DOCUMENT: "[inputmode=numeric]", PAYER_EMAIL: "[type=email]", INSTALLMENTS: ":checked", CARD_DATA: "" } as Partial<Record<CardRefusalReason, string>>)[refusedReason] : undefined;
  const refusedData = fixField !== undefined || refusedReason === "CARD_TOKEN";
  function correctCardData() {
    setCardRefusal(null);
    setError(null);
    // Os dois lados do "pronto": o rodape (`cardPrepared`) e o "Confirmar" do
    // formulario. So o primeiro deixaria o formulario confirmado, e o proximo
    // "Confirmar" nao mudaria estado nenhum — o rodape ficaria preso em
    // "Adicionar cartao" (ver `CardFormHandle.reopen`).
    setCardPrepared(false);
    cardRef.current?.reopen();
    onCardPageChange?.(true);
    if (fixField) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.shop-cardpay input${fixField}`)?.focus());
  }
  const fixRefusal = fixField === undefined ? retryWithAnotherCard : correctCardData;
  const fixLabel = refusedReason === "INSTALLMENTS" ? tx.checkout.fixInstallments : fixField === undefined ? tx.checkout.otherCard : tx.checkout.fixCard;
  // O foco vai para a primeira saida quando ela PODE recebe-lo: depois do 402
  // o envio ainda esta fechando (`sending`), e `focus()` em botao desabilitado
  // nao faz nada — o leitor de tela ficaria no verbo que acabou de falhar.
  useEffect(() => {
    if (!cardRefusalFocus || !cardRefusal || sending || transactionState !== "idle") return;
    setCardRefusalFocus(false);
    requestAnimationFrame(() => {
      const box = cardRefusalRef.current;
      box?.scrollIntoView({ block: "center" });
      box?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    });
  }, [cardRefusalFocus, cardRefusal, sending, transactionState]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || locked) return;
    if (store?.capabilities.fiscalReceipt && fiscalRecipientTaxId.trim() && !validFiscalRecipient(fiscalRecipientTaxId)) {
      onCardPageChange?.(false);
      if (steps) { changeStep(2); setFiscalTried(true); setExtraSheet("fiscal"); }
      requestAnimationFrame(() => fiscalRecipientRef.current?.focus());
      return setError({ title: tf.invalid });
    }
    setCouponReview(false);
    setCouponStale(false);
    setCouponRechecked(false);
    if (accountRequired && !customerAccount) { onBeforePayment?.(); return; }
    /*
     * O CUPOM ESCOLHIDO DECIDE ANTES DE TUDO (02/10/2026). Recusado: o pedido
     * nao sai sem a pessoa dizer que quer pedir sem ele — a saida aparece ao
     * lado do cupom, com o total sem desconto no proprio botao. Conferindo:
     * espera a cotacao que pergunta por ele. Nada disto toca a rede.
     */
    if (couponSelection.kind === "refused") {
      setCouponFailure({ code: couponSelection.code, reason: couponSelection.reason });
      focusCouponFix();
      return;
    }
    if (couponPending) {
      setError({ title: ta.coupon.pending });
      return;
    }

    // Foco no PRIMEIRO campo invalido, na ordem da tela. Um toast dizendo
    // "confira os dados" obriga o cliente a caçar qual deles.
    setTouched({ phone: true, name: true });
    // O handler repete TODAS as travas do botao — em `submitBlock`, que e puro
    // e provado por comando. Enter e submit programatico nao podem atravessar
    // uma loja desconhecida/fechada nem uma sacola fora dos limites apenas
    // porque o atributo `disabled` foi contornado.
    const blocked = submitBlock({
      availability,
      hasStore: Boolean(store),
      itemCount: cart.count,
      minimumReached: minimum.reached,
      maximumBlocked,
      fulfillment,
      storeFulfillment: store?.fulfillment ?? null,
      addressReady,
      phoneValid,
      nameValid,
      changeError,
      // Sem agendamento (onda R3): nenhuma hora a conferir, e a loja fechada
      // nao tem janela futura que o envio atravesse.
      scheduleError: null,
      scheduledForValidWindow: false,
      privacyAccepted: controller !== null,
    });
    if (blocked) {
      if (steps && (blocked.focus === "phone" || blocked.focus === "name") && currentStep !== 0) {
        changeStep(0); setTouched({ phone: true, name: true }); patchDraft({ contactConfirmed: false }); setContactEditing(true);
      }
      if (blocked.focus === "phone") requestAnimationFrame(() => phoneRef.current?.focus());
      if (blocked.focus === "name") requestAnimationFrame(() => nameRef.current?.focus());
      return setError({ title: blocked.title });
    }
    if (!store) return;
    if (effectiveIntent === null) {
      return setError({
        title: t.payment.noneAvailable,
        hint: t.payment.noneAvailableHint,
      });
    }
    if (discountNeedsRefresh) {
      return setError({ title: t.coupon.refreshHint });
    }

    const parsedTendered =
      isCash && needsChange
        ? parseMoney(tendered, store, {
            minCents: 0,
            maxCents: MAX_MONEY_INPUT_CENTS,
            allowNegative: false,
          })
        : null;
    // Defesa do handler: `changeError` já bloqueia isto, mas o valor enviado
    // nunca depende apenas da apresentação ter mostrado o erro.
    if (parsedTendered && !parsedTendered.ok) {
      return setError({ title: t.payment.changeInvalid });
    }

    setSending(true);
    setError(null);
    setCardRefusal(null);

    /*
     * O CARTAO E TOKENIZADO AQUI, e nao la dentro do envio.
     *
     * Este e o ultimo ponto em que ainda da para desistir sem custo: o token do
     * provedor e de uso unico e expira, entao produzi-lo antes de todas as
     * outras travas passarem seria queima-lo a toa. E ele custa duas idas a
     * rede (bandeira e emissao), o que so faz sentido depois de a loja estar
     * aberta, a sacola valida e o telefone conferido.
     *
     * `null` de volta significa que o formulario JA pintou o motivo e ja levou
     * o foco ao campo certo. Uma segunda mensagem aqui competiria com aquela.
     */
    let sealedCard: SealedCard | null = null;
    try {
      if (isCardOnline) {
        if (!cardRef.current) {
          return setError({ title: t.payment.cardNotReady });
        }
        sealedCard = await cardRef.current.seal();
        if (!sealedCard) return;
      }

      await onSubmit({
        fiscalRecipientTaxId: store.capabilities.fiscalReceipt && fiscalRecipientTaxId.trim()
          ? normalizeFiscalRecipient(fiscalRecipientTaxId) : undefined,
        name: name.trim() || (customerAccount ? "Cliente da loja" : ""),
        phone: digits,
        note: note.trim(),
        trap,
        // Sempre "para agora" desde a onda R3: a loja nao agenda mais pedido.
        scheduledFor: null,
        /*
         * A VERSAO ACEITA viaja com o pedido e fica gravada no ticket.
         *
         * `null` quando a caixa nao foi marcada — o que hoje `submitBlock` ja
         * recusa, mas a fronteira e escrita mesmo assim: o dia em que a tela
         * mudar, o corpo continua dizendo a verdade em vez de afirmar um
         * aceite que nao houve.
         */
        privacyNoticeVersion: null,
        privacyNoticePresentedVersion: controller ? PRIVACY_NOTICE_VERSION : null,
        payment: {
          // A forma CORRIGIDA pela politica da loja, e nao a ultima que o
          // cliente tocou: com o pre-pagamento obrigatorio, mandar a escolha
          // antiga levaria um 400 no fim do formulario.
          intent: effectiveIntent,
          // O troco so viaja quando o cliente pediu troco. Mandar o total como
          // "pago com" faria o entregador sair com dinheiro trocado a toa.
          tenderedCents: parsedTendered?.ok ? parsedTendered.cents : null,
          note: effectiveIntent === "CARD_ON_DELIVERY" ? (terminalCardKind === "DEBIT" ? tx.payment.debit : tx.payment.credit) : "",
          card: sealedCard,
        },
      });
    } catch (caught) {
      /*
       * Cada falha vira uma frase que diz o que fazer — decidida pelo `code`
       * do corpo em `describeCheckoutFailure`, nunca pelo status nem pela
       * string de transporte. `null` significa que o desfecho e desconhecido:
       * o bloco de transacao `unknown` abaixo ja fala por ele.
       */
      if (caught instanceof ShopError && caught.code === CHECKOUT_FAILURE_CODES.coupon &&
        couponCode && couponBlockShown && !discountNeedsRefresh) {
        if (caught.couponReason === "QUOTE_STALE") {
          // O token envelheceu, o cupom nao: a cotacao e refeita COM ele e a
          // pessoa confere o total antes do novo toque. Nada foi cobrado.
          setCouponStale(true);
          requestAnimationFrame(() => couponStaleRef.current?.focus({ preventScroll: true }));
          void recheckCoupon();
        } else {
          // O cupom recusado no ENVIO: a resposta mora ao lado dele, com a
          // saida pronta, e o foco vai para ela (a frase e anunciada por
          // `role=alert`).
          setCouponFailure({ code: couponCode, reason: couponReasonOf(caught.couponReason) });
          focusCouponFix();
        }
      } else if (caught instanceof ShopError && caught.code === CARD_DECLINED_CODE) {
        // O CARTAO RECUSADO DE VEZ: o desfecho e conhecido (nada foi criado,
        // nada foi cobrado) e a tela diz o motivo do servidor com as saidas.
        // Pelo `code`, nunca pela frase — o mesmo criterio de
        // `describeCheckoutFailure`, que segue dono dos outros desfechos.
        // A frase curta do servidor diz o motivo (onda R4: no maximo 50
        // caracteres, para titulo + frase caberem em duas linhas a 360 px);
        // uma frase fora disso — API anterior ou texto novo sem teto — cede
        // a reserva curta em vez de quebrar a regra das duas linhas.
        const said = caught.userMessage;
        setCardRefusal({
          text: said && said.length <= 50 ? said : tx.checkout.cardRefusedFallback,
          reason: caught.cardRefusalReason,
          cents: totalCents,
        });
        setCardRefusalFocus(true);
      } else if (caught instanceof ShopError) {
        const copy = describeCheckoutFailure(caught, {
          delivering,
          hasActiveOrder,
        });
        if (copy) setError(copy);
      } else {
        setError({ title: t.errors.network, hint: t.errors.networkHint });
      }
    } finally {
      setSending(false);
    }
  }

  if (!store) {
    /*
     * NUNCA MAIS TELA BRANCA (B-03): quem abre `/fechar` por link colado
     * chega aqui antes de o cabeçalho da loja voltar da rede. A resposta é a
     * FORMA do checkout — cabeçalho de passo, blocos-cartão, CTA — para os
     * dados entrarem no espaço que sempre foi deles.
     */
    return (
      <div className="shop-skel-form" aria-busy="true">
        <div className="shop-skel-head">
          <div className="shop-skeleton shop-skeleton--circle" />
          <div className="shop-skeleton shop-skeleton--title" />
        </div>
        <div className="shop-skel-block">
          <div className="shop-skeleton shop-skeleton--label" />
          <div className="shop-skeleton shop-skeleton--field" />
          <div className="shop-skeleton shop-skeleton--field" />
        </div>
        <div className="shop-skel-block">
          <div className="shop-skeleton shop-skeleton--label" />
          <div className="shop-skeleton shop-skeleton--field" />
        </div>
        <div className="shop-skeleton shop-skeleton--cta" />
        <span className="shop-sr" role="status">
          {t.a11y.loading}
        </span>
      </div>
    );
  }

  /*
   * O resumo deixou de ser SOMENTE LEITURA.
   *
   * Antes eram `<li>` com três `<span>` e nenhum controle: tirar o
   * refrigerante que entrou por engano custava voltar ao cardápio, abrir a
   * sacola, ajustar, continuar e rolar de novo — cinco passos, no fim do
   * fluxo, com o cliente já comprometido. Agora é o MESMO `OrderPanel` do
   * painel do desktop e do drawer, que já tem stepper, Editar e Remover.
   * Um segundo componente aqui seria uma segunda verdade sobre o mesmo pedido,
   * que é como o desktop e o mobile já divergiram uma vez.
   *
   * Sem CTA e sem subtotal próprio: quem fecha é a barra de envio lá embaixo,
   * e os totais (com taxa) vêm logo abaixo desta lista.
   */
  const summaryTotals = (
    <div className="shop-co__totals">
      <div className="shop-co__row">
        <span>{t.cart.subtotal}</span>
        <strong>{money(cart.subtotalCents, store)}</strong>
      </div>
      {/* A linha de taxa existe MESMO sendo zero: a ausência dela faz o
            cliente desconfiar que aparecerá uma cobrança depois. */}
      <div className="shop-co__row">
        <span>{delivering ? t.cart.deliveryFee : t.cart.pickupNoFee}</span>
        <strong>
          {delivering && !deliveryQuote
            ? t.cart.deliveryFeePending
            : money(feeCents, store)}
        </strong>
      </div>
      {/* O desconto tem LINHA PRÓPRIA, com sinal. Um total menor sem linha
            que o explique faz o cliente conferir a conta três vezes — e a
            promoção que deveria ser um presente vira uma dúvida. O nome diz de
            onde veio: código digitado ou promoção da casa. */}
      {totals.discountCents > 0 ? (
        // `is-discount` liga o flash de entrada: a linha nasce com um fade
        // suave quando o desconto pega — e o total logo abaixo rola os
        // dígitos pelo ticker, que é a outra metade do mesmo aviso.
        <div className="shop-co__row is-discount">
          <span>
            {deliveryQuote?.coupon?.rule?.type === "FREE_SHIPPING" &&
            !couponCode
              ? t.coupon.freeShipping
              : `${t.cart.discount}${
                  deliveryQuote?.coupon?.code
                    ? ` · ${deliveryQuote.coupon.code}`
                    : ""
                }`}
          </span>
          <strong>-{money(totals.discountCents, store)}</strong>
        </div>
      ) : null}
      <div className="shop-co__row is-total">
        <span>{t.cart.total}</span>
        {/* O ticker roda por dentro do `<output>`: o visual anima dígito a
              dígito e o leitor de tela continua ouvindo a MESMA string
              autoritativa (`formattedTotal`), que vive no `.shop-sr` interno
              do ticker — é ela que a região viva anuncia. */}
        <output aria-live="polite" aria-atomic="true">
          <PriceTicker value={formattedTotal} />
        </output>
      </div>
    </div>
  );

  const summary = (
    <div className="shop-co__summary">
      {cart.lines.length > 0 ? (
        <p className="shop-co__hint">{t.checkout.editableSummary}</p>
      ) : null}
      <OrderPanel
        lines={cart.lines}
        currency={store.currency}
        locale={store.locale}
        subtotalCents={cart.subtotalCents}
        minimum={minimum}
        /* Loja fechada congela o resumo junto com o envio: sem agendamento
           (onda R3) nao ha pedido futuro a corrigir aqui. */
        disabled={sending || locked || submitBlockedByClosed}
        onEdit={onEditLine}
        onRemove={onRemoveLine}
        onStepQuantity={cart.stepQuantity}
        onBrowse={onBack}
        showTotals={false}
      />

      {/* O convite do mockup (.ck-add): voltar ao cardapio de dentro do
          resumo, sem desfazer nada do que ja esta preenchido. */}
      {cart.lines.length > 0 ? (
        <button
          type="button"
          className="shop-co__addmore"
          onClick={onBack}
          disabled={sending || locked}
        >
          {t.checkout.addMore}
        </button>
      ) : null}

      {summaryTotals}
    </div>
  );

  /*
   * O SLOT DO CTA — um só, mudando de casa com o viewport (mockup Tela 05).
   *
   * No celular ele é a barra fixa de polegar de sempre; no desktop ele mora
   * DENTRO do painel lateral sticky, embaixo do total — onde o olho já está
   * quando decide pagar. A classe `shop-bar` fica nas duas casas de
   * propósito: é o gancho do gate e o dono das regras herdadas; `--panel` só
   * tira a pele de barra quando ele vive no painel.
   */
  const submitBar = (
    <div ref={node => { footerRef.current = node; }} className={wide ? "shop-bar shop-bar--panel" : "shop-bar"}>
      <div className="shop-bar__inner">
        {/*
          Falta de endereço explica a si mesma no lugar do botão, como o
          pedido mínimo faz no cardápio — e agora LEVA ao passo que falta.
          Era um `<p>` inerte com a aparência exata de um botão desabilitado:
          numa loja que só entrega, o cliente lia "Informe o endereço para
          enviar", tocava, nada acontecia, e o único caminho era um controle
          no meio da página até onde ele não tinha rolado.
        */}
        {!minimum.reached ? (
          <button
            type="button"
            className="shop-btn shop-btn--blocked"
            onClick={onBack}
            disabled={locked}
          >
            {t.cart.minMissing(money(minimum.missingCents, store))}
            <BlockedArrow />
          </button>
        ) : maximumBlocked ? (
          // O teto vem ANTES da falta de endereço: não adianta mandar
          // preencher o endereço de um pedido que o servidor vai recusar.
          <button
            type="button"
            className="shop-btn shop-btn--blocked"
            onClick={onBack}
            disabled={locked}
          >
            {maximumReason === "total"
              ? t.cart.overTotal(money(maximumTotalOverCents, store))
              : t.cart.overItems(maximum.overItems)}
            <BlockedArrow />
          </button>
        ) : !addressReady ? (
          <button
            type="button"
            className="shop-btn shop-btn--blocked"
            onClick={onEditAddress}
            disabled={locked}
            aria-label={t.checkout.needAddressAction}
          >
            {/* O verbo, nao o diagnostico: "Informe o endereco para enviar."
                ja mora no bloco de endereco logo acima — repetido aqui, a
                mesma frase aparecia duas vezes na tela (veredito 28/08). */}
            {t.fulfillment.setAddress}
            <BlockedArrow />
          </button>
        ) : steps && currentStep < 2 ? (
          <button type="button" className="shop-btn shop-btn--primary" disabled={locked || submitBlockedByClosed || cart.count === 0}
            onClick={(event) => { event.preventDefault(); advanceStep(); }}><span className="shop-checkout-cta-label">{currentStep === 0 ? tx.steps.toPayment : tx.steps.toReview}</span><span className="shop-bar__sep" aria-hidden="true">·</span><strong className="shop-price"><PriceTicker value={formattedTotal} /></strong></button>
        ) : accountMissing ? (
          /*
           * A CONTA EXIGIDA NO VERBO (onda R3, m36): na pagina unica o rodape
           * nao finge "Fazer pedido" para depois mandar a pessoa entrar — ele
           * ja e o caminho. `type="button"`: nada de envio daqui; a trava do
           * `handleSubmit` continua valendo para Enter e envio programatico.
           */
          <button type="button" className="shop-btn shop-btn--primary" disabled={locked || submitBlockedByClosed || cart.count === 0} onClick={() => onBeforePayment?.()}>
            <span className="shop-checkout-cta-label">{tx.checkout.signInToOrder}</span>
            <span className="shop-bar__sep" aria-hidden="true">·</span>
            <strong className="shop-price"><PriceTicker value={formattedTotal} /></strong>
          </button>
        ) : effectiveIntent === null ? (
          <p className="shop-note" role="status">
            {t.payment.noneAvailable}
          </p>
        ) : refusedAmount || refusedData ? (
          /*
           * A RECUSA POR VALOR OU POR DADO ESTA ABERTA (revisao de UX da R4,
           * M1): o rodape faz o mesmo que a saida do bloco, e nunca mais
           * "Pagar com cartao" com o mesmo corpo que acabou de ser recusado.
           */
          <button type="button" className="shop-btn shop-btn--primary" disabled={locked} onClick={refusedAmount ? exitRefusal : fixRefusal}>
            {refusedAmount ? exitLabel : fixLabel}
          </button>
        ) : isCardOnline && !cardPrepared && !sending && onCardPageChange ? (
          <button type="button" className="shop-btn shop-btn--primary" disabled={locked} onClick={() => onCardPageChange(true)}>
            <span>{tx.checkout.addCard}</span><strong className="shop-price"><PriceTicker value={formattedTotal} /></strong>
          </button>
        ) : couponFailure ? (
          /*
           * A SAIDA DO CUPOM RECUSADO ESTA ABERTA (revisao de UX da onda R0,
           * M1): o rodape faz a MESMA coisa que ela, com o consentimento
           * escrito no proprio botao. Antes ele continuava "Fazer pedido" e um
           * segundo toque nao fazia nada — o foco so pulava de volta.
           */
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            disabled={couponBusy || sending || transactionState !== "idle"}
            onClick={() => void removeFailedCoupon(!isCardOnline)}
          >
            <span className="shop-checkout-cta-label">{couponBusy ? tco.removing : isCardOnline ? tco.reviewWithout : tco.orderWithout}</span>
            <span className="shop-bar__sep" aria-hidden="true">·</span>
            <strong className="shop-price"><PriceTicker value={money(withoutCouponCents, store)} /></strong>
          </button>
        ) : couponPending && couponBlockVisible ? (
          /*
           * CUPOM ESCOLHIDO SEM VEREDITO: o botao de pedir espera a cotacao
           * que pergunta por ele (02/10/2026). Com cotacao no ar, so diz que
           * esta conferindo; sem resposta (a rede caiu), confere de novo.
           */
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            disabled={locked || sending || couponChecking}
            onClick={() => void recheckCoupon()}
          >
            {couponChecking || couponBusy ? tco.checkingShort : tco.recheck}
          </button>
        ) : discountNeedsRefresh ? (
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            disabled={locked || sending}
            onClick={async () => {
              setCouponBusy(true);
              try {
                await onApplyCoupon(couponCode);
              } finally {
                setCouponBusy(false);
              }
            }}
          >
            {t.coupon.refresh}
          </button>
        ) : (
          <button
            type="submit"
            className="shop-btn shop-btn--primary"
            /* Loja fechada (ou de estado desconhecido) bloqueia o envio. */
            disabled={
              sending || locked || submitBlockedByClosed || cart.count === 0
            }
            data-busy={sending || transactionState !== "idle" ? "true" : undefined}
          >
            <span className="shop-checkout-cta-label">{transactionState === "recovering"
              ? t.checkout.recoveringOrder
              : sending
                ? t.checkout.submitting
                : /*
                   * O verbo vem da forma de pagamento REAL que vai no corpo
                   * (`effectiveIntent`), e não da que o cliente tocou:
                   * `coerceIntent` pode ter rebaixado Pix online quando a
                   * loja deixou de aceitá-lo no meio do preenchimento, e a
                   * CTA prometeria uma cobrança que não vai acontecer.
                   */
                  effectiveIntent === "PIX_ONLINE" ? tx.checkout.pixCTA
                  : effectiveIntent === "CARD_ONLINE" ? tx.checkout.cardCTA
                  : "Fazer pedido"}</span>
            {/* O separador do mockup ("Pagar · R$ 21,60"): o verbo e o valor
                andam juntos, centrados — nao mais justificados nas pontas. */}
            <span className="shop-bar__sep" aria-hidden="true">
              ·
            </span>
            {/* O preço do CTA em TICKER e no papel de preço: sacola mexida,
                cupom aplicado, taxa cotada — os dígitos que mudaram rolam e
                o verbo fica parado. `formattedTotal` continua sendo a única
                string autoritativa (o `.shop-sr` do ticker a carrega). */}
            <strong className="shop-price">
              <PriceTicker value={formattedTotal} />
            </strong>
          </button>
        )}
        {/* A linha de seguranca do mockup (.secure), so quando o CTA real de
            pagar/enviar esta no slot — sob um bloqueio ela prometeria um
            processamento que nao vai acontecer. */}
        {minimum.reached &&
        !maximumBlocked &&
        addressReady &&
        effectiveIntent !== null ? (
          <p className="shop-bar__secure" data-guard={captchaKey && readyToSend ? captchaWarmth : undefined}>
            {paymentTimingNote(effectiveIntent, !delivering)}
          </p>
        ) : null}
      </div>
    </div>
  );

  // ETAPAS v2: o bloco do cupom so fica NA PAGINA quando tem algo a dizer (recusado, conferindo,
  // desatualizado, desconto da casa); digitar o codigo e na folha da linha "Cupom".
  const couponInline = steps && Boolean(couponFailure || couponRefusal || couponSelection.kind === "pending" || couponSelection.kind === "refused"
    || couponStale || discountNeedsRefresh || couponReview || couponRechecked
    || (deliveryQuote?.coupon?.applied && couponSelection.kind === "none" && totals.discountCents > 0));
  if (cart.count === 0 && !locked && !cardPage) {
    return (
      <main id="conteudo-principal" className="shop-co shop-co--v5 shop-co--empty" aria-labelledby="checkout-title">
        <header className="shop-co__head">
          <button type="button" className="shop-co__back" onClick={onBack} aria-label={t.checkout.back}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.4 4.8l-7.2 7.2 7.2 7.2" /></svg>
          </button>
          <div><h1 id="checkout-title" data-step-title tabIndex={-1}>{CHECKOUT_COPY.emptyTitle}</h1></div>
        </header>
        <div className="shop-co__emptybox">
          <span aria-hidden="true"><Icon name="bag" /></span>
          <p>{CHECKOUT_COPY.emptyHint}</p>
          <button type="button" className="shop-btn shop-btn--primary" onClick={onBack}>{CHECKOUT_COPY.emptyAction}</button>
        </div>
      </main>
    );
  }

  return (
    <form
      ref={checkoutLayoutRef}
      id="conteudo-principal"
      role="main"
      aria-labelledby={cardPage ? "card-title" : "checkout-title"}
      className="shop-co shop-co--v5"
      data-screen={cardPage ? "card" : "checkout"}
      data-checkout-step={steps ? currentStep : undefined}
      data-step-dir={steps && stepBack ? "back" : undefined}
      data-checkout-flow={!wide && !cardPage && (footerInFlow || contentNeedsFlow) ? "true" : undefined}
      onSubmit={(event) => {
        if (cardPage) { event.preventDefault(); return; }
        if (steps && currentStep < 2) { event.preventDefault(); advanceStep(); return; }
        void handleSubmit(event);
      }}
      noValidate
    >
      <header className="shop-co__head" hidden={cardPage}>
        <button
          type="button"
          className="shop-co__back"
          onClick={() => steps && currentStep > 0 ? changeStep((currentStep - 1) as CheckoutStep) : onBack()}
          disabled={locked}
          aria-label={t.checkout.back}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14.4 4.8l-7.2 7.2 7.2 7.2" />
          </svg>
        </button>
        <div>
          <h1 id="checkout-title" data-step-title="checkout" tabIndex={-1} ref={titleRef}>
            {tx.checkout.title}
          </h1>
          <p>
            {/* REDE · FILIAL, como a lei da pagina unica (L:431 desenha
                `ck.stepLabel`, e L:1302 o define como "MaWall Peixaria · " +
                filial) — a mesma expressao da entrada (`EntryHero`). A R3 tinha
                trocado por so a filial (m33); a revisao de UX da R3 (m1) mostrou
                que a lei desta tela, ao contrario da sacola e do balcao, escreve
                a rede. O caso "Fishop" que motivou o m33 era dado (rotulo da
                filial), nao codigo. */}
            {steps ? tx.checkout.step(currentStep + 1) : `${brandLine(store)} · ${CHECKOUT_COPY.count(cart.count)}`}
          </p>
        </div>
        {/* Os chips de etapa do desktop (mockup Tela 05): "Sacola ✓ · 2
            Pagamento". Só existem acima de 62rem — no celular a tela É a
            etapa e o título já a nomeia. */}
        <ol className="shop-co__steps" hidden={steps}>
          <li className="is-done">
            <Icon name="check" />
            {t.checkout.stepBag}
          </li>
          <li aria-current="step">
            <span className="shop-co__stepnum">2</span>
            {t.checkout.stepPayment}
          </li>
        </ol>
      </header>
      {steps && !cardPage ? <CheckoutSteps step={currentStep} disabled={locked} onChange={changeStep} /> : null}

      <div className="shop-co__grid">
        <div className="shop-co__main">
          {/* Resumo recolhivel: no mobile ele fica no topo mas fechado, porque
              o cliente acabou de ver a sacola e o que ele quer agora e pagar. */}
          {/* O único dos blocos que ficava sem cartão (B-06): entra no mesmo
              `.shop-co__block` dos vizinhos, e a legend assume a gramática de
              título dos blocos — uma tela, uma voz. O modificador `--tight`
              existe por GEOMETRIA MEDIDA, não por gosto: cada pixel de altura
              acrescentado antes do link de privacidade empurra o primeiro
              controle curto da coluna para a janela em que a barra fixa o
              engole inteiro no scroll-top (sonda de cobertura do gate,
              390x844) — ver shop-rodada2.css. */}
          <section className="shop-co__block shop-co__block--tight shop-checkout-receive" hidden={cardPage || (steps && currentStep !== 0)}>
            {steps ? <ReceiveChoice
              title={tx.steps.receiveTitle}
              value={fulfillment}
              available={store?.fulfillment ?? null}
              disabled={locked}
              rows={{
                PICKUP: { label: tx.steps.pickup, detail: tx.steps.ready(clockWindow(homeEta(store, "PICKUP").min, homeEta(store, "PICKUP").max, now, store.locale)), price: tx.steps.free, free: true },
                DELIVERY: { label: tx.steps.delivery, detail: tx.steps.arrives(clockWindow(homeEta(store, "DELIVERY").min, homeEta(store, "DELIVERY").max, now, store.locale)),
                  price: deliveryQuote?.delivery.withinRange ? (deliveryQuote.delivery.feeCents > 0 ? money(deliveryQuote.delivery.feeCents, store) : tx.steps.free) : null,
                  free: Boolean(deliveryQuote?.delivery.withinRange && deliveryQuote.delivery.feeCents === 0) },
              }}
              onChange={onFulfillmentChange}
            /> : <FulfillmentPicker
              value={fulfillment}
              available={store?.fulfillment ?? null}
              disabled={locked}
              blockTitle
              title="Como receber"
              details={{ PICKUP: tx.checkout.etaChoice(homeEta(store, "PICKUP").min, homeEta(store, "PICKUP").max, true), DELIVERY: deliveryQuote?.delivery.withinRange && deliveryQuote.delivery.feeCents > 0 ? tx.checkout.etaFee(homeEta(store, "DELIVERY").min, homeEta(store, "DELIVERY").max, money(deliveryQuote.delivery.feeCents, store)) : tx.checkout.etaChoice(homeEta(store, "DELIVERY").min, homeEta(store, "DELIVERY").max, Boolean(deliveryQuote?.delivery.withinRange)) }}
              onChange={onFulfillmentChange}
            />}
            {!delivering && store.addressLabel ? <div className="shop-checkout-pickup">
              <Icon name="pin" /><div><strong>{shortAddress(store.addressLabel)}</strong><p>{steps ? tx.steps.storeAddress : tx.checkout.pickupReady(homeEta(store, "PICKUP").min, homeEta(store, "PICKUP").max)}</p></div>
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.location ? `${store.location.latitude},${store.location.longitude}` : store.addressLabel)}`}
                target="_blank" rel="noreferrer" aria-label={tx.checkout.routeLabel(store.branchLabel ?? store.name)}>{tx.checkout.route}</a>
            </div> : null}
            {delivering && onSelectAddress && savedAddresses.length ? <SavedAddressChoices addresses={savedAddresses} selected={deliveryForm} disabled={locked} onSelect={onSelectAddress} onNew={onNewAddress ?? onEditAddress} /> : null}
            {/*
             * O ENDERECO DENTRO DE "COMO RECEBER" (prototipo v6): o convite
             * tracejado "Para onde levamos?" sem endereco, e a rua CONFIRMADA
             * pela cotacao, em verde, com "Trocar", quando ha. Era um bloco a
             * parte com titulo proprio — a mesma pergunta em dois cartoes.
             */}
            {delivering ? (
              <div className="shop-checkout-address" aria-label={t.checkout.addressTitle} role="group">
                <AddressSummary
                  street={deliveryQuote && deliveryForm ? `${deliveryQuote.address.street || deliveryQuote.address.district}, ${deliveryForm.withoutNumber ? "S/N" : deliveryForm.number}` : null}
                  detail={deliveryQuote && deliveryForm ? [deliveryQuote.address.district, deliveryForm.complement, deliveryForm.reference].filter(Boolean).join(" · ") : null}
                  near={deliveryQuote && deliveryForm && deliveryQuote.delivery.distanceMeters > 0 ? ADDRESS_COPY.mapNear((deliveryQuote.delivery.distanceMeters / 1000).toFixed(1).replace(".", ","), deliveryQuote.delivery.etaMinutes) : null}
                  disabled={locked}
                  onChange={onEditAddress}
                  changeClassName="shop-co__alter"
                />
                {!deliveryQuote || !deliveryForm ? <p className="shop-sr">{t.checkout.needAddress}</p> : null}
              </div>
            ) : null}
          </section>

          {steps && currentStep === 2 && !cardPage ? <CheckoutReview rows={[
            { key: "receive", icon: delivering ? "pin" : "bag", label: tx.checkout.receive, step: 0,
              title: delivering ? tx.steps.arrives(clockWindow(homeEta(store, "DELIVERY").min, homeEta(store, "DELIVERY").max, now, store.locale))
                : tx.steps.ready(clockWindow(homeEta(store, "PICKUP").min, homeEta(store, "PICKUP").max, now, store.locale)),
              detail: delivering
                ? (deliveryQuote && deliveryForm ? `${deliveryQuote.address.street || deliveryQuote.address.district}, ${deliveryForm.withoutNumber ? "S/N" : deliveryForm.number}` : tx.checkout.deliveryReview)
                : tx.steps.pickupAt(store.addressLabel ? shortAddress(store.addressLabel) : store.branchLabel ?? store.name) },
            { key: "contact", icon: "person", label: tx.checkout.contact, step: 0, title: name.trim() || tx.checkout.contact, detail: phone },
            { key: "payment", icon: effectiveIntent === "PIX_ONLINE" ? "pix" : isCash ? "cash" : "machine", label: t.checkout.stepPayment, step: 1,
              title: effectiveIntent ? paymentLabelOf(effectiveIntent, !delivering) : t.payment.noneAvailable,
              detail: isCash ? (needsChange && tendered.trim() ? tx.steps.changeFor(tendered.trim()) : needsChange === false ? tx.steps.noChange : undefined)
                : effectiveIntent === "CARD_ON_DELIVERY" ? (terminalCardKind === "DEBIT" ? tx.payment.debit : tx.payment.credit) : undefined },
          ]} disabled={locked} onChange={changeStep} /> : null}

          {/*
            QUEM VAI RECEBER (prototipo v6): o 2o bloco, ANTES do pagamento — e
            a ordem em que a pessoa pensa (como chega, para quem, como paga).
            O resumo com os itens e o total saiu daqui para o fim da pagina,
            depois do pagamento (ver `checkout-contact-title`, abaixo).
          */}
          <section
            className="shop-co__block shop-checkout-who"
            aria-labelledby="checkout-who-title"
            hidden={cardPage || (steps && (currentStep !== 0 || accountMissing))}
          >
            <h2 id="checkout-who-title" className="shop-co__blocktitle">
              {steps ? (fulfillment === "PICKUP" ? tx.steps.whoPickup : tx.steps.who) : fulfillment === "PICKUP" ? CHECKOUT_COPY.whoPickup : CHECKOUT_COPY.who}
            </h2>
            {showContactSummary ? (
              <div className="shop-co__contact-summary">
                <span className="shop-co__avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "C"}</span>
                <div>
                  <strong>{name.trim() || "Sua conta"}</strong>
                  <p>{phone}</p>
                </div>
                <button
                  type="button"
                  className="shop-co__contact-edit"
                  disabled={locked}
                  onClick={() => {
                    patchDraft({ contactConfirmed: false });
                    setContactEditing(true);
                    requestAnimationFrame(() => phoneRef.current?.focus());
                  }}
                >
                  {t.checkout.alter}
                </button>
              </div>
            ) : null}
            {/*
              SEM BOTAO "CONFIRMAR" (pedido do dono, 19/11/2026: menos coisa na tela). Com WhatsApp e nome
              validos, o bloco se recolhe sozinho no resumo quando a pessoa SAI dele; "Alterar" reabre. Um
              toque dentro do bloco (a caixa "Lembrar", que no iPhone nao recebe foco) nao conta como saida.
            */}
            <div
              hidden={showContactSummary}
              onPointerDown={() => { contactTouchedAt.current = Date.now(); }}
              onBlur={(event) => {
                const box = event.currentTarget;
                if (locked || !phoneValid || !nameValid || box.contains(event.relatedTarget as Node | null)) return;
                window.setTimeout(() => {
                  if (box.contains(document.activeElement) || Date.now() - contactTouchedAt.current < 600) return;
                  patchDraft({ contactConfirmed: true });
                  setContactEditing(false);
                }, 250);
              }}
            >
              {/* Os dois campos num envelope proprio (Tela 05): empilhados no
                celular, lado a lado no desktop — o wrapper e quem decide. */}
              <div className="shop-co__fields">
                <label className="shop-field" data-ok={phoneValid ? "true" : undefined}>
                  <span className="shop-field__label">
                    {CHECKOUT_COPY.phone}
                  </span>
                  <input
                    ref={phoneRef}
                    type="tel"
                    inputMode="tel"
                    enterKeyHint="next"
                    autoComplete="tel"
                    value={phone}
                    maxLength={16}
                    disabled={locked || customerAccount !== null}
                    onChange={(event) =>
                      setPhone(maskPhone(event.target.value))
                    }
                    onBlur={() => setTouched((c) => ({ ...c, phone: true }))}
                    placeholder="(11) 98765-4321"
                    aria-invalid={
                      touched.phone && !phoneValid ? "true" : undefined
                    }
                    aria-describedby="phone-help"
                  />
                  <span className="shop-field__hint" id="phone-help">
                    {touched.phone && !phoneValid ? (
                      <span className="shop-field__error" role="alert">
                        {t.errors.phone}
                      </span>
                    ) : (
                      <span className="shop-co__phoneok">{CHECKOUT_COPY.phoneHint}</span>
                    )}
                  </span>
                </label>

                <label className="shop-field" data-ok={nameValid && name.trim() ? "true" : undefined}>
                  <span className="shop-field__label">
                    {t.checkout.nameLabel}
                  </span>
                  <input
                    ref={nameRef}
                    type="text"
                    autoComplete="name"
                    enterKeyHint="done"
                    value={name}
                    maxLength={80}
                    disabled={locked}
                    onChange={(event) => setName(event.target.value)}
                    onBlur={() => setTouched((c) => ({ ...c, name: true }))}
                    placeholder={t.checkout.namePlaceholder}
                    aria-invalid={
                      touched.name && !nameValid ? "true" : undefined
                    }
                  />
                  {touched.name && !nameValid ? (
                    <span className="shop-field__error" role="alert">
                      {t.errors.name}
                    </span>
                  ) : null}
                </label>
              </div>

              {steps ? <p className="shop-co__whynote">{tx.steps.whyPhone}</p> : null}
              <label className="shop-field" hidden={customerAccount !== null}>
                <span className="shop-co__forget">
                  <input
                    type="checkbox"
                    checked={rememberCustomer}
                    disabled={locked}
                    onChange={(event) =>
                      onRememberCustomer(event.target.checked)
                    }
                  />
                  <span>{t.checkout.rememberData}</span>
                </span>
                <span className="shop-field__hint">
                  {t.checkout.rememberDataHint}
                </span>
              </label>
            </div>
          </section>

          <section className="shop-co__block shop-checkout-payment" hidden={steps && currentStep !== 1 && !cardPage}>
            <h2 className="shop-co__blocktitle">{steps ? tx.steps.payTitle : CHECKOUT_COPY.pay}</h2>

            {/*
              CADA FORMA EXPANDE INLINE, sob o próprio card (Onda 3): o troco
              sob "Dinheiro", o formulário sob "Cartão agora", a explicação sob
              "Pix agora". Antes os três nasciam DEPOIS da lista inteira — quem
              escolhia dinheiro no primeiro card via a pergunta do troco
              aparecer quatro cards abaixo, fora da vista.

              O troco se conta sobre o total COM a taxa: perguntar sobre o
              subtotal faria o entregador chegar com a conta errada na mão.

              O FORMULARIO DE CARTAO continua sob demanda: revelação
              progressiva (dezesseis dígitos antes de saber a forma é o que faz
              um checkout curto parecer um cadastro) e um pedaço carregado à
              parte, com `Suspense` cobrindo a janela entre o toque e o código
              chegar. `online.card` só falta se a política veio de um caminho
              que não monta a metade do cartão; nesse mundo `CARD_ONLINE` nem
              entra na lista, então a guarda é de tipo, não caso real.
            */}
            <PaymentSelector
              value={effectiveIntent}
              onChange={(next) => {
                setIntent(next);
                // A recusa do cartao responde pela forma que falhou; outra
                // escolha encerra a conversa.
                setCardRefusal(null);
                // Trocar de forma limpa o troco: manter "pago com 100" depois
                // de escolher cartao mandaria um valor sem sentido no ticket.
                if (next !== "CASH_ON_DELIVERY") {
                  setNeedsChange(null);
                  setTendered("");
                }
                /*
                 * O PEDACO DO CARTAO COMECA A VIR NO TOQUE, e nao quando o
                 * formulario monta. Sao alguns quadros de diferenca em rede
                 * boa e segundos numa ruim — e o segundo caso e exatamente o
                 * cliente que ja esta impaciente no passo do pagamento.
                 */
                if (next === "CARD_ONLINE") {
                  prefetchCardForm();
                  // Sem a conta exigida a pagina do cartao vira a ENTRADA (App):
                  // o toque em "Cartao" nao pode levar a pessoa para outra tela
                  // sem aviso — a linha "Entre para pagar com cartao" diz o
                  // porque e oferece o botao (onda R3, m36).
                  if (!accountMissing) onCardPageChange?.(true);
                }
              }}
              pickup={!delivering}
              online={online}
              currency={store.currency}
              locale={store.locale}
              disabled={locked}
              // O card em erro só depois de uma DECISÃO de troco: pintar de
              // perigo enquanto a pergunta nem foi respondida seria gritar
              // por nada — a falta de resposta já bloqueia no submit.
              expansionError={
                isCash &&
                needsChange !== null &&
                changeError !== null &&
                // "Sim, preciso" com o campo ainda vazio nao e erro: o
                // cliente acabou de responder e vai digitar ou tocar num valor.
                (needsChange === false || tendered.trim() !== "")
              }
              expansion={
                isCash ? (
                  <CashChangeField
                    totalCents={totalCents}
                    maxChangeCents={maxChangeCents}
                    currency={store.currency}
                    locale={store.locale}
                    needsChange={needsChange}
                    tendered={tendered}
                    onNeedsChange={setNeedsChange}
                    onTendered={setTendered}
                    error={changeError}
                    revealError={error?.title === changeError}
                    disabled={locked}
                  />
                ) : effectiveIntent === "CARD_ON_DELIVERY" ? (
                  <fieldset className="shop-change" disabled={locked}>
                    <legend>{tx.payment.terminalKind}</legend>
                    <div className="shop-change__choice">
                      <label className={terminalCardKind !== "DEBIT" ? "is-on" : ""}>
                        <input type="radio" name="terminal-card-kind" value="CREDIT" checked={terminalCardKind !== "DEBIT"}
                          onChange={() => patchDraft({ terminalCardKind: "CREDIT" })} />
                        <span>{tx.payment.credit}</span>
                      </label>
                      <label className={terminalCardKind === "DEBIT" ? "is-on" : ""}>
                        <input type="radio" name="terminal-card-kind" value="DEBIT" checked={terminalCardKind === "DEBIT"}
                          onChange={() => patchDraft({ terminalCardKind: "DEBIT" })} />
                        <span>{tx.payment.debit}</span>
                      </label>
                    </div>
                  </fieldset>
                ) : isCardOnline && accountMissing ? (
                  /*
                   * CONTA EXIGIDA, AINDA SEM CONTA: os campos do provedor nao
                   * montam (o cartao salvo e a carteira sao da conta), e a
                   * linha diz por que, com a entrada a um toque.
                   */
                  <p className="shop-pay__note shop-co__signin-card">
                    {tx.checkout.signInForCard}{" "}
                    <button type="button" className="shop-co__alter" disabled={locked} onClick={() => onBeforePayment?.()}>
                      {tx.checkout.signIn}
                    </button>
                  </p>
                ) : isCardOnline && online.card && !accountMissing && !accountBusy ? (
                  <Suspense
                    fallback={
                      /* A GEOMETRIA dos secure-fields (B-03): número, a linha
                         validade+CVC e o titular — os mesmos campos, no mesmo
                         lugar, para o formulário real entrar sem salto. */
                      <div className="shop-skel-block" aria-busy="true">
                        <div className="shop-skeleton shop-skeleton--label" />
                        <div className="shop-skeleton shop-skeleton--field" />
                        <div className="shop-skel-row">
                          <div className="shop-skeleton shop-skeleton--field" />
                          <div className="shop-skeleton shop-skeleton--field" />
                        </div>
                        <div className="shop-skeleton shop-skeleton--label" />
                        <div className="shop-skeleton shop-skeleton--field" />
                        <span className="shop-sr" role="status">
                          {t.a11y.loading}
                        </span>
                      </div>
                    }
                  >
                    {customerAccount ? <AccountCardPaymentForm
                      key={`${customerAccount.customerContextRef}:${cardFormKey}`}
                      account={customerAccount}
                      slug={store.slug}
                      ref={cardRef}
                      policy={online.card}
                      totalCents={totalCents}
                      currency={store.currency}
                      locale={store.locale}
                      disabled={locked}
                      cardPage={cardPage}
                      onCardPageChange={onCardPageChange}
                      onPreparedChange={setCardPrepared}
                      branchLabel={store.branchLabel ?? store.name}
                    /> : <CardPaymentForm
                      key={cardFormKey}
                      ref={cardRef}
                      policy={online.card}
                      totalCents={totalCents}
                      currency={store.currency}
                      locale={store.locale}
                      disabled={locked}
                      cardPage={cardPage}
                      onCardPageChange={onCardPageChange}
                      onPreparedChange={setCardPrepared}
                      branchLabel={store.branchLabel ?? store.name}
                    />}
                  </Suspense>
                ) : effectiveIntent === "PIX_ONLINE" ? (
                  <p className="shop-pay__note">
                    {t.payment.pixOnlineExpanded}
                  </p>
                ) : null
              }
            />
            {/* O teto de troco da LOJA, dito antes da pergunta (prototipo v6):
                o mesmo `changeLimitFor` que a regra do envio usa. Com "Sim,
                preciso" aberto o campo ja diz o teto — nao repete. */}
            {isCash && maxChangeCents > 0 && needsChange !== true ? (
              <p className="shop-co__changecap">{CHECKOUT_COPY.changeCap(money(maxChangeCents, store))}</p>
            ) : null}
          </section>

          {/*
            O CUPOM (D1).
            =============
            SÓ APARECE ONDE FUNCIONA, e a condição é medida em vez de suposta:
            `serverUnderstandsCoupons` confere se a API devolveu o ECO do
            subtotal que esta tela mandou. Uma rota que ainda não repassa o
            campo devolve zero, e nesse mundo o campo fica escondido — porque um
            campo de cupom que responde "não foi possível aplicar" para TODO
            código, inclusive os válidos, faz o cliente concluir que a promoção
            que ele viu no Instagram é mentira da loja. No dia em que a rota
            passar a repassar, ele acende sozinho.

            A capacidade vale para a cotação da modalidade atual. Retirada e
            entrega mantêm tokens separados; taxa zero ou endereço vazio nunca
            são usados para inferir suporte.
          */}
          {couponBlockVisible && (!steps || couponInline || extraSheet === "coupon") ? (
            <CouponPlace sheet={steps && extraSheet === "coupon"} onClose={() => { setExtraSheet(null); setCouponRefused(false); }}>
            <section className="shop-co__block shop-co__discount" hidden={!couponBlockShown}>
              {deliveryQuote?.coupon?.applied &&
              couponSelection.kind === "none" &&
              totals.discountCents > 0 ? (
                <p className="shop-note" role="status">
                  <Icon name="check" /> {t.coupon.automatic} · −
                  {money(totals.discountCents, store)}
                </p>
              ) : null}
              {deliveryQuote?.coupon?.applied &&
              deliveryQuote.coupon.rule &&
              deliveryQuote.coupon.rule.minSubtotalCents > 0 ? (
                <p className="shop-field__hint" role="status">
                  {cart.subtotalCents <
                  deliveryQuote.coupon.rule.minSubtotalCents
                    ? t.coupon.missing(
                        money(
                          deliveryQuote.coupon.rule.minSubtotalCents -
                            cart.subtotalCents,
                          store,
                        ),
                      )
                    : t.coupon.minimum(
                        money(
                          deliveryQuote.coupon.rule.minSubtotalCents,
                          store,
                        ),
                      )}
                </p>
              ) : null}
              {discountNeedsRefresh ? (
                <p className="shop-note" role="status">
                  {t.coupon.refreshHint}
                </p>
              ) : null}
              {couponStale ? (
                <p ref={couponStaleRef} tabIndex={-1} className="shop-note" role="status">{couponChecking || couponBusy ? tco.staleChecking : ta.coupon.stale}</p>
              ) : couponRechecked && couponSelection.kind === "applied" ? (
                <p className="shop-note" role="status">{tco.rechecked(couponSelection.code, formattedTotal)}</p>
              ) : null}
              {couponFailure ? (
                /*
                 * O CUPOM NAO VALE PARA ESTE PEDIDO e a pessoa tocou em pedir
                 * (recusado na cotacao, ou 422 no envio): nada nasceu e nada
                 * foi cobrado. Duas saidas, as duas tirando o cupom: so
                 * remover, ou remover e fazer o pedido pelo total que o
                 * proprio botao mostra.
                 */
                <CouponRefusalNotice refusal={couponFailure} disabled={couponBusy || sending} onRemove={() => void removeFailedCoupon(false)}>
                  <p className="shop-sr" role="alert">{ta.coupon.refused(couponFailure.code, couponRefusalText(couponFailure.reason)).replace(/([^.!?])$/, "$1.")} {tco.fixHint(isCardOnline)}</p>
                  <button ref={couponFixRef} type="button" className="shop-btn shop-btn--primary shop-coupon-refusal__fix"
                    disabled={couponBusy || sending || transactionState !== "idle"}
                    onClick={() => void removeFailedCoupon(!isCardOnline)}>
                    {couponBusy ? tco.removing : <>
                      <span className="shop-coupon-refusal__fixlabel">{isCardOnline ? tco.removeAndReview : tco.removeAndOrder}</span>{" "}
                      <span className="shop-bar__sep" aria-hidden="true">·</span>{" "}
                      <strong className="shop-price">{money(withoutCouponCents, store)}</strong>
                    </>}
                  </button>
                </CouponRefusalNotice>
              ) : couponRefusal ? (
                /*
                 * RECUSADO NA COTACAO (o login da conta que ja pediu, a
                 * modalidade nova, o valor minimo): o codigo fica a vista com
                 * "Nao aplicado" e o motivo, nunca com "aplicado".
                 */
                <CouponRefusalNotice refusal={couponRefusal} disabled={locked}
                  onRemove={() => { void removeCoupon(); setCouponDraft(""); setCouponRefused(false); }} />
              ) : couponSelection.kind === "pending" ? (
                /*
                 * ESCOLHIDO, AINDA SEM VEREDITO (pop-up, lista, banner, ou
                 * reperguntado depois do login/da troca de modalidade): nada de
                 * desconto na conta enquanto o token nao o carregar.
                 */
                <CouponPendingNotice code={couponSelection.code}
                  text={delivering && !deliveryQuote ? tco.pendingAddress(couponSelection.code)
                    : couponChecking || couponBusy ? tco.checking(couponSelection.code) : tco.pendingRetry(couponSelection.code)}
                  disabled={locked}
                  // m5: na revisao o rodape ja e "Conferir cupom"; o do cartao
                  // so aparece nas etapas em que o rodape e "Continuar".
                  onRetry={couponChecking || couponBusy || (delivering && !deliveryQuote) || !steps || currentStep === 2 ? undefined : () => void recheckCoupon()}
                  onRemove={() => { void removeCoupon(); setCouponDraft(""); setCouponRefused(false); }} />
              ) : null}
              {couponReview ? (
                <p className="shop-note" role="status">{tco.reviewCard(formattedTotal)}</p>
              ) : null}
              {couponFailure || couponSelection.kind === "refused" || couponSelection.kind === "pending" ? null
                : couponSelection.kind === "applied" && deliveryQuote?.coupon?.applied ? (
                /*
                 * APLICADO = CHIP REMOVÍVEL, com o código E o desconto. O
                 * chip é a prova visual de que o código pegou; o valor ao
                 * lado é o que ele valeu — sem ele o cliente confere a conta
                 * procurando a diferença.
                 */
                <>
                  <h2 className="shop-co__blocktitle">{t.coupon.title}</h2>
                  <p className="shop-coupon-chip">
                    {/* A prova de que o código PEGOU (B-12): o check é a
                        resposta visual; o valor ao lado é quanto valeu. */}
                    <Icon name="check" />
                    <span className="shop-coupon-chip__code">
                      {deliveryQuote.coupon.code ?? couponCode}
                    </span>
                    {totals.discountCents > 0 ? (
                      <span className="shop-coupon-chip__value">
                        −{money(totals.discountCents, store)}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      aria-label={t.coupon.remove}
                      disabled={couponBusy || sending || locked}
                      onClick={async () => {
                        setCouponBusy(true);
                        setCouponRefused(false);
                        try {
                          const ok = await removeCoupon();
                          if (ok) setCouponDraft("");
                          setCouponRefused(!ok);
                        } finally {
                          setCouponBusy(false);
                        }
                      }}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6" />
                      </svg>
                    </button>
                  </p>
                  {/*
                    O 1o PEDIDO E CONFERIDO PELO TELEFONE NO ENVIO (revisao de UX
                    da onda R0, B4). A conta por senha nao consulta o telefone
                    antes (seria um oraculo sobre o historico de outra pessoa);
                    dito aqui, a recusa no "Fazer pedido" de quem ja pediu com o
                    mesmo numero noutro aparelho nao chega de surpresa.
                  */}
                  {store?.welcomeCoupon?.firstOrderOnly && store.welcomeCoupon.code === couponSelection.code ? (
                    <p className="shop-field__hint">{tco.welcomeNote}</p>
                  ) : null}
                </>
              ) : !couponOpen ? (
                // COLAPSADO: uma linha, um convite. Quem não tem cupom lê e
                // passa; quem tem toca e o campo abre no lugar.
                <button
                  type="button"
                  className="shop-co__couponopen"
                  aria-expanded="false"
                  disabled={locked}
                  onClick={() => setCouponOpen(true)}
                >
                  {t.coupon.have}
                </button>
              ) : (
                <>
                  <h2 className="shop-co__blocktitle">{t.coupon.title}</h2>
                  <div className="shop-co__coupon">
                    <label className="shop-field">
                      <span className="shop-field__label">
                        {t.coupon.placeholder}
                      </span>
                      <input
                        type="text"
                        inputMode="text"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={32}
                        disabled={locked}
                        value={couponDraft}
                        onChange={(event) => {
                          setCouponDraft(event.target.value.slice(0, 32));
                          // A recusa some ao digitar: mantê-la faria a frase
                          // acusar o código NOVO por causa do anterior.
                          setCouponRefused(false);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="shop-btn shop-btn--ghost"
                      disabled={
                        couponBusy || sending || locked || !couponDraft.trim()
                      }
                      onClick={async () => {
                        setCouponBusy(true);
                        setCouponRefused(false);
                        try {
                          const ok = await onApplyCoupon(couponDraft.trim());
                          setCouponRefused(!ok);
                          if (ok) setExtraSheet(null);
                        } finally {
                          setCouponBusy(false);
                        }
                      }}
                    >
                      {couponBusy ? t.coupon.checking : t.coupon.apply}
                    </button>
                  </div>
                </>
              )}
              {/* Recusa registrada fala pelo cartao acima; esta frase fica para
                  a falha que nao deixou registro (rede, cotacao trocada). */}
              {couponRefused && couponSelection.kind === "none" && !couponFailure ? (
                <p className="shop-field__hint" role="alert">
                  <span className="shop-field__error">{t.coupon.refused}</span>{" "}
                  {t.coupon.refusedHint}
                </p>
              ) : null}
            </section>
            </CouponPlace>
          ) : null}

          {/*
            O RESUMO COM O TOTAL fecha a pagina, depois do pagamento (prototipo
            v6). O id `checkout-contact-title` ficou com ESTE bloco: e nele que
            os contratos acham os itens e os totais ("a revisao compartilha
            itens e totais"), e na revisao das etapas ele continua depois de
            `CheckoutReview`.
          */}
          <section
            className="shop-co__block shop-checkout-summary"
            aria-labelledby="checkout-contact-title"
            hidden={cardPage || (steps && currentStep !== 2)}
          >
            <h2 id="checkout-contact-title" className="shop-co__blocktitle">
              {steps ? tx.steps.bill : tx.checkout.reviewTitle}
            </h2>
            <div className="shop-checkout-bill">
            <div className="shop-checkout-receipt" aria-label={tx.checkout.reviewTitle}>
              {cart.lines.map((line, index) => <div className="shop-checkout-receipt__line" key={index}><span>{line.quantity}×</span><button type="button" disabled={locked} onClick={() => onEditLine(index)} aria-label={tx.checkout.editItem(line.name)}>{line.name}</button><strong>{money(line.priceCents * line.quantity, store)}</strong></div>)}
            </div>
            {summaryTotals}
            </div>
          </section>

          {/*
            "QUER INCLUIR ALGO?" (etapas v2): cupom, CPF na nota e recado em tres linhas iguais; cada
            uma abre uma folha com um campo so. Com aviso de cupom na pagina (recusado, conferindo),
            a linha do cupom sai: quem fala e o aviso, logo acima.
          */}
          {steps && currentStep === 2 && !cardPage ? <section className="shop-co__block shop-checkout-extras" aria-labelledby="checkout-extras-title">
            <h2 id="checkout-extras-title" className="shop-co__blocktitle">{tx.steps.extras}</h2>
            <div className="shop-checkout-extras__list">
              {couponBlockVisible && !couponInline ? <ExtraRow icon="ticket" label={tx.steps.coupon} disabled={locked} onOpen={() => setExtraSheet("coupon")}
                value={couponSelection.kind === "applied" && deliveryQuote?.coupon?.applied ? `${deliveryQuote.coupon.code ?? couponCode}${totals.discountCents > 0 ? ` · −${money(totals.discountCents, store)}` : ""}` : null} /> : null}
              {store.capabilities.fiscalReceipt ? <ExtraRow icon="copy" label={CHECKOUT_COPY.fiscal} disabled={locked} onOpen={() => setExtraSheet("fiscal")}
                value={fiscalRecipientTaxId.trim() || null} /> : null}
              <ExtraRow icon="chat" label={tx.steps.note} disabled={locked} onOpen={() => setExtraSheet("note")} value={note.trim() || null} />
            </div>
          </section> : null}
          {steps && extraSheet === "fiscal" && store.capabilities.fiscalReceipt ? <ExtraSheet title={CHECKOUT_COPY.fiscal}
            filled={Boolean(fiscalRecipientTaxId.trim())} onClose={() => setExtraSheet(null)}
            onRemove={() => { patchDraft({ fiscalRecipientTaxId: "" }); setFiscalTried(false); setExtraSheet(null); }}
            onSave={() => { if (fiscalRecipientTaxId.trim() && !validFiscalRecipient(fiscalRecipientTaxId)) { setFiscalTried(true); fiscalRecipientRef.current?.focus(); return; } setFiscalTried(false); setExtraSheet(null); }}>
            <label className="shop-field">
              <span className="shop-field__label">{tf.optional}</span>
              <input ref={fiscalRecipientRef} type="text" inputMode="numeric" autoComplete="off" maxLength={18} value={fiscalRecipientTaxId} disabled={locked} placeholder="000.000.000-00" aria-describedby="checkout-fiscal-hint"
                aria-invalid={fiscalTried && fiscalRecipientTaxId.trim() && !validFiscalRecipient(fiscalRecipientTaxId) ? "true" : undefined}
                onChange={(event) => patchDraft({ fiscalRecipientTaxId: event.target.value })} />
              {fiscalTried && fiscalRecipientTaxId.trim() && !validFiscalRecipient(fiscalRecipientTaxId) ? <span className="shop-field__error" role="alert">{tf.invalid}</span> : null}
              <span id="checkout-fiscal-hint" className="shop-field__hint">{fulfillment === "DELIVERY" ? tf.deliveryHint : tf.hint}</span>
            </label>
          </ExtraSheet> : null}
          {steps && extraSheet === "note" ? <ExtraSheet title={tx.steps.note} subtitle={t.checkout.noteHint} filled={Boolean(note.trim())}
            onClose={() => setExtraSheet(null)} onSave={() => setExtraSheet(null)} onRemove={() => { setNote(""); setExtraSheet(null); }}>
            <label className="shop-field">
              <span className="shop-field__label">{t.checkout.noteLabel}</span>
              <textarea ref={noteRef} rows={3} value={note} maxLength={280} disabled={locked} placeholder={t.checkout.notePlaceholder}
                onChange={(event) => setNote(event.target.value.slice(0, 280))} />
              <span className="shop-field__hint shop-checkout-extras__count">{note.length}/280</span>
            </label>
          </ExtraSheet> : null}


          {store.capabilities.fiscalReceipt && !steps ? <details className="shop-co__block shop-co__fold shop-co__fiscal" open={fiscalRecipientTaxId ? true : undefined} hidden={cardPage || (steps && currentStep !== 2)}>
            <summary>{CHECKOUT_COPY.fiscal} <small>{CHECKOUT_COPY.optional}</small></summary>
            <label className="shop-field shop-mt-4">
              <span className="shop-field__label">{tf.optional}</span>
              <input ref={fiscalRecipientRef} type="text" autoComplete="off" maxLength={18}
                value={fiscalRecipientTaxId} disabled={locked}
                aria-describedby="checkout-fiscal-hint"
                onChange={(event) => patchDraft({ fiscalRecipientTaxId: event.target.value })} />
              <span id="checkout-fiscal-hint" className="shop-field__hint">{fulfillment === "DELIVERY" ? tf.deliveryHint : tf.hint}</span>
            </label>
          </details> : null}
          {steps ? null : <details
            className="shop-co__block shop-co__optional"
            open={noteOpen}
            hidden={cardPage || (steps && currentStep !== 2)}
            onToggle={(event) => {
              const open = event.currentTarget.open;
              setNoteOpen(open);
              /*
               * O CAMPO ABERTO VEM PARA A VISTA, COM O FOCO (onda R3, X16).
               *
               * No celular o checkout rola dentro de `.shop-co__grid`, com a
               * barra de rolagem escondida pela lei do desenho. Aberta, a
               * observacao nascia inteira ABAIXO da dobra do rolador: a pessoa
               * tocava "Adicionar observacao" e nada mudava na tela. Sem dano
               * visivel o navegador nem apresenta quadro, e o INP do toque so
               * fechava no toque SEGUINTE — 248-264 ms medidos em 390 e 360 px,
               * com 0 ms de script (E1, 03/10/2026: devolvendo a barra o mesmo
               * toque media 32-40 ms). Trazer o campo e focar e a resposta que
               * a pessoa esperava; o teclado abrir e o efeito pedido pelo toque.
               * `preventScroll` no foco porque quem rola e o `scrollIntoView`
               * (o `scroll-padding-block` do rolador da o respiro).
               *
               * So na ABERTURA PELA PESSOA (`!noteOpen`): o `<details>` que ja
               * nasce aberto (rascunho com observacao) tambem dispara `toggle`
               * na montagem, e ali roubar o foco do titulo do passo seria abrir
               * o teclado de quem so voltou ao checkout.
               */
              if (open && !noteOpen && !locked) {
                requestAnimationFrame(() => {
                  const field = noteRef.current;
                  if (!field) return;
                  field.scrollIntoView({ block: "nearest" });
                  field.focus({ preventScroll: true });
                });
              }
            }}
          >
            <summary>{t.checkout.noteOptional}</summary>
            <label className="shop-field shop-mt-4">
              <span className="shop-field__label">{t.checkout.noteLabel}</span>
              <textarea
                ref={noteRef}
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value.slice(0, 280))}
                placeholder={t.checkout.notePlaceholder}
                maxLength={280}
                disabled={locked}
              />
              <span className="shop-field__hint">{t.checkout.noteHint}</span>
            </label>
          </details>}

          {/* Compact notice above the final action; details remain available. */}
          <div className="shop-co__privacybox shop-co__privacybox--compact" hidden={cardPage || (steps && currentStep !== 2)}>
            <CheckoutPrivacyNotice onOpen={() => setPrivacyOpen(true)} />
              {/* O conteudo so EXISTE aberto: fechado, um botao presente e
                  inalcancavel no DOM e exatamente o que a sonda de alcance
                  do gate reprova — nao renderizar diz o que se quer dizer. */}
              {privacyOpen ? (
                <Sheet title={t.checkout.privacyLink} onClose={() => setPrivacyOpen(false)}>
                  {/*
                    O AVISO (versao 2026-10-02), o mesmo componente da conta e
                    da entrada. Antes de 02/09 havia UMA frase aqui; ate 02/10
                    eram cinco linhas que diziam "nao usados para propaganda"
                    ao lado da caixa de novidades do cadastro. `controller`
                    nulo so acontece com o perfil ainda carregando — e ali o
                    cartao inteiro nem aparece. A nota sobre ESTE APARELHO
                    saiu daqui: o aviso novo ja a diz ("Este aparelho: ... 30
                    dias"), e dizer duas vezes era o cartao gigante de 28/08.
                  */}
                  {/* O QUE VALE NESTE APARELHO vem ANTES da linha da versao, com
                      titulo, como os outros blocos (UX da R1, m5): no fim, sem
                      titulo, depois da versao, ele parecia um rodape. */}
                  {controller ? <PrivacyNotice controller={controller}><section><h3>{customerAccount ? "Sua conta" : "Neste aparelho"}</h3>
                  {customerAccount ? <p className="shop-field__hint">Seus pedidos e endereços ficam vinculados à sua conta nesta rede. Você pode sair da conta pelo menu Conta.</p> : null}
                  {customerAccount ? null : forgotten ? (
                    <p className="shop-field__hint" role="status">
                      {t.checkout.forgetDataDone}
                    </p>
                  ) : (
                    <p className="shop-co__forget">
                      <span>{t.checkout.forgetDataHint}</span>
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => {
                          setName("");
                          setPhone("");
                          setForgotten(true);
                          updateDraft(createCheckoutDraft());
                          onForget();
                        }}
                      >
                        {t.checkout.forgetData}
                      </button>
                    </p>
                  )}</section></PrivacyNotice> : null}
                </Sheet>
              ) : null}


          </div>

          {/*
            Isca. Fora da tela e fora do foco: gente não preenche, robô
            preenche tudo. `aria-hidden` + `tabIndex={-1}` para não atrapalhar
            ninguém.

            SEM O RÓTULO `Website`, e sem rótulo nenhum. Aquela palavra é
            exatamente o que o autofill do navegador procura para preencher o
            campo de site do perfil — e quando ele preenchia, o servidor
            respondia SUCESSO OPACO: token que não resolve e total R$ 0,00. O
            cliente ficava esperando comida que nunca foi pedida. A resposta
            opaca é proposital contra robô e não muda; a defesa possível é toda
            deste lado, e são três: o nome do campo não atrai heurística
            nenhuma, o autofill está desligado, e o total zerado é recusado no
            envio (ver `App.submit`).
          */}
          <div className="shop-honeypot" aria-hidden="true">
            <input
              type="text"
              name="ros-hp"
              tabIndex={-1}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={locked}
              value={trap}
              onChange={(event) => setTrap(event.target.value)}
            />
          </div>

          {cardRefusal ? (
            <div className="shop-error shop-co__cardrefusal" role="alert" ref={cardRefusalRef}>
              <p>
                <strong>{tx.checkout.cardRefused}</strong> {cardRefusal.text}
              </p>
              <div className="shop-co__cardrefusal-actions">
                <button type="button" className="shop-btn shop-btn--primary" disabled={locked} onClick={exitRefusal}>
                  {exitLabel}
                </button>
                {/* Na recusa por VALOR outro cartao recebe a mesma recusa (UX
                    m7 da R3): a saida some. As outras dizem o que fazem (ver
                    `fixRefusal`, acima). */}
                {refusedReason === "AMOUNT" ? null : (
                  <button type="button" className="shop-btn shop-btn--ghost" disabled={locked} onClick={fixRefusal}>
                    {fixLabel}
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="shop-error" role="alert" ref={errorRef}>
              <strong>{error.title}</strong>
              {error.hint ? <> {error.hint}</> : null}
              {/* Erro no envio é o beco sem saída mais caro do fluxo: o cliente
                  já escolheu, já digitou e não tem mais o que tentar sozinho.
                  Só aparece se a filial publicou telefone. */}
              <StoreContact store={store} className="shop-error__contact" />
            </p>
          ) : null}

          {slow ? (
            <p className="shop-co__slow" role="status">
              {t.checkout.slow}
            </p>
          ) : null}
          {transactionState === "unknown" && !captchaPending ? (
            <PaymentOverlay card={isCardOnline} recovery={<div className="shop-error" role="alert">
              <strong>{t.errors.sendUnknown}</strong> {t.errors.sendUnknownHint}
              <div>
                <button
                  type="button"
                  className="shop-btn shop-btn--ghost"
                  onClick={() => void onRecover()}
                >
                  {t.checkout.recoverOrder}
                </button>
              </div>
            </div>} />
          ) : null}
        </div>

        {/* Resumo preso na lateral: no desktop ele acompanha a rolagem, porque
            e a referencia que o cliente consulta enquanto preenche. */}
        <aside className="shop-co__aside" hidden={cardPage}>
          <div className="shop-co__asidepanel">
            <h2 className="shop-co__blocktitle">{t.cart.title}</h2>
            {summary}
            <p className="shop-co__where">
              {paymentTimingNote(effectiveIntent, !delivering)}
              {/* Onde é o balcão. A tela dizia "Retirada no balcão" sem nunca
                  dizer qual, e quem escolhe retirada decide isso AQUI. */}
              {!delivering && store?.addressLabel ? (
                <>
                  <br />
                  {store.addressLabel}
                </>
              ) : null}
            </p>
            {/* No desktop o CTA fecha o painel: total em cima, verbo embaixo,
                grudados na rolagem — não uma faixa perdida no fim da página. */}
            {wide ? submitBar : null}
          </div>
        </aside>
      </div>

      {wide || cardPage ? null : submitBar}
      {sending && !captchaPending ? <PaymentOverlay card={isCardOnline} amount={formattedTotal} /> : null}
    </form>
  );
}

/**
 * A seta do bloqueio que LEVA a algum lugar.
 *
 * Existe para separar, no olho, o bloqueio acionável do bloqueio que só
 * informa: os dois usam o mesmo slot do CTA, e sem um sinal visual o cliente
 * teria de descobrir tocando qual dos dois é.
 */
export function BlockedArrow() {
  return (
    <svg
      className="shop-btn__go"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9.6 6l6 6-6 6" />
    </svg>
  );
}
