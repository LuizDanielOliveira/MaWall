import { DeliveryStatus, OrderChannel, OrderOrigin } from '@prisma/client';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/**
 * ATE ONDE O PASSE LEVA UM PEDIDO.
 *
 * Medido na homologacao do iFood em 11/09/2026: o pedido 6374 (iFood, ENTREGA
 * propria, imediato) foi aceito, a cozinha marcou pronto e tocou "Entregue ao
 * salao". `deliverTicket` gravou comanda, itens e pedido DELIVERED sem olhar de
 * onde o pedido veio; o detalhe escondeu "Saiu para entrega" por causa do
 * DELIVERED; e o diario do parceiro ficou so com ACCEPT_ORDER e
 * START_PREPARATION, sem DISPATCH_ORDER. O mesmo aconteceu com 6230 e 7936.
 *
 * A REGRA DO DONO: pedido do iFood e pedido de ENTREGA da loja publica nao
 * terminam no passe. A cozinha leva ate PRONTO; quem conclui e o canal (o CON
 * do iFood, depois do despacho, da coleta do entregador dele ou da retirada) ou
 * a Central de Rotas (a corrida). Mesa, balcao e retirada da loja continuam
 * terminando no passe, porque ali o passe e o unico gatilho que existe.
 *
 * Funcao pura de proposito: a mesma tabela mora espelhada na tela
 * (`apps/web/src/kds/kds-pass-release.ts`) e as duas tem teste proprio. As tres
 * rotas de entrega (cozinha, bar e mesa) convergem em `deliverTicket`, entao
 * uma guarda so cobre todas.
 */
export type PassReleaseVerdict =
  /** Mesa, balcao e entrega interna: o passe conclui, como sempre. */
  | 'FLOOR'
  /** Loja publica, retirada: o passe conclui ("Retirado pelo cliente"). */
  | 'CUSTOMER_PICKUP'
  /**
   * Loja publica, entrega SEM corrida viva. Sem coordenada o aceite nao cria
   * `DeliveryOrder`, e `POST /delivery` nao cria corrida para pedido que ja
   * existe: ninguem mais conclui. Recusar aqui deixaria o pedido PRONTO para
   * sempre e o cliente lendo "Pronto" no rastreio. O passe conclui, com o
   * rotulo "Entregue ao cliente" — nunca "ao salao".
   */
  | 'CUSTOMER_HANDOFF'
  /** iFood, qualquer canal: o passe vai ate PRONTO; o CON conclui. */
  | 'CHANNEL_OWNS_CONCLUSION'
  /** Loja publica com corrida viva: o passe vai ate PRONTO; a corrida conclui. */
  | 'ROUTE_OWNS_CONCLUSION';

export type PassReleaseOrder = {
  origin: OrderOrigin;
  channel: OrderChannel;
  /**
   * A corrida do pedido, `null` quando nao existe. So o status importa aqui.
   *
   * OBRIGATORIO de proposito. Enquanto era opcional, um ticket lido SEM a
   * corrida no `include` compilava: `delivery` chegava `undefined`, a linha
   * abaixo lia isso como "sem corrida", o veredito virava CUSTOMER_HANDOFF e o
   * passe gravava "Entregue ao cliente" num pedido com entregador a caminho —
   * com o spec inteiro verde, porque o duble injeta a corrida na mao. Agora
   * `ticketInclude()` sem `delivery` nao compila.
   */
  delivery: { status: DeliveryStatus } | null;
};

/** Codigo do 409 que o passe recebe ao tentar concluir pedido de canal. */
export const KITCHEN_DELIVER_CHANNEL_ORDER = 'KITCHEN_DELIVER_CHANNEL_ORDER';

export function passReleaseVerdict(
  order: PassReleaseOrder,
): PassReleaseVerdict {
  if (isChannelOrderOrigin(order.origin)) return 'CHANNEL_OWNS_CONCLUSION';
  if (order.origin !== OrderOrigin.PUBLIC_LINK) return 'FLOOR';
  if (order.channel === OrderChannel.TAKEAWAY) return 'CUSTOMER_PICKUP';
  if (order.channel !== OrderChannel.DELIVERY) return 'FLOOR';
  // Corrida CANCELADA conta como sem corrida: ela nao vai concluir nada.
  const route = order.delivery;
  if (route && route.status !== DeliveryStatus.CANCELLED) {
    return 'ROUTE_OWNS_CONCLUSION';
  }
  return 'CUSTOMER_HANDOFF';
}

/** O passe pode gravar DELIVERED para este veredito? */
export function passMayConclude(verdict: PassReleaseVerdict): boolean {
  return (
    verdict !== 'CHANNEL_OWNS_CONCLUSION' && verdict !== 'ROUTE_OWNS_CONCLUSION'
  );
}
