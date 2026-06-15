import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { OrderStatus } from "../../lib/api";
import { openSessionOf, useWaiterTables } from "../waiter-data";

// Pedidos "feitos" (exclui rascunho e cancelado).
const PLACED: OrderStatus[] = [
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
  "DELIVERED",
];

const ORDER_STATUS_LABEL: Partial<Record<OrderStatus, string>> = {
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  PARTIALLY_READY: "Parcial",
  READY: "Pronto",
  DELIVERED: "Entregue",
};

// Ordem de prioridade: o que precisa de ação aparece primeiro.
const PRIORITY: Record<string, number> = {
  READY: 0,
  PARTIALLY_READY: 1,
  IN_PREPARATION: 2,
  SENT: 3,
  DELIVERED: 4,
};

function badgeTone(status: OrderStatus): string {
  if (status === "READY") return "wt-st-available";
  if (status === "DELIVERED") return "wt-st-occupied";
  return "wt-st-production";
}

export function WaiterOrders() {
  const navigate = useNavigate();
  const { data: tables, isLoading } = useWaiterTables();

  const rows = useMemo(() => {
    const out: {
      tableId: string;
      code: string;
      orderId: string;
      status: OrderStatus;
      items: number;
    }[] = [];
    for (const table of tables ?? []) {
      const session = openSessionOf(table);
      for (const order of session?.orders ?? []) {
        if (!PLACED.includes(order.status)) continue;
        const items = order.items ?? [];
        out.push({
          tableId: table.id,
          code: table.code,
          orderId: order.id,
          status: order.status,
          items: items.reduce((s, i) => s + i.quantity, 0),
        });
      }
    }
    return out.sort(
      (a, b) =>
        (PRIORITY[a.status] ?? 9) - (PRIORITY[b.status] ?? 9) ||
        a.code.localeCompare(b.code, "pt-BR", { numeric: true }),
    );
  }, [tables]);

  return (
    <div className="wt-page">
      <h1 className="wt-title">Pedidos</h1>

      {isLoading && <div className="wt-empty">Carregando...</div>}
      {!isLoading && rows.length === 0 && (
        <div className="wt-empty">Nenhum pedido nas mesas abertas.</div>
      )}

      <div className="wt-list">
        {rows.map((r) => (
          <button
            key={r.orderId}
            type="button"
            className="wt-listrow"
            onClick={() => navigate(`/tables/${r.tableId}`)}
          >
            <div className="wt-listrow-main">
              <strong>Mesa {r.code}</strong>
              <span>
                {r.items} {r.items === 1 ? "item" : "itens"}
              </span>
            </div>
            <span className={`wt-badge ${badgeTone(r.status)}`}>
              {ORDER_STATUS_LABEL[r.status] ?? r.status}
            </span>
            <ChevronRight size={18} className="wt-listrow-chev" />
          </button>
        ))}
      </div>
    </div>
  );
}
