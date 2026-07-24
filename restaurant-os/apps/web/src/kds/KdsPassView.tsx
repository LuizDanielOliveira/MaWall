import { CheckCircle2, CircleDashed, Loader2, Send, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KdsMode, KdsPassOrder } from "./kds-model";
import type { KdsPendingAction } from "./KdsTicketCard";

/**
 * Visão do passe: um pedido por cartão, com o estado de cada praça. O pedido
 * só libera para o salão quando todas as praças obrigatórias concluírem.
 */
export function KdsPassView({
  orders,
  mode,
  demo,
  pending,
  canDeliver,
  onRelease,
  onUndo,
  onFocusTicket,
}: {
  orders: KdsPassOrder[];
  mode: KdsMode;
  demo: boolean;
  pending: Map<string, KdsPendingAction>;
  canDeliver: boolean;
  onRelease: (order: KdsPassOrder) => void;
  onUndo: (vm: KdsPassOrder["stations"][number]["vm"]) => void;
  onFocusTicket: (ticketId: string) => void;
}) {
  const { t } = useTranslation();

  if (orders.length === 0) {
    return (
      <div className="kds-filtered-empty">
        <strong>{t("kds.pass.emptyTitle")}</strong>
        <p>{t("kds.pass.emptyBody")}</p>
      </div>
    );
  }

  return (
    <div className={`kds-pass mode-${mode}`}>
      {orders.map((order) => {
        const waiting = order.stations.filter((station) => !station.done);
        const pendingStations = order.stations.filter((station) =>
          pending.has(station.vm.id),
        );
        const releasing = pendingStations.length > 0;

        return (
          <article
            key={order.orderId}
            className={`kds-pass-order${order.complete ? " is-complete" : ""}${order.priority ? " is-priority" : ""}`}
          >
            <header className="kds-pass-head">
              <strong className="kds-pass-code">{order.code}</strong>
              <span className="kds-pass-table">{order.tableLabel}</span>
              <span className="kds-pass-progress">
                {t("kds.card.stationsProgress", {
                  done: order.doneCount,
                  total: order.totalCount,
                })}
              </span>
            </header>

            {order.allergy && (
              <p className="kds-ticket-band is-allergy">{order.allergy}</p>
            )}

            <ul className="kds-pass-stations">
              {order.stations.map((station) => (
                <li
                  key={station.vm.id}
                  className={
                    station.done ? "is-done" : station.active ? "is-active" : ""
                  }
                >
                  <button
                    type="button"
                    className="kds-pass-station-link"
                    onClick={() => onFocusTicket(station.vm.id)}
                  >
                    {station.done ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : station.active ? (
                      <Loader2 size={16} className="kds-spin" aria-hidden="true" />
                    ) : (
                      <CircleDashed size={16} aria-hidden="true" />
                    )}
                    <strong>{station.stationName}</strong>
                    <span>
                      {(station.vm.ticket.items ?? [])
                        .map(
                          (item) =>
                            `${item.orderItem?.quantity ?? 1}× ${item.orderItem?.product?.name ?? "—"}`,
                        )
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <footer className="kds-pass-foot">
              {order.complete ? (
                releasing ? (
                  <button
                    type="button"
                    className="kds-ticket-action action-undo"
                    onClick={() => {
                      for (const station of pendingStations) onUndo(station.vm);
                    }}
                  >
                    <Undo2 size={18} aria-hidden="true" />
                    {t("kds.pass.undoRelease")}
                  </button>
                ) : (
                  <>
                    <span className="kds-pass-state is-complete" role="status">
                      {t("kds.pass.complete")}
                    </span>
                    <button
                      type="button"
                      className="kds-ticket-action action-deliver"
                      disabled={demo || !canDeliver}
                      title={demo ? t("kds.card.demoDisabled") : undefined}
                      onClick={() => onRelease(order)}
                    >
                      <Send size={18} aria-hidden="true" />
                      {t("kds.pass.release")}
                    </button>
                  </>
                )
              ) : (
                <span className="kds-pass-state">
                  {t("kds.pass.waiting", {
                    stations: waiting
                      .map((station) => station.stationName)
                      .join(", "),
                  })}
                </span>
              )}
            </footer>
          </article>
        );
      })}
    </div>
  );
}
