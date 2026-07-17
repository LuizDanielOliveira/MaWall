import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Flame,
  Gauge,
  Timer,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  ProductionMetricsData,
  ProductionPressure,
  ProductionStatusFilter,
} from "./production.types";

const pressureLabelKey: Record<ProductionPressure, string> = {
  low: "kds.metrics.pressureLevel.low",
  medium: "kds.metrics.pressureLevel.medium",
  high: "kds.metrics.pressureLevel.high",
  critical: "kds.metrics.pressureLevel.critical",
};

type MetricItem = {
  id: string;
  label: string;
  value: number | string;
  icon: React.ReactNode;
  filter: ProductionStatusFilter;
  alert?: boolean;
};

export function ProductionMetrics({
  metrics,
  activeStatus,
  onSelect,
}: {
  metrics: ProductionMetricsData;
  activeStatus?: ProductionStatusFilter;
  onSelect?: (filter: ProductionStatusFilter) => void;
}) {
  const { t } = useTranslation();
  const items: MetricItem[] = [
    {
      id: "open",
      label: t("kds.metrics.open"),
      value: metrics.open,
      icon: <Clock3 />,
      filter: "OPEN",
    },
    {
      id: "preparing",
      label: t("kds.metrics.preparing"),
      value: metrics.preparing,
      icon: <Flame />,
      filter: "IN_PREPARATION",
    },
    {
      id: "ready",
      label: t("kds.metrics.ready"),
      value: metrics.ready,
      icon: <CheckCircle2 />,
      filter: "READY",
    },
    {
      id: "late",
      label: t("kds.metrics.late"),
      value: metrics.late,
      icon: <AlertTriangle />,
      filter: "LATE",
      alert: metrics.late > 0,
    },
    {
      id: "average",
      label: t("kds.metrics.average"),
      value: t("kds.metrics.averageValue", { minutes: metrics.averageMinutes }),
      icon: <Timer />,
      filter: "ALL",
    },
  ];

  return (
    <div className="production-insights">
      <div
        className={`production-pressure pressure-${metrics.pressure}`}
        title={t("kds.metrics.pressureTitle", {
          active: metrics.active,
          late: metrics.late,
          average: metrics.averageMinutes,
        })}
      >
        <div className="production-pressure-head">
          <Gauge size={15} />
          <span>{t("kds.metrics.pressure")}</span>
          <strong>{t(pressureLabelKey[metrics.pressure])}</strong>
        </div>
        <div className="production-pressure-bar">
          <span style={{ width: `${Math.round(metrics.pressureScore * 100)}%` }} />
        </div>
      </div>

      <div className="production-metrics" aria-label={t("kds.metrics.summaryAria")}>
        {items.map((item) => {
          const active = activeStatus === item.filter && item.filter !== "ALL";
          return (
            <button
              key={item.id}
              type="button"
              className={[
                "production-metric",
                item.alert ? "is-alert" : "",
                active ? "is-active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => onSelect?.(active ? "ALL" : item.filter)}
              title={t("kds.metrics.filterTitle", { label: item.label })}
            >
              <span className="production-metric-icon">{item.icon}</span>
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </button>
          );
        })}
      </div>
    </div>
  );
}
