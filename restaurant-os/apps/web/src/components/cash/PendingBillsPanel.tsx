import "./substrate.css";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  ChevronDown,
  Loader2,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import type { Bill, PaymentMethod, PendingBill } from "../../lib/api";
import { formatCashMoney, getCashErrorMessage, paymentMethodLabel } from "./cash.utils";
import { billPaymentTargets, type BillPaymentTarget } from "../billing/payment-balances";

/**
 * AS CONTAS QUE TRAVAM O FECHAMENTO — e como sair delas.
 *
 * O QUE HAVIA ANTES. Um aviso: "2 contas em pagamento · Resolva essas contas
 * antes de fechar o caixa." E o botao de fechar, cinza. Nenhuma das duas telas
 * dizia QUAIS contas. Quem fecha o caixa a meia-noite abria mesa por mesa no
 * mapa do salao procurando — e conta de balcao, retirada ou entrega nem
 * aparece no mapa, entao as mais dificeis de achar eram invisiveis.
 *
 * O QUE MUDA. As contas viram uma lista com nome, total e QUANTO FALTA, e cada
 * uma tem as duas saidas reais:
 *
 *   RECEBER O RESTANTE aqui mesmo, escolhendo a forma de pagamento — o caso
 *   comum: a conta ficou em "pagamento solicitado" porque o cliente pagou e
 *   ninguem registrou.
 *   ABRIR A CONTA na tela de operacao, para os casos que precisam de desconto,
 *   divisao, estorno ou cancelamento.
 *
 * ENTREGA CANCELADA. O pagamento comum e recusado (a entrega nao vai mais), e
 * os chips de sempre so falhariam. A linha diz "Entrega cancelada" e troca as
 * saidas por duas explicitas, cada uma confirmada no proprio botao:
 * RECEBER MESMO ASSIM (o dinheiro entrou) e FECHAR SEM RECEBER (sem pagamento,
 * a conta sai como cancelada).
 *
 * O painel nao esconde o motivo do bloqueio atras de um aviso generico: ele
 * mostra a divida e o caminho.
 */

const QUICK_METHODS: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
];

