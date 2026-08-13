import { Database, Radio, Wifi, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { formatDateTime } from "../../ui/formatters";
import type { LiveConnectionState } from "./LiveShiftChip";
import "./shell-signal-strip.css";

export function ShellSignalStrip({
  networkOnline,
  eventState,
  dataState,
  dataUpdatedAt,
}: {
  networkOnline: boolean;
  eventState: LiveConnectionState;
  dataState?: RemoteDataState;
  dataUpdatedAt?: number;
}) {
  const { t } = useTranslation();
  const eventLabel: Record<LiveConnectionState, string> = {
    connected: t("shell.signals.eventsConnected"),
    syncing: t("shell.signals.eventsSyncing"),
    degraded: t("shell.signals.eventsDegraded"),
    offline: t("shell.signals.eventsOffline"),
    error: t("shell.signals.eventsError"),
  };
  const dataLabel: Record<RemoteDataState, string> = {
    "initial-loading": t("shell.signals.dataLoading"),
    "ready-empty": t("shell.signals.dataConfirmed"),
    ready: t("shell.signals.dataConfirmed"),
    "stale-refetch": t("shell.signals.dataStale"),
    "offline-stale": t("shell.signals.dataOfflineCache"),
    failed: t("shell.signals.dataFailed"),
    unavailable: t("shell.signals.dataUnavailable"),
  };

  let updatedLabel: string | undefined;
  if (dataUpdatedAt && Number.isFinite(dataUpdatedAt)) {
    updatedLabel = formatDateTime(dataUpdatedAt);
  }

  return (
    <div
      className="shell-signal-strip"
      role="group"
      aria-label={t("shell.signals.aria")}
    >
      <span
        className={`shell-signal ${networkOnline ? "is-ok" : "is-bad"}`}
        data-signal="network"
      >
        {networkOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
        <span>
          <small>{t("shell.signals.network")}</small>
          <b>
            {networkOnline
              ? t("shell.signals.networkOnline")
              : t("shell.signals.networkOffline")}
          </b>
        </span>
      </span>
      <span className={`shell-signal is-${eventState}`} data-signal="events">
        <Radio size={13} />
        <span>
          <small>{t("shell.signals.events")}</small>
          <b>{eventLabel[eventState]}</b>
        </span>
      </span>
      <span
        className={`shell-signal is-${dataState ?? "unknown"}`}
        data-signal="data"
        title={
          updatedLabel
            ? t("shell.signals.dataUpdatedAt", {
                timestamp: updatedLabel,
              })
            : undefined
        }
      >
        <Database size={13} />
        <span>
          <small>{t("shell.signals.data")}</small>
          <b>
            {dataState ? dataLabel[dataState] : t("shell.signals.dataUnknown")}
          </b>
        </span>
      </span>
    </div>
  );
}
