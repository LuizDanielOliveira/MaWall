import "./live-shift-locale";
import { useQuery } from "@tanstack/react-query";
import { Activity, DoorClosed, DoorOpen, RefreshCw, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../auth/permissions";
import { useAuth } from "../../auth/use-auth";
import { api, type ShiftSummary } from "../../lib/api";
import { formatCurrency, formatElapsed, formatTime, formatTimeWithSeconds, minutesSince } from "../../ui/formatters";
import type { LiveConnectionState } from "./LiveShiftChip";
import { shiftAverageTicketCents, shiftChannelRows, shiftPaymentRows } from "./live-shift-resumo";

/** Shift details are downloaded when the operator opens the chip. */
export default function LiveShiftDetails({ hasOpenShift, shiftOpenedAt, openedByName, openRegistersCount, cashStatusLabel, connection, stateLabel, lastEventAt, transport, isDown, disconnectReason, syncBusy, handleSyncNow, closePopover, onViewActivity, onReconnect, canCloseShift, shiftKnown, onGoToCash, token, canViewOrders, shiftSummary }: {
  hasOpenShift: boolean; shiftOpenedAt: string | null; openedByName: string | null;
  openRegistersCount: number; cashStatusLabel: string | null;
  connection: LiveConnectionState; stateLabel: string; lastEventAt: string | null;
  transport: string | null; isDown: boolean; disconnectReason: string | null; syncBusy: boolean;
  handleSyncNow: () => Promise<void>; closePopover: (restoreFocus: boolean) => void;
  onViewActivity: () => void; onReconnect: () => void; canCloseShift: boolean; shiftKnown: boolean; onGoToCash: () => void;
  token?: string | null; canViewOrders?: boolean; shiftSummary?: ShiftSummary | null;
}) {
  const { t } = useTranslation();
  // O RESUMO SE SERVE SOZINHO. O chip que abre este painel mora no pedaco que
  // toda rota baixa, e a de Configuracoes esta a centesimos do teto de bytes:
  // por isso a sessao, a permissao de ver pedidos e os totais do turno sao
  // lidos AQUI (este modulo so chega por import()), e o chip nao muda. As
  // props ficam para quem quiser forcar um valor (os testes).
  const auth = useAuth();
  const { can } = usePermissions();
  const sessionToken = token ?? auth.token;
  const mayViewOrders = canViewOrders ?? can("order.view");
  // Este componente desmonta quando o painel fecha: o valor volta escondido
  // a cada abertura, sem guardar nada no navegador.
  const [showValues, setShowValues] = useState(false);
  const shiftOpen = hasOpenShift && Boolean(shiftOpenedAt);
  // A mesma chave do chip (`["shift-current"]`): o retrato ja esta em cache e
  // abrir o painel o renova, entao os numeros sao os de agora.
  const shiftQuery = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(sessionToken as string),
    enabled: Boolean(sessionToken && shiftOpen && shiftSummary === undefined),
    retry: false,
  });
  const summary = shiftSummary === undefined ? (shiftQuery.data ?? null) : shiftSummary;
  const totals = shiftOpen ? (summary?.totals ?? null) : null;
  // Pedidos por canal desde a abertura do turno. So busca com o painel aberto
  // (este modulo e preguicoso) e com permissao de ver pedidos; falha omite as
  // barras sem aviso.
  const channelQuery = useQuery({
    queryKey: ["orders", "summary", "shift", shiftOpenedAt],
    queryFn: () => api.ordersSummary(sessionToken as string, { from: shiftOpenedAt as string }),
    enabled: Boolean(sessionToken && mayViewOrders && shiftOpen),
    staleTime: 30_000,
    retry: false,
  });
  const channelRows = mayViewOrders && shiftOpen && !channelQuery.isError
    ? shiftChannelRows(channelQuery.data?.byOrigin)
    : [];
  const paymentRows = totals ? shiftPaymentRows(summary?.payments) : [];
  const averageTicketCents = totals ? shiftAverageTicketCents(totals) : null;
  const channelLabel = {
    ifood: t("shiftSummary.channelIfood"),
    publicLink: t("shiftSummary.channelPublicLink"),
    internal: t("shiftSummary.channelInternal"),
    ninetynine: t("shiftSummary.channelNinetynine"),
  };
  const paymentLabel = {
    pix: t("shiftSummary.paymentPix"),
    credit: t("shiftSummary.paymentCredit"),
    debit: t("shiftSummary.paymentDebit"),
    cash: t("shiftSummary.paymentCash"),
  };
  return <>
          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionShift")}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionShift")}
            </h3>
            {hasOpenShift && shiftOpenedAt ? (
              <div className="lsc-rows">
                <div className="lsc-row">
                  <span>
                    {t("shell.live.openedAt")}
                  </span>
                  <strong>{formatTime(shiftOpenedAt)}</strong>
                </div>
                {openedByName && (
                  <div className="lsc-row">
                    <span>
                      {t("shell.live.openedBy")}
                    </span>
                    <strong>{openedByName}</strong>
                  </div>
                )}
                <div className="lsc-row">
                  <span>
                    {t("shell.live.duration")}
                  </span>
                  <strong>{formatElapsed(minutesSince(shiftOpenedAt))}</strong>
                </div>
                <div className="lsc-row">
                  <span>
                    {t("shell.live.openRegisters")}
                  </span>
                  <strong>{openRegistersCount}</strong>
                </div>
                {cashStatusLabel && (
                  <div className="lsc-row">
                    <span>
                      {t("shell.live.cashRegister")}
                    </span>
                    <strong>{cashStatusLabel}</strong>
                  </div>
                )}
              </div>
            ) : (
              <div className="lsc-empty">
                <strong>
                  {t("shell.live.emptyShift")}
                </strong>
                <small>
                  {t("shell.live.emptyShiftHint")}
                </small>
              </div>
            )}
          </section>

          {totals && (
            <section
              className="lsc-section"
              aria-label={t("shiftSummary.sectionOrders")}
            >
              <h3 className="lsc-kicker">
                {t("shiftSummary.sectionOrders")}
              </h3>
              <p className="lsc-orders-line">
                {t("shiftSummary.ordersLine", {
                  orders: t("shiftSummary.ordersCount", { count: totals.ordersCount }),
                  cancelled: t("shiftSummary.cancelledCount", { count: totals.cancelledOrdersCount }),
                })}
              </p>
              {channelRows.length > 0 && (
                <ul className="lsc-channels">
                  {channelRows.map((row) => (
                    <li key={row.key} className="lsc-channel">
                      <span className="lsc-channel-name">{channelLabel[row.key]}</span>
                      <span className="lsc-bar" aria-hidden="true">
                        <span
                          className="lsc-bar-fill"
                          style={{ transform: `scaleX(${row.share})` }}
                        />
                      </span>
                      <strong className="lsc-num">{row.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
              <div className="lsc-rows lsc-sales">
                <div className="lsc-row">
                  <span>
                    {t("shiftSummary.salesLabel")}
                  </span>
                  {showValues ? (
                    <strong className="lsc-num">{formatCurrency(totals.salesCents)}</strong>
                  ) : (
                    <strong className="lsc-num" aria-label={t("shiftSummary.valuesHiddenAria")}>
                      {t("shiftSummary.valuesHidden")}
                    </strong>
                  )}
                </div>
                {showValues && paymentRows.map((row) => (
                  <div key={row.key} className="lsc-row lsc-row-sub">
                    <span>{paymentLabel[row.key]}</span>
                    <strong className="lsc-num">{formatCurrency(row.amountCents)}</strong>
                  </div>
                ))}
                {showValues && averageTicketCents !== null && (
                  <div className="lsc-row lsc-row-sub">
                    <span>
                      {t("shiftSummary.averageTicket")}
                    </span>
                    <strong className="lsc-num">{formatCurrency(averageTicketCents)}</strong>
                  </div>
                )}
                <button
                  type="button"
                  className="lsc-reveal"
                  aria-pressed={showValues}
                  onClick={() => setShowValues((value) => !value)}
                >
                  {showValues
                    ? t("shiftSummary.hideValues")
                    : t("shiftSummary.showValues")}
                </button>
              </div>
            </section>
          )}

          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionConnection")}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionConnection")}
            </h3>
            <div className="lsc-rows">
              <div className="lsc-row">
                <span>
                  {t("shell.live.connectionState")}
                </span>
                <strong className="lsc-conn-state" data-state={connection}>
                  {stateLabel}
                </strong>
              </div>
              <div className="lsc-row">
                <span>
                  {t("shell.live.lastUpdate")}
                </span>
                <strong>
                  {lastEventAt
                    ? formatTimeWithSeconds(lastEventAt)
                    : t("shell.live.noEvents")}
                </strong>
              </div>
              {transport && (
                <div className="lsc-row">
                  <span>
                    {t("shell.live.transport")}
                  </span>
                  <strong>{transport}</strong>
                </div>
              )}
              {isDown && disconnectReason && (
                <p className="lsc-reason">
                  {t("shell.live.reason")}:{" "}
                  {disconnectReason}
                </p>
              )}
            </div>
          </section>

          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionActions")}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionActions")}
            </h3>
            <div className="lsc-actions">
              <button
                type="button"
                className="lsc-action"
                onClick={() => void handleSyncNow()}
                disabled={syncBusy}
              >
                <RefreshCw
                  size={16}
                  className={syncBusy ? "is-spinning" : undefined}
                  aria-hidden="true"
                />
                {syncBusy
                  ? t("shell.live.syncBusy")
                  : t("shell.live.syncNow")}
              </button>
              <button
                type="button"
                className="lsc-action"
                onClick={() => {
                  closePopover(false);
                  onViewActivity();
                }}
              >
                <Activity size={16} aria-hidden="true" />
                {t("shell.live.viewActivity")}
              </button>
              {isDown && (
                <button
                  type="button"
                  className="lsc-action"
                  onClick={onReconnect}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  {t("shell.live.retry")}
                </button>
              )}
            </div>
          </section>

          {canCloseShift && shiftKnown && (
            <footer className="lsc-foot">
              <button
                type="button"
                className="lsc-shift-action"
                data-variant={hasOpenShift ? "close" : "open"}
                onClick={() => {
                  closePopover(false);
                  onGoToCash();
                }}
              >
                {hasOpenShift ? (
                  <DoorClosed size={16} aria-hidden="true" />
                ) : (
                  <DoorOpen size={16} aria-hidden="true" />
                )}
                {hasOpenShift
                  ? t("shell.live.closeShift")
                  : t("shell.live.openShift")}
              </button>
            </footer>
          )}
  </>;
}
