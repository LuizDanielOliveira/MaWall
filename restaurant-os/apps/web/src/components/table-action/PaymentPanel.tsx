import {
  Banknote,
  Check,
  CircleCheck,
  Coins,
  CreditCard,
  Gift,
  Loader2,
  Minus,
  Plus,
  QrCode,
  SplitSquareHorizontal,
  Ticket,
  Users,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  ApiError,
  type Bill,
  type BillItem,
  type BillSplit,
  type PaymentMethod,
} from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import "./payment-panel.css";

/*
 * Painel de pagamentos do workspace de mesa.
 *
 * Contrato estável (a integração no TableOperationModal depende desta
 * assinatura): recebe a Bill corrente, chama onBillChange com a Bill
 * retornada por cada mutação e onNotify para toda mensagem ao operador.
 * A idempotência anti-duplo-registro já vive em api.registerBillPayment;
 * aqui só bloqueamos duplo clique com o estado `busy`.
 */

type AmountMode = "REMAINING" | "EVEN" | "CUSTOM";
type SplitBuilderMode = "EQUAL" | "BY_SEAT" | "BY_ITEM";

const EVEN_MIN = 2;
const EVEN_MAX = 12;

function splitPaidCents(split: BillSplit): number {
  return (split.payments ?? []).reduce(
    (sum, payment) =>
      sum +
      payment.amountCents -
      (payment.reversals ?? []).reduce(
        (reversed, reversal) => reversed + reversal.amountCents,
        0,
      ),
    0,
  );
}

