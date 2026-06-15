export type RealtimeState =
  | "connected"
  | "reconnecting"
  | "disconnected";

const META: Record<
  RealtimeState,
  { label: string; tone: "success" | "warning" | "danger" }
> = {
  connected: { label: "Tempo real ativo", tone: "success" },
  reconnecting: { label: "Reconectando…", tone: "warning" },
  disconnected: { label: "Tempo real offline", tone: "danger" },
};

/** Indicador de conexão em tempo real (verde/âmbar/vermelho). */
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
  const meta = META[state];
  return (
    <span className={`ds-realtime ds-realtime-${meta.tone}`} title={title}>
      <i className="ds-realtime-dot" />
      {label ?? meta.label}
      {state === "disconnected" && onReconnect && (
        <button type="button" className="ds-realtime-retry" onClick={onReconnect}>
          Reconectar
        </button>
      )}
    </span>
  );
}
