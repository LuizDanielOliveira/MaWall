/* -------------------------------------------------------------------------- */
/* Camada de inteligência operacional (MVP por regras).                       */
/* Calcula, a partir das mesas/sessões reais, métricas vivas: tempo, carga,   */
/* risco de insatisfação, alertas acionáveis e um resumo em linguagem natural.*/
/* É determinística e auditável — quando a IA real entrar, troca-se só aqui.  */
/* -------------------------------------------------------------------------- */

import type { RestaurantTable, TableStatus } from './api';

export type RiskLevel = 'calm' | 'attention' | 'high' | 'critical';

export type TableMeta = {
  occupied: boolean;
  partySize: number;
  capacity: number;
  elapsedMin: number;
  elapsedLabel: string;
  orders: number;
  lastOrderMin: number;
  preparing: number;
  ready: number;
  billCents: number;
};

export type TableRisk = {
  score: number;
  level: RiskLevel;
  confidence: number;
  reasons: string[];
};

export type FloorAlert = {
  id: string;
  tableId: string | null;
  title: string;
  detail: string;
  action: string;
  severity: 'info' | 'warning' | 'high' | 'critical';
  kind: 'service' | 'payment' | 'delay' | 'ready' | 'dirty' | 'bottleneck';
  score: number;
};

const activeStatuses: TableStatus[] = [
  'OCCUPIED',
  'WAITING_SERVICE',
  'ORDER_IN_PROGRESS',
  'WAITING_PAYMENT',
];

export function minutesSince(value: string | null | undefined): number {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
}

export function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

export function tableMeta(table: RestaurantTable): TableMeta {
  const session = table.sessions?.[0] ?? null;
  const orders = session?.orders ?? [];
  const realOrders = orders.filter((order) => order.status !== 'DRAFT');
  const tickets = orders.flatMap((order) => order.kitchenTickets ?? []);
  const preparing = tickets.filter((ticket) =>
    ['OPEN', 'IN_PREPARATION', 'PARTIALLY_READY'].includes(ticket.status),
  ).length;
  const ready = tickets.filter((ticket) => ticket.status === 'READY').length;

  const lastOrderAt = realOrders
    .map((order) => order.createdAt)
    .sort()
    .at(-1);

  const elapsedMin = session ? minutesSince(session.openedAt) : 0;

  return {
    occupied: Boolean(session),
    partySize: session?.partySize ?? 0,
    capacity: table.capacity,
    elapsedMin,
    elapsedLabel: formatElapsed(elapsedMin),
    orders: realOrders.length,
    lastOrderMin: lastOrderAt ? minutesSince(lastOrderAt) : elapsedMin,
    preparing,
    ready,
    billCents: session?.bill?.totalCents ?? 0,
  };
}

export function tableRisk(table: RestaurantTable, meta = tableMeta(table)): TableRisk {
  let score = 0;
  const reasons: string[] = [];

  if (table.status === 'WAITING_SERVICE') {
    score += 48;
    reasons.push('Cliente chamou atendimento');
  }

  if (table.status === 'WAITING_PAYMENT') {
    score += 26;
    reasons.push('Conta solicitada, aguardando fechamento');
  }

  if (meta.occupied && meta.orders === 0 && meta.elapsedMin > 7) {
    const add = Math.min(38, (meta.elapsedMin - 7) * 3);
    score += add;
    reasons.push(`${meta.elapsedMin}min sentado sem nenhum pedido`);
  }

  if (meta.preparing > 0 && meta.lastOrderMin > 16) {
    const add = Math.min(32, (meta.lastOrderMin - 16) * 2.4);
    score += add;
    reasons.push(`Pedido há ${meta.lastOrderMin}min em produção`);
  }

  if (meta.ready > 0) {
    const add = Math.min(24, 9 + meta.ready * 6);
    score += add;
    reasons.push(`${meta.ready} item(ns) pronto(s) aguardando entrega`);
  }

  if (
    meta.occupied &&
    meta.orders > 0 &&
    meta.preparing === 0 &&
    meta.ready === 0 &&
    meta.lastOrderMin > 22
  ) {
    const add = Math.min(20, meta.lastOrderMin - 22);
    score += add;
    reasons.push(`${meta.lastOrderMin}min sem novo pedido`);
  }

  if (table.status === 'DIRTY') {
    score = Math.max(score, 14);
    reasons.push('Mesa suja, precisa de limpeza');
  }

  score = Math.round(Math.min(100, Math.max(0, score)));
  const confidence = Math.min(0.92, 0.62 + reasons.length * 0.08);

  let level: RiskLevel = 'calm';
  if (score >= 76) level = 'critical';
  else if (score >= 51) level = 'high';
  else if (score >= 21) level = 'attention';

  return { score, level, confidence, reasons };
}

