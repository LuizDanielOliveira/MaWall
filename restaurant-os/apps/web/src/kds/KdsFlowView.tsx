import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { arrivalKeep, guardedIds, pageSlice, ticketFitSignature } from "./kds-fit";
import type { KdsKind, KdsMode, KdsTicketVM } from "./kds-model";
import type { KdsPendingAction } from "./kds-pending";
import { KdsTicketCard, type KdsTicketPermissions } from "./KdsTicketCard";
import { useKdsFit, type KdsFitBox } from "./use-kds-fit";
import { useKdsMotion } from "./use-kds-motion";

/**
 * FLUXO without scroll (12/09/2026).
 *
 * Owner capture: PRONTOS showed an inner scrollbar and a third card cut in
 * half, with "Prontos 6" in the header while two were visible. Each column
 * now shows the cards that FIT (measured), says "2 de 6" when it cuts, and
 * ends with a door that pages the column in place: the next slice, and from
 * the last one back to the start. Paging is a layout change, so it never
 * animates; a ticket that changes column travels there (`use-kds-motion.ts`).
 *
 * The per-column "limite N min" suffix is gone: it was the branch-wide
 * fallback and contradicted each card's own deadline.
 */

type FlowStatus = "OPEN" | "IN_PREPARATION" | "READY";

const FLOW_COLUMNS: { id: FlowStatus; titleKey: string }[] = [
  { id: "OPEN", titleKey: "kds.flow.open" },
  { id: "IN_PREPARATION", titleKey: "kds.filterbar.preparing" },
  { id: "READY", titleKey: "kds.filterbar.ready" },
];

type KdsFlowViewProps = {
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
  /** Filters, station and mode of the board: pages restart, nothing animates. */
  layoutKey?: string;
  /** The fit settled: the board checks that the selection is really on screen. */
  onSettled?: () => void;
};

const ticketId = (vm: KdsTicketVM) => vm.id;

