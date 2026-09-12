/**
 * ATE ONDE O PASSE LEVA O PEDIDO — a tabela do dono, escrita A MAO, UMA vez.
 *
 * Espelho de `services/api/src/kitchen/pass-release-policy.ts`. Cada linha e
 * uma AFIRMACAO literal: dado este pedido, o passe devolve este trilho e
 * conclui (ou nao) o pedido. Nenhum valor aqui e calculado por codigo de
 * producao — se fosse, o teste que a le estaria comparando o modulo consigo
 * mesmo.
 *
 * POR QUE UM ARQUIVO SO: ela e lida por `kds-pass-release.test.mjs` (o passe) e
 * por `orders-next-action.test.mjs` (a linha da Central). A segunda ja nasceu
 * com a lista RECOPIADA a mao — e com 13 casos onde a primeira tem 14: o
 * ticket sem pedido na resposta ficou de fora justamente da tela que mais
 * recebe resposta incompleta. Copia de tabela envelhece sozinha; import nao.
 */
export const PASS_RELEASE_CASES = [
  {
    nome: "iFood entrega propria (o pedido 6374)",
    input: { origin: "IFOOD", channel: "DELIVERY" },
    release: "awaitDispatch",
    concludes: false,
  },
  {
    nome: "iFood entrega propria declarada",
    input: { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" },
    release: "awaitDispatch",
    concludes: false,
  },
  {
    nome: "iFood com entrega do iFood",
    input: { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" },
    release: "awaitCourier",
    concludes: false,
  },
  {
    nome: "iFood retirada",
    input: { origin: "IFOOD", channel: "TAKEAWAY" },
    release: "awaitPartner",
    concludes: false,
  },
  {
    nome: "iFood consumo no local",
    input: { origin: "IFOOD", channel: "DINE_IN" },
    release: "awaitPartner",
    concludes: false,
  },
  {
    nome: "loja publica entrega com corrida pendente",
    input: {
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      deliveryStatus: "PENDING",
    },
    release: "awaitDispatch",
    concludes: false,
  },
  {
    nome: "loja publica entrega com corrida em rota",
    input: {
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      deliveryStatus: "DISPATCHED",
    },
    release: "awaitDispatch",
    concludes: false,
  },
  {
    nome: "loja publica entrega sem corrida",
    input: { origin: "PUBLIC_LINK", channel: "DELIVERY" },
    release: "customerHandoff",
    concludes: true,
  },
  {
    nome: "loja publica entrega com corrida CANCELADA",
    input: {
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      deliveryStatus: "CANCELLED",
    },
    release: "customerHandoff",
    concludes: true,
  },
  {
    nome: "loja publica retirada",
    input: { origin: "PUBLIC_LINK", channel: "TAKEAWAY" },
    release: "customerPickup",
    concludes: true,
  },
  {
    nome: "mesa do salao",
    input: { origin: "INTERNAL", channel: "DINE_IN" },
    release: "floor",
    concludes: true,
  },
  {
    nome: "balcao",
    input: { origin: "INTERNAL", channel: "COUNTER" },
    release: "floor",
    concludes: true,
  },
  {
    nome: "entrega interna (fora da regra do dono)",
    input: { origin: "INTERNAL", channel: "DELIVERY", deliveryStatus: "PENDING" },
    release: "floor",
    concludes: true,
  },
  {
    nome: "ticket sem pedido na resposta",
    input: {},
    release: "floor",
    concludes: true,
  },
];
