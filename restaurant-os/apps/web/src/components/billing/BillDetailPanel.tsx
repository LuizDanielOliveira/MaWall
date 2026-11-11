import {
  ArrowRight,
  Ban,
  Check,
  CreditCard,
  FileText,
  MapPin,
  Percent,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  type Bill,
  type ChargeRefundResult,
  type ExternalPaymentRecord,
  type PaymentCharge,
  type PaymentChargeRail,
  type PaymentChargeStatus,
  type PaymentMethod,
} from "../../lib/api";
import { Skeleton, SkeletonText, useToast } from "../../ui/components";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { emberPointerDown } from "../../ui/press-ember";
import { applyPressOrigin } from "../../ui/press-origin";
import { useAuth } from "../../auth/use-auth";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { PrintButton } from "../documents/PrintButton";
import { BillCard } from "./BillCard";
import { BillItemsList } from "./BillItemsList";
import { BillAdjustmentsPanel } from "./BillAdjustmentsPanel";
import type {
  ApprovalCalls,
  BillDiscountInput,
  BillDiscountResult,
} from "./BillDiscountForm";
import type { DiscountRules } from "./bill-discount";
import { BillSplitPanel, type BillSplitRequest } from "./BillSplitPanel";
import { BillTimeline } from "./BillTimeline";
import { PixChargeButton } from "./PixChargeButton";
import { RegisterPaymentForm } from "./RegisterPaymentForm";
import { describeBillBadge } from "./bill-badge";
import {
  classifyBill,
  paymentRequestedAt,
  type BillQueueEntry,
} from "./bill-queue";
import { splitRemainingCents } from "./payment-balances";
import {
  formatBillTime,
  formatMoney,
  getBillItemsCount,
  getBillTableLabel,
  getBillWorkflowState,
  getRemainingCents,
  paymentMethodLabel as billingPaymentMethodLabel,
  shortBillId,
} from "./billing.utils";

const BillReceiptReview = retryableLazyComponent(
  () => import("./BillReceiptReview"),
);

/*
 * A NOTA FISCAL DA CONTA (nota fiscal F5): CPF antes de fechar, e depois a
 * nota com o QR e a impressao. Chega por `import()` com o texto fiscal junto;
 * com a nota desligada na filial o quadro nao desenha nada.
 */
const FiscalBillStrip = retryableLazyComponent(() =>
  import("../settings/fiscal/fiscal-bill-entry").then((module) =>
    module.loadFiscalBillStrip(),
  ),
);

type Confirmation = "close-bill" | "close-session" | "cancel-order" | null;

/*
 * A FOLHA QUE SOBE DE DENTRO DO RODAPE. O recibo tem um rodape fixo com a
 * acao principal; o que a acao abre (receber, dividir, ajustar, confirmar)
 * nao empilha embaixo — sobe cobrindo o corpo, na mola de gaveta, e volta a
 * descer quando fecha. Os componentes de dentro sao os MESMOS de antes
 * (RegisterPaymentForm, BillSplitPanel, BillAdjustmentsPanel, PixChargeButton)
 * com os mesmos handlers; so o lugar mudou.
 */
type SheetMode = "receive" | "split" | "adjust" | "confirm";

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

function reversedCentsOf(payment: ExternalPaymentRecord) {
  return (payment.reversals ?? []).reduce(
    (total, reversal) => total + reversal.amountCents,
    0,
  );
}

/**
 * OS PAGAMENTOS COMO LINHA DO TEMPO: fio vertical, um ponto por pagamento
 * no tom do metodo, metodo e valor na linha, e a meta ("20h05 · usuario 3F2A
 * · troco R$ 20,00") embaixo. O pagamento estornado por inteiro fica riscado,
 * com o ponto vazado e "estornado 20h20" em perigo; o estornado em parte
 * mostra o liquido e quanto voltou. Sao os mesmos numeros de sempre
 * (`payment.amountCents`, `reversals[]`, `tenderedCents`, `changeCents`); o
 * recibo de cada pagamento (PrintButton) continua ao lado da meta.
 */
