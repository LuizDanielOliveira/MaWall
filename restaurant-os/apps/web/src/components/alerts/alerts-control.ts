import type {
  AlertModule,
  AlertSeverity,
  OperationalAlert,
} from "../../lib/api";
import { minutesSince } from "../../ui/formatters";

/* ============================================================================
 * Motor da Central Operacional: estado geral, prioridade explicável e
 * agrupamento por causa. Puro (sem React) — testável e reutilizável.
 * ========================================================================== */

export type OperationState =
  "standby" | "stable" | "attention" | "critical" | "offline";

export type PriorityBucket = "critical" | "high" | "medium" | "low";
export type Confidence = "high" | "medium" | "low";

export type PriorityFactor = {
  key: string;
  points: number;
};

export type Priority = {
  score: number;
  bucket: PriorityBucket;
  confidence: Confidence;
  factors: PriorityFactor[];
};

const SEVERITY_POINTS: Record<AlertSeverity, number> = {
  CRITICAL: 50,
  WARNING: 26,
  INFO: 10,
};

// Impacto operacional por módulo — dinheiro e produção pesam mais.
const MODULE_IMPACT: Record<AlertModule, number> = {
  CASH: 18,
  BILLS: 16,
  INVENTORY: 15,
  KITCHEN: 14,
  BAR: 12,
  WAITLIST: 12,
  TABLES: 10,
  RESERVATIONS: 10,
  SYSTEM: 6,
};

// Tipos gerados por regra determinística têm confiança alta; sugestões da IA
// (Sinapse) e itens sem heurística, confiança média.
const HIGH_CONFIDENCE_PREFIXES = [
  "KITCHEN_TICKET",
  "BAR_TICKET",
  "TABLE_",
  "LOW_STOCK",
  "OUT_OF_STOCK",
  "CASH_REGISTER",
  "RESERVATION_",
  "WAITLIST_",
  "DEADLINE_",
  // Pedido do iFood retido: regra deterministica (item sem produto visto num
  // pedido recente), nao sugestao.
  "CHANNEL_ORDER_HELD",
  // Pedido sem comanda: pendencia aberta com a filial sem praca ativa.
  "CHANNEL_ORDER_NO_KITCHEN",
  // Grant do iFood vencendo/vencido: data lida do banco, nao sugestao.
  "CHANNEL_GRANT_",
  // Loja sem ler pedidos: tempo medido no banco, nao sugestao.
  "CHANNEL_POLLING_",
  // O pronto que passou do prazo sem confirmacao (ORDER_READY_OVERDUE, pronto
  // pelo tempo, 15/11/2026): o prazo esta gravado na comanda, nao e palpite.
  "ORDER_READY_",
];

function confidenceOf(alert: OperationalAlert): Confidence {
  if (alert.type === "SINAPSE_INITIATIVE") return "medium";
  if (
    HIGH_CONFIDENCE_PREFIXES.some((prefix) => alert.type.startsWith(prefix))
  ) {
    return "high";
  }
  return "medium";
}

export function isSnoozed(alert: OperationalAlert, now = Date.now()): boolean {
  return Boolean(
    alert.snoozedUntil && new Date(alert.snoozedUntil).getTime() > now,
  );
}

/** priorityScore explicável a partir dos campos disponíveis na fila. */
export function priorityOf(
  alert: OperationalAlert,
  now = Date.now(),
): Priority {
  const factors: PriorityFactor[] = [];

  const severityPoints = SEVERITY_POINTS[alert.severity];
  factors.push({ key: "severity", points: severityPoints });

  const impactPoints = MODULE_IMPACT[alert.module] ?? 6;
  factors.push({ key: "impact", points: impactPoints });

  const minutesOpen = minutesSince(alert.createdAt);
  const agingPoints = Math.min(20, Math.round(minutesOpen / 6));
  if (agingPoints > 0) factors.push({ key: "aging", points: agingPoints });

  // Sem resposta ainda (nem reconhecido, nem atribuído) pesa um pouco.
  if (alert.status === "OPEN" && !alert.assignedTo) {
    factors.push({ key: "unattended", points: 6 });
  }

  // Escalada explícita (metadata do engine) ou ticket crítico.
  const escalated =
    alert.type.endsWith("_CRITICAL") ||
    (alert.metadata &&
      typeof alert.metadata === "object" &&
      "escalated" in alert.metadata &&
      Boolean((alert.metadata as { escalated?: unknown }).escalated));
  if (escalated) factors.push({ key: "escalation", points: 10 });

  // Adiado: sai do topo até o horário.
  if (isSnoozed(alert, now)) {
    factors.push({ key: "snoozed", points: -40 });
  }

  const score = Math.max(
    0,
    factors.reduce((sum, factor) => sum + factor.points, 0),
  );

  const bucket: PriorityBucket =
    score >= 75
      ? "critical"
      : score >= 50
        ? "high"
        : score >= 28
          ? "medium"
          : "low";

  return { score, bucket, confidence: confidenceOf(alert), factors };
}

