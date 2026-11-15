import type { Order } from "../../lib/api";
import { isMarketplaceOrigin, isPartnerDelivery } from "../../lib/channel-origin.js";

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
  /**
   * `dispatchReady` da logistica: o servidor diz que a cozinha daqui nao tem
   * mais nada a fazer no pedido (`channelDispatchReady`), e ele pode sair
   * mesmo sem estar PRONTO: a cozinha roda no PDV externo, ou nada que falta
   * passa pela cozinha (o servico sem praca). O pedido encalhado, sem praca so
   * porque a filial esta sem nenhuma ativa, NAO sai: espera a praca voltar e
   * a cozinha marcar pronto. Ausente = so o status decide.
   */
  dispatchReady?: boolean;
};

/**
 * Status do vinculo em que o pedido JA SAIU da loja pelo parceiro. Os dois
 * vocabularios, porque o vinculo guarda ora o status do registro (DISPATCHED,
 * CONCLUDED...), ora o codigo curto do evento (DSP, CON...) — a mesma dupla de
 * `CHANNEL_LEFT_KITCHEN_STATUSES` no servidor.
 */
const PARTNER_DISPATCHED_STATUSES = ["DISPATCHED", "DSP", "CONCLUDED", "CON"];

/**
 * Status em que o parceiro ENCERROU o pedido — a MESMA lista com que o servidor
 * responde 409 CHANNEL_DISPATCH_ALREADY_CONCLUDED (`notifyDispatched`).
 *
 * Ela precisa ser a mesma: como o DELIVERED local nao esconde mais o botao, um
 * pedido que o passe antigo entregou e o iFood depois CANCELOU voltava a
 * oferecer "Saiu para entrega" — a sincronizacao grava CANCELLED no vinculo mas
 * nao mexe no pedido ja DELIVERED. O clique so podia comprar um 409 que nunca
 * vai passar, com a tela pedindo "tente de novo".
 */
const PARTNER_CLOSED_STATUSES = ["CONCLUDED", "CON", "CANCELLED", "CAN"];

/** Codigo do 409 de despacho de pedido que o parceiro ja encerrou. */
export const CHANNEL_DISPATCH_ALREADY_CONCLUDED =
  "CHANNEL_DISPATCH_ALREADY_CONCLUDED";

function partnerStatus(order: Pick<Order, "channelLink">): string | null {
  const status = order.channelLink?.externalStatus;
  return typeof status === "string" ? status : null;
}

/** Ja saiu: corrida local em rota ou entregue, ou o parceiro despachou/concluiu. */
export function channelOrderDispatched(
  order: Pick<Order, "delivery" | "channelLink">,
): boolean {
  const status = partnerStatus(order);
  return (
    order.delivery?.status === "DISPATCHED" ||
    order.delivery?.status === "DELIVERED" ||
    (status !== null && PARTNER_DISPATCHED_STATUSES.includes(status))
  );
}

/** O parceiro encerrou (concluiu ou cancelou): nao ha mais despacho a avisar. */
export function channelOrderClosedByPartner(
  order: Pick<Order, "channelLink">,
): boolean {
  const status = partnerStatus(order);
  return status !== null && PARTNER_CLOSED_STATUSES.includes(status);
}

/** Status em que o parceiro CANCELOU (nao concluiu) o pedido. */
const PARTNER_CANCELLED_STATUSES = ["CANCELLED", "CAN"];

/**
 * O parceiro CANCELOU — que nao e o mesmo que ter concluido.
 *
 * Para o despacho os dois sao iguais (nao ha mais o que avisar), e por isso
 * `channelOrderClosedByPartner` os junta. Para a LISTA sao opostos: o pedido
 * concluido nao pede nada, e o cancelado com comida feita aqui pede uma
 * decisao agora. Mandar os dois para "Concluidos hoje" escondia o segundo no
 * grupo recolhido.
 */
export function channelOrderCancelledByPartner(
  order: Pick<Order, "channelLink">,
): boolean {
  const status = partnerStatus(order);
  return status !== null && PARTNER_CANCELLED_STATUSES.includes(status);
}

export function canOfferChannelDispatch(input: ChannelDispatchGateInput): boolean {
  const { order } = input;
  return (
    input.authorityKnown &&
    input.canDispatch &&
    isMarketplaceOrigin(order.origin) &&
    order.channel === "DELIVERY" &&
    !isPartnerDelivery(input.deliveredBy) &&
    // So sai o que esta PRONTO (14/11/2026), a mesma regra do servidor
    // (`channelDispatchReady`): o pedido 6124 do iFood foi despachado ainda em
    // preparo, a comanda sumiu do passe e a Central recusou a saida. Fora do
    // PRONTO, quem libera e o servidor (`dispatchReady`), so quando a cozinha
    // nao tem mais nada a fazer no pedido.
    order.status !== "DRAFT" &&
    order.status !== "CANCELLED" &&
    (order.status === "READY" ||
      order.status === "DELIVERED" ||
      input.dispatchReady === true) &&
    !channelOrderDispatched(order) &&
    !channelOrderClosedByPartner(order) &&
    !input.preparationNotDue
  );
}

/** O 409 do pedido que o parceiro ja encerrou, lido do corpo da resposta. */
export function channelDispatchAlreadyConcluded(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const payload = (error as { payload?: unknown }).payload;
  if (typeof payload !== "object" || payload === null) return false;
  return (
    (payload as { code?: unknown }).code === CHANNEL_DISPATCH_ALREADY_CONCLUDED
  );
}

/**
 * A mensagem do erro do despacho. "Tente de novo" e um convite a repetir o que
 * nunca vai passar quando o parceiro ja encerrou o pedido: esse caso tem texto
 * proprio nos dois catalogos.
 */
export function channelDispatchErrorKey(error: unknown): string {
  return channelDispatchAlreadyConcluded(error)
    ? "orders.channelDispatch.alreadyConcluded"
    : "orders.channelDispatch.error";
}
