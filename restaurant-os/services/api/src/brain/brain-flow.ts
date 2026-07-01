/**
 * Brain View (Fase 8) — núcleo PURO. O "cérebro" operacional cai do spine:
 * a atividade neural = eventos recentes fluindo entre estágios. Mapeia
 * tipos de evento para arestas (sinapses) e agrega a intensidade.
 */

export interface EventTypeCount {
  eventType: string;
  count: number;
}

export interface BrainEdge {
  from: string;
  to: string;
  intensity: number;
}

export interface BrainFlow {
  edges: BrainEdge[];
  pulse: number; // total de eventos recentes = atividade global
}

// Sinapses: qual estágio → qual estágio cada evento representa.
const EDGE_MAP: Record<string, { from: string; to: string }> = {
  'table_session.opened': { from: 'entrada', to: 'mesas' },
  'order.created': { from: 'mesas', to: 'pedidos' },
  'order.sent': { from: 'pedidos', to: 'cozinha' },
  'order.item.ready': { from: 'cozinha', to: 'prontos' },
  'order.item.delivered': { from: 'prontos', to: 'mesas' },
  'bill.payment_requested': { from: 'mesas', to: 'contas' },
  'bill.payment_registered': { from: 'contas', to: 'caixa' },
  'bill.closed': { from: 'contas', to: 'caixa' },
  'table_session.closed': { from: 'mesas', to: 'saída' },
};

export function buildBrainFlow(counts: EventTypeCount[]): BrainFlow {
  const byEdge = new Map<string, BrainEdge>();
  let pulse = 0;

  for (const { eventType, count } of counts) {
    pulse += count;
    const edge = EDGE_MAP[eventType];
    if (!edge) continue;
    const key = `${edge.from}->${edge.to}`;
    const existing = byEdge.get(key);
    if (existing) {
      existing.intensity += count;
    } else {
      byEdge.set(key, { from: edge.from, to: edge.to, intensity: count });
    }
  }

  return {
    edges: [...byEdge.values()].sort((a, b) => b.intensity - a.intensity),
    pulse,
  };
}
