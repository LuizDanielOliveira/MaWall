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

/**
 * A LINHA PEQUENA DO SELO (8.2): quem segura a saida. Quando o servidor diz
 * que e o ENTREGADOR (`blockedBy` `COURIER`: ainda na rua, volta vencida ou
 * depois da cozinha), a cozinha ouve isso — e nao "a corrida espera este
 * pedido", que a faria correr por uma saida que nao depende dela. Servidor
 * anterior (sem `blockedBy`): a regra de sempre, por `blocking`.
 */
export function departureHintNote(
  hint: Pick<KdsDepartureHint, "blocking" | "blockedBy">,
): "blocking" | "waitingCourier" | null {
  if (hint.blockedBy === "COURIER") return "waitingCourier";
  return hint.blocking ? "blocking" : null;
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
 * A dica tem as DUAS horas legiveis? `departAt` e `readyBy` sao o que o selo
 * escreve; uma que nao se le nao vira selo — e a mesma regra de "prazo
 * invalido = vencido": nao se mostra hora sem hora. Sem esta guarda, um
 * `new Date(NaN)` chegava ao `Intl.DateTimeFormat` do cartao e derrubava o
 * quadro inteiro em render.
 */
export function departureHintReadable(hint: KdsDepartureHint): boolean {
  return (
    Number.isFinite(Date.parse(hint.departAt)) &&
    Number.isFinite(Date.parse(hint.readyBy))
  );
}

/**
 * As dicas LEGIVEIS indexadas por pedido, SEM olhar o prazo do plano: quem
 * chama decide o vencimento (`departureHintsExpired`) — o board o decide uma
 * vez por resposta e so refaz o indice quando a resposta muda ou o plano
 * vence, nunca a cada tique do relogio. Um pedido com mais de uma dica (duas
 * entregas do mesmo pedido, ou o servidor repetiu) fica com a que bloqueia —
 * e, entre iguais, com a saida mais cedo: e a que a cozinha precisa honrar.
 * Uma dica com hora ilegivel e descartada (`departureHintReadable`).
 */
export function indexDepartureHints(
  hints: ReadonlyArray<KdsDepartureHint>,
): Map<string, KdsDepartureHint> {
  const byOrder = new Map<string, KdsDepartureHint>();
  for (const hint of hints) {
    if (!departureHintReadable(hint)) continue;
    const current = byOrder.get(hint.orderId);
    if (!current || compareDepartureHints(hint, current) < 0) {
      byOrder.set(hint.orderId, hint);
    }
  }
  return byOrder;
}

/**
 * A dica de cada PEDIDO com o prazo aplicado: vazio quando o plano venceu ou
 * nao ha resposta; caso contrario, o indice de `indexDepartureHints`.
 */
export function departureHintsByOrder(
  dto: KitchenDepartureHintsDto | null | undefined,
  nowMs: number,
): Map<string, KdsDepartureHint> {
  if (!dto || departureHintsExpired(dto, nowMs)) return new Map();
  return indexDepartureHints(dto.hints);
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
