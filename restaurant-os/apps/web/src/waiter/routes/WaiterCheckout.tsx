import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  Copy,
  CreditCard,
  Minus,
  Plus,
  QrCode,
  ReceiptText,
  Smartphone,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  ApiError,
  type Bill,
  type BillItem,
  type BillSplit,
  type ExternalPaymentRecord,
  type PaymentCharge,
  type PaymentMethod,
  type TerminalChargeKind,
  type TerminalChargeView,
} from "../../lib/api";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import {
  canOfferPixOnline,
  isPixOnlineUnavailableError,
} from "../../lib/pix-online-capability.js";
import {
  POINT_UNAVAILABLE_ACTION,
  type PointUnavailableReason,
  canOfferTerminalCharge,
  isTerminalDisabledError,
  pointUnavailableReason,
  pointUnavailableTextKey,
  terminalCancelPlan,
  terminalChargeIsDead,
  terminalChargeIsLive,
  terminalChargeMethod,
  terminalChargeNeedsPoll,
} from "../../lib/point-terminal.js";
import { haptic } from "../../lib/haptics";
import {
  isCashRegisterRequired,
  paymentErrorMessageName,
} from "../../lib/payment-error-code";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import {
  EMPTY_CHECKOUT_ANCHOR,
  nextCheckoutAnchor,
  type CheckoutAnchor,
} from "../../lib/waiter-checkout-anchor";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { paymentMethodLabel } from "../../ui/status";
import {
  billRemainingCents,
  money,
  openSessionOf,
  useBillBySession,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";
import { useWaiterDemo } from "../waiter-demo-data";

/*
 * OS METODOS QUE O GARCOM REGISTRA A MAO.
 *
 * `PIX_ONLINE` NAO esta aqui, e a ausencia e deliberada. Estes cinco descrevem
 * dinheiro que ja aconteceu fora do sistema e que alguem esta ANOTANDO; o Pix
 * online e o contrario — e o sistema que emite a cobranca e o provedor que
 * confirma. Coloca-lo nesta lista deixaria o garcom marcar "Pix online" e
 * digitar um valor, ou seja, DECLARAR pago um dinheiro que ninguem viu chegar.
 * Ele mora na secao propria abaixo, onde quem carimba pago e a consulta ao
 * provedor.
 */
const METHODS: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
];

/**
 * Cadencia da pergunta ao provedor enquanto o QR esta na mesa.
 *
 * Tres segundos e o mesmo intervalo do salao (`PaymentPanel`), e a igualdade
 * importa: o garcom e o caixa olham a MESMA cobranca, e duas cadencias
 * diferentes fariam a conta parecer liquidada em um aparelho e pendente no
 * outro por alguns segundos — no exato instante em que alguem pergunta "ja
 * caiu?".
 */
const PIX_POLL_MS = 3_000;

/**
 * As parcelas que a tela oferece no credito.
 *
 * Doze e o teto de propostito: acima disso o provedor cobra taxa por parcela e
 * a maioria dos emissores recusa, e uma opcao que so existe para virar recusa
 * com o cliente de cartao na mao e pior que nao existir. Debito nao aparece
 * aqui porque debito nao parcela — ver o `installments` de `createIntent`.
 */
const TERMINAL_INSTALLMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

type SplitMode = "EQUAL" | "BY_SEAT" | "BY_ITEM";
type ItemAllocation = Record<string, number>;
type SplitRequest = Parameters<typeof api.splitBill>[2];

const SPLIT_MIN = 2;
const SPLIT_MAX = 12;

function amountToInput(cents: number) {
  return formatCurrency(Math.max(0, cents));
}

function unitPriceOf(item: BillItem) {
  return Math.round(item.totalCents / Math.max(1, item.quantity));
}

function hasPaymentHistory(bill: Bill | null) {
  return Boolean(
    bill &&
    (bill.paidCents > 0 ||
      (bill.payments?.length ?? 0) > 0 ||
      (bill.splits ?? []).some((split) => (split.payments?.length ?? 0) > 0)),
  );
}

function findCanonicalRegisteredPayment(
  bill: Bill,
  intent: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
    billSplitId?: string;
  },
  knownPaymentIds: ReadonlySet<string>,
): ExternalPaymentRecord | null {
  const normalizedIntentNote = intent.note?.trim() || null;
  const matching = (bill.payments ?? []).filter(
    (payment) =>
      payment.method === intent.method &&
      (payment.billSplitId ?? null) === (intent.billSplitId ?? null) &&
      (payment.tenderedCents ?? payment.amountCents) === intent.amountCents &&
      (payment.note?.trim() || null) === normalizedIntentNote,
  );
  const unseen = matching.filter((payment) => !knownPaymentIds.has(payment.id));
  return unseen.at(-1) ?? matching.at(-1) ?? null;
}

function canonicalReceiptAmounts(payment: ExternalPaymentRecord) {
  const receivedCents = payment.tenderedCents ?? payment.amountCents;
  return {
    appliedCents: payment.amountCents,
    changeCents:
      payment.changeCents ?? Math.max(0, receivedCents - payment.amountCents),
  };
}

/**
 * O que o garcom le quando o servidor recusa.
 *
 * Cada recusa do caminho de pagamento carrega um `code`. Sem traduzi-lo, a tela
 * mostrava o texto interno do backend ("O comando de pagamento nao esta mais
 * executavel") — verdadeiro, inutil e sem saida para quem esta com o cliente
 * na frente. O `code` vira frase com CAMINHO DE SAIDA; quando o backend nao
 * classificou o motivo, a mensagem dele continua sendo a melhor informacao
 * disponivel e e mostrada como esta.
 */
function paymentErrorText(error: unknown, t: TFunction) {
  const name = paymentErrorMessageName(error);
  if (name) return t(`waiter.checkout.paymentErrors.${name}`);
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return t("waiter.checkout.errors.generic");
}

function demoSplitBill(bill: Bill, request: SplitRequest): Bill {
  const now = new Date().toISOString();
  const base = {
    tenantId: bill.tenantId,
    branchId: bill.branchId,
    billId: bill.id,
  };

  if (request.mode !== "BY_ITEM") {
    const baseCents = Math.floor(bill.totalCents / request.count);
    const remainder = bill.totalCents % request.count;
    return {
      ...bill,
      updatedAt: now,
      splits: Array.from({ length: request.count }, (_, index) => ({
        ...base,
        id: `demo-split-${index + 1}`,
        mode: request.mode,
        name:
          request.names?.[index] ??
          (request.mode === "BY_SEAT" ? `${index + 1}` : null),
        totalCents: baseCents + (index < remainder ? 1 : 0),
        isPaid: false,
        payments: [],
      })),
    };
  }

  const itemsById = new Map((bill.items ?? []).map((item) => [item.id, item]));
  const rawTotals = request.groups.map((group) =>
    group.items.reduce((total, entry) => {
      const item = itemsById.get(entry.billItemId);
      return total + (item ? unitPriceOf(item) * entry.quantity : 0);
    }, 0),
  );
  const rawTotal = Math.max(
    1,
    rawTotals.reduce((total, current) => total + current, 0),
  );
  let distributed = 0;
  const splits: BillSplit[] = request.groups.map((group, index) => {
    const isLast = index === request.groups.length - 1;
    const totalCents = isLast
      ? bill.totalCents - distributed
      : Math.floor((bill.totalCents * rawTotals[index]) / rawTotal);
    distributed += totalCents;
    return {
      ...base,
      id: `demo-split-${index + 1}`,
      mode: "BY_ITEM",
      name: group.name ?? `${index + 1}`,
      totalCents,
      isPaid: false,
      items: group.items.map((entry, itemIndex) => {
        const item = itemsById.get(entry.billItemId);
        return {
          id: `demo-split-item-${index + 1}-${itemIndex + 1}`,
          billItemId: entry.billItemId,
          quantity: entry.quantity,
          totalCents: (item ? unitPriceOf(item) : 0) * entry.quantity,
        };
      }),
      payments: [],
    };
  });
  return { ...bill, updatedAt: now, splits };
}

