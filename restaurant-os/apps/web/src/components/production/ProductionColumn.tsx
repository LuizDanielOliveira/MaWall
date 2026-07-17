import { useTranslation } from "react-i18next";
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
  selectedTicketId?: string | null;
  permissions: ProductionPermissions;
  onAction: (
    ticket: KitchenTicket,
    action: ProductionTicketAction,
  ) => Promise<void>;
  onItemReady: (ticket: KitchenTicket, orderItemId: string) => Promise<void>;
  onSelect: (ticketId: string) => void;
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
  selectedTicketId,
  permissions,
  onAction,
  onItemReady,
  onSelect,
}: ProductionColumnProps) {
  const { t } = useTranslation();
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
          <div className="production-column-empty">{t("kds.column.empty")}</div>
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
              selected={selectedTicketId === ticket.id}
              permissions={permissions}
              onAction={onAction}
              onItemReady={onItemReady}
              onSelect={onSelect}
            />
          ))
        )}
      </div>
    </section>
  );
}
