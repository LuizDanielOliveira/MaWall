import {
  AlertTriangle,
  CloudOff,
  LoaderCircle,
  Lock,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  createRetryGate,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { formatDateTime } from "../../ui/formatters";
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

function formatUpdatedAt(value: number): string | null {
  if (!value || !Number.isFinite(value)) return null;
  return formatDateTime(value);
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
  const { t } = useTranslation();
  const gate = useRef(createRetryGate());
  const [retrying, setRetrying] = useState(false);
  const timestamp = formatUpdatedAt(updatedAt);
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
      {retrying ? t("remoteData.retrying") : t("common.retry")}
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
          <strong>{t("remoteData.loading")}</strong>
          <span>{t("remoteData.loadingBody")}</span>
        </div>
      </div>
    );
  }

  // Permissao negada: cadeado, texto proprio e NENHUM botao de repetir — um
  // 403 nao muda ao clicar, e o botao so ensinava o operador a insistir. Nunca
  // usa a classe/texto de vazio: falta de acesso nao e "nada por aqui".
  if (state === "forbidden") {
    return (
      <div
        className="remote-data-state is-terminal is-forbidden"
        data-remote-state={state}
        role="alert"
        data-surface={surface}
      >
        <Lock size={23} aria-hidden="true" />
        <div>
          <strong>{t("remoteData.forbidden")}</strong>
          <span>{t("remoteData.forbiddenBody")}</span>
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
              ? t("remoteData.unavailable")
              : t("remoteData.failed")}
          </strong>
          <span>
            {state === "unavailable"
              ? t("remoteData.unavailableBody")
              : t("remoteData.failedBody")}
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
                ? t("remoteData.offlineStale")
                : t("remoteData.staleRefetch")}
            </strong>
            <span>
              {timestamp
                ? t("remoteData.lastUpdated", { timestamp })
                : t("remoteData.lastUpdatedUnknown")}
              {blockInteractionWhenStale
                ? ` ${t("remoteData.authorityBlocked")}`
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
