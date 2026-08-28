import {
  ArrowRight,
  CircleDollarSign,
  FileText,
  MapPin,
  ReceiptText,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  type Bill,
  type BillSplit,
  type PaymentCharge,
  type PaymentChargeRail,
  type PaymentChargeStatus,
  type PaymentMethod,
} from "../../lib/api";
import { Skeleton, SkeletonText, useToast } from "../../ui/components";
import { useAuth } from "../../auth/auth-context";
import { useBranchSettingsContext } from "../../app/settings-context";
import { PrintButton } from "../documents/PrintButton";
import { paymentMethodLabel } from "../documents/documents.utils";
import { BillItemsList } from "./BillItemsList";
import { BillAdjustmentsPanel } from "./BillAdjustmentsPanel";
import { BillPaymentsList } from "./BillPaymentsList";
import { BillStatusPill } from "./BillStatusPill";
import { BillSplitPanel, type BillSplitRequest } from "./BillSplitPanel";
import { BillTimeline } from "./BillTimeline";
import { PixChargeButton } from "./PixChargeButton";
import { RegisterPaymentForm } from "./RegisterPaymentForm";
import {
  formatBillDateTime,
  formatMoney,
  getBillTableLabel,
  getBillWorkflowState,
  getPaymentRequestedAt,
  getRemainingCents,
  shortBillId,
  shortSessionId,
} from "./billing.utils";

type Confirmation = "close-bill" | "close-session" | null;

