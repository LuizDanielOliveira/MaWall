import {
  BellRing,
  CheckCircle2,
  CircleDashed,
  PackageCheck,
  PlayCircle,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { kdsPartnerTranslator } from "../lib/channel-origin.js";
import { emberPointerDown } from "../ui/press-ember";
import { useKdsNow } from "./kds-clock";
import { KdsStatusRing } from "./KdsFocusBits";
import { arrivalKeep, guardedIds, selectVisible, ticketFitSignature } from "./kds-fit";
import { kdsOrderFlipId, kdsTicketFlipId } from "./kds-motion";
import {
  buildFocusQueue,
  FOCUS_NEXT_COUNT,
  formatElapsed,
  type KdsKind,
  type KdsMode,
  type KdsPassOrder,
  type KdsTicketVM,
  type KdsView,
} from "./kds-model";
import { undoProgress, type KdsPendingAction } from "./kds-pending";
import {
  passReleaseConcludes,
  passReleaseLabelKey,
  ticketPassRelease,
} from "./kds-pass-release";
import { KdsTicketCard, type KdsTicketPermissions } from "./KdsTicketCard";
import { useKdsFit, type KdsFitBox } from "./use-kds-fit";
import { useKdsMotion } from "./use-kds-motion";

/**
 * FOCO (07/09/2026). O quadro de tres colunas obrigava o cozinheiro a
 * procurar o cartao de novo a cada toque e nao dizia qual ticket vence
 * primeiro. Aqui a tela responde "o que eu faco agora?":
 *
 * 1. Uma fila so, por prazo (a ordem ja vem de `sortTicketVMs`: atrasado >
 *    prioridade > prazo). Novo e em preparo convivem nela.
 * 2. Tres alturas: AGORA (grande), A SEGUIR (dois, compactos), FILA (uma
 *    linha por ticket). Quando o AGORA sai, o proximo sobe.
 * 3. Status e anel, nao coluna: o ticket nao muda de lugar ao avancar.
 * 4. So sai da fila quem sai da cozinha: PRONTO vai para o trilho "No passe";
 *    ENTREGUE tira dali. O historico mora numa gaveta, nunca na tela.
 *
 * SEM ROLAGEM (12/09/2026). A tela do dono pintava a FILA por cima do trilho
 * e cortava tickets abaixo da borda, sem aviso. Agora o trilho mora no pe do
 * quadro, o AGORA enche a coluna e so a lista de itens cede, e cada zona
 * mostra o que CABE (medido, `use-kds-fit.ts`) e diz o resto: "2 de 8" no
 * cabecalho e uma porta "+6 na fila" que leva ao Fluxo. O ticket que muda de
 * zona viaja do lugar antigo ao novo (`use-kds-motion.ts`).
 */

type KdsFocusViewProps = {
  /** Fila ja filtrada e ordenada pelo board. */
  filtered: KdsTicketVM[];
  passOrders: KdsPassOrder[];
  kind: KdsKind;
  mode: KdsMode;
  demo: boolean;
  busyTicketId: string | null;
  busyTicketIds?: ReadonlySet<string>;
  recentIds: Set<string>;
  selectedTicketId: string | null;
  pending: Map<string, KdsPendingAction>;
  permissions: KdsTicketPermissions;
  canSignalReady: boolean;
  signalledOrderIds: ReadonlySet<string>;
  signallingOrderId: string | null;
  onAction: (vm: KdsTicketVM, action: "start" | "ready" | "deliver") => void;
  onUndo: (vm: KdsTicketVM) => void;
  onItemReady: (vm: KdsTicketVM, orderItemId: string) => void;
  onSelect: (ticketId: string) => void;
  onOpenDetails: (ticketId: string) => void;
  onRelease: (order: KdsPassOrder) => void;
  onSignalReady: (order: KdsPassOrder) => void;
  onFocusTicket: (ticketId: string) => void;
  /** Filters, station and mode of the board: a change re-measures, never animates. */
  layoutKey?: string;
  /** The doors: "+K na fila" opens Fluxo, "+K no passe" opens Passe. */
  onOpenView?: (view: KdsView) => void;
  /** The fit settled: the board checks that the selection is really on screen. */
  onSettled?: () => void;
};

/** A SEGUIR keeps its count across content changes (no FILA row remounts). */
const FOCUS_WARM_BOXES = ["next"] as const;

/*
 * O AVISO AO PARCEIRO COM O ARTIGO DELE (15/11/2026): "Avisar a 99Food" e
 * "99Food avisada", pela fonte do pedido. Fora da 99Food e a chave de sempre:
 * o iFood le exatamente as frases de antes. O mesmo em `KdsPassView`.
 */
function passNoticeKey(
  source: KdsPassOrder["source"],
  key: "channelReady" | "channelReadyDone",
): string {
  return source === "ninetyNineFood"
    ? `kds.pass.ninetyNineFood.${key}`
    : `kds.pass.${key}`;
}

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * What the FILA needs below A SEGUIR: its header and, when anything is left
 * for it, at least the door that announces it. Read from the DOM so the
 * number follows the mode (kiosk touch height, tablet).
 */
function queueReserve(root: HTMLElement, remaining: number): number {
  const side = root.querySelector<HTMLElement>(".kds-focus-side");
  const zone = root.querySelector<HTMLElement>(".kds-focus-zone.is-queue");
  const head = zone?.querySelector<HTMLElement>(".kds-focus-label");
  if (!side || !zone || !head) return 0;
  const zoneStyle = getComputedStyle(zone);
  const door =
    remaining > 0
      ? px(zoneStyle.rowGap) + px(zoneStyle.getPropertyValue("--kds-action-h"))
      : 0;
  return px(getComputedStyle(side).rowGap) + head.getBoundingClientRect().height + door;
}

export function KdsFocusView({
  filtered,
  passOrders,
  kind,
  mode,
  demo,
  busyTicketId,
  busyTicketIds,
  recentIds,
  selectedTicketId,
  pending,
  permissions,
  canSignalReady,
  signalledOrderIds,
  signallingOrderId,
  onAction,
  onUndo,
  onItemReady,
  onSelect,
  onOpenDetails,
  onRelease,
  onSignalReady,
  onFocusTicket,
  layoutKey = "",
  onOpenView,
  onSettled,
}: KdsFocusViewProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);

  const activeCount = useMemo(
    () =>
      filtered.filter(
        (vm) => vm.status === "OPEN" || vm.status === "IN_PREPARATION",
      ).length,
    [filtered],
  );
  const nextCandidates = Math.min(FOCUS_NEXT_COUNT, Math.max(0, activeCount - 1));

  // Pedidos com pelo menos uma praca PRONTA dentro do recorte atual (a praca
  // fixada num monitor nao pode ver o passe das outras).
  const railOrders = useMemo(() => {
    const readyIds = new Set(
      filtered.filter((vm) => vm.status === "READY").map((vm) => vm.id),
    );
    return passOrders.filter((order) =>
      order.stations.some((station) => readyIds.has(station.vm.id)),
    );
  }, [passOrders, filtered]);

  // Protected from every cut: what the operator touched or is looking at (the
  // alert that focused a ticket selects it). The ticket that just arrived is
  // protected per zone (`arrivalKeep`): when it does not fit, A SEGUIR gives
  // its slot to the FILA and whatever else is cut is announced. The set is in
  // order of priority, for when not even the height other zones give is
  // enough: an undo window or a request in flight first, then the selection,
  // then the arrival (`fit.capped`).
  const keep = useMemo(() => {
    const ids = new Set<string>(pending.keys());
    if (busyTicketId) ids.add(busyTicketId);
    busyTicketIds?.forEach((id) => ids.add(id));
    if (selectedTicketId) ids.add(selectedTicketId);
    return ids;
  }, [pending, selectedTicketId, busyTicketId, busyTicketIds]);

  // Anything that changes a HEIGHT on screen measures again; the clock does not.
  const fitKey = useMemo(
    () =>
      [
        mode,
        kind,
        demo ? 1 : 0,
        permissions.canStart ? 1 : 0,
        permissions.canReady ? 1 : 0,
        permissions.canDeliver ? 1 : 0,
        canSignalReady ? 1 : 0,
        layoutKey,
        filtered.map(ticketFitSignature).join("|"),
        [...pending.entries()].map(([id, entry]) => `${id}:${entry.action}`).join("|"),
        railOrders
          .map(
            (order) =>
              `${order.orderId}:${order.complete ? 1 : 0}:${order.channelReady ? 1 : 0}:${
                signalledOrderIds.has(order.orderId) ? 1 : 0
              }:${signallingOrderId === order.orderId ? 1 : 0}`,
          )
          .join("|"),
        // Who is protected or new decides which rows share the screen.
        [...keep].sort().join(","),
        [...recentIds].sort().join(","),
      ].join("#"),
    [
      keep,
      recentIds,
      mode,
      kind,
      demo,
      permissions,
      canSignalReady,
      layoutKey,
      filtered,
      pending,
      railOrders,
      signalledOrderIds,
      signallingOrderId,
    ],
  );

  // The fit is declared before the queue it cuts: `limit` is null (show all)
  // until the rects say otherwise.
  const boxes: KdsFitBox[] = [];
  const fit = useKdsFit(rootRef, fitKey, boxes, { warm: FOCUS_WARM_BOXES });
  const nextShown = fit.limit("next") ?? nextCandidates;
  const queue = buildFocusQueue(filtered, nextShown);
  const nextYielded = queue.next.length === 0 && queue.queue.length > 0;

  // Who each zone protects, most important first (`keep`, then the arrival).
  const queueKeep = arrivalKeep(queue.queue, (vm) => vm.id, keep, recentIds);
  const queueGuard = guardedIds(queue.queue, (vm) => vm.id, queueKeep).size;
  const railOrderIds = (ids: ReadonlySet<string>) =>
    new Set(
      railOrders
        .filter((order) => order.stations.some((station) => ids.has(station.vm.id)))
        .map((order) => order.orderId),
    );
  // On the rail: an order in its undo window, busy or being signalled, then
  // the order of the selected ticket, then the first arrival.
  const railOperator = new Set<string>();
  for (const order of railOrders) {
    const touched = order.stations.some(
      (station) => pending.has(station.vm.id) || (busyTicketIds?.has(station.vm.id) || station.vm.id === busyTicketId),
    );
    if (touched || order.orderId === signallingOrderId) railOperator.add(order.orderId);
  }
  for (const orderId of railOrderIds(new Set(selectedTicketId ? [selectedTicketId] : []))) {
    railOperator.add(orderId);
  }
  const railArrived = railOrderIds(recentIds);
  const railKeep = arrivalKeep(railOrders, (order) => order.orderId, railOperator, railArrived);
  const railLimit = fit.limit("pass");
  // Cards the operator is acting on hold the rail's height: emptying the rail
  // would not give that height back, so it is the last place asked for it.
  const railHeld = fit.capped("pass")
    ? Math.min(railOperator.size, Math.max(0, railLimit ?? railOperator.size))
    : railOperator.size;

  boxes.push(
    {
      name: "next",
      axis: "y",
      total: nextCandidates,
      noDoor: true,
      reserve: (visible, root) =>
        queueReserve(root, Math.max(0, activeCount - 1 - visible)),
    },
    // Rows the FILA protects take height first from its own unprotected rows,
    // then from A SEGUIR, then from a rail that holds no card in use.
    {
      name: "queue",
      axis: "y",
      total: queue.queue.length,
      after: "next",
      yieldTo: ["next", "pass"],
      guard: queueGuard,
    },
    { name: "pass", axis: "x", total: railOrders.length, guard: railKeep.size, held: railHeld },
    // When not even the AGORA shell fits (a short window with bands above the
    // board), the pass rail gives its cards back and announces them instead:
    // the ticket being cooked and its action come first. A rail card in its
    // undo window stays: the AGORA takes its one-row layout instead.
    {
      name: "now",
      axis: "y",
      total: queue.now?.ticket.items?.length ?? 0,
      yieldTo: "pass",
      compact: true,
    },
  );

  // Protection beyond what fits only gives way by priority, and only when no
  // other zone has height left to give (`fit.capped`).
  const queueRows = selectVisible(
    queue.queue,
    (vm) => vm.id,
    fit.limit("queue"),
    queueKeep,
    recentIds,
    fit.capped("queue"),
  );
  const queueHidden = queue.queue.length - queueRows.length;

  const railShown = selectVisible(
    railOrders,
    (order) => order.orderId,
    railLimit,
    railKeep,
    railArrived,
    fit.capped("pass"),
  );
  const railHidden = railOrders.length - railShown.length;

  useKdsMotion(rootRef, {
    tickets: filtered,
    pending,
    busyTicketId,
    layoutKey: `focus|${layoutKey}`,
    settled: fit.settled,
    travelToPass: true,
  });

  // The layout on screen is final for this content: a selection the fit had
  // to give way is moved or dropped by the board (`kds-shown.ts`).
  useEffect(() => {
    if (fit.settled) onSettled?.();
  }, [fit.settled, fitKey, onSettled]);

  const countOf = (visible: number, total: number) =>
    visible < total
      ? t("kds.focus.countOf", { visible, total })
      : String(total);

  const cardProps = {
    kind,
    mode,
    demo,
    permissions,
    onAction,
    onUndo,
    onItemReady,
    onSelect,
    onOpenDetails,
  };

  return (
    <div className={`kds-focus mode-${mode}`} ref={rootRef}>
      <div className="kds-focus-zones">
        <section
          className={`kds-focus-zone is-now${fit.compact("now") ? " is-compact" : ""}`}
          aria-label={t("kds.focus.now")}
        >
          <header className="kds-focus-label">
            <strong>{t("kds.focus.now")}</strong>
            {queue.now && (
              <span>
                {t("kds.focus.itemsCount", { count: queue.now.itemCount })}
              </span>
            )}
          </header>
          {queue.now ? (
            <KdsTicketCard
              key={queue.now.id}
              vm={queue.now}
              zone="now"
              busy={busyTicketIds?.has(queue.now.id) || busyTicketId === queue.now.id}
              recent={recentIds.has(queue.now.id)}
              selected={selectedTicketId === queue.now.id}
              pending={pending.get(queue.now.id) ?? null}
              itemLimit={fit.limit("now")}
              {...cardProps}
            />
          ) : (
            <div className="kds-focus-clear" role="status">
              <CheckCircle2 size={28} aria-hidden="true" />
              <strong>
                {t(
                  kind === "bar"
                    ? "kds.empty.barClear"
                    : "kds.empty.kitchenClear",
                )}
              </strong>
              <p>{t("kds.focus.clearBody")}</p>
            </div>
          )}
        </section>

        <div
          className={`kds-focus-side${nextYielded ? " no-next" : ""}`}
          data-kds-fit-box="next"
        >
          {/* No room for a preview card: the FILA's first row IS what comes
              next, and an "A SEGUIR 0" above it would contradict the screen. */}
          {!nextYielded && (
            <section
              className="kds-focus-zone is-next"
              aria-label={t("kds.focus.next")}
            >
              <header className="kds-focus-label">
                <strong>{t("kds.focus.next")}</strong>
                <b>{queue.next.length}</b>
              </header>
              {queue.next.map((vm) => (
                <KdsTicketCard
                  key={vm.id}
                  vm={vm}
                  zone="next"
                  busy={busyTicketIds?.has(vm.id) || busyTicketId === vm.id}
                  recent={recentIds.has(vm.id)}
                  selected={selectedTicketId === vm.id}
                  pending={pending.get(vm.id) ?? null}
                  fitItem="next"
                  {...cardProps}
                />
              ))}
            </section>
          )}

          <section
            className="kds-focus-zone is-queue"
            aria-label={t("kds.focus.queueAria")}
          >
            <header className="kds-focus-label">
              <strong>{t("kds.focus.queue")}</strong>
              <b>{countOf(queueRows.length, queue.queue.length)}</b>
            </header>
            {queue.queue.length > 0 && (
              <ol className="kds-focus-queue" data-kds-fit-box="queue">
                {queueRows.map((vm) => (
                  <FocusQueueRow
                    key={vm.id}
                    vm={vm}
                    demo={demo}
                    busy={busyTicketIds?.has(vm.id) || busyTicketId === vm.id}
                    recent={recentIds.has(vm.id)}
                    selected={selectedTicketId === vm.id}
                    pending={pending.get(vm.id) ?? null}
                    permissions={permissions}
                    onAction={onAction}
                    onUndo={onUndo}
                    onSelect={onSelect}
                  />
                ))}
                {queueHidden > 0 && (
                  <li className="kds-focus-more-slot" data-kds-fit-more="queue">
                    <button
                      type="button"
                      className="kds-focus-more"
                      title={t("kds.focus.queueMoreHint")}
                      onClick={() => onOpenView?.("flow")}
                    >
                      {t("kds.focus.queueMore", { count: queueHidden })}
                    </button>
                  </li>
                )}
              </ol>
            )}
          </section>
        </div>
      </div>

      <section className="kds-focus-pass" aria-label={t("kds.focus.passAria")}>
        <header className="kds-focus-label">
          <strong>{t("kds.focus.pass")}</strong>
          <b>{countOf(railShown.length, railOrders.length)}</b>
        </header>
        {railOrders.length === 0 ? (
          <p className="kds-focus-pass-empty">{t("kds.focus.passEmpty")}</p>
        ) : (
          <ul className="kds-focus-rail" data-kds-fit-box="pass">
            {railShown.map((order) => (
              <FocusPassOrder
                key={order.orderId}
                order={order}
                demo={demo}
                pending={pending}
                busy={order.stations.some((station) => busyTicketIds?.has(station.vm.id) || station.vm.id === busyTicketId)}
                selected={order.stations.some((station) => station.vm.id === selectedTicketId)}
                canDeliver={permissions.canDeliver}
                canSignalReady={canSignalReady}
                signalled={signalledOrderIds.has(order.orderId)}
                signalling={signallingOrderId === order.orderId}
                onRelease={onRelease}
                onSignalReady={onSignalReady}
                onUndo={onUndo}
                onFocusTicket={onFocusTicket}
              />
            ))}
            {railHidden > 0 && (
              <li className="kds-focus-pass-more-slot" data-kds-fit-more="pass">
                <button
                  type="button"
                  className="kds-focus-pass-more"
                  title={t("kds.focus.passMoreHint")}
                  onClick={() => onOpenView?.("pass")}
                >
                  {t("kds.focus.passMore", { count: railHidden })}
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
    </div>
  );
}

const ROW_ITEMS_SHOWN = 2;

/** Uma linha da FILA: anel, quem, o que, quanto falta, uma acao. */
function FocusQueueRow({
  vm,
  demo,
  busy,
  recent,
  selected,
  pending,
  permissions,
  onAction,
  onUndo,
  onSelect,
}: {
  vm: KdsTicketVM;
  demo: boolean;
  busy: boolean;
  recent: boolean;
  selected: boolean;
  pending: KdsPendingAction | null;
  permissions: KdsTicketPermissions;
  onAction: (vm: KdsTicketVM, action: "start" | "ready" | "deliver") => void;
  onUndo: (vm: KdsTicketVM) => void;
  onSelect: (ticketId: string) => void;
}) {
  const { t } = useTranslation();
  const now = useKdsNow();
  const remainingMs = vm.deadlineMs - now;
  const late = remainingMs < 0;

  const names = (vm.ticket.items ?? [])
    .filter((item) => !item.orderItem?.cancelledAt)
    .map(
      (item) =>
        `${item.orderItem?.quantity ?? 1}× ${
          item.orderItem?.product?.name ??
          t("kds.ticket.itemFallback", { id: item.orderItemId })
        }`,
    );
  const hidden = Math.max(0, names.length - ROW_ITEMS_SHOWN);
  const summary =
    names.slice(0, ROW_ITEMS_SHOWN).join(" · ") +
    (hidden > 0 ? ` +${hidden}` : "");

  const action =
    vm.status === "OPEN"
      ? ({
          id: "start",
          label: t("kds.card.start"),
          allowed: permissions.canStart,
          Icon: PlayCircle,
        } as const)
      : ({
          id: "ready",
          label: t("kds.card.ready"),
          allowed: permissions.canReady,
          Icon: CheckCircle2,
        } as const);

  return (
    <li
      data-kds-ticket-id={vm.id}
      className={[
        "kds-focus-row",
        // A borda diz o estado, como no cartao: novo azul, em preparo ambar.
        `is-${vm.status.toLowerCase().replace("_", "-")}`,
        late ? "is-late" : "",
        selected ? "is-selected" : "",
        pending ? "is-pending" : "",
        busy ? "is-busy" : "",
        vm.priority ? "is-priority" : "",
        recent ? "is-recent" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-kds-flip={kdsTicketFlipId(vm.id)}
      data-kds-fit-item="queue"
    >
      <button
        type="button"
        className="kds-focus-row-main"
        aria-label={t("kds.card.aria", { code: vm.code, table: vm.tableLabel })}
        onClick={() => onSelect(vm.id)}
      >
        <KdsStatusRing vm={vm} size="sm" />
        <strong className="kds-focus-row-code">{vm.code}</strong>
        <span className="kds-focus-row-table">{vm.tableLabel}</span>
        <span className="kds-focus-row-items">{summary}</span>
        <span className="kds-focus-row-time">
          {late
            ? t("kds.card.overdueBy", { time: formatElapsed(-remainingMs) })
            : t("kds.card.remaining", { time: formatElapsed(remainingMs) })}
        </span>
      </button>
      {pending && !busy ? (
        <button
          type="button"
          className="kds-focus-row-action action-undo"
          onClick={() => onUndo(vm)}
        >
          <Undo2 size={15} aria-hidden="true" />
          {t("kds.card.undoReady", {
            // O desfazer e do aparelho; `now` e a hora do servidor (H3a-1).
            seconds: undoProgress(pending, Date.now()).secondsLeft,
          })}
        </button>
      ) : (
        <button
          type="button"
          className={`kds-focus-row-action action-${action.id}`}
          disabled={busy || !action.allowed || demo}
          title={
            demo
              ? t("kds.card.demoDisabled")
              : !action.allowed
                ? t("kds.ticket.noPermission")
                : undefined
          }
          onPointerDown={emberPointerDown}
          onClick={() => onAction(vm, action.id)}
        >
          <action.Icon size={15} aria-hidden="true" />
          {busy ? t("kds.ticket.updating") : action.label}
        </button>
      )}
    </li>
  );
}

/**
 * Um pedido no trilho do passe. Completo: sai com "Entregar" (e o aviso ao
 * canal quando o pedido precisa dele). Incompleto: diz que praca falta e leva
 * ate ela com um toque.
 */
function FocusPassOrder({
  order,
  demo,
  pending,
  busy,
  selected,
  canDeliver,
  canSignalReady,
  signalled,
  signalling,
  onRelease,
  onSignalReady,
  onUndo,
  onFocusTicket,
}: {
  order: KdsPassOrder;
  demo: boolean;
  pending: Map<string, KdsPendingAction>;
  busy: boolean;
  selected: boolean;
  canDeliver: boolean;
  canSignalReady: boolean;
  signalled: boolean;
  signalling: boolean;
  onRelease: (order: KdsPassOrder) => void;
  onSignalReady: (order: KdsPassOrder) => void;
  onUndo: (vm: KdsTicketVM) => void;
  onFocusTicket: (ticketId: string) => void;
}) {
  const { t } = useTranslation();
  const now = useKdsNow();
  // Todas as pracas sao do MESMO pedido: a primeira comanda ja diz de onde ele
  // veio e ate onde o passe o leva (`kds-pass-release.ts`).
  const release = ticketPassRelease(
    order.stations.length > 0 ? order.stations[0].vm.ticket : undefined,
  );
  const waiting = order.stations.filter((station) => !station.done);
  const pendingStations = order.stations.filter((station) =>
    pending.has(station.vm.id),
  );
  const readyAt = order.stations
    .filter((station) => station.done)
    .reduce((latest, station) => {
      const stamp = station.vm.ticket.readyAt ?? station.vm.ticket.updatedAt;
      const value = stamp ? new Date(stamp).getTime() : 0;
      return Math.max(latest, value);
    }, 0);

  return (
    <li
      className={[
        "kds-focus-pass-order",
        order.complete ? "is-complete" : "",
        order.priority ? "is-priority" : "",
        pendingStations.length > 0 ? "is-pending" : "",
        selected ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-kds-flip={kdsOrderFlipId(order.orderId)}
      data-kds-pass-tickets={order.stations.map((station) => station.vm.id).join(" ")}
      data-kds-fit-item="pass"
    >
      <div className="kds-focus-pass-id">
        <strong>{order.code}</strong>
        <span>{order.tableLabel}</span>
        {order.source !== "internal" && (
          <span
            className={`kds-ticket-source is-${order.source}`}
            title={t("kds.card.sourceTitle")}
          >
            {t(`kds.card.source.${order.source}`)}
          </span>
        )}
      </div>
      <span className="kds-focus-pass-meta">
        {order.complete
          ? readyAt > 0
            ? t("kds.focus.readyFor", { time: formatElapsed(now - readyAt) })
            : t("kds.pass.complete")
          : t("kds.pass.waiting", {
              stations: waiting
                .map((station) => station.stationName)
                .join(", "),
            })}
      </span>
      <div className="kds-focus-pass-actions">
        {pendingStations.length > 0 ? (
          <button
            type="button"
            className="kds-ticket-action action-undo"
            disabled={busy}
            onClick={() => {
              for (const station of pendingStations) onUndo(station.vm);
            }}
          >
            <Undo2 size={16} aria-hidden="true" />
            {t(busy ? "kds.ticket.updating" : "kds.pass.undoRelease")}
          </button>
        ) : order.complete ? (
          <>
            {order.channelReady && canSignalReady && (
              <button
                type="button"
                className="kds-ticket-action action-notify"
                disabled={demo || signalled || signalling}
                title={demo ? t("kds.card.demoDisabled") : undefined}
                onClick={() => onSignalReady(order)}
              >
                <BellRing size={16} aria-hidden="true" />
                {signalled
                  ? t(passNoticeKey(order.source, "channelReadyDone"))
                  : signalling
                    ? t("kds.pass.channelReadySending")
                    : t(passNoticeKey(order.source, "channelReady"))}
              </button>
            )}
            {/* Homologacao do iFood, 11/09/2026: o pedido 6374 chegou aqui com
                "Avisar o iFood" E "Entregue ao salao", e o segundo escondeu o
                despacho. Pedido de canal fica com o aviso e com a faixa do que
                falta; o de salao sai como sempre. */}
            {passReleaseConcludes(release) ? (
              <button
                type="button"
                className="kds-ticket-action action-deliver"
                disabled={demo || busy || !canDeliver}
                title={demo ? t("kds.card.demoDisabled") : undefined}
                onPointerDown={emberPointerDown}
                onClick={() => onRelease(order)}
              >
                <PackageCheck size={16} aria-hidden="true" />
                {kdsPartnerTranslator(t, order.source)(passReleaseLabelKey(release, "card", order.source))}
              </button>
            ) : (
              <span className="kds-pass-awaiting" role="status">
                <CheckCircle2 size={14} aria-hidden="true" />
                {kdsPartnerTranslator(t, order.source)(passReleaseLabelKey(release, "card", order.source))}
              </span>
            )}
          </>
        ) : (
          waiting[0] && (
            <button
              type="button"
              className="kds-focus-pass-link"
              onClick={() => onFocusTicket(waiting[0].vm.id)}
            >
              <CircleDashed size={14} aria-hidden="true" />
              {waiting[0].stationName}
            </button>
          )
        )}
      </div>
    </li>
  );
}
