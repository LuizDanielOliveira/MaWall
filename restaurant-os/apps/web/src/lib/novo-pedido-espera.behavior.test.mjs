import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, click, mount, waitFor } from "./test-support/component-harness.mjs";
import { $, OWNER, clearHeld, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

const require = createRequire(import.meta.url);
const { QueryClientProvider } = require("@tanstack/react-query");

/*
 * B7 (critico, 09/11/2026): RETOMAR UM RASCUNHO SEM AVISO DO REACT.
 *
 * Retomar pela espera (o menu do modal ou o "Retomar (N)" da Tela de Tudo)
 * dava no console "Cannot update a component (TudoScreen) while rendering a
 * different component (NovoPedidoModal)": o modal tomava o rascunho DURANTE a
 * renderizacao (o inicializador do redutor) e o aviso da espera acordava, ali
 * mesmo, quem a mostra na mesma arvore. Arquivo proprio: o React avisa uma
 * vez por componente e por processo, e outro teste que retoma antes
 * esconderia o aviso.
 */

test.afterEach(async () => {
  await unmountAll();
});

const ABILITIES = {
  open: true,
  delivery: false,
  deliveryMap: false,
  table: false,
  tableLines: true,
  tableOpen: false,
  tableReopen: false,
  receive: true,
  outOfRange: false,
  outOfRangeServer: false,
  customerSuggest: false,
};

test("B7: retomar um rascunho nao atualiza quem mostra a espera no meio da renderizacao do modal", async () => {
  clearHeld();
  document.body.innerHTML = "";
  const first = setupNovoPedido();
  const view = await first.open();
  await click(tile("Coca-Cola Lata"));
  await click($("#np-close"));
  await view.unmount();

  const np = setupNovoPedido();
  const held = np.store.readHeld(OWNER);
  assert.equal(held.length, 1, "o rascunho nao foi para a espera");
  // A tela que ja mostra a espera (como o "Retomar (N)" da Tudo) e, depois,
  // o modal aberto por ela, na MESMA arvore.
  function Host({ resumeKey }) {
    return React.createElement(
      QueryClientProvider,
      { client: np.client },
      React.createElement(np.modal.HeldPopover, { owner: OWNER, anchor: null, onResume() {}, onClose() {} }),
      resumeKey
        ? React.createElement(np.modal.default, { token: "tok", owner: OWNER, abilities: ABILITIES, onClose() {}, resumeKey })
        : null,
    );
  }
  const host = await mount(Host, { resumeKey: null });
  const errors = [];
  const original = console.error;
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  try {
    await host.render({ resumeKey: held[0].key });
    await waitFor(() => $(".np-lines .np-line"), "o rascunho nao voltou");
  } finally {
    console.error = original;
    // Sempre desmonta: o modal vivo (batimento da aba) prende o processo.
    await host.unmount();
  }
  assert.deepEqual(
    errors.filter((line) => /Cannot update a component/.test(line)),
    [],
    "o modal acordou outro componente no meio da propria renderizacao",
  );
});
