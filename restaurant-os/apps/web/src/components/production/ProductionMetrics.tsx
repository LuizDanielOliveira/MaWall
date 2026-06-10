import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Flame,
  Timer,
} from "lucide-react";
import type { ProductionMetricsData } from "./production.types";

export function ProductionMetrics({
  metrics,
}: {
  metrics: ProductionMetricsData;
}) {
  const items = [
    { id: "open", label: "Abertos", value: metrics.open, icon: <Clock3 /> },
    {
      id: "preparing",
      label: "Em preparo",
      value: metrics.preparing,
      icon: <Flame />,
    },
    {
      id: "ready",
      label: "Prontos",
      value: metrics.ready,
      icon: <CheckCircle2 />,
    },
    {
      id: "late",
      label: "Atrasados",
      value: metrics.late,
      icon: <AlertTriangle />,
      alert: metrics.late > 0,
    },
    {
      id: "average",
      label: "Tempo médio",
      value: `${metrics.averageMinutes} min`,
      icon: <Timer />,
    },
  ];

  return (
    <div className="production-metrics" aria-label="Resumo da produção">
      {items.map((item) => (
        <div
          key={item.id}
          className={
            item.alert ? "production-metric is-alert" : "production-metric"
          }
        >
          <span className="production-metric-icon">{item.icon}</span>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  );
}
