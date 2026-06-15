import {
  CheckCircle2,
  Flame,
  PackageCheck,
  PlayCircle,
  Timer,
  TriangleAlert,
} from "lucide-react";
import type { KitchenTicket } from "../../lib/api";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import type {
  ProductionPermissions,
  ProductionTicketAction,
} from "./production.types";
import {
  getPrimaryTicketAction,
  getTableLabel,
  getTicketAgeTone,
  getTicketElapsedMinutes,
  productionStatusLabel,
  shortProductionId,
} from "./production.utils";

type ProductionTicketCardProps = {
  ticket: KitchenTicket;
  now: number;
  busy: boolean;
  recent: boolean;
  transitioning: boolean;
  focused: boolean;
  permissions: ProductionPermissions;
  onAction: (
    ticket: KitchenTicket,
    action: ProductionTicketAction,
  ) => Promise<void>;
};

export function ProductionTicketCard({
  ticket,
  now,
  busy,
  recent,
  transitioning,
  focused,
  permissions,
  onAction,
}: ProductionTicketCardProps) {
  const action = getPrimaryTicketAction(ticket);
  const elapsed = getTicketElapsedMinutes(ticket, now);
  const ageTone = getTicketAgeTone(ticket, now);
  const items = ticket.items ?? [];
  const actionPermission =
    action?.id === "start"
      ? permissions.canStart
      : action?.id === "ready"
        ? permissions.canReady
        : permissions.canDeliver;

  return (
    <article
      data-production-ticket-id={ticket.id}
      className={[
        "production-ticket",
        `is-${ticket.status.toLowerCase().replace("_", "-")}`,
        `age-${ageTone}`,
        recent ? "is-recent" : "",
        transitioning ? "is-transitioning" : "",
        busy ? "is-updating" : "",
        focused ? "is-operation-focus" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <header className="production-ticket-header">
        <div>
          <strong>{getTableLabel(ticket)}</strong>
          <span>Pedido #{shortProductionId(ticket.orderId)}</span>
        </div>

        <div className={`production-ticket-time age-${ageTone}`}>
          {ageTone === "late" ? (
            <TriangleAlert size={16} />
          ) : (
            <Timer size={16} />
          )}
          <strong>{elapsed}</strong>
          <span>min</span>
        </div>
      </header>

      <div className="production-ticket-tags">
        <span className={`ticket-status is-${ticket.status.toLowerCase()}`}>
          {
            productionStatusLabel[
              ticket.status as keyof typeof productionStatusLabel
            ]
          }
        </span>
        <span>{ticket.kitchenStation?.name ?? "Sem estação"}</span>
        <span>
          {items.reduce(
            (total, item) => total + (item.orderItem?.quantity ?? 1),
            0,
          )}{" "}
          item(ns)
        </span>
        {ticket.priority > 0 && (
          <span className="ticket-priority">Prioridade {ticket.priority}</span>
        )}
      </div>

      <div className="production-ticket-items">
        {items.length === 0 && (
          <span className="production-ticket-empty-item">
            Itens não disponíveis.
          </span>
        )}

        {items.map((item) => (
          <div key={item.id} className="production-ticket-item">
            <div>
              <strong>{item.orderItem?.quantity ?? 1}x</strong>
              <span>
                {item.orderItem?.product?.name ?? `Item ${item.orderItemId}`}
              </span>
            </div>

            <ModifierSummary modifiers={item.orderItem?.modifiers ?? []} />
            {item.orderItem?.notes && (
              <p className="production-item-note">
                Obs: {item.orderItem.notes}
              </p>
            )}
          </div>
        ))}
      </div>

      {action && (
        <button
          className={`production-ticket-action action-${action.id}`}
          disabled={busy || !actionPermission}
          title={
            !actionPermission
              ? "Seu perfil não tem permissão para esta ação."
              : undefined
          }
          onClick={() => void onAction(ticket, action.id)}
        >
          {action.id === "start" && <PlayCircle size={19} />}
          {action.id === "ready" && <CheckCircle2 size={19} />}
          {action.id === "deliver" && <PackageCheck size={19} />}
          {busy ? "Atualizando..." : action.label}
        </button>
      )}

      {ticket.status === "IN_PREPARATION" && (
        <Flame className="production-ticket-watermark" size={72} />
      )}
    </article>
  );
}