const BUCKET_RANK: Record<PriorityBucket, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Ordenação da fila: criticidade → prioridade → prazo → mais antigo. */
export function sortQueue(
  alerts: OperationalAlert[],
  now = Date.now(),
): Array<{ alert: OperationalAlert; priority: Priority }> {
  return alerts
    .map((alert) => ({ alert, priority: priorityOf(alert, now) }))
    .sort((a, b) => {
      const snoozeDiff =
        Number(isSnoozed(a.alert, now)) - Number(isSnoozed(b.alert, now));
      if (snoozeDiff) return snoozeDiff;
      const bucket =
        BUCKET_RANK[a.priority.bucket] - BUCKET_RANK[b.priority.bucket];
      if (bucket) return bucket;
      if (b.priority.score !== a.priority.score) {
        return b.priority.score - a.priority.score;
      }
      return (
        new Date(a.alert.createdAt).getTime() -
        new Date(b.alert.createdAt).getTime()
      );
    });
}

export type QueueEntry = {
  key: string;
  module: AlertModule;
  severity: AlertSeverity;
  priority: Priority;
  alerts: OperationalAlert[];
  isGroup: boolean;
  representative: OperationalAlert;
};

/**
 * Agrupa ocorrências causadas pela mesma condição (mesmo type) quando há mais
 * de uma, para não repetir cartões idênticos ("2 mesas acima do tempo").
 */
export function buildQueue(
  alerts: OperationalAlert[],
  now = Date.now(),
): QueueEntry[] {
  const ordered = sortQueue(alerts, now);
  const byType = new Map<
    string,
    Array<{ alert: OperationalAlert; priority: Priority }>
  >();
  for (const item of ordered) {
    const list = byType.get(item.alert.type) ?? [];
    list.push(item);
    byType.set(item.alert.type, list);
  }

  const entries: QueueEntry[] = [];
  const seen = new Set<string>();

  for (const item of ordered) {
    if (seen.has(item.alert.id)) continue;
    const siblings = byType.get(item.alert.type) ?? [item];
    // Só agrupa tipos "por entidade" (TABLE/TICKET/STOCK) com >1 ocorrência.
    const groupable =
      siblings.length > 1 &&
      Boolean(item.alert.entityId) &&
      item.alert.type !== "SINAPSE_INITIATIVE";

    if (groupable) {
      siblings.forEach((sibling) => seen.add(sibling.alert.id));
      const top = siblings[0];
      entries.push({
        key: `group:${item.alert.type}`,
        module: item.alert.module,
        severity: top.alert.severity,
        priority: top.priority,
        alerts: siblings.map((sibling) => sibling.alert),
        isGroup: true,
        representative: top.alert,
      });
    } else {
      seen.add(item.alert.id);
      entries.push({
        key: `single:${item.alert.id}`,
        module: item.alert.module,
        severity: item.alert.severity,
        priority: item.priority,
        alerts: [item.alert],
        isGroup: false,
        representative: item.alert,
      });
    }
  }

  return entries;
}

export type OperationSummary = {
  criticalCount: number;
  actionRequiredCount: number;
  followingCount: number;
  resolvedTodayCount: number;
};

export type StateInput = {
  connected: boolean;
  shiftOpen: boolean | null; // null = permissão/desconhecido
  criticalCount: number;
  warningCount: number;
  overdueCount: number;
};

/**
 * Estado geral — combinação de turno, conexão, ocorrências e severidade.
 * Nunca "estável" com turno fechado, offline, crítica ou ação atrasada.
 */
export function computeOperationState(input: StateInput): OperationState {
  if (!input.connected) return "offline";
  if (input.shiftOpen === false) return "standby";
  if (input.criticalCount > 0 || input.overdueCount > 0) return "critical";
  if (input.warningCount > 0) return "attention";
  return "stable";
}

/** Impacto operacional textual por módulo (para o cartão e o painel). */
export const MODULE_IMPACT_KEY: Record<AlertModule, string> = {
  KITCHEN: "kitchen",
  BAR: "bar",
  TABLES: "tables",
  BILLS: "bills",
  CASH: "cash",
  INVENTORY: "inventory",
  RESERVATIONS: "reservations",
  WAITLIST: "waitlist",
  SYSTEM: "system",
};
