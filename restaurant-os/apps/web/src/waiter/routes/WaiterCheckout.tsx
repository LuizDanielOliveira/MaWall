import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Banknote, CreditCard, ReceiptText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type Bill, type PaymentMethod } from "../../lib/api";
import { parseMoneyToCents } from "../../ui/formatters";
import { paymentMethodLabel } from "../../ui/status";
import {
  billRemainingCents,
  money,
  openSessionOf,
  useBillBySession,
  useSessionDetail,
  useWaiterTables,
} from "../waiter-data";

const METHODS: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
];

function amountToInput(cents: number) {
  return (Math.max(0, cents) / 100).toFixed(2).replace(".", ",");
}

export function WaiterCheckout() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const queryClient = useQueryClient();

  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((t) => t.id === tableId);
  const tableSession = table ? openSessionOf(table) : null;
  const { data: detail } = useSessionDetail(tableSession?.id);
  const { data: sessionBill } = useBillBySession(tableSession?.id);
  const session = detail ?? tableSession;
  const bill = (sessionBill ?? detail?.bill ?? tableSession?.bill ?? null) as Bill | null;

  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const remaining = billRemainingCents(bill);
  const amountCents = parseMoneyToCents(amountText);
  const changeCents = method === "CASH" ? Math.max(0, amountCents - remaining) : 0;
  const quickAmounts = useMemo(
    () => method === "CASH"
      ? [
          { label: "Exato", value: remaining },
          { label: "Próx. R$ 10", value: Math.ceil(remaining / 1000) * 1000 },
          { label: "Próx. R$ 50", value: Math.ceil(remaining / 5000) * 5000 },
        ]
      : [
          { label: "Restante", value: remaining },
          { label: "50%", value: Math.ceil(remaining / 2) },
          { label: "25%", value: Math.ceil(remaining / 4) },
        ],
    [remaining, method],
  );

  useEffect(() => {
    if (bill?.id) {
      setAmountText(amountToInput(remaining));
    }
  }, [bill?.id, remaining]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["table-session-detail", session?.id] }),
      queryClient.invalidateQueries({ queryKey: ["bill", "session", session?.id] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
    ]);

  const pay = useMutation({
    mutationFn: async () => {
      if (!bill) throw new Error("Conta não encontrada.");
      if (amountCents <= 0) throw new Error("Informe um valor para receber.");
      if (amountCents > remaining && method !== "CASH") throw new Error("Valor acima do restante só é permitido em dinheiro para cálculo de troco.");

      if (bill.status !== "PAYMENT_REQUESTED" && bill.status !== "PARTIALLY_PAID") {
        throw new Error("Feche a conta antes de registrar pagamento.");
      }

      const payment = {
        method,
        amountCents,
        note: note.trim() || undefined,
      };
      const registration = await api.registerBillPayment(
        token ?? "",
        bill.id,
        payment,
      );
      return {
        updated: registration.bill,
        idempotencyKey: registration.idempotencyKey,
        payment,
      };
    },
    onSuccess: async ({ updated, payment, idempotencyKey }) => {
      setError(null);
      await refresh();
      const nextRemaining = billRemainingCents(updated);
      setAmountText(nextRemaining > 0 ? amountToInput(nextRemaining) : "0,00");
      await api.confirmBillPaymentIntent(updated.id, payment, idempotencyKey);
      if (nextRemaining <= 0) {
        navigate(`/tables/${tableId}`);
      }
    },
    onError: (err) =>
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Não foi possível registrar.",
      ),
  });

  return (
    <div className="wt-page wt-checkout-page">
      <div className="wt-backbar">
        <button className="wt-iconbtn" onClick={() => navigate(`/tables/${tableId}`)}>
          <ArrowLeft size={20} />
        </button>
        <strong>Mesa {table?.code} · Pagamento</strong>
      </div>

      <section className="wt-hero wt-hero-payment">
        <span>Falta receber</span>
        <strong>{money(remaining)}</strong>
        <small>
          Total {money(bill?.totalCents ?? 0)} · Pago {money(bill?.paidCents ?? 0)}{changeCents > 0 ? ` · Troco ${money(changeCents)}` : ""}
        </small>
      </section>

      <section className="wt-panel">
        <div className="wt-section-title">
          <ReceiptText size={18} />
          <strong>Valor do pagamento</strong>
        </div>
        <div className="wt-money-input">
          <span>R$</span>
          <input
            inputMode="decimal"
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
            placeholder="0,00"
          />
        </div>
        {method === "CASH" && <div className="wt-change-preview"><span>Valor que baixa a conta <strong>{money(Math.min(amountCents, remaining))}</strong></span><span>Troco ao cliente <strong>{money(changeCents)}</strong></span></div>}
        <div className="wt-quick-grid">
          {quickAmounts.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={item.value <= 0}
              onClick={() => setAmountText(amountToInput(item.value))}
            >
              <strong>{item.label}</strong>
              <span>{money(item.value)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="wt-panel">
        <div className="wt-section-title">
          <CreditCard size={18} />
          <strong>Forma de pagamento</strong>
        </div>
        <div className="wt-pay-methods">
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              className={`wt-pay-method ${method === m ? "is-active" : ""}`}
              onClick={() => setMethod(m)}
            >
              {m === "CASH" ? <Banknote size={18} /> : <CreditCard size={18} />}
              <span>{paymentMethodLabel[m]}</span>
            </button>
          ))}
        </div>
      </section>

      <label className="wt-note-field">
        <span>Observação</span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Ex.: recebeu no Pix da maquininha 2"
          rows={3}
        />
      </label>

      {error && <div className="wt-toast-error">{error}</div>}

      <div className="wt-actions wt-actions-fixed">
        <button
          type="button"
          className="wt-btn wt-btn-primary"
          disabled={
            remaining <= 0 ||
            amountCents <= 0 ||
            pay.isPending ||
            !bill ||
            (method !== "CASH" && amountCents > remaining) ||
            (bill.status !== "PAYMENT_REQUESTED" && bill.status !== "PARTIALLY_PAID")
          }
          onClick={() => pay.mutate()}
        >
          {pay.isPending ? "Registrando..." : `Registrar ${money(amountCents)}`}
        </button>
      </div>
    </div>
  );
}
