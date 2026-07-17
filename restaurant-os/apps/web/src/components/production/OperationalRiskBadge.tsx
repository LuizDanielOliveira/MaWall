import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Flame, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type OperationalRiskLevel } from "../../lib/api";

const RISK_META: Record<
  OperationalRiskLevel,
  { labelKey: string; icon: typeof Activity }
> = {
  NORMAL: { labelKey: "kds.risk.level.normal", icon: ShieldCheck },
  ATTENTION: { labelKey: "kds.risk.level.attention", icon: Activity },
  OVERLOAD: { labelKey: "kds.risk.level.overload", icon: AlertTriangle },
  CRITICAL: { labelKey: "kds.risk.level.critical", icon: Flame },
};

/**
 * Badge de carga/risco operacional (Fase 3) servido do spine
 * (OperationalMetricSnapshot). Mostra nivel + contagens + p95 de preparo.
 */
export function OperationalRiskBadge({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const { t } = useTranslation();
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
      title={t("kds.risk.title", {
        p50: fmt(data.prepP50),
        p95: fmt(data.prepP95),
        p99: fmt(data.prepP99),
        sample: data.sampleSize,
      })}
    >
      <span className="risk-badge-head">
        <Icon size={15} />
        <strong>{t(meta.labelKey)}</strong>
      </span>
      <span className="risk-badge-stats">
        <span>{t("kds.risk.preparing", { n: data.pendingItems })}</span>
        {data.lateItems > 0 && <span className="is-warn">{t("kds.risk.late", { n: data.lateItems })}</span>}
        {data.breachedDeadlines > 0 && (
          <span className="is-bad">{t("kds.risk.breached", { n: data.breachedDeadlines })}</span>
        )}
        {data.prepP95 != null && <span>{t("kds.risk.p95", { value: fmt(data.prepP95) })}</span>}
      </span>
    </div>
  );
}

function fmt(n: number | null): string {
  return n == null ? "—" : `${n}min`;
}
