import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O QUADRO DE CARREGAMENTO NAO VIRA A RAIZ DO CONTEUDO.
 *
 * Montado de verdade (jsdom + react-dom), porque o defeito e de IDENTIDADE de
 * no, e marcacao estatica nao ve identidade. Os ramos do `RemoteDataBoundary`
 * devolvem um `<div>` na mesma posicao; sem chave, o React reaproveitava o no
 * do "Carregando" e so trocava a classe. Com movimento reduzido o shell da
 * `transition-duration: 0.01ms !important` a todo `*` (e `transition-property`
 * fica em `all`), entao a troca de classe virava uma transicao de padding e
 * altura minima: o recibo da Conta nascia 26 x 22 px para dentro e saltava no
 * quadro seguinte — 0,16 de CLS, e o portao do navegador reprovava
 * `/app/billing` de forma intermitente (0,18 a 0,22 contra o teto de 0,1).
 *
 * Este teste prende as duas metades do contrato:
 *  1. trocar de ramo (carregando/terminal <-> conteudo) troca o NO;
 *  2. dentro do ramo do conteudo (pronto, vazio, velho) o no e os filhos
 *     ficam — a reconsulta em segundo plano nao remonta ninguem.
 */
registerTsxHooks();

const React = await import("react");
const { RemoteDataBoundary } =
  await import("../components/remote-data/RemoteDataBoundary.tsx");
await initPtBrI18n();

async function mount(t) {
  const dom = new JSDOM('<main id="root"></main>', {
    url: "https://mawall.test/app/billing",
    pretendToBeVisual: true,
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true,
    });
  }
  const { createRoot } = await import("react-dom/client");
  const host = dom.window.document.getElementById("root");
  const root = createRoot(host);
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, value] of previous) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  return async (state) => {
    await React.act(async () => {
      root.render(
        React.createElement(
          RemoteDataBoundary,
          { state, onRetry: () => undefined, surface: "billing-detail" },
          React.createElement("aside", { className: "receipt" }, "recibo"),
        ),
      );
    });
    return {
      shell: host.firstElementChild,
      child: host.querySelector("aside.receipt"),
    };
  };
}

test("o conteudo chega num no novo, nunca no quadro de carregamento", async (t) => {
  const show = await mount(t);

  const loading = await show("initial-loading");
  assert.match(loading.shell.className, /remote-data-state is-initial/);
  assert.equal(loading.child, null);

  const ready = await show("ready");
  assert.match(ready.shell.className, /remote-data-boundary state-ready/);
  assert.notEqual(
    ready.shell,
    loading.shell,
    "o React reaproveitou o quadro de carregamento como raiz do conteudo",
  );
  assert.equal(loading.shell.isConnected, false);
  assert.ok(ready.child, "o recibo precisa estar montado");
  assert.ok(
    ready.shell.querySelector(".remote-data-content > aside.receipt"),
    "o conteudo continua dentro de .remote-data-content",
  );

  // Ida e volta: o caminho inverso tambem troca o no.
  const again = await show("initial-loading");
  assert.notEqual(again.shell, ready.shell);
  assert.match(again.shell.className, /remote-data-state is-initial/);
});

test("pronto, vazio e velho sao o mesmo no, com os mesmos filhos", async (t) => {
  const show = await mount(t);

  const ready = await show("ready");
  for (const state of ["stale-refetch", "ready-empty", "ready"]) {
    const next = await show(state);
    assert.equal(
      next.shell,
      ready.shell,
      `${state}: a reconsulta nao pode remontar a raiz do conteudo`,
    );
    assert.equal(
      next.child,
      ready.child,
      `${state}: a reconsulta nao pode remontar os filhos`,
    );
    assert.equal(next.shell.dataset.remoteState, state);
  }
});

test("estado terminal tambem e no proprio, nos dois sentidos", async (t) => {
  const show = await mount(t);

  const ready = await show("ready");
  const failed = await show("failed");
  assert.notEqual(failed.shell, ready.shell);
  assert.match(failed.shell.className, /remote-data-state is-terminal/);
  assert.equal(failed.child, null);

  const back = await show("ready");
  assert.notEqual(back.shell, failed.shell);
  assert.match(back.shell.className, /remote-data-boundary/);
});
