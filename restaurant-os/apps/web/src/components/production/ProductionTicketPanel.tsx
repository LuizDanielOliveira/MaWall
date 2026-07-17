import {
  CheckCircle2,
  ChefHat,
  Circle,
  PackageCheck,
  PlayCircle,
  Timer,
  TriangleAlert,
  Wine,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenTicket } from "../../lib/api";
import { formatTime } from "../../ui/formatters";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import type {
  ProductionKind,
  ProductionPermissions,
  ProductionTicketAction,
} from "./production.types";
import {
  formatClock,
  getPrimaryTicketAction,
  getTableLabel,
  getTicketElapsedSeconds,
  getTicketPrepMinutes,
  productionStatusLabel,
  shortProductionId,
} from "./production.utils";

type TimelineStep = {
  label: string;
  at?: string | null;
  done: boolean;
};

export function ProductionTicketPanel({
  ticket,
  kind,
  now,
  busy,
  permissions,
  onClose,
  onAction,
  onItemReady,
}: {
  ticket: KitchenTicket;
  kind: ProductionKind;
  now: number;
  busy: boolean;
  permissions: ProductionPermissions;
  onClose: () => void;
  onAction: (ticket: KitchenTicket, action: ProductionTicketAction) => void;
  onItemReady: (ticket: KitchenTicket, orderItemId: string) => void;
}) {
  const { t } = useTranslation();
  const items = ticket.items ?? [];
  const action = getPrimaryTicketAction(t, ticket);
  const prepMinutes = getTicketPrepMinutes(ticket, 20);
  const elapsedSeconds = getTicketElapsedSeconds(ticket, now);
  const overdue =
    (ticket.status === "OPEN" || ticket.status === "IN_PREPARATION") &&
    elapsedSeconds >= prepMinutes * 60;

  const steps: TimelineStep[] = [
    { label: t("kds.panel.received"), at: ticket.createdAt, done: true },
    {
      label: t("kds.panel.preparing"),
      at: ticket.startedAt,
      done: Boolean(ticket.startedAt),
    },
    { label: t("kds.panel.ready"), at: ticket.readyAt, done: Boolean(ticket.readyAt) },
    {
      label: t("kds.panel.delivered"),
      at: ticket.deliveredAt,
      done: Boolean(ticket.deliveredAt),
    },
  ];

  const actionPermission =
    action?.id === "start"
      ? permissions.canStart
      : action?.id === "ready"
        ? permissions.canReady
        : permissions.canDeliver;

  return (
    <aside className="production-detail-panel" aria-label={t("kds.panel.aria")}>
      <header className="production-detail-head">
        <div>
          <strong>{getTableLabel(ticket)}</strong>
          <span>
            {ticket.order?.code ?? t("kds.ticket.orderCode", { code: shortProductionId(ticket.orderId) })}
            {ticket.order?.session?.waiterName
              ? ` · ${ticket.order.session.waiterName}`
              : ""}
            {" · "}
            {formatTime(ticket.createdAt)}
          </span>
        </div>
        <button
          type="button"
          className="production-detail-close"
          onClick={onClose}
          aria-label={t("kds.panel.close")}
        >
          <X size={18} />
        </button>
      </header>

      <div className="production-detail-meta">
        <span className={`production-detail-timer ${overdue ? "is-overdue" : ""}`}>
          {overdue ? <TriangleAlert size={15} /> : <Timer size={15} />}
          {formatClock(elapsedSeconds)} / {prepMinutes} min
        </span>
        <span className="production-detail-chip">
          {kind === "bar" ? <Wine size={13} /> : <ChefHat size={13} />}
          {ticket.kitchenStation?.name ?? t("kds.ticket.noStation")}
        </span>
        <span className="production-detail-chip">
          {productionStatusLabel(t, ticket.status)}
        </span>
      </div>

      <ol className="production-timeline">
        {steps.map((step) => (
          <li
            key={step.label}
            className={step.done ? "is-done" : ""}
          >
            {step.done ? <CheckCircle2 size={15} /> : <Circle size={15} />}
            <span>{step.label}</span>
            <small>{step.at ? formatTime(step.at) : "—"}</small>
          </li>
        ))}
      </ol>

      <div className="production-detail-items">
        {items.map((item) => {
          const status = item.orderItem?.status;
          const done = status === "READY" || status === "DELIVERED";
          const canBump =
            permissions.canReady &&
            !done &&
            (ticket.status === "OPEN" || ticket.status === "IN_PREPARATION");
          return (
            <div
              key={item.id}
              className={`production-detail-item ${done ? "is-done" : ""}`}
            >
              {(canBump || done) && (
                <button
                  type="button"
                  className={`production-item-check ${done ? "is-done" : ""}`}
                  disabled={busy || !canBump}
                  onClick={() =>
                    canBump && onItemReady(ticket, item.orderItemId)
                  }
                  aria-label={done ? t("kds.ticket.itemReady") : t("kds.panel.markReady")}
                >
                  <CheckCircle2 size={15} />
                </button>
              )}
              <div>
                <strong>{item.orderItem?.quantity ?? 1}x</strong>{" "}
                <span>
                  {item.orderItem?.product?.name ?? t("kds.ticket.itemFallback", { id: item.orderItemId })}
                </span>
                <ModifierSummary modifiers={item.orderItem?.modifiers ?? []} />
                {item.orderItem?.notes && (
                  <p className="production-item-note">
                    {t("kds.ticket.notes", { notes: item.orderItem.notes })}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {action && (
        <button
          className={`production-ticket-action action-${action.id}`}
          disabled={busy || !actionPermission}
          onClick={() => onAction(ticket, action.id)}
        >
          {action.id === "start" && <PlayCircle size={19} />}
          {action.id === "ready" && <CheckCircle2 size={19} />}
          {action.id === "deliver" && <PackageCheck size={19} />}
          {busy ? t("kds.ticket.updating") : action.label}
        </button>
      )}
    </aside>
  );
}
