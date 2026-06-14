import type { AlertModule, AlertSeverity, AlertStatus } from "../../lib/api";
import { formatAge } from "../../ui/formatters";
import { alertSeverity, alertStatus } from "../../ui/status";

// Labels canônicos (Design System).
export const severityLabel = Object.fromEntries(
  Object.entries(alertSeverity).map(([key, info]) => [key, info.label]),
) as Record<AlertSeverity, string>;

export const statusLabel = Object.fromEntries(
  Object.entries(alertStatus).map(([key, info]) => [key, info.label]),
) as Record<AlertStatus, string>;

export const severityTone: Record<AlertSeverity, string> = {
  CRITICAL: "critical",
  WARNING: "warning",
  INFO: "info",
};

export const moduleLabel: Record<AlertModule, string> = {
  KITCHEN: "Cozinha",
  BAR: "Bar",
  TABLES: "Mesas",
  BILLS: "Conta",
  CASH: "Caixa",
  INVENTORY: "Estoque",
  RESERVATIONS: "Reservas",
  WAITLIST: "Fila",
  SYSTEM: "Sistema",
};

// Duração humanizada e com teto ("há 6 dias", nunca "há 9770 min").
export function elapsedLabel(iso: string): string {
  return formatAge(iso);
}