/** Métrica de "calor" 0..1 para o heatmap — combina consumo e permanência. */
export function tableHeat(table: RestaurantTable, meta = tableMeta(table)): number {
  if (!meta.occupied) return 0;
  const moneyHeat = Math.min(1, meta.billCents / 20_000);
  const timeHeat = Math.min(1, meta.elapsedMin / 120);
  return Math.min(1, moneyHeat * 0.7 + timeHeat * 0.3);
}

export type SalonPulse = {
  total: number;
  free: number;
  occupied: number;
  service: number;
  payment: number;
  dirty: number;
  blocked: number;
  kitchenLoad: number;
  barReady: number;
  occupancyPct: number;
  guests: number;
};

export function salonPulse(tables: RestaurantTable[]): SalonPulse {
  let kitchenLoad = 0;
  let barReady = 0;
  let guests = 0;

  for (const table of tables) {
    const meta = tableMeta(table);
    kitchenLoad += meta.preparing;
    barReady += meta.ready;
    guests += meta.partySize;
  }

  const count = (status: TableStatus) =>
    tables.filter((table) => table.status === status).length;

  const occupiedLike = tables.filter((table) =>
    activeStatuses.includes(table.status),
  ).length;

  return {
    total: tables.length,
    free: count('AVAILABLE'),
    occupied: count('OCCUPIED') + count('ORDER_IN_PROGRESS'),
    service: count('WAITING_SERVICE'),
    payment: count('WAITING_PAYMENT'),
    dirty: count('DIRTY'),
    blocked: count('BLOCKED'),
    kitchenLoad,
    barReady,
    occupancyPct: tables.length ? Math.round((occupiedLike / tables.length) * 100) : 0,
    guests,
  };
}

const alertCopy = {
  service: { title: 'Cliente chamando', action: 'Ir até a mesa', severity: 'high' as const },
  payment: { title: 'Conta para fechar', action: 'Abrir conta', severity: 'warning' as const },
  delay: { title: 'Pedido atrasado', action: 'Verificar produção', severity: 'high' as const },
  ready: { title: 'Pronto para entregar', action: 'Entregar agora', severity: 'warning' as const },
  dirty: { title: 'Mesa para limpar', action: 'Marcar limpa', severity: 'info' as const },
};

export function buildAlerts(tables: RestaurantTable[]): FloorAlert[] {
  const alerts: FloorAlert[] = [];

  for (const table of tables) {
    const meta = tableMeta(table);
    const risk = tableRisk(table, meta);
    const label = table.name ?? `Mesa ${table.code}`;

    if (table.status === 'WAITING_SERVICE') {
      alerts.push(makeAlert('service', table, label, `Esperando há ${meta.elapsedLabel}.`, risk.score + 40));
      continue;
    }
    if (meta.ready > 0) {
      alerts.push(
        makeAlert('ready', table, label, `${meta.ready} item(ns) pronto(s) na praça.`, risk.score + 25),
      );
    }
    if (meta.preparing > 0 && meta.lastOrderMin > 16) {
      alerts.push(
        makeAlert('delay', table, label, `Em produção há ${meta.lastOrderMin}min.`, risk.score + 20),
      );
    }
    if (table.status === 'WAITING_PAYMENT') {
      alerts.push(makeAlert('payment', table, label, `Aguardando há ${meta.elapsedLabel}.`, risk.score + 10));
    }
    if (meta.occupied && meta.orders === 0 && meta.elapsedMin > 7) {
      alerts.push(
        makeAlert('service', table, label, `${meta.elapsedMin}min sentado sem pedido.`, risk.score + 15),
      );
    }
    if (table.status === 'DIRTY') {
      alerts.push(makeAlert('dirty', table, label, 'Liberar para o próximo cliente.', risk.score));
    }
  }

  return alerts.sort((a, b) => b.score - a.score).slice(0, 8);
}

