import "./substrate.css";
import "./pending-bills-v2.css";
import { useEffect, useRef, useState } from "react";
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

/**
 * O 2o TOQUE SO VALE DEPOIS DE UMA JANELA. "Armar" e "Confirmar" moram no
 * mesmo lugar (o chip da forma; o botao que abriu a confirmacao do "Fechar sem
 * receber" fica logo acima do "Confirmar"): um duplo clique armava e ja
 * registrava dinheiro. O toque que confirma precisa vir 400 ms depois de armar
 * e nunca como 2o clique de um duplo clique (`detail >= 2`).
 */
const CONFIRM_WINDOW_MS = 400;
function confirmTooSoon(event: { detail: number }, armedAt: number) {
  return event.detail >= 2 || Date.now() - armedAt < CONFIRM_WINDOW_MS;
}

/** A parte da divisao (ou o consumo fora dela) e o valor que o chip armado vale. */
function targetKey(target: BillPaymentTarget) {
  return `${target.billSplitId ?? ""}:${target.amountCents}`;
}

type Armed = { billId: string; target: string; method: PaymentMethod; at: number };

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
  /** `true`: registrado; `false`: nada a dizer; texto: a recusa, dita na linha. */
  onSettle: (billId: string, method: PaymentMethod, target: BillPaymentTarget,
    acknowledgeCancelledDelivery?: boolean) => Promise<boolean | string>;
  onCloseBill: (billId: string) => void;
  /** Devolve a recusa (dita na linha) ou `null`. */
  onVoidBill: (billId: string) => Promise<string | null>;
  onOpenBill: (bill: PendingBill) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<Bill | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  // Confirmacao no proprio elemento: o 1o toque arma, o 2o (depois da janela) executa.
  // O armado vale para UMA conta, UMA parte e UM valor: trocou qualquer um, desarma.
  const [armed, setArmed] = useState<Armed | null>(null);
  const [voidArmed, setVoidArmed] = useState<{ billId: string; at: number } | null>(null);
  // A recusa do servidor, dita na linha da conta (nunca no aviso do topo).
  const [notice, setNotice] = useState<{ billId: string; text: string } | null>(null);
  // Abriu a confirmacao: o foco vai para o "Voltar" (o lado seguro; o Esc mora no
  // grupo). Desfez: volta ao botao que a abriu.
  const backRef = useRef<HTMLButtonElement | null>(null);
  const voidButtons = useRef(new Map<string, HTMLButtonElement>());
  const confirming = voidArmed?.billId ?? null;
  useEffect(() => {
    if (confirming) backRef.current?.focus();
  }, [confirming]);

  function cancelVoid(billId: string) {
    setVoidArmed(null);
    // O botao volta a valer no proximo render; o foco vai depois dele.
    window.setTimeout(() => voidButtons.current.get(billId)?.focus(), 0);
  }

  async function expand(billId: string) {
    if (busy || loading || !canReceive) return;
    setArmed(null);
    if (expanded === billId) {
      setExpanded(null);
      return;
    }
    setExpanded(billId);
    setVoidArmed(null);
    setNotice(null);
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
                {canVoid && (
                  // Fica no lugar (desligado) enquanto confirma: nada desliza para
                  // baixo do 2o clique de um duplo clique.
                  <button
                    type="button"
                    className="cash-pending-void"
                    ref={(node) => {
                      if (node) voidButtons.current.set(bill.id, node);
                      else voidButtons.current.delete(bill.id);
                    }}
                    disabled={busy || voidArmed?.billId === bill.id}
                    aria-expanded={voidArmed?.billId === bill.id}
                    onClick={() => {
                      setExpanded(null);
                      setArmed(null);
                      setNotice(null);
                      setVoidArmed({ billId: bill.id, at: Date.now() });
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

              {canVoid && voidArmed?.billId === bill.id && (
                <div
                  className="cash-pending-confirm"
                  role="group"
                  aria-label={t("cash.pending.voidBill")}
                  onKeyDown={(event) => {
                    // Esc desfaz como o "Voltar": sem efeito nenhum.
                    if (event.key !== "Escape") return;
                    event.stopPropagation();
                    cancelVoid(bill.id);
                  }}
                >
                  <p>{t("cash.pending.voidConfirm", { amount: formatCashMoney(bill.remainingCents) })}</p>
                  <button
                    type="button"
                    className="cash-pending-confirm-go"
                    disabled={busy}
                    onClick={async (event) => {
                      // A unica barreira antes de perdoar a conta: nunca o 2o clique
                      // de um duplo clique vindo do botao que abriu a confirmacao.
                      if (!voidArmed || confirmTooSoon(event, voidArmed.at)) return;
                      setVoidArmed(null);
                      const refusal = await onVoidBill(bill.id);
                      if (refusal) setNotice({ billId: bill.id, text: refusal });
                    }}
                  >
                    {busy ? <Loader2 size={14} className="ndl-spin" /> : null}
                    {t("cash.pending.voidConfirmAction")}
                  </button>
                  <button
                    type="button"
                    className="cash-pending-confirm-back"
                    ref={backRef}
                    disabled={busy}
                    onClick={() => cancelVoid(bill.id)}
                  >
                    {t("cash.pending.voidBack")}
                  </button>
                </div>
              )}

              {notice?.billId === bill.id && (
                <p className="cash-pending-notice" role="alert">{notice.text}</p>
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
                        onChange={(event) => {
                          setArmed(null);
                          setTargetId(event.target.value);
                        }}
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
                      const key = targetKey(target);
                      const isArmed = cancelled && armed !== null && armed.billId === bill.id &&
                        armed.target === key && armed.method === method;
                      return (
                        <button
                          key={method}
                          type="button"
                          className={isArmed ? "cash-pending-armed" : undefined}
                          aria-pressed={cancelled ? isArmed : undefined}
                          disabled={busy || !canReceive}
                          onBlur={isArmed ? () => setArmed(null) : undefined}
                          onClick={async (event) => {
                            if (cancelled && !isArmed) {
                              setNotice(null);
                              setArmed({ billId: bill.id, target: key, method, at: Date.now() });
                              return;
                            }
                            if (isArmed && armed && confirmTooSoon(event, armed.at)) return;
                            setArmed(null);
                            setNotice(null);
                            const outcome = await onSettle(bill.id, method, target, cancelled);
                            if (outcome === true) setExpanded(null);
                            else if (typeof outcome === "string") setNotice({ billId: bill.id, text: outcome });
                          }}
                        >
                          {busy ? (
                            <Loader2 size={13} className="ndl-spin" />
                          ) : null}
                          {isArmed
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
