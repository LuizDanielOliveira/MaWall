import {
  AlertTriangle,
  CloudOff,
  LoaderCircle,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  createRetryGate,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import "./remote-data-boundary.css";

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  return online;
}

function formatUpdatedAt(value: number, locale: string): string | null {
  if (!value || !Number.isFinite(value)) return null;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

export function RemoteDataBoundary({
  state,
  updatedAt = 0,
  onRetry,
  surface,
  empty,
  blockInteractionWhenStale = false,
  children,
}: {
  state: RemoteDataState;
  updatedAt?: number;
  onRetry?: () => Promise<unknown> | unknown;
  surface?: string;
  empty?: ReactNode;
  blockInteractionWhenStale?: boolean;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const gate = useRef(createRetryGate());
  const [retrying, setRetrying] = useState(false);
  const timestamp = formatUpdatedAt(updatedAt, i18n.language);
  const stale = state === "stale-refetch" || state === "offline-stale";

  async function retry() {
    if (!onRetry || gate.current.pending()) return;
    setRetrying(true);
    try {
      await gate.current.run(onRetry);
    } finally {
      setRetrying(false);
    }
  }

  const retryButton = onRetry ? (
    <button type="button" disabled={retrying} onClick={() => void retry()}>
      <RefreshCw
        size={15}
        aria-hidden="true"
        className={retrying ? "is-spinning" : undefined}
      />
      {retrying
        ? t("remoteData.retrying", { defaultValue: "Atualizando…" })
        : t("common.retry", { defaultValue: "Tentar novamente" })}
    </button>
  ) : null;

  if (state === "initial-loading") {
    return (
      <div
        className="remote-data-state is-initial"
        data-remote-state={state}
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <LoaderCircle className="is-spinning" size={21} aria-hidden="true" />
        <div>
          <strong>
            {t("remoteData.loading", { defaultValue: "Carregando dados…" })}
          </strong>
          <span>
            {t("remoteData.loadingBody", {
              defaultValue: "Aguardando uma resposta confirmada do servidor.",
            })}
          </span>
        </div>
      </div>
    );
  }

  if (state === "failed" || state === "unavailable") {
    return (
      <div
        className={`remote-data-state is-terminal is-${state}`}
        data-remote-state={state}
        role="alert"
        data-surface={surface}
      >
        {state === "unavailable" ? (
          <CloudOff size={23} aria-hidden="true" />
        ) : (
          <AlertTriangle size={23} aria-hidden="true" />
        )}
        <div>
          <strong>
            {state === "unavailable"
              ? t("remoteData.unavailable", {
                  defaultValue: "Dados indisponíveis agora",
                })
              : t("remoteData.failed", {
                  defaultValue: "Não foi possível carregar os dados",
                })}
          </strong>
          <span>
            {state === "unavailable"
              ? t("remoteData.unavailableBody", {
                  defaultValue:
                    "A tela não vai substituir a falha por valores vazios.",
                })
              : t("remoteData.failedBody", {
                  defaultValue:
                    "Nenhum resultado foi confirmado; revise o acesso ou tente novamente.",
                })}
          </span>
        </div>
        {retryButton}
      </div>
    );
  }

  return (
    <div
      className={`remote-data-boundary state-${state}`}
      data-remote-state={state}
      data-surface={surface}
    >
      {stale && (
        <div
          className={`remote-data-state is-stale is-${state}`}
          role={state === "offline-stale" ? "alert" : "status"}
          aria-live={state === "offline-stale" ? "assertive" : "polite"}
        >
          {state === "offline-stale" ? (
            <WifiOff size={19} aria-hidden="true" />
          ) : (
            <RefreshCw size={19} aria-hidden="true" />
          )}
          <div>
            <strong>
              {state === "offline-stale"
                ? t("remoteData.offlineStale", {
                    defaultValue: "Sem rede — exibindo o último dado conhecido",
                  })
                : t("remoteData.staleRefetch", {
                    defaultValue:
                      "Atualização pendente — dado anterior preservado",
                  })}
            </strong>
            <span>
              {timestamp
                ? t("remoteData.lastUpdated", {
                    defaultValue: "Última confirmação: {{timestamp}}.",
                    timestamp,
                  })
                : t("remoteData.lastUpdatedUnknown", {
                    defaultValue:
                      "O horário da última confirmação não está disponível.",
                  })}
              {blockInteractionWhenStale
                ? ` ${t("remoteData.authorityBlocked", {
                    defaultValue:
                      "Comandos ficam bloqueados até a autoridade ser confirmada.",
                  })}`
                : ""}
            </span>
          </div>
          {retryButton}
        </div>
      )}
      <div
        className="remote-data-content"
        inert={stale && blockInteractionWhenStale ? true : undefined}
        aria-disabled={stale && blockInteractionWhenStale ? "true" : undefined}
      >
        {state === "ready-empty" && empty !== undefined ? empty : children}
      </div>
    </div>
  );
}
