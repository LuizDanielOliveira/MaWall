import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Flame,
  Gauge,
  Timer,
} from "lucide-react";
import type {
  ProductionMetricsData,
  ProductionPressure,
  ProductionStatusFilter,
} from "./production.types";

const pressureLabel: Record<ProductionPressure, string> = {
  low: "Baixa",
  medium: "Média",
  high: "Alta",
  critical: "Crítica",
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
  const items: MetricItem[] = [
    {
      id: "open",
      label: "Abertos",
      value: metrics.open,
      icon: <Clock3 />,
      filter: "OPEN",
    },
    {
      id: "preparing",
      label: "Em preparo",
      value: metrics.preparing,
      icon: <Flame />,
      filter: "IN_PREPARATION",
    },
    {
      id: "ready",
      label: "Prontos",
      value: metrics.ready,
      icon: <CheckCircle2 />,
      filter: "READY",
    },
    {
      id: "late",
      label: "Atrasados",
      value: metrics.late,
      icon: <AlertTriangle />,
      filter: "LATE",
      alert: metrics.late > 0,
    },
    {
      id: "average",
      label: "Tempo médio",
      value: `${metrics.averageMinutes} min`,
      icon: <Timer />,
      filter: "ALL",
    },
  ];

  return (
    <div className="production-insights">
      <div
        className={`production-pressure pressure-${metrics.pressure}`}
        title={`Fila ativa: ${metrics.active} · Atrasados: ${metrics.late} · Média: ${metrics.averageMinutes} min`}
      >
        <div className="production-pressure-head">
          <Gauge size={15} />
          <span>Pressão</span>
          <strong>{pressureLabel[metrics.pressure]}</strong>
        </div>
        <div className="production-pressure-bar">
          <span style={{ width: `${Math.round(metrics.pressureScore * 100)}%` }} />
        </div>
      </div>

      <div className="production-metrics" aria-label="Resumo da produção">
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
              title={`Filtrar: ${item.label}`}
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