export function WaiterCheckout() {
  const { t } = useTranslation();
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const { demoMode } = useWaiterDemo();
  const queryClient = useQueryClient();

  const { data: tables, isLoading: tablesLoading } = useWaiterTables();
  const table = (tables ?? []).find((candidate) => candidate.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail, isLoading: detailLoading } = useSessionDetail(
    tableSession?.id,
  );
  const {
    data: sessionBill,
    isLoading: billLoading,
    isError: billError,
    error: billErrorDetail,
    refetch: refetchBill,
  } = useBillBySession(tableSession?.id);
  const session = detail ?? tableSession;
  const canonicalBill = (sessionBill ??
    detail?.bill ??
    tableSession?.bill ??
    null) as Bill | null;
  const [demoBillOverride, setDemoBillOverride] = useState<Bill | null>(null);
  const bill =
    demoBillOverride?.id === canonicalBill?.id
      ? demoBillOverride
      : canonicalBill;

  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [billSplitId, setBillSplitId] = useState<string | null>(null);
  const [splitBuilderOpen, setSplitBuilderOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitMode>("BY_SEAT");
  const [splitCount, setSplitCount] = useState(SPLIT_MIN);
  const [itemGroups, setItemGroups] = useState<ItemAllocation[]>([]);
  const [currentItemGroup, setCurrentItemGroup] = useState<ItemAllocation>({});
  const [error, setError] = useState<string | null>(null);
  /**
   * "Nao ha caixa aberto" nao pode ser o fim da conversa.
   *
   * Com `requireOpenCashRegisterForPayments` ligado e nenhum caixa aberto —
   * situacao natural de inicio de turno — cada toque em Registrar repetia a
   * mesma frase vermelha propondo duas acoes que o app do garcom nao oferece
   * (abrir o caixa, ir na carteira). O dinheiro simplesmente nao entrava. Aqui
   * o codigo do erro vira PERGUNTA: informe o motivo e o valor entra na
   * carteira, para a gerencia conciliar no Caixa depois.
   */
  const [walletPrompt, setWalletPrompt] = useState(false);
  const [walletReason, setWalletReason] = useState("");
  /**
   * Sessao e conta que a tela JA ancorou. Ver o efeito unico mais abaixo e
   * `lib/waiter-checkout-anchor`, onde a decisao mora.
   */
  const anchorRef = useRef<CheckoutAnchor>(EMPTY_CHECKOUT_ANCHOR);
  /** O restante que valia quando o valor do campo foi estabelecido. */
  const [seededRemaining, setSeededRemaining] = useState<number | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [releaseComplete, setReleaseComplete] = useState(false);
  const [releaseSnapshot, setReleaseSnapshot] = useState<{
    tableCode: string;
    totalCents: number;
    tableStatus: string | null;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    receivedCents: number;
    appliedCents: number;
    remainingCents: number;
    changeCents: number;
    method: PaymentMethod;
  } | null>(null);

  /*
   * A COBRANCA PIX VIVA, se houver uma.
   *
   * Estado local e nao query porque ela nasce de um toque e morre quando
   * liquida: uma query com chave estavel a traria de volta depois do sucesso,
   * e o garcom veria o QR de uma conta que ja fechou.
   */
  const [pixCharge, setPixCharge] = useState<PaymentCharge | null>(null);
  const [pixCreating, setPixCreating] = useState(false);
  const [pixCopied, setPixCopied] = useState(false);

  /*
   * A COBRANCA NA MAQUININHA, se houver uma.
   *
   * Mesmo desenho do Pix e pelo mesmo motivo: nasce de um toque e morre quando
   * liquida. A diferenca material e que aqui existe um APARELHO com uma tela
   * acesa do outro lado — abandonar esta cobranca sem cancelar deixa a
   * maquininha pedindo cartao para o proximo cliente que passar.
   */
  const [terminalCharge, setTerminalCharge] =
    useState<TerminalChargeView | null>(null);
  const [terminalKind, setTerminalKind] = useState<TerminalChargeKind>("debit");
  const [terminalInstallments, setTerminalInstallments] = useState(1);
  const [terminalCreating, setTerminalCreating] = useState(false);
  const [terminalCanceling, setTerminalCanceling] = useState(false);
  /*
   * O RECADO DO CANCELAMENTO, com TOM e nao so texto.
   *
   * `ALREADY_PAID` e `UNKNOWN` voltam pelo mesmo clique de "cancelar" e
   * significam coisas opostas. Guardar so a frase faria a tela pinta-las
   * iguais, e a primeira delas — "o cliente ja pagou" — lida como falha manda
   * o garcom cobrar de novo um cartao que ja foi debitado.
   */
  const [terminalNote, setTerminalNote] = useState<{
    tone: "success" | "neutral" | "warning";
    messageKey: string;
  } | null>(null);
  /*
   * O MOTIVO PELO QUAL ESTA FILIAL NAO CONSEGUE COBRAR NA MAQUININHA.
   *
   * Nao ha como saber isso antes de tentar: nao existe consulta de capacidade
   * para a maquininha como existe para o Pix online. Entao a secao aparece,
   * o primeiro toque pergunta ao servidor, e a recusa vira a frase daquele
   * motivo especifico — com botao de tentar de novo SO no unico motivo
   * transitorio dos seis. Guardar isto e o que impede a tela de convidar ao
   * mesmo toque inutil pelo resto do turno.
   */
  const [terminalBloqueio, setTerminalBloqueio] =
    useState<PointUnavailableReason | null>(null);
  /*
   * A CONTA QUE ESTA COBRANCA COBRA, congelada na criacao.
   *
   * `TerminalChargeView` nao carrega `billId`, e ler `bill?.id` no momento da
   * liquidacao pegaria a conta que a TELA mostra AGORA — que pode ja ser outra
   * se a mesa virou enquanto o cliente procurava o cartao. O recibo iria para
   * a conta errada sem ninguem perceber.
   */
  const terminalBillIdRef = useRef<string | null>(null);

  const { allowOverpayment } = useOperationalFlags(token);
  const effectiveFeatureFlags = useEffectiveFeatureFlags();
  /*
   * `canOfferPixOnline` exige que a API tenha dito `true` EXPLICITAMENTE.
   *
   * Carregando, resposta antiga e erro nao viram permissao: o botao fica fora
   * da tela ate existir autoridade. Um QR oferecido sobre um default otimista
   * seria uma promessa ao cliente que o servidor recusaria no toque seguinte,
   * com ele ja de celular na mao.
   */
  const pixOnlineEnabled = canOfferPixOnline(effectiveFeatureFlags);
  /*
   * A MAQUININHA SEGUE A MESMA DISCIPLINA, e nao por simetria.
   *
   * `TERMINAL_PAYMENTS` nasce `false` e atras da certificacao de TEF. Sem esta
   * guarda a secao inteira apareceria em toda instalacao com um botao que so
   * sabe responder 409 — a promessa vazia que esta tela existe para nao fazer.
   * Ela SOME, e nao fica cinza: botao morto sem explicacao e a mesma promessa,
   * so que mais lenta de descobrir.
   */
  const terminalEnabled = canOfferTerminalCharge(effectiveFeatureFlags);

  /*
   * QR MORTO NAO PRENDE A MESA.
   *
   * Vivo (PENDING/PAID), ele bloqueia o registro manual: anotar dinheiro pela
   * mesma conta enquanto o cliente tem um QR aberto cobraria duas vezes — uma
   * na mao do garcom, outra quando o Pix liquidar.
   *
   * Expirado, falhado ou cancelado ele esta MORTO, e continuar travando
   * prenderia a mesa numa espera que nunca termina, com o garcom sem NENHUMA
   * forma de fechar a conta. E por isso que sao duas variaveis e nao uma
   * pergunta sobre `pixCharge !== null`.
   */
  const pixMorto =
    pixCharge !== null &&
    pixCharge.status !== "PENDING" &&
    pixCharge.status !== "PAID";
  const pixVivo = pixCharge !== null && !pixMorto;

  /*
   * MESMA REGRA DO PIX, APLICADA A MAQUININHA — e pelo mesmo defeito.
   *
   * Viva (qualquer estado que nao seja `CANCELED`/`ERROR`), ela bloqueia o
   * registro manual: anotar "debito na maquininha" a mao enquanto o sistema
   * tambem cobra poe DOIS pagamentos na mesma conta, um digitado pelo garcom e
   * outro gravado quando o aparelho aprovar. Nenhum dos dois e facil de achar
   * depois, e o cliente ja foi embora.
   *
   * `FINISHED` ainda nao liquidado continua VIVO de proposito: o cartao ja
   * passou e o servidor esta gravando. Solta-la ali abriria a janela de um
   * segundo em que o garcom anota o mesmo valor que ja entrou.
   *
   * Morta, ela nao prende mais nada — senao a mesa ficaria presa numa espera
   * que nunca termina, com o garcom sem NENHUMA forma de fechar a conta.
   */
  const terminalMorto = terminalChargeIsDead(terminalCharge);
  const terminalVivo = terminalChargeIsLive(terminalCharge);
  const canRegisterPayment = Boolean(
    user?.permissions.includes("bill.payment.register"),
  );
  const canCloseBill = Boolean(user?.permissions.includes("bill.close"));
  const canCloseSession = Boolean(
    user?.permissions.includes("table.session.close"),
  );
  const items = bill?.items ?? [];
  const splitLocked = hasPaymentHistory(bill);
  const canRelease = Boolean(
    bill &&
    canCloseSession &&
    (bill.status === "CLOSED" || bill.totalCents <= 0 || canCloseBill),
  );

  const unpaidSplits = useMemo(
    () =>
      (bill?.splits ?? [])
        .map((split, index) => ({
          ...split,
          displayName:
            split.name ??
            t("waiter.checkout.splitFallback", { count: index + 1 }),
          remainingCents: splitRemainingCents(split),
        }))
        .filter((split) => split.remainingCents > 0),
    [bill?.splits, t],
  );
  const effectiveBillSplitId = unpaidSplits.some(
    (split) => split.id === billSplitId,
  )
    ? billSplitId
    : (unpaidSplits[0]?.id ?? null);
  const selectedSplit =
    unpaidSplits.find((split) => split.id === effectiveBillSplitId) ?? null;
  const billRemaining = billRemainingCents(bill);
  const hasSplits = (bill?.splits?.length ?? 0) > 0;
  /**
   * O que sobra da conta FORA das divisoes.
   *
   * Conta dividida em 4, todos pagam, o cliente pede mais uma rodada: o total
   * sobe, o restante volta a ser maior que zero, mas nenhuma divisao tem saldo
   * — `unpaidSplits` fica vazio, `effectiveBillSplitId` vira null e o botao
   * Registrar ficava desabilitado PARA SEMPRE, sem uma linha de explicacao, com
   * o redividir tambem bloqueado. O dinheiro nao entrava pelo app.
   *
   * O servidor aceita pagamento sem parte enquanto houver excedente nao
   * alocado, limitando o alvo a `min(nao alocado, restante)`; so recusa quando
   * isso chega a zero. Habilitar por `billRemaining > 0` sozinho reabriria o
   * botao no unico caso em que ele ainda leva 400 — trocaria beco silencioso
   * por erro depois de o garcom ja ter dito o valor ao cliente.
   */
  const unallocatedRemaining = Math.max(
    0,
    billRemaining -
      (bill?.splits ?? []).reduce(
        (total, split) => total + splitRemainingCents(split),
        0,
      ),
  );
  const wholeBillLocked =
    hasSplits && !effectiveBillSplitId && unallocatedRemaining <= 0;
  const remaining =
    selectedSplit?.remainingCents ??
    (hasSplits ? unallocatedRemaining : billRemaining);
  const amountResult = parseMoneyInput(amountText, {
    minCents: 1,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const amountCents = amountResult.ok ? amountResult.cents : null;
  // Troco e uma REGRA DA FILIAL, nao um detalhe visual. Com `allowOverpayment`
  // desligado o servidor recusa qualquer valor acima do restante; oferecer o
  // arredondamento e mostrar "troco" ali era prometer o que ele vai negar, e o
  // garcom so descobria depois de tocar em Registrar.
  const changeCents =
    method === "CASH" && allowOverpayment && amountCents !== null
      ? Math.max(0, amountCents - remaining)
      : 0;
  const quickAmounts = useMemo(
    () =>
      method === "CASH"
        ? [
            { label: t("waiter.checkout.quickExact"), value: remaining },
            ...(allowOverpayment
              ? [
                  {
                    label: t("waiter.checkout.quickNext10", {
                      amount: money(1000),
                    }),
                    value: Math.ceil(remaining / 1000) * 1000,
                  },
                  {
                    label: t("waiter.checkout.quickNext50", {
                      amount: money(5000),
                    }),
                    value: Math.ceil(remaining / 5000) * 5000,
                  },
                ]
              : []),
          ]
        : [],
    [remaining, method, allowOverpayment, t],
  );

  /**
   * Por que a CTA de receber esta cinza — UM motivo, com precedencia explicita.
   *
   * `grep title=|aria-describedby` neste arquivo nao devolvia nada para NENHUM
   * dos ramos que desabilitam o botao: nem falta de permissao, nem status
   * errado, nem divisao sem alvo. O operador chegava ao fim do fluxo, com o
   * cliente na frente, e encontrava um botao morto e mudo. A precedencia segue
   * a mesma ordem do `disabled`, senao a frase mente sobre a causa.
   */
  const wrongBillStatus = Boolean(
    bill &&
    bill.status !== "PAYMENT_REQUESTED" &&
    bill.status !== "PARTIALLY_PAID",
  );
  const registerBlocked =
    !bill ||
    !canRegisterPayment ||
    wrongBillStatus ||
    wholeBillLocked ||
    pixVivo ||
    terminalVivo ||
    remaining <= 0;
  const registerBlockReason = !bill
    ? null
    : !canRegisterPayment
      ? t("waiter.checkout.blocked.noPermission")
      : wrongBillStatus
        ? t("waiter.checkout.errors.notRequested")
        : wholeBillLocked
          ? t("waiter.checkout.blocked.splitsSettled")
          : pixVivo
            ? t("waiter.checkout.blocked.pixLive")
            : terminalVivo
              ? t("waiter.checkout.blocked.terminalLive")
              : hasSplits && !effectiveBillSplitId
                ? t("waiter.checkout.blocked.splitSurplus")
                : null;

  /**
   * A conta mudou DEPOIS que este valor foi estabelecido.
   *
   * Nao sobrescrever o campo e necessario, mas nao basta: a mutacao le o
   * `remaining` VIVO no clique (`Math.min(registeredAmountCents, remaining)` e
   * a recusa de valor acima do restante), e o proprio rotulo do botao ja
   * re-renderizou com o numero novo. Registrar aqui aplicaria o pagamento
   * contra um estado que o garcom nunca viu. Enquanto isto for verdade a CTA
   * fica desabilitada e a tela oferece o novo valor — o valor digitado nao
   * some sozinho e nao e aplicado as escondidas.
   *
   * Cobre tambem o retarget silencioso de quinhao: quando outro aparelho quita
   * a divisao selecionada, `effectiveBillSplitId` cai para `unpaidSplits[0]` e
   * o `remaining` muda junto — sem esta guarda o pagamento iria para a parte de
   * OUTRA pessoa sem ninguem ser avisado.
   */
  const remainingChanged =
    seededRemaining !== null && seededRemaining !== remaining;

  /** Semeadura por ACAO EXPLICITA: reancora o campo e o restante observado. */
  const seedAmount = (cents: number) => {
    setAmountText(amountToInput(cents));
    setSeededRemaining(remaining);
  };

  const closedItemAllocation = useMemo(() => {
    const allocation: ItemAllocation = {};
    itemGroups.forEach((group) => {
      Object.entries(group).forEach(([itemId, quantity]) => {
        allocation[itemId] = (allocation[itemId] ?? 0) + quantity;
      });
    });
    return allocation;
  }, [itemGroups]);
  const currentItemUnits = Object.values(currentItemGroup).reduce(
    (total, quantity) => total + quantity,
    0,
  );
  const unallocatedItemUnits =
    items.reduce(
      (total, item) =>
        total +
        Math.max(0, item.quantity - (closedItemAllocation[item.id] ?? 0)),
      0,
    ) - currentItemUnits;
  const finalItemGroupCount =
    itemGroups.length +
    (currentItemUnits > 0 ? 1 : 0) +
    (unallocatedItemUnits > 0 ? 1 : 0);

  /**
   * UM efeito ancora a tela no alvo de cobranca. Nunca dois.
   *
   * Aqui existiam dois: um semeava o campo por `[bill?.id]`, outro limpava a
   * tela por `[tableSession?.id]`. Como `GET /api/tables` traz a conta EMBUTIDA
   * na sessao aberta, os dois ids nascem no MESMO commit — o de semeadura
   * escrevia o valor, o de reset apagava logo atras, e nenhuma dependencia
   * mudava depois para qualquer um voltar a rodar. O garcom chegava em
   * «Receber» com o campo vazio e a CTA cinza, sem motivo na tela.
   *
   * A decisao — semear, limpar, ou nao tocar — e pura e vive em
   * `lib/waiter-checkout-anchor`, com teste de comportamento. O que sobra aqui
   * e aplica-la; nao ha ordem implicita entre efeitos para alguem quebrar
   * depois. As duas garantias que motivaram os efeitos originais continuam de
   * pe: leitura de fundo que so move o restante NAO reescreve o campo (a faixa
   * `remainingChanged` avisa e bloqueia), e trocar de mesa nao carrega o valor
   * digitado na mesa anterior.
   */
  useEffect(() => {
    const decision = nextCheckoutAnchor(anchorRef.current, {
      sessionId: tableSession?.id ?? null,
      billId: bill?.id ?? null,
      remainingCents: remaining,
    });
    if (!decision.changed) return;
    anchorRef.current = decision.anchor;
    if (decision.resetSession) {
      setDemoBillOverride(null);
      setReceipt(null);
      setReleaseComplete(false);
      setReleaseSnapshot(null);
      setConfirmRelease(false);
      setSplitBuilderOpen(false);
      setItemGroups([]);
      setCurrentItemGroup({});
    }
    if (decision.seedCents !== null) {
      setAmountText(amountToInput(decision.seedCents));
      setSeededRemaining(decision.seedCents);
    } else if (decision.clearAmount) {
      setAmountText("");
      setSeededRemaining(null);
    }
  }, [tableSession?.id, bill?.id, remaining]);

  useEffect(() => {
    if (session?.partySize && session.partySize >= SPLIT_MIN) {
      setSplitCount(Math.min(SPLIT_MAX, session.partySize));
    }
  }, [session?.id, session?.partySize]);

  /*
   * ENQUANTO O QR ESTA NA MESA, A TELA PERGUNTA AO PROVEDOR.
   *
   * O webhook e o caminho rapido e o reconciliador e a rede embaixo dele, mas
   * nenhum dos dois avisa ESTE aparelho. Sem o poll, o garcom fica olhando um
   * QR que ja foi pago, sem saber, com o cliente esperando para ir embora.
   *
   * Quem carimba pago e `SETTLED` vindo do servidor — nunca esta tela. A conta
   * e RELIDA depois, e nao deduzida: somar o valor localmente afirmaria um
   * dinheiro que este aparelho nunca viu chegar, que e o defeito que a porta de
   * pagamento inteira existe para tornar impossivel.
   */
  useEffect(() => {
    if (!token || !pixCharge) return;
    if (pixCharge.status !== "PENDING" && pixCharge.status !== "PAID") return;
    let vivo = true;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const atualizada = await api.payments.refreshCharge(
            token,
            pixCharge.id,
          );
          if (!vivo) return;
          if (atualizada.status !== "SETTLED") {
            setPixCharge(atualizada);
            return;
          }
          window.clearInterval(timer);
          setPixCharge(null);
          haptic("success");
          setError(null);
          /*
           * O ALVO SAI DA COBRANCA, e nao da tela.
           *
           * `billId` e anulavel porque uma cobranca de pre-pagamento do link
           * publico nasce apontando para o TICKET — conta ainda nao existe.
           * No garcom a cobranca sempre nasce de uma conta, mas ler `bill?.id`
           * daqui pegaria a conta que a TELA mostra AGORA, que pode ja ser
           * outra se a mesa virou enquanto o QR estava aberto. Sem alvo, o
           * `refresh` abaixo ainda recarrega tudo pelas queries.
           */
          const alvo = pixCharge.billId;
          if (!alvo) {
            await refresh();
            return;
          }
          const fresca = await api.bill(token, alvo);
          if (!vivo) return;
          if (session?.id) {
            queryClient.setQueryData(["bill", "session", session.id], fresca);
          }
          const restante = billRemainingCents(fresca);
          setAmountText(amountToInput(restante));
          setSeededRemaining(restante);
          setReceipt({
            receivedCents: pixCharge.amountCents,
            appliedCents: pixCharge.amountCents,
            remainingCents: restante,
            /*
             * Pix nao tem troco. Zero aqui e um FATO do meio de pagamento, e
             * nao um valor ausente: o cliente transfere o centavo exato.
             */
            changeCents: 0,
            method: "PIX_ONLINE",
          });
          await refresh();
        } catch {
          /* rede oscilou: a proxima volta tenta de novo */
        }
      })();
    }, PIX_POLL_MS);
    return () => {
      vivo = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, pixCharge?.id, pixCharge?.status]);

  async function criarCobrancaPix() {
    if (!token || pixCreating || pixVivo) return;
    if (demoMode) {
      /*
       * A DEMONSTRACAO NAO FALA COM O PROVEDOR.
       *
       * Todo o resto deste app tem caminho de demo; este nao pode ter um que
       * finja. Um QR de mentira e indistinguivel de um de verdade na tela, e
       * alguem acabaria mostrando um para um cliente pagar.
       */
      setError(t("waiter.checkout.pixOnline.demoBlocked"));
      return;
    }
    if (amountCents === null || amountCents <= 0) {
      setError(t("waiter.checkout.errors.invalidAmount"));
      return;
    }
    setPixCreating(true);
    setError(null);
    try {
      const criada = await api.payments.createPixCharge(
        token,
        bill?.id ?? "",
        amountCents,
        billSplitId ?? undefined,
      );
      haptic("success");
      setPixCharge(criada);
      setPixCopied(false);
    } catch (err) {
      haptic("error");
      /*
       * A filial sem conta vinculada e o caso COMUM, e nao a excecao — e ele tem
       * uma acao concreta do outro lado (vincular a conta em Configuracoes).
       * Vesti-lo de "erro ao criar cobranca" mandaria o garcom chamar suporte
       * por algo que o dono resolve em um clique.
       */
      setError(
        isPixOnlineUnavailableError(err)
          ? t("waiter.checkout.pixOnline.unavailable")
          : paymentErrorText(err, t),
      );
    } finally {
      setPixCreating(false);
    }
  }

  /*
   * ENQUANTO A MAQUININHA ESTA COM O CLIENTE, A TELA PERGUNTA AO SERVIDOR.
   *
   * Reusa `PIX_POLL_MS` de proposito, e nao uma constante propria: o garcom e
   * o caixa podem estar olhando A MESMA cobranca, e duas cadencias diferentes
   * fariam a conta parecer liquidada em um aparelho e pendente no outro por
   * alguns segundos — no exato instante em que alguem pergunta "passou?".
   *
   * Quem carimba pago e `settled` vindo do servidor, nunca esta tela e nunca o
   * estado `FINISHED` sozinho: entre o aparelho aprovar e a comanda receber o
   * pagamento existe uma gravacao, e liberar a mesa no meio dela deixaria uma
   * conta aberta com o cliente ja na porta.
   */
  useEffect(() => {
    if (!token || !terminalChargeNeedsPoll(terminalCharge)) return;
    const cobranca = terminalCharge as TerminalChargeView;
    let vivo = true;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const atualizada = await api.payments.refreshTerminalCharge(
            token,
            cobranca.chargeId,
          );
          if (!vivo) return;
          if (!atualizada.settled) {
            setTerminalCharge(atualizada);
            return;
          }
          window.clearInterval(timer);
          setTerminalCharge(null);
          setTerminalNote(null);
          haptic("success");
          setError(null);

          const alvo = terminalBillIdRef.current;
          if (!alvo) {
            await refresh();
            return;
          }
          const fresca = await api.bill(token, alvo);
          if (!vivo) return;
          if (session?.id) {
            queryClient.setQueryData(["bill", "session", session.id], fresca);
          }
          const restante = billRemainingCents(fresca);
          setAmountText(amountToInput(restante));
          setSeededRemaining(restante);
          setReceipt({
            receivedCents: atualizada.amountCents,
            appliedCents: atualizada.amountCents,
            remainingCents: restante,
            /*
             * Cartao nao tem troco. Zero aqui e um FATO do meio de pagamento e
             * nao um valor ausente: o emissor debita o centavo exato.
             */
            changeCents: 0,
            /*
             * Debito e credito viram metodos DIFERENTES na comanda porque sao
             * trilhos diferentes para o dinheiro — prazos e taxas distintos.
             * Colapsar os dois faria o fechamento do mes somar dinheiro que
             * ainda nao existe.
             */
            method: terminalChargeMethod(atualizada.kind),
          });
          await refresh();
        } catch {
          /* rede oscilou: a proxima volta tenta de novo */
        }
      })();
    }, PIX_POLL_MS);
    return () => {
      vivo = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    terminalCharge?.chargeId,
    terminalCharge?.state,
    terminalCharge?.settled,
  ]);

  async function cobrarNaMaquininha() {
    if (!token || terminalCreating || terminalVivo) return;
    if (demoMode) {
      /*
       * A DEMONSTRACAO NAO ACORDA APARELHO NENHUM.
       *
       * Aqui a proibicao e ainda mais dura que no Pix: o outro lado deste
       * comando e um objeto FISICO na mao de alguem. Um caminho de demo que
       * "simulasse" acabaria mandando uma cobranca de verdade para a
       * maquininha da loja durante um treinamento.
       */
      setError(t("waiter.checkout.terminal.demoBlocked"));
      return;
    }
    if (amountCents === null || amountCents <= 0) {
      setError(t("waiter.checkout.errors.invalidAmount"));
      return;
    }
    setTerminalCreating(true);
    setError(null);
    setTerminalNote(null);
    try {
      const criada = await api.payments.createTerminalCharge(
        token,
        bill?.id ?? "",
        {
          amountCents,
          kind: terminalKind,
          /*
           * DEBITO EXIGE 1, e a tela nao confia no que esta na caixa de
           * parcelas: trocar de credito para debito deixa o numero antigo
           * ali, e mandar `3` num debito e uma recusa do provedor com o
           * cliente ja de cartao na mao.
           */
          installments: terminalKind === "credit" ? terminalInstallments : 1,
          billSplitId: billSplitId ?? undefined,
        },
      );
      terminalBillIdRef.current = bill?.id ?? null;
      haptic("success");
      setTerminalBloqueio(null);
      setTerminalCharge(criada);
    } catch (err) {
      haptic("error");
      /*
       * A RECUSA CLASSIFICADA VIRA A FRASE DAQUELE MOTIVO — nunca um generico.
       *
       * Sao seis motivos com seis saidas: tres o dono resolve em
       * Configuracoes, um passa sozinho, um e decisao da filial, e um e a
       * maquininha em modo autonomo. "Nao foi possivel cobrar" mandaria o
       * garcom chamar o suporte por todos eles.
       */
      const reason = pointUnavailableReason(err);
      const chave = pointUnavailableTextKey("waiter", reason);
      if (reason && chave) {
        setTerminalBloqueio(reason);
        setError(t(chave));
      } else if (isTerminalDisabledError(err)) {
        /*
         * O PRODUTO foi desligado ENTRE a leitura da capability e este toque —
         * o turno dura horas e a tela le a autoridade uma vez. Nao e problema
         * desta filial e nao ha o que o dono conserte: a frase manda receber
         * por outro meio em vez de mandar parear aparelho.
         */
        setError(t("waiter.checkout.terminal.disabled"));
      } else {
        setError(paymentErrorText(err, t));
      }
    } finally {
      setTerminalCreating(false);
    }
  }

  /**
   * CANCELAR E UMA CORRIDA — o ponto mais delicado desta tela.
   *
   * O garcom toca aqui no mesmo segundo em que o cliente encosta o cartao. Dos
   * tres desfechos possiveis, NENHUM e "deu erro", e o mais perigoso e o que
   * parece um: `ALREADY_PAID` significa que o clique chegou tarde e o cartao
   * JA foi debitado. Trata-lo como falha — que e o reflexo, porque veio de um
   * botao de cancelar — faria o garcom cobrar o mesmo cliente duas vezes.
   *
   * Por isso o veredito passa por `terminalCancelPlan`, que devolve tom e
   * frase, e nao por um `if` escrito aqui: a regra e a mesma em qualquer tela
   * que venha a cancelar, e ela e testada isolada.
   */
  async function cancelarCobrancaTerminal() {
    if (!token || !terminalCharge || terminalCanceling) return;
    setTerminalCanceling(true);
    setError(null);
    try {
      const resposta = await api.payments.cancelTerminalCharge(
        token,
        terminalCharge.chargeId,
      );
      const plano = terminalCancelPlan(resposta.verdict);
      setTerminalNote({ tone: plano.tone, messageKey: plano.messageKey });
      /*
       * `keepCharge` decide se a espera continua. Em `ALREADY_PAID` ela
       * CONTINUA: o dinheiro existe e a comanda ainda vai receber o pagamento,
       * entao a tela segue esperando `settled` em vez de voltar ao inicio. Em
       * `UNKNOWN` ela tambem continua, porque fechar aqui seria escolher entre
       * duas mentiras — "cancelou" e "pagou".
       */
      if (plano.keepCharge) {
        setTerminalCharge(resposta);
      } else {
        setTerminalCharge(null);
        terminalBillIdRef.current = null;
      }
      /*
       * O TOQUE NO APARELHO SEGUE O TOM, e nao o clique.
       *
       * "O cliente ja pagou" vibra como sucesso porque E sucesso; "nao deu
       * para confirmar" vibra como aviso. Um unico padrao para os tres faria o
       * bolso do garcom dizer a mesma coisa em situacoes opostas.
       */
      haptic(
        plano.tone === "success"
          ? "success"
          : plano.tone === "warning"
            ? "warning"
            : "confirm",
      );
    } catch (err) {
      haptic("error");
      /*
       * Falhar em FALAR com o servidor nao e o mesmo que falhar em cancelar: a
       * cobranca continua na maquininha. Dizer "cancelado" aqui seria a pior
       * afirmacao possivel, porque o cliente ainda pode encostar o cartao.
       */
      const reason = pointUnavailableReason(err);
      const chave = pointUnavailableTextKey("waiter", reason);
      setError(chave ? t(chave) : t("waiter.checkout.terminal.cancelFailed"));
    } finally {
      setTerminalCanceling(false);
    }
  }

  async function copiarCodigoPix() {
    if (!pixCharge?.qrText) return;
    try {
      await navigator.clipboard.writeText(pixCharge.qrText);
      setPixCopied(true);
      haptic("success");
    } catch {
      setError(t("waiter.checkout.pixOnline.copyError"));
    }
  }

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({
        queryKey: ["table-session-detail", session?.id],
      }),
      queryClient.invalidateQueries({
        queryKey: ["bill", "session", session?.id],
      }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
    ]);

  const splitBill = useMutation({
    mutationFn: async (request: SplitRequest) => {
      if (!bill) throw new Error(t("waiter.checkout.errors.noBill"));
      if (!canRegisterPayment)
        throw new Error(t("waiter.checkout.errors.splitPermission"));
      if (splitLocked) throw new Error(t("waiter.checkout.errors.splitLocked"));

      if (demoMode) {
        return { updated: demoSplitBill(bill, request), demo: true };
      }
      return {
        updated: await api.splitBill(token ?? "", bill.id, request),
        demo: false,
      };
    },
    onSuccess: ({ updated, demo }) => {
      haptic("success");
      setError(null);
      if (demo) {
        setDemoBillOverride(updated);
      } else if (session?.id) {
        queryClient.setQueryData(["bill", "session", session.id], updated);
        void refresh();
      }
      const firstOpenSplit = (updated.splits ?? []).find(
        (candidate) => splitRemainingCents(candidate) > 0,
      );
      setBillSplitId(firstOpenSplit?.id ?? null);
      setSplitBuilderOpen(false);
      setItemGroups([]);
      setCurrentItemGroup({});
    },
    onError: (err) => {
      haptic("error");
      setError(paymentErrorText(err, t) || t("waiter.checkout.errors.split"));
    },
  });

  const applySplit = (request: SplitRequest) => {
    if (
      (bill?.splits?.length ?? 0) > 0 &&
      !window.confirm(t("waiter.checkout.splitReplaceConfirm"))
    ) {
      return;
    }
    splitBill.mutate(request);
  };

  const setCurrentItemQuantity = (itemId: string, quantity: number) => {
    setCurrentItemGroup((current) => {
      const next = { ...current };
      if (quantity <= 0) delete next[itemId];
      else next[itemId] = quantity;
      return next;
    });
  };

  const closeCurrentItemGroup = () => {
    if (currentItemUnits <= 0) return;
    setItemGroups((groups) => [...groups, currentItemGroup]);
    setCurrentItemGroup({});
  };

  const resetItemSplit = () => {
    setItemGroups([]);
    setCurrentItemGroup({});
  };

  const submitItemSplit = () => {
    const groups = [...itemGroups];
    if (currentItemUnits > 0) groups.push(currentItemGroup);

    const allocated: ItemAllocation = {};
    groups.forEach((group) => {
      Object.entries(group).forEach(([itemId, quantity]) => {
        allocated[itemId] = (allocated[itemId] ?? 0) + quantity;
      });
    });
    const remainder: ItemAllocation = {};
    items.forEach((item) => {
      const remainingQuantity = item.quantity - (allocated[item.id] ?? 0);
      if (remainingQuantity > 0) remainder[item.id] = remainingQuantity;
    });
    if (Object.keys(remainder).length > 0) groups.push(remainder);
    if (groups.length < SPLIT_MIN) return;

    applySplit({
      mode: "BY_ITEM",
      groups: groups.map((group, index) => ({
        name: t("waiter.checkout.splitPersonName", { count: index + 1 }),
        items: Object.entries(group)
          .filter(([, quantity]) => quantity > 0)
          .map(([billItemId, quantity]) => ({ billItemId, quantity })),
      })),
    });
  };

  const pay = useMutation({
    mutationFn: async (options?: { walletReason?: string }) => {
      const reason = options?.walletReason?.trim() || undefined;
      if (!bill) throw new Error(t("waiter.checkout.errors.noBill"));
      if (!amountResult.ok)
        throw new Error(t(moneyInputErrorKey(amountResult.code)));
      const registeredAmountCents = amountResult.cents;
      if (registeredAmountCents > remaining && method !== "CASH")
        throw new Error(t("waiter.checkout.errors.overCash"));
      // Mesma regra do servidor (`allowOverpayment`), dita antes da viagem.
      if (registeredAmountCents > remaining && !allowOverpayment)
        throw new Error(
          t("waiter.checkout.errors.overpaymentDisabled", {
            amount: money(remaining),
          }),
        );

      if (
        bill.status !== "PAYMENT_REQUESTED" &&
        bill.status !== "PARTIALLY_PAID"
      ) {
        throw new Error(t("waiter.checkout.errors.notRequested"));
      }

      const appliedAmountCents = Math.min(registeredAmountCents, remaining);
      const payment = {
        method,
        amountCents: registeredAmountCents,
        ...(effectiveBillSplitId ? { billSplitId: effectiveBillSplitId } : {}),
        note: note.trim() || undefined,
        // O motivo faz parte da IDENTIDADE do comando, nao e um detalhe a mais:
        // o servidor calcula a impressao digital sobre o corpo inteiro e
        // `payment-intent-idempotency` ja o inclui na chave, senao o reenvio
        // com motivo reusaria a chave da tentativa bloqueada e voltaria 409.
        ...(reason ? { walletReason: reason } : {}),
      };
      if (demoMode) {
        const paidNow = appliedAmountCents;
        const demoSplits = effectiveBillSplitId
          ? (bill.splits ?? []).map((split) => {
              if (split.id !== effectiveBillSplitId) return split;
              const nextPaid = Math.min(
                split.totalCents,
                split.totalCents - splitRemainingCents(split) + paidNow,
              );
              return {
                ...split,
                isPaid: nextPaid >= split.totalCents,
                payments: [
                  ...(split.payments ?? []),
                  {
                    id: `demo-payment-${Date.now()}`,
                    method: payment.method,
                    amountCents: paidNow,
                    reversals: [],
                  },
                ],
              };
            })
          : bill.splits;
        return {
          updated: {
            ...bill,
            paidCents: Math.min(bill.totalCents, bill.paidCents + paidNow),
            status:
              bill.paidCents + paidNow >= bill.totalCents
                ? ("PAID" as const)
                : ("PARTIALLY_PAID" as const),
            splits: demoSplits,
          },
          idempotencyKey: "demo-payment",
          payment,
          receiptAmounts: {
            appliedCents: appliedAmountCents,
            changeCents:
              payment.method === "CASH"
                ? Math.max(0, payment.amountCents - appliedAmountCents)
                : 0,
          },
          demo: true,
        };
      }
      const knownPaymentIds = new Set(
        (bill.payments ?? []).map((knownPayment) => knownPayment.id),
      );
      const registration = await api.registerBillPayment(
        token ?? "",
        bill.id,
        payment,
      );
      const canonicalPayment = findCanonicalRegisteredPayment(
        registration.bill,
        payment,
        knownPaymentIds,
      );
      if (!canonicalPayment) {
        throw new Error(t("waiter.checkout.confirmationPending"));
      }
      return {
        updated: registration.bill,
        idempotencyKey: registration.idempotencyKey,
        payment,
        receiptAmounts: canonicalReceiptAmounts(canonicalPayment),
        demo: false,
      };
    },
    onSuccess: async ({
      updated,
      payment,
      receiptAmounts,
      idempotencyKey,
      demo,
    }) => {
      haptic("success");
      setError(null);
      setWalletPrompt(false);
      setWalletReason("");
      const nextRemaining = billRemainingCents(updated);
      if (demo) {
        setDemoBillOverride(updated);
      } else if (session?.id) {
        queryClient.setQueryData(["bill", "session", session.id], updated);
      }
      // Re-semeadura legitima: o proprio garcom acabou de mover a conta. Sem
      // reancorar `seededRemaining` aqui, o pagamento seguinte nasceria ja
      // marcado como "a conta mudou" e a CTA nasceria travada.
      setAmountText(amountToInput(nextRemaining));
      setSeededRemaining(nextRemaining);
      setReceipt({
        receivedCents: payment.amountCents,
        appliedCents: receiptAmounts.appliedCents,
        remainingCents: nextRemaining,
        changeCents: receiptAmounts.changeCents,
        method: payment.method,
      });
      if (!demo) {
        try {
          await api.confirmBillPaymentIntent(
            updated.id,
            payment,
            idempotencyKey,
          );
        } catch {
          setError(t("waiter.checkout.confirmationPending"));
        } finally {
          await refresh();
        }
      }
    },
    onError: (err) => {
      haptic("error");
      // Caixa fechado nao encerra a tentativa: abre a escolha. A frase continua
      // visivel para o garcom entender o que houve, mas agora ela vem com um
      // caminho que este app consegue percorrer.
      if (isCashRegisterRequired(err)) setWalletPrompt(true);
      setError(paymentErrorText(err, t));
    },
  });

  const finishTable = useMutation({
    mutationFn: async () => {
      if (!bill) throw new Error(t("waiter.checkout.errors.noBill"));
      if (!session) throw new Error(t("waiter.detail.errors.noSession"));
      if (billRemainingCents(bill) > 0)
        throw new Error(t("waiter.checkout.errors.releaseOpenAmount"));
      if (!canCloseSession)
        throw new Error(t("waiter.checkout.errors.releasePermission"));
      if (bill.totalCents > 0 && bill.status !== "CLOSED" && !canCloseBill) {
        throw new Error(t("waiter.checkout.errors.releasePermission"));
      }

      if (demoMode) return { demo: true, tableStatus: null };

      let currentBill = await api.billBySession(token ?? "", session.id);
      if (billRemainingCents(currentBill) > 0) {
        throw new Error(t("waiter.checkout.errors.releaseOpenAmount"));
      }

      if (currentBill.totalCents > 0 && currentBill.status !== "CLOSED") {
        try {
          currentBill = await api.closeBill(token ?? "", currentBill.id, {
            note: t("waiter.reasons.billClosed"),
          });
        } catch (closeError) {
          let closeWasCommitted = false;
          try {
            const verifiedBill = await api.bill(token ?? "", currentBill.id);
            closeWasCommitted = verifiedBill.status === "CLOSED";
            currentBill = verifiedBill;
          } catch {
            // A tentativa original continua sendo a verdade do erro.
          }
          if (!closeWasCommitted) throw closeError;
        }
      }

      const currentSession = await api.tableSession(token ?? "", session.id);
      if (currentSession.status === "CLOSED")
        return {
          demo: false,
          tableStatus: currentSession.table?.status ?? null,
        };
      let tableStatus: string | null = null;
      try {
        const closedSession = await api.closeTableSession(
          token ?? "",
          session.id,
          {
            note: t("waiter.reasons.sessionClosed"),
          },
        );
        tableStatus = closedSession.table?.status ?? null;
      } catch (closeError) {
        let closeWasCommitted = false;
        try {
          const verifiedSession = await api.tableSession(
            token ?? "",
            session.id,
          );
          closeWasCommitted = verifiedSession.status === "CLOSED";
          if (closeWasCommitted)
            tableStatus = verifiedSession.table?.status ?? null;
        } catch {
          // Um retry seguro refaz apenas a etapa ainda nao confirmada.
        }
        if (!closeWasCommitted) throw closeError;
      }
      return { demo: false, tableStatus };
    },
    onSuccess: async ({ demo, tableStatus }) => {
      haptic("success");
      setError(null);
      setConfirmRelease(false);
      setReleaseSnapshot({
        tableCode: table?.code ?? "",
        totalCents: bill?.totalCents ?? 0,
        tableStatus,
      });
      setReleaseComplete(true);
      if (!demo) await refresh();
    },
    onError: (err) => {
      haptic("error");
      setConfirmRelease(false);
      setError(paymentErrorText(err, t) || t("waiter.checkout.errors.release"));
    },
  });

  const goBackToTable = () => navigate(`/tables/${tableId}`);

  if (tablesLoading && !table && !releaseComplete) {
    return (
      <CheckoutState
        title={t("waiter.tables.loading")}
        onBack={goBackToTable}
      />
    );
  }
  if (!table && !releaseComplete) {
    return (
      <CheckoutState
        title={t("waiter.detail.notFound")}
        onBack={() => navigate("/tables")}
      />
    );
  }
  if (!tableSession && !releaseComplete) {
    return (
      <CheckoutState
        title={t("waiter.detail.errors.noSession")}
        tableCode={table?.code}
        onBack={goBackToTable}
      />
    );
  }
  if ((detailLoading || billLoading) && !sessionBill && !releaseComplete) {
    return (
      <CheckoutState
        title={t("waiter.tables.loading")}
        tableCode={table?.code}
        onBack={goBackToTable}
      />
    );
  }
  /**
   * O beco sem saida da madrugada.
   *
   * Uma unica frase — "Conta nao encontrada." — cobria dois mundos opostos:
   * sessao aberta sem conta (404 legitimo) e /bills/session/:id devolvendo 500,
   * corpo vazio ou timeout. Sem botao de voltar, sem tentar de novo, sem dizer
   * que o problema era do servidor. Agora o `status` do ApiError separa os dois,
   * e a tela substituta SEMPRE carrega o cabecalho com o botao de voltar que
   * antes so existia no caminho de sucesso.
   *
   * A condicao tambem deixou de comer dado bom: `billError` COM `bill` em cache
   * vira faixa de "pode estar desatualizado" sobre a tela normal (mais abaixo),
   * nunca um return que apaga um recibo ja mostrado.
   */
  if (!bill && !releaseComplete && !receipt) {
    const status =
      billErrorDetail instanceof ApiError ? billErrorDetail.status : null;
    const serverFailed = billError && status !== 404;
    return (
      <CheckoutState
        title={
          serverFailed
            ? t("waiter.checkout.errors.billUnavailable")
            : t("waiter.checkout.errors.sessionWithoutBill")
        }
        detail={
          serverFailed
            ? billErrorDetail instanceof Error
              ? billErrorDetail.message
              : undefined
            : t("waiter.checkout.errors.sessionWithoutBillHint")
        }
        tableCode={table?.code}
        onBack={goBackToTable}
        onRetry={() => void refetchBill()}
        retryLabel={t("waiter.shell.retry")}
        tone={serverFailed ? "error" : "info"}
      />
    );
  }

  if (receipt || releaseComplete || (bill && billRemaining <= 0)) {
    // The receipt records this payment; the current bill owns the balance.
    const currentRemaining = releaseComplete
      ? 0
      : bill
        ? billRemaining
        : (receipt?.remainingCents ?? 0);
    const paymentSettled = releaseComplete || currentRemaining <= 0;
    const showReleaseConfirmation =
      confirmRelease && paymentSettled && !releaseComplete;
    const displayedTotal = bill?.totalCents ?? releaseSnapshot?.totalCents ?? 0;
    const displayedTableCode = table?.code ?? releaseSnapshot?.tableCode ?? "";
    return (
      <div className="wt-page wt-checkout-page wt-payment-success">
        <div className="wt-backbar">
          <button
            type="button"
            className="wt-iconbtn"
            onClick={() => navigate(`/tables/${tableId}`)}
            aria-label={t("waiter.detail.backAria")}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.checkout.header", { code: displayedTableCode })}</h1>
        </div>

        <section
          className="wt-payment-receipt"
          role="status"
          aria-live="polite"
        >
          <span className="wt-payment-receipt-icon">
            <CheckCircle2 size={28} />
          </span>
          <span>
            {releaseComplete
              ? t("waiter.checkout.releasedTitle")
              : receipt
                ? t("waiter.checkout.successTitle")
                : t("waiter.checkout.settledTitle")}
          </span>
          {receipt ? (
            <>
              <strong>{money(receipt.receivedCents)}</strong>
              <small>
                {t("waiter.checkout.successMethod", {
                  method: paymentMethodLabel[receipt.method],
                })}
              </small>
            </>
          ) : (
            <strong>{money(displayedTotal)}</strong>
          )}
          {releaseComplete && (
            <small>
              {t(
                releaseSnapshot?.tableStatus === "DIRTY"
                  ? "waiter.checkout.releasedDirty"
                  : releaseSnapshot?.tableStatus === "AVAILABLE"
                    ? "waiter.checkout.releasedAvailable"
                    : "waiter.checkout.releasedBody",
              )}
            </small>
          )}
        </section>

        {receipt && (
          <section className="wt-panel wt-payment-balance">
            <div>
              <span>{t("waiter.checkout.applied")}</span>
              <strong>{money(receipt.appliedCents)}</strong>
            </div>
            <div>
              <span>{t("waiter.checkout.successRemaining")}</span>
              <strong>{money(currentRemaining)}</strong>
            </div>
            {receipt.changeCents > 0 && (
              <div>
                <span>{t("waiter.checkout.changeToCustomer")}</span>
                <strong>{money(receipt.changeCents)}</strong>
              </div>
            )}
          </section>
        )}

        {paymentSettled && !releaseComplete && (
          <div
            className={`wt-release-confirm ${
              showReleaseConfirmation ? "is-confirming" : ""
            }`}
            role={showReleaseConfirmation ? "alert" : "status"}
          >
            <strong>{t("waiter.checkout.releaseTitle")}</strong>
            <span>
              {showReleaseConfirmation
                ? t("waiter.checkout.finishConfirm")
                : t("waiter.checkout.releaseBody")}
            </span>
          </div>
        )}
        {error && (
          <div className="wt-toast-error" role="alert">
            {error}
          </div>
        )}
        {!canRelease && paymentSettled && !releaseComplete && (
          <div className="wt-toast-info" role="status">
            {t("waiter.checkout.errors.releasePermission")}
          </div>
        )}

        <div
          className={`wt-actions wt-actions-fixed ${
            showReleaseConfirmation ? "wt-actions-confirm" : ""
          }`}
        >
          {showReleaseConfirmation ? (
            <>
              <button
                type="button"
                className="wt-btn wt-btn-secondary"
                disabled={finishTable.isPending}
                onClick={() => setConfirmRelease(false)}
              >
                {t("waiter.checkout.cancelRelease")}
              </button>
              <button
                type="button"
                className="wt-btn wt-btn-primary"
                disabled={finishTable.isPending || !canRelease}
                onClick={() => finishTable.mutate()}
              >
                {finishTable.isPending
                  ? t("waiter.checkout.releasing")
                  : t("waiter.checkout.confirmRelease")}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="wt-btn wt-btn-primary"
              disabled={
                finishTable.isPending ||
                (!releaseComplete && paymentSettled && !canRelease)
              }
              onClick={() => {
                if (releaseComplete) {
                  navigate("/tables");
                } else if (paymentSettled) {
                  setError(null);
                  setConfirmRelease(true);
                } else {
                  // "Continuar recebimento" e ACAO EXPLICITA: reancora o campo
                  // no alvo atual. Sem isto, numa conta DIVIDIDA a volta do
                  // recibo nasceria com a faixa "a conta mudou" e a CTA
                  // travada — porque `pay.onSuccess` ancorou no restante da
                  // CONTA INTEIRA e aqui o alvo e o restante do QUINHAO, dois
                  // numeros legitimamente diferentes.
                  setConfirmRelease(false);
                  seedAmount(remaining);
                  setReceipt(null);
                }
              }}
            >
              {releaseComplete
                ? t("waiter.checkout.backToFloor")
                : paymentSettled
                  ? t("waiter.checkout.finishTable")
                  : t("waiter.checkout.continuePayment")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="wt-page wt-checkout-page">
      <div className="wt-backbar">
        <button
          className="wt-iconbtn"
          aria-label={t("waiter.detail.backAria")}
          onClick={() => navigate(`/tables/${tableId}`)}
        >
          <ArrowLeft size={20} />
        </button>
        <h1>{t("waiter.checkout.header", { code: table?.code })}</h1>
      </div>

      {/*
        Leitura falhou, mas ha conta em cache: a tela continua operavel e diz
        que os numeros podem estar velhos. Trocar isso por uma tela substituta
        apagaria dado bom e o recibo que o garcom acabou de ler.
      */}
      {billError && (
        <div className="wt-toast-error" role="alert">
          <span>{t("waiter.checkout.errors.staleBill")}</span>
          <button
            type="button"
            className="wt-btn"
            onClick={() => void refetchBill()}
          >
            {t("waiter.shell.retry")}
          </button>
        </div>
      )}

      <section className="wt-hero wt-hero-payment">
        <span>{t("waiter.checkout.heroRemaining")}</span>
        <strong>{money(remaining)}</strong>
        <small>
          {t("waiter.checkout.heroDetail", {
            total: money(bill?.totalCents ?? 0),
            paid: money(bill?.paidCents ?? 0),
          })}
          {changeCents > 0
            ? t("waiter.checkout.heroChange", { change: money(changeCents) })
            : ""}
        </small>
      </section>

      <section className="wt-panel">
        <div className="wt-section-title">
          <ReceiptText size={18} />
          <strong>{t("waiter.checkout.amountTitle")}</strong>
        </div>
        {(bill?.totalCents ?? 0) > 0 && (
          <div className="wt-split-builder">
            <div className="wt-split-builder-head">
              <span>
                <Users size={17} />
                <span>
                  <strong>{t("waiter.checkout.splitTitle")}</strong>
                  <small>
                    {(bill?.splits?.length ?? 0) > 0
                      ? t("waiter.checkout.splitCreated", {
                          count: bill?.splits?.length ?? 0,
                        })
                      : t("waiter.checkout.splitOptional")}
                  </small>
                </span>
              </span>
              {canRegisterPayment && !splitLocked && (
                <button
                  type="button"
                  className="wt-split-toggle"
                  aria-expanded={splitBuilderOpen}
                  disabled={pay.isPending || splitBill.isPending}
                  onClick={() => setSplitBuilderOpen((current) => !current)}
                >
                  {(bill?.splits?.length ?? 0) > 0
                    ? t("waiter.checkout.splitAdjust")
                    : t("waiter.checkout.splitOpen")}
                </button>
              )}
            </div>

            {splitLocked && (
              <p className="wt-split-lock" role="status">
                {t("waiter.checkout.splitLocked")}
              </p>
            )}

            {splitBuilderOpen && !splitLocked && canRegisterPayment && (
              <div className="wt-split-builder-body">
                <div
                  className="wt-split-modes"
                  role="group"
                  aria-label={t("waiter.checkout.splitModeAria")}
                >
                  {(["EQUAL", "BY_SEAT", "BY_ITEM"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={splitMode === mode ? "is-active" : ""}
                      aria-pressed={splitMode === mode}
                      disabled={mode === "BY_ITEM" && items.length === 0}
                      onClick={() => {
                        setSplitMode(mode);
                        resetItemSplit();
                      }}
                    >
                      {t(`waiter.checkout.splitModes.${mode}`)}
                    </button>
                  ))}
                </div>

                {splitMode !== "BY_ITEM" ? (
                  <div className="wt-split-count">
                    <span>{t("waiter.checkout.splitCount")}</span>
                    <div className="wt-split-stepper">
                      <button
                        type="button"
                        aria-label={t("waiter.checkout.splitDecrease")}
                        disabled={splitCount <= SPLIT_MIN}
                        onClick={() =>
                          setSplitCount((count) =>
                            Math.max(SPLIT_MIN, count - 1),
                          )
                        }
                      >
                        <Minus size={17} />
                      </button>
                      <strong>{splitCount}</strong>
                      <button
                        type="button"
                        aria-label={t("waiter.checkout.splitIncrease")}
                        disabled={splitCount >= SPLIT_MAX}
                        onClick={() =>
                          setSplitCount((count) =>
                            Math.min(SPLIT_MAX, count + 1),
                          )
                        }
                      >
                        <Plus size={17} />
                      </button>
                    </div>
                    <small>
                      {t("waiter.checkout.splitPreview", {
                        amount: money(
                          Math.ceil((bill?.totalCents ?? 0) / splitCount),
                        ),
                      })}
                    </small>
                    <button
                      type="button"
                      className="wt-btn wt-btn-primary wt-split-apply"
                      disabled={splitBill.isPending || pay.isPending}
                      onClick={() =>
                        applySplit({
                          mode: splitMode === "EQUAL" ? "EQUAL" : "BY_SEAT",
                          count: splitCount,
                        })
                      }
                    >
                      {splitBill.isPending
                        ? t("waiter.checkout.splitting")
                        : t("waiter.checkout.splitCreate")}
                    </button>
                  </div>
                ) : (
                  <div className="wt-split-by-item">
                    <p>{t("waiter.checkout.splitItemHint")}</p>
                    <div className="wt-split-item-list">
                      {items.map((item) => {
                        const available = Math.max(
                          0,
                          item.quantity - (closedItemAllocation[item.id] ?? 0),
                        );
                        const current = currentItemGroup[item.id] ?? 0;
                        return (
                          <div className="wt-split-item-row" key={item.id}>
                            <span>
                              <strong>{item.nameSnapshot}</strong>
                              <small>
                                {t("waiter.checkout.splitItemQuantity", {
                                  count: item.quantity,
                                  amount: money(unitPriceOf(item)),
                                })}
                              </small>
                            </span>
                            <div className="wt-split-item-stepper">
                              <button
                                type="button"
                                aria-label={t(
                                  "waiter.checkout.splitItemDecrease",
                                  { name: item.nameSnapshot },
                                )}
                                disabled={current <= 0}
                                onClick={() =>
                                  setCurrentItemQuantity(item.id, current - 1)
                                }
                              >
                                <Minus size={15} />
                              </button>
                              <strong>{current}</strong>
                              <button
                                type="button"
                                aria-label={t(
                                  "waiter.checkout.splitItemIncrease",
                                  { name: item.nameSnapshot },
                                )}
                                disabled={current >= available}
                                onClick={() =>
                                  setCurrentItemQuantity(item.id, current + 1)
                                }
                              >
                                <Plus size={15} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {itemGroups.length > 0 && (
                      <div className="wt-split-group-summary" role="status">
                        {itemGroups.map((group, index) => (
                          <span key={index}>
                            {t("waiter.checkout.splitPersonSummary", {
                              count: index + 1,
                              items: Object.values(group).reduce(
                                (total, quantity) => total + quantity,
                                0,
                              ),
                            })}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="wt-split-item-progress">
                      <button
                        type="button"
                        disabled={currentItemUnits <= 0}
                        onClick={closeCurrentItemGroup}
                      >
                        {t("waiter.checkout.splitClosePerson", {
                          count: itemGroups.length + 1,
                        })}
                      </button>
                      <span>
                        {t("waiter.checkout.splitUnitsRemaining", {
                          count: unallocatedItemUnits,
                        })}
                      </span>
                    </div>
                    <div className="wt-split-item-actions">
                      <button
                        type="button"
                        className="wt-btn wt-btn-secondary"
                        disabled={
                          splitBill.isPending ||
                          (itemGroups.length === 0 && currentItemUnits === 0)
                        }
                        onClick={resetItemSplit}
                      >
                        {t("waiter.checkout.splitReset")}
                      </button>
                      <button
                        type="button"
                        className="wt-btn wt-btn-primary"
                        disabled={
                          splitBill.isPending || finalItemGroupCount < SPLIT_MIN
                        }
                        onClick={submitItemSplit}
                      >
                        {splitBill.isPending
                          ? t("waiter.checkout.splitting")
                          : t("waiter.checkout.splitCreateItems")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {unpaidSplits.length > 0 && (
          <div
            className="wt-chips wt-payment-targets"
            role="group"
            aria-label={t("waiter.checkout.splitAria")}
          >
            {unpaidSplits.map((split) => (
              <button
                key={split.id}
                type="button"
                className={`wt-chip ${
                  split.id === effectiveBillSplitId ? "is-active" : ""
                }`}
                aria-pressed={split.id === effectiveBillSplitId}
                onClick={() => {
                  // Escolher o quinhao E acao explicita: re-semeia o campo com
                  // o restante daquela parte e reancora o que foi observado.
                  setBillSplitId(split.id);
                  setAmountText(amountToInput(split.remainingCents));
                  setSeededRemaining(split.remainingCents);
                }}
              >
                <span>{split.displayName}</span>
                <strong>{money(split.remainingCents)}</strong>
              </button>
            ))}
          </div>
        )}
        <div className="wt-money-input">
          <input
            inputMode="decimal"
            aria-label={t("waiter.checkout.amountTitle")}
            value={amountText}
            onChange={(event) =>
              setAmountText(event.target.value.slice(0, 128))
            }
            placeholder={formatCurrency(0)}
            aria-invalid={!amountResult.ok}
          />
        </div>
        {!amountResult.ok && (
          <span className="wt-field-error" role="alert">
            {t(moneyInputErrorKey(amountResult.code))}
          </span>
        )}
        <div
          className="wt-payment-split"
          aria-label={t("waiter.checkout.amountMode")}
        >
          <button type="button" onClick={() => seedAmount(remaining)}>
            {t("waiter.checkout.totalPayment")}
          </button>
          <button
            type="button"
            onClick={() => {
              if (amountCents === null || amountCents >= remaining) {
                seedAmount(Math.max(1, Math.ceil(remaining / 2)));
              }
            }}
          >
            {t("waiter.checkout.partialPayment")}
          </button>
        </div>
        {method === "CASH" && (
          <div className="wt-change-preview">
            <span>
              {t("waiter.checkout.applied")}{" "}
              <strong>
                {amountCents === null
                  ? "—"
                  : money(Math.min(amountCents, remaining))}
              </strong>
            </span>
            {allowOverpayment ? (
              <span>
                {t("waiter.checkout.changeToCustomer")}{" "}
                <strong>{money(changeCents)}</strong>
              </span>
            ) : (
              <span>{t("waiter.checkout.changeDisabled")}</span>
            )}
          </div>
        )}
        {quickAmounts.length > 0 && (
          <div className="wt-quick-grid">
            {quickAmounts.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={item.value <= 0}
                onClick={() => seedAmount(item.value)}
              >
                <strong>{item.label}</strong>
                <span>{money(item.value)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="wt-panel">
        <div className="wt-section-title">
          <CreditCard size={18} />
          <strong>{t("waiter.checkout.methodTitle")}</strong>
        </div>
        <div
          className="wt-pay-methods"
          role="radiogroup"
          aria-label={t("waiter.checkout.methodTitle")}
        >
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              className={`wt-pay-method ${method === m ? "is-active" : ""}`}
              role="radio"
              aria-checked={method === m}
              aria-pressed={method === m}
              aria-label={paymentMethodLabel[m]}
              onClick={() => setMethod(m)}
            >
              {m === "CASH" ? <Banknote size={18} /> : <CreditCard size={18} />}
              <span>{paymentMethodLabel[m]}</span>
            </button>
          ))}
        </div>
      </section>

      {/*
        PIX ONLINE — secao PROPRIA, e nao mais um botao na barra de metodos.

        Os cinco metodos ao lado sao anotacoes: dinheiro que ja aconteceu, que
        alguem esta registrando. Este e o unico em que o SISTEMA cobra e o
        PROVEDOR confirma, e a diferenca precisa estar na tela: quem toca aqui
        nao esta declarando nada, esta pedindo um QR. Misturar os dois deixaria
        o garcom marcar "Pix online", digitar um valor e dar por paga uma conta
        que ninguem transferiu.

        A secao inteira some quando a capability nao foi afirmada pela API —
        nao fica cinza. Botao desabilitado sem explicacao e a mesma promessa
        vazia, so que mais lenta de descobrir.
      */}
      {pixOnlineEnabled && (
        <section className="wt-panel wt-pix">
          <div className="wt-section-title">
            <QrCode size={18} />
            <strong>{t("waiter.checkout.pixOnline.title")}</strong>
          </div>

          {!pixCharge && (
            <>
              <p className="wt-pix-hint">
                {t("waiter.checkout.pixOnline.hint")}
              </p>
              <button
                type="button"
                className="wt-btn wt-btn-secondary"
                disabled={
                  registerBlocked ||
                  pixCreating ||
                  amountCents === null ||
                  amountCents <= 0
                }
                aria-busy={pixCreating}
                onClick={() => void criarCobrancaPix()}
              >
                <QrCode size={16} />
                {pixCreating
                  ? t("waiter.checkout.pixOnline.creating")
                  : t("waiter.checkout.pixOnline.create", {
                      amount: amountCents === null ? "—" : money(amountCents),
                    })}
              </button>
            </>
          )}

          {pixCharge && (
            <div className="wt-pix-live">
              <strong className="wt-pix-amount">
                {money(pixCharge.amountCents)}
              </strong>

              {!pixMorto && pixCharge.qrImageUrl && (
                <img
                  className="wt-pix-qr"
                  src={pixCharge.qrImageUrl}
                  alt={t("waiter.checkout.pixOnline.qrAlt")}
                />
              )}

              {!pixMorto && pixCharge.qrText && (
                <button
                  type="button"
                  className="wt-btn wt-btn-secondary"
                  onClick={() => void copiarCodigoPix()}
                >
                  {pixCopied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
                  {pixCopied
                    ? t("waiter.checkout.pixOnline.copied")
                    : t("waiter.checkout.pixOnline.copy")}
                </button>
              )}

              <p className="wt-pix-status" role="status">
                {pixCharge.status === "PAID"
                  ? t("waiter.checkout.pixOnline.paidSettling")
                  : pixCharge.status === "EXPIRED"
                    ? t("waiter.checkout.pixOnline.expired")
                    : pixCharge.status === "CANCELLED"
                      ? t("waiter.checkout.pixOnline.cancelled")
                      : pixCharge.status === "FAILED"
                        ? t("waiter.checkout.pixOnline.failed")
                        : t("waiter.checkout.pixOnline.waiting")}
              </p>

              {/*
                DISPENSAR SO APARECE COM O QR MORTO.
                Enquanto ele vive, um botao de fechar convidaria o garcom a
                sumir com a tela enquanto o cliente ainda pode pagar — e o
                dinheiro chegaria com a mesa ja liberada.
              */}
              {pixMorto && (
                <button
                  type="button"
                  className="wt-btn"
                  onClick={() => {
                    setPixCharge(null);
                    setPixCopied(false);
                  }}
                >
                  {t("waiter.checkout.pixOnline.dismiss")}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/*
        A MAQUININHA — a segunda secao em que o SISTEMA cobra.

        Nao esta na barra de metodos ao lado pelo mesmo motivo do Pix online:
        "Debito" e "Credito" ali sao ANOTACOES de um pagamento que aconteceu
        fora, e aqui e o sistema que manda o aparelho acordar e o provedor que
        confirma. Um cracha "Debito" que as vezes anota e as vezes cobra e a
        forma mais direta de por dois pagamentos na mesma conta.

        A secao NAO se esconde atras de uma capability porque nao existe uma:
        nao ha como perguntar "esta filial tem maquininha?" antes de tentar. O
        primeiro toque pergunta ao servidor, e a recusa vira a frase daquele
        motivo — com botao de tentar de novo so no unico dos seis que passa
        sozinho. E honesto, e e a diferenca entre "nada acontece" e "a
        maquininha esta em modo autonomo, o dono liga em Configuracoes".
      */}
      {terminalEnabled && (
        <section className="wt-panel wt-terminal">
          <div className="wt-section-title">
            <Smartphone size={18} />
            <strong>{t("waiter.checkout.terminal.title")}</strong>
          </div>

          {/*
            O RECADO DO CANCELAMENTO VIVE FORA DOS DOIS RAMOS.

            Dentro do ramo da cobranca viva ele nunca seria lido no caso que
            mais precisa dele: no veredito `CANCELED` a cobranca e SOLTA — a
            tela volta ao inicio — e a explicacao desapareceria no mesmo
            render em que o botao sumisse. O garcom veria a secao se resetar
            sozinha, sem uma palavra sobre o que aconteceu com o cartao.
          */}
          {terminalNote && (
            <p
              className={`wt-terminal-note wt-terminal-note--${terminalNote.tone}`}
              role={terminalNote.tone === "warning" ? "alert" : "status"}
            >
              {t(terminalNote.messageKey)}
            </p>
          )}

          {!terminalCharge && (
            <>
              <p className="wt-terminal-hint">
                {t("waiter.checkout.terminal.hint")}
              </p>

              {/*
                O MOTIVO DA RECUSA SOBREVIVE AO TOQUE.
                Sem isto a frase sumiria no proximo render e o garcom ficaria com
                um botao que "nao faz nada" — de novo, e pelo resto do turno.
              */}
              {terminalBloqueio && (
                <p
                  className="wt-terminal-note wt-terminal-note--warning"
                  role="alert"
                >
                  {t(
                    pointUnavailableTextKey(
                      "waiter",
                      terminalBloqueio,
                    ) as string,
                  )}
                </p>
              )}

              <div
                className="wt-terminal-kinds"
                role="radiogroup"
                aria-label={t("waiter.checkout.terminal.kindLabel")}
              >
                {(["debit", "credit"] as TerminalChargeKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    role="radio"
                    aria-checked={terminalKind === kind}
                    aria-pressed={terminalKind === kind}
                    className={`wt-terminal-kind ${
                      terminalKind === kind ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setTerminalKind(kind);
                      /*
                       * Trocar para debito ZERA as parcelas em vez de guardar o
                       * numero antigo: debito nao parcela, e mandar 3 e uma
                       * recusa do provedor com o cliente ja de cartao na mao.
                       */
                      if (kind === "debit") setTerminalInstallments(1);
                    }}
                  >
                    <CreditCard size={18} />
                    <span>{t(`waiter.checkout.terminal.kind.${kind}`)}</span>
                  </button>
                ))}
              </div>

              {/*
                PARCELAS SO NO CREDITO. Aparecer no debito seria oferecer uma
                escolha que a maquininha recusa depois de o cliente ja ter ouvido
                "em quantas vezes?".
              */}
              {terminalKind === "credit" ? (
                <label className="wt-terminal-installments">
                  <span>{t("waiter.checkout.terminal.installmentsLabel")}</span>
                  <select
                    value={terminalInstallments}
                    onChange={(event) =>
                      setTerminalInstallments(Number(event.target.value))
                    }
                  >
                    {TERMINAL_INSTALLMENTS.map((count) => (
                      <option key={count} value={count}>
                        {t("waiter.checkout.terminal.installmentsOption", {
                          count,
                        })}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="wt-terminal-hint">
                  {t("waiter.checkout.terminal.installmentsHint")}
                </p>
              )}

              {/*
                O BOTAO SOME quando o motivo da recusa nao tem retentativa.
                Cinco dos seis motivos nao mudam por tocar de novo; manter a CTA
                ali convidaria o garcom ao mesmo toque inutil, com o cliente
                esperando, ate ele desistir do app.
              */}
              {(!terminalBloqueio ||
                POINT_UNAVAILABLE_ACTION[terminalBloqueio] === "RETRY") && (
                <button
                  type="button"
                  className="wt-btn wt-btn-secondary"
                  disabled={
                    registerBlocked ||
                    terminalCreating ||
                    amountCents === null ||
                    amountCents <= 0
                  }
                  aria-busy={terminalCreating}
                  onClick={() => void cobrarNaMaquininha()}
                >
                  <Smartphone size={16} />
                  {terminalCreating
                    ? t("waiter.checkout.terminal.sending")
                    : terminalBloqueio
                      ? t("waiter.checkout.terminal.retry")
                      : t("waiter.checkout.terminal.charge", {
                          amount:
                            amountCents === null ? "—" : money(amountCents),
                        })}
                </button>
              )}
            </>
          )}

          {terminalCharge && (
            <div className="wt-terminal-live">
              <strong className="wt-terminal-amount">
                {money(terminalCharge.amountCents)}
              </strong>

              {/*
                A FRASE QUE O GARCOM FALA EM VOZ ALTA vem antes de qualquer
                estado tecnico. Ele esta de pe ao lado do cliente: o que ele
                precisa da tela e a instrucao, nao o nome do estado.
              */}
              {!terminalMorto && !terminalCharge.settled && (
                <strong className="wt-terminal-call">
                  {t("waiter.checkout.terminal.tapCard")}
                </strong>
              )}

              <span className="wt-terminal-device">
                {t("waiter.checkout.terminal.device", {
                  device: terminalCharge.deviceLabel,
                })}
              </span>

              <p className="wt-terminal-status" role="status">
                {t(`waiter.checkout.terminal.state.${terminalCharge.state}`)}
              </p>

              {/*
                O CARTAO PRESENTE DEIXA RASTRO — e o que separa este trilho de
                uma anotacao a mao. Bandeira, quatro digitos e NSU sao o que o
                cliente confere no comprovante quando contesta.
              */}
              {terminalCharge.card && (
                <p className="wt-terminal-card">
                  {terminalCharge.card.brand && terminalCharge.card.last4
                    ? t("waiter.checkout.terminal.cardLine", {
                        brand: terminalCharge.card.brand,
                        last4: terminalCharge.card.last4,
                      })
                    : null}
                  {terminalCharge.card.authorizationCode ? (
                    <code>
                      {t("waiter.checkout.terminal.authorizationCode", {
                        code: terminalCharge.card.authorizationCode,
                      })}
                    </code>
                  ) : null}
                </p>
              )}

              {/*
                CANCELAR SO ENQUANTO HA O QUE CANCELAR.
                Depois de morta nao ha nada na maquininha para parar, e o botao
                vira "tentar de novo": e o que o garcom precisa quando o banco
                recusou e o cliente ja pegou outro cartao.
              */}
              {!terminalMorto && !terminalCharge.settled && (
                <button
                  type="button"
                  className="wt-btn"
                  disabled={terminalCanceling}
                  aria-busy={terminalCanceling}
                  onClick={() => void cancelarCobrancaTerminal()}
                >
                  {terminalCanceling
                    ? t("waiter.checkout.terminal.canceling")
                    : t("waiter.checkout.terminal.cancel")}
                </button>
              )}

              {terminalMorto && (
                <button
                  type="button"
                  className="wt-btn"
                  onClick={() => {
                    setTerminalCharge(null);
                    setTerminalNote(null);
                    terminalBillIdRef.current = null;
                  }}
                >
                  {terminalCharge.state === "ERROR"
                    ? t("waiter.checkout.terminal.retry")
                    : t("waiter.checkout.terminal.dismiss")}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      <label className="wt-note-field">
        <span>{t("waiter.checkout.noteLabel")}</span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t("waiter.checkout.notePlaceholder")}
          rows={3}
        />
      </label>

      {error && (
        <div className="wt-toast-error" role="alert">
          {error}
        </div>
      )}

      {walletPrompt && (
        <section className="wt-wallet-prompt" role="group">
          <strong>{t("waiter.checkout.wallet.title")}</strong>
          <span>{t("waiter.checkout.wallet.body")}</span>
          <label>
            <span>{t("waiter.checkout.wallet.reasonLabel")}</span>
            <textarea
              value={walletReason}
              onChange={(event) =>
                setWalletReason(event.target.value.slice(0, 240))
              }
              placeholder={t("waiter.checkout.wallet.reasonPlaceholder")}
              rows={2}
            />
          </label>
          <div className="wt-wallet-prompt-actions">
            <button
              type="button"
              className="wt-btn wt-btn-secondary"
              onClick={() => {
                setWalletPrompt(false);
                setWalletReason("");
              }}
            >
              {t("waiter.checkout.wallet.cancel")}
            </button>
            <button
              type="button"
              className="wt-btn wt-btn-primary"
              disabled={pay.isPending || walletReason.trim().length < 3}
              onClick={() => pay.mutate({ walletReason: walletReason.trim() })}
            >
              {pay.isPending
                ? t("waiter.checkout.registering")
                : t("waiter.checkout.wallet.confirm")}
            </button>
          </div>
        </section>
      )}

      {/*
        UMA linha de motivo acima da CTA, com a mesma precedencia do `disabled`.
        Oito ramos desabilitavam este botao e nenhum deles dizia nada — e ele e
        o ponto exato onde o garcom encalha depois de percorrer o fluxo inteiro.
      */}
      {registerBlockReason && (
        <p className="wt-blocked-reason" role="status">
          {registerBlockReason}
        </p>
      )}

      {/*
        A conta se moveu debaixo do valor que esta no campo. A faixa nao e
        decorativa: enquanto ela estiver na tela a CTA fica cinza, porque
        registrar aqui aplicaria contra um restante que o garcom nunca viu.
      */}
      {remainingChanged && (
        <div className="wt-toast-error wt-amount-stale" role="alert">
          <span>
            {t("waiter.checkout.remainingChanged", {
              amount: money(remaining),
            })}
          </span>
          <button
            type="button"
            className="wt-btn"
            onClick={() => seedAmount(remaining)}
          >
            {t("waiter.checkout.useNewRemaining")}
          </button>
        </div>
      )}

      <div className="wt-actions wt-actions-fixed">
        <button
          type="button"
          className="wt-btn wt-btn-primary"
          disabled={
            registerBlocked ||
            amountCents === null ||
            pay.isPending ||
            splitBill.isPending ||
            remainingChanged ||
            (method !== "CASH" && amountCents > remaining)
          }
          onClick={() => pay.mutate({})}
        >
          {pay.isPending
            ? t("waiter.checkout.registering")
            : t("waiter.checkout.register", {
                amount:
                  amountCents === null
                    ? "—"
                    : money(Math.min(amountCents, remaining)),
              })}
        </button>
      </div>
    </div>
  );
}

/**
 * A tela substituta do pagamento — e ela NUNCA e um beco.
 *
 * Antes era so `<div className="wt-empty">{message}</div>`: sem cabecalho, sem
 * botao de voltar, sem nova tentativa. O garcom que caia aqui dependia da barra
 * inferior para escapar, e nas telas em que ela nao aparece nao escapava. O
 * cabecalho com o botao de voltar existia apenas no caminho de SUCESSO — que e
 * exatamente quando ele menos precisa.
 */
function CheckoutState({
  title,
  detail,
  tableCode,
  tone = "info",
  onBack,
  onRetry,
  retryLabel,
}: {
  title: string;
  detail?: string;
  tableCode?: string;
  tone?: "info" | "error";
  onBack?: () => void;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="wt-page wt-checkout-page">
      {onBack && (
        <div className="wt-backbar">
          <button
            type="button"
            className="wt-iconbtn"
            aria-label={t("waiter.detail.backAria")}
            onClick={onBack}
          >
            <ArrowLeft size={20} />
          </button>
          <h1>{t("waiter.checkout.header", { code: tableCode ?? "" })}</h1>
        </div>
      )}
      <div
        className={`wt-empty ${tone === "error" ? "wt-empty-error" : ""}`}
        role={tone === "error" ? "alert" : "status"}
      >
        <span>{title}</span>
        {detail && <small>{detail}</small>}
        {onRetry && retryLabel && (
          <button type="button" className="wt-btn" onClick={onRetry}>
            {retryLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function splitRemainingCents(
  split: NonNullable<Bill["splits"]>[number],
): number {
  const paid = (split.payments ?? []).reduce(
    (total, payment) =>
      total +
      payment.amountCents -
      (payment.reversals ?? []).reduce(
        (reversed, reversal) => reversed + reversal.amountCents,
        0,
      ),
    0,
  );
  return Math.max(0, split.totalCents - paid);
}
