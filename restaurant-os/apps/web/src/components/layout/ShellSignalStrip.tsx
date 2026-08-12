import { Database, Radio, Wifi, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RemoteDataState } from "../../lib/remote-data-state";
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
  const { t, i18n } = useTranslation();
  const eventLabel: Record<LiveConnectionState, string> = {
    connected: t("shell.signals.eventsConnected", {
      defaultValue: "Conectados",
    }),
    syncing: t("shell.signals.eventsSyncing", {
      defaultValue: "Conectando",
    }),
    degraded: t("shell.signals.eventsDegraded", {
      defaultValue: "Degradados",
    }),
    offline: t("shell.signals.eventsOffline", { defaultValue: "Offline" }),
    error: t("shell.signals.eventsError", { defaultValue: "Falha" }),
  };
  const dataLabel: Record<RemoteDataState, string> = {
    "initial-loading": t("shell.signals.dataLoading", {
      defaultValue: "Carregando",
    }),
    "ready-empty": t("shell.signals.dataConfirmed", {
      defaultValue: "Confirmados",
    }),
    ready: t("shell.signals.dataConfirmed", {
      defaultValue: "Confirmados",
    }),
    "stale-refetch": t("shell.signals.dataStale", {
      defaultValue: "Desatualizados",
    }),
    "offline-stale": t("shell.signals.dataOfflineCache", {
      defaultValue: "Cache offline",
    }),
    failed: t("shell.signals.dataFailed", { defaultValue: "Falharam" }),
    unavailable: t("shell.signals.dataUnavailable", {
      defaultValue: "Indisponíveis",
    }),
  };

  let updatedLabel: string | undefined;
  if (dataUpdatedAt && Number.isFinite(dataUpdatedAt)) {
    try {
      updatedLabel = new Intl.DateTimeFormat(i18n.language, {
        dateStyle: "short",
        timeStyle: "medium",
      }).format(new Date(dataUpdatedAt));
    } catch {
      updatedLabel = new Date(dataUpdatedAt).toLocaleString();
    }
  }

  return (
    <div
      className="shell-signal-strip"
      role="group"
      aria-label={t("shell.signals.aria", {
        defaultValue: "Saúde independente de rede, eventos e dados",
      })}
    >
      <span
        className={`shell-signal ${networkOnline ? "is-ok" : "is-bad"}`}
        data-signal="network"
      >
        {networkOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
        <span>
          <small>{t("shell.signals.network", { defaultValue: "Rede" })}</small>
          <b>
            {networkOnline
              ? t("shell.signals.networkOnline", { defaultValue: "Disponível" })
              : t("shell.signals.networkOffline", { defaultValue: "Sem rede" })}
          </b>
        </span>
      </span>
      <span className={`shell-signal is-${eventState}`} data-signal="events">
        <Radio size={13} />
        <span>
          <small>
            {t("shell.signals.events", { defaultValue: "Eventos" })}
          </small>
          <b>{eventLabel[eventState]}</b>
        </span>
      </span>
      <span
        className={`shell-signal is-${dataState ?? "unknown"}`}
        data-signal="data"
        title={
          updatedLabel
            ? t("shell.signals.dataUpdatedAt", {
                defaultValue: "Dados confirmados em {{timestamp}}",
                timestamp: updatedLabel,
              })
            : undefined
        }
      >
        <Database size={13} />
        <span>
          <small>{t("shell.signals.data", { defaultValue: "Dados" })}</small>
          <b>
            {dataState
              ? dataLabel[dataState]
              : t("shell.signals.dataUnknown", {
                  defaultValue: "Não observados",
                })}
          </b>
        </span>
      </span>
    </div>
  );
}
