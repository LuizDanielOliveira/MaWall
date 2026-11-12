/*
 * O QUE ESTA PESSOA PODE FAZER NO NOVO PEDIDO.
 *
 * As MESMAS decisoes das telas donas de cada coisa (manifestos de
 * `lib/section-access.js`), como `tudoAccess` faz na Tela de Tudo: quem nao
 * cria entrega em Pedidos nao cria aqui. Receber ("Cobrar agora") exige so o
 * que o servidor cobra em `POST /bills/:id/payments` (`bill.payment.register`),
 * como o Vender. Aba sem permissao SOME ("porta pintada e pior que porta
 * ausente").
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import {
  sectionAccessDecision,
  sectionAllowsAction,
  sectionAllowsQuery,
  type SectionAccessContext,
} from "../../../lib/section-access";
import type { AdjustPerms } from "./adjust";

export type NovoPedidoAbilities = {
  open: boolean;
  delivery: boolean;
  deliveryMap: boolean;
  table: boolean;
  /**
   * Ler os pedidos da mesa (`GET /orders/session/:id` cobra `order.view`). A
   * aba Mesa nao depende disso; sem ela, tentar ler de novo nao adianta.
   */
  tableLines: boolean;
  tableOpen: boolean;
  tableReopen: boolean;
  receive: boolean;
  /** A regra de tela de antes da S3: quem configura a entrega libera. */
  outOfRange: boolean;
  /** A chave da S3 (`delivery.out_of_range`), quando o servidor a anuncia. */
  outOfRangeServer: boolean;
  customerSuggest: boolean;
  /** Os Ajustes: o que esta pessoa faz sozinha (contrato dos Ajustes, 2). */
  adjust: AdjustPerms;
};

export function novoPedidoAbilities(
  context: SectionAccessContext,
  can: (permission: string) => boolean = (permission) =>
    (context.permissions ?? []).includes(permission),
): NovoPedidoAbilities {
  const action = (section: Parameters<typeof sectionAllowsAction>[0], id: string) =>
    sectionAllowsAction(section, id, context);
  const open = action("orders", "order-create");
  return {
    open,
    // A capacidade de entregas (DELIVERY_ENABLED) vem com o manifesto de
    // Entregas: sem ela, a aba nao existe nem para quem tem a permissao. A
    // pergunta e feita a decisao da secao com a permissao de ver garantida,
    // para sobrar so a capacidade (a mesma regra, sem copiar a chave).
    delivery:
      action("orders", "order-create-delivery") &&
      sectionAccessDecision("delivery", { ...context, permissions: ["delivery.view"] }).allowed,
    deliveryMap: can("delivery.view"),
    // A Mesa do modal usa as rotas que a secao "tables" (a da Tela de Tudo, cujo
    // visual o modal segue) declara: mesas (table.view), abrir, criar, itens,
    // enviar e pedir a conta. A secao "floor" exige tambem o mapa do salao
    // (floor_map.view), que nenhuma rota da Mesa cobra: escondia a aba de quem
    // o servidor deixaria lancar. Quem tem a "floor" tem a "tables", entao
    // ninguem perde a aba.
    table:
      action("tables", "order-create") &&
      action("tables", "order-item-add") &&
      action("tables", "order-send") &&
      sectionAllowsQuery("tables", "tables", context),
    tableLines: can("order.view"),
    tableOpen: action("tables", "table-open"),
    tableReopen: action("tables", "bill-request"),
    receive: can("bill.payment.register"),
    // Ate a S3 a regra e so de tela: gerente (configura a entrega) libera.
    // Com a S3 anunciada (`out-of-range-permission`), vale a chave dela.
    outOfRange: can("delivery.config.manage"),
    outOfRangeServer: can("delivery.out_of_range"),
    customerSuggest: can("order.create"),
    adjust: {
      discount: can("bill.discount.apply"),
      discountHigh: can("bill.discount.high"),
      fee: can("order.delivery_fee.override"),
      service: can("bill.service.adjust"),
    },
  };
}
