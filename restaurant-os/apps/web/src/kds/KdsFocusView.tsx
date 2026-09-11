import {
  BellRing,
  CheckCircle2,
  CircleDashed,
  PackageCheck,
  PlayCircle,
  Undo2,
} from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { emberPointerDown } from "../ui/press-ember";
import { useKdsNow } from "./kds-clock";
import { KdsStatusRing } from "./KdsFocusBits";
import {
  buildFocusQueue,
  formatElapsed,
  type KdsKind,
  type KdsMode,
  type KdsPassOrder,
  type KdsTicketVM,
} from "./kds-model";
import { undoProgress, type KdsPendingAction } from "./kds-pending";
import {
  passReleaseConcludes,
  passReleaseLabelKey,
  ticketPassRelease,
} from "./kds-pass-release";
import { KdsTicketCard, type KdsTicketPermissions } from "./KdsTicketCard";

/**
 * FOCO (07/09/2026). O quadro de tres colunas obrigava o cozinheiro a
 * procurar o cartao de novo a cada toque e nao dizia qual ticket vence
 * primeiro. Aqui a tela responde "o que eu faco agora?":
 *
 * 1. Uma fila so, por prazo (a ordem ja vem de `sortTicketVMs`: atrasado >
 *    prioridade > prazo). Novo e em preparo convivem nela.
 * 2. Tres alturas: AGORA (grande), A SEGUIR (dois, medios), FILA (uma linha
 *    por ticket). Quando o AGORA sai, o proximo sobe.
 * 3. Status e anel, nao coluna: o ticket nao muda de lugar ao avancar.
 * 4. So sai da fila quem sai da cozinha: PRONTO vai para o trilho "No passe";
 *    ENTREGUE tira dali. O historico mora numa gaveta, nunca na tela.
 */

type KdsFocusViewProps = {
  /** Fila ja filtrada e ordenada pelo board. */
  filtered: KdsTicketVM[];
  passOrders: KdsPassOrder[];
  kind: KdsKind;
  mode: KdsMode;
  demo: boolean;
  busyTicketId: string | null;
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
  onRelease: (order: KdsPassOrder) => void;
  onSignalReady: (order: KdsPassOrder) => void;
  onFocusTicket: (ticketId: string) => void;
};

export function KdsFocusView({
  filtered,
  passOrders,
  kind,
  mode,
  demo,
  busyTicketId,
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
  onRelease,
  onSignalReady,
  onFocusTicket,
}: KdsFocusViewProps) {
  const { t } = useTranslation();
  const queue = useMemo(() => buildFocusQueue(filtered), [filtered]);

  // Pedidos com pelo menos uma praca PRONTA dentro do recorte atual (a praca
  // fixada num monitor nao pode ver o passe das outras).
  const railOrders = useMemo(() => {
    const readyIds = new Set(queue.pass.map((vm) => vm.id));
    return passOrders.filter((order) =>
      order.stations.some((station) => readyIds.has(station.vm.id)),
    );
  }, [passOrders, queue.pass]);

  const cardProps = {
    kind,
    mode,
    demo,
    permissions,
    onAction,
    onUndo,
    onItemReady,
    onSelect,
  };

  return (
    <div className={`kds-focus mode-${mode}`}>
      <div className="kds-focus-zones">
        <section
          className="kds-focus-zone is-now"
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
              busy={busyTicketId === queue.now.id}
              recent={recentIds.has(queue.now.id)}
              selected={selectedTicketId === queue.now.id}
              pending={pending.get(queue.now.id) ?? null}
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

        <div className="kds-focus-side">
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
                busy={busyTicketId === vm.id}
                recent={recentIds.has(vm.id)}
                selected={selectedTicketId === vm.id}
                pending={pending.get(vm.id) ?? null}
                {...cardProps}
              />
            ))}
          </section>

          <section
            className="kds-focus-zone is-queue"
            aria-label={t("kds.focus.queueAria")}
          >
            <header className="kds-focus-label">
              <strong>{t("kds.focus.queue")}</strong>
              <b>{queue.queue.length}</b>
            </header>
            {queue.queue.length > 0 && (
              <ol className="kds-focus-queue">
                {queue.queue.map((vm) => (
                  <FocusQueueRow
                    key={vm.id}
                    vm={vm}
                    demo={demo}
                    busy={busyTicketId === vm.id}
                    selected={selectedTicketId === vm.id}
                    pending={pending.get(vm.id) ?? null}
                    permissions={permissions}
                    onAction={onAction}
                    onUndo={onUndo}
                    onSelect={onSelect}
                  />
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>

      <section className="kds-focus-pass" aria-label={t("kds.focus.passAria")}>
        <header className="kds-focus-label">
          <strong>{t("kds.focus.pass")}</strong>
          <b>{railOrders.length}</b>
        </header>
        {railOrders.length === 0 ? (
          <p className="kds-focus-pass-empty">{t("kds.focus.passEmpty")}</p>
        ) : (
          <ul className="kds-focus-rail">
            {railOrders.map((order) => (
              <FocusPassOrder
                key={order.orderId}
                order={order}
                demo={demo}
                pending={pending}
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
        late ? "is-late" : "",
        selected ? "is-selected" : "",
        pending ? "is-pending" : "",
        busy ? "is-busy" : "",
        vm.priority ? "is-priority" : "",
      ]
        .filter(Boolean)
        .join(" ")}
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
      {pending ? (
        <button
          type="button"
          className="kds-focus-row-action action-undo"
          onClick={() => onUndo(vm)}
        >
          <Undo2 size={15} aria-hidden="true" />
          {t("kds.card.undoReady", {
            seconds: undoProgress(pending, now).secondsLeft,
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
      ]
        .filter(Boolean)
        .join(" ")}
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
            onClick={() => {
              for (const station of pendingStations) onUndo(station.vm);
            }}
          >
            <Undo2 size={16} aria-hidden="true" />
            {t("kds.pass.undoRelease")}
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
                  ? t("kds.pass.channelReadyDone")
                  : signalling
                    ? t("kds.pass.channelReadySending")
                    : t("kds.pass.channelReady")}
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
                disabled={demo || !canDeliver}
                title={demo ? t("kds.card.demoDisabled") : undefined}
                onPointerDown={emberPointerDown}
                onClick={() => onRelease(order)}
              >
                <PackageCheck size={16} aria-hidden="true" />
                {t(passReleaseLabelKey(release))}
              </button>
            ) : (
              <span className="kds-pass-awaiting" role="status">
                <CheckCircle2 size={14} aria-hidden="true" />
                {t(passReleaseLabelKey(release))}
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
