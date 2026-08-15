import { ChevronRight, Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderOriginBadge } from "./OrderOriginBadge";
import { OrderStatusPill } from "./OrderStatusPill";
import {
  formatOrderMoney,
  formatOrderTime,
  formatScheduleWhen,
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
  scheduled,
  onSelect,
}: {
  order: Order;
  selected: boolean;
  now: number;
  /**
   * Presente = pedido AGENDADO (ISO da entrega combinada; null = agendado sem
   * hora conhecida). Ausente (undefined) = imediato, sem chip.
   */
  scheduled?: string | null;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const late = isOrderLate(order, now);
  const critical = isOrderCritical(order, now);
  const stations = getOrderStations(order);
  // `null` = o payload nao permite saber o total (mesa sem a lista de itens).
  // O card diz isso; o R$ 0,00 antigo era uma afirmacao falsa sobre dinheiro.
  const totalCents = getOrderTotalCents(order);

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
          <strong>{getOrderTableLabel(t, order)}</strong>
          <span>
            <i className={`order-channel-badge is-${order.channel.toLowerCase()}`}>
              {orderChannelLabel(t, order.channel)}
            </i>
            <OrderOriginBadge
              origin={order.origin}
              originRef={order.originRef}
            />
            {/* Chip AGENDADO na fila: hora marcada explica por que o pedido
                esta "parado" — sem ele, um agendado de 19h30 pareceria um
                imediato atrasando e alguem abriria a cozinha cedo. */}
            {scheduled !== undefined && (
              <i className="channel-schedule-chip is-inline">
                {scheduled
                  ? t("orders.channelSchedule.queueChip", {
                      when: formatScheduleWhen(t, scheduled),
                    })
                  : t("orders.channelSchedule.chip")}
              </i>
            )}
            {order.code ??
              t("orders.common.orderNumber", { id: shortOrderId(order.id) })}
          </span>
        </div>
        <OrderStatusPill status={order.status} />
      </div>

      <div className="order-card-meta">
        <span>
          <Clock3 size={14} />
          {getOrderElapsedMinutes(order, now)} min
        </span>
        <span>{t("orders.common.items", { count: getOrderItemsCount(order) })}</span>
        <span title={totalCents === null ? t("orders.common.totalUnknownHint") : undefined}>
          {totalCents === null
            ? t("orders.common.totalUnknown")
            : formatOrderMoney(totalCents)}
        </span>
      </div>

      <div className="order-card-footer">
        <span>
          {stations.length > 0
            ? stations.join(" / ")
            : t("orders.common.createdAtTime", {
                time: formatOrderTime(order.createdAt),
              })}
        </span>
        {critical ? (
          <strong className="order-delay critical">
            {t("orders.card.critical")}
          </strong>
        ) : late ? (
          <strong className="order-delay">{t("orders.card.late")}</strong>
        ) : null}
        <ChevronRight size={17} />
      </div>
    </button>
  );
}
