import {
  BellRing,
  CheckCircle2,
  CircleDashed,
  Send,
  Timer,
  Undo2,
} from "lucide-react";
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { kdsPartnerTranslator } from "../lib/channel-origin.js";
import type { KdsMode, KdsPassOrder } from "./kds-model";
import type { KdsPendingAction } from "./KdsTicketCard";
import { kdsOrderFlipId } from "./kds-motion";
import { useKdsMotion } from "./use-kds-motion";
import {
  passReleaseConcludes,
  passReleaseLabelKey,
  ticketPassRelease,
} from "./kds-pass-release";

/*
 * O AVISO AO PARCEIRO COM O ARTIGO DELE (15/11/2026): "Avisar a 99Food" e
 * "99Food avisada". O tradutor de parceiro so trocava o nome e errava o
 * artigo. A chave sai da fonte do pedido; fora da 99Food e a de sempre, e o
 * iFood le exatamente as frases de antes. O mesmo em `KdsFocusView`.
 */
function passNoticeKey(
  source: KdsPassOrder["source"],
  key: "channelReady" | "channelReadyDone",
): string {
  return source === "ninetyNineFood"
    ? `kds.pass.ninetyNineFood.${key}`
    : `kds.pass.${key}`;
}

/**
 * Visão do passe: um pedido por cartão, com o estado de cada praça. O pedido
 * conserva as praças carregadas do pedido; a API valida a conclusão final.
 */
