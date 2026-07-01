import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Flame, ShieldCheck } from "lucide-react";
import { api, type OperationalRiskLevel } from "../../lib/api";

const RISK_META: Record<
  OperationalRiskLevel,
  { label: string; icon: typeof Activity }
> = {
  NORMAL: { label: "Normal", icon: ShieldCheck },
  ATTENTION: { label: "Atenção", icon: Activity },
  OVERLOAD: { label: "Sobrecarga", icon: AlertTriangle },
  CRITICAL: { label: "Crítico", icon: Flame },
};

/**
 * Badge de carga/risco operacional (Fase 3) servido do spine
 * (OperationalMetricSnapshot). Mostra nível + contagens + p95 de preparo.
 */
export function OperationalRiskBadge({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const { data } = useQuery({
    queryKey: ["operational-load", "current"],
    queryFn: () => api.operationalLoadCurrent(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? false : 8_000,
  });

  if (!data) {
    return null;
  }

  const meta = RISK_META[data.riskLevel];
  const Icon = meta.icon;

  return (
    <div
      className={`risk-badge risk-${data.riskLevel.toLowerCase()}`}
      data-risk={data.riskLevel}
      title={`p50 ${fmt(data.prepP50)} · p95 ${fmt(data.prepP95)} · p99 ${fmt(data.prepP99)} (amostra ${data.sampleSize})`}
    >
      <span className="risk-badge-head">
        <Icon size={15} />
        <strong>{meta.label}</strong>
      </span>
      <span className="risk-badge-stats">
        <span>{data.pendingItems} em preparo</span>
        {data.lateItems > 0 && <span className="is-warn">{data.lateItems} atrasados</span>}
        {data.breachedDeadlines > 0 && (
          <span className="is-bad">{data.breachedDeadlines} estourados</span>
        )}
        {data.prepP95 != null && <span>p95 {fmt(data.prepP95)}</span>}
      </span>
    </div>
  );
}

function fmt(n: number | null): string {
  return n == null ? "—" : `${n}min`;
}
