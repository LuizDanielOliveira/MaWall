import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { OrderStatus } from "../../lib/api";
import { openSessionOf, useWaiterTables } from "../waiter-data";

const ACTIVE: OrderStatus[] = [
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
];

const ORDER_STATUS_LABEL: Partial<Record<OrderStatus, string>> = {
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  PARTIALLY_READY: "Parcial",
  READY: "Pronto",
};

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
        if (!ACTIVE.includes(order.status)) continue;
        out.push({
          tableId: table.id,
          code: table.code,
          orderId: order.id,
          status: order.status,
          items: (order.items ?? []).reduce((s, i) => s + i.quantity, 0),
        });
      }
    }
    // "Pronto" primeiro (precisa entregar), depois o resto.
    return out.sort(
      (a, b) =>
        (b.status === "READY" ? 1 : 0) - (a.status === "READY" ? 1 : 0),
    );
  }, [tables]);

  return (
    <div className="wt-page">
      <h1 className="wt-title">Pedidos em andamento</h1>

      {isLoading && <div className="wt-empty">Carregando...</div>}
      {!isLoading && rows.length === 0 && (
        <div className="wt-empty">Nenhum pedido em andamento.</div>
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
            <span
              className={`wt-badge ${
                r.status === "READY" ? "wt-st-available" : "wt-st-production"
              }`}
            >
              {ORDER_STATUS_LABEL[r.status] ?? r.status}
            </span>
            <ChevronRight size={18} className="wt-listrow-chev" />
          </button>
        ))}
      </div>
    </div>
  );
}
