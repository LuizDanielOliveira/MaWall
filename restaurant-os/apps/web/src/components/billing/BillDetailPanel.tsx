import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CircleDollarSign,
  CreditCard,
  FileText,
  MapPin,
  ReceiptText,
  RotateCcw,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  type Bill,
  type ExternalPaymentRecord,
  type PaymentCharge,
  type PaymentChargeRail,
  type PaymentChargeStatus,
  type PaymentMethod,
} from "../../lib/api";
import { describeWaited } from "../../lib/waited.ts";
import { Skeleton, SkeletonText, useToast } from "../../ui/components";
import { emberPointerDown } from "../../ui/press-ember";
import { useAuth } from "../../auth/use-auth";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel } from "../documents/documents.utils";
import { BillItemsList } from "./BillItemsList";
import { BillAdjustmentsPanel } from "./BillAdjustmentsPanel";
import { BillSplitPanel, type BillSplitRequest } from "./BillSplitPanel";
import { BillTimeline } from "./BillTimeline";
import { PixChargeButton } from "./PixChargeButton";
import { RegisterPaymentForm } from "./RegisterPaymentForm";
import { classifyBill } from "./bill-queue";
import { splitRemainingCents } from "./payment-balances";
import {
  formatBillDateTime,
  formatMoney,
  getBillTableLabel,
  getBillWorkflowState,
  getPaymentRequestedAt,
  getRemainingCents,
  paymentMethodLabel as billingPaymentMethodLabel,
  shortBillId,
  shortSessionId,
} from "./billing.utils";

type Confirmation = "close-bill" | "close-session" | "cancel-order" | null;

/**
 * O TOM DE CADA PAGAMENTO E A ORIGEM DO DINHEIRO, nao a bandeira.
 *
 * Tres conferencias diferentes pedem tres cores: dinheiro vivo fecha na
 * gaveta, Pix fecha no extrato da chave ou do gateway, cartao fecha na
 * adquirente. Voucher, cortesia e pre-pago do marketplace nao entram em
 * conferencia nenhuma daqui, e ficam neutros. O enum e o de `api.ts`
 * (`PaymentMethod`); a folha pinta por `data-method`.
 */
const METHOD_TONE: Record<PaymentMethod, "cash" | "pix" | "card" | "other"> = {
  CASH: "cash",
  PIX_EXTERNAL: "pix",
  PIX_ONLINE: "pix",
  CREDIT_MACHINE: "card",
  DEBIT_MACHINE: "card",
  CARD_ONLINE: "card",
  CARD_TERMINAL_CREDIT: "card",
  CARD_TERMINAL_DEBIT: "card",
  CHANNEL_PREPAID: "other",
  VOUCHER: "other",
  COURTESY: "other",
  PENDING: "other",
};

/**
 * A lista de pagamentos, com o tom da origem. E o mesmo conteudo de
 * `BillPaymentsList` (mesmas chaves de catalogo, mesmos numeros): o que muda
 * e a casca, que agora fala a lingua da fila.
 */
function PaymentsList({ payments }: { payments: ExternalPaymentRecord[] }) {
  const { t } = useTranslation();

  if (payments.length === 0) {
    return (
      <p className="bil-inline-empty">
        <CreditCard size={16} aria-hidden="true" />
        {t("billing.payments.empty")}
      </p>
    );
  }

  return (
    <ul className="bil-pay-list">
      {payments.map((payment) => {
        const reversedCents = (payment.reversals ?? []).reduce(
          (total, reversal) => total + reversal.amountCents,
          0,
        );
        return (
          <li key={payment.id} data-method={METHOD_TONE[payment.method]}>
            <span className="bil-pay-method">
              {billingPaymentMethodLabel(t, payment.method)}
            </span>
            <span className="bil-pay-meta">
              {formatBillDateTime(payment.createdAt)} ·{" "}
              {t("billing.payments.user", {
                id: shortBillId(payment.createdBy),
              })}
              {payment.note ? <small>{payment.note}</small> : null}
              {(payment.changeCents ?? 0) > 0 ? (
                <small>
                  {t("billing.payments.received", {
                    amount: formatMoney(
                      payment.tenderedCents ?? payment.amountCents,
                    ),
                    change: formatMoney(payment.changeCents ?? 0),
                  })}
                </small>
              ) : null}
              {reversedCents > 0 ? (
                <small>
                  {t("billing.payments.reversed", {
                    amount: formatMoney(reversedCents),
                  })}
                </small>
              ) : null}
            </span>
            <strong className="bil-pay-amount">
              {formatMoney(payment.amountCents - reversedCents)}
            </strong>
          </li>
        );
      })}
    </ul>
  );
}

