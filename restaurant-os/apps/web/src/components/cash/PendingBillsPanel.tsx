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
/**
 * O chip armado tem PRAZO. Sem foco no toque (iOS) o blur nao dispara e o chip
 * ficaria armado para sempre: depois, um toque so confirmaria dinheiro.
 */
const ARM_TTL_MS = 8000;
/**
 * HORA DE EVENTO contra HORA DE EVENTO. Em maquina lenta, entre o handler que
 * arma e o que confirma cabe um re-render de centenas de ms: dois toques a
 * 100 ms podem ser TRATADOS a mais de 400 ms um do outro. Por isso a janela
 * compara o `timeStamp` do gesto que armou com o do gesto que confirma, nunca a
 * hora do handler. Sem limite inferior: um evento mais antigo que o armar,
 * tratado depois, e o 2o toque enfileirado — engole.
 *
 * E A PAREDE TAMBEM. Um carimbo anomalo so no gesto que confirma (0 vira
 * `Date.now()`, regua de epoca contra uma de alta resolucao) daria diferenca
 * enorme e positiva. Confirma so quando AS DUAS valem: carimbos com diferenca
 * finita, de pelo menos 400 ms e nao absurda (no maximo `maxGap`, o prazo do
 * chip, quando ha) E o relogio de parede tambem passou dos 400 ms desde o armar
 * (`armedAt`). O pior
 * caso de carimbo estranho recai na hora do handler (o comportamento antigo).
 */
function confirmTooSoon(
  event: { detail: number; timeStamp: number },
  armed: { stamp: number; at: number },
  maxGap: number = Number.POSITIVE_INFINITY,
) {
  if (event.detail >= 2) return true;
  const gap = event.timeStamp - armed.stamp;
  if (!Number.isFinite(gap) || gap < CONFIRM_WINDOW_MS || gap > maxGap) return true;
  return Date.now() - armed.at < CONFIRM_WINDOW_MS;
}

/** A parte da divisao (ou o consumo fora dela) e o valor que o chip armado vale. */
function targetKey(target: BillPaymentTarget) {
  return `${target.billSplitId ?? ""}:${target.amountCents}`;
}

/** `at`: relogio de parede (so para o prazo de 8 s); `stamp`: o `timeStamp` do gesto que armou. */
type Armed = { billId: string; target: string; method: PaymentMethod; at: number; stamp: number };

/**
 * A assinatura da conta: o aviso de recusa so vale enquanto ela for a mesma.
 * Pagou, mudou o total, o restante, o estado ou a entrega: a frase envelheceu.
 */
function billSignature(bill: PendingBill) {
  return [bill.status, bill.totalCents, bill.paidCents, bill.remainingCents, bill.deliveryCancelled === true].join(":");
}

/** Entrega cancelada, sem pagamento e com restante: pode fechar sem receber. */
function canVoidBill(bill: PendingBill, canClose: boolean) {
  return bill.deliveryCancelled === true && canClose && bill.paidCents <= 0 && bill.remainingCents > 0;
}