export function KdsPassView({
  orders,
  mode,
  demo,
  pending,
  canDeliver,
  canSignalReady,
  signalledOrderIds,
  signallingOrderId,
  onSignalReady,
  onRelease,
  onUndo,
  onFocusTicket,
  busyTicketId = null,
  busyTicketIds,
  layoutKey = "",
}: {
  orders: KdsPassOrder[];
  mode: KdsMode;
  demo: boolean;
  pending: Map<string, KdsPendingAction>;
  canDeliver: boolean;
  /** `order.notify_ready`: dispara o readyToPickup do canal pelo passe. */
  canSignalReady: boolean;
  /** Pedidos cujo sinal já saiu nesta sessão — avisar duas vezes chama o cliente duas vezes. */
  signalledOrderIds: ReadonlySet<string>;
  signallingOrderId: string | null;
  onSignalReady: (order: KdsPassOrder) => void;
  onRelease: (order: KdsPassOrder) => void;
  onUndo: (vm: KdsPassOrder["stations"][number]["vm"]) => void;
  onFocusTicket: (ticketId: string) => void;
  busyTicketId?: string | null;
  busyTicketIds?: ReadonlySet<string>;
  layoutKey?: string;
}) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tickets = useMemo(
    () =>
      orders.flatMap((order) => order.stations.map((station) => station.vm)),
    [orders],
  );
  useKdsMotion(rootRef, {
    tickets,
    pending,
    busyTicketId,
    layoutKey: `pass|${mode}|${layoutKey}`,
    settled: true,
  });

  if (orders.length === 0) {
    return (
      <div className="kds-filtered-empty">
        <strong>{t("kds.pass.emptyTitle")}</strong>
        <p>{t("kds.pass.emptyBody")}</p>
      </div>
    );
  }

  return (
    <div className={`kds-pass mode-${mode}`} ref={rootRef}>
      {orders.map((order) => {
        const waiting = order.stations.filter((station) => !station.done);
        const pendingStations = order.stations.filter((station) =>
          pending.has(station.vm.id),
        );
        const releasing = pendingStations.length > 0;
        const busy = order.stations.some(
          (station) => (busyTicketIds?.has(station.vm.id) || station.vm.id === busyTicketId),
        );
        // Ate onde o passe leva o pedido: canal para em PRONTO (11/09/2026).
        const release = ticketPassRelease(
          order.stations.length > 0 ? order.stations[0].vm.ticket : undefined,
        );

        return (
          <article
            key={order.orderId}
            className={`kds-pass-order${order.complete ? " is-complete" : ""}${order.priority ? " is-priority" : ""}`}
            data-kds-flip={kdsOrderFlipId(order.orderId)}
            aria-busy={busy || signallingOrderId === order.orderId || undefined}
            data-kds-pass-tickets={order.stations
              .map((station) => station.vm.id)
              .join(" ")}
          >
            <header className="kds-pass-head">
              <strong className="kds-pass-code">{order.code}</strong>
              <span className="kds-pass-table">{order.tableLabel}</span>
              {/* No passe a origem decide o GESTO: entregar a sacola ao
                  motoboy do parceiro nao e chamar o cliente que pediu pelo
                  link. Sem o selo, os dois pedidos saem iguais daqui. */}
              {order.source !== "internal" && (
                <span
                  className={`kds-ticket-source is-${order.source}`}
                  title={t("kds.card.sourceTitle")}
                >
                  {t(`kds.card.source.${order.source}`)}
                </span>
              )}
              <span className="kds-pass-progress">
                {t("kds.card.stationsProgress", {
                  done: order.doneCount,
                  total: order.totalCount,
                })}
              </span>
            </header>

            {order.allergy && (
              <p className="kds-ticket-band is-allergy">{order.allergy}</p>
            )}

            <ul className="kds-pass-stations">
              {order.stations.map((station) => (
                <li
                  key={station.vm.id}
                  className={
                    station.done ? "is-done" : station.active ? "is-active" : ""
                  }
                >
                  <button
                    type="button"
                    className="kds-pass-station-link"
                    aria-label={`${t("kds.panel.aria")} · ${order.code} · ${station.stationName}`}
                    onClick={() => onFocusTicket(station.vm.id)}
                  >
                    {station.done ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : station.active ? (
                      <Timer size={16} aria-hidden="true" />
                    ) : (
                      <CircleDashed size={16} aria-hidden="true" />
                    )}
                    <strong>{station.stationName}</strong>
                    <span>
                      {(station.vm.ticket.items ?? [])
                        .map(
                          (item) =>
                            `${item.orderItem?.quantity ?? 1}× ${item.orderItem?.product?.name ?? "—"}`,
                        )
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <footer className="kds-pass-foot">
              {order.complete ? (
                releasing ? (
                  <button
                    type="button"
                    className="kds-ticket-action action-undo"
                    disabled={busy}
                    onClick={() => {
                      for (const station of pendingStations) onUndo(station.vm);
                    }}
                  >
                    <Undo2 size={18} aria-hidden="true" />
                    {t(busy ? "kds.ticket.updating" : "kds.pass.undoRelease")}
                  </button>
                ) : (
                  <>
                    <span className="kds-pass-state is-complete" role="status">
                      {t("kds.pass.complete")}
                    </span>
                    {/* readyToPickup DO PASSE: quem produziu é quem sabe que
                        ficou pronto. Sem este botão o sinal — obrigatório em
                        retirada — só existia no painel de pedidos, atrás de
                        uma permissão que a cozinha não tem. */}
                    {order.channelReady && canSignalReady && (
                      <button
                        type="button"
                        className="kds-ticket-action action-notify"
                        disabled={
                          demo ||
                          busy ||
                          signalledOrderIds.has(order.orderId) ||
                          signallingOrderId === order.orderId
                        }
                        title={demo ? t("kds.card.demoDisabled") : undefined}
                        onClick={() => onSignalReady(order)}
                      >
                        <BellRing size={18} aria-hidden="true" />
                        {signalledOrderIds.has(order.orderId)
                          ? t(passNoticeKey(order.source, "channelReadyDone"))
                          : signallingOrderId === order.orderId
                            ? t("kds.pass.channelReadySending")
                            : t(passNoticeKey(order.source, "channelReady"))}
                      </button>
                    )}
                    {passReleaseConcludes(release) ? (
                      <button
                        type="button"
                        className="kds-ticket-action action-deliver"
                        disabled={demo || busy || !canDeliver}
                        title={demo ? t("kds.card.demoDisabled") : undefined}
                        onClick={() => onRelease(order)}
                      >
                        <Send size={18} aria-hidden="true" />
                        {kdsPartnerTranslator(t, order.source)(passReleaseLabelKey(release, "pass", order.source))}
                      </button>
                    ) : (
                      <span className="kds-pass-awaiting" role="status">
                        <CheckCircle2 size={16} aria-hidden="true" />
                        {kdsPartnerTranslator(t, order.source)(passReleaseLabelKey(release, "pass", order.source))}
                      </span>
                    )}
                  </>
                )
              ) : (
                <span className="kds-pass-state">
                  {t("kds.pass.waiting", {
                    stations: waiting
                      .map((station) => station.stationName)
                      .join(", "),
                  })}
                </span>
              )}
            </footer>
          </article>
        );
      })}
    </div>
  );
}
