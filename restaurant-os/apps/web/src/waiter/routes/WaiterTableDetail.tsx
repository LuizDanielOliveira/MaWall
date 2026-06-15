import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError } from "../../lib/api";
import {
  elapsedLabel,
  money,
  openSessionOf,
  tableStatusInfo,
  useWaiterTables,
} from "../waiter-data";

export function WaiterTableDetail() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { data: tables } = useWaiterTables();
  const table = (tables ?? []).find((t) => t.id === tableId);
  const session = table ? openSessionOf(table) : null;
  const bill = session?.bill ?? null; // vem de /tables (atualizado por realtime)
  const [partySize, setPartySize] = useState(2);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
    void queryClient.invalidateQueries({ queryKey: ["table-session-detail"] });
  };

  const openSession = useMutation({
    mutationFn: () =>
      api.openTableSession(token ?? "", { tableId: tableId as string, partySize }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? err.message : "Não foi possível abrir."),
  });

  const requestBill = useMutation({
    mutationFn: () => api.requestBill(token ?? "", bill!.id, {}),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível solicitar a conta.",
      ),
  });

  if (!table) {
    return (
      <div className="wt-page">
        <BackBar title="Mesa" onBack={() => navigate("/tables")} />
        <div className="wt-empty">Mesa não encontrada.</div>
      </div>
    );
  }

  const info = tableStatusInfo(table.status);
  const total = bill?.totalCents ?? 0;
  const remaining = (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0);
  const ordersCount = session?.orders?.length ?? 0;

  return (
    <div className="wt-page">
      <BackBar
        title={`Mesa ${table.code}`}
        badge={<span className={`wt-badge wt-st-${info.tone}`}>{info.label}</span>}
        onBack={() => navigate("/tables")}
      />

      {error && <div className="wt-toast-error">{error}</div>}

      {/* Mesa disponível */}
      {table.status === "AVAILABLE" && (
        <div className="wt-detail">
          <div className="wt-stepper-row">
            <span>Pessoas</span>
            <div className="wt-stepper">
              <button
                type="button"
                onClick={() => setPartySize((n) => Math.max(1, n - 1))}
                aria-label="Menos"
              >
                <Minus size={18} />
              </button>
              <strong>{partySize}</strong>
              <button
                type="button"
                onClick={() => setPartySize((n) => Math.min(table.capacity || 20, n + 1))}
                aria-label="Mais"
              >
                <Plus size={18} />
              </button>
            </div>
          </div>
          <p className="wt-hint">Capacidade da mesa: {table.capacity} lugares.</p>
          <div className="wt-actions">
            <button
              type="button"
              className="wt-btn wt-btn-primary"
              disabled={openSession.isPending}
              onClick={() => openSession.mutate()}
            >
              {openSession.isPending ? "Abrindo..." : "Abrir atendimento"}
            </button>
          </div>
        </div>
      )}

      {/* Aguardando pagamento */}
      {table.status === "WAITING_PAYMENT" && (
        <div className="wt-detail">
          <div className="wt-amount-block">
            <span>Falta receber</span>
            <strong>{money(remaining > 0 ? remaining : total)}</strong>
          </div>
          <SummaryRows session={session} total={total} ordersCount={ordersCount} />
          <div className="wt-actions">
            <button
              type="button"
              className="wt-btn wt-btn-primary"
              onClick={() => navigate(`/tables/${table.id}/checkout`)}
            >
              Registrar pagamento
            </button>
          </div>
        </div>
      )}

      {/* Ocupada / em produção / chamando */}
      {table.status !== "AVAILABLE" &&
        table.status !== "WAITING_PAYMENT" &&
        table.status !== "BLOCKED" && (
          <div className="wt-detail">
            <SummaryRows session={session} total={total} ordersCount={ordersCount} />
            <div className="wt-actions">
              <button
                type="button"
                className="wt-btn wt-btn-primary"
                onClick={() => navigate(`/tables/${table.id}/order`)}
              >
                Novo pedido
              </button>
              <button
                type="button"
                className="wt-btn wt-btn-secondary"
                disabled={!bill || total <= 0 || requestBill.isPending}
                onClick={() => requestBill.mutate()}
              >
                {requestBill.isPending ? "Solicitando..." : "Solicitar conta"}
              </button>
            </div>
          </div>
        )}

      {table.status === "BLOCKED" && (
        <div className="wt-empty">Mesa bloqueada.</div>
      )}
    </div>
  );
}

function SummaryRows({
  session,
  total,
  ordersCount,
}: {
  session: ReturnType<typeof openSessionOf>;
  total: number;
  ordersCount: number;
}) {
  return (
    <div className="wt-summary">
      <div>
        <span>Pessoas</span>
        <strong>{session?.partySize ?? "—"}</strong>
      </div>
      <div>
        <span>Tempo</span>
        <strong>{elapsedLabel(session?.openedAt)}</strong>
      </div>
      <div>
        <span>Pedidos</span>
        <strong>{ordersCount}</strong>
      </div>
      <div>
        <span>Total</span>
        <strong>{money(total)}</strong>
      </div>
    </div>
  );
}

function BackBar({
  title,
  badge,
  onBack,
}: {
  title: string;
  badge?: React.ReactNode;
  onBack: () => void;
}) {
  return (
    <div className="wt-backbar">
      <button type="button" className="wt-iconbtn" onClick={onBack} aria-label="Voltar">
        <ArrowLeft size={20} />
      </button>
      <strong>{title}</strong>
      {badge}
    </div>
  );
}
