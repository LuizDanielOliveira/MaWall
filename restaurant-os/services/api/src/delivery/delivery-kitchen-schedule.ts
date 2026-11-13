import { resolveScheduledPreparationStart } from '../integrations/channel-order-materializer';
import { isPartnerDelivery } from '../orders/channel-origin';

/**
 * PRONTIDAO DA COZINHA, AGENDAMENTO E LOGISTICA DO PARCEIRO — as tres
 * perguntas que o painel de entregas e o despacho fazem ao PEDIDO por tras da
 * parada (27/09/2026, U04/C02/C08 do roteiro).
 *
 * Modulo puro, sem I/O: quem le o banco e o chamador, em lote (a comanda vem
 * no MESMO select da parada; o ticket publico numa consulta so para a tela
 * inteira). Aqui so se decide, e cada decisao prefere "nao sei" (`null`) a
 * inventar: sem pedido ou sem comanda nao ha prontidao; sem hora combinada nao
 * ha agendamento; sem `deliveredBy` a entrega e da casa — a mesma regra do
 * aceite (`resolveDeliveryRoute`) e do reporte reverso.
 */

export type KitchenState = 'READY' | 'IN_KITCHEN';

/**
 * A comanda como o select do painel a devolve: so status e hora de pronto. O
 * status e `KitchenTicketStatus` no banco; `string` aqui para o modulo nao
 * depender do client gerado.
 */
export type KitchenTicketFact = {
  status: string;
  readyAt: Date | null;
};

export type KitchenReadiness = {
  kitchenState: KitchenState | null;
  kitchenReadyAt: string | null;
};

const NO_KITCHEN: KitchenReadiness = Object.freeze({
  kitchenState: null,
  kitchenReadyAt: null,
});

/**
 * O ESTADO DA COZINHA DO PEDIDO, pelas comandas NAO canceladas.
 *
 * - `IN_KITCHEN`: alguma comanda ainda OPEN/IN_PREPARATION — basta uma para a
 *   sacola nao estar completa.
 * - `READY`: ha ao menos uma comanda e TODAS estao READY/DELIVERED.
 * - `null`: sem pedido, sem comanda (ou so canceladas). Nunca "pronto" por
 *   ausencia de prova.
 *
 * `kitchenReadyAt` e o MAIOR `readyAt` quando o estado e READY — o instante
 * em que a ULTIMA comanda ficou pronta, que e quando o pedido inteiro ficou.
 * Se alguma comanda pronta nao tem `readyAt` (entregue ao expedidor sem passar
 * por PRONTO), o maior dos outros NAO e a hora do pedido: fica `null`, porque
 * a hora verdadeira pode ser depois dele. O estado continua READY.
 */
export function kitchenReadinessOf(
  tickets: readonly KitchenTicketFact[] | null | undefined,
): KitchenReadiness {
  const active = (tickets ?? []).filter(
    (ticket) => ticket.status !== 'CANCELLED',
  );
  if (active.length === 0) return NO_KITCHEN;
  if (
    active.some(
      (ticket) =>
        ticket.status === 'OPEN' || ticket.status === 'IN_PREPARATION',
    )
  ) {
    return { kitchenState: 'IN_KITCHEN', kitchenReadyAt: null };
  }
  if (
    !active.every(
      (ticket) => ticket.status === 'READY' || ticket.status === 'DELIVERED',
    )
  ) {
    // Status fora do enum conhecido: a pergunta nao tem resposta honesta.
    return NO_KITCHEN;
  }
  const stamps = active.map((ticket) => ticket.readyAt);
  const allStamped = stamps.every(
    (stamp): stamp is Date =>
      stamp instanceof Date && Number.isFinite(stamp.getTime()),
  );
  return {
    kitchenState: 'READY',
    kitchenReadyAt: allStamped
      ? new Date(
          Math.max(...stamps.map((stamp) => stamp.getTime())),
        ).toISOString()
      : null,
  };
}

/** O vinculo do canal como o painel e o despacho o leem. */
export type ChannelScheduleFact = {
  orderTiming?: string | null;
  scheduledTo?: Date | string | null;
  preparationStartAt?: Date | string | null;
  deliveredBy?: string | null;
};

function validDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * A HORA AGENDADA DO PEDIDO, das fontes reais:
 *
 * - pedido do link publico: `PublicOrderTicket.scheduledFor` (a janela que o
 *   cliente escolheu; `null` = para agora);
 * - pedido de canal: `ChannelOrderLink.scheduledTo`, e so quando o payload
 *   disse `SCHEDULED` — a mesma leitura de `promisedDeliveryAt`, que e o que o
 *   aceite grava em `DeliveryOrder.promisedAt`.
 *
 * `null` quando e "para agora" ou quando nenhuma fonte diz. Nunca `placedAt`.
 */
