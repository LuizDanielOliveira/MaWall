import {
  ChefHat,
  CircleDollarSign,
  CreditCard,
  MapPin,
  Wine,
  X,
} from "lucide-react";
import { useState } from "react";
import type { Order } from "../../lib/api";
import { OrderItemsList } from "./OrderItemsList";
import { OrderStatusPill } from "./OrderStatusPill";
import { OrderTimeline } from "./OrderTimeline";
import {
  formatOrderMoney,
  formatOrderTime,
  getOrderTableLabel,
  getOrderTotalCents,
  orderChannelLabel,
  shortOrderId,
} from "./orders.utils";

export function OrderDetailPanel({
  order,
  loading,
  canCancel,
  cancelling,
  onCancel,
  onOpenTable,
  onGoToKitchen,
  onGoToBar,
  onGoToBilling,
  onClose,
}: {
  order: Order | null;
  loading: boolean;
  canCancel: boolean;
  cancelling: boolean;
  onCancel: (reason: string) => Promise<boolean>;
  onOpenTable: (tableId: string) => void;
  onGoToKitchen: () => void;
  onGoToBar: () => void;
  onGoToBilling: () => void;
  onClose: () => void;
}) {
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState("");

  if (loading) {
    return <aside className="order-detail-panel">Carregando detalhe...</aside>;
  }

  if (!order) {
    return (
      <aside className="order-detail-panel is-empty">
        <strong>Selecione um pedido</strong>
        <span>Os itens, produção e histórico aparecerão aqui.</span>
      </aside>
    );
  }

  const table = order.session?.table;
  const bill = order.bill ?? order.session?.bill;
  const hasKitchen = (order.kitchenTickets ?? []).some(
    (ticket) => ticket.kitchenStation?.type !== "BAR",
  );
  const hasBar = (order.kitchenTickets ?? []).some(
    (ticket) => ticket.kitchenStation?.type === "BAR",
  );

  async function confirmCancellation() {
    if (reason.trim().length < 3) return;
    const cancelled = await onCancel(reason.trim());
    if (!cancelled) return;
    setShowCancel(false);
    setReason("");
  }

  return (
    <aside className="order-detail-panel">
      <header className="order-detail-header">
        <div>
          <span>{order.code ?? `Pedido #${shortOrderId(order.id)}`}</span>
          <h3>{getOrderTableLabel(order)}</h3>
        </div>
        <button onClick={onClose} aria-label="Fechar detalhe">
          <X size={18} />
        </button>
      </header>

      <div className="order-detail-status">
        <OrderStatusPill status={order.status} />
        <span>Criado às {formatOrderTime(order.createdAt)}</span>
        {order.sentAt && (
          <span>Enviado às {formatOrderTime(order.sentAt)}</span>
        )}
      </div>

      <div className="order-detail-summary">
        <div>
          <span>Canal</span>
          <strong>{orderChannelLabel[order.channel]}</strong>
        </div>
        <div>
          <span>Itens</span>
          <strong>{order.items?.length ?? 0}</strong>
        </div>
        <div>
          <span>Total do pedido</span>
          <strong>{formatOrderMoney(getOrderTotalCents(order))}</strong>
        </div>
        <div>
          <span>Criado por</span>
          <strong>#{shortOrderId(order.createdBy ?? "sistema")}</strong>
        </div>
      </div>

      {order.channel !== "DINE_IN" && (
        <section className="order-detail-section order-fulfillment-card">
          <header>
            <strong>Atendimento</strong>
          </header>
          <div>
            <span>Cliente</span>
            <strong>{order.customerName || "Não informado"}</strong>
          </div>
          {order.customerPhone && (
            <div>
              <span>Telefone</span>
              <strong>{order.customerPhone}</strong>
            </div>
          )}
          {order.delivery?.addressLine && (
            <div>
              <span>Destino</span>
              <strong>{order.delivery.addressLine}</strong>
            </div>
          )}
          {order.fulfillmentNote && (
            <div>
              <span>Orientação</span>
              <strong>{order.fulfillmentNote}</strong>
            </div>
          )}
        </section>
      )}

      <section className="order-detail-section">
        <header>
          <strong>Itens do pedido</strong>
        </header>
        <OrderItemsList items={order.items ?? []} />
      </section>

      {(order.kitchenTickets?.length ?? 0) > 0 && (
        <section className="order-detail-section">
          <header>
            <strong>Produção</strong>
          </header>
          <div className="order-production-list">
            {order.kitchenTickets?.map((ticket) => (
              <div key={ticket.id}>
                <span>{ticket.kitchenStation?.name ?? "Estação"}</span>
                <strong>{ticket.status.replaceAll("_", " ")}</strong>
              </div>
            ))}
          </div>
        </section>
      )}

      {bill && (
        <section className="order-detail-section">
          <header>
            <strong>Conta vinculada</strong>
          </header>
          <div className="order-bill-link">
            <CircleDollarSign size={18} />
            <div>
              <strong>
                {
                  {
                    OPEN: "Conta aberta",
                    PAYMENT_REQUESTED: "Conta solicitada",
                    PARTIALLY_PAID: "Conta parcialmente paga",
                    PAID: "Conta paga",
                    CLOSED: "Conta fechada",
                    CANCELLED: "Conta cancelada",
                  }[bill.status]
                }
              </strong>
              <span>Total da conta: {formatOrderMoney(bill.totalCents)}</span>
            </div>
          </div>
        </section>
      )}

      <OrderTimeline order={order} />

      <footer className="order-detail-actions">
        {table?.id && (
          <button onClick={() => onOpenTable(table.id)}>
            <MapPin size={17} />
            Abrir mesa
          </button>
        )}
        {hasKitchen && (
          <button onClick={onGoToKitchen}>
            <ChefHat size={17} />
            Ver cozinha
          </button>
        )}
        {hasBar && (
          <button onClick={onGoToBar}>
            <Wine size={17} />
            Ver bar
          </button>
        )}
        {table?.status === "WAITING_PAYMENT" && (
          <button onClick={onGoToBilling}>
            <CreditCard size={17} />
            Ver conta
          </button>
        )}
        {order.status === "DRAFT" && canCancel && (
          <button
            className="is-danger"
            onClick={() => setShowCancel((current) => !current)}
          >
            Cancelar pedido
          </button>
        )}
      </footer>

      {showCancel && (
        <div className="order-cancel-form">
          <label>
            Motivo do cancelamento
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Informe o motivo para auditoria"
              rows={3}
            />
          </label>
          <div>
            <button onClick={() => setShowCancel(false)}>Voltar</button>
            <button
              className="is-danger"
              disabled={reason.trim().length < 3 || cancelling}
              onClick={() => void confirmCancellation()}
            >
              {cancelling ? "Cancelando..." : "Confirmar cancelamento"}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
