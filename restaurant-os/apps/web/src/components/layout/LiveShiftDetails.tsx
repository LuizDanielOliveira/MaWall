import { Activity, DoorClosed, DoorOpen, RefreshCw, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatElapsed, formatTime, formatTimeWithSeconds, minutesSince } from "../../ui/formatters";
import type { LiveConnectionState } from "./LiveShiftChip";

/** Shift details are downloaded when the operator opens the chip. */
export default function LiveShiftDetails({ hasOpenShift, shiftOpenedAt, openedByName, openRegistersCount, cashStatusLabel, connection, stateLabel, lastEventAt, transport, isDown, disconnectReason, syncBusy, handleSyncNow, closePopover, onViewActivity, onReconnect, canCloseShift, shiftKnown, onGoToCash }: {
  hasOpenShift: boolean; shiftOpenedAt: string | null; openedByName: string | null;
  openRegistersCount: number; cashStatusLabel: string | null;
  connection: LiveConnectionState; stateLabel: string; lastEventAt: string | null;
  transport: string | null; isDown: boolean; disconnectReason: string | null; syncBusy: boolean;
  handleSyncNow: () => Promise<void>; closePopover: (restoreFocus: boolean) => void;
  onViewActivity: () => void; onReconnect: () => void; canCloseShift: boolean; shiftKnown: boolean; onGoToCash: () => void;
}) {
  const { t } = useTranslation();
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