export function scheduledForOf(input: {
  ticketScheduledFor?: Date | null;
  channelLink?: ChannelScheduleFact | null;
}): Date | null {
  const fromTicket = validDate(input.ticketScheduledFor);
  if (fromTicket) return fromTicket;
  const link = input.channelLink;
  if (!link) return null;
  if (String(link.orderTiming ?? '').toUpperCase() !== 'SCHEDULED') {
    return null;
  }
  return validDate(link.scheduledTo);
}

/**
 * A PARTIR DE QUANDO O PEDIDO AGENDADO PODE SAIR — a politica que ja existe,
 * reusada, nunca uma terceira:
 *
 * - link publico: a PROMOCAO do ticket, `scheduledFor - prepMinutesMax` da
 *   filial. E o instante em que a caixa de entrada o mostra e o aceite deixa
 *   de recusa-lo (`public-order-inbox.service.ts`); antes dele a cozinha nem
 *   pode ter comecado.
 * - canal do parceiro: `resolveScheduledPreparationStart` — o
 *   `preparationStartAt` do parceiro ou, sem ele, o inicio da janela. E a
 *   mesma barreira da comanda ("a cozinha NUNCA abre antes desta hora") e do
 *   aviso de despacho ao parceiro (`CHANNEL_DISPATCH_BEFORE_PREPARATION`).
 *
 * `null` = pedido imediato (sem barreira).
 */
export function dispatchNotBeforeOf(input: {
  ticketScheduledFor?: Date | null;
  channelLink?: ChannelScheduleFact | null;
  prepMinutesMax: number;
  now: Date;
}): Date | null {
  const fromTicket = validDate(input.ticketScheduledFor);
  if (fromTicket) {
    return new Date(fromTicket.getTime() - input.prepMinutesMax * 60_000);
  }
  if (!input.channelLink) return null;
  return resolveScheduledPreparationStart(input.channelLink, input.now);
}

/**
 * A ENTREGA E DO PARCEIRO? `deliveredBy === 'IFOOD'` e o unico valor que tira
 * a logistica da casa; ausente ou `MERCHANT` e frota propria (a regra do
 * aceite, do reporte reverso e do aviso de despacho).
 */
export function isPartnerLogistics(
  link: { deliveredBy?: string | null } | null | undefined,
): boolean {
  return isPartnerDelivery(link?.deliveredBy);
}

/** O pedido saiu da cozinha para o despacho: `Order.status` READY ou DELIVERED. */
export function isOrderReadyToLeave(
  status: string | null | undefined,
): boolean {
  return status === 'READY' || status === 'DELIVERED';
}

/** Por que a parada nao sai agora, na ordem em que o despacho pergunta. */
export type DepartureBlockReason =
  'PARTNER_LOGISTICS' | 'SCHEDULED_NOT_DUE' | 'ORDER_NOT_READY';

export type DepartureFacts = {
  /** `null` = parada sem pedido (balcao, telefone): nao ha forno nem agenda. */
  orderId: string | null;
  /**
   * `Order.status`. `undefined` = o pedido nao apareceu na leitura: a MESMA
   * leniencia do despacho (quem nao existe nao segura ninguem).
   */
  orderStatus?: string | null;
  channelLink?: { deliveredBy?: string | null } | null;
  /** `dispatchNotBeforeOf` (ou a mesma politica); `null` = pedido imediato. */
  notBefore: Date | null;
};

/**
 * A PARADA PODE SAIR AGORA? — o predicado UNICO (Entregas V3 8.2, V3-AI04
 * item 3 do desenho da Sinapse).
 *
 * Ate aqui havia duas respostas para "esta pronto": o despacho perguntava ao
 * `Order.status` (READY/DELIVERED) e a Sinapse as comandas (todas
 * READY/DELIVERED). Elas podiam discordar, e a sugestao "sair agora" nascia
 * de uma resposta que o despacho recusava. Agora os dois leem daqui:
 *
 *  1. logistica do parceiro (C08) — a frota da casa nao leva;
 *  2. agendado antes da janela (C02) — `notBefore` no futuro;
 *  3. pedido que ainda nao esta PRONTO — `Order.status` fora de READY/DELIVERED.
 *
 * Devolve o PRIMEIRO motivo nessa ordem (a mesma do guard do clique e das
 * paradas que ficam em `skipped`), ou `null` quando a parada pode sair. O
 * que cada chamador faz com o motivo e dele: o clique recusa, as outras
 * paradas do despacho manual ficam nomeadas, e a Sinapse so chama de
 * "pronto observado" o que este predicado libera.
 */
export function departureEligibility(
  facts: DepartureFacts,
  now: Date,
): DepartureBlockReason | null {
  if (facts.orderId === null) return null;
  if (isPartnerLogistics(facts.channelLink)) return 'PARTNER_LOGISTICS';
  if (facts.notBefore && facts.notBefore > now) return 'SCHEDULED_NOT_DUE';
  if (facts.orderStatus === undefined) return null;
  return isOrderReadyToLeave(facts.orderStatus) ? null : 'ORDER_NOT_READY';
}
