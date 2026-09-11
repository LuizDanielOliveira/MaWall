import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * "CONCLUIDO PELO iFOOD" — o desfecho do pedido NO PARCEIRO, avaliado.
 *
 * Homologacao do iFood, 11/09/2026, Etapa 5 ("Validar pedidos"): o Portal
 * nomeia um pedido e pede para ver o status "Concluido". O iFood mandou CON, o
 * sync moveu o pedido local para DELIVERED — e NENHUMA tela escrevia
 * "Concluido": Pedidos dizia "Entregue", que e o que um pedido de mesa tambem
 * diz. O unico selo de parceiro que existia era o de cancelamento.
 *
 * A funcao e pura de proposito: o cartao da lista e o painel leem a MESMA
 * tabela, e o teste avalia a tabela, nao o texto de um componente.
 */
registerTsxHooks();

const { channelConclusionOf } = await import(
  "../components/orders/channel-conclusion.ts"
);

function pedido(over = {}) {
  return {
    origin: "IFOOD",
    status: "DELIVERED",
    channelLink: { externalStatus: "CONCLUDED" },
    ...over,
  };
}

test("o CON do parceiro vira 'concluido' — nos dois vocabularios", () => {
  // O sync grava ora o nome do registro (CONCLUDED), ora o codigo curto do
  // evento (CON), como em `TERMINAL_ORDER_STATUS`.
  assert.equal(channelConclusionOf(pedido()), "concluded");
  assert.equal(
    channelConclusionOf(pedido({ channelLink: { externalStatus: "CON" } })),
    "concluded",
  );
});

test("despachado e um estado proprio, nao 'concluido'", () => {
  assert.equal(
    channelConclusionOf(
      pedido({ status: "READY", channelLink: { externalStatus: "DISPATCHED" } }),
    ),
    "dispatched",
  );
  assert.equal(
    channelConclusionOf(
      pedido({ status: "READY", channelLink: { externalStatus: "DSP" } }),
    ),
    "dispatched",
  );
});

test("sem selo: pedido de casa, vinculo sem status, status que nao e desfecho", () => {
  assert.equal(channelConclusionOf(pedido({ origin: "INTERNAL" })), null);
  assert.equal(channelConclusionOf(pedido({ origin: "PUBLIC_LINK" })), null);
  assert.equal(channelConclusionOf(pedido({ channelLink: null })), null);
  assert.equal(
    channelConclusionOf(pedido({ channelLink: { externalStatus: null } })),
    null,
  );
  assert.equal(
    channelConclusionOf(
      pedido({ status: "IN_PREPARATION", channelLink: { externalStatus: "CONFIRMED" } }),
    ),
    null,
  );
});

test("pedido cancelado continua so com o selo de cancelamento", () => {
  // CAN e CANCELLED sao desfecho, mas quem fala por pedido cancelado e o
  // `ChannelCancellationChip` — dois selos no mesmo cartao se contradizem.
  assert.equal(
    channelConclusionOf(
      pedido({ status: "CANCELLED", channelLink: { externalStatus: "CAN" } }),
    ),
    null,
  );
  assert.equal(
    channelConclusionOf(
      pedido({ status: "CANCELLED", channelLink: { externalStatus: "CONCLUDED" } }),
    ),
    null,
  );
});