/** Onde o foco pousa depois de um gesto que desmonta o botao dele. */
type FocusPlan = { billId: string; index: number; refused: boolean; origin: HTMLElement | null };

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
  // A confirmacao do "Fechar sem receber" guarda o VALOR que mostrou: mudou o
  // restante ou o pago (ou a conta deixou de poder), ela fecha.
  const [voidArmed, setVoidArmed] = useState<
    { billId: string; stamp: number; at: number; remainingCents: number; paidCents: number } | null
  >(null);
  // O "Confirmar" em andamento: o grupo fica montado e ocupado ate a resposta.
  const [voidBusy, setVoidBusy] = useState<string | null>(null);
  // A recusa do servidor, dita na linha da conta (nunca no aviso do topo). A
  // assinatura (`sig`) e a da conta DEPOIS da recarga: `null` ate o painel
  // sair do ocupado; dai em diante a frase so aparece com a conta igual.
  const [notice, setNotice] = useState<{ billId: string; text: string; sig: string | null } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLElement | null>(null);
  const focusAfter = useRef<FocusPlan | null>(null);
  // Abriu a confirmacao: o foco vai para o "Voltar" (o lado seguro; o Esc mora no
  // grupo). Desfez: volta ao botao que a abriu.
  const backRef = useRef<HTMLButtonElement | null>(null);
  const voidButtons = useRef(new Map<string, HTMLButtonElement>());
  const confirming = voidArmed?.billId ?? null;
  useEffect(() => {
    if (confirming) backRef.current?.focus();
  }, [confirming]);

  // O Esc que desfaz a confirmacao vale com o foco em QUALQUER lugar enquanto
  // ela esta aberta (ouvinte so enquanto aberta). Nunca no meio da resposta, e
  // nunca roubando o Esc de um dialogo que esteja por cima.
  const voidingNow = voidBusy !== null;
  useEffect(() => {
    if (!confirming || voidingNow) return;
    const billId = confirming;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const section = sectionRef.current;
      const raw = event.target as Element | null;
      const target = raw && typeof raw.closest === "function" ? raw : null;
      const inside = Boolean(target && section?.contains(target));
      if (!inside && target) {
        // O Esc e de OUTRO: um dialogo ou popover aberto (o sino de alertas e
        // `role="dialog"` sem `aria-modal`) ou um campo de outra parte do Caixa.
        if (target.closest('dialog, [role="dialog"], [role="alertdialog"], [popover]')) return;
        if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      }
      const modal = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]');
      if (modal && section && !modal.contains(section)) return;
      // O mesmo que `cancelVoid` (inline: o efeito so depende de refs e setters).
      setVoidArmed(null);
      // O foco so volta ao botao que abriu se ele estava no body/main ou na secao.
      const active = document.activeElement;
      const neutral = !active || active === document.body || active.tagName === "MAIN" || Boolean(section?.contains(active));
      if (neutral) window.setTimeout(() => voidButtons.current.get(billId)?.focus(), 0);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirming, voidingNow]);

  // O prazo do chip armado (o toque depois dele so arma de novo).
  useEffect(() => {
    if (!armed) return;
    const left = Math.max(0, ARM_TTL_MS - (Date.now() - armed.at));
    const timer = window.setTimeout(() => setArmed(null), left);
    return () => window.clearTimeout(timer);
  }, [armed]);

  // A conta mudou (restante, pago) ou deixou de poder fechar sem receber: a
  // confirmacao fecha e nao volta armada com o relogio velho.
  useEffect(() => {
    if (!voidArmed || voidBusy) return;
    const current = bills.find((bill) => bill.id === voidArmed.billId);
    if (!current || !canVoidBill(current, canClose) || current.remainingCents !== voidArmed.remainingCents ||
      current.paidCents !== voidArmed.paidCents) setVoidArmed(null);
  }, [bills, canClose, voidArmed, voidBusy]);

  // Depois da recarga (o painel saiu do ocupado): o aviso ganha a assinatura da
  // conta como ela ficou, e o foco pousa num lugar previsivel.
  useEffect(() => {
    if (busy || !notice || notice.sig !== null) return;
    const current = bills.find((bill) => bill.id === notice.billId);
    setNotice(current ? { ...notice, sig: billSignature(current) } : null);
  }, [busy, notice, bills]);
  // O foco: roda depois de todo render (le o DOM ja recarregado), sem estado.
  useEffect(() => {
    if (busy) return;
    const plan = focusAfter.current;
    if (!plan) return;
    focusAfter.current = null;
    // Nunca roubar o foco: se, enquanto a resposta vinha, a pessoa foi para
    // outro lugar (um campo, um dialogo do Caixa), ele fica onde ela pos.
    const active = document.activeElement;
    if (active && active !== document.body && !sectionRef.current?.contains(active)) return;
    // Recusa: volta ao botao que originou (o leitor ja ouve o role=alert).
    if (plan.refused && plan.origin?.isConnected && !(plan.origin as HTMLButtonElement).disabled) {
      plan.origin.focus();
      return;
    }
    // Concluido: a acao principal da linha (se ela ficou), senao a da proxima;
    // sem proxima, o titulo da secao.
    const rows = [...(sectionRef.current?.querySelectorAll<HTMLElement>("[data-bill-id]") ?? [])];
    const row = rows.find((node) => node.dataset.billId === plan.billId) ?? rows[plan.index] ?? null;
    const action = row?.querySelector<HTMLButtonElement>(".cash-pending-actions button:not(:disabled)");
    (action ?? titleRef.current)?.focus();
  });

  function planFocus(billId: string, refused: boolean, origin: HTMLElement | null) {
    focusAfter.current = { billId, index: bills.findIndex((bill) => bill.id === billId), refused, origin };
  }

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
    <section
      className="cash-pending"
      aria-labelledby="cash-pending-title"
      ref={sectionRef}
      onKeyDownCapture={(event) => {
        // Tecla segurada nao e ato: a auto-repeticao de Enter/Espaco sobre um
        // botao confirmaria dinheiro passada a janela, sem 2o gesto deliberado.
        if (!event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
        if ((event.target as HTMLElement).tagName === "BUTTON") event.preventDefault();
      }}
    >
      <header className="cash-pending-head">
        <ShieldAlert size={18} />
        <div>
          <strong id="cash-pending-title" ref={titleRef} tabIndex={-1}>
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
          const canVoid = canVoidBill(bill, canClose);
          const confirmOpen = canVoid && voidArmed?.billId === bill.id &&
            voidArmed.remainingCents === bill.remainingCents && voidArmed.paidCents === bill.paidCents;
          const voiding = voidBusy === bill.id;
          const armedHere = cancelled && armed !== null && armed.billId === bill.id &&
            Date.now() - armed.at < ARM_TTL_MS;
          return (
            <li key={bill.id} className="cash-pending-row" data-bill-id={bill.id}>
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
                    // Confirmacao aberta: `aria-disabled`, NAO `disabled`. Botao desligado
                    // de verdade joga o foco para fora no mousedown do 2o clique (e o Esc
                    // morria); assim ele recebe o evento, segura o foco e ignora o clique.
                    disabled={busy}
                    aria-disabled={confirmOpen || undefined}
                    aria-expanded={confirmOpen}
                    onPointerDown={confirmOpen ? (event) => event.preventDefault() : undefined}
                    onMouseDown={confirmOpen ? (event) => event.preventDefault() : undefined}
                    onClick={(event) => {
                      if (confirmOpen) return;
                      setExpanded(null);
                      setArmed(null);
                      setNotice(null);
                      setVoidArmed({ billId: bill.id, stamp: event.timeStamp, at: Date.now(), remainingCents: bill.remainingCents,
                        paidCents: bill.paidCents });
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

              {confirmOpen && voidArmed && (
                <div
                  className="cash-pending-confirm"
                  role="group"
                  aria-label={t("cash.pending.voidBill")}
                  aria-busy={voiding}
                >
                  <p>{t("cash.pending.voidConfirm", { amount: formatCashMoney(voidArmed.remainingCents) })}</p>
                  <button
                    type="button"
                    className="cash-pending-confirm-go"
                    disabled={busy || voiding}
                    onClick={async (event) => {
                      // A unica barreira antes de perdoar a conta: nunca o 2o clique
                      // de um duplo clique vindo do botao que abriu a confirmacao.
                      if (confirmTooSoon(event, voidArmed)) return;
                      // O grupo fica montado e ocupado (spinner aqui) ate a resposta.
                      setVoidBusy(bill.id);
                      const refusal = await onVoidBill(bill.id);
                      setVoidBusy(null);
                      setVoidArmed(null);
                      if (refusal) setNotice({ billId: bill.id, text: refusal, sig: null });
                      planFocus(bill.id, Boolean(refusal), voidButtons.current.get(bill.id) ?? null);
                    }}
                  >
                    {voiding ? <Loader2 size={14} className="ndl-spin" /> : null}
                    {t("cash.pending.voidConfirmAction")}
                  </button>
                  <button
                    type="button"
                    className="cash-pending-confirm-back"
                    ref={backRef}
                    disabled={busy || voiding}
                    onClick={() => cancelVoid(bill.id)}
                  >
                    {t("cash.pending.voidBack")}
                  </button>
                </div>
              )}

              {notice?.billId === bill.id && (notice.sig === null || notice.sig === billSignature(bill)) && (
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
                      const isArmed = armedHere && armed !== null && armed.target === key && armed.method === method;
                      const label = paymentMethodLabel(t, method);
                      return (
                        <button
                          key={method}
                          type="button"
                          className={isArmed ? "cash-pending-armed" : undefined}
                          aria-pressed={cancelled ? isArmed : undefined}
                          // O rotulo NAO muda ao armar (nada se desloca); o leitor
                          // ouve o que o 2o toque faz.
                          aria-label={isArmed ? t("cash.pending.confirmMethod", { method: label }) : undefined}
                          disabled={busy || !canReceive}
                          onBlur={isArmed ? () => setArmed(null) : undefined}
                          onClick={async (event) => {
                            // O prazo e conferido NA HORA do toque (o render pode ser velho).
                            const live = isArmed && armed !== null && Date.now() - armed.at < ARM_TTL_MS;
                            if (cancelled && !live) {
                              setNotice(null);
                              setArmed({ billId: bill.id, target: key, method, at: Date.now(), stamp: event.timeStamp });
                              return;
                            }
                            if (live && armed && confirmTooSoon(event, armed, ARM_TTL_MS)) return;
                            const origin = event.currentTarget;
                            setArmed(null);
                            setNotice(null);
                            const outcome = await onSettle(bill.id, method, target, cancelled);
                            if (outcome === true) setExpanded(null);
                            else if (typeof outcome === "string") setNotice({ billId: bill.id, text: outcome, sig: null });
                            if (outcome !== false) planFocus(bill.id, typeof outcome === "string", origin);
                          }}
                        >
                          {busy ? (
                            <Loader2 size={13} className="ndl-spin" />
                          ) : null}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {/* O que o 2o toque faz, no lugar da dica (2 linhas reservadas: nada desce). */}
                  {armedHere && armed && armed.target === targetKey(target) ? (
                    <small data-armed="true">
                      {t("cash.pending.armedHint", {
                        method: paymentMethodLabel(t, armed.method),
                        amount: formatCashMoney(target.amountCents),
                      })}
                    </small>
                  ) : (
                    <small>{t(cancelled ? "cash.pending.cancelledHint" : "cash.pending.methodHint")}</small>
                  )}
                  {/* So a instrucao do chip armado e falada (ao armar); desarmou, esvazia.
                      A dica parada nao e anunciada de novo. */}
                  <span className="sr-only" data-armed-live="true" aria-live="polite">
                    {armedHere && armed && armed.target === targetKey(target)
                      ? t("cash.pending.armedHint", {
                        method: paymentMethodLabel(t, armed.method),
                        amount: formatCashMoney(target.amountCents),
                      })
                      : ""}
                  </span>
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
