/**
 * Score de prioridade de cozinha/bar — PURO, determinístico e EXPLICÁVEL.
 * Não depende de IA: só tempo-em-estado + alvo de preparo + complexidade.
 * Critério de aceite (Fase 4 do plano): a fila é determinística e cada ticket
 * sabe dizer POR QUE está naquela posição (campo `factors`).
 *
 * A fonte é a projeção item-level (OrderItemStateView) + tempo de preparo do
 * produto. Roda fora do caminho crítico (leitura/worker).
 */

export const DEFAULT_PREP_MINUTES = 15;

const WAIT_WEIGHT = 1; // cada minuto esperando soma 1
const OVERDUE_WEIGHT = 10; // cada minuto ALÉM do alvo pesa 10x (atraso domina)
const QUANTITY_WEIGHT = 2; // itens de quantidade maior sobem um pouco
const BREACH_BONUS = 500; // prazo estourado (deadline BREACHED) vai pro topo

export interface RankableItem {
  orderItemId: string;
  orderId: string;
  productId: string | null;
  productName?: string | null;
  quantity: number;
  sentAt: Date | null;
  prepTargetMinutes: number | null;
  // Prazo autoritativo (OperationalDeadline). Quando presente, o atraso é
  // medido contra ele (prazo por filial) em vez do prep time do produto.
  deadlineAt?: Date | null;
  breached?: boolean;
}

export interface RankingFactor {
  factor: 'wait' | 'overdue' | 'quantity' | 'breach';
  points: number;
  detail: string;
}

export interface RankedItem {
  orderItemId: string;
  orderId: string;
  productName: string | null;
  score: number;
  waitedMinutes: number;
  targetMinutes: number;
  overdueMinutes: number;
  factors: RankingFactor[];
}

function minutesBetween(from: Date | null, now: Date): number {
  if (!from) return 0;
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60000));
}

export function scoreKitchenItem(item: RankableItem, now: Date): RankedItem {
  const waited = minutesBetween(item.sentAt, now);
  const target = item.prepTargetMinutes ?? DEFAULT_PREP_MINUTES;
  // Atraso medido contra o prazo autoritativo, se houver; senão, prep time.
  const overdue = item.deadlineAt
    ? minutesBetween(item.deadlineAt, now)
    : Math.max(0, waited - target);

  const factors: RankingFactor[] = [];

  const waitPoints = waited * WAIT_WEIGHT;
  factors.push({
    factor: 'wait',
    points: waitPoints,
    detail: `esperando ${waited}min`,
  });

  if (overdue > 0) {
    factors.push({
      factor: 'overdue',
      points: overdue * OVERDUE_WEIGHT,
      detail: item.deadlineAt
        ? `atrasado ${overdue}min vs prazo`
        : `atrasado ${overdue}min (alvo ${target}min)`,
    });
  }

  if (item.breached) {
    factors.push({
      factor: 'breach',
      points: BREACH_BONUS,
      detail: 'prazo estourado',
    });
  }

  if (item.quantity > 1) {
    factors.push({
      factor: 'quantity',
      points: (item.quantity - 1) * QUANTITY_WEIGHT,
      detail: `quantidade ${item.quantity}`,
    });
  }

  const score = factors.reduce((sum, f) => sum + f.points, 0);

  return {
    orderItemId: item.orderItemId,
    orderId: item.orderId,
    productName: item.productName ?? null,
    score,
    waitedMinutes: waited,
    targetMinutes: target,
    overdueMinutes: overdue,
    factors,
  };
}

/**
 * Ordena a fila por score desc. Desempate determinístico: mais antigo primeiro
 * (sentAt asc), depois orderItemId — para a fila ser estável e reproduzível.
 */
export function rankKitchenItems(
  items: ReadonlyArray<RankableItem>,
  now: Date,
): RankedItem[] {
  const scored = items.map((item) => ({
    ranked: scoreKitchenItem(item, now),
    sentAt: item.sentAt,
  }));

  scored.sort((a, b) => {
    if (b.ranked.score !== a.ranked.score) {
      return b.ranked.score - a.ranked.score;
    }
    const aTime = a.sentAt?.getTime() ?? Number.POSITIVE_INFINITY;
    const bTime = b.sentAt?.getTime() ?? Number.POSITIVE_INFINITY;
    if (aTime !== bTime) return aTime - bTime;
    return a.ranked.orderItemId.localeCompare(b.ranked.orderItemId);
  });

  return scored.map((s) => s.ranked);
}