function PaymentsTimeline({
  payments,
  canPrint,
}: {
  payments: ExternalPaymentRecord[];
  canPrint: boolean;
}) {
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
    <ol className="bil-tl">
      {payments.map((payment) => {
        const reversedCents = reversedCentsOf(payment);
        const voided =
          reversedCents > 0 && reversedCents >= payment.amountCents;
        const lastReversal = payment.reversals?.at(-1) ?? null;
        return (
          <li
            key={payment.id}
            className="bil-pay"
            data-method={METHOD_TONE[payment.method]}
            data-void={voided ? "true" : undefined}
          >
            <div className="bil-pay-row">
              <span className="bil-pay-m">
                {billingPaymentMethodLabel(t, payment.method)}
              </span>
              <span className="bil-pay-v">
                {formatMoney(
                  voided
                    ? payment.amountCents
                    : payment.amountCents - reversedCents,
                )}
              </span>
            </div>
            <div className="bil-pay-meta">
              <span className="bil-mono">
                {formatBillTime(payment.createdAt)}
              </span>
              <span>
                {t("billing.payments.user", {
                  id: shortBillId(payment.createdBy),
                })}
              </span>
              {(payment.changeCents ?? 0) > 0 && (
                <span>
                  {t("billing.payments.change", {
                    amount: formatMoney(payment.changeCents ?? 0),
                  })}
                </span>
              )}
              {payment.note && <span>{payment.note}</span>}
              {reversedCents > 0 && lastReversal && (
                <em>
                  {voided
                    ? t("billing.payments.reversedAt", {
                        time: formatBillTime(lastReversal.createdAt),
                      })
                    : t("billing.payments.reversedPartAt", {
                        amount: formatMoney(reversedCents),
                        time: formatBillTime(lastReversal.createdAt),
                      })}
                </em>
              )}
              <PrintButton
                load={(token) =>
                  api.documents.paymentReceipt(token, payment.id)
                }
                escposPath={`payments/${payment.id}/receipt`}
                reference={{ type: "payment", id: payment.id }}
                permission="document.print_bill"
                enabled={canPrint}
                label={t("billing.detail.receipt")}
                icon={<Printer size={12} aria-hidden="true" />}
                variant="chip"
                className="bil-pay-receipt"
              />
            </div>
          </li>
        );
      })}
    </ol>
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

/** O journal prevalece sobre SETTLED, marcadores legados e memoria local. */
type EstadoDoEstorno =
  | "OFERECE"
  | "EM_CURSO"
  | "CONFIRMADO"
  | "SEM_CAPTURA"
  | "ATENCAO"
  | "NENHUM";

type ResumoDoEstorno = Pick<
  NonNullable<PaymentCharge["refundIntent"]>,
  "status" | "outcome"
>;

function estadoDoEstorno(
  charge: PaymentCharge,
  intent: ResumoDoEstorno | null | undefined = charge.refundIntent,
): EstadoDoEstorno {
  if (!PROVEDORES_QUE_ESTORNAM.has(charge.provider)) return "NENHUM";
  if (intent) {
    if (intent.status === "SUCCEEDED") {
      if (intent.outcome === "REFUNDED") return "CONFIRMADO";
      if (intent.outcome === "NOT_CAPTURED") return "SEM_CAPTURA";
      return "ATENCAO";
    }
    if (intent.status === "DEAD_LETTER") return "ATENCAO";
    return "EM_CURSO";
  }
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
 * O bloco de devolucao, ao lado dos pagamentos que ele desfaz.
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
  const [registradas, setRegistradas] = useState<
    Record<string, ChargeRefundResult["refundIntent"]>
  >({});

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
      setRegistradas((atuais) => ({
        ...atuais,
        [charge.id]: desfecho.refundIntent,
      }));
      setAbertaId(null);
      setMotivo("");
      const estado = estadoDoEstorno(charge, desfecho.refundIntent);
      if (estado === "ATENCAO") {
        toast.danger(t("billing.providerRefund.needsAttention"));
      } else {
        toast.success(
          estado === "CONFIRMADO"
            ? t("billing.providerRefund.confirmed")
            : estado === "SEM_CAPTURA"
              ? t("billing.providerRefund.notCaptured")
              : desfecho.replayed
                ? t("billing.providerRefund.alreadyQueued")
                : t("billing.providerRefund.queued"),
        );
      }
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
    <section className="bil-rc-block">
      <header className="bil-rc-h">
        <span className="bil-eyebrow">{t("billing.providerRefund.title")}</span>
        <span className="bil-mono">{t("billing.providerRefund.hint")}</span>
      </header>

      {/*
       * A COBRANCA TEM O MESMO DESENHO DE UM PAGAMENTO: trilho no tom da
       * origem do dinheiro (Pix no extrato, cartao na adquirente), selo, meta
       * e valor. A devolucao e uma saida de dinheiro e por isso a
       * confirmacao e vermelha e o botao que confirma e `is-danger`; o que
       * abre a confirmacao e neutro. Estado, validacoes e chamada
       * (`devolver`) sao os mesmos de antes; so a casca fala a lingua da
       * fila.
       */}
      <ul className="bil-pay-list">
        {cobrancas.map((charge) => {
          const registrada = registradas[charge.id];
          const estado = estadoDoEstorno(
            charge,
            charge.refundIntent ?? registrada,
          );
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
                  <small>
                    {t(
                      registrada && !charge.refundIntent
                        ? "billing.providerRefund.registered"
                        : "billing.providerRefund.inFlight",
                    )}
                  </small>
                )}
                {estado === "CONFIRMADO" && (
                  <small role="status">
                    {t("billing.providerRefund.confirmed")}
                  </small>
                )}
                {estado === "SEM_CAPTURA" && (
                  <small>{t("billing.providerRefund.notCaptured")}</small>
                )}
                {estado === "ATENCAO" && (
                  <small role="alert">
                    {t("billing.providerRefund.needsAttention")}
                  </small>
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

              {estado === "OFERECE" && !registrada && abertaId === charge.id && (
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

/*
 * A MARCA EM BAIXO-RELEVO do recibo vazio: o "M" do logo, desenhado em SVG
 * inline (sem imagem nova), a ~6 % de opacidade pela folha. E decoracao —
 * `aria-hidden` — e nao texto: um glifo de texto a 6 % seria lido pelo
 * portao de contraste como texto ilegivel.
 */
function BrandMark() {
  return (
    <svg className="bil-rc-mark" viewBox="0 0 100 100" aria-hidden="true">
      <path d="M12 88V12h13l25 38 25-38h13v76H74V40L50 76 26 40v48z" />
    </svg>
  );
}

/*
 * O RECIBO VAZIO: "Escolha uma conta" em display, a marca em baixo-relevo e
 * as tres contas mais urgentes da pagina como atalhos — tiquetes de 56 px,
 * os mesmos da fila. Nunca "Nenhuma conta selecionada" numa caixa.
 */
function EmptyReceipt({
  urgent,
  onSelect,
}: {
  urgent: readonly BillQueueEntry[];
  onSelect: (billId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className="bil-detail bil-rc is-empty">
      <BrandMark />
      <div className="bil-rc-empty">
        <h3 className="bil-rc-name">{t("billing.detail.choose")}</h3>
        <p className="bil-rc-meta">
          {urgent.length > 0
            ? t("billing.detail.chooseHint")
            : t("billing.detail.chooseQuiet")}
        </p>
        {urgent.length > 0 && (
          <>
            <span className="bil-eyebrow">{t("billing.detail.urgent")}</span>
            <ul className="bil-rows bil-shortcuts">
              {urgent.map((entry) => (
                <BillCard
                  key={entry.bill.id}
                  entry={entry}
                  selected={false}
                  compact
                  onSelect={() => onSelect(entry.bill.id)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </aside>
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
  origin,
  urgent,
  permissions,
  allowCourtesy = true,
  onRequestPayment,
  onRegisterPayment,
  onCreateSplit,
  onApplyDiscount,
  discount,
  onReversePayment,
  onCloseBill,
  onCloseSession,
  onCancelOrder,
  onOpenTable,
  onSelect,
  onClose,
  onRefreshReceipts,
}: {
  bill: Bill | null;
  /** O relogio do centro: o motivo e a espera do recibo sao os da fila. */
  now: number;
  loading: boolean;
  busyAction: string | null;
  /**
   * O ponto do toque no tiquete que escolheu esta conta, lido pelo centro na
   * hora do toque (a consulta do detalhe leva mais que os 800 ms de validade
   * do toque). O recibo nasce dali: `applyPressOrigin` escreve
   * `--ros-origin-x/y` e a folha escala a partir desse ponto, na mola.
   */
  origin: { x: number; y: number } | null;
  /** As contas mais urgentes da pagina, atalhos do recibo vazio. */
  urgent: readonly BillQueueEntry[];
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
  onRefreshReceipts?: () => Promise<void>;
  onRequestPayment: () => Promise<boolean>;
  onRegisterPayment: (payment: {
    method: PaymentMethod;
    amountCents: number;
    note?: string;
    billSplitId?: string;
  }) => Promise<boolean>;
  onCreateSplit: (input: BillSplitRequest) => Promise<boolean>;
  onApplyDiscount: (
    input: BillDiscountInput,
    idempotencyKey: string,
  ) => Promise<BillDiscountResult>;
  /** As regras do desconto e a confirmacao do gerente (a mesma caixa dos Ajustes). */
  discount?: {
    canHigh: boolean;
    rules?: DiscountRules;
    approvalCalls?: ApprovalCalls;
  };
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
  onSelect: (billId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { settings } = useBranchSettingsContext();
  const canPrintBill = settings?.printCustomerBill ?? true;
  const rootRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [sheet, setSheet] = useState<SheetMode | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [selectedSplitId, setSelectedSplitId] = useState<string | null>(null);
  const workflow = useMemo(
    () => (bill ? getBillWorkflowState(t, bill, bill.session) : null),
    [bill, t],
  );
  /*
   * O recibo le a conta pela MESMA regra da fila (`classifyBill`), entao o
   * tom, o selo e a espera sao os do tiquete que o operador tocou — e nao
   * uma segunda opiniao sobre a mesma conta.
   */
  const entry = useMemo(
    () => (bill ? classifyBill(bill, now) : null),
    [bill, now],
  );
  const primaryAction = workflow?.primaryAction ?? null;
  const receiptsKnown =
    !onRefreshReceipts || Array.isArray(bill?.receiptDeclarations);
  const pendingReceipts =
    bill?.receiptDeclarations?.some(
      (item) => item.status === "PENDING_REVIEW",
    ) ?? false;
  const receiptBlocked = !receiptsKnown || pendingReceipts;

  // ORIGEM (Movimento Brasa): o recibo nasce do tiquete tocado. A origem e
  // do toque que o abriu e nao muda enquanto este recibo vive.
  useLayoutEffect(() => {
    if (rootRef.current) applyPressOrigin(rootRef.current, origin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /*
   * A folha aberta ganha o foco (para o teclado e o leitor de tela saberem
   * que algo cobriu o corpo) e Escape a fecha. Quando a conta muda de estado
   * por baixo dela — o pagamento entrou e a conta virou PAGA — a folha de
   * receber/dividir nao tem mais o que mostrar e desce sozinha.
   *
   * ESCAPE DENTRO DE UM CAMPO NAO FECHA A FOLHA. Fechar desmonta o
   * formulario e joga fora valor, observacao e rateio digitados; o Escape
   * que fecha um <select> nativo de metodo, ou que alguem aperta num input
   * por habito, nao pode custar isso. Quem esta num campo sai dele primeiro
   * (o botao "Voltar ao recibo" e a saida explicita); e um Escape que outro
   * dialogo ja consumiu (`defaultPrevented`) nao e nosso.
   */
  useEffect(() => {
    if (!sheet) return;
    sheetRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLSelectElement ||
          target instanceof HTMLTextAreaElement ||
          target.isContentEditable)
      ) {
        return;
      }
      event.stopPropagation();
      closeSheet();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  useEffect(() => {
    if (
      (sheet === "receive" || sheet === "split") &&
      (primaryAction !== "register-payment" || receiptBlocked)
    ) {
      setSheet(null);
    }
  }, [primaryAction, sheet, receiptBlocked]);

  function closeSheet() {
    setSheet(null);
    setConfirmation(null);
    setCancelReason("");
  }

  function openConfirmation(kind: Exclude<Confirmation, null>) {
    setCancelReason("");
    setConfirmation(kind);
    setSheet("confirm");
  }

  if (loading) {
    return (
      <aside
        className="bil-detail bil-rc is-loading"
        role="status"
        aria-busy="true"
      >
        <span className="ros-sr-only">{t("billing.detail.loading")}</span>
        <div className="bil-rc-head">
          <div className="bil-rc-title">
            <Skeleton width="40%" height={28} />
            <Skeleton width="64%" height={12} />
          </div>
        </div>
        <div className="bil-progress">
          <Skeleton height={4} radius={2} />
        </div>
        <div className="bil-rc-body">
          <SkeletonText lines={5} />
          <SkeletonText lines={3} />
        </div>
        <div className="bil-rc-foot">
          <Skeleton height={56} radius={12} />
        </div>
      </aside>
    );
  }

  if (!bill || !workflow || !entry) {
    return <EmptyReceipt urgent={urgent} onSelect={onSelect} />;
  }

  const remaining = getRemainingCents(bill);
  const badge = describeBillBadge(t, entry);
  /*
   * A BARRA "JA ENTROU / FALTA" E DA PROPRIA CONTA: `paidCents` sobre
   * `totalCents`, os dois do servidor. Pago a mais enche a barra e o excesso
   * aparece como "a devolver"; total zero (cortesia integral) nao divide por
   * zero e fica cheio, porque nada falta. A largura transita na folha, entao
   * a barra ANDA quando um pagamento entra.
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
   * com valor teve pedido enviado. Para ela o rodape diz a verdade: receber,
   * ou ajustar, com motivo e auditoria.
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
  /*
   * O pedido de conta MAIS RECENTE (bill-queue.ts), o mesmo que o selo
   * "Conta pedida · N min" ao lado usa: uma conta pedida, retomada e pedida
   * de novo nao pode dizer "pedida 19:00" junto de "pedida · 2 min".
   */
  const requestedAt = paymentRequestedAt(bill);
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
    : receiptBlocked
      ? t(
          `billing.receiptReview.${pendingReceipts ? "pendingHint" : "refreshRequired"}`,
        )
      : workflow.blockedReasons[0];
  /*
   * O cabecalho diz so o que existe: o tipo (mesa, balcao, entrega,
   * retirada), a hora de abertura, as pessoas (`session.partySize`, quando
   * ha), a hora do pedido de conta (quando houve) e o codigo.
   */
  const kind = bill.tableSessionId
    ? t("billing.detail.kindTable")
    : bill.channel === "DELIVERY"
      ? t("billing.detail.kindDelivery")
      : bill.channel === "TAKEAWAY"
        ? t("billing.detail.kindTakeaway")
        : t("billing.detail.kindCounter");
  const covers = bill.session?.partySize ?? 0;
  const meta: ReactNode[] = [
    kind,
    t("billing.detail.openedAtTime", { time: formatBillTime(bill.createdAt) }),
  ];
  if (covers > 0) meta.push(t("billing.queue.people", { count: covers }));
  if (requestedAt) {
    meta.push(
      t("billing.detail.requestedAtTime", {
        time: formatBillTime(requestedAt),
      }),
    );
  }
  /*
   * OS AJUSTES, LIDOS DO QUE A CONTA TEM: o desconto (`discountCents`, com a
   * frase do evento `bill.discount_applied` quando a sessao a guardou) e cada
   * estorno de cada pagamento (`payments[].reversals[]`: tipo, motivo, valor).
   */
  const discountNote = [...(bill.session?.events ?? [])]
    .reverse()
    .find((event) => event.type === "bill.discount_applied")?.message;
  const reversals = (bill.payments ?? []).flatMap((payment) =>
    (payment.reversals ?? []).map((reversal) => ({ payment, reversal })),
  );
  const hasAdjustments = bill.discountCents > 0 || reversals.length > 0;
  /*
   * A FOLHA DE AJUSTES ABRE PARA QUEM SO LE. Ela carrega a linha do tempo
   * dos eventos (criada, pedida, pagamento registrado, desconto com hora,
   * fechada), que e auditoria — e auditoria nao fica atras de permissao de
   * ESCRITA. O `BillAdjustmentsPanel` ja desabilita cada formulario por
   * `canDiscount`/`canReverse`, como sempre fez; quem nao ajusta ve a folha
   * com os campos travados e uma linha dizendo por que.
   */
  const canAdjust =
    permissions.canApplyDiscount || permissions.canReversePayment;
  const forgottenNote =
    entry.reason === "forgotten"
      ? cancelOrderAvailable
        ? t("billing.detail.forgotten.cancelBody")
        : t("billing.detail.forgotten.noExitBody")
      : null;
  const hint =
    blockedReason ??
    forgottenNote ??
    (primaryAction === null
      ? `${workflow.title} · ${workflow.description}`
      : null);
  const sheetTitle =
    sheet === "receive"
      ? t("billing.detail.sheetReceive")
      : sheet === "split"
        ? t("billing.detail.sheetSplit")
        : sheet === "adjust"
          ? t("billing.detail.sheetAdjust")
          : t("billing.detail.sheetConfirm");

  async function confirmAction() {
    const success =
      confirmation === "close-bill"
        ? await onCloseBill()
        : confirmation === "cancel-order"
          ? await onCancelOrder(cancelReason.trim())
          : await onCloseSession();
    if (success) closeSheet();
  }

  return (
    <aside
      /*
       * A chave remonta o recibo a cada conta: e assim que a entrada
       * (`bil-rc-in`, billing-v2.css) corre de novo a partir do toque quando
       * o operador troca de tiquete, e que as folhas de dentro nascem limpas
       * para a conta nova em vez de herdar rascunho da anterior.
       */
      key={bill.id}
      ref={rootRef}
      className="bil-detail bil-rc"
      data-reason={entry.reason}
      data-sheet={sheet ?? undefined}
      aria-label={t("billing.detail.receiptAria", {
        label: getBillTableLabel(t, bill),
      })}
    >
      <header className="bil-rc-head">
        <div className="bil-rc-title">
          <h3 className="bil-rc-name">{getBillTableLabel(t, bill)}</h3>
          <p className="bil-rc-meta">
            {meta.map((part, index) => (
              <span key={index}>{part}</span>
            ))}
            <span className="bil-num">#{shortBillId(bill.id)}</span>
          </p>
        </div>
        <span className="bil-pill">
          <i aria-hidden="true" />
          {badge.label}
          {badge.details.map((detail) => (
            <span
              key={detail}
              className="bil-wait"
              data-late={
                detail === badge.waited && entry.late ? "true" : undefined
              }
            >
              {detail}
            </span>
          ))}
        </span>
        {tableId && (
          /* Abrir a mesa e navegacao, nao acao da conta: mora ao lado do fechar. */
          <button
            type="button"
            className="bil-rc-close"
            title={t("billing.detail.openRelatedTable")}
            aria-label={t("billing.detail.openRelatedTable")}
            onPointerDown={emberPointerDown}
            onClick={() => onOpenTable(tableId)}
          >
            <MapPin size={18} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="bil-rc-close"
          title={t("billing.detail.closeDetail")}
          aria-label={t("billing.detail.closeDetail")}
          onPointerDown={emberPointerDown}
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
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
          {bill.status === "CANCELLED" ? (
            /* Nada "falta" numa conta cancelada; a legenda diz o que ela e. */
            <span>{t("billing.queue.settledCancelled")}</span>
          ) : (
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
          )}
        </div>
      </div>

      <div className="bil-rc-body">
        <section className="bil-rc-items">
          <header className="bil-rc-h">
            <span className="bil-eyebrow">{t("billing.detail.items")}</span>
            <span className="bil-mono">
              {t("billing.detail.itemsCount", {
                count: getBillItemsCount(bill),
              })}
            </span>
          </header>
          <BillItemsList items={bill.items ?? []} />
          <dl className="bil-sum">
            <div>
              <dt>{t("billing.detail.subtotal")}</dt>
              <dd>{formatMoney(bill.subtotalCents)}</dd>
            </div>
            {bill.serviceFeeCents > 0 && (
              <div>
                <dt>{t("billing.detail.service")}</dt>
                <dd>{formatMoney(bill.serviceFeeCents)}</dd>
              </div>
            )}
            {bill.discountCents > 0 && (
              <div className="is-discount">
                <dt>{t("billing.detail.discount")}</dt>
                <dd>&minus; {formatMoney(bill.discountCents)}</dd>
              </div>
            )}
            <div className="is-total">
              <dt>{t("billing.detail.total")}</dt>
              <dd>{formatMoney(bill.totalCents)}</dd>
            </div>
          </dl>
        </section>

        <section className="bil-rc-side">
          <Suspense fallback={null}>
            <FiscalBillStrip billId={bill.id} billStatus={bill.status} />
          </Suspense>
          {onRefreshReceipts && (bill.receiptDeclarations?.length ?? 0) > 0 && (
            <Suspense
              fallback={<p role="status">{t("billing.receiptReview.load")}</p>}
            >
              <BillReceiptReview
                bill={bill}
                canReview={permissions.canRegisterPayment}
                busy={Boolean(busyAction)}
                onRefresh={onRefreshReceipts}
              />
            </Suspense>
          )}
          <header className="bil-rc-h">
            <span className="bil-eyebrow">
              {t("billing.detail.paymentsTitle")}
            </span>
            <span className="bil-mono">{formatMoney(bill.paidCents)}</span>
          </header>
          <PaymentsTimeline
            payments={bill.payments ?? []}
            canPrint={canPrintBill}
          />

          {/* O estorno integrado vem ANTES do manual de proposito: quando os
              dois servem, o que devolve o dinheiro de verdade e este. O
              manual (na folha de ajustes) continua sendo o unico caminho
              para o dinheiro que entrou por fora. */}
          <ProviderRefundSection
            charges={bill.paymentCharges ?? []}
            canReverse={permissions.canReversePayment}
          />

          <header className="bil-rc-h">
            <span className="bil-eyebrow">
              {t("billing.detail.adjustments")}
            </span>
            <button
              type="button"
              className="bil-btn bil-mini"
              disabled={Boolean(busyAction)}
              aria-expanded={sheet === "adjust"}
              onPointerDown={emberPointerDown}
              onClick={() => setSheet("adjust")}
            >
              <Plus size={12} aria-hidden="true" />
              {t("billing.detail.addAdjustment")}
            </button>
          </header>
          {hasAdjustments ? (
            <ul className="bil-adj">
              {bill.discountCents > 0 && (
                <li className="bil-adj-row">
                  <span className="bil-adj-k">
                    {t("billing.detail.discountRow")}
                  </span>
                  <span className="bil-adj-d">{discountNote ?? ""}</span>
                  <span className="bil-adj-v is-discount">
                    &minus; {formatMoney(bill.discountCents)}
                  </span>
                </li>
              )}
              {reversals.map(({ payment, reversal }) => (
                <li key={reversal.id} className="bil-adj-row">
                  <span className="bil-adj-k">
                    {t("billing.detail.reversalRow")}
                  </span>
                  <span className="bil-adj-d">
                    {billingPaymentMethodLabel(t, payment.method)} ·{" "}
                    {reversal.reason}
                  </span>
                  <span className="bil-adj-v">
                    {formatMoney(reversal.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bil-adj-none">{t("billing.detail.noAdjustments")}</p>
          )}
        </section>
      </div>

      {sheet && (
        <div
          ref={sheetRef}
          className="bil-sheet"
          data-tone={confirmation === "cancel-order" ? "danger" : undefined}
          role="region"
          aria-label={sheetTitle}
          tabIndex={-1}
        >
          <header className="bil-sheet-head">
            <strong>{sheetTitle}</strong>
            <button
              type="button"
              className="bil-rc-close"
              title={t("billing.detail.backToReceipt")}
              aria-label={t("billing.detail.backToReceipt")}
              onPointerDown={emberPointerDown}
              onClick={closeSheet}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="bil-sheet-body">
            {(sheet === "receive" || sheet === "split") && (
              <BillSplitPanel
                items={bill.items ?? []}
                splits={splits}
                disabled={!permissions.canSplit}
                busy={busyAction === "split-bill"}
                selectedId={selectedSplitId}
                onSelect={setSelectedSplitId}
                onCreate={onCreateSplit}
              />
            )}
            {sheet === "receive" && (
              <>
                <RegisterPaymentForm
                  targetId={JSON.stringify([
                    bill.id,
                    selectedSplit?.id ?? null,
                  ])}
                  targetLabel={[
                    t("billing.common.billNumber", {
                      id: shortBillId(bill.id),
                    }),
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
                  disabled={
                    !permissions.canRegisterPayment ||
                    needsSplitSelection ||
                    receiptBlocked
                  }
                  busy={busyAction === "register-payment"}
                  allowCourtesy={allowCourtesy}
                  allowOverpayment={settings?.allowOverpayment ?? false}
                  onSubmit={(payment) =>
                    onRegisterPayment({
                      ...payment,
                      ...(selectedSplit
                        ? { billSplitId: selectedSplit.id }
                        : {}),
                    })
                  }
                />
                <div className="bil-pix">
                  <PixChargeButton
                    billId={bill.id}
                    remainingCents={paymentRemaining}
                    billSplitId={selectedSplit?.id}
                    disabled={
                      !permissions.canRegisterPayment ||
                      needsSplitSelection ||
                      receiptBlocked
                    }
                  />
                </div>
              </>
            )}
            {sheet === "adjust" && (
              <>
                {!canAdjust && (
                  <p className="bil-rc-hint">
                    {t("billing.detail.noPermission")}
                  </p>
                )}
                <BillAdjustmentsPanel
                  bill={bill}
                  canDiscount={permissions.canApplyDiscount}
                  canReverse={permissions.canReversePayment}
                  canDiscountHigh={discount?.canHigh}
                  discountRules={discount?.rules}
                  approvalCalls={discount?.approvalCalls}
                  busy={Boolean(busyAction)}
                  onDiscount={onApplyDiscount}
                  onReverse={onReversePayment}
                />
                {/*
                 * A linha do tempo dos eventos (conta criada, pedida,
                 * desconto aplicado, fechada) mora na folha de ajustes: e a
                 * auditoria de quem ajusta. O mockup nao a poe na coluna de
                 * Pagamentos/Ajustes, entao ela nao esta la.
                 */}
                <BillTimeline bill={bill} />
              </>
            )}
            {sheet === "confirm" && confirmation && (
              <div
                className="billing-confirmation bil-confirm"
                data-tone={
                  confirmation === "cancel-order" ? "danger" : undefined
                }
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
                   * O motivo e obrigatorio e tem piso de tres caracteres — o
                   * mesmo `MinLength(3)` de `cancel-order.dto.ts`. Ele viaja
                   * para o pedido, para cada item, para o evento e para o
                   * estoque; sem ele o cancelamento nao explica nada a quem
                   * ler a auditoria.
                   */
                  <label className="bil-confirm-reason">
                    <span>{t("billing.detail.forgotten.reason")}</span>
                    <input
                      value={cancelReason}
                      maxLength={500}
                      placeholder={t(
                        "billing.detail.forgotten.reasonPlaceholder",
                      )}
                      onChange={(event) => setCancelReason(event.target.value)}
                    />
                  </label>
                )}
                <div>
                  <button
                    type="button"
                    className="bil-btn"
                    onPointerDown={emberPointerDown}
                    onClick={closeSheet}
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
                      receiptBlocked ||
                      (confirmation === "cancel-order" &&
                        cancelReason.trim().length < 3)
                    }
                    onPointerDown={emberPointerDown}
                    onClick={() => void confirmAction()}
                  >
                    {confirmation === "cancel-order" &&
                    busyAction === "cancel-order"
                      ? t("billing.detail.forgotten.cancelling")
                      : t("billing.detail.confirm")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/*
       * O RODAPE FIXO: uma acao primaria no tom da conta (a do fluxo —
       * pedir a conta, receber, fechar) e o resto em pilulas: dividir,
       * desconto, imprimir, abrir a mesa e, so na conta esquecida de balcao,
       * cancelar o pedido. Tudo o que existe; nada inventado.
       */}
      <footer className="bil-rc-foot">
        {hint && (
          <p
            className="bil-rc-hint"
            data-tone={forgottenNote && !blockedReason ? "danger" : undefined}
          >
            {hint}
          </p>
        )}
        <div className="bil-rc-actions">
          {primaryAction === "request-payment" && (
            <button
              type="button"
              className="bil-btn is-primary bil-primary"
              disabled={Boolean(blockedReason || busyAction)}
              onPointerDown={emberPointerDown}
              onClick={() => void onRequestPayment()}
            >
              <ReceiptText size={18} aria-hidden="true" />
              {busyAction === "request-payment"
                ? t("billing.detail.requesting")
                : t("billing.detail.requestBill")}
            </button>
          )}

          {pendingReceipts && (
            <button
              type="button"
              className="bil-btn is-primary bil-primary"
              disabled={!permissions.canRegisterPayment || Boolean(busyAction)}
              onClick={() => {
                const review = rootRef.current?.querySelector<HTMLElement>(
                  '[data-testid="bill-receipt-review"]',
                );
                review?.scrollIntoView({
                  block: "nearest",
                  behavior: "instant",
                });
                review?.focus({ preventScroll: true });
              }}
            >
              <Check size={18} aria-hidden="true" />
              {t("billing.receiptReview.review")}
            </button>
          )}
          {primaryAction === "register-payment" && !pendingReceipts && (
            <button
              type="button"
              className="bil-btn is-primary bil-primary"
              disabled={Boolean(blockedReason || busyAction)}
              aria-expanded={sheet === "receive"}
              onPointerDown={emberPointerDown}
              onClick={() =>
                setSheet((current) =>
                  current === "receive" ? null : "receive",
                )
              }
            >
              <Check size={18} aria-hidden="true" />
              {t("billing.detail.receive")}
              <span className="bil-mono">{formatMoney(remaining)}</span>
            </button>
          )}

          {primaryAction === "close-bill" && (
            <button
              type="button"
              className="bil-btn is-primary bil-primary"
              disabled={Boolean(blockedReason || busyAction)}
              onPointerDown={emberPointerDown}
              onClick={() => openConfirmation("close-bill")}
            >
              {t("billing.detail.closeBill")}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          )}

          {primaryAction === "close-session" && (
            <button
              type="button"
              className="bil-btn is-primary bil-primary"
              disabled={Boolean(blockedReason || busyAction)}
              onPointerDown={emberPointerDown}
              onClick={() => openConfirmation("close-session")}
            >
              {t("billing.detail.closeSession")}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          )}

          {primaryAction === "register-payment" && (
            <button
              type="button"
              className="bil-btn"
              disabled={
                !permissions.canSplit || Boolean(busyAction) || receiptBlocked
              }
              title={
                permissions.canSplit
                  ? undefined
                  : t("billing.detail.noPermission")
              }
              aria-expanded={sheet === "split"}
              onPointerDown={emberPointerDown}
              onClick={() =>
                setSheet((current) => (current === "split" ? null : "split"))
              }
            >
              <SplitSquareHorizontal size={16} aria-hidden="true" />
              {t("billing.detail.split")}
            </button>
          )}

          <button
            type="button"
            className="bil-btn"
            disabled={Boolean(busyAction)}
            aria-expanded={sheet === "adjust"}
            onPointerDown={emberPointerDown}
            onClick={() =>
              setSheet((current) => (current === "adjust" ? null : "adjust"))
            }
          >
            <Percent size={16} aria-hidden="true" />
            {t("billing.detail.discountAction")}
          </button>

          {bill.status !== "CANCELLED" && (
            <PrintButton
              load={(token) => api.documents.preBill(token, bill.id)}
              escposPath={`bills/${bill.id}/pre-bill`}
              reference={{ type: "bill", id: bill.id }}
              permission="document.print_bill"
              enabled={canPrintBill}
              label={t("billing.detail.preBill")}
              icon={<ReceiptText size={16} aria-hidden="true" />}
              className="bil-btn"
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
              icon={<FileText size={16} aria-hidden="true" />}
              className="bil-btn"
            />
          )}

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
              onClick={() => openConfirmation("cancel-order")}
            >
              <Ban size={16} aria-hidden="true" />
              {t("billing.detail.forgotten.cancelOrder")}
            </button>
          )}
        </div>
      </footer>
    </aside>
  );
}
