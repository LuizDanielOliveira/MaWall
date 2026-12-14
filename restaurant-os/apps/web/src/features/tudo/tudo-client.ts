import {
  apiFetch,
  type DeliveryDispatchResult,
  type DeliveryRoutePlan,
} from "../../lib/api";

/**
 * AS DUAS CHAMADAS DE ENTREGA QUE SO A TELA DE TUDO FAZ (07/11/2026), fora de
 * `api.ts` de proposito: `api.ts` viaja no fecho de ENTRADA do painel, que
 * esta no teto de bytes, e estas duas so existem aqui. O contrato que cruza
 * cliente e servidor (`api-routes-exist-contract.test.mjs`) le este arquivo
 * tambem -- por isso todo caminho e escrito com crase, como em `api.ts`.
 */
export const tudoDeliveryApi = {
  /**
   * "Saiu", com o FUNDO DE TROCO. A rota sempre aceitou `changeFundCents`
   * (`DispatchDeliveryDto`); a tela de Entregas nao mandava, e o recolher
   * esperava so as vendas. Sai TODA parada pronta atribuida ao motoboy; com
   * `expectedStopIds` o servidor recusa (409, composicao atual no corpo) se o
   * que sairia nao for o que a tela mostrou.
   *
   * A chave de idempotencia e sorteada por envio (`apiFetch`): a confirmacao
   * de presenca e um GESTO NOVO, com chave nova, nunca uma retentativa.
   */
  dispatch(
    token: string,
    deliveryId: string,
    options: {
      changeFundCents?: number;
      courierPresent?: boolean;
      expectedStopIds?: string[];
    },
  ) {
    return apiFetch<DeliveryDispatchResult>(`/delivery/${deliveryId}/dispatch`, {
      token,
      method: "POST",
      body: {
        routeIndex: 0,
        changeFundCents: options.changeFundCents,
        courierPresent: options.courierPresent,
        expectedStopIds: options.expectedStopIds,
      },
    });
  },

  /**
   * Tirar o motoboy, com o MOTIVO opcional (3 a 200) que a auditoria grava
   * desde 07/11/2026. Vale para a fila (ASSIGNED), para a rua (DISPATCHED) e
   * para o entregue ainda sem acerto: a entrega volta a PENDING.
   */
  unassign(token: string, deliveryId: string, reason?: string) {
    const trimmed = reason?.trim();
    return apiFetch<DeliveryRoutePlan>(`/delivery/${deliveryId}/unassign`, {
      token,
      method: "POST",
      body: trimmed && trimmed.length >= 3 ? { reason: trimmed.slice(0, 200) } : {},
    });
  },
};