export function PendingBillsPanel({
  bills,
  remainingCents,
  busy,
  canReceive,
  canClose,
  onLoadBill,
  onSettle,
  onCloseBill,
  onVoidBill,
  onOpenBill,
}: {
  bills: PendingBill[];
  remainingCents: number;
  busy: boolean;
  canReceive: boolean;
  canClose: boolean;
  onLoadBill: (billId: string) => Promise<Bill>;
  onSettle: (billId: string, method: PaymentMethod, target: BillPaymentTarget,
    acknowledgeCancelledDelivery?: boolean) => Promise<boolean>;
  onCloseBill: (billId: string) => void;
  onVoidBill: (billId: string) => void;
  onOpenBill: (bill: PendingBill) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<Bill | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  // Confirmacao no proprio elemento: o 1o toque arma, o 2o executa.
  const [armedMethod, setArmedMethod] = useState<PaymentMethod | null>(null);
  const [voidArmed, setVoidArmed] = useState<string | null>(null);

  async function expand(billId: string) {
    if (busy || loading || !canReceive) return;
    if (expanded === billId) {
      setExpanded(null);
      return;
    }
    setExpanded(billId);
    setArmedMethod(null);
    setVoidArmed(null);
    setDetail(null);
    setLoadError(null);
    setTargetId(null);
    setLoading(true);
    try {
      setDetail(await onLoadBill(billId));
    } catch (error) {
      setLoadError(getCashErrorMessage(t, error));
    } finally {
      setLoading(false);
    }
  }

  if (bills.length === 0) return null;

  return (
    <section className="cash-pending" aria-labelledby="cash-pending-title">
      <header className="cash-pending-head">
        <ShieldAlert size={18} />
        <div>
          <strong id="cash-pending-title">
            {t("cash.pending.title", { count: bills.length })}
          </strong>
          <span>
            {t(remainingCents > 0 ? "cash.pending.subtitle" : "cash.pending.closureHint", {
              amount: formatCashMoney(remainingCents),
            })}
          </span>
        </div>
      </header>

      <ul className="cash-pending-list">
        {bills.map((bill) => {
          const open = expanded === bill.id;
          const targets = detail?.id === bill.id && detail.paidCents === bill.paidCents &&
            detail.totalCents === bill.totalCents ? billPaymentTargets(detail) : [];
          const target = targets.find((candidate) => (candidate.billSplitId ?? '') === targetId) ?? targets[0];
          const cancelled = bill.deliveryCancelled === true;
          const canVoid = cancelled && canClose && bill.paidCents <= 0 && bill.remainingCents > 0;
          return (
            <li key={bill.id} className="cash-pending-row">
              <div className="cash-pending-info">
                <strong>{billLabel(t, bill)}</strong>
                {cancelled && (
                  <em className="cash-pending-cancelled">{t("cash.pending.deliveryCancelled")}</em>
                )}
                <span>
                  {t("cash.pending.amounts", {
                    total: formatCashMoney(bill.totalCents),
                    paid: formatCashMoney(bill.paidCents),
                  })}
                </span>
              </div>

              <strong className="cash-pending-remaining">
                {formatCashMoney(bill.remainingCents)}
                <em>{t("cash.pending.remainingLabel")}</em>
              </strong>

              <div className="cash-pending-actions">
                {canReceive && bill.remainingCents > 0 && (
                  <button
                    type="button"
                    className="cash-pending-settle"
                    disabled={busy || loading}
                    onClick={() => void expand(bill.id)}
                    aria-expanded={open}
                  >
                    <Wallet size={14} />
                    {t(cancelled ? "cash.pending.receiveAnyway" : "cash.pending.receive")}
                    <ChevronDown size={13} className={open ? "is-open" : ""} />
                  </button>
                )}
                {canVoid && voidArmed !== bill.id && (
                  <button
                    type="button"
                    className="cash-pending-void"
                    disabled={busy}
                    onClick={() => {
                      setExpanded(null);
                      setVoidArmed(bill.id);
                    }}
                  >
                    {t("cash.pending.voidBill")}
                  </button>
                )}
                {bill.remainingCents <= 0 && canClose && (
                  <button
                    type="button"
                    className="cash-pending-settle"
                    disabled={busy}
                    onClick={() => onCloseBill(bill.id)}
                  >
                    {t("cash.pending.closeBill")}
                  </button>
                )}
                <button
                  type="button"
                  className="cash-pending-open"
                  onClick={() => onOpenBill(bill)}
                >
                  {t("cash.pending.openBill")}
                  <ArrowRight size={14} />
                </button>
              </div>

              {canVoid && voidArmed === bill.id && (
                <div className="cash-pending-confirm" role="group">
                  <p>{t("cash.pending.voidConfirm", { amount: formatCashMoney(bill.remainingCents) })}</p>
                  <button
                    type="button"
                    className="cash-pending-void"
                    disabled={busy}
                    onClick={() => {
                      setVoidArmed(null);
                      onVoidBill(bill.id);
                    }}
                  >
                    {busy ? <Loader2 size={13} className="ndl-spin" /> : null}
                    {t("cash.pending.voidConfirmAction")}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setVoidArmed(null)}>
                    {t("cash.pending.voidBack")}
                  </button>
                </div>
              )}

              {open && bill.remainingCents > 0 && (
                <div className="cash-pending-methods" role="group">
                  {loading && <p role="status">{t("billing.detail.loading")}</p>}
                  {loadError && <p role="alert">{loadError}</p>}
                  {target && (targets.length > 1 || target.billSplitId) && (
                    <label>
                      {t("cash.pending.target")}
                      <select
                        value={target.billSplitId ?? ''}
                        disabled={busy || !canReceive}
                        onChange={(event) => setTargetId(event.target.value)}
                      >
                        {targets.map((candidate, index) => (
                          <option key={candidate.billSplitId ?? 'unallocated'} value={candidate.billSplitId ?? ''}>
                            {candidate.billSplitId
                              ? candidate.name || t("billing.split.group", { index: index + 1 })
                              : t("cash.pending.unallocated")}
                            {` · ${formatCashMoney(candidate.amountCents)}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {target && <>
                  <p>
                    {t("cash.pending.chooseMethod", {
                      amount: formatCashMoney(target.amountCents),
                    })}
                  </p>
                  <div>
                    {QUICK_METHODS.map((method) => {
                      const armed = cancelled && armedMethod === method;
                      return (
                        <button
                          key={method}
                          type="button"
                          className={armed ? "cash-pending-armed" : undefined}
                          aria-pressed={cancelled ? armed : undefined}
                          disabled={busy || !canReceive}
                          onClick={async () => {
                            if (cancelled && !armed) {
                              setArmedMethod(method);
                              return;
                            }
                            setArmedMethod(null);
                            if (await onSettle(bill.id, method, target, cancelled)) setExpanded(null);
                          }}
                        >
                          {busy ? (
                            <Loader2 size={13} className="ndl-spin" />
                          ) : null}
                          {armed
                            ? t("cash.pending.confirmMethod", { method: paymentMethodLabel(t, method) })
                            : paymentMethodLabel(t, method)}
                        </button>
                      );
                    })}
                  </div>
                  <small>{t(cancelled ? "cash.pending.cancelledHint" : "cash.pending.methodHint")}</small>
                  </>}
                  {!loading && !loadError && detail?.id === bill.id && !target && (
                    <p role="status">{t("cash.pending.balanceChanged")}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Como a conta se chama para quem esta procurando.
 *
 * Mesa primeiro, porque e o que o operador tem na cabeca. Sem mesa, o codigo
 * do pedido — e uma conta sem os dois ainda precisa de nome, senao a linha
 * fica so com um valor e ninguem sabe do que se trata.
 */
function billLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  bill: PendingBill,
) {
  if (bill.tableCode) return t("cash.pending.table", { code: bill.tableCode });
  if (bill.orderCode) return t("cash.pending.order", { code: bill.orderCode });
  return t("cash.pending.billFallback");
}