function makeAlert(
  kind: keyof typeof alertCopy,
  table: RestaurantTable,
  label: string,
  detail: string,
  score: number,
): FloorAlert {
  const copy = alertCopy[kind];
  return {
    id: `${kind}-${table.id}`,
    tableId: table.id,
    title: `${copy.title} · ${label}`,
    detail,
    action: copy.action,
    severity: copy.severity,
    kind,
    score,
  };
}

export type DaySummaryInput = {
  pulse: SalonPulse;
  topRiskTable: { label: string; risk: TableRisk } | null;
  topConsumptionTable: { label: string; billCents: number } | null;
  grossCents: number | null;
  closedBills: number | null;
  avgTicketCents: number | null;
};

/** Resumo em linguagem natural — o "gerente invisível" do plano (por regras). */
export function buildDaySummary(input: DaySummaryInput): string[] {
  const lines: string[] = [];
  const { pulse } = input;

  if (pulse.total === 0) {
    return ['Nenhuma mesa cadastrada ainda. Monte o salão no editor do mapa para começar.'];
  }

  const moodWord =
    pulse.occupancyPct >= 75
      ? 'salão cheio'
      : pulse.occupancyPct >= 40
        ? 'movimento saudável'
        : pulse.occupancyPct > 0
          ? 'movimento tranquilo'
          : 'salão vazio';

  lines.push(
    `Agora: ${moodWord} — ${pulse.occupied + pulse.service + pulse.payment} de ${pulse.total} mesas ocupadas (${pulse.occupancyPct}%), ${pulse.guests} pessoas no salão.`,
  );

  if (input.topRiskTable && input.topRiskTable.risk.level !== 'calm') {
    const r = input.topRiskTable.risk;
    lines.push(
      `Atenção: ${input.topRiskTable.label} com risco de insatisfação ${r.score}% (confiança ${Math.round(
        r.confidence * 100,
      )}%) — ${r.reasons[0] ?? 'sinais combinados'}.`,
    );
  } else if (pulse.kitchenLoad > 0 || pulse.barReady > 0) {
    lines.push(
      `Produção sob controle: ${pulse.kitchenLoad} item(ns) em preparo e ${pulse.barReady} pronto(s) para entrega.`,
    );
  } else {
    lines.push('Tudo fluindo: nenhuma mesa em risco e produção em dia.');
  }

  if (input.grossCents !== null && input.grossCents > 0) {
    const ticket = input.avgTicketCents ? ` · ticket médio ${formatMoneyShort(input.avgTicketCents)}` : '';
    lines.push(
      `Caixa do turno: ${formatMoneyShort(input.grossCents)} em ${input.closedBills ?? 0} conta(s) fechada(s)${ticket}.`,
    );
  } else if (input.topConsumptionTable && input.topConsumptionTable.billCents > 0) {
    lines.push(
      `Maior consumo agora: ${input.topConsumptionTable.label} com ${formatMoneyShort(
        input.topConsumptionTable.billCents,
      )} em aberto.`,
    );
  }

  return lines;
}

function formatMoneyShort(cents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

export const riskLevelLabel: Record<RiskLevel, string> = {
  calm: 'Tranquila',
  attention: 'Atenção',
  high: 'Risco alto',
  critical: 'Crítico',
};
