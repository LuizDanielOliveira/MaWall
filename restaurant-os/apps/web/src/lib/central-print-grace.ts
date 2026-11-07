import type { ChannelAutoPrintCandidate } from "./channel-auto-print";

/**
 * A FILA DO NAVEGADOR DEFERE A CENTRAL DO MAWALL DESKTOP (06/11/2026).
 *
 * O dono viu a previa do navegador 14 s depois de a comanda ja ter saido na
 * termica pela Central, achou que precisava imprimir de novo e caiu no dialogo
 * do Windows. A fila de Pedidos (`OrdersCenter`) passa os candidatos por aqui
 * antes do planejador:
 *
 * - a comanda que uma Central ja reservou ou imprimiu nao abre previa;
 * - numa filial com Central ativa, a comanda recem-nascida espera o respiro
 *   para a Central reserva-la. O respiro conta pelo instante em que os DADOS
 *   foram buscados, nao pelo relogio: uma resposta velha diria "a Central
 *   ainda nao pegou" para sempre. Com a Central desligada, a primeira resposta
 *   buscada depois do respiro imprime.
 *
 * Fora de `channel-auto-print.js` de proposito: aquele arquivo viaja na
 * entrada do painel, que esta no teto de bytes; este so na rota de Pedidos.
 */
export const CENTRAL_GRACE_MS = 20 * 1000;

export function withoutCentralTaken<T extends ChannelAutoPrintCandidate>(
  candidates: readonly T[] | undefined,
  observedAt: number,
): T[] {
  return (candidates ?? []).filter((candidate) => {
    const ticket = candidate.order.kitchenTickets?.find(
      (item) => item.id === candidate.ticketId,
    );
    if (!ticket) return true;
    if (ticket.printedByCentral) return false;
    const moment = Date.parse(candidate.candidateAt ?? "");
    return !(
      ticket.centralActive &&
      !Number.isNaN(moment) &&
      observedAt - moment < CENTRAL_GRACE_MS
    );
  });
}
