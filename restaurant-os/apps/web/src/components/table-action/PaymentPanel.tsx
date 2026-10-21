import { operatorErrorMessage } from "../../lib/operator-error";
import {
  AlertTriangle,
  Banknote,
  Check,
  CircleCheck,
  Coins,
  Copy,
  CreditCard,
  FileText,
  Gift,
  Loader2,
  Minus,
  MoreHorizontal,
  Plus,
  QrCode,
  SplitSquareHorizontal,
  Ticket,
  Users,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Bill,
  type BillItem,
  type PaymentCharge,
  type PaymentMethod,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import {
  canOfferPixOnline,
  isPixOnlineUnavailableError,
} from "../../lib/pix-online-capability.js";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { paymentMethodLabel } from "../billing/billing.utils";
import { CardMachineLinkPicker } from "../billing/CardMachineLinkPicker";
import { TerminalManualPayment } from "../billing/TerminalManualPayment";
import {
  cardMachineReceiptLabel,
  useCardMachineAvailability,
} from "../billing/card-machine-labels";
import { splitRemainingCents } from "../billing/payment-balances";
import { PrintButton } from "../documents/PrintButton";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import "./payment-panel.css";

/*
 * A nota fiscal da conta da mesa (F5): o CPF antes de finalizar e a nota com
 * o QR e a impressao depois. Chega por `import()` com o texto fiscal; com a
 * nota desligada na filial, nao desenha nada.
 */
const FiscalBillStrip = retryableLazyComponent(() =>
  import("../settings/fiscal/fiscal-bill-entry").then((module) =>
    module.loadFiscalBillStrip(),
  ),
);

/*
 * Painel de pagamentos do workspace de mesa.
 *
 * Contrato estavel (a integracao no TableOperationModal depende desta
 * assinatura): recebe a Bill corrente, chama onBillChange com a Bill
 * retornada por cada mutacao e onNotify para toda mensagem ao operador.
 * A idempotencia anti-duplo-registro ja vive em api.registerBillPayment;
 * aqui bloqueamos duplo clique com o estado `busy` MAIS um ref sincrono,
 * porque `busy` so vale a partir do proximo render.
 *
 * DESENHO (16/08/2026): o caminho normal e escolher metodo e confirmar. O
 * valor NASCE igual ao restante — ninguem precisa decidir entre restante,
 * divisao e valor personalizado antes de cobrar. Divisao e uma acao que o
 * operador PEDE; enquanto ninguem pede, ela nao ocupa um pixel da tela.
 */

type AmountMode = "REMAINING" | "CUSTOM";
type SplitBuilderMode = "EQUAL" | "BY_SEAT" | "BY_ITEM" | "BY_AMOUNT";

const SPLIT_MIN = 2;
const SPLIT_MAX = 12;
const PIX_POLL_MS = 3_000;

/*
 * Voucher e cortesia saem do destaque de Pix/debito/credito/dinheiro: sao
 * excecao, nao o meio pelo qual o restaurante recebe. Ficam atras de
 * "Mais metodos".
 */
const MORE_METHODS: PaymentMethod[] = ["VOUCHER", "COURTESY"];

/*
 * Icone para o que a LIQUIDACAO produz, e nao o operador.
 *
 * Espelha a distincao que os rotulos ja fazem: QR para o Pix que veio do
 * gateway, cartao para o cobrado no link, e a carteira das maquininhas para o
 * aparelho que o sistema mandou cobrar. `CHANNEL_PREPAID` e `PENDING` caem no
 * generico de proposito — nao sao trilho nosso.
 */
const SETTLED_METHOD_ICON: Partial<Record<PaymentMethod, LucideIcon>> = {
  PIX_ONLINE: QrCode,
  CARD_ONLINE: CreditCard,
  CARD_TERMINAL_CREDIT: WalletCards,
  CARD_TERMINAL_DEBIT: WalletCards,
};

/* Metodos que passam por maquininha: o operador espera o terminal responder. */
const TERMINAL_METHODS: PaymentMethod[] = ["DEBIT_MACHINE", "CREDIT_MACHINE"];

function unitPriceOf(item: BillItem): number {
  return Math.round(item.totalCents / Math.max(1, item.quantity));
}

function limitMoneyText(raw: string): string {
  return raw.slice(0, 128);
}

function centsToInput(cents: number): string {
  return formatCurrency(Math.max(0, cents));
}

function Stepper({
  value,
  min,
  max,
  disabled,
  title,
  decreaseLabel,
  increaseLabel,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  title?: string;
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="paypanel-stepper">
      <button
        type="button"
        disabled={disabled || value <= min}
        title={title}
        aria-label={decreaseLabel}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        <Minus size={14} />
      </button>
      <strong>{value}</strong>
      <button
        type="button"
        disabled={disabled || value >= max}
        title={title}
        aria-label={increaseLabel}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

export function PaymentPanel({
  token,
  bill,
  canRegister,
  canSplit,
  disabled,
  onBillChange,
  onNotify,
  onFinish,
}: {
  token: string | null;
  bill: Bill;
  canRegister: boolean;
  canSplit: boolean;
  disabled?: boolean;
  onBillChange: (bill: Bill) => void | Promise<void>;
  onNotify: (message: string, severity?: "info" | "danger") => void;
  /*
   * Fechar a conta e liberar a mesa e uma transicao OPERACIONAL, e nao um
   * efeito colateral do ultimo pagamento. Opcional de proposito: quem monta o
   * painel decide se essa autoridade existe naquele contexto, e a ausencia do
   * handler nao inventa um botao que ninguem consegue honrar.
   */
  onFinish?: () => void | Promise<void>;
}) {
  const { t } = useTranslation();

  // Cortesia e desconto sao REGRAS DA FILIAL, nao decoracao. Numa conta nova
  // `allowCourtesy` nasce false e o botao de presente ficava la, colorido e
  // indistinguivel dos que funcionam, ate o 400 "Cortesia esta desabilitada".
  const flags = useOperationalFlags(token);
  const effectiveFeatureFlags = useEffectiveFeatureFlags();
  const pixOnlineEnabled = canOfferPixOnline(effectiveFeatureFlags);
  // Point Mini NFC 2 (15/10/2026): com conta do Mercado Pago ativa, o cartao
  // passado na maquininha pode ser achado na conta e registrado com comprovante.
  const cardMachineAvailable = useCardMachineAvailability(token);
  const { user } = useAuth();
  const terminalScopeKey = `${user?.tenantId ?? ""}:${user?.branchId ?? ""}:${user?.id ?? ""}:${user?.supportSession?.id ?? "direct"}`;
  const requireCourtesyReason = flags.requireCourtesyReason;
  // Duas condicoes independentes: a filial precisa PERMITIR a cortesia e o
  // perfil precisa TER a chave de perdao. Perdoar ate 100% da conta deixou de
  // morar em `bill.payment.register` — sem esta metade o operador escolheria
  // "Cortesia" e levaria 403 sem explicacao.
  const allowCourtesy =
    flags.allowCourtesy &&
    Boolean(user?.permissions?.includes("bill.courtesy.apply"));

  const [method, setMethod] = useState<PaymentMethod>("PIX_EXTERNAL");
  const [moreOpen, setMoreOpen] = useState(false);
  const [courtesyReason, setCourtesyReason] = useState("");
  const [amountMode, setAmountMode] = useState<AmountMode>("REMAINING");
  const [customText, setCustomText] = useState("");
  const [receivedText, setReceivedText] = useState("");
  const [busy, setBusy] = useState(false);
  const [terminalBlocked, setTerminalBlocked] = useState(true);
  const [terminalVisible, setTerminalVisible] = useState(false);
  const [targetSplitId, setTargetSplitId] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [redoOpen, setRedoOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitBuilderMode | null>(null);
  const [splitCount, setSplitCount] = useState(SPLIT_MIN);
  const [pixCharge, setPixCharge] = useState<PaymentCharge | null>(null);
  const [pixCreating, setPixCreating] = useState(false);
  const [byItemGroups, setByItemGroups] = useState<
    Array<Record<string, number>>
  >([]);
  const [byItemCurrent, setByItemCurrent] = useState<Record<string, number>>(
    {},
  );

  /*
   * `busy` nao protege o clique duplo REAL. React so re-renderiza depois do
   * evento, entao dois toques dentro do mesmo tick leem `busy === false` nos
   * dois. Este ref fecha na hora — e a acao aqui e cobrar dinheiro.
   */
  const inFlightRef = useRef(false);

  const items = bill.items ?? [];
  const splits = bill.splits ?? [];
  const payments = [...(bill.payments ?? [])].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const billRemaining = Math.max(0, bill.totalCents - bill.paidCents);
  const settled = bill.totalCents > 0 && bill.paidCents >= bill.totalCents;
  // Ja entrou dinheiro nesta conta? Muda a frase do botao: o segundo
  // pagamento nao e "registrar pagamento", e "registrar o que falta".
  const partiallyPaid = bill.paidCents > 0;
  // O backend bloqueia re-divisao com QUALQUER pagamento na conta (mesmo
  // estornado) — a UI espelha a mesma regra para o botao nunca mentir.
  const splitLocked = payments.length > 0;

  // Alvo do registro: com divisao criada o backend EXIGE billSplitId, entao o
  // alvo e sempre um quinhao em aberto (derivado — quitou por outra via, o
  // alvo avanca sozinho para o proximo quinhao aberto).
  const openSplits = splits.filter((split) => splitRemainingCents(split) > 0);
  const selectedSplit =
    openSplits.find((split) => split.id === targetSplitId) ??
    (splits.length > 0 ? (openSplits[0] ?? null) : null);
  // A divisao cobre so o consumo que existia quando ela foi feita. Se a mesa
  // retomou o consumo depois de dividir, sobra um saldo que nao pertence a
  // quinhao nenhum — e o backend passa a aceita-lo SEM billSplitId. Sem esta
  // conta o botao continuava desabilitado pedindo "selecione um quinhao" que
  // nao existe, e a mesa ficava presa na tela mesmo com a API destravada.
  const unallocatedRemaining = Math.max(
    0,
    billRemaining -
      splits.reduce((total, split) => total + splitRemainingCents(split), 0),
  );
  const wholeBillLocked =
    splits.length > 0 && !selectedSplit && unallocatedRemaining <= 0;
  // Teto do alvo: nenhum quinhao pode cobrar mais do que a CONTA ainda deve.
  // Um desconto (ou item cancelado) aplicado DEPOIS da divisao encolhe a conta
  // sem encolher os quinhoes; sem este Math.min a tela ofereceria os R$ 20 do
  // quinhao numa conta que so deve R$ 10, e o operador so descobriria pela
  // recusa do servidor — que aplica exatamente o mesmo teto.
  const targetRemaining = selectedSplit
    ? Math.min(splitRemainingCents(selectedSplit), billRemaining)
    : splits.length > 0
      ? unallocatedRemaining
      : billRemaining;

  const customResult = parseMoneyInput(customText, {
    minCents: 1,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const customCents = customResult.ok ? customResult.cents : null;
  // PADRAO = RESTANTE. O valor personalizado so existe quando o operador pediu
  // "Dividir conta > Por valor"; sem isso a tela nunca pergunta quanto cobrar.
  const amountCents =
    amountMode === "REMAINING" ? targetRemaining : customCents;

  const receivedResult =
    method === "CASH" && receivedText.trim()
      ? parseMoneyInput(receivedText, {
          minCents: 1,
          maxCents: MAX_MONEY_INPUT_CENTS,
        })
      : null;
  const receivedCents = receivedResult?.ok ? receivedResult.cents : null;
  const changeCents =
    receivedCents !== null && amountCents !== null
      ? Math.max(0, receivedCents - amountCents)
      : 0;
  const cashShortfall =
    method === "CASH" &&
    receivedCents !== null &&
    amountCents !== null &&
    receivedCents < amountCents;

  const locked =
    Boolean(disabled) || busy || !token || (canRegister && terminalBlocked);
  const disabledHint = disabled
    ? t("tableOps.paypanel.disabledHint")
    : undefined;
  const terminalMethod = TERMINAL_METHODS.includes(method);
  // Enquanto um QR VIVO existe, registrar a mao pela mesma conta cobraria duas
  // vezes. Expirada, falhada ou cancelada a cobranca esta MORTA: continuar
  // travando o registro manual prenderia a mesa numa espera que nunca termina.
  const pixDead =
    pixCharge !== null &&
    pixCharge.status !== "PENDING" &&
    pixCharge.status !== "PAID";
  const pixPending = pixCharge !== null && !pixDead;

  const methodOptions: Array<{
    value: PaymentMethod;
    label: string;
    Icon: LucideIcon;
  }> = [
    {
      value: "PIX_EXTERNAL",
      label: t("tableOps.paypanel.methodPix"),
      Icon: QrCode,
    },
    {
      value: "DEBIT_MACHINE",
      label: t("tableOps.paypanel.methodDebit"),
      Icon: WalletCards,
    },
    {
      value: "CREDIT_MACHINE",
      label: t("tableOps.paypanel.methodCredit"),
      Icon: CreditCard,
    },
    {
      value: "CASH",
      label: t("tableOps.paypanel.methodCash"),
      Icon: Banknote,
    },
    {
      value: "VOUCHER",
      label: t("tableOps.paypanel.methodVoucher"),
      Icon: Ticket,
    },
    {
      value: "COURTESY",
      label: t("tableOps.paypanel.methodCourtesy"),
      Icon: Gift,
    },
  ];

  /**
   * O que o operador PODE escolher agora. Derivada, e nao um filtro sobre
   * `methodOptions`, de proposito: `methodMeta` le a lista COMPLETA para
   * rotular pagamentos ja registrados. Filtrar a lista original faria uma
   * cortesia lancada antes de o dono desligar a flag reaparecer no historico
   * como "Pendente" — historico falsificado, defeito pior que o que estamos
   * consertando.
   */
  const selectableMethods = methodOptions.filter(
    (option) => option.value !== "COURTESY" || allowCourtesy,
  );

  // "Mais metodos" nunca pode esconder o metodo ATIVO: um botao selecionado que
  // some do grupo e o mesmo estado invisivel que o efeito abaixo previne.
  const moreVisible = moreOpen || MORE_METHODS.includes(method);
  const hasMoreMethods = selectableMethods.some((option) =>
    MORE_METHODS.includes(option.value),
  );

  // O metodo selecionado nao pode sobreviver ao desaparecimento do proprio
  // botao. Sem isto, um refetch que desliga a cortesia deixaria o operador com
  // COURTESY ativo e NENHUM botao marcado na barra — estado invisivel que so se
  // revela no 400 do servidor.
  useEffect(() => {
    if (method === "COURTESY" && !allowCourtesy) {
      setMethod("PIX_EXTERNAL");
      setCourtesyReason("");
    }
  }, [allowCourtesy, method]);

  /*
   * Cobranca Pix integrada: enquanto o QR esta na mesa, a tela pergunta ao
   * provedor. Liquidou, a conta e RELIDA do servidor — o painel nunca deduz
   * dinheiro que ele mesmo nao viu chegar.
   */
  useEffect(() => {
    if (!token || !pixCharge) return;
    if (pixCharge.status !== "PENDING" && pixCharge.status !== "PAID") return;
    let alive = true;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const refreshed = await api.payments.refreshCharge(
            token,
            pixCharge.id,
          );
          if (!alive) return;
          if (refreshed.status !== "SETTLED") {
            setPixCharge(refreshed);
            return;
          }
          window.clearInterval(timer);
          setPixCharge(null);
          const fresh = await api.bill(token, bill.id);
          if (!alive) return;
          await Promise.resolve(onBillChange(fresh));
          onNotify(t("billing.pix.settled"));
        } catch {
          /* rede oscilou: a proxima volta tenta de novo */
        }
      })();
    }, PIX_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, bill.id, pixCharge?.id, pixCharge?.status]);

  /*
   * O QUE NAO SE ESCOLHE TAMBEM PRECISA DE NOME — e ate 26/08/2026 nao tinha.
   *
   * `methodOptions` e a lista do que o OPERADOR pode marcar. Mas a comanda
   * tambem recebe lancamentos que nascem da LIQUIDACAO: `PIX_ONLINE`,
   * `CARD_ONLINE`, as duas maquininhas do sistema e o pre-pago do marketplace.
   * Nenhum deles esta (nem pode estar) na lista de registrar a mao — o proprio
   * tipo `PaymentMethod` diz isso: "aparece nos rotulos e nos relatorios, e em
   * nenhuma lista de registrar pagamento".
   *
   * O fallback antigo dava a TODOS eles o rotulo `methodPending`, "Pendente".
   * Era a palavra oposta ao que aconteceu: sao exatamente os metodos em que o
   * dinheiro JA entrou, conferido contra o provedor antes de virar linha. Um
   * Pix online liquidado aparecia na mesa como "Pendente" — e o operador, lendo
   * pendencia onde ha pagamento, ou cobra de novo ou segura a mesa esperando
   * algo que ja chegou.
   *
   * `paymentMethodLabel` e o catalogo canonico, exaustivo por tipo, que os
   * relatorios e a gaveta ja usam. Aqui ele passa a ser a segunda parada, e a
   * unica coisa que continua caindo em "Pendente" e o proprio `PENDING`.
   */
  function methodMeta(value: PaymentMethod): {
    label: string;
    Icon: LucideIcon;
  } {
    const option = methodOptions.find((candidate) => candidate.value === value);
    if (option) return { label: option.label, Icon: option.Icon };
    return {
      label: paymentMethodLabel(t, value),
      Icon: SETTLED_METHOD_ICON[value] ?? Coins,
    };
  }

  function errorMessage(error: unknown): string {
    return operatorErrorMessage(error, t, t("tableOps.paypanel.errorGeneric"));
  }

  /** Volta o alvo para o caminho normal: a conta inteira que ainda falta. */
  function chargeWholeRemaining() {
    setAmountMode("REMAINING");
    setCustomText("");
    setSplitOpen(false);
    setSplitMode(null);
  }

  function toggleMoreMethods() {
    if (moreVisible) {
      // Recolher com um metodo secundario ativo o deixaria selecionado e
      // invisivel. A selecao volta ao padrao, e o operador VE isso acontecer.
      if (MORE_METHODS.includes(method)) {
        setMethod("PIX_EXTERNAL");
        setCourtesyReason("");
      }
      setMoreOpen(false);
      return;
    }
    setMoreOpen(true);
  }

  async function register() {
    if (!token || locked || !canRegister || settled) return;
    // Clique duplo: `busy` so chega no proximo render, este ref fecha agora.
    if (inFlightRef.current) return;
    if (pixPending) {
      onNotify(t("tableOps.paypanel.pixBlocksManual"), "danger");
      return;
    }
    // Cinto e suspensorio para a corrida: as flags chegam por refetch, e o
    // metodo vive em `useState`. Entre o refetch que desliga a cortesia e o
    // efeito que troca a selecao existe uma janela em que COURTESY continua
    // selecionado. O servidor recusaria; recusar aqui devolve uma frase util.
    if (method === "COURTESY" && !allowCourtesy) {
      onNotify(t("tableOps.paypanel.courtesyDisabled"), "danger");
      return;
    }
    if (
      method === "COURTESY" &&
      requireCourtesyReason &&
      !courtesyReason.trim()
    ) {
      onNotify(t("tableOps.paypanel.courtesyReasonRequired"), "danger");
      return;
    }
    if (wholeBillLocked) {
      onNotify(t("tableOps.paypanel.pickSplit"), "danger");
      return;
    }
    if (amountCents === null) {
      onNotify(
        t(
          moneyInputErrorKey(
            customResult.ok ? "INVALID_FORMAT" : customResult.code,
          ),
        ),
        "danger",
      );
      return;
    }
    if (method === "CASH" && receivedResult !== null && !receivedResult.ok) {
      onNotify(t(moneyInputErrorKey(receivedResult.code)), "danger");
      return;
    }
    if (amountCents <= 0) {
      onNotify(t("tableOps.paypanel.invalidAmount"));
      return;
    }
    if (amountCents > targetRemaining) {
      onNotify(
        t("tableOps.paypanel.overRemaining", {
          amount: formatCurrency(targetRemaining),
        }),
      );
      return;
    }
    if (cashShortfall) {
      onNotify(
        t("tableOps.paypanel.shortfall", {
          amount: formatCurrency(amountCents - (receivedCents ?? 0)),
        }),
      );
      return;
    }

    // CASH e COURTESY sao mutuamente exclusivos, entao a nota do troco e o
    // motivo da cortesia nunca competem pelo mesmo campo.
    const note =
      method === "CASH" && receivedCents !== null
        ? t("tableOps.paypanel.cashNote", {
            received: formatCurrency(receivedCents),
            change: formatCurrency(changeCents),
          })
        : method === "COURTESY"
          ? courtesyReason.trim() || undefined
          : undefined;
    const payment = {
      method,
      amountCents,
      ...(note ? { note } : {}),
      ...(selectedSplit ? { billSplitId: selectedSplit.id } : {}),
    };

    inFlightRef.current = true;
    setBusy(true);
    try {
      const registration = await api.registerBillPayment(
        token,
        bill.id,
        payment,
      );
      // A chave de idempotencia so e confirmada DEPOIS de a UI refletir o
      // pagamento — se o refresh falhar, a chave sobrevive e um retry
      // legitimo e deduplicado pelo backend em vez de virar pagamento duplo.
      await Promise.resolve(onBillChange(registration.bill));
      await api.confirmBillPaymentIntent(
        bill.id,
        payment,
        registration.idempotencyKey,
      );
      const nextRemaining = Math.max(
        0,
        registration.bill.totalCents - registration.bill.paidCents,
      );
      onNotify(
        nextRemaining <= 0
          ? t("tableOps.paypanel.notifySettled")
          : t("tableOps.paypanel.notifyRegistered", {
              amount: formatCurrency(amountCents),
              remaining: formatCurrency(nextRemaining),
            }),
      );
      // O proximo pagamento volta ao padrao: cobrar o que ainda falta.
      chargeWholeRemaining();
      setReceivedText("");
    } catch (error) {
      onNotify(errorMessage(error), "danger");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  async function cardMachineLinked(next: Bill) {
    // Mesmo desfecho do registro de sempre: a conta reflete, a frase diz quanto
    // falta, e o proximo pagamento volta a cobrar o restante.
    await Promise.resolve(onBillChange(next));
    const nextRemaining = Math.max(0, next.totalCents - next.paidCents);
    onNotify(
      nextRemaining <= 0
        ? t("tableOps.paypanel.notifySettled")
        : t("tableOps.paypanel.notifyRegistered", {
            amount: formatCurrency(amountCents ?? 0),
            remaining: formatCurrency(nextRemaining),
          }),
    );
    chargeWholeRemaining();
  }

  async function createPixCharge() {
    if (!pixOnlineEnabled) {
      onNotify(t("billing.pix.disabled"), "danger");
      return;
    }
    if (!token || locked || pixCreating || pixPending) return;
    if (amountCents === null || amountCents <= 0) {
      onNotify(t("tableOps.paypanel.invalidAmount"), "danger");
      return;
    }
    setPixCreating(true);
    try {
      const created = await api.payments.createPixCharge(
        token,
        bill.id,
        amountCents,
        selectedSplit?.id,
      );
      setPixCharge(created);
    } catch (error) {
      // 503 e o provider desligado; o stop-ship novo usa 409 com sua mensagem
      // especifica. Outro 409 continua explicando o conflito financeiro real.
      onNotify(
        isPixOnlineUnavailableError(error)
          ? t("billing.pix.disabled")
          : errorMessage(error),
        "danger",
      );
    } finally {
      setPixCreating(false);
    }
  }

  async function copyPixCode() {
    if (!pixCharge?.qrText) return;
    try {
      await navigator.clipboard.writeText(pixCharge.qrText);
      onNotify(t("billing.pix.copied"));
    } catch {
      onNotify(t("billing.pix.copyError"), "danger");
    }
  }

  async function applySplit(
    request:
      | { mode: "EQUAL" | "BY_SEAT"; count: number }
      | {
          mode: "BY_ITEM";
          groups: Array<{
            name?: string;
            items: Array<{ billItemId: string; quantity: number }>;
          }>;
        },
  ) {
    if (!token || locked || !canSplit) return;
    setBusy(true);
    try {
      const updated = await api.splitBill(token, bill.id, request);
      await Promise.resolve(onBillChange(updated));
      onNotify(
        t("tableOps.paypanel.splitCreated", {
          count: (updated.splits ?? []).length,
        }),
      );
      setRedoOpen(false);
      setSplitOpen(false);
      setSplitMode(null);
      setByItemGroups([]);
      setByItemCurrent({});
      // Com divisao criada, o registro exige um quinhao — seleciona o
      // primeiro em aberto para o CTA nunca apontar para a conta inteira.
      const firstOpen = (updated.splits ?? []).find(
        (split) => splitRemainingCents(split) > 0,
      );
      setTargetSplitId(firstOpen?.id ?? null);
    } catch (error) {
      onNotify(errorMessage(error), "danger");
    } finally {
      setBusy(false);
    }
  }

  // ------- Divisao por item (alocacao sequencial, sem matriz) -------
  const itemById = new Map(items.map((item) => [item.id, item]));
  const closedAllocated: Record<string, number> = {};
  byItemGroups.forEach((group) => {
    Object.entries(group).forEach(([id, qty]) => {
      closedAllocated[id] = (closedAllocated[id] ?? 0) + qty;
    });
  });
  const availableFor = (item: BillItem) =>
    Math.max(0, item.quantity - (closedAllocated[item.id] ?? 0));
  const currentUnits = Object.values(byItemCurrent).reduce(
    (sum, qty) => sum + qty,
    0,
  );
  const unallocatedUnits =
    items.reduce((sum, item) => sum + availableFor(item), 0) - currentUnits;
  const byItemFinalGroupCount =
    byItemGroups.length +
    (currentUnits > 0 ? 1 : 0) +
    (unallocatedUnits > 0 ? 1 : 0);

  function groupTotal(group: Record<string, number>): number {
    return Object.entries(group).reduce((sum, [id, qty]) => {
      const item = itemById.get(id);
      return sum + (item ? unitPriceOf(item) * qty : 0);
    }, 0);
  }

  function setCurrentQty(itemId: string, qty: number) {
    setByItemCurrent((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[itemId];
      else next[itemId] = qty;
      return next;
    });
  }

  function closeCurrentPerson() {
    if (currentUnits === 0) return;
    setByItemGroups((groups) => [...groups, byItemCurrent]);
    setByItemCurrent({});
  }

  function cancelSplit() {
    setByItemGroups([]);
    setByItemCurrent({});
    setRedoOpen(false);
    // Cancelar a divisao devolve o alvo ao caso simples, inclusive quando o
    // operador tinha escolhido "Por valor" — senao o campo sumia com um valor
    // parcial ainda armado por tras da CTA.
    chargeWholeRemaining();
  }

  function submitByItem() {
    const groups = [...byItemGroups];
    if (currentUnits > 0) groups.push(byItemCurrent);
    const allocated: Record<string, number> = {};
    groups.forEach((group) => {
      Object.entries(group).forEach(([id, qty]) => {
        allocated[id] = (allocated[id] ?? 0) + qty;
      });
    });
    const rest: Record<string, number> = {};
    items.forEach((item) => {
      const left = item.quantity - (allocated[item.id] ?? 0);
      if (left > 0) rest[item.id] = left;
    });
    if (Object.keys(rest).length > 0) groups.push(rest);
    if (groups.length < 2) return;
    void applySplit({
      mode: "BY_ITEM",
      groups: groups.map((group) => ({
        items: Object.entries(group)
          .filter(([, qty]) => qty > 0)
          .map(([billItemId, quantity]) => ({ billItemId, quantity })),
      })),
    });
  }

  // A divisao so aparece quando alguem PEDE (splitOpen) ou quando ela ja
  // existe. Sem isso ela ocupava a tela do caso simples, que e a maioria.
  const builderVisible =
    canSplit && !splitLocked && (splits.length > 0 ? redoOpen : splitOpen);
  const splitSectionVisible = splits.length > 0 || builderVisible;
  const splitScopeActive = splitOpen || amountMode === "CUSTOM";

  const registerBlockTitle = disabled
    ? disabledHint
    : pixPending
      ? t("tableOps.paypanel.pixBlocksManual")
      : wholeBillLocked
        ? t("tableOps.paypanel.pickSplit")
        : amountCents === null
          ? t(
              moneyInputErrorKey(
                customResult.ok ? "INVALID_FORMAT" : customResult.code,
              ),
            )
          : amountCents <= 0
            ? t("tableOps.paypanel.invalidAmount")
            : amountCents > targetRemaining
              ? t("tableOps.paypanel.overRemaining", {
                  amount: formatCurrency(targetRemaining),
                })
              : cashShortfall
                ? t("tableOps.paypanel.shortfall", {
                    amount: formatCurrency(amountCents - (receivedCents ?? 0)),
                  })
                : receivedResult && !receivedResult.ok
                  ? t(moneyInputErrorKey(receivedResult.code))
                  : undefined;

  const ctaAmount =
    amountCents === null ? "—" : formatCurrency(Math.max(0, amountCents));
  const ctaLabel = busy
    ? terminalMethod
      ? t("tableOps.paypanel.terminalWaiting")
      : t("tableOps.paypanel.registerBusy")
    : partiallyPaid && amountCents !== null && amountCents === targetRemaining
      ? t("tableOps.paypanel.registerRemainingCta", { amount: ctaAmount })
      : t("tableOps.paypanel.registerCta", { amount: ctaAmount });

  const historyList = (
    <section className="paypanel-card paypanel-history">
      <header className="paypanel-card-head">
        <Coins size={14} />
        <strong>{t("tableOps.paypanel.historyTitle")}</strong>
        <span className="paypanel-count">{payments.length}</span>
      </header>
      {payments.length === 0 ? (
        <p className="paypanel-empty">{t("tableOps.paypanel.historyEmpty")}</p>
      ) : (
        <ul className="paypanel-history-list">
          {payments.map((payment) => {
            const meta = methodMeta(payment.method);
            const Icon = meta.Icon;
            const reversedCents = (payment.reversals ?? []).reduce(
              (sum, reversal) => sum + reversal.amountCents,
              0,
            );
            return (
              <li key={payment.id} className="paypanel-history-row">
                <span className="paypanel-history-icon">
                  <Icon size={15} />
                </span>
                <span className="paypanel-history-main">
                  <strong>{meta.label}</strong>
                  {payment.cardMachineReceipt &&
                    cardMachineReceiptLabel(payment.cardMachineReceipt, t) && (
                      <small>
                        {cardMachineReceiptLabel(payment.cardMachineReceipt, t)}
                      </small>
                    )}
                  {payment.note && <small>{payment.note}</small>}
                  {reversedCents > 0 && (
                    <small className="is-reversed">
                      {t("tableOps.paypanel.reversedTag", {
                        amount: formatCurrency(reversedCents),
                      })}
                    </small>
                  )}
                </span>
                <span className="paypanel-history-side">
                  <b>{formatCurrency(payment.amountCents)}</b>
                  <time>{formatTime(payment.createdAt)}</time>
                </span>
                <PrintButton
                  load={(printToken) =>
                    api.documents.paymentReceipt(printToken, payment.id)
                  }
                  escposPath={`payments/${payment.id}/receipt`}
                  reference={{ type: "payment", id: payment.id }}
                  permission="document.print_bill"
                  label={t("tableOps.paypanel.receiptCta")}
                  variant="chip"
                  className="paypanel-print"
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  /*
   * ------- O PAGAMENTO EM CURSO E UM LUGAR, NAO UM TRECHO DO FORMULARIO -------
   *
   * O QR do Pix, a espera da maquininha e qualquer outra resposta de metodo
   * moravam DENTRO do cartao de registrar, logo abaixo do botao que os cria.
   * Cada metodo com resposta visual empurrava o cartao para baixo, e o do Pix
   * — que carrega uma imagem de ~240px — empurrava tanto que a coluna passava
   * a rolar justamente no instante em que o cliente esta com o celular na mao
   * esperando o codigo aparecer.
   *
   * O erro nao era o tamanho do QR: era o QR estar num formulario. Um formulario
   * e uma sequencia de decisoes (quanto, como, confirmar); o que volta do metodo
   * escolhido e OUTRA COISA — um painel de acompanhamento, com vida propria e
   * tempo proprio.
   *
   * Separado, ele ganha lugar fixo na tela (a terceira faixa da coluna de
   * fechamento, ver table-operation-v2.css) e o cartao de acao volta a ter
   * altura constante, independente do metodo escolhido. O Pix pode crescer sem
   * empurrar ninguem, e a maquininha pode ocupar a mesma area sem inventar um
   * segundo lugar para a mesma ideia.
   */
  /*
   * A Point Mini NFC 2 nao e comandada por sistema nenhum: com Debito ou
   * Credito escolhido e conta do Mercado Pago ativa, a faixa mostra os
   * pagamentos da conta com o mesmo valor. O botao de registrar de sempre
   * continua valendo para quem nao achar o pagamento na lista.
   */
  const showCardMachine =
    cardMachineAvailable &&
    terminalMethod &&
    !busy &&
    !pixPending &&
    !wholeBillLocked &&
    amountCents !== null &&
    amountCents > 0 &&
    amountCents <= targetRemaining;
  const integratedTerminal = (
    <TerminalManualPayment
      key={`${token}:${terminalScopeKey}:${bill.id}:${canRegister}`}
      token={token}
      scopeKey={terminalScopeKey}
      billId={bill.id}
      amountCents={
        !wholeBillLocked &&
        amountCents !== null &&
        amountCents <= targetRemaining
          ? amountCents
          : null
      }
      billSplitId={selectedSplit?.id}
      kind={
        !settled && method === "CREDIT_MACHINE"
          ? "credit"
          : !settled && method === "DEBIT_MACHINE"
            ? "debit"
            : null
      }
      canRegister={canRegister}
      releaseEnabled={
        effectiveFeatureFlags.status === "ready" &&
        effectiveFeatureFlags.releaseCapabilitiesKnown &&
        effectiveFeatureFlags.releaseCapabilities.TERMINAL_ORDERS
      }
      disabled={Boolean(disabled) || busy || pixPending}
      onBlockedChange={setTerminalBlocked}
      onVisibleChange={setTerminalVisible}
      onBillChange={onBillChange}
    />
  );

  const temPagamentoEmCurso =
    Boolean(pixCharge) ||
    (terminalMethod && busy) ||
    showCardMachine ||
    terminalVisible;
  const pagamentoEmCurso = (
    <section
      className={
        temPagamentoEmCurso
          ? "paypanel-card paypanel-live"
          : "paypanel-terminal-host"
      }
      aria-label={t("tableOps.paypanel.liveTitle")}
    >
      {integratedTerminal}
      {pixCharge && (
        <div className="paypanel-pix">
          <div className="paypanel-pix-head">
            <strong>{formatCurrency(pixCharge.amountCents)}</strong>
            <button
              type="button"
              className="paypanel-ghost"
              onClick={() => setPixCharge(null)}
            >
              <X size={14} />
              {t("tableOps.paypanel.pixDiscard")}
            </button>
          </div>
          {/* QR morto nao vai para a mesa do cliente: ele leria o codigo,
                pagaria e ninguem receberia. */}
          {!pixDead && pixCharge.qrImageUrl && (
            <img
              className="paypanel-pix-qr"
              src={pixCharge.qrImageUrl}
              alt={t("billing.pix.qrAlt")}
            />
          )}
          {!pixDead && pixCharge.qrText && (
            <button
              type="button"
              className="paypanel-apply"
              onClick={() => void copyPixCode()}
            >
              <Copy size={15} />
              {t("billing.pix.copy")}
            </button>
          )}
          <p
            className={pixDead ? "paypanel-status is-dead" : "paypanel-status"}
            role="status"
          >
            {/* Roda-gigante ao lado de "expirou" seria mentira: nao ha
                  nada em andamento para esperar. */}
            {pixDead ? (
              <AlertTriangle size={14} />
            ) : (
              <Loader2 size={14} className="paypanel-spin" />
            )}
            {pixCharge.status === "PAID"
              ? t("billing.pix.paidSettling")
              : pixCharge.status === "EXPIRED"
                ? t("billing.pix.expired")
                : pixCharge.status === "FAILED"
                  ? t("billing.pix.failed")
                  : pixCharge.status === "CANCELLED"
                    ? t("tableOps.paypanel.pixCancelled")
                    : t("billing.pix.waiting")}
          </p>
          {!pixDead && (
            <p className="paypanel-hint">
              {t("tableOps.paypanel.pixDiscardHint")}
            </p>
          )}
        </div>
      )}

      {/* Cartao: a maquininha e quem responde, e a tela diz isso. */}
      {terminalMethod && busy && (
        <p className="paypanel-status" role="status">
          <Loader2 size={14} className="paypanel-spin" />
          {t("tableOps.paypanel.terminalWaiting")}
        </p>
      )}

      {showCardMachine && (
        <CardMachineLinkPicker
          token={token}
          billId={bill.id}
          amountCents={amountCents}
          billSplitId={selectedSplit?.id}
          disabled={locked}
          onLinked={cardMachineLinked}
        />
      )}
    </section>
  );

  // ------- Conta quitada: painel colapsa para o desfecho -------
  if (settled) {
    return (
      <div className="paypanel is-settled">
        <div className="paypanel-settled" role="status">
          <CircleCheck size={24} />
          <div className="paypanel-settled-copy">
            <strong>{t("tableOps.paypanel.settledTitle")}</strong>
            <span>{t("tableOps.paypanel.settledSubtitle")}</span>
          </div>
          <b>{formatCurrency(bill.paidCents)}</b>
        </div>
        <div className="paypanel-settled-actions">
          {onFinish && (
            <button
              type="button"
              className="paypanel-register"
              disabled={Boolean(disabled) || busy || terminalBlocked}
              title={disabledHint}
              onClick={() => void onFinish()}
            >
              <Check size={17} />
              <span>{t("tableOps.paypanel.finishCta")}</span>
            </button>
          )}
          <PrintButton
            load={(printToken) => api.documents.finalBill(printToken, bill.id)}
            escposPath={`bills/${bill.id}/final-bill`}
            reference={{ type: "bill", id: bill.id }}
            permission="document.print_bill"
            label={t("tableOps.paypanel.finalBillCta")}
            icon={<FileText size={15} />}
            className="paypanel-print paypanel-print-block"
          />
        </div>
        <Suspense fallback={null}>
          <FiscalBillStrip billId={bill.id} billStatus={bill.status} />
        </Suspense>
        {pagamentoEmCurso}
        {historyList}
      </div>
    );
  }

  return (
    <div className={disabled ? "paypanel is-disabled" : "paypanel"}>
      {/* Estado da conta: pago / restante, grande e tabular. */}
      <header className="paypanel-card paypanel-head">
        <span className="paypanel-kicker">{t("tableOps.paypanel.kicker")}</span>
        <div className="paypanel-figures">
          <div className="paypanel-figure">
            <span>{t("tableOps.paypanel.paid")}</span>
            <strong>{formatCurrency(bill.paidCents)}</strong>
          </div>
          <div className="paypanel-figure is-remaining">
            <span>{t("tableOps.paypanel.remaining")}</span>
            <strong>{formatCurrency(billRemaining)}</strong>
          </div>
        </div>
        <div className="paypanel-progress" aria-hidden="true">
          <i
            style={{
              width: `${
                bill.totalCents > 0
                  ? Math.min(100, (bill.paidCents / bill.totalCents) * 100)
                  : 0
              }%`,
            }}
          />
        </div>
        <div className="paypanel-breakdown">
          <span>
            {t("tableOps.paypanel.ofTotal", {
              total: formatCurrency(bill.totalCents),
            })}
          </span>
          {bill.serviceFeeCents > 0 && (
            <span>
              {t("tableOps.paypanel.serviceFee", {
                amount: formatCurrency(bill.serviceFeeCents),
              })}
            </span>
          )}
          {bill.discountCents > 0 && (
            <span>
              {t("tableOps.paypanel.discount", {
                amount: formatCurrency(bill.discountCents),
              })}
            </span>
          )}
        </div>
      </header>
      <Suspense fallback={null}>
        <FiscalBillStrip billId={bill.id} billStatus={bill.status} />
      </Suspense>

      {/* Registro de pagamento: metodo -> confirmar. */}
      {canRegister ? (
        <section className="paypanel-card paypanel-register-card">
          {/* Escopo da cobranca. O padrao ja esta certo — ninguem precisa
              escolher nada para cobrar a conta inteira. */}
          {canSplit && splits.length === 0 && bill.totalCents > 0 && (
            <div
              className="paypanel-seg paypanel-scope"
              role="group"
              aria-label={t("tableOps.paypanel.scopeLabel")}
            >
              <button
                type="button"
                aria-pressed={!splitScopeActive}
                className={!splitScopeActive ? "is-active" : ""}
                disabled={locked}
                title={disabledHint}
                onClick={chargeWholeRemaining}
              >
                {t("tableOps.paypanel.scopeWhole")}
              </button>
              <button
                type="button"
                aria-pressed={splitScopeActive}
                className={splitScopeActive ? "is-active" : ""}
                disabled={locked || splitLocked}
                title={
                  splitLocked
                    ? t("tableOps.paypanel.splitLocked")
                    : disabledHint
                }
                onClick={() => setSplitOpen(true)}
              >
                <SplitSquareHorizontal size={14} />
                {t("tableOps.paypanel.splitCreate")}
              </button>
            </div>
          )}

          {/* Divisao: quinhoes ja criados + construtor, so quando pedida. */}
          {splitSectionVisible && (
            <div className="paypanel-splits">
              <div className="paypanel-card-head">
                <SplitSquareHorizontal size={14} />
                <strong>{t("tableOps.paypanel.splitsTitle")}</strong>
                {canSplit && splits.length > 0 && !splitLocked && !redoOpen && (
                  <button
                    type="button"
                    className="paypanel-ghost"
                    disabled={locked}
                    title={disabledHint}
                    onClick={() => setRedoOpen(true)}
                  >
                    {t("tableOps.paypanel.splitRedo")}
                  </button>
                )}
              </div>

              {splits.length > 0 && (
                <ul className="paypanel-parts">
                  {splits.map((split, index) => {
                    const remaining = splitRemainingCents(split);
                    const partPaid = remaining <= 0;
                    const active = selectedSplit?.id === split.id;
                    return (
                      <li key={split.id}>
                        <button
                          type="button"
                          className={[
                            "paypanel-part",
                            active ? "is-active" : "",
                            partPaid ? "is-paid" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          aria-pressed={active}
                          disabled={locked || partPaid || !canRegister}
                          title={disabledHint}
                          onClick={() =>
                            setTargetSplitId(active ? null : split.id)
                          }
                        >
                          <span className="paypanel-part-name">
                            <Users size={13} />
                            {split.name ||
                              t("tableOps.paypanel.partFallback", {
                                index: index + 1,
                              })}
                          </span>
                          <span className="paypanel-part-value">
                            <b>{formatCurrency(split.totalCents)}</b>
                            {partPaid ? (
                              <em className="is-paid-tag">
                                <Check size={11} />
                                {t("tableOps.paypanel.partPaid")}
                              </em>
                            ) : (
                              <em>
                                {t("tableOps.paypanel.partRemaining", {
                                  amount: formatCurrency(remaining),
                                })}
                              </em>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {splits.length > 0 && splitLocked && (
                <p className="paypanel-hint">
                  {t("tableOps.paypanel.splitLocked")}
                </p>
              )}

              {builderVisible && (
                <div className="paypanel-builder">
                  <span className="paypanel-label">
                    {t("tableOps.paypanel.splitHow")}
                  </span>
                  <div className="paypanel-split-modes">
                    <button
                      type="button"
                      aria-pressed={splitMode === "EQUAL"}
                      className={splitMode === "EQUAL" ? "is-active" : ""}
                      disabled={locked}
                      title={disabledHint}
                      onClick={() => setSplitMode("EQUAL")}
                    >
                      {t("tableOps.paypanel.splitEqual")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={splitMode === "BY_SEAT"}
                      className={splitMode === "BY_SEAT" ? "is-active" : ""}
                      disabled={locked}
                      title={disabledHint}
                      onClick={() => setSplitMode("BY_SEAT")}
                    >
                      {t("tableOps.paypanel.splitBySeat")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={splitMode === "BY_ITEM"}
                      className={splitMode === "BY_ITEM" ? "is-active" : ""}
                      disabled={locked || items.length === 0}
                      title={
                        items.length === 0
                          ? t("tableOps.paypanel.byItemNoItems")
                          : disabledHint
                      }
                      onClick={() => setSplitMode("BY_ITEM")}
                    >
                      {t("tableOps.paypanel.splitByItem")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={splitMode === "BY_AMOUNT"}
                      className={splitMode === "BY_AMOUNT" ? "is-active" : ""}
                      disabled={locked}
                      title={disabledHint}
                      onClick={() => {
                        setSplitMode("BY_AMOUNT");
                        setAmountMode("CUSTOM");
                        // Nasce no restante: quem quer menos apaga, quem quer
                        // tudo nao digita nada.
                        setCustomText(centsToInput(targetRemaining));
                      }}
                    >
                      {t("tableOps.paypanel.splitByAmount")}
                    </button>
                  </div>

                  {splitMode === "BY_AMOUNT" && (
                    <p className="paypanel-hint">
                      {t("tableOps.paypanel.byAmountHint")}
                    </p>
                  )}

                  {(splitMode === "EQUAL" || splitMode === "BY_SEAT") && (
                    <div className="paypanel-builder-row">
                      <span className="paypanel-label">
                        {t("tableOps.paypanel.splitCount")}
                      </span>
                      <Stepper
                        value={splitCount}
                        min={SPLIT_MIN}
                        max={SPLIT_MAX}
                        disabled={locked}
                        title={disabledHint}
                        decreaseLabel={t("tableOps.paypanel.decrease")}
                        increaseLabel={t("tableOps.paypanel.increase")}
                        onChange={setSplitCount}
                      />
                      <b className="paypanel-preview">
                        {t("tableOps.paypanel.perPerson", {
                          amount: formatCurrency(
                            Math.ceil(bill.totalCents / splitCount),
                          ),
                        })}
                      </b>
                      <button
                        type="button"
                        className="paypanel-apply"
                        disabled={locked}
                        title={disabledHint}
                        onClick={() =>
                          void applySplit({
                            mode: splitMode,
                            count: splitCount,
                          })
                        }
                      >
                        {t("tableOps.paypanel.splitGenerate")}
                      </button>
                    </div>
                  )}

                  {splitMode === "BY_ITEM" && (
                    <div className="paypanel-byitem">
                      <p className="paypanel-hint">
                        {t("tableOps.paypanel.byItemHint")}
                      </p>
                      <ul className="paypanel-byitem-items">
                        {items.map((item) => {
                          const available = availableFor(item);
                          const current = byItemCurrent[item.id] ?? 0;
                          return (
                            <li key={item.id}>
                              <span className="paypanel-byitem-name">
                                <strong>{item.nameSnapshot}</strong>
                                <small>
                                  {item.quantity}× ·{" "}
                                  {formatCurrency(unitPriceOf(item))}
                                </small>
                              </span>
                              <Stepper
                                value={current}
                                min={0}
                                max={available}
                                disabled={locked || available === 0}
                                title={disabledHint}
                                decreaseLabel={t("tableOps.paypanel.decrease")}
                                increaseLabel={t("tableOps.paypanel.increase")}
                                onChange={(next) =>
                                  setCurrentQty(item.id, next)
                                }
                              />
                            </li>
                          );
                        })}
                      </ul>

                      {byItemGroups.length > 0 && (
                        <>
                          <ul className="paypanel-byitem-groups">
                            {byItemGroups.map((group, index) => (
                              <li key={index}>
                                <span>
                                  {t("tableOps.paypanel.byItemPerson", {
                                    index: index + 1,
                                  })}
                                </span>
                                <b>{formatCurrency(groupTotal(group))}</b>
                              </li>
                            ))}
                          </ul>
                          <p className="paypanel-hint">
                            {t("tableOps.paypanel.byItemEstimate")}
                          </p>
                        </>
                      )}

                      <div className="paypanel-byitem-actions">
                        <button
                          type="button"
                          className="paypanel-ghost"
                          disabled={locked || currentUnits === 0}
                          title={disabledHint}
                          onClick={closeCurrentPerson}
                        >
                          {t("tableOps.paypanel.byItemClosePerson", {
                            index: byItemGroups.length + 1,
                          })}
                        </button>
                        <span className="paypanel-units-left">
                          {t("tableOps.paypanel.byItemRemainingUnits", {
                            count: unallocatedUnits,
                          })}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="paypanel-apply"
                        disabled={locked || byItemFinalGroupCount < 2}
                        title={disabledHint}
                        onClick={submitByItem}
                      >
                        {t("tableOps.paypanel.byItemApply")}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    className="paypanel-ghost"
                    disabled={busy}
                    onClick={cancelSplit}
                  >
                    {t("tableOps.paypanel.splitCancel")}
                  </button>
                </div>
              )}
            </div>
          )}

          {selectedSplit && (
            <p className="paypanel-target-hint">
              {t("tableOps.paypanel.applyingTo", {
                name:
                  selectedSplit.name ||
                  t("tableOps.paypanel.partFallback", {
                    index:
                      splits.findIndex(
                        (split) => split.id === selectedSplit.id,
                      ) + 1,
                  }),
              })}
            </p>
          )}

          <span className="paypanel-label">
            {t("tableOps.paypanel.methodLabel")}
          </span>
          <div
            className="paypanel-methods"
            role="group"
            aria-label={t("tableOps.paypanel.methodLabel")}
          >
            {selectableMethods.map(({ value, label, Icon }) => {
              const secondary = MORE_METHODS.includes(value);
              // As excecoes moram na fileira de baixo (ver `paypanel-more`).
              if (secondary) return null;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={method === value}
                  className={[
                    "paypanel-method",
                    secondary ? "is-more" : "",
                    method === value ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  disabled={locked}
                  title={disabledHint}
                  onClick={() => setMethod(value)}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/*
            ABRIR AS EXCECOES NAO PODE CRESCER O FORMULARIO.

            Voucher e cortesia moravam na mesma grade dos quatro metodos
            normais. Revela-los criava uma TERCEIRA fileira de azulejos, o
            cartao de acao passava dos 515px de caixa e a coluna voltava a
            rolar — justamente no passo em que a pessoa esta escolhendo como
            receber.

            Eles nao sao um quinto e um sexto metodo: sao excecao, e o proprio
            desenho ja dizia isso dando a eles meio degrau de enfase. Como
            excecao, o lugar deles e a fileira do botao que os revela — a
            mesma que ja existia. Aberto ou fechado, o formulario tem a mesma
            altura.
          */}
          {hasMoreMethods && (
            <div className="paypanel-more">
              {moreVisible &&
                selectableMethods
                  .filter(({ value }) => MORE_METHODS.includes(value))
                  .map(({ value, label, Icon }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={method === value}
                      className={
                        method === value
                          ? "paypanel-method is-more is-active"
                          : "paypanel-method is-more"
                      }
                      disabled={locked}
                      title={disabledHint}
                      onClick={() => setMethod(value)}
                    >
                      <Icon size={15} />
                      <span>{label}</span>
                    </button>
                  ))}
              <button
                type="button"
                className={
                  moreVisible
                    ? "paypanel-ghost paypanel-more-toggle is-compact"
                    : "paypanel-ghost paypanel-more-toggle"
                }
                aria-expanded={moreVisible}
                aria-label={
                  moreVisible ? t("tableOps.paypanel.lessMethods") : undefined
                }
                disabled={locked}
                title={disabledHint}
                onClick={toggleMoreMethods}
              >
                {/*
                  FECHADO ele precisa ser LIDO; aberto, so reconhecido.

                  Com os tres itens escritos por extenso a fileira pedia 461px
                  numa caixa de 313 e quebrava em duas linhas — voltando a
                  crescer o formulario, que e o que esta fileira existe para
                  evitar. Fechado, o rotulo fica inteiro: ninguem procura
                  "voucher" atras de um icone que nunca leu. Aberto, as duas
                  excecoes ja estao a vista e o botao guarda so o gesto de
                  recolher, com o nome preservado em `aria-label`.
                */}
                <MoreHorizontal size={14} />
                {!moreVisible && t("tableOps.paypanel.moreMethods")}
              </button>
            </div>
          )}

          {/*
            Perdoar dinheiro tem de deixar rastro. A filial exige o motivo por
            padrao (`requireCourtesyReason` nasce true), e sem este campo a
            cortesia falhava em 100% das tentativas com "Informe o motivo da
            cortesia" — um metodo oferecido que nunca podia dar certo.
            Reusa `paypanel-field`, que ja carrega a fonte de 16px que impede o
            iPad de dar zoom ao focar.
          */}
          {method === "COURTESY" && requireCourtesyReason && (
            /* A classe extra e o gancho que a folha usa para apertar os vaos
               deste passo: como o dinheiro, a cortesia tem um campo a mais que
               os outros metodos e sem isso o cartao passa da caixa. */
            <label className="paypanel-field paypanel-courtesy">
              <span>{t("tableOps.paypanel.courtesyReasonLabel")}</span>
              <input
                type="text"
                autoComplete="off"
                value={courtesyReason}
                disabled={locked}
                title={disabledHint}
                placeholder={t("tableOps.paypanel.courtesyReasonPlaceholder")}
                onChange={(event) => setCourtesyReason(event.target.value)}
              />
            </label>
          )}

          {/* Valor: nasce no restante e so vira campo quando o operador pede
              "Dividir conta > Por valor". */}
          {amountMode === "CUSTOM" ? (
            <div className="paypanel-amount">
              <label className="paypanel-field">
                <span>{t("tableOps.paypanel.customLabel")}</span>
                <input
                  inputMode="decimal"
                  autoComplete="off"
                  value={customText}
                  placeholder={formatCurrency(0)}
                  disabled={locked}
                  title={disabledHint}
                  aria-invalid={!customResult.ok}
                  onChange={(event) =>
                    setCustomText(limitMoneyText(event.target.value))
                  }
                />
                {!customResult.ok && customText && (
                  <small role="alert">
                    {t(moneyInputErrorKey(customResult.code))}
                  </small>
                )}
              </label>
              <button
                type="button"
                className="paypanel-ghost"
                disabled={locked}
                onClick={chargeWholeRemaining}
              >
                {t("tableOps.paypanel.chargeRemaining")}
              </button>
            </div>
          ) : (
            <div className="paypanel-amount is-fixed">
              <span className="paypanel-label">
                {t("tableOps.paypanel.amountLabel")}
              </span>
              <strong>{formatCurrency(targetRemaining)}</strong>
            </div>
          )}

          {/* Dinheiro: recebido e troco. */}
          {method === "CASH" && (
            <div className="paypanel-cash">
              <label className="paypanel-field">
                <span>{t("tableOps.paypanel.receivedLabel")}</span>
                <input
                  inputMode="decimal"
                  autoComplete="off"
                  value={receivedText}
                  placeholder={formatCurrency(0)}
                  disabled={locked}
                  title={disabledHint}
                  aria-invalid={Boolean(receivedResult && !receivedResult.ok)}
                  onChange={(event) =>
                    setReceivedText(limitMoneyText(event.target.value))
                  }
                />
                {receivedResult && !receivedResult.ok && (
                  <small role="alert">
                    {t(moneyInputErrorKey(receivedResult.code))}
                  </small>
                )}
              </label>
              <div className="paypanel-change">
                <span>{t("tableOps.paypanel.changeLabel")}</span>
                <strong>{formatCurrency(changeCents)}</strong>
              </div>
            </div>
          )}

          {cashShortfall && (
            <p className="paypanel-hint is-warning">
              {t("tableOps.paypanel.shortfall", {
                amount: formatCurrency(
                  (amountCents ?? 0) - (receivedCents ?? 0),
                ),
              })}
              <button
                type="button"
                className="paypanel-ghost"
                disabled={locked}
                onClick={() => {
                  setAmountMode("CUSTOM");
                  setCustomText(centsToInput(receivedCents ?? 0));
                }}
              >
                {t("tableOps.paypanel.useReceived")}
              </button>
            </p>
          )}

          {/* Pix: valor, gerar QR e a espera explicita. */}
          {pixOnlineEnabled && method === "PIX_EXTERNAL" && !pixPending && (
            <button
              type="button"
              className="paypanel-apply"
              disabled={locked || pixCreating || amountCents === null}
              title={registerBlockTitle}
              onClick={() => void createPixCharge()}
              aria-busy={pixCreating}
            >
              {pixCreating ? (
                <Loader2 size={15} className="paypanel-spin" />
              ) : (
                <QrCode size={15} />
              )}
              {pixCreating
                ? t("billing.pix.creating")
                : t("tableOps.paypanel.pixGenerate")}
            </button>
          )}

          <button
            type="button"
            className="paypanel-register"
            disabled={
              locked ||
              pixPending ||
              wholeBillLocked ||
              amountCents === null ||
              amountCents <= 0 ||
              amountCents > targetRemaining ||
              cashShortfall
            }
            aria-busy={busy}
            title={registerBlockTitle}
            onClick={() => void register()}
          >
            {busy ? (
              <Loader2 size={17} className="paypanel-spin" />
            ) : (
              <Check size={17} />
            )}
            <span>{ctaLabel}</span>
          </button>
        </section>
      ) : (
        <p className="paypanel-hint">
          {t("tableOps.paypanel.noRegisterPermission")}
        </p>
      )}

      {pagamentoEmCurso}
      {historyList}
    </div>
  );
}