function splitRemainingCents(split: BillSplit): number {
  return Math.max(0, split.totalCents - splitPaidCents(split));
}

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
}: {
  token: string | null;
  bill: Bill;
  canRegister: boolean;
  canSplit: boolean;
  disabled?: boolean;
  onBillChange: (bill: Bill) => void | Promise<void>;
  onNotify: (message: string, severity?: "info" | "danger") => void;
}) {
  const { t } = useTranslation();

  // Cortesia e desconto sao REGRAS DA FILIAL, nao decoracao. Numa conta nova
  // `allowCourtesy` nasce false e o botao de presente ficava la, colorido e
  // indistinguivel dos que funcionam, ate o 400 "Cortesia esta desabilitada".
  const flags = useOperationalFlags(token);
  const { user } = useAuth();
  const requireCourtesyReason = flags.requireCourtesyReason;
  // Duas condicoes independentes: a filial precisa PERMITIR a cortesia e o
  // perfil precisa TER a chave de perdao. Perdoar ate 100% da conta deixou de
  // morar em `bill.payment.register` — sem esta metade o operador escolheria
  // "Cortesia" e levaria 403 sem explicacao.
  const allowCourtesy =
    flags.allowCourtesy &&
    Boolean(user?.permissions?.includes("bill.courtesy.apply"));

  const [method, setMethod] = useState<PaymentMethod>("PIX_EXTERNAL");
  const [courtesyReason, setCourtesyReason] = useState("");
  const [amountMode, setAmountMode] = useState<AmountMode>("REMAINING");
  const [evenCount, setEvenCount] = useState(EVEN_MIN);
  const [customText, setCustomText] = useState("");
  const [receivedText, setReceivedText] = useState("");
  const [busy, setBusy] = useState(false);
  const [targetSplitId, setTargetSplitId] = useState<string | null>(null);
  const [redoOpen, setRedoOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitBuilderMode>("EQUAL");
  const [splitCount, setSplitCount] = useState(EVEN_MIN);
  const [byItemGroups, setByItemGroups] = useState<
    Array<Record<string, number>>
  >([]);
  const [byItemCurrent, setByItemCurrent] = useState<Record<string, number>>(
    {},
  );

  const items = bill.items ?? [];
  const splits = bill.splits ?? [];
  const payments = [...(bill.payments ?? [])].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const billRemaining = Math.max(0, bill.totalCents - bill.paidCents);
  const settled = bill.totalCents > 0 && bill.paidCents >= bill.totalCents;
  // O backend bloqueia re-divisao com QUALQUER pagamento na conta (mesmo
  // estornado) — a UI espelha a mesma regra para o botao nunca mentir.
  const splitLocked = payments.length > 0;

  // Alvo do registro: com divisao criada o backend EXIGE billSplitId, entao o
  // alvo e sempre um quinhao em aberto (derivado — quitou por outra via, o
  // alvo avanca sozinho para o proximo quinhao aberto).
  const openSplits = splits.filter(
    (split) => !split.isPaid && splitRemainingCents(split) > 0,
  );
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

  const evenShare =
    targetRemaining > 0
      ? Math.min(targetRemaining, Math.ceil(targetRemaining / evenCount))
      : 0;
  const customResult = parseMoneyInput(customText, {
    minCents: 1,
    maxCents: MAX_MONEY_INPUT_CENTS,
  });
  const customCents = customResult.ok ? customResult.cents : null;
  const amountCents =
    amountMode === "REMAINING"
      ? targetRemaining
      : amountMode === "EVEN"
        ? evenShare
        : customCents;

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

  const locked = Boolean(disabled) || busy || !token;
  const disabledHint = disabled
    ? t(
        "tableOps.paypanel.disabledHint",
        "Indisponível agora — offline, sem permissão ou conta encerrada.",
      )
    : undefined;

  const methodOptions: Array<{
    value: PaymentMethod;
    label: string;
    Icon: LucideIcon;
  }> = [
    {
      value: "PIX_EXTERNAL",
      label: t("tableOps.paypanel.methodPix", "Pix"),
      Icon: QrCode,
    },
    {
      value: "DEBIT_MACHINE",
      label: t("tableOps.paypanel.methodDebit", "Débito"),
      Icon: WalletCards,
    },
    {
      value: "CREDIT_MACHINE",
      label: t("tableOps.paypanel.methodCredit", "Crédito"),
      Icon: CreditCard,
    },
    {
      value: "CASH",
      label: t("tableOps.paypanel.methodCash", "Dinheiro"),
      Icon: Banknote,
    },
    {
      value: "VOUCHER",
      label: t("tableOps.paypanel.methodVoucher", "Voucher"),
      Icon: Ticket,
    },
    {
      value: "COURTESY",
      label: t("tableOps.paypanel.methodCourtesy", "Cortesia"),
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

  function methodMeta(value: PaymentMethod): { label: string; Icon: LucideIcon } {
    const option = methodOptions.find((candidate) => candidate.value === value);
    if (option) return { label: option.label, Icon: option.Icon };
    return {
      label: t("tableOps.paypanel.methodPending", "Pendente"),
      Icon: Coins,
    };
  }

  function errorMessage(error: unknown): string {
    if (error instanceof ApiError && error.message) return error.message;
    return t(
      "tableOps.paypanel.errorGeneric",
      "Não foi possível concluir. Verifique a conexão e tente novamente.",
    );
  }

  async function register() {
    if (!token || locked || !canRegister || settled) return;
    // Cinto e suspensorio para a corrida: as flags chegam por refetch, e o
    // metodo vive em `useState`. Entre o refetch que desliga a cortesia e o
    // efeito que troca a selecao existe uma janela em que COURTESY continua
    // selecionado. O servidor recusaria; recusar aqui devolve uma frase util.
    if (method === "COURTESY" && !allowCourtesy) {
      // Sem `defaultValue` de proposito: a chave existe nos DOIS catalogos e o
      // namespace `tableOps` e do nucleo (sempre carregado), entao nao ha risco
      // de chave crua — e a catraca de i18n conta caractere acentuado em TSX.
      onNotify(t("tableOps.paypanel.courtesyDisabled"), "danger");
      return;
    }
    if (method === "COURTESY" && requireCourtesyReason && !courtesyReason.trim()) {
      onNotify(
        t(
          "tableOps.paypanel.courtesyReasonRequired",
          "Informe o motivo da cortesia.",
        ),
        "danger",
      );
      return;
    }
    if (wholeBillLocked) {
      onNotify(
        t(
          "tableOps.paypanel.pickSplit",
          "Selecione um quinhão da divisão para registrar o pagamento.",
        ),
        "danger",
      );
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
    if (
      method === "CASH" &&
      receivedResult !== null &&
      !receivedResult.ok
    ) {
      onNotify(t(moneyInputErrorKey(receivedResult.code)), "danger");
      return;
    }
    if (amountCents <= 0) {
      onNotify(
        t(
          "tableOps.paypanel.invalidAmount",
          "Informe um valor válido para registrar.",
        ),
      );
      return;
    }
    if (amountCents > targetRemaining) {
      onNotify(
        t("tableOps.paypanel.overRemaining", {
          defaultValue: "O valor não pode passar do restante ({{amount}}).",
          amount: formatCurrency(targetRemaining),
        }),
      );
      return;
    }
    if (cashShortfall) {
      onNotify(
        t("tableOps.paypanel.shortfall", {
          defaultValue: "Falta {{amount}} para o valor selecionado.",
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
            defaultValue: "Recebido {{received}} · troco {{change}}",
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

    setBusy(true);
    try {
      const registration = await api.registerBillPayment(
        token,
        bill.id,
        payment,
      );
      // A chave de idempotência só é confirmada DEPOIS de a UI refletir o
      // pagamento — se o refresh falhar, a chave sobrevive e um retry
      // legítimo é deduplicado pelo backend em vez de virar pagamento duplo.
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
          ? t("tableOps.paypanel.notifySettled", "Pagamento concluído")
          : t("tableOps.paypanel.notifyRegistered", {
              defaultValue:
                "Pagamento registrado · {{amount}} — restante {{remaining}}",
              amount: formatCurrency(amountCents),
              remaining: formatCurrency(nextRemaining),
            }),
      );
      // Dividir igualmente: quem já pagou sai da conta de pagantes — a cota
      // dos próximos continua correta (ceil(restante / pagantes restantes)).
      if (amountMode === "EVEN") {
        setEvenCount((current) => Math.max(1, current - 1));
      }
      setCustomText("");
      setReceivedText("");
    } catch (error) {
      onNotify(errorMessage(error), "danger");
    } finally {
      setBusy(false);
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
          defaultValue: "Divisão criada · {{count}} quinhões",
          count: (updated.splits ?? []).length,
        }),
      );
      setRedoOpen(false);
      setByItemGroups([]);
      setByItemCurrent({});
      // Com divisão criada, o registro exige um quinhão — seleciona o
      // primeiro em aberto para o CTA nunca apontar para a conta inteira.
      const firstOpen = (updated.splits ?? []).find(
        (split) => !split.isPaid && splitRemainingCents(split) > 0,
      );
      setTargetSplitId(firstOpen?.id ?? null);
    } catch (error) {
      onNotify(errorMessage(error), "danger");
    } finally {
      setBusy(false);
    }
  }

  // ------- Divisão por item (alocação sequencial, sem matriz) -------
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

  function resetByItem() {
    setByItemGroups([]);
    setByItemCurrent({});
    setRedoOpen(false);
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

  const builderVisible =
    canSplit && !splitLocked && (splits.length === 0 || redoOpen);
  const splitsSectionVisible =
    !settled && (splits.length > 0 || (canSplit && bill.totalCents > 0));

  const registerBlockTitle = disabled
    ? disabledHint
    : wholeBillLocked
      ? t(
          "tableOps.paypanel.pickSplit",
          "Selecione um quinhão da divisão para registrar o pagamento.",
        )
      : amountCents === null
        ? t(
            moneyInputErrorKey(
              customResult.ok ? "INVALID_FORMAT" : customResult.code,
            ),
          )
        : amountCents <= 0
          ? t(
              "tableOps.paypanel.invalidAmount",
              "Informe um valor válido para registrar.",
            )
          : amountCents > targetRemaining
            ? t("tableOps.paypanel.overRemaining", {
                defaultValue:
                  "O valor não pode passar do restante ({{amount}}).",
                amount: formatCurrency(targetRemaining),
              })
            : cashShortfall
              ? t("tableOps.paypanel.shortfall", {
                  defaultValue: "Falta {{amount}} para o valor selecionado.",
                  amount: formatCurrency(
                    amountCents - (receivedCents ?? 0),
                  ),
                })
              : receivedResult && !receivedResult.ok
                ? t(moneyInputErrorKey(receivedResult.code))
                : undefined;

  const historyList = (
    <section className="paypanel-card paypanel-history">
      <header className="paypanel-card-head">
        <Coins size={14} />
        <strong>
          {t("tableOps.paypanel.historyTitle", "Pagamentos registrados")}
        </strong>
        <span className="paypanel-count">{payments.length}</span>
      </header>
      {payments.length === 0 ? (
        <p className="paypanel-empty">
          {t(
            "tableOps.paypanel.historyEmpty",
            "Nenhum pagamento registrado ainda.",
          )}
        </p>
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
                  {payment.note && <small>{payment.note}</small>}
                  {reversedCents > 0 && (
                    <small className="is-reversed">
                      {t("tableOps.paypanel.reversedTag", {
                        defaultValue: "estorno −{{amount}}",
                        amount: formatCurrency(reversedCents),
                      })}
                    </small>
                  )}
                </span>
                <span className="paypanel-history-side">
                  <b>{formatCurrency(payment.amountCents)}</b>
                  <time>{formatTime(payment.createdAt)}</time>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  // ------- Conta quitada: painel colapsa para o resumo -------
  if (settled) {
    return (
      <div className="paypanel is-settled">
        <div className="paypanel-settled" role="status">
          <CircleCheck size={24} />
          <div className="paypanel-settled-copy">
            <strong>
              {t("tableOps.paypanel.settledTitle", "Pago integralmente")}
            </strong>
            <span>
              {t(
                "tableOps.paypanel.settledSubtitle",
                "Conta quitada — nenhum valor pendente.",
              )}
            </span>
          </div>
          <b>{formatCurrency(bill.paidCents)}</b>
        </div>
        {historyList}
      </div>
    );
  }

  return (
    <div className={disabled ? "paypanel is-disabled" : "paypanel"}>
      {/* Estado da conta: pago / restante, grande e tabular. */}
      <header className="paypanel-card paypanel-head">
        <span className="paypanel-kicker">
          {t("tableOps.paypanel.kicker", "Pagamentos")}
        </span>
        <div className="paypanel-figures">
          <div className="paypanel-figure">
            <span>{t("tableOps.paypanel.paid", "Pago")}</span>
            <strong>{formatCurrency(bill.paidCents)}</strong>
          </div>
          <div className="paypanel-figure is-remaining">
            <span>{t("tableOps.paypanel.remaining", "Restante")}</span>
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
              defaultValue: "de {{total}}",
              total: formatCurrency(bill.totalCents),
            })}
          </span>
          {bill.serviceFeeCents > 0 && (
            <span>
              {t("tableOps.paypanel.serviceFee", {
                defaultValue: "Serviço {{amount}}",
                amount: formatCurrency(bill.serviceFeeCents),
              })}
            </span>
          )}
          {bill.discountCents > 0 && (
            <span>
              {t("tableOps.paypanel.discount", {
                defaultValue: "Desconto −{{amount}}",
                amount: formatCurrency(bill.discountCents),
              })}
            </span>
          )}
        </div>
      </header>

      {historyList}

      {/* Divisões persistidas + construtor. */}
      {splitsSectionVisible && (
        <section className="paypanel-card paypanel-splits">
          <header className="paypanel-card-head">
            <SplitSquareHorizontal size={14} />
            <strong>
              {t("tableOps.paypanel.splitsTitle", "Divisão da conta")}
            </strong>
            {canSplit && splits.length > 0 && !splitLocked && !redoOpen && (
              <button
                type="button"
                className="paypanel-ghost"
                disabled={locked}
                title={disabledHint}
                onClick={() => setRedoOpen(true)}
              >
                {t("tableOps.paypanel.splitRedo", "Refazer divisão")}
              </button>
            )}
          </header>

          {splits.length > 0 && (
            <ul className="paypanel-parts">
              {splits.map((split, index) => {
                const remaining = splitRemainingCents(split);
                const partPaid = split.isPaid || remaining <= 0;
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
                            defaultValue: "Quinhão {{index}}",
                            index: index + 1,
                          })}
                      </span>
                      <span className="paypanel-part-value">
                        <b>{formatCurrency(split.totalCents)}</b>
                        {partPaid ? (
                          <em className="is-paid-tag">
                            <Check size={11} />
                            {t("tableOps.paypanel.partPaid", "Pago")}
                          </em>
                        ) : (
                          <em>
                            {t("tableOps.paypanel.partRemaining", {
                              defaultValue: "restam {{amount}}",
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
              {t(
                "tableOps.paypanel.splitLocked",
                "A divisão fica travada após o primeiro pagamento registrado.",
              )}
            </p>
          )}

          {builderVisible && (
            <div className="paypanel-builder">
              <div className="paypanel-seg">
                <button
                  type="button"
                  aria-pressed={splitMode === "EQUAL"}
                  className={splitMode === "EQUAL" ? "is-active" : ""}
                  disabled={locked}
                  title={disabledHint}
                  onClick={() => setSplitMode("EQUAL")}
                >
                  {t("tableOps.paypanel.splitEqual", "Igualmente")}
                </button>
                <button
                  type="button"
                  aria-pressed={splitMode === "BY_SEAT"}
                  className={splitMode === "BY_SEAT" ? "is-active" : ""}
                  disabled={locked}
                  title={disabledHint}
                  onClick={() => setSplitMode("BY_SEAT")}
                >
                  {t("tableOps.paypanel.splitBySeat", "Por pessoa")}
                </button>
                <button
                  type="button"
                  aria-pressed={splitMode === "BY_ITEM"}
                  className={splitMode === "BY_ITEM" ? "is-active" : ""}
                  disabled={locked || items.length === 0}
                  title={
                    items.length === 0
                      ? t(
                          "tableOps.paypanel.byItemNoItems",
                          "Sem itens na conta para dividir.",
                        )
                      : disabledHint
                  }
                  onClick={() => setSplitMode("BY_ITEM")}
                >
                  {t("tableOps.paypanel.splitByItem", "Por item")}
                </button>
              </div>

              {splitMode !== "BY_ITEM" ? (
                <div className="paypanel-builder-row">
                  <span className="paypanel-label">
                    {t("tableOps.paypanel.splitCount", "Quinhões")}
                  </span>
                  <Stepper
                    value={splitCount}
                    min={EVEN_MIN}
                    max={EVEN_MAX}
                    disabled={locked}
                    title={disabledHint}
                    decreaseLabel={t("tableOps.paypanel.decrease", "Diminuir")}
                    increaseLabel={t("tableOps.paypanel.increase", "Aumentar")}
                    onChange={setSplitCount}
                  />
                  <b className="paypanel-preview">
                    {t("tableOps.paypanel.perPerson", {
                      defaultValue: "{{amount}} por pessoa",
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
                      void applySplit({ mode: splitMode, count: splitCount })
                    }
                  >
                    {t("tableOps.paypanel.splitCreate", "Dividir conta")}
                  </button>
                </div>
              ) : (
                <div className="paypanel-byitem">
                  <p className="paypanel-hint">
                    {t(
                      "tableOps.paypanel.byItemHint",
                      "Marque os itens da pessoa atual; o que sobrar vira o último quinhão.",
                    )}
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
                            decreaseLabel={t(
                              "tableOps.paypanel.decrease",
                              "Diminuir",
                            )}
                            increaseLabel={t(
                              "tableOps.paypanel.increase",
                              "Aumentar",
                            )}
                            onChange={(next) => setCurrentQty(item.id, next)}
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
                                defaultValue: "Pessoa {{index}}",
                                index: index + 1,
                              })}
                            </span>
                            <b>{formatCurrency(groupTotal(group))}</b>
                          </li>
                        ))}
                      </ul>
                      <p className="paypanel-hint">
                        {t(
                          "tableOps.paypanel.byItemEstimate",
                          "Valores estimados sem taxa de serviço — os quinhões finais fecham exatamente no total da conta.",
                        )}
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
                        defaultValue: "Fechar pessoa {{index}}",
                        index: byItemGroups.length + 1,
                      })}
                    </button>
                    <span className="paypanel-units-left">
                      {t("tableOps.paypanel.byItemRemainingUnits", {
                        defaultValue: "{{count}} un. por distribuir",
                        count: unallocatedUnits,
                      })}
                    </span>
                  </div>

                  <div className="paypanel-builder-foot">
                    <button
                      type="button"
                      className="paypanel-apply"
                      disabled={locked || byItemFinalGroupCount < 2}
                      title={disabledHint}
                      onClick={submitByItem}
                    >
                      {t(
                        "tableOps.paypanel.byItemApply",
                        "Criar divisão por item",
                      )}
                    </button>
                    {(byItemGroups.length > 0 ||
                      currentUnits > 0 ||
                      redoOpen) && (
                      <button
                        type="button"
                        className="paypanel-ghost"
                        disabled={busy}
                        onClick={resetByItem}
                      >
                        {t("tableOps.paypanel.byItemCancel", "Cancelar")}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Registro de pagamento. */}
      {canRegister ? (
        <section className="paypanel-card paypanel-register-card">
          {selectedSplit && (
            <p className="paypanel-target-hint">
              {t("tableOps.paypanel.applyingTo", {
                defaultValue: "Aplicando no quinhão {{name}}",
                name:
                  selectedSplit.name ||
                  t("tableOps.paypanel.partFallback", {
                    defaultValue: "Quinhão {{index}}",
                    index:
                      splits.findIndex(
                        (split) => split.id === selectedSplit.id,
                      ) + 1,
                  }),
              })}
            </p>
          )}

          <span className="paypanel-label">
            {t("tableOps.paypanel.methodLabel", "Método")}
          </span>
          <div
            className="paypanel-methods"
            role="group"
            aria-label={t("tableOps.paypanel.methodLabel", "Método")}
          >
            {selectableMethods.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={method === value}
                className={
                  method === value ? "paypanel-method is-active" : "paypanel-method"
                }
                disabled={locked}
                title={disabledHint}
                onClick={() => setMethod(value)}
              >
                <Icon size={17} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/*
            Perdoar dinheiro tem de deixar rastro. A filial exige o motivo por
            padrao (`requireCourtesyReason` nasce true), e sem este campo a
            cortesia falhava em 100% das tentativas com "Informe o motivo da
            cortesia" — um metodo oferecido que nunca podia dar certo.
            Reusa `paypanel-field`, que ja carrega a fonte de 16px que impede o
            iPad de dar zoom ao focar.
          */}
          {method === "COURTESY" && requireCourtesyReason && (
            <label className="paypanel-field">
              <span>
                {t("tableOps.paypanel.courtesyReasonLabel", "Motivo da cortesia")}
              </span>
              <input
                type="text"
                autoComplete="off"
                value={courtesyReason}
                disabled={locked}
                title={disabledHint}
                placeholder={t(
                  "tableOps.paypanel.courtesyReasonPlaceholder",
                  "Ex.: prato servido frio",
                )}
                onChange={(event) => setCourtesyReason(event.target.value)}
              />
            </label>
          )}

          <span className="paypanel-label">
            {t("tableOps.paypanel.amountLabel", "Valor")}
          </span>
          <div className="paypanel-seg">
            <button
              type="button"
              aria-pressed={amountMode === "REMAINING"}
              className={amountMode === "REMAINING" ? "is-active" : ""}
              disabled={locked}
              title={disabledHint}
              onClick={() => setAmountMode("REMAINING")}
            >
              {t("tableOps.paypanel.presetRemaining", "Restante")}
            </button>
            <button
              type="button"
              aria-pressed={amountMode === "EVEN"}
              className={amountMode === "EVEN" ? "is-active" : ""}
              disabled={locked}
              title={disabledHint}
              onClick={() => setAmountMode("EVEN")}
            >
              {t("tableOps.paypanel.presetSplit", "Dividir igualmente")}
            </button>
            <button
              type="button"
              aria-pressed={amountMode === "CUSTOM"}
              className={amountMode === "CUSTOM" ? "is-active" : ""}
              disabled={locked}
              title={disabledHint}
              onClick={() => setAmountMode("CUSTOM")}
            >
              {t("tableOps.paypanel.presetCustom", "Valor personalizado")}
            </button>
          </div>

          {amountMode === "EVEN" && (
            <div className="paypanel-even">
              <span className="paypanel-label">
                {t("tableOps.paypanel.peopleLabel", "Pessoas")}
              </span>
              <Stepper
                value={evenCount}
                min={EVEN_MIN}
                max={EVEN_MAX}
                disabled={locked}
                title={disabledHint}
                decreaseLabel={t("tableOps.paypanel.decrease", "Diminuir")}
                increaseLabel={t("tableOps.paypanel.increase", "Aumentar")}
                onChange={setEvenCount}
              />
              <b className="paypanel-preview">
                {t("tableOps.paypanel.perPerson", {
                  defaultValue: "{{amount}} por pessoa",
                  amount: formatCurrency(evenShare),
                })}
              </b>
            </div>
          )}

          {amountMode === "CUSTOM" && (
            <label className="paypanel-field">
              <span>
                {t("tableOps.paypanel.customLabel", "Valor a registrar")}
              </span>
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
          )}

          {method === "CASH" && (
            <div className="paypanel-cash">
              <label className="paypanel-field">
                <span>{t("tableOps.paypanel.receivedLabel", "Recebido")}</span>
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
                <span>{t("tableOps.paypanel.changeLabel", "Troco")}</span>
                <strong>{formatCurrency(changeCents)}</strong>
              </div>
            </div>
          )}

          {cashShortfall && (
            <p className="paypanel-hint is-warning">
              {t("tableOps.paypanel.shortfall", {
                defaultValue: "Falta {{amount}} para o valor selecionado.",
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
                {t("tableOps.paypanel.useReceived", "Usar recebido")}
              </button>
            </p>
          )}

          <button
            type="button"
            className="paypanel-register"
            disabled={
              locked ||
              wholeBillLocked ||
              amountCents === null ||
              amountCents <= 0 ||
              amountCents > targetRemaining ||
              cashShortfall
            }
            title={registerBlockTitle}
            onClick={() => void register()}
          >
            {busy ? (
              <Loader2 size={17} className="paypanel-spin" />
            ) : (
              <Check size={17} />
            )}
            <span>
              {busy
                ? t("tableOps.paypanel.registerBusy", "Registrando…")
                : t("tableOps.paypanel.registerCta", "Registrar pagamento")}
            </span>
            <b>
              {amountCents === null
                ? "—"
                : formatCurrency(Math.max(0, amountCents))}
            </b>
          </button>
        </section>
      ) : (
        <p className="paypanel-hint">
          {t(
            "tableOps.paypanel.noRegisterPermission",
            "Sem permissão para registrar pagamentos.",
          )}
        </p>
      )}
    </div>
  );
}
