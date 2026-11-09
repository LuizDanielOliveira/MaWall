import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * O POUSO DO NOVO PEDIDO NAS DUAS TELAS (revisao W0-W3, achados 25 e 28).
 *
 * "Troco R$ 21,10" e "Falta receber R$ 28,90" ficam no proprio pedido (linha
 * ou cartao, e o detalhe) ate o proximo pouso ou ate o operador abrir esse
 * pedido e sair dele. Nunca por relogio. Sem toast.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const { useLandingSeen } = loadComponent("lib/use-landing-seen.ts");

async function wait(ms) {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
  await flush();
}

test("a regra comum: o pouso fica ate o pedido ser aberto e deixado; abrir outro pedido antes nao apaga", async () => {
  const cleared = [];
  function Probe({ landed, open }) {
    useLandingSeen(landed, open, React.useCallback(() => cleared.push(landed), [landed]));
    return null;
  }
  const view = await mount(Probe, { landed: "o1", open: null });
  await view.render({ landed: "o1", open: "o9" });
  assert.deepEqual(cleared, [], "abrir outro pedido apagou o pouso");
  await view.render({ landed: "o1", open: "o1" });
  assert.deepEqual(cleared, [], "abrir o pedido apagou o pouso antes de o operador ver o detalhe");
  await view.render({ landed: "o1", open: null });
  assert.deepEqual(cleared, ["o1"], "sair do pedido aberto nao apagou o pouso");
  // Um pouso novo nao herda o "visto" do anterior.
  await view.render({ landed: "o2", open: null });
  await view.render({ landed: "o2", open: "o1" });
  assert.deepEqual(cleared, ["o1"]);
  await view.unmount();
});

test("Tela de Tudo: o pouso nao tem relogio (passa dos 2,4 s), o seguinte tira o anterior e abrir-e-sair limpa", async () => {
  // A rede e as rotas dos gestos nao entram aqui: so o pouso.
  const { useTudoActions } = loadComponent("features/tudo/use-tudo-actions.ts", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../lib/api": { api: {} },
    "../../lib/order-amend-client": { orderAmendApi: {} },
    "../../lib/operator-error": { operatorErrorMessage: () => "", serverErrorCode: () => null },
    "../../realtime/delivery-query-invalidation": { invalidateDeliveryQueries: async () => undefined },
    "./tudo-client": { tudoDeliveryApi: {} },
    "./tudo-model": { ticketLane: () => null },
  });
  let actions = null;
  function Probe() {
    actions = useTudoActions({ token: "tok", branchId: "b1" });
    return null;
  }
  const client = new QueryClient();
  const view = await mount(Probe, {}, (child) => React.createElement(QueryClientProvider, { client }, child));
  await act(async () => actions.land("order:o1", "ok", "Troco R$ 21,10"));
  await flush();
  assert.equal(actions.feedback.get("order:o1")?.text, "Troco R$ 21,10");
  assert.equal(actions.landed, "order:o1");
  await wait(2_700);
  assert.equal(actions.feedback.get("order:o1")?.text, "Troco R$ 21,10", "o troco sumiu pelo relogio");
  await act(async () => actions.land("order:o2", "warn", "Falta receber R$ 28,90"));
  await flush();
  assert.equal(actions.feedback.has("order:o1"), false, "o pouso anterior ficou");
  assert.equal(actions.feedback.get("order:o2")?.tone, "warn");
  await act(async () => actions.clearLanding());
  await flush();
  assert.equal(actions.feedback.has("order:o2"), false);
  assert.equal(actions.landed, null);
  await view.unmount();
  client.clear();
});
