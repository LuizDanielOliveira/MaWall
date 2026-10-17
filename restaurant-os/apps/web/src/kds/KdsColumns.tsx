import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { getActiveFormatting } from "../ui/formatters";
import type { KdsKind, KdsMode, KdsTicketVM, KdsView } from "./kds-model";
import type { KdsPendingAction } from "./kds-pending";
import { KdsTicketCard, type KdsTicketPermissions } from "./KdsTicketCard";
import { useKdsMotion } from "./use-kds-motion";

// ---- Station and grid workspaces -------------------------------------------
// Reading workspaces share the same ticket identities and event motion as
// Foco/Fluxo. Their long lists remain explicitly scrollable.

export function KdsColumns({
  view,
  kind,
  mode,
  filtered,
  coarseNow,
  busyTicketId,
  busyTicketIds,
  recentIds,
  selectedTicketId,
  demo,
  pending,
  permissions,
  onAction,
  onUndo,
  onItemReady,
  onSelect,
  onOpenDetails,
  layoutKey = "",
}: {
  view: KdsView;
  kind: KdsKind;
  mode: KdsMode;
  filtered: KdsTicketVM[];
  coarseNow: number;
  busyTicketId: string | null;
  busyTicketIds?: ReadonlySet<string>;
  recentIds: Set<string>;
  selectedTicketId: string | null;
  demo: boolean;
  pending: Map<string, KdsPendingAction>;
  permissions: KdsTicketPermissions;
  onAction: (vm: KdsTicketVM, action: "start" | "ready" | "deliver") => void;
  onUndo: (vm: KdsTicketVM) => void;
  onItemReady: (vm: KdsTicketVM, orderItemId: string) => void;
  onSelect: (ticketId: string) => void;
  onOpenDetails: (ticketId: string) => void;
  layoutKey?: string;
}) {
  const { t } = useTranslation();
  const locale = getActiveFormatting().locale;
  const rootRef = useRef<HTMLDivElement | null>(null);

  useKdsMotion(rootRef, {
    tickets: filtered,
    pending,
    busyTicketId,
    layoutKey: `${view}|${mode}|${layoutKey}`,
    settled: true,
  });

  const groups = useMemo(() => {
    if (view === "grid") {
      return [
        { id: "grid", title: t("kds.views.gridTitle"), tickets: filtered },
      ];
    }
    const map = new Map<
      string,
      { id: string; title: string; tickets: KdsTicketVM[] }
    >();
    for (const vm of filtered) {
      const key = vm.stationId || "none";
      const entry: {
        id: string;
        title: string;
        tickets: KdsTicketVM[];
      } = map.get(key) ?? {
        id: key,
        title: vm.stationName ?? t("kds.ticket.noStation"),
        tickets: [],
      };
      entry.tickets.push(vm);
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) =>
      a.title.localeCompare(b.title, locale),
    );
  }, [view, filtered, locale, t]);

  return (
    <div
      className={`kds-stage view-${view} cols-${groups.length}`}
      ref={rootRef}
    >
      {groups.map((group) => {
        const columnAvg =
          group.tickets.length > 0
            ? Math.round(
                group.tickets.reduce(
                  (total, vm) =>
                    total + Math.max(0, coarseNow - vm.startedAtMs),
                  0,
                ) /
                  group.tickets.length /
                  60_000,
              )
            : 0;
        return (
          <section
            key={group.id}
            className="kds-column"
            aria-label={group.title}
          >
            <header className="kds-column-head">
              <strong>{group.title}</strong>
              <b>{group.tickets.length}</b>
              <span className="kds-column-meta">
                {group.tickets.length > 0 &&
                  t("kds.column.avg", { minutes: columnAvg })}
              </span>
            </header>
            <div className="kds-column-scroll">
              {group.tickets.length === 0 && (
                <p className="kds-column-empty">{t("kds.column.empty")}</p>
              )}
              {group.tickets.map((vm) => (
                <KdsTicketCard
                  key={vm.id}
                  vm={vm}
                  kind={kind}
                  mode={mode}
                  busy={busyTicketIds?.has(vm.id) || busyTicketId === vm.id}
                  recent={recentIds.has(vm.id)}
                  selected={selectedTicketId === vm.id}
                  demo={demo}
                  pending={pending.get(vm.id) ?? null}
                  permissions={permissions}
                  onAction={onAction}
                  onUndo={onUndo}
                  onItemReady={onItemReady}
                  onSelect={onSelect}
                  onOpenDetails={onOpenDetails}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
