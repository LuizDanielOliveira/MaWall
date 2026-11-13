import { useTranslation } from "react-i18next";
import type { Order } from "../../lib/api";
import {
  formatOrderTime,
  getOrderTimeline,
  readPartnerCancelReason,
} from "./orders.utils";
import { isMarketplaceOrigin } from "../../lib/channel-origin.js";

export function OrderTimeline({ order }: { order: Order }) {
  const { t } = useTranslation();
  /*
   * O motivo do cancelamento do PARCEIRO chega composto pelo servidor, com um
   * parentese de maquina (origem, codigo, ocorrencia) que o historico
   * imprimia cru. Aqui fica o rotulo traduzido e so o texto livre do motivo.
   */
  const entries = getOrderTimeline(t, order).map((entry) => {
    if (entry.id !== "cancelled" || !isMarketplaceOrigin(order.origin)) return entry;
    const partner = readPartnerCancelReason(order.cancelReason);
    if (!partner.partner) return entry;
    return {
      ...entry,
      label: partner.reason
        ? t("orders.timelineEvents.cancelledWithReason", {
            reason: partner.reason,
          })
        : t("orders.timelineEvents.cancelled"),
    };
  });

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
