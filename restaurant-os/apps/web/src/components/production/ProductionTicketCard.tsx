import {
  CheckCircle2,
  Flame,
  PackageCheck,
  PlayCircle,
  Timer,
  TriangleAlert,
} from "lucide-react";
import { api, type KitchenTicket } from "../../lib/api";
import { useBranchSettingsContext } from "../../app/settings-context";
import { formatTime } from "../../ui/formatters";
import { PrintButton } from "../documents/PrintButton";
import { ModifierSummary } from "../modifiers/ModifierSummary";
import type {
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
  onItemReady: (ticket: KitchenTicket, orderItemId: string) => Promise<void>;
  selected?: boolean;
  onSelect?: (ticketId: string) => void;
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
  onItemReady,
  selected,
  onSelect,
}: ProductionTicketCardProps) {
  const { settings } = useBranchSettingsContext();
  const isBar = ticket.kitchenStation?.type === "BAR";
  const printEnabled = isBar
    ? (settings?.printBarTickets ?? false)
    : (settings?.printKitchenTickets ?? false);
  // Auto-print quando o ticket acaba de chegar (≈ pedido enviado), respeitando
  // a flag. O navegador abre o diálogo de impressão (não imprime silencioso).
  const autoPrint =
    recent &&
    (ticket.status === "OPEN" || ticket.status === "IN_PREPARATION") &&
    (isBar
      ? (settings?.autoPrintBarOnOrderSent ?? false)
      : (settings?.autoPrintKitchenOnOrderSent ?? false));

  const action = getPrimaryTicketAction(ticket);

  // Timer baseado no tempo de preparo do cardápio (maior prep dos itens).
  const isActive =
    ticket.status === "OPEN" || ticket.status === "IN_PREPARATION";
  const prepMinutes = getTicketPrepMinutes(
    ticket,
    settings?.lateOrderThresholdMinutes ?? 20,
  );
  const prepSeconds = prepMinutes * 60;
  const elapsedSeconds = getTicketElapsedSeconds(ticket, now);
  const progress =
    prepSeconds > 0 ? Math.min(elapsedSeconds / prepSeconds, 1) : 0;
  const overdue = isActive && elapsedSeconds >= prepSeconds;
  const timerTone = overdue
    ? "late"
    : isActive && progress >= 0.6
      ? "attention"
      : "normal";
  const ageTone = timerTone;

  const items = ticket.items ?? [];
  const itemCount = items.reduce(
    (total, item) => total + (item.orderItem?.quantity ?? 1),
    0,
  );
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
        overdue ? "is-overdue" : "",
        recent ? "is-recent" : "",
        transitioning ? "is-transitioning" : "",
        busy ? "is-updating" : "",
        focused ? "is-operation-focus" : "",
        selected ? "is-selected" : "",
        onSelect ? "is-clickable" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={onSelect ? () => onSelect(ticket.id) : undefined}
    >
      <header className="production-ticket-header">
        <div>
          <strong>{getTableLabel(ticket)}</strong>
          <span className="production-ticket-subtitle">
            {ticket.order?.code ?? `Pedido #${shortProductionId(ticket.orderId)}`}
            {ticket.order?.session?.waiterName
              ? ` · ${ticket.order.session.waiterName}`
              : ""}
            {" · "}
            {formatTime(ticket.createdAt)}
          </span>
        </div>

        <div className={`production-ticket-time age-${timerTone}`}>
          {overdue ? <TriangleAlert size={16} /> : <Timer size={16} />}
          <strong>{formatClock(elapsedSeconds)}</strong>
          <span>/ {prepMinutes} min</span>
        </div>
      </header>

      {isActive && (
        <div
          className={`production-prep-bar age-${timerTone}`}
          title={
            overdue
              ? `Passou do tempo de preparo (${prepMinutes} min)`
              : `Preparo: ${prepMinutes} min`
          }
        >
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}

      <div className="production-ticket-tags">
        <span className={`ticket-status is-${ticket.status.toLowerCase()}`}>
          {
            productionStatusLabel[
              ticket.status as keyof typeof productionStatusLabel
            ]
          }
        </span>
        <span>{ticket.kitchenStation?.name ?? "Sem estação"}</span>
        <span>{itemCount} item(ns)</span>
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

        {items.map((item) => {
          const itemStatus = item.orderItem?.status;
          const itemDone =
            itemStatus === "READY" || itemStatus === "DELIVERED";
          const canBump =
            permissions.canReady &&
            !itemDone &&
            (ticket.status === "OPEN" ||
              ticket.status === "IN_PREPARATION");
          return (
            <div
              key={item.id}
              className={`production-ticket-item ${itemDone ? "is-done" : ""}`}
            >
              <div className="production-ticket-item-main">
                {(canBump || itemDone) && (
                  <button
                    type="button"
                    className={`production-item-check ${itemDone ? "is-done" : ""}`}
                    disabled={busy || !canBump}
                    title={itemDone ? "Item pronto" : "Marcar item como pronto"}
                    aria-label={
                      itemDone ? "Item pronto" : "Marcar item como pronto"
                    }
                    aria-pressed={itemDone}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (canBump) void onItemReady(ticket, item.orderItemId);
                    }}
                  >
                    <CheckCircle2 size={16} />
                  </button>
                )}
                <strong>{item.orderItem?.quantity ?? 1}x</strong>
                <span className="production-ticket-item-name">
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
          );
        })}
      </div>

      {(printEnabled || autoPrint) && (
        <span
          className="production-ticket-print"
          onClick={(e) => e.stopPropagation()}
        >
          <PrintButton
            load={(token) =>
              isBar
                ? api.documents.barTicket(token, ticket.id)
                : api.documents.kitchenTicket(token, ticket.id)
            }
            reference={{
              type: isBar ? "bar-ticket" : "kitchen-ticket",
              id: ticket.id,
            }}
            permission={isBar ? "document.print_bar" : "document.print_kitchen"}
            enabled={printEnabled || autoPrint}
            autoOpen={autoPrint}
            label="Imprimir comanda"
            variant="ghost"
          />
        </span>
      )}

      {action && (
        <button
          className={`production-ticket-action action-${action.id}`}
          disabled={busy || !actionPermission}
          title={
            !actionPermission
              ? "Seu perfil não tem permissão para esta ação."
              : undefined
          }
          onClick={(e) => {
            e.stopPropagation();
            void onAction(ticket, action.id);
          }}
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
