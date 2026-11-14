import type { Order } from "../../lib/api";
import { isMarketplaceOrigin } from "../../lib/channel-origin.js";

/**
 * O DESFECHO do pedido no parceiro, como tabela pura.
 *
 * Homologacao do iFood, 11/09/2026, Etapa 5 ("Validar pedidos"): o Portal nomeia
 * um pedido e pede para ver o status "Concluido". O iFood mandou CON e o sync
 * moveu o pedido local para DELIVERED — mas nenhuma tela escrevia "Concluido":
 * a lista e o painel diziam "Entregue", exatamente o que um pedido de mesa
 * tambem diz, e o unico selo de parceiro que existia era o de cancelamento.
 *
 * Modulo separado do componente de proposito, como `channel-dispatch-gate.ts`:
 * assim a tabela e AVALIADA em teste (`channel-conclusion-chip.test.mjs`) sem
 * montar React, e o arquivo do componente exporta so o componente.
 */
export type ChannelConclusion = "concluded" | "dispatched";

/**
 * O sync grava ora o nome do registro (`CONCLUDED`, `DISPATCHED`), ora o codigo
 * curto do evento (`CON`, `DSP`) — os dois vocabularios de
 * `TERMINAL_ORDER_STATUS` em `integration-sync.service.ts`. Ler so metade
 * deixaria o pedido concluido sem selo.
 */
const CONCLUSION_BY_EXTERNAL_STATUS: Record<string, ChannelConclusion> = {
  CONCLUDED: "concluded",
  CON: "concluded",
  DISPATCHED: "dispatched",
  DSP: "dispatched",
};

export function channelConclusionOf(
  order: Pick<Order, "origin" | "status" | "channelLink">,
): ChannelConclusion | null {
  if (!isMarketplaceOrigin(order.origin)) return null;
  // Pedido cancelado tem dono: o selo de cancelamento. Dois selos no mesmo
  // cartao se contradizem.
  if (order.status === "CANCELLED") return null;
  const status = order.channelLink?.externalStatus;
  if (!status) return null;
  return CONCLUSION_BY_EXTERNAL_STATUS[status.toUpperCase()] ?? null;
}