/*
 * ESTORNO NO PROVEDOR — o comando que existia so no servidor.
 *
 * `POST /payments/charges/:id/refund` esta na API desde o piloto do Pix e
 * nenhuma tela o chamava. Para devolver o dinheiro de um pedido pago no link
 * publico, o operador abria o painel do Mercado Pago, estornava por la,
 * copiava o NSU e colava no estorno manual logo abaixo — com o cliente na
 * frente dele esperando.
 *
 * O caminho manual continua inteiro, e nao por gentileza: ele e o UNICO
 * possivel para maquininha de outra adquirente, voucher e Pix na chave da
 * casa, dinheiro em que este sistema nunca tocou. O que muda e ter, para o
 * dinheiro que ESTE sistema cobrou, um caminho que nao passa pelo painel do
 * provedor.
 */

/**
 * Os provedores que sabem devolver — espelho de `ESTORNAVEIS`
 * (`payment-charges.service.ts`). Fora de sincronia esta tela vira um beco sem
 * saida: ela oferece o botao, o servidor responde 400 "provedor sem estorno
 * integrado", e quem fica sem resposta e o cliente na frente do balcao.
 */
const PROVEDORES_QUE_ESTORNAM = new Set(["mercadopago", "pagseguro"]);

/**
 * So dinheiro que ENTROU aceita devolucao. `PAID` e o provedor confirmando;
 * `SETTLED` e o razao ja tendo registrado. `PENDING` nao tem o que devolver, e
 * `EXPIRED`/`CANCELLED`/`FAILED` nunca cobraram ninguem — oferecer o botao
 * neles mandaria o operador pedir de volta um dinheiro que nao existe.
 */
const ESTADOS_QUE_ESTORNAM = new Set<PaymentChargeStatus>(["PAID", "SETTLED"]);

/** Marcadores que o worker escreve em `settleError` enquanto tenta devolver. */
const MARCADORES_DE_ESTORNO = ["REFUND_ATTEMPT:", "REFUND_UNSETTLED:"];

/**
 * Tres respostas e nao um booleano: "ja estamos devolvendo" e uma informacao
 * diferente de "nao da para devolver", e colapsar as duas no mesmo nada faria
 * o operador clicar de novo achando que o primeiro clique se perdeu.
 */
type EstadoDoEstorno = "OFERECE" | "EM_CURSO" | "NENHUM";

function estadoDoEstorno(charge: PaymentCharge): EstadoDoEstorno {
  if (!PROVEDORES_QUE_ESTORNAM.has(charge.provider)) return "NENHUM";
  if (!ESTADOS_QUE_ESTORNAM.has(charge.status)) return "NENHUM";
  const marcador = charge.settleError ?? "";
  if (MARCADORES_DE_ESTORNO.some((prefixo) => marcador.startsWith(prefixo))) {
    return "EM_CURSO";
  }
  return "OFERECE";
}

/**
 * O trilho da cobranca e a origem do dinheiro, no mesmo vocabulario de
 * `METHOD_TONE`: Pix fecha no extrato, cartao (online ou na maquininha) na
 * adquirente. Trilho desconhecido fica neutro, como voucher e cortesia.
 */
function tomDoTrilho(rail?: PaymentChargeRail): "pix" | "card" | "other" {
  if (rail === "PIX") return "pix";
  if (rail === "CARD" || rail === "TERMINAL") return "card";
  return "other";
}

/** Provedor desconhecido devolve a propria chave: feio e VERDADEIRO. */
function nomeDoProvedor(provider: string) {
  if (provider === "mercadopago") return "Mercado Pago";
  if (provider === "pagseguro") return "PagSeguro";
  return provider;
}

/**
 * O bloco de devolucao, ao lado do pagamento que ele desfaz.
 *
 * As frases moram nos catalogos (`billing.providerRefund.*`), nos DOIS idiomas:
 * a catraca de i18n reprova texto pt-BR cravado em componente, e aqui ela esta
 * certa por um motivo alem da traducao — o texto que confirma uma saida de
 * dinheiro e revisado por quem escreve o produto, e nao por quem passa pelo
 * arquivo consertando outra coisa.
 */
