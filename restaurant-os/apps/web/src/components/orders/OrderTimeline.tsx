import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import { formatOrderTime, getOrderTimeline } from "./orders.utils";

export function OrderTimeline({ order }: { order: Order }) {
  const { t } = useTranslation();
  const entries = getOrderTimeline(t, order);

  return (
    <details className="order-timeline">
      <summary>
        <strong>{t("orders.timeline.title")}</strong>
        <span>{t("orders.timeline.events", { count: entries.length })}</span>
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