export function KdsFlowView({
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
  onSettled,
}: KdsFlowViewProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pages, setPages] = useState<{ layoutKey: string; offsets: Record<string, number> }>(
    () => ({ layoutKey, offsets: {} }),
  );
  // Another filter or station is another list: every column starts over.
  const offsets = pages.layoutKey === layoutKey ? pages.offsets : {};

  const groups = useMemo(
    () =>
      FLOW_COLUMNS.map((column) => ({
        ...column,
        tickets: filtered.filter((vm) => vm.status === column.id),
      })),
    [filtered],
  );

  // Always on screen, on every page: what the operator touched or is looking
  // at, and the first ticket of each column that just arrived (`arrivalKeep`);
  // the other arrivals of a burst take the free slots first. In order of
  // priority, for a column too short for all of them (`fit.capped`): an undo
  // window or a request in flight, then the selection, then the arrival.
  const keep = new Set<string>(pending.keys());
  if (busyTicketId) keep.add(busyTicketId);
  busyTicketIds?.forEach((id) => keep.add(id));
  if (selectedTicketId) keep.add(selectedTicketId);

  const starts = groups
    .map((group) => `${Object.hasOwn(offsets, group.id) ? "page" : "initial"}:${pageSlice(group.tickets, ticketId, offsets[group.id] ?? 0, null, keep).start}`)
    .join(",");

  const fitKey = [
    mode,
    kind,
    demo ? 1 : 0,
    permissions.canStart ? 1 : 0,
    permissions.canReady ? 1 : 0,
    permissions.canDeliver ? 1 : 0,
    layoutKey,
    starts,
    filtered.map(ticketFitSignature).join("|"),
    [...pending.entries()].map(([id, entry]) => `${id}:${entry.action}`).join("|"),
    // Who is protected or new decides which cards share a page: verify again.
    [...keep].sort().join(","),
    [...recentIds].sort().join(","),
  ].join("#");

  // Declared before the pages it cuts; the boxes are listed as the columns
  // are laid out below (the hook reads them after the render).
  const boxes: KdsFitBox[] = [];
  const fit = useKdsFit(rootRef, fitKey, boxes);

  const columns = groups.map((group) => {
    const name = `col:${group.id}`;
    const offset = offsets[group.id] ?? 0;
    const browsing = Object.hasOwn(offsets, group.id);
    // Protection beyond what fits gives way by priority, never all at once: a
    // column has no other zone to take height from (`fit.capped`).
    const zoneKeep = arrivalKeep(group.tickets, ticketId, keep, recentIds);
    const uncut = pageSlice(group.tickets, ticketId, offset, null, zoneKeep, recentIds, false, browsing);
    boxes.push({
      name,
      axis: "y",
      total: uncut.visible.length,
      doorAlways: uncut.start > 0,
      guard: guardedIds(group.tickets, ticketId, zoneKeep).size,
    });
    const page = pageSlice(
      group.tickets,
      ticketId,
      offset,
      fit.limit(name),
      zoneKeep,
      recentIds,
      fit.capped(name),
      browsing,
    );
    // Not even one card fits whole (a tall order in a short column): the card
    // is still shown and fills the column, its item list measured and cut
    // with "+N itens neste pedido". A column with tickets never reads "0 de N".
    // Only the list gives way: when not even the card's head and action fit
    // (an arrival started while a card is in its undo window), the column
    // caps its protection and the card goes behind the door (`host`).
    const fillName = `fill:${group.id}`;
    if (page.fill) {
      boxes.push({
        name: fillName,
        axis: "y",
        total: page.fill.ticket.items?.length ?? 0,
        after: name,
        host: name,
      });
    }
    return { ...group, name, page, fillName };
  });

  useKdsMotion(rootRef, {
    tickets: filtered,
    pending,
    busyTicketId,
    layoutKey: `flow|${layoutKey}|${starts}`,
    settled: fit.settled,
  });

  // The layout on screen is final for this content: a selection a column had
  // to give way is moved or dropped by the board (`kds-shown.ts`).
  useEffect(() => {
    if (fit.settled) onSettled?.();
  }, [fit.settled, fitKey, onSettled]);

  const turnPage = (id: string, next: number) =>
    setPages((current) => ({
      layoutKey,
      offsets: {
        ...(current.layoutKey === layoutKey ? current.offsets : {}),
        [id]: next,
      },
    }));

  return (
    <div className={`kds-stage view-flow cols-${columns.length}`} ref={rootRef}>
      {columns.map((column) => {
        const { page, tickets } = column;
        const columnAvg =
          tickets.length > 0
            ? Math.round(
                tickets.reduce(
                  (total, vm) => total + Math.max(0, coarseNow - vm.startedAtMs),
                  0,
                ) /
                  tickets.length /
                  60_000,
              )
            : 0;
        const title = t(column.titleKey);
        return (
          <section key={column.id} className="kds-column" aria-label={title}>
            <header className="kds-column-head">
              <strong>{title}</strong>
              <b>
                {page.visible.length < tickets.length
                  ? t("kds.focus.countOf", {
                      visible: page.visible.length,
                      total: tickets.length,
                    })
                  : tickets.length}
              </b>
              <span className="kds-column-meta">
                {tickets.length > 0 && t("kds.column.avg", { minutes: columnAvg })}
              </span>
            </header>
            <div className="kds-column-scroll" data-kds-fit-box={column.name}>
              {tickets.length === 0 && (
                <p className="kds-column-empty">{t("kds.column.empty")}</p>
              )}
              {page.visible.map((vm) => (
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
                  fitItem={column.name}
                  fill={page.fill === vm}
                  itemsFit={page.fill === vm ? column.fillName : undefined}
                  itemLimit={page.fill === vm ? fit.limit(column.fillName) : null}
                />
              ))}
              {page.hidden > 0 && (
                <button
                  type="button"
                  className="kds-column-more"
                  data-kds-fit-more={column.name}
                  title={page.atEnd ? undefined : t("kds.column.moreHint")}
                  onClick={() => turnPage(column.id, page.atEnd ? 0 : page.nextStart)}
                >
                  {page.atEnd
                    ? t("kds.column.backToStart")
                    : t("kds.column.more", { count: page.hidden })}
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
