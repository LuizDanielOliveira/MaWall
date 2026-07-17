import { useTranslation } from "react-i18next";

export type RealtimeState =
  | "connected"
  | "reconnecting"
  | "disconnected";

// Mapa por estado: chave i18n do label + tom. Traduzido no render.
const META: Record<
  RealtimeState,
  { labelKey: string; tone: "success" | "warning" | "danger" }
> = {
  connected: { labelKey: "ui.realtime.connected", tone: "success" },
  reconnecting: { labelKey: "ui.realtime.reconnecting", tone: "warning" },
  disconnected: { labelKey: "ui.realtime.offline", tone: "danger" },
};

/** Indicador de conexao em tempo real (verde/ambar/vermelho). */
export function RealtimeStatus({
  state,
  title,
  label,
  onReconnect,
}: {
  state: RealtimeState;
  title?: string;
  label?: string;
  onReconnect?: () => void;
}) {
  const { t } = useTranslation();
  const meta = META[state];
  const accessibleLabel = label ?? t(meta.labelKey);
  return (
    <span
      className={`ds-realtime ds-realtime-${meta.tone}`}
      title={title}
      role="status"
      aria-live="polite"
      aria-label={accessibleLabel}
    >
      <i className="ds-realtime-dot" aria-hidden="true" />
      <span className="ds-realtime-label">{accessibleLabel}</span>
      {state === "disconnected" && onReconnect && (
        <button type="button" className="ds-realtime-retry" onClick={onReconnect}>
          {t("ui.realtime.reconnect")}
        </button>
      )}
    </span>
  );
}
