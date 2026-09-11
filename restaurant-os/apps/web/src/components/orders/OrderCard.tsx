import "./order-motion.css";
import { ChevronRight, Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import { ChannelCancellationChip } from "./ChannelCancellationChip";
import { channelConclusionOf } from "./channel-conclusion";
import { ChannelConclusionChip } from "./ChannelConclusionChip";
import { OrderOriginBadge } from "./OrderOriginBadge";
import { OrderStatusPill } from "./OrderStatusPill";
import {
  channelAcceptanceDeadlineMs,
  channelReceivedAt,
  describeChannelAcceptanceSla,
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
  const motionRef = useOperationalChangeMotion<HTMLButtonElement>(
    order.id,
    order.status,
    ".order-status-pill",
  );
  const late = isOrderLate(order, now);
  const critical = isOrderCritical(order, now);
  const stations = getOrderStations(order);
  // `null` = o payload nao permite saber o total (mesa sem a lista de itens).
  // O card diz isso; o R$ 0,00 antigo era uma afirmacao falsa sobre dinheiro.
  const totalCents = getOrderTotalCents(order);
  // SLA de ACEITE do iFood (8 min): so enquanto o pedido esta em DRAFT — e o
  // unico periodo em que o parceiro cancela sozinho. Conta da CHEGADA tambem
  // no agendado (29/08/2026): a homologacao cobra os 8 min "independente do
  // orderTiming". O relogio da hora do preparo continua no chip AGENDADO do
  // topo e em `isOrderLate`, que nao existe para DRAFT — nunca ha dois avisos
  // de atraso no mesmo card. O cronometro usa o mesmo `now` do card.
  const acceptanceDeadline =
    order.origin === "IFOOD" && order.status === "DRAFT"
      ? channelAcceptanceDeadlineMs({
          createdAt: order.createdAt,
          // Relogio do PARCEIRO: o iFood conta os 8 min de quando o cliente
          // fechou o pedido, nao de quando o polling o trouxe.
          partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
        })
      : null;
  const acceptanceSla =
    acceptanceDeadline !== null
      ? describeChannelAcceptanceSla(acceptanceDeadline, now)
      : null;

  return (
    <button
      ref={motionRef}
      className={[
        "order-card",
        selected ? "is-selected" : "",
        late ? "is-late" : "",
        critical ? "is-critical" : "",
        acceptanceSla?.state === "overdue" ? "is-acceptance-overdue" : "",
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
            {/* Pedido CANCELLED do iFood: "solicitado ao iFood" ate o parceiro
                confirmar; "recusou"/"nao confirmou" e alerta — o pedido esta
                VIVO la. O estado vem anotado na lista (sem chamada extra). */}
            {order.status === "CANCELLED" && (
              <ChannelCancellationChip
                state={order.channelLink?.cancellation ?? null}
              />
            )}
            {/* A Etapa 5 do wizard pede ver o pedido "Concluido". O CON do
                parceiro virava so "Entregue" aqui, igual a um pedido de mesa. */}
            <ChannelConclusionChip conclusion={channelConclusionOf(order)} />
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
                time: formatOrderTime(
                  channelReceivedAt({
                    createdAt: order.createdAt,
                    partnerCreatedAt:
                      order.channelLink?.partnerCreatedAt ?? null,
                  }),
                ),
              })}
        </span>
        {acceptanceSla ? (
          <strong
            className={`order-acceptance-sla is-${acceptanceSla.state}`}
            role={acceptanceSla.state === "ok" ? undefined : "status"}
          >
            {t(
              acceptanceSla.state === "overdue"
                ? "orders.channelSla.overdue"
                : acceptanceSla.state === "warning"
                  ? "orders.channelSla.warning"
                  : "orders.channelSla.remaining",
              { time: acceptanceSla.clock },
            )}
          </strong>
        ) : critical ? (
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
