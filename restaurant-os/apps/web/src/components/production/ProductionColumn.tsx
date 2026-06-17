import type { KitchenTicket } from "../../lib/api";
import type {
  ActiveProductionStatus,
  ProductionPermissions,
  ProductionTicketAction,
} from "./production.types";
import { ProductionTicketCard } from "./ProductionTicketCard";

type ProductionColumnProps = {
  title: string;
  status?: ActiveProductionStatus;
  tickets: KitchenTicket[];
  now: number;
  busyTicketId: string | null;
  recentTicketIds: Set<string>;
  transitioningTicketIds: Set<string>;
  focusedTicketId?: string | null;
  permissions: ProductionPermissions;
  onAction: (
    ticket: KitchenTicket,
    action: ProductionTicketAction,
  ) => Promise<void>;
  onItemReady: (ticket: KitchenTicket, orderItemId: string) => Promise<void>;
};

export function ProductionColumn({
  title,
  status,
  tickets,
  now,
  busyTicketId,
  recentTicketIds,
  transitioningTicketIds,
  focusedTicketId,
  permissions,
  onAction,
  onItemReady,
}: ProductionColumnProps) {
  return (
    <section
      className={`production-column ${status ? `column-${status.toLowerCase()}` : ""}`}
    >
      <header>
        <div>
          <strong>{title}</strong>
          <span>{tickets.length}</span>
        </div>
      </header>

      <div className="production-column-list">
        {tickets.length === 0 ? (
          <div className="production-column-empty">Fila vazia</div>
        ) : (
          tickets.map((ticket) => (
            <ProductionTicketCard
              key={ticket.id}
              ticket={ticket}
              now={now}
              busy={busyTicketId === ticket.id}
              recent={recentTicketIds.has(ticket.id)}
              transitioning={transitioningTicketIds.has(ticket.id)}
              focused={focusedTicketId === ticket.id}
              permissions={permissions}
              onAction={onAction}
              onItemReady={onItemReady}
            />
          ))
        )}
      </div>
    </section>
  );
}