/** Quanto o quinhao ainda deve, ja descontando estornos dos seus pagamentos. */
function splitRemainingCents(split: BillSplit): number {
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

/** Provedor desconhecido devolve a propria chave: feio e VERDADEIRO. */
function nomeDoProvedor(provider: string) {
  if (provider === "mercadopago") return "Mercado Pago";
  if (provider === "pagseguro") return "PagSeguro";
  return provider;
}

/**
 * O bloco de devolucao, ao lado do pagamento que ele desfaz.
 *
 * As frases nascem com `defaultValue` porque os catalogos de idioma nao fazem
 * parte desta mudanca: a chave passa a existir no dia em que alguem os
 * traduzir, e ate la a tela mostra a frase certa em vez do nome da chave.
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
      return t("billing.providerRefund.railPix", {
        defaultValue: "Pix integrado",
      });
    }
    if (rail === "CARD") {
      return t("billing.providerRefund.railCard", {
        defaultValue: "Cartão online",
      });
    }
    if (rail === "TERMINAL") {
      return t("billing.providerRefund.railTerminal", {
        defaultValue: "Cartão na maquininha",
      });
    }
    return t("billing.providerRefund.railUnknown", {
      defaultValue: "Cobrança integrada",
    });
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
          ? t("billing.providerRefund.alreadyQueued", {
              defaultValue:
                "Esta cobrança já tinha um estorno registrado. Nada foi enviado de novo.",
            })
          : t("billing.providerRefund.queued", {
              defaultValue:
                "Estorno registrado. O provedor confirma a devolução em seguida.",
            }),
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
          : t("billing.providerRefund.unknownError", {
              defaultValue: "O servidor recusou o estorno sem dizer o motivo.",
            }),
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
    <section className="bill-detail-section">
      <header>
        <strong>
          {t("billing.providerRefund.title", {
            defaultValue: "Estorno no provedor",
          })}
        </strong>
        <span>
          {t("billing.providerRefund.hint", {
            defaultValue: "Devolve pelo mesmo trilho que cobrou.",
          })}
        </span>
      </header>

      {cobrancas.map((charge) => {
        const estado = estadoDoEstorno(charge);
        const registrada = registradas.includes(charge.id);
        const enviando = enviandoId === charge.id;
        return (
          <div key={charge.id} className="bill-payments-list">
            <article>
              <div>
                <strong>
                  {nomeDoTrilho(charge.rail)} ·{" "}
                  {nomeDoProvedor(charge.provider)}
                </strong>
                <span>
                  {t("billing.providerRefund.chargeRef", {
                    defaultValue: "Cobrança #{{id}} · {{status}}",
                    id: shortBillId(charge.id),
                    status: charge.status,
                  })}
                </span>
                {estado === "EM_CURSO" && (
                  <p>
                    {t("billing.providerRefund.inFlight", {
                      defaultValue:
                        "Já existe um estorno em andamento nesta cobrança. Espere o desfecho antes de pedir outro.",
                    })}
                  </p>
                )}
                {registrada && (
                  <p>
                    {t("billing.providerRefund.registered", {
                      defaultValue:
                        "Estorno registrado. O valor aparece na conta quando o provedor confirmar.",
                    })}
                  </p>
                )}
              </div>
              <strong>{formatMoney(charge.amountCents)}</strong>
            </article>

            {estado === "OFERECE" && !registrada && abertaId !== charge.id && (
              <div className="bill-doc-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-secondary"
                  disabled={!canReverse || enviandoId !== null}
                  title={
                    canReverse ? undefined : t("billing.detail.noPermission")
                  }
                  onClick={() => {
                    setAbertaId(charge.id);
                    setMotivo("");
                    setErro(null);
                  }}
                >
                  <RotateCcw size={15} />
                  {t("billing.providerRefund.action", {
                    defaultValue: "Estornar no provedor",
                  })}
                </button>
              </div>
            )}

            {abertaId === charge.id && (
              <div className="billing-confirmation">
                <strong>
                  {t("billing.providerRefund.confirmTitle", {
                    defaultValue: "Devolver {{amount}} ao cliente?",
                    amount: formatMoney(charge.amountCents),
                  })}
                </strong>
                <span>
                  {t("billing.providerRefund.confirmBody", {
                    defaultValue:
                      "O valor volta para quem pagou, pelo mesmo meio da cobrança ({{rail}} · {{provider}}). Não dá para escolher outro destino nem devolver só uma parte.",
                    rail: nomeDoTrilho(charge.rail),
                    provider: nomeDoProvedor(charge.provider),
                  })}
                </span>
                <span>
                  {t("billing.providerRefund.confirmWarning", {
                    defaultValue:
                      "Não tem como desfazer: o dinheiro sai da conta da loja.",
                  })}
                </span>
                <div className="bill-adjustment-form">
                  <RotateCcw size={15} />
                  <strong>{t("billing.adjustments.reason")}</strong>
                  <input
                    value={motivo}
                    disabled={!canReverse || enviando}
                    placeholder={t("billing.adjustments.reason")}
                    onChange={(event) => setMotivo(event.target.value)}
                  />
                  <button
                    type="button"
                    disabled={enviando}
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
                    className="is-primary"
                    disabled={
                      !canReverse || enviando || motivo.trim().length < 3
                    }
                    onClick={() => void devolver(charge)}
                  >
                    {enviando
                      ? t("billing.providerRefund.sending", {
                          defaultValue: "Enviando…",
                        })
                      : t("billing.detail.confirm")}
                  </button>
                </div>
                {erro && <small role="alert">{erro}</small>}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function BillDetailPanel({
  bill,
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
  onOpenTable,
  onClose,
}: {
  bill: Bill | null;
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
  onOpenTable: (tableId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { settings } = useBranchSettingsContext();
  const canPrintBill = settings?.printCustomerBill ?? true;
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [selectedSplitId, setSelectedSplitId] = useState<string | null>(null);
  const workflow = useMemo(
    () => (bill ? getBillWorkflowState(t, bill, bill.session) : null),
    [bill, t],
  );

  useEffect(() => {
    setConfirmation(null);
    setSelectedSplitId(null);
  }, [bill?.id]);

  if (loading) {
    return (
      <aside className="bill-detail-panel" role="status" aria-busy="true">
        <span className="ros-sr-only">{t("billing.detail.loading")}</span>
        <Skeleton width="42%" height={11} />
        <Skeleton width="64%" height={20} />
        <Skeleton height={56} radius={10} />
        <Skeleton height={120} radius={10} />
        <SkeletonText lines={3} />
        <Skeleton height={38} radius={9} />
      </aside>
    );
  }

  if (!bill || !workflow) {
    return (
      <aside className="bill-detail-panel is-empty">
        <CircleDollarSign size={26} />
        <strong>{t("billing.detail.emptyTitle")}</strong>
        <span>{t("billing.detail.emptyBody")}</span>
      </aside>
    );
  }

  const remaining = getRemainingCents(bill);
  const splits = bill.splits ?? [];
  const selectedSplit = splits.find((split) => split.id === selectedSplitId);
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
        : await onCloseSession();
    if (success) setConfirmation(null);
  }

  return (
    <aside className="bill-detail-panel">
      <header className="bill-detail-header">
        <div>
          <span>
            {t("billing.common.billNumber", { id: shortBillId(bill.id) })}
          </span>
          <h3>{getBillTableLabel(t, bill)}</h3>
        </div>
        <button title={t("billing.detail.closeDetail")} onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="bill-detail-status">
        <BillStatusPill status={bill.status} />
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

      <div className="bill-financial-summary">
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

      <section className="bill-workflow-action">
        <div>
          <span>{t("billing.detail.nextAction")}</span>
          <strong>{workflow.title}</strong>
          <p>{blockedReason || workflow.description}</p>
        </div>

        {workflow.primaryAction === "request-payment" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => void onRequestPayment()}
          >
            <ReceiptText size={16} />
            {busyAction === "request-payment"
              ? t("billing.detail.requesting")
              : t("billing.detail.requestBill")}
          </button>
        )}

        {workflow.primaryAction === "close-bill" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation("close-bill")}
          >
            {t("billing.detail.closeBill")} <ArrowRight size={16} />
          </button>
        )}

        {workflow.primaryAction === "close-session" && (
          <button
            className="is-primary"
            disabled={Boolean(blockedReason || busyAction)}
            onClick={() => setConfirmation("close-session")}
          >
            {t("billing.detail.closeSession")} <ArrowRight size={16} />
          </button>
        )}
      </section>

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
        <div className="billing-confirmation">
          <strong>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBill")
              : t("billing.detail.confirmCloseSession", {
                  table: getBillTableLabel(t, bill),
                })}
          </strong>
          <span>
            {confirmation === "close-bill"
              ? t("billing.detail.confirmCloseBillBody")
              : t("billing.detail.confirmCloseSessionBody")}
          </span>
          <div>
            <button onClick={() => setConfirmation(null)}>
              {t("billing.detail.cancel")}
            </button>
            <button
              className="is-primary"
              disabled={Boolean(busyAction)}
              onClick={() => void confirmAction()}
            >
              {t("billing.detail.confirm")}
            </button>
          </div>
        </div>
      )}

      <section className="bill-detail-section">
        <header>
          <strong>{t("billing.detail.billItems")}</strong>
          <span>
            {t("billing.detail.entries", { count: bill.items?.length ?? 0 })}
          </span>
        </header>
        <BillItemsList items={bill.items ?? []} />
      </section>

      <section className="bill-detail-section">
        <header>
          <strong>{t("billing.detail.payments")}</strong>
          <span>
            {t("billing.detail.records", { count: bill.payments?.length ?? 0 })}
          </span>
        </header>
        <BillPaymentsList payments={bill.payments ?? []} />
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

      <section className="bill-detail-section bill-documents">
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
          className="bill-open-table"
          onClick={() => onOpenTable(tableId)}
        >
          <MapPin size={15} /> {t("billing.detail.openRelatedTable")}
        </button>
      )}
    </aside>
  );
}
