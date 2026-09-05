import {
  CheckCircle2,
  Flame,
  PackageCheck,
  PlayCircle,
  Timer,
  TriangleAlert,
} from "lucide-react";
import { memo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { api, type KitchenTicket } from "../../lib/api";
import {
  useBranchSettingsContext,
} from "../../app/use-branch-settings-context";
import { formatTime } from "../../ui/formatters";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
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
import "./production-performance.css";

const productionClockListeners = new Set<() => void>();
let productionClockNow = Date.now();
let productionClockTimer: number | null = null;

function tickProductionClock() {
  productionClockNow = Date.now();
  productionClockListeners.forEach((listener) => listener());
}

function subscribeProductionClock(listener: () => void) {
  productionClockListeners.add(listener);
  if (productionClockTimer === null) {
    productionClockNow = Date.now();
    productionClockTimer = window.setInterval(tickProductionClock, 1_000);
  }

  return () => {
    productionClockListeners.delete(listener);
    if (productionClockListeners.size === 0 && productionClockTimer !== null) {
      window.clearInterval(productionClockTimer);
      productionClockTimer = null;
    }
  };
}

function getProductionClockSnapshot() {
  return productionClockNow;
}

function ProductionTicketTiming({
  ticket,
  prepMinutes,
  isActive,
}: {
  ticket: KitchenTicket;
  prepMinutes: number;
  isActive: boolean;
}) {
  const { t } = useTranslation();
  const now = useSyncExternalStore(
    subscribeProductionClock,
    getProductionClockSnapshot,
    getProductionClockSnapshot,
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

  return (
    <>
      <div className={`production-ticket-time age-${timerTone}`}>
        {overdue ? <TriangleAlert size={16} /> : <Timer size={16} />}
        <strong>{formatClock(elapsedSeconds)}</strong>
        <span>/ {prepMinutes} min</span>
      </div>

      {isActive && (
        <div
          className={`production-prep-bar age-${timerTone}`}
          role="progressbar"
          aria-label={t("kds.ticket.prepBarAria", { table: getTableLabel(ticket) })}
          aria-valuemin={0}
          aria-valuemax={prepSeconds}
          aria-valuenow={Math.min(elapsedSeconds, prepSeconds)}
          aria-valuetext={
            overdue
              ? t("kds.ticket.overdueValue", { minutes: prepMinutes })
              : t("kds.ticket.progressValue", { elapsed: formatClock(elapsedSeconds), minutes: prepMinutes })
          }
          title={
            overdue
              ? t("kds.ticket.overdueTitle", { minutes: prepMinutes })
              : t("kds.ticket.prepTitle", { minutes: prepMinutes })
          }
        >
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}
    </>
  );
}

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

function ProductionTicketCardView({
  ticket,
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
  const { t } = useTranslation();
  const motionRef = useOperationalChangeMotion<HTMLElement>(
    ticket.id,
    ticket.status,
    ".ticket-status",
  );
  const { settings } = useBranchSettingsContext();
  const isBar = ticket.kitchenStation?.type === "BAR";
  const printEnabled = isBar
    ? (settings?.printBarTickets ?? false)
    : (settings?.printKitchenTickets ?? false);
  // Auto-print quando o ticket acaba de chegar (= pedido enviado), respeitando
  // a flag. O navegador abre o dialogo de impressao (nao imprime silencioso).
  const autoPrint =
    recent &&
    (ticket.status === "OPEN" || ticket.status === "IN_PREPARATION") &&
    (isBar
      ? (settings?.autoPrintBarOnOrderSent ?? false)
      : (settings?.autoPrintKitchenOnOrderSent ?? false));

  const action = getPrimaryTicketAction(t, ticket);

  // Timer baseado no tempo de preparo do cardapio (maior prep dos itens).
  const isActive =
    ticket.status === "OPEN" || ticket.status === "IN_PREPARATION";
  const prepMinutes = getTicketPrepMinutes(
    ticket,
    settings?.lateOrderThresholdMinutes ?? 20,
  );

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
      ref={motionRef}
      data-production-ticket-id={ticket.id}
      className={[
        "production-ticket",
        `is-${ticket.status.toLowerCase().replace("_", "-")}`,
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
        {onSelect ? (
          <button
            type="button"
            className="production-ticket-select"
            aria-label={t("kds.ticket.openDetails", { table: getTableLabel(ticket) })}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(ticket.id);
            }}
          >
            <strong>{getTableLabel(ticket)}</strong>
            <span className="production-ticket-subtitle">
              {ticket.order?.code ?? t("kds.ticket.orderCode", { code: shortProductionId(ticket.orderId) })}
              {ticket.order?.session?.waiterName
                ? ` · ${ticket.order.session.waiterName}`
                : ""}
              {" · "}
              {formatTime(ticket.createdAt)}
            </span>
          </button>
        ) : (
          <div>
            <strong>{getTableLabel(ticket)}</strong>
            <span className="production-ticket-subtitle">
              {ticket.order?.code ?? t("kds.ticket.orderCode", { code: shortProductionId(ticket.orderId) })}
              {ticket.order?.session?.waiterName
                ? ` · ${ticket.order.session.waiterName}`
                : ""}
              {" · "}
              {formatTime(ticket.createdAt)}
            </span>
          </div>
        )}

        <ProductionTicketTiming
          ticket={ticket}
          prepMinutes={prepMinutes}
          isActive={isActive}
        />
      </header>

      <div className="production-ticket-tags">
        <span className={`ticket-status is-${ticket.status.toLowerCase()}`}>
          {productionStatusLabel(t, ticket.status)}
        </span>
        <span>{ticket.kitchenStation?.name ?? t("kds.ticket.noStation")}</span>
        <span>{t("kds.ticket.items", { count: itemCount })}</span>
        {ticket.priority > 0 && (
          <span className="ticket-priority">{t("kds.ticket.priority", { level: ticket.priority })}</span>
        )}
      </div>

      <div className="production-ticket-items">
        {items.length === 0 && (
          <span className="production-ticket-empty-item">
            {t("kds.ticket.noItems")}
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
                    title={itemDone ? t("kds.ticket.itemReady") : t("kds.ticket.markReady")}
                    aria-label={
                      itemDone ? t("kds.ticket.itemReady") : t("kds.ticket.markReady")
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
                  {item.orderItem?.product?.name ?? t("kds.ticket.itemFallback", { id: item.orderItemId })}
                </span>
              </div>

              <ModifierSummary modifiers={item.orderItem?.modifiers ?? []} />
              {item.orderItem?.notes && (
                <p className="production-item-note">
                  {t("kds.ticket.notes", { notes: item.orderItem.notes })}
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
            escposPath={
              isBar
                ? `bar-ticket/${ticket.id}`
                : `kitchen-ticket/${ticket.id}`
            }
            reference={{
              type: isBar ? "bar-ticket" : "kitchen-ticket",
              id: ticket.id,
            }}
            permission={isBar ? "document.print_bar" : "document.print_kitchen"}
            enabled={printEnabled || autoPrint}
            autoOpen={autoPrint}
            label={t("kds.ticket.print")}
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
              ? t("kds.ticket.noPermission")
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
          {busy ? t("kds.ticket.updating") : action.label}
        </button>
      )}

      {ticket.status === "IN_PREPARATION" && (
        <Flame className="production-ticket-watermark" size={72} />
      )}
    </article>
  );
}

function ticketCardPropsEqual(
  previous: ProductionTicketCardProps,
  next: ProductionTicketCardProps,
) {
  return (
    previous.ticket === next.ticket &&
    previous.busy === next.busy &&
    previous.recent === next.recent &&
    previous.transitioning === next.transitioning &&
    previous.focused === next.focused &&
    previous.permissions === next.permissions &&
    previous.onAction === next.onAction &&
    previous.onItemReady === next.onItemReady &&
    previous.selected === next.selected &&
    previous.onSelect === next.onSelect
  );
}

// `now` continua no contrato com ProductionColumn por compatibilidade, mas e
// intencionalmente ignorado na memoizacao: o relogio compartilhado atualiza
// somente ProductionTicketTiming, nao o card inteiro.
export const ProductionTicketCard = memo(
  ProductionTicketCardView,
  ticketCardPropsEqual,
);
