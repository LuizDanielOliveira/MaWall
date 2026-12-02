import {
  apiFetch,
  type DeliveryDispatchResult,
  type DeliveryRoutePlan,
  type ReadyClock,
  type ReadyConfirmInput,
  type ReadyConfirmResult,
  type ReadySnoozeResult,
  type ReadyUndoResult,
} from "../../lib/api";
import type { StoresOverview } from "../../lib/storefront-admin-api";

/**
 * AS CHAMADAS QUE SO A TELA DE TUDO FAZ (07/11/2026), fora de `api.ts` de
 * proposito: `api.ts` viaja no fecho de ENTRADA do painel, que esta no teto de
 * bytes, e estas so existem aqui. O contrato que cruza cliente e servidor
 * (`api-routes-exist-contract.test.mjs`) le este arquivo tambem -- por isso
 * todo caminho e escrito com crase, como em `api.ts`.
 */

/**
 * O PRONTO PELO TEMPO (15/11/2026): a hora do servidor com o modo da filial,
 * confirmar o pronto de um pedido inteiro, o +5 min e o desfazer do +5.
 *
 * So `use-tudo-ready.ts` chama o confirmar, e sempre depois da espera de 5 s.
 * A chave de idempotencia vem do GESTO: o reenvio do mesmo gesto (rede que
 * caiu, tela que saiu no meio) usa a mesma chave por ate 2 min, e o servidor
 * devolve a mesma resposta em vez de gravar duas vezes.
 */
export const tudoReadyApi = {
  /**
   * A mesma resposta de `kdsReadyClock` (kds/kds-api.ts): as duas telas
   * dividem a consulta `["ready-clock"]`.
   */
  clock(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<ReadyClock>(`/kitchen/ready-clock`, {
      token,
      signal: options.signal,
    });
  },

  /** As comandas vivas que a tela via no toque, o motivo e de onde veio. */
  confirm(token: string, orderId: string, input: ReadyConfirmInput, idempotencyKey: string) {
    return apiFetch<ReadyConfirmResult>(`/kitchen/orders/${orderId}/ready`, {
      token,
      method: "PATCH",
      body: { ticketIds: [...input.ticketIds], intent: input.intent, via: input.via },
      idempotencyKey,
    });
  },

  /** +5 min: empurra o "deve estar pronto"; o prazo e o status nunca mudam. */
  snooze(token: string, orderId: string, ticketIds: readonly string[], idempotencyKey: string) {
    return apiFetch<ReadySnoozeResult>(`/kitchen/orders/${orderId}/snooze`, {
      token,
      method: "PATCH",
      body: { ticketIds: [...ticketIds] },
      idempotencyKey,
    });
  },

  /** Volta o +5 pelo `snoozeToken` (ate 15 s no servidor; a tela oferece 2,4 s). */
  undoSnooze(token: string, orderId: string, snoozeToken: string) {
    return apiFetch<ReadyUndoResult>(`/kitchen/orders/${orderId}/snooze/undo`, {
      token,
      method: "PATCH",
      body: { snoozeToken },
    });
  },
};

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

/**
 * OS CANAIS NA BARRA (27/11/2026): o retrato das lojas dos parceiros, o mesmo
 * de Integracoes > Lojas (`storefrontAdminApi.storesOverview`). A chamada e
 * repetida aqui, e so o TIPO vem de la: importar o modulo inteiro tiraria-o
 * de dentro de Integracoes para um pedaco proprio, baixado em toda rota.
 */
export const tudoChannelsApi = {
  overview(token: string, options: { signal?: AbortSignal } = {}) {
    return apiFetch<StoresOverview>(`/v1/storefront/stores/overview`, {
      token,
      signal: options.signal,
    });
  },
};
