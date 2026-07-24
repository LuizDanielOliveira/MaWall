import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatTime } from "../ui/formatters";
import { kdsQueueApi, kdsQueueKey } from "./kds-api";
import {
  formatElapsed,
  ticketCode,
  ticketOrigin,
  type KdsKind,
} from "./kds-model";
import { getTableLabel } from "../components/production/production.utils";

/**
 * "Concluídos recentemente" — seção recolhível do modo integrado. Histórico
 * nunca se mistura à fila ativa: são os últimos 10 pedidos ENTREGUES.
 */
export function KdsHistory({
  token,
  kind,
  open,
  onToggle,
}: {
  token: string | null;
  kind: KdsKind;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { t } = useTranslation();

  const historyQuery = useQuery({
    queryKey: [kdsQueueKey(kind), "tickets", "kds-history"],
    queryFn: () =>
      kdsQueueApi(kind).tickets(token as string, { includeFinished: true }),
    enabled: Boolean(token) && open,
    staleTime: 15_000,
  });

  const delivered = (historyQuery.data ?? [])
    .filter((ticket) => ticket.status === "DELIVERED" && ticket.deliveredAt)
    .sort(
      (a, b) =>
        new Date(b.deliveredAt as string).getTime() -
        new Date(a.deliveredAt as string).getTime(),
    )
    .slice(0, 10);

  return (
    <section className="kds-history" aria-label={t("kds.hist.title")}>
      <button
        type="button"
        className="kds-history-toggle"
        aria-expanded={open}
        onClick={() => onToggle(!open)}
      >
        <History size={15} aria-hidden="true" />
        <strong>{t("kds.hist.title")}</strong>
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>

      {open && (
        <div className="kds-history-body">
          {historyQuery.isLoading && (
            <p className="kds-history-empty">{t("kds.hist.loading")}</p>
          )}
          {!historyQuery.isLoading && delivered.length === 0 && (
            <p className="kds-history-empty">{t("kds.hist.empty")}</p>
          )}
          {delivered.length > 0 && (
            <table className="kds-history-table">
              <thead>
                <tr>
                  <th>{t("kds.hist.order")}</th>
                  <th>{t("kds.hist.origin")}</th>
                  <th>{t("kds.hist.totalTime")}</th>
                  <th>{t("kds.hist.deliveredAt")}</th>
                  <th>{t("kds.hist.owner")}</th>
                  <th>{t("kds.hist.notes")}</th>
                </tr>
              </thead>
              <tbody>
                {delivered.map((ticket) => {
                  const created = new Date(ticket.createdAt).getTime();
                  const deliveredAt = new Date(
                    ticket.deliveredAt as string,
                  ).getTime();
                  const readyAt = ticket.readyAt
                    ? new Date(ticket.readyAt).getTime()
                    : deliveredAt;
                  const targetMs =
                    ((ticket.items ?? [])
                      .map((item) => item.orderItem?.product?.preparationTimeMinutes)
                      .filter((n): n is number => typeof n === "number" && n > 0)
                      .reduce((max, n) => Math.max(max, n), 0) || 0) * 60_000;
                  const wasLate = targetMs > 0 && readyAt - created > targetMs;

                  return (
                    <tr key={ticket.id}>
                      <td>
                        <strong>{ticketCode(ticket)}</strong> ·{" "}
                        {getTableLabel(ticket)}
                      </td>
                      <td>{t(`kds.card.origin.${ticketOrigin(ticket)}`)}</td>
                      <td>{formatElapsed(deliveredAt - created)}</td>
                      <td>{formatTime(ticket.deliveredAt as string)}</td>
                      <td>{ticket.order?.session?.waiterName ?? "—"}</td>
                      <td>
                        {wasLate ? (
                          <span className="kds-hist-late">
                            {t("kds.hist.wasLate")}
                          </span>
                        ) : (
                          t("kds.hist.onTime")
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
