import type { AlertModule, AlertSeverity, AlertStatus } from "../../lib/api";

export const severityLabel: Record<AlertSeverity, string> = {
  CRITICAL: "Crítico",
  WARNING: "Atenção",
  INFO: "Informativo",
};

export const severityTone: Record<AlertSeverity, string> = {
  CRITICAL: "critical",
  WARNING: "warning",
  INFO: "info",
};

export const statusLabel: Record<AlertStatus, string> = {
  OPEN: "Aberto",
  ACKNOWLEDGED: "Em atendimento",
  RESOLVED: "Resolvido",
  DISMISSED: "Ignorado",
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

export function elapsedLabel(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours}h`;
  return `há ${Math.floor(hours / 24)}d`;
}
