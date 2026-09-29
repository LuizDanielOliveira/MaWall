import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  carlaVoltando,
  dispatchSnapshot,
  loadCentral,
} from "./testing/central-dispatch-harness.mjs";

/*
 * SEM O CHUNK DA RECUSA, A CENTRAL CONTINUA (Entregas V3, 5.6).
 *
 * A confirmacao de presenca chega por import() so quando o 409 chega. Se o
 * chunk nao vier (deploy trocou os arquivos, rede caiu no meio), a Central
 * NAO pode cair na tela de modo seguro nem ficar muda: o toast diz a frase da
 * parte `delivery` — a mesma do servidor —, que aponta o caminho que existe
 * sem a tela nova (o Recolher). E nada e reenviado sozinho.
 *
 * O modulo e trocado por um que falha ao carregar; os hooks valem para o
 * processo inteiro, por isso este caso mora num arquivo proprio.
 */
const { mount } = await loadCentral({
  stubs: {
    "/components/delivery/DispatchPresenceConfirm.tsx":
      "throw new Error('Failed to fetch dynamically imported module: DispatchPresenceConfirm');",
  },
});

test("o chunk da recusa nao chega: o toast diz a frase do Recolher, a Central continua e nada e reenviado", async (t) => {
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  await view.click(view.$('[data-delivery-id="s5"] .rd-btn-act'));
  await view.until(
    () => view.$(".rd-route-planner footer .is-primary:not([disabled])"),
    "o planejador com a rota pronta",
  );
  await view.click(view.$(".rd-route-planner footer .is-primary"));
  await view.until(() => view.toasts.length > 0, "o toast da recusa");

  assert.deepEqual(view.toasts, [
    "O entregador ainda não voltou da corrida anterior. Registre a volta no Recolher e despache de novo.",
  ]);
  assert.ok(!view.$(".rd-presence"), "nenhuma pergunta sem o chunk");
  assert.ok(view.$(".rd-route-planner"), "o planejador continua aberto");
  assert.ok(view.$(".rd-page"), "a Central continua montada");
  assert.equal(view.dispatches().length, 1, "nada e reenviado sozinho");
});
