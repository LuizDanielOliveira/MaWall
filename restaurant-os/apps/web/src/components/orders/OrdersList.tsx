import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { OrderCard } from "./OrderCard";
import { getOrderScheduledStart } from "./orders.utils";

export function OrdersList({
  orders,
  selectedOrderId,
  now,
  loading,
  scheduledByOrderId,
  onSelect,
}: {
  orders: Order[];
  selectedOrderId: string | null;
  now: number;
  loading: boolean;
  /**
   * Pedidos AGENDADOS na fila de aceite (id -> hora de entrega combinada, ou
   * null quando a hora ainda nao veio). Um agendado nao pode parecer um
   * imediato atrasando — o chip diz por que ele esta "parado".
   *
   * E APENAS a fonte da FILA. O agendamento do proprio pedido
   * (`order.channelLink`) tem prioridade e vale DEPOIS do aceite: a fila so
   * devolve pedidos DRAFT, e sem a segunda fonte o chip sumia exatamente no
   * instante em que o relogio de atraso comecava a contar.
   */
  scheduledByOrderId?: ReadonlyMap<string, string | null>;
  onSelect: (orderId: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return <div className="orders-list-state">{t("orders.list.loading")}</div>;
  }

  if (orders.length === 0) {
    return (
      <div className="orders-list-state">
        <strong>{t("orders.list.emptyTitle")}</strong>
        <span>{t("orders.list.emptyBody")}</span>
      </div>
    );
  }

  return (
    <div className="orders-list ros-cascade">
      {orders.map((order) => (
        <OrderCard
          key={order.id}
          order={order}
          selected={selectedOrderId === order.id}
          now={now}
          scheduled={resolveScheduledChip(order, scheduledByOrderId)}
          onSelect={() => onSelect(order.id)}
        />
      ))}
    </div>
  );
}

/**
 * Valor do chip AGENDADO: `undefined` = imediato (sem chip), `string` = hora
 * combinada, `null` = agendado sem hora conhecida.
 *
 * O vinculo do PROPRIO pedido vem primeiro porque ele sobrevive ao aceite; a
 * fila de aceite fica como reserva para o pedido que ainda nao materializou o
 * agendamento no vinculo.
 */
function resolveScheduledChip(
  order: Order,
  scheduledByOrderId?: ReadonlyMap<string, string | null>,
): string | null | undefined {
  const link = order.channelLink;
  if (link && (link.orderTiming ?? "").toUpperCase() === "SCHEDULED") {
    return link.scheduledTo ?? getOrderScheduledStart(order)?.toISOString() ?? null;
  }
  if (scheduledByOrderId?.has(order.id)) {
    return scheduledByOrderId.get(order.id) ?? null;
  }
  return undefined;
}
