/**
 * Pedido de MARKETPLACE — a pergunta que o painel fazia como `origin ===
 * "IFOOD"` querendo dizer "o parceiro e dono do ciclo deste pedido": ele se
 * aceita, nao se edita aqui, e quem conclui e o parceiro.
 *
 * Espelho de `services/api/src/orders/channel-origin.ts`. Com a 99Food a
 * pergunta precisa de UM lugar: um segundo marketplace que nao passasse em
 * cada um daqueles testes seria tratado como pedido da casa.
 *
 * REGRA DE OURO: para `"IFOOD"` toda funcao daqui responde exatamente o que o
 * teste antigo respondia. O que e do iFood de verdade (lista de motivos de
 * recusa, rastreio do entregador, cupom patrocinado) continua testando
 * `"IFOOD"` e NAO passa por este arquivo.
 *
 * E `.js` com `.d.ts` ao lado, e nao `.ts`, porque modulos puros de Pedidos
 * (`order-edit.ts`, por exemplo) sao carregados direto pelo `node --test`, que
 * exige a extensao no import e nao resolve `.ts` sem ela.
 */
export function isMarketplaceOrigin(origin) {
  return origin === "IFOOD" || origin === "NINETYNINE_FOOD";
}

/** `deliveredBy` quando o entregador e da 99Food (o servidor grava assim). */
export const NINETYNINE_FOOD_DELIVERED_BY = "99FOOD";

/**
 * A entrega e do PARCEIRO? `null`/ausente continua contando como entrega
 * propria, a regra de sempre. Para `"IFOOD"` a resposta e a do teste antigo.
 */
export function isPartnerDelivery(deliveredBy) {
  return deliveredBy === "IFOOD" || deliveredBy === NINETYNINE_FOOD_DELIVERED_BY;
}

/**
 * Prazo de aceite do marketplace, em segundos. O iFood cancela sozinho aos 8
 * minutos (o padrao que ja valia); a 99Food cancela aos 5 ("You must confirm
 * the order within 5 minutes", Order Webhooks do portal).
 */
export const NINETYNINE_FOOD_ACCEPTANCE_SLA_SECONDS = 5 * 60;

export function acceptanceSlaSecondsOf(origin, ifoodSlaSeconds) {
  return origin === "NINETYNINE_FOOD"
    ? NINETYNINE_FOOD_ACCEPTANCE_SLA_SECONDS
    : ifoodSlaSeconds;
}

/**
 * Os textos das telas de pedido de canal nasceram dizendo "iFood" ("Taxas do
 * iFood", "iFood avisado"). Num pedido da 99Food o mesmo texto sai com o nome
 * dela. Para qualquer outra origem devolve o PROPRIO `t`, intocado: o pedido do
 * iFood le exatamente as frases de sempre.
 */
export function partnerTranslator(t, origin) {
  if (origin !== "NINETYNINE_FOOD") return t;
  return (...args) => {
    const text = t(...args);
    return typeof text === "string" ? text.replaceAll("iFood", "99Food") : text;
  };
}

/**
 * Os parametros de origem da fila para o segmento escolhido.
 *
 * O segmento "iFood" vira "Apps" (iFood e 99Food juntos) so quando
 * `marketplaceGrouped` e verdadeiro — o painel liga isso depois de VER um
 * pedido da 99Food, coisa que so um servidor que conhece `originGroup`
 * produz. O servidor recusa parametro desconhecido: mandar `originGroup` a
 * uma API antiga derrubaria a fila. `origin` vai junto para que o recorte
 * continue certo mesmo que o grupo fosse ignorado.
 */
export function originQueryOf(origin, marketplaceGrouped) {
  if (origin === "ALL" || origin == null) return {};
  if (origin === "IFOOD" && marketplaceGrouped) {
    return { origin: "IFOOD", originGroup: "MARKETPLACE" };
  }
  return { origin };
}

/**
 * O mesmo `partnerTranslator`, pela fonte do quadro da cozinha (`KdsSource`).
 * Fora da 99Food devolve o proprio `t`.
 */
export function kdsPartnerTranslator(t, source) {
  return partnerTranslator(t, source === "ninetyNineFood" ? "NINETYNINE_FOOD" : null);
}
