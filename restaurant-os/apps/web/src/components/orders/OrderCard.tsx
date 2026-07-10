import { ChevronRight, Clock3 } from "lucide-react";
import type { Order } from "../../lib/api";
import { OrderStatusPill } from "./OrderStatusPill";
import {
  formatOrderMoney,
  formatOrderTime,
  getOrderElapsedMinutes,
  getOrderItemsCount,
  getOrderStations,
  getOrderTableLabel,
  getOrderTotalCents,
  isOrderCritical,
  isOrderLate,
  orderChannelLabel,
  shortOrderId,
} from "./orders.utils";

export function OrderCard({
  order,
  selected,
  now,
  onSelect,
}: {
  order: Order;
  selected: boolean;
  now: number;
  onSelect: () => void;
}) {
  const late = isOrderLate(order, now);
  const critical = isOrderCritical(order, now);
  const stations = getOrderStations(order);

  return (
    <button
      className={[
        "order-card",
        selected ? "is-selected" : "",
        late ? "is-late" : "",
        critical ? "is-critical" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={onSelect}
    >
      <div className="order-card-topline">
        <div>
          <strong>{getOrderTableLabel(order)}</strong>
          <span>
            <i className={`order-channel-badge is-${order.channel.toLowerCase()}`}>
              {orderChannelLabel[order.channel]}
            </i>
            {order.code ?? `Pedido #${shortOrderId(order.id)}`}
          </span>
        </div>
        <OrderStatusPill status={order.status} />
      </div>

      <div className="order-card-meta">
        <span>
          <Clock3 size={14} />
          {getOrderElapsedMinutes(order, now)} min
        </span>
        <span>{getOrderItemsCount(order)} item(ns)</span>
        <span>{formatOrderMoney(getOrderTotalCents(order))}</span>
      </div>

      <div className="order-card-footer">
        <span>
          {stations.length > 0
            ? stations.join(" / ")
            : `Criado às ${formatOrderTime(order.createdAt)}`}
        </span>
        {critical ? (
          <strong className="order-delay critical">Crítico</strong>
        ) : late ? (
          <strong className="order-delay">Atrasado</strong>
        ) : null}
        <ChevronRight size={17} />
      </div>
    </button>
  );
}
