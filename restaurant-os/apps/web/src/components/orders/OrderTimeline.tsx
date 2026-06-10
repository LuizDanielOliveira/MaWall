import type { Order } from "../../lib/api";
import { formatOrderTime, getOrderTimeline } from "./orders.utils";

export function OrderTimeline({ order }: { order: Order }) {
  const entries = getOrderTimeline(order);

  return (
    <details className="order-timeline">
      <summary>
        <strong>Histórico do pedido</strong>
        <span>{entries.length} evento(s)</span>
      </summary>

      <div>
        {entries.map((entry) => (
          <article
            key={entry.id}
            className={`timeline-${entry.tone ?? "neutral"}`}
          >
            <time>{formatOrderTime(entry.at)}</time>
            <span>{entry.label}</span>
          </article>
        ))}
      </div>
    </details>
  );
}
