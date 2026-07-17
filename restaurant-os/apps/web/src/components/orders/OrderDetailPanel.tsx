import {
  ChefHat,
  CircleDollarSign,
  CreditCard,
  MapPin,
  Wine,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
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

const billStatusKey: Record<string, string> = {
  OPEN: "orders.detail.billStatus.open",
  PAYMENT_REQUESTED: "orders.detail.billStatus.requested",
  PARTIALLY_PAID: "orders.detail.billStatus.partiallyPaid",
  PAID: "orders.detail.billStatus.paid",
  CLOSED: "orders.detail.billStatus.closed",
  CANCELLED: "orders.detail.billStatus.cancelled",
};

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
  const { t } = useTranslation();
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState("");

  if (loading) {
    return (
      <aside className="order-detail-panel">{t("orders.detail.loading")}</aside>
    );
  }

  if (!order) {
    return (
      <aside className="order-detail-panel is-empty">
        <strong>{t("orders.detail.emptyTitle")}</strong>
        <span>{t("orders.detail.emptyBody")}</span>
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
          <span>
            {order.code ??
              t("orders.common.orderNumber", { id: shortOrderId(order.id) })}
          </span>
          <h3>{getOrderTableLabel(t, order)}</h3>
        </div>
        <button onClick={onClose} aria-label={t("orders.detail.closeAria")}>
          <X size={18} />
        </button>
      </header>

      <div className="order-detail-status">
        <OrderStatusPill status={order.status} />
        <span>
          {t("orders.detail.createdAt", {
            time: formatOrderTime(order.createdAt),
          })}
        </span>
        {order.sentAt && (
          <span>
            {t("orders.detail.sentAt", { time: formatOrderTime(order.sentAt) })}
          </span>
        )}
      </div>

      <div className="order-detail-summary">
        <div>
          <span>{t("orders.detail.channel")}</span>
          <strong>{orderChannelLabel(t, order.channel)}</strong>
        </div>
        <div>
          <span>{t("orders.detail.items")}</span>
          <strong>{order.items?.length ?? 0}</strong>
        </div>
        <div>
          <span>{t("orders.detail.orderTotal")}</span>
          <strong>{formatOrderMoney(getOrderTotalCents(order))}</strong>
        </div>
        <div>
          <span>{t("orders.detail.createdBy")}</span>
          <strong>#{shortOrderId(order.createdBy ?? "sistema")}</strong>
        </div>
      </div>

      {order.channel !== "DINE_IN" && (
        <section className="order-detail-section order-fulfillment-card">
          <header>
            <strong>{t("orders.detail.fulfillment")}</strong>
          </header>
          <div>
            <span>{t("orders.detail.customer")}</span>
            <strong>
              {order.customerName || t("orders.detail.customerFallback")}
            </strong>
          </div>
          {order.customerPhone && (
            <div>
              <span>{t("orders.detail.phone")}</span>
              <strong>{order.customerPhone}</strong>
            </div>
          )}
          {order.delivery?.addressLine && (
            <div>
              <span>{t("orders.detail.destination")}</span>
              <strong>{order.delivery.addressLine}</strong>
            </div>
          )}
          {order.fulfillmentNote && (
            <div>
              <span>{t("orders.detail.instruction")}</span>
              <strong>{order.fulfillmentNote}</strong>
            </div>
          )}
        </section>
      )}

      <section className="order-detail-section">
        <header>
          <strong>{t("orders.detail.orderItems")}</strong>
        </header>
        <OrderItemsList items={order.items ?? []} />
      </section>

      {(order.kitchenTickets?.length ?? 0) > 0 && (
        <section className="order-detail-section">
          <header>
            <strong>{t("orders.detail.production")}</strong>
          </header>
          <div className="order-production-list">
            {order.kitchenTickets?.map((ticket) => (
              <div key={ticket.id}>
                <span>
                  {ticket.kitchenStation?.name ??
                    t("orders.detail.stationFallback")}
                </span>
                <strong>{ticket.status.replaceAll("_", " ")}</strong>
              </div>
            ))}
          </div>
        </section>
      )}

      {bill && (
        <section className="order-detail-section">
          <header>
            <strong>{t("orders.detail.linkedBill")}</strong>
          </header>
          <div className="order-bill-link">
            <CircleDollarSign size={18} />
            <div>
              <strong>{t(billStatusKey[bill.status])}</strong>
              <span>
                {t("orders.detail.billTotal", {
                  amount: formatOrderMoney(bill.totalCents),
                })}
              </span>
            </div>
          </div>
        </section>
      )}

      <OrderTimeline order={order} />

      <footer className="order-detail-actions">
        {table?.id && (
          <button onClick={() => onOpenTable(table.id)}>
            <MapPin size={17} />
            {t("orders.detail.openTable")}
          </button>
        )}
        {hasKitchen && (
          <button onClick={onGoToKitchen}>
            <ChefHat size={17} />
            {t("orders.detail.viewKitchen")}
          </button>
        )}
        {hasBar && (
          <button onClick={onGoToBar}>
            <Wine size={17} />
            {t("orders.detail.viewBar")}
          </button>
        )}
        {table?.status === "WAITING_PAYMENT" && (
          <button onClick={onGoToBilling}>
            <CreditCard size={17} />
            {t("orders.detail.viewBill")}
          </button>
        )}
        {order.status === "DRAFT" && canCancel && (
          <button
            className="is-danger"
            onClick={() => setShowCancel((current) => !current)}
          >
            {t("orders.detail.cancelOrder")}
          </button>
        )}
      </footer>

      {showCancel && (
        <div className="order-cancel-form">
          <label>
            {t("orders.detail.cancelReason")}
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t("orders.detail.cancelReasonPlaceholder")}
              rows={3}
            />
          </label>
          <div>
            <button onClick={() => setShowCancel(false)}>
              {t("orders.detail.back")}
            </button>
            <button
              className="is-danger"
              disabled={reason.trim().length < 3 || cancelling}
              onClick={() => void confirmCancellation()}
            >
              {cancelling
                ? t("orders.detail.cancelling")
                : t("orders.detail.confirmCancel")}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
