import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type PaymentMethod } from "../../lib/api";
import { paymentMethodLabel } from "../../ui/status";
import { money, openSessionOf, useWaiterTables } from "../waiter-data";

// Métodos que o garçom pode registrar (sem cortesia/pendente).
const METHODS: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
];

export function WaiterCheckout() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const queryClient = useQueryClient();

  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((t) => t.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const bill = session?.bill ?? null; // de /tables (atualizado por realtime)

  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [error, setError] = useState<string | null>(null);

  const remaining = (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0);

  const pay = useMutation({
    mutationFn: () =>
      api.registerBillPayment(token ?? "", bill!.id, {
        method,
        amountCents: remaining,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tables"] });
      void queryClient.invalidateQueries({ queryKey: ["bills"] });
      void queryClient.invalidateQueries({ queryKey: ["table-session-detail"] });
      navigate(`/tables/${tableId}`);
    },
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível registrar.",
      ),
  });

  return (
    <div className="wt-page">
      <div className="wt-backbar">
        <button className="wt-iconbtn" onClick={() => navigate(`/tables/${tableId}`)}>
          <ArrowLeft size={20} />
        </button>
        <strong>Mesa {table?.code} · Pagamento</strong>
      </div>

      <div className="wt-amount-block">
        <span>Falta receber</span>
        <strong>{money(remaining > 0 ? remaining : 0)}</strong>
      </div>

      <div className="wt-pay-methods">
        {METHODS.map((m) => (
          <button
            key={m}
            type="button"
            className={`wt-pay-method ${method === m ? "is-active" : ""}`}
            onClick={() => setMethod(m)}
          >
            {paymentMethodLabel[m]}
          </button>
        ))}
      </div>

      {error && <div className="wt-toast-error">{error}</div>}

      <div className="wt-actions wt-actions-fixed">
        <button
          type="button"
          className="wt-btn wt-btn-primary"
          disabled={remaining <= 0 || pay.isPending || !bill}
          onClick={() => pay.mutate()}
        >
          {pay.isPending
            ? "Registrando..."
            : `Registrar ${money(remaining > 0 ? remaining : 0)}`}
        </button>
      </div>
    </div>
  );
}
