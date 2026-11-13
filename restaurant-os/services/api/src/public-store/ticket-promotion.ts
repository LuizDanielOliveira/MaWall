/**
 * QUANDO O TICKET AGENDADO DO LINK VOLTA PARA A FILA DE AGORA (Onda 2, D5).
 *
 * A fila separa "agora" de "agendado" por `scheduledFor <= agora + preparo
 * maximo da filial` (`PublicOrderInboxService.list`). A tela nao conhece o
 * preparo da filial, entao nao tinha como dizer "abre as 20:55": so "agendado
 * para as 21:30". O servidor manda o instante pronto, com o MESMO preparo que
 * decide a fila — duas contas sobre o mesmo minuto divergiriam no primeiro
 * ajuste de configuracao.
 *
 * `promotesAt = scheduledFor - preparo maximo`. Ticket sem hora marcada (o
 * imediato e o historico) devolve `null`. Num ticket que ja esta na fila de
 * agora o instante e o passado: e quando ele foi promovido.
 */
export function ticketPromotesAt(
  scheduledFor: Date | null,
  prepMinutesMax: number,
): string | null {
  if (!scheduledFor) return null;
  return new Date(
    scheduledFor.getTime() - prepMinutesMax * 60_000,
  ).toISOString();
}

export function withPromotesAt<T extends { scheduledFor: Date | null }>(
  tickets: readonly T[],
  prepMinutesMax: number,
): Array<T & { promotesAt: string | null }> {
  return tickets.map((ticket) => ({
    ...ticket,
    promotesAt: ticketPromotesAt(ticket.scheduledFor, prepMinutesMax),
  }));
}
