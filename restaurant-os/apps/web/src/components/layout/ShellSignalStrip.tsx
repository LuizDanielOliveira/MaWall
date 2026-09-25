import { Database, Radio, Wifi, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { formatDateTime } from "../../ui/formatters";
import type { LiveConnectionState } from "./LiveShiftChip";
import "./shell-signal-strip.css";

/**
 * Janela de histerese do rebaixamento para "stale-refetch": um poll saudavel
 * de qualquer fonte nao deve piscar "Atualizacao pendente" no chip a cada
 * refetch. A frente kernel-stale ja elimina a maior parte do pisca na origem;
 * esta janela cobre o refetch legitimo pos-expiracao.
 */
const STALE_DOWNGRADE_HYSTERESIS_MS = 2000;

/**
 * Histerese SO de exibicao sobre o resultado agregado que o AppShell entrega
 * via `dataState`: o rebaixamento para "stale-refetch" precisa de ~2s
 * continuos nesse estado antes de aparecer; failed/unavailable/offline-stale/
 * initial-loading passam imediatos, assim como a volta para ready. O kernel de
 * estados remotos e o updatedAt/title seguem sem debounce — muda apenas o
 * instante em que o chip troca rotulo e cor (ambos derivam do MESMO estado
 * retornado aqui).
 */
function useSettledDataState(
  dataState?: RemoteDataState,
): RemoteDataState | undefined {
  const [settled, setSettled] = useState(dataState);

  useEffect(() => {
    if (dataState === "stale-refetch") {
      // So promove o rebaixamento se ele se sustentar pela janela inteira;
      // qualquer transicao antes disso cancela o timer no cleanup e o chip
      // nem chega a piscar.
      const timer = window.setTimeout(() => {
        setSettled("stale-refetch");
      }, STALE_DOWNGRADE_HYSTERESIS_MS);
      return () => window.clearTimeout(timer);
    }
    setSettled(dataState);
    return undefined;
  }, [dataState]);

  // Fora do rebaixamento em espera, o estado atual passa imediato — inclusive
  // no render anterior ao commit do efeito (falha nunca espera a histerese).
  return dataState === "stale-refetch" ? settled : dataState;
}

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
  // Rotulo e classe is-* derivam do MESMO estado com histerese; o title de
  // updatedAt continua lendo a prop crua, sem debounce.
  const settledDataState = useSettledDataState(dataState);
  // Leitor de tela: a barra do MaWall Desktop deixou de anunciar a rede (ela
  // repetia este sinal), entao o painel anuncia so a MUDANCA de rede — nunca
  // na montagem. A regiao fica FORA da faixa, que some em telas estreitas.
  const [networkAnnouncement, setNetworkAnnouncement] = useState("");
  const previousNetworkOnline = useRef(networkOnline);
  useEffect(() => {
    if (previousNetworkOnline.current === networkOnline) return;
    previousNetworkOnline.current = networkOnline;
    setNetworkAnnouncement(
      networkOnline
        ? t("shell.signals.announceOnline")
        : t("shell.signals.announceOffline"),
    );
  }, [networkOnline, t]);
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
    forbidden: t("shell.signals.dataForbidden"),
  };

  let updatedLabel: string | undefined;
  if (dataUpdatedAt && Number.isFinite(dataUpdatedAt)) {
    updatedLabel = formatDateTime(dataUpdatedAt);
  }

  return (
    <>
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
          className={`shell-signal is-${settledDataState ?? "unknown"}`}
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
              {settledDataState
                ? dataLabel[settledDataState]
                : t("shell.signals.dataUnknown")}
            </b>
          </span>
        </span>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {networkAnnouncement}
      </span>
    </>
  );
}
