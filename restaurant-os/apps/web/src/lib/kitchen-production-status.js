/**
 * O que conta como PRODUCAO PENDENTE numa mesa — a regra do servidor, escrita
 * uma vez.
 *
 * POR QUE ISTO EXISTE. O backend bloqueia solicitar a conta enquanto houver
 * ticket em `OPEN`, `IN_PREPARATION` **ou `READY`** (services/api/src/bills/
 * bills.service.ts, ramo `blockBillRequestWithPendingProduction`). READY e
 * comida PRONTA no balcao e ainda NAO entregue — o cliente nao recebeu, entao
 * a conta nao fecha.
 *
 * O app do garcom mantinha a propria lista e esquecia justamente o READY. Com
 * um prato pronto no balcao a tela oferecia "Fechar conta", escondia a faixa
 * que explica a regra, e o toque voltava 400 — uma regra que a tela conhecia,
 * tinha escrito e escolhia nao mostrar exatamente no estado em que ela morde.
 *
 * Duas copias da mesma lista sempre divergem na proxima mudanca do servidor.
 * Agora ha uma so, e ela e o que os dois consumidores leem.
 */

/**
 * Status de TICKET que ainda prendem a mesa. Espelha o `in: [...]` da consulta
 * de producao pendente no servidor.
 */
export const ACTIVE_PRODUCTION_TICKET_STATUSES = Object.freeze([
  "OPEN",
  "IN_PREPARATION",
  "READY",
]);

/**
 * Status de PEDIDO equivalentes, para quem so tem o pedido em maos. Mesma
 * ideia: enviado ou pronto sem entrega continua sendo producao viva.
 */
export const ACTIVE_PRODUCTION_ORDER_STATUSES = Object.freeze([
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);

/** O ticket ainda prende a mesa? */
export function isActiveProductionTicket(status) {
  return ACTIVE_PRODUCTION_TICKET_STATUSES.includes(status);
}

/** O pedido ainda prende a mesa? */
export function isActiveProductionOrder(status) {
  return ACTIVE_PRODUCTION_ORDER_STATUSES.includes(status);
}