function ProviderRefundSection({
  charges,
  canReverse,
}: {
  charges: PaymentCharge[];
  canReverse: boolean;
}) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const enviandoRef = useRef(false);
  const [abertaId, setAbertaId] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [enviandoId, setEnviandoId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [registradas, setRegistradas] = useState<string[]>([]);

  function nomeDoTrilho(rail?: PaymentChargeRail) {
    if (rail === "PIX") {
      return t("billing.providerRefund.railPix");
    }
    if (rail === "CARD") {
      return t("billing.providerRefund.railCard");
    }
    if (rail === "TERMINAL") {
      return t("billing.providerRefund.railTerminal");
    }
    return t("billing.providerRefund.railUnknown");
  }

  async function devolver(charge: PaymentCharge) {
    /*
     * A TRAVA E UM REF, e nao o `enviandoId` do estado.
     *
     * Estado de React so muda na renderizacao seguinte: dois cliques no mesmo
     * quadro leem os DOIS o valor antigo e disparam os dois pedidos. Com
     * dinheiro saindo da conta da loja, essa corrida vale um segundo estorno.
     */
    if (enviandoRef.current || !token) return;
    const razao = motivo.trim();
    if (razao.length < 3) return;
    enviandoRef.current = true;
    setEnviandoId(charge.id);
    setErro(null);
    try {
      const desfecho = await api.payments.refundCharge(token, charge.id, {
        reason: razao,
      });
      setRegistradas((atuais) => [...atuais, charge.id]);
      setAbertaId(null);
      setMotivo("");
      toast.success(
        desfecho.replayed
          ? t("billing.providerRefund.alreadyQueued")
          : t("billing.providerRefund.queued"),
      );
      // O lancamento compensatorio entra na conta quando o worker confirmar
      // com o provedor: recarregar aqui e o que faz o estorno aparecer sem F5.
      void queryClient.invalidateQueries({ queryKey: ["bills"] });
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
    } catch (falha) {
      // A CAUSA REAL, como a API a escreveu. "Algo deu errado" numa tela de
      // dinheiro esconde justamente o que decide o proximo passo do operador:
      // caixa fechado, cobranca nao paga, provedor sem estorno integrado.
      setErro(
        falha instanceof Error
          ? falha.message
          : t("billing.providerRefund.unknownError"),
      );
    } finally {
      enviandoRef.current = false;
      setEnviandoId(null);
    }
  }

  const cobrancas = charges.filter(
    (charge) => estadoDoEstorno(charge) !== "NENHUM",
  );
  if (cobrancas.length === 0) return null;

  return (
    <section className="bill-detail-section bil-section">
      <header>
        <strong>{t("billing.providerRefund.title")}</strong>
        <span>{t("billing.providerRefund.hint")}</span>
      </header>

      {/*
       * A COBRANCA TEM O MESMO DESENHO DO PAGAMENTO ACIMA (`.bil-pay-list`):
       * trilho no tom da origem do dinheiro (Pix no extrato, cartao na
       * adquirente), selo, meta e valor. A devolucao e uma saida de dinheiro
       * e por isso a confirmacao e vermelha e o botao que confirma e
       * `is-danger`; o que abre a confirmacao e neutro. Estado, validacoes e
       * chamada (`devolver`) sao os mesmos de antes; so a casca fala a lingua
       * da fila.
       */}
      <ul className="bil-pay-list">
        {cobrancas.map((charge) => {
          const estado = estadoDoEstorno(charge);
          const registrada = registradas.includes(charge.id);
          const enviando = enviandoId === charge.id;
          return (
            <li key={charge.id} data-method={tomDoTrilho(charge.rail)}>
              <span className="bil-pay-method">
                {nomeDoTrilho(charge.rail)}
              </span>
              <span className="bil-pay-meta">
                {nomeDoProvedor(charge.provider)} ·{" "}
                {t("billing.providerRefund.chargeRef", {
                  id: shortBillId(charge.id),
                  status: charge.status,
                })}
                {estado === "EM_CURSO" && (
                  <small>{t("billing.providerRefund.inFlight")}</small>
                )}
                {registrada && (
                  <small>{t("billing.providerRefund.registered")}</small>
                )}
              </span>
              <strong className="bil-pay-amount">
                {formatMoney(charge.amountCents)}
              </strong>

              {estado === "OFERECE" &&
                !registrada &&
                abertaId !== charge.id && (
                  <div className="bil-refund-actions">
                    <button
                      type="button"
                      className="bil-btn"
                      disabled={!canReverse || enviandoId !== null}
                      title={
                        canReverse
                          ? undefined
                          : t("billing.detail.noPermission")
                      }
                      onPointerDown={emberPointerDown}
                      onClick={() => {
                        setAbertaId(charge.id);
                        setMotivo("");
                        setErro(null);
                      }}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      {t("billing.providerRefund.action")}
                    </button>
                  </div>
                )}

              {abertaId === charge.id && (
                <div
                  className="billing-confirmation bil-confirm bil-refund-actions"
                  data-tone="danger"
                >
                  <strong>
                    {t("billing.providerRefund.confirmTitle", {
                      amount: formatMoney(charge.amountCents),
                    })}
                  </strong>
                  <span>
                    {t("billing.providerRefund.confirmBody", {
                      rail: nomeDoTrilho(charge.rail),
                      provider: nomeDoProvedor(charge.provider),
                    })}
                  </span>
                  <span>{t("billing.providerRefund.confirmWarning")}</span>
                  <label className="bil-confirm-reason">
                    <span>{t("billing.adjustments.reason")}</span>
                    <input
                      value={motivo}
                      disabled={!canReverse || enviando}
                      placeholder={t("billing.adjustments.reason")}
                      onChange={(event) => setMotivo(event.target.value)}
                    />
                  </label>
                  <div>
                    <button
                      type="button"
                      className="bil-btn"
                      disabled={enviando}
                      onPointerDown={emberPointerDown}
                      onClick={() => {
                        setAbertaId(null);
                        setMotivo("");
                        setErro(null);
                      }}
                    >
                      {t("billing.detail.cancel")}
                    </button>
                    <button
                      type="button"
                      className="bil-btn is-danger"
                      disabled={
                        !canReverse || enviando || motivo.trim().length < 3
                      }
                      onPointerDown={emberPointerDown}
                      onClick={() => void devolver(charge)}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      {enviando
                        ? t("billing.providerRefund.sending")
                        : t("billing.detail.confirm")}
                    </button>
                  </div>
                  {erro && <small role="alert">{erro}</small>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function BillDetailPanel(
  props: Parameters<typeof BillDetailContent>[0],
) {
  return <BillDetailContent key={props.bill?.id ?? "empty"} {...props} />;
}

function BillDetailContent({
  bill,
  now,
  loading,
  busyAction,
  permissions,
  allowCourtesy = true,
  onRequestPayment,
  onRegisterPayment,
  onCreateSplit,
  onApplyDiscount,
  onReversePayment,
  onCloseBill,
  onCloseSession,
  onCancelOrder,
  onOpenTable,
  onClose,
}: {
  bill: Bill | null;
  /** O relogio do centro: o motivo e a espera do painel sao os da fila. */
  now: number;
  loading: boolean;
  busyAction: string | null;
  permissions: {
    canRequestPayment: boolean;
    canRegisterPayment: boolean;
    canSplit: boolean;
    canApplyDiscount: boolean;
    canReversePayment: boolean;
    canCloseBill: boolean;
    canCloseSession: boolean;
    canCancelOrder: boolean;
  };
  allowCourtesy?: boolean;
  onRequestPayment: () => Promise<boolean>;
  onRegisterPayment: (payment: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
    billSplitId?: string;
  }) => Promise<boolean>;
  onCreateSplit: (input: BillSplitRequest) => Promise<boolean>;
  onApplyDiscount: (input: {
    discountCents: number;
    note: string;
  }) => Promise<boolean>;
  onReversePayment: (
    paymentId: string,
    input: {
      kind: "VOID" | "REFUND";
      amountCents: number;
      reason: string;
      providerReference?: string;
    },
  ) => Promise<boolean>;
  onCloseBill: () => Promise<boolean>;
  onCloseSession: () => Promise<boolean>;
  /** Cancela o PEDIDO da conta direta esquecida (ver `cancelOrderAvailable`). */
  onCancelOrder: (reason: string) => Promise<boolean>;
  onOpenTable: (tableId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { settings } = useBranchSettingsContext();
  const canPrintBill = settings?.printCustomerBill ?? true;
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [selectedSplitId, setSelectedSplitId] = useState<string | null>(null);
  const workflow = useMemo(
    () => (bill ? getBillWorkflowState(t, bill, bill.session) : null),
    [bill, t],
  );
  /*
   * O painel le a conta pela MESMA regra da fila (`classifyBill`), entao o
   * tom, o selo e a espera do detalhe sao os da linha que o operador tocou —
   * e nao uma segunda opiniao sobre a mesma conta.
   */
  const entry = useMemo(
    () => (bill ? classifyBill(bill, now) : null),
    [bill, now],
  );

  if (loading) {
    return (
      <aside
        className="bill-detail-panel bil-detail"
        role="status"
        aria-busy="true"
      >
        <span className="ros-sr-only">{t("billing.detail.loading")}</span>
        <Skeleton width="42%" height={11} />
        <Skeleton width="64%" height={20} />
        <Skeleton height={56} radius={10} />
        <Skeleton height={120} radius={10} />
        <SkeletonText lines={3} />
        <Skeleton height={44} radius={9} />
      </aside>
    );
  }

  if (!bill || !workflow || !entry) {
    return (
      <aside className="bill-detail-panel bil-detail is-empty">
        <CircleDollarSign size={26} aria-hidden="true" />
        <strong>{t("billing.detail.emptyTitle")}</strong>
        <span>{t("billing.detail.emptyBody")}</span>
      </aside>
    );
  }

  const remaining = getRemainingCents(bill);
  const waitedParts = describeWaited(entry.waitedMinutes);
  const waited =
    waitedParts.unit === "now"
      ? null
      : t(`billing.queue.waited.${waitedParts.unit}`, waitedParts);
  /*
   * A BARRA "JA ENTROU / FALTA" E DA PROPRIA CONTA: `paidCents` sobre
   * `totalCents`, os dois do servidor. Pago a mais enche a barra e o excesso
   * aparece como "a devolver"; total zero (cortesia integral) nao divide por
   * zero e fica cheio, porque nada falta.
   */
  const paidShare =
    bill.totalCents > 0
      ? Math.min(100, Math.round((bill.paidCents / bill.totalCents) * 100))
      : 100;
  /*
   * A SAIDA DA CONTA ESQUECIDA, SO ONDE O SERVIDOR A TEM.
   *
   * `PATCH /orders/:id/cancel` cancela a conta DIRETA junto com o pedido,
   * por CAS sobre `paidCents: 0` e estado `OPEN`/`PAYMENT_REQUESTED`
   * (orders.service.ts, `cancel`). Sao exatamente estas as condicoes daqui;
   * o resto — nada entrou em preparo, pedido nao e do iFood — o servidor
   * decide e responde com a frase de operador, que `runAction` exibe. Conta
   * de MESA nao tem esta saida: cancelar a sessao exige que nenhum pedido
   * tenha sido enviado (table-sessions.service.ts, `cancel`), e uma conta
   * com valor teve pedido enviado. Para ela o painel diz a verdade: receber,
   * ou ajustar na secao de ajustes, com motivo e auditoria.
   */
  const cancelOrderAvailable =
    entry.reason === "forgotten" &&
    bill.paidCents === 0 &&
    Boolean(bill.orderId) &&
    !bill.tableSessionId &&
    (bill.status === "OPEN" || bill.status === "PAYMENT_REQUESTED");
  const splits = bill.splits ?? [];
  const selectedSplit =
    splits.find(
      (split) => split.id === selectedSplitId && splitRemainingCents(split) > 0,
    ) ?? splits.find((split) => splitRemainingCents(split) > 0);
  // A divisao particiona o total que a conta tinha QUANDO foi dividida. Se a
  // mesa retomou o consumo depois disso, sobra um saldo que nao pertence a
  // quinhao nenhum — e o backend passa a aceita-lo SEM billSplitId. Sem esta
  // conta a Central de Faturamento continuava desabilitando o formulario e
  // pedindo um quinhao inexistente, deixando a conta impagavel por aqui.
  const unallocatedRemaining = Math.max(
    0,
    remaining -
      splits.reduce((total, split) => total + splitRemainingCents(split), 0),
  );
  const needsSplitSelection =
    splits.length > 0 && !selectedSplit && unallocatedRemaining <= 0;
  // Teto do alvo: nenhum quinhao pode cobrar mais do que a conta ainda deve. Um
  // desconto aplicado DEPOIS da divisao encolhe a conta sem encolher os
  // quinhoes; sem o Math.min o formulario ja nasceria com um valor que o
  // servidor recusa, e o operador so descobriria pelo erro.
  const paymentRemaining = selectedSplit
    ? Math.min(splitRemainingCents(selectedSplit), remaining)
    : splits.length > 0
      ? unallocatedRemaining
      : remaining;
  const requestedAt = getPaymentRequestedAt(bill);
  const tableId = bill.session?.table?.id ?? bill.session?.tableId;
  const actionPermission =
    workflow.primaryAction === "request-payment"
      ? permissions.canRequestPayment
      : workflow.primaryAction === "register-payment"
        ? permissions.canRegisterPayment
        : workflow.primaryAction === "close-bill"
          ? permissions.canCloseBill
          : workflow.primaryAction === "close-session"
            ? permissions.canCloseSession
            : true;
  const blockedReason = !actionPermission
    ? t("billing.detail.noPermission")
    : workflow.blockedReasons[0];

  async function confirmAction() {
    const success =
      confirmation === "close-bill"
        ? await onCloseBill()
        : confirmation === "cancel-order"
          ? await onCancelOrder(cancelReason.trim())
          : await onCloseSession();
    if (success) {
      setConfirmation(null);
      setCancelReason("");
    }
  }

  return (
    <aside
      /*
       * A chave remonta o painel a cada conta: e assim que a entrada
       * (`bil-detail-in`, billing-v2.css) corre de novo quando o operador
       * troca de linha, e que os formularios de dentro nascem limpos para a
       * conta nova em vez de herdar rascunho da anterior.
       */
      key={bill.id}
      className="bill-detail-panel bil-detail"
      data-reason={entry.reason}
      data-band={entry.band}
    >
      <header className="bill-detail-header bil-detail-head">
        <span className="bil-num">{shortBillId(bill.id)}</span>
        <div className="bil-detail-title">
          <h3>{getBillTableLabel(t, bill)}</h3>
          <div className="bil-detail-meta">
            <span
              className="bil-pill"
              data-late={entry.late ? "true" : undefined}
            >
              {t(`billing.queue.reason.${entry.reason}`)}
              {waited ? <b>{waited}</b> : null}
            </span>
            {bill.tableSessionId ? (
              <span>
                {t("billing.detail.session", {
                  id: shortSessionId(bill.tableSessionId),
                })}
              </span>
            ) : (
              <span>
                {bill.channel === "DELIVERY"
                  ? t("billing.detail.deliveryOrder")
                  : bill.channel === "TAKEAWAY"
                    ? t("billing.detail.takeawayOrder")
                    : t("billing.detail.counterSale")}
              </span>
            )}
            <span>
              {t("billing.detail.openedAt", {
                time: formatBillDateTime(bill.createdAt),
              })}
            </span>
            {requestedAt && (
              <span>
                {t("billing.detail.requestedAt", {
                  time: formatBillDateTime(requestedAt),
                })}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="bil-detail-close"
          title={t("billing.detail.closeDetail")}
          aria-label={t("billing.detail.closeDetail")}
          onPointerDown={emberPointerDown}
          onClick={onClose}
        >
          <X size={17} aria-hidden="true" />
        </button>
      </header>

      <div
        className="bil-progress"
        role="img"
        aria-label={t("billing.detail.progressAria", {
          paid: formatMoney(bill.paidCents),
          total: formatMoney(bill.totalCents),
        })}
      >
        <div className="bil-progress-track">
          <i style={{ inlineSize: `${paidShare}%` }} />
        </div>
        <div className="bil-progress-legend">
          <span>
            {t("billing.detail.entered")} <b>{formatMoney(bill.paidCents)}</b>
          </span>
          <span>
            {entry.overpaidCents > 0
              ? t("billing.queue.toRefund")
              : t("billing.detail.stillDue")}{" "}
            <b>
              {formatMoney(
                entry.overpaidCents > 0 ? entry.overpaidCents : remaining,
              )}
            </b>
          </span>
        </div>
      </div>

      <div className="bill-financial-summary bil-sum">
        <div>
          <span>{t("billing.detail.subtotal")}</span>
          <strong>{formatMoney(bill.subtotalCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.service")}</span>
          <strong>{formatMoney(bill.serviceFeeCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.discount")}</span>
          <strong>{formatMoney(bill.discountCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.total")}</span>
          <strong>{formatMoney(bill.totalCents)}</strong>
        </div>
        <div>
          <span>{t("billing.detail.paid")}</span>
          <strong>{formatMoney(bill.paidCents)}</strong>
        </div>
        <div className={remaining > 0 ? "is-pending" : "is-settled"}>
          <span>{t("billing.detail.remaining")}</span>
          <strong>{formatMoney(remaining)}</strong>
        </div>
      </div>

      <section className="bill-workflow-action bil-next">
        <div>
          <span>{t("billing.detail.nextAction")}</span>
          <strong>{workflow.title}</strong>
          <p>{blockedReason || workflow.description}</p>
        </div>

        {workflow.primaryAction === "request-payment" && (
          <button
            type="button"
            className="bil-btn is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onPointerDown={emberPointerDown}
            onClick={() => void onRequestPayment()}
          >
            <ReceiptText size={16} aria-hidden="true" />
            {busyAction === "request-payment"
              ? t("billing.detail.requesting")
              : t("billing.detail.requestBill")}
          </button>
        )}

        {workflow.primaryAction === "close-bill" && (
          <button
            type="button"
            className="bil-btn is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onPointerDown={emberPointerDown}
            onClick={() => setConfirmation("close-bill")}
          >
            {t("billing.detail.closeBill")}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        )}

        {workflow.primaryAction === "close-session" && (
          <button
            type="button"
            className="bil-btn is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onPointerDown={emberPointerDown}
            onClick={() => setConfirmation("close-session")}
          >
            {t("billing.detail.closeSession")}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        )}
      </section>

      {/*
        A CONTA ESQUECIDA GANHA UMA SAIDA, ADICIONAL AO RECEBIMENTO. O
        formulario de pagamento continua logo abaixo, intacto: cancelar nunca
        substitui receber. Onde o servidor nao tem saida sem dinheiro (mesa,
        conta com pagamento), o aviso diz isso em vez de fingir um botao.
      */}
      {entry.reason === "forgotten" && (
        <section className="bil-forgotten" role="note">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>{t("billing.detail.forgotten.title")}</strong>
            <p>
              {cancelOrderAvailable
                ? t("billing.detail.forgotten.cancelBody")
                : t("billing.detail.forgotten.noExitBody")}
            </p>
          </div>
          {cancelOrderAvailable && (
            <button
              type="button"
              className="bil-btn is-danger"
              disabled={!permissions.canCancelOrder || Boolean(busyAction)}
              title={
                permissions.canCancelOrder
                  ? undefined
                  : t("billing.detail.noPermission")
              }
              onPointerDown={emberPointerDown}
              onClick={() => {
                setCancelReason("");
                setConfirmation("cancel-order");
              }}
            >
              <Ban size={15} aria-hidden="true" />
              {t("billing.detail.forgotten.cancelOrder")}
            </button>
          )}
        </section>
      )}

      {workflow.primaryAction === "register-payment" && (
        <>
          <BillSplitPanel
            items={bill.items ?? []}
            splits={splits}
            disabled={!permissions.canSplit}
            busy={busyAction === "split-bill"}
            selectedId={selectedSplitId}
            onSelect={setSelectedSplitId}
            onCreate={onCreateSplit}
          />
          <RegisterPaymentForm
            targetId={JSON.stringify([bill.id, selectedSplit?.id ?? null])}
            targetLabel={[
              t("billing.common.billNumber", { id: shortBillId(bill.id) }),
              selectedSplit?.name,
              selectedSplit
                ? t("billing.split.group", {
                    index:
                      splits.findIndex(
                        (split) => split.id === selectedSplit.id,
                      ) + 1,
                  })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            remainingCents={paymentRemaining}
            disabled={!permissions.canRegisterPayment || needsSplitSelection}
            busy={busyAction === "register-payment"}
            allowCourtesy={allowCourtesy}
            allowOverpayment={settings?.allowOverpayment ?? false}
            onSubmit={(payment) =>
              onRegisterPayment({
                ...payment,
                ...(selectedSplit ? { billSplitId: selectedSplit.id } : {}),
              })
            }
          />
          <div className="billing-pix-integrated">
            <PixChargeButton
              billId={bill.id}
              remainingCents={paymentRemaining}
              billSplitId={selectedSplit?.id}
              disabled={!permissions.canRegisterPayment || needsSplitSelection}
            />
          </div>
        </>
      )}

      {confirmation && (
        <div
          className="billing-confirmation bil-confirm"
          data-tone={confirmation === "cancel-order" ? "danger" : undefined}
        >
          <strong>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBill")
              : confirmation === "cancel-order"
                ? t("billing.detail.forgotten.confirmTitle", {
                    label: getBillTableLabel(t, bill),
                  })
                : t("billing.detail.confirmCloseSession", {
                    table: getBillTableLabel(t, bill),
                  })}
          </strong>
          <span>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBillBody")
              : confirmation === "cancel-order"
                ? t("billing.detail.forgotten.confirmBody")
                : t("billing.detail.confirmCloseSessionBody")}
          </span>
          {confirmation === "cancel-order" && (
            /*
             * O motivo e obrigatorio e tem piso de tres caracteres — o mesmo
             * `MinLength(3)` de `cancel-order.dto.ts`. Ele viaja para o
             * pedido, para cada item, para o evento e para o estoque; sem
             * ele o cancelamento nao explica nada a quem ler a auditoria.
             */
            <label className="bil-confirm-reason">
              <span>{t("billing.detail.forgotten.reason")}</span>
              <input
                value={cancelReason}
                maxLength={500}
                placeholder={t("billing.detail.forgotten.reasonPlaceholder")}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </label>
          )}
          <div>
            <button
              type="button"
              className="bil-btn"
              onPointerDown={emberPointerDown}
              onClick={() => {
                setConfirmation(null);
                setCancelReason("");
              }}
            >
              {t("billing.detail.cancel")}
            </button>
            <button
              type="button"
              className={
                confirmation === "cancel-order"
                  ? "bil-btn is-danger"
                  : "bil-btn is-primary"
              }
              disabled={
                Boolean(busyAction) ||
                (confirmation === "cancel-order" &&
                  cancelReason.trim().length < 3)
              }
              onPointerDown={emberPointerDown}
              onClick={() => void confirmAction()}
            >
              {confirmation === "cancel-order" && busyAction === "cancel-order"
                ? t("billing.detail.forgotten.cancelling")
                : t("billing.detail.confirm")}
            </button>
          </div>
        </div>
      )}

      <section className="bill-detail-section bil-section">
        <header>
          <strong>{t("billing.detail.billItems")}</strong>
          <span>
            {t("billing.detail.entries", { count: bill.items?.length ?? 0 })}
          </span>
        </header>
        <BillItemsList items={bill.items ?? []} />
      </section>

      <section className="bill-detail-section bil-section">
        <header>
          <strong>{t("billing.detail.payments")}</strong>
          <span>
            {t("billing.detail.records", { count: bill.payments?.length ?? 0 })}
          </span>
        </header>
        <PaymentsList payments={bill.payments ?? []} />
      </section>

      {/* O estorno integrado vem ANTES do manual de proposito: quando os dois
          servem, o que devolve o dinheiro de verdade e este. O de baixo
          continua sendo o unico caminho para o dinheiro que entrou por fora. */}
      <ProviderRefundSection
        charges={bill.paymentCharges ?? []}
        canReverse={permissions.canReversePayment}
      />

      <BillAdjustmentsPanel
        bill={bill}
        canDiscount={permissions.canApplyDiscount}
        canReverse={permissions.canReversePayment}
        busy={Boolean(busyAction)}
        onDiscount={onApplyDiscount}
        onReverse={onReversePayment}
      />

      <section className="bill-detail-section bil-section bill-documents">
        <header>
          <strong>{t("billing.detail.documents")}</strong>
          <span>{t("billing.detail.documentsHint")}</span>
        </header>
        <div className="bill-doc-actions">
          {bill.status !== "CANCELLED" && (
            <PrintButton
              load={(token) => api.documents.preBill(token, bill.id)}
              escposPath={`bills/${bill.id}/pre-bill`}
              reference={{ type: "bill", id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label={t("billing.detail.preBill")}
              icon={<ReceiptText size={15} />}
            />
          )}
          {(bill.status === "PAID" || bill.status === "CLOSED") && (
            <PrintButton
              load={(token) => api.documents.finalBill(token, bill.id)}
              escposPath={`bills/${bill.id}/final-bill`}
              reference={{ type: "bill", id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label={t("billing.detail.finalBill")}
              variant="primary"
              icon={<FileText size={15} />}
            />
          )}
        </div>
        {(bill.payments?.length ?? 0) > 0 && (
          <ul className="bill-doc-receipts">
            {bill.payments!.map((payment) => (
              <li key={payment.id}>
                <span>
                  {paymentMethodLabel(payment.method)} ·{" "}
                  {formatMoney(payment.amountCents)}
                </span>
                <PrintButton
                  load={(token) =>
                    api.documents.paymentReceipt(token, payment.id)
                  }
                  escposPath={`payments/${payment.id}/receipt`}
                  reference={{ type: "payment", id: payment.id }}
                  permission="document.print_bill"
                  enabled={canPrintBill}
                  label={t("billing.detail.receipt")}
                  variant="chip"
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <BillTimeline bill={bill} />

      {tableId && (
        <button
          type="button"
          className="bill-open-table bil-btn"
          onPointerDown={emberPointerDown}
          onClick={() => onOpenTable(tableId)}
        >
          <MapPin size={15} aria-hidden="true" />{" "}
          {t("billing.detail.openRelatedTable")}
        </button>
      )}
    </aside>
  );
}
