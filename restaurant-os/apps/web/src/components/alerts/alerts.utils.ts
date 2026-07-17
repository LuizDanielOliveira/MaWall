import type { AlertModule, AlertSeverity, AlertStatus } from "../../lib/api";
import { formatAge } from "../../ui/formatters";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

// Labels canonicos (Design System) — chaves i18n resolvidas em tempo de render.
const severityKey: Record<AlertSeverity, string> = {
  CRITICAL: "alerts.severity.critical",
  WARNING: "alerts.severity.warning",
  INFO: "alerts.severity.info",
};

export function severityLabel(t: Translator, severity: AlertSeverity) {
  return t(severityKey[severity]);
}

const statusKey: Record<AlertStatus, string> = {
  OPEN: "alerts.status.open",
  ACKNOWLEDGED: "alerts.status.acknowledged",
  RESOLVED: "alerts.status.resolved",
  DISMISSED: "alerts.status.dismissed",
};

export function statusLabel(t: Translator, status: AlertStatus) {
  return t(statusKey[status]);
}

export const severityTone: Record<AlertSeverity, string> = {
  CRITICAL: "critical",
  WARNING: "warning",
  INFO: "info",
};

const moduleKey: Record<AlertModule, string> = {
  KITCHEN: "alerts.module.kitchen",
  BAR: "alerts.module.bar",
  TABLES: "alerts.module.tables",
  BILLS: "alerts.module.bills",
  CASH: "alerts.module.cash",
  INVENTORY: "alerts.module.inventory",
  RESERVATIONS: "alerts.module.reservations",
  WAITLIST: "alerts.module.waitlist",
  SYSTEM: "alerts.module.system",
};

export function moduleLabel(t: Translator, module: AlertModule) {
  return t(moduleKey[module]);
}

// Duracao humanizada e com teto ("ha 6 dias", nunca "ha 9770 min").
export function elapsedLabel(iso: string): string {
  return formatAge(iso);
}
