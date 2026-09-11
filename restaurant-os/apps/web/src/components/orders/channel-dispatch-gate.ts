import type { Order } from "../../lib/api";

/**
 * "SAIU PARA ENTREGA" (A-03) — quando o detalhe oferece o despacho do pedido no
 * parceiro: pedido do iFood de ENTREGA com frota PROPRIA (`deliveredBy` do
 * parceiro diferente de IFOOD; ausente conta como propria, como no servidor),
 * ja aceito, nao cancelado, ainda nao despachado (nem aqui nem no parceiro) e —
 * agendado — so depois do inicio de preparo. Sucesso trava o botao no painel:
 * o desfecho real chega como evento.
 *
 * SEM `order.status !== "DELIVERED"` DESDE 11/09/2026. Na homologacao do iFood
 * os pedidos 6374, 6230 e 7936 levaram "Entregue ao salao" no passe e viraram
 * DELIVERED aqui sem despacho nenhum; o botao sumiu e o parceiro nunca recebeu
 * DISPATCH_ORDER — o servidor sempre aceitou. Quem diz "ja saiu" e a corrida ou
 * o parceiro (`channelOrderDispatched`), e o servidor recusa o vinculo que o
 * parceiro ja concluiu (CHANNEL_DISPATCH_ALREADY_CONCLUDED).
 *
 * Modulo puro para ser AVALIADO em teste (`channel-dispatch-gate.test.mjs`), e
 * nao so lido como texto.
 */
export type ChannelDispatchGateInput = {
  /** A autoridade dos comandos de canal ja foi lida: nunca oferecer no escuro. */
  authorityKnown: boolean;
  /** `delivery.dispatch`. */
  canDispatch: boolean;
  order: Pick<Order, "origin" | "channel" | "status" | "delivery" | "channelLink">;
  /** `deliveredBy` da logistica do parceiro. */
  deliveredBy: string | null | undefined;
  /** Agendado antes do inicio de preparo combinado. */
  preparationNotDue: boolean;
};

/** Ja saiu: corrida local em rota ou entregue, ou o parceiro despachou/concluiu. */
export function channelOrderDispatched(
  order: Pick<Order, "delivery" | "channelLink">,
): boolean {
  return (
    order.delivery?.status === "DISPATCHED" ||
    order.delivery?.status === "DELIVERED" ||
    order.channelLink?.externalStatus === "DISPATCHED" ||
    order.channelLink?.externalStatus === "CONCLUDED"
  );
}

export function canOfferChannelDispatch(input: ChannelDispatchGateInput): boolean {
  const { order } = input;
  return (
    input.authorityKnown &&
    input.canDispatch &&
    order.origin === "IFOOD" &&
    order.channel === "DELIVERY" &&
    input.deliveredBy !== "IFOOD" &&
    order.status !== "DRAFT" &&
    order.status !== "CANCELLED" &&
    !channelOrderDispatched(order) &&
    !input.preparationNotDue
  );
}
