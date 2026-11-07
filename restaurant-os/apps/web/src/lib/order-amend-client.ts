import {
  apiFetch,
  type Order,
  type OrderAmendBody,
  type OrderAmendPreview,
  type OrderCustomerSuggestion,
} from "./api";

/**
 * EDITAR E CANCELAR O PEDIDO JA FEITO e a agenda de clientes do pedido
 * (06/11/2026), fora de `api.ts` de proposito: `api.ts` viaja no fecho de
 * ENTRADA do painel, que esta no teto de bytes, e estas quatro chamadas so
 * existem em Pedidos e nos modais de pedido. O contrato que cruza cliente e
 * servidor (`api-routes-exist-contract.test.mjs`) le este arquivo tambem — por
 * isso todo caminho aqui e escrito com crase, como em `api.ts`.
 */
export const orderAmendApi = {
  /** O que a edicao faria (papeis por praca e total). Nao grava. */
  preview(token: string, orderId: string, body: OrderAmendBody) {
    return apiFetch<OrderAmendPreview>(`/orders/${orderId}/amend/preview`, {
      method: "POST",
      token,
      body,
    });
  },

  /** A sacola NOVA inteira; o servidor decide o papel de cada praca. */
  amend(token: string, orderId: string, body: OrderAmendBody) {
    return apiFetch<Order>(`/orders/${orderId}/amend`, {
      method: "POST",
      token,
      body,
    });
  },

  /** Cancela o pedido sem mesa ja enviado: aviso CANCELADO em cada praca. */
  void(token: string, orderId: string, body: { reason: string }) {
    return apiFetch<Order>(`/orders/${orderId}/void`, {
      method: "POST",
      token,
      body,
    });
  },

  /** Clientes salvos para o modal de pedido (nome ou telefone). */
  customers(token: string, search: string) {
    return apiFetch<OrderCustomerSuggestion[]>(`/orders/customer-suggestions`, {
      token,
      query: { search },
    });
  },
};
