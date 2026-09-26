import type {
  KitchenDepartureHintDto,
  KitchenDepartureHintsDto,
} from "../lib/api";

/**
 * A DICA DE SAIDA NO KDS (26/09/2026) — a parte PURA.
 *
 * O servidor diz, por pedido de entrega ja colocado numa corrida pela Sinapse,
 * a hora em que a moto sai (`departAt`) e ate quando o prato precisa estar
 * pronto (`readyBy`); `blocking` = a corrida inteira espera este pedido. Aqui
 * isso e casado com os tickets por `orderId` e ordenado com o que bloqueia
 * primeiro.
 *
 * O QUE ISTO NAO E: um comando. A fila da cozinha NUNCA se reordena por conta
 * da dica — `sortTicketVMs` (kds-model.ts) continua sendo a unica ordem, e
 * este modulo nao a toca. A dica e um selo no cartao, e some quando o plano
 * vence (`expiresAt`): uma hora de saida velha e pior que nenhuma.
 */

export type KdsDepartureHint = KitchenDepartureHintDto;

export type KdsTicketDepartureHint = {
  ticketId: string;
  orderId: string;
  hint: KdsDepartureHint;
};

/** O plano venceu? `expiresAt` invalido conta como vencido: nao se mostra hora sem prazo. */
export function departureHintsExpired(
  dto: KitchenDepartureHintsDto | null | undefined,
  nowMs: number,
): boolean {
  if (!dto) return true;
  const expiresMs = Date.parse(dto.expiresAt);
  if (!Number.isFinite(expiresMs)) return true;
  return expiresMs <= nowMs;
}

/** `blocking` primeiro; entre iguais, quem sai antes. */
export function compareDepartureHints(
  a: KdsDepartureHint,
  b: KdsDepartureHint,
): number {
  if (a.blocking !== b.blocking) return a.blocking ? -1 : 1;
  const departA = Date.parse(a.departAt);
  const departB = Date.parse(b.departAt);
  if (Number.isFinite(departA) && Number.isFinite(departB)) {
    if (departA !== departB) return departA - departB;
  } else if (Number.isFinite(departA)) {
    return -1;
  } else if (Number.isFinite(departB)) {
    return 1;
  }
  return a.orderId.localeCompare(b.orderId);
}

/**
 * A dica de cada PEDIDO. Um pedido com mais de uma dica (duas entregas do
 * mesmo pedido, ou o servidor repetiu) fica com a que bloqueia — e, entre
 * iguais, com a saida mais cedo: e a que a cozinha precisa honrar. Vazio
 * quando o plano venceu ou nao ha resposta.
 */
export function departureHintsByOrder(
  dto: KitchenDepartureHintsDto | null | undefined,
  nowMs: number,
): Map<string, KdsDepartureHint> {
  const byOrder = new Map<string, KdsDepartureHint>();
  if (!dto || departureHintsExpired(dto, nowMs)) return byOrder;
  for (const hint of dto.hints) {
    const current = byOrder.get(hint.orderId);
    if (!current || compareDepartureHints(hint, current) < 0) {
      byOrder.set(hint.orderId, hint);
    }
  }
  return byOrder;
}

/**
 * Casa as dicas com os tickets por `orderId`, `blocking` primeiro. Um ticket
 * sem dica nao entra; uma dica sem ticket na fila tambem nao (o pedido pode ja
 * ter saido da cozinha). A ORDEM DA FILA NAO E ESTA: esta lista serve para
 * quem quer saber "o que esta segurando uma moto", nao para redesenhar a fila.
 */
export function matchDepartureHints(
  dto: KitchenDepartureHintsDto | null | undefined,
  tickets: ReadonlyArray<{ id: string; orderId: string }>,
  nowMs: number,
): KdsTicketDepartureHint[] {
  const byOrder = departureHintsByOrder(dto, nowMs);
  if (byOrder.size === 0) return [];
  const matched: KdsTicketDepartureHint[] = [];
  for (const ticket of tickets) {
    const hint = byOrder.get(ticket.orderId);
    if (hint)
      matched.push({ ticketId: ticket.id, orderId: ticket.orderId, hint });
  }
  return matched.sort((a, b) => compareDepartureHints(a.hint, b.hint));
}
