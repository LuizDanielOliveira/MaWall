import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O CICLO DE DIALOGO COMPARTILHADO — executado (auditoria de testes, item 12,
 * fase 2, continuacao).
 *
 * `operational-dialogs-contract.test.mjs` procurava no texto de
 * `dialog-lifecycle.ts` a pilha `activeDialogs`, o `stopPropagation`, o
 * `shiftKey && activeElement === first`, o `isInsideCollapsedDetails` e a
 * cadeia de devolucao de foco. Aqui o `useDialogLifecycle` real roda com dois
 * dialogos empilhados (a previa de documento sobre a operacao da mesa e o caso
 * real): Escape fecha so o de cima; o foco volta a quem abriu, ou, se quem
 * abriu sumiu, ao dialogo que continua aberto; Tab e Shift+Tab dao a volta sem
 * parar num botao escondido dentro de um `<details>` fechado; e o foco
 * inicial vai ao alvo marcado.
 */
// O jsdom nao tem layout: todo elemento conectado "tem caixa".
window.HTMLElement.prototype.getClientRects = function getClientRects() {
  return this.isConnected ? [{ width: 1, height: 1 }] : [];
};
globalThis.getComputedStyle = (element) => {
  const style = window.getComputedStyle(element);
  return new Proxy(style, {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });
};

const { useDialogLifecycle } = loadComponent("ui/dialog-lifecycle.ts");
const h = React.createElement;

function Dialog({ id, onClose, children }) {
  const ref = React.useRef(null);
  useDialogLifecycle(ref, onClose);
  return h(
    "section",
    {
      ref,
      role: "dialog",
      "aria-modal": "true",
      tabIndex: -1,
      "data-dialog": id,
    },
    children,
  );
}

function App({ dropInnerLauncher = false }) {
  const [outer, setOuter] = React.useState(false);
  const [inner, setInner] = React.useState(false);
  return h(
    React.Fragment,
    null,
    h(
      "button",
      { id: "open-outer", onClick: () => setOuter(true) },
      "abrir mesa",
    ),
    outer &&
      h(
        Dialog,
        { id: "outer", onClose: () => setOuter(false) },
        h(
          "button",
          { id: "outer-first", "data-autofocus": "true" },
          "primeiro",
        ),
        dropInnerLauncher && inner
          ? null
          : h(
              "button",
              { id: "open-inner", onClick: () => setInner(true) },
              "abrir documento",
            ),
        h(
          "details",
          null,
          h("summary", { id: "summary" }, "documentos"),
          h("button", { id: "collapsed-button" }, "escondido"),
        ),
      ),
    inner &&
      h(
        Dialog,
        { id: "inner", onClose: () => setInner(false) },
        h("button", { id: "inner-first" }, "imprimir"),
        h("button", { id: "inner-last", "data-autofocus": "true" }, "fechar"),
      ),
  );
}

const byId = (id) => document.getElementById(id);
const focused = () => document.activeElement?.id ?? null;
async function key(name, init = {}) {
  await act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

test("Escape fecha so o dialogo de cima, e o foco volta a quem abriu cada um", async () => {
  const view = await mount(App);
  try {
    byId("open-outer").focus();
    await click(byId("open-outer"));
    await waitFor(
      () => focused() === "outer-first",
      "o foco inicial vai ao alvo marcado",
    );
    byId("open-inner").focus();
    await click(byId("open-inner"));
    await waitFor(
      () => focused() === "inner-last",
      "o foco inicial vai ao alvo marcado, nao ao primeiro",
    );

    await key("Escape");
    assert.ok(
      document.querySelector('[data-dialog="inner"]') == null,
      "o de cima fechou",
    );
    assert.ok(
      document.querySelector('[data-dialog="outer"]'),
      "o de baixo continua",
    );
    assert.equal(
      focused(),
      "open-inner",
      "o foco volta a quem abriu o documento",
    );

    await key("Escape");
    assert.ok(document.querySelector('[data-dialog="outer"]') == null);
    assert.equal(focused(), "open-outer");
  } finally {
    await view.unmount();
  }
});

test("quem abriu sumiu: o foco cai no dialogo que continua aberto, nunca no body", async () => {
  const view = await mount(App, { dropInnerLauncher: true });
  try {
    byId("open-outer").focus();
    await click(byId("open-outer"));
    await waitFor(() => focused() === "outer-first");
    byId("open-inner").focus();
    await click(byId("open-inner"));
    await waitFor(
      () => focused() === "inner-last",
      "o foco inicial vai ao alvo marcado, nao ao primeiro",
    );
    assert.ok(byId("open-inner") == null, "o gatilho saiu da tela");
    await key("Escape");
    const outer = document.querySelector('[data-dialog="outer"]');
    assert.ok(outer.contains(document.activeElement), `foco em ${focused()}`);
  } finally {
    await view.unmount();
  }
});

test("o Escape da camada de cima nao chega ao dialogo antigo que escuta a window", async () => {
  // Dialogos legados (a operacao da mesa, por exemplo) fecham no Escape da
  // `window`. A previa de documento por cima deles fecha SO ela.
  let legacyEscapes = 0;
  const legacy = (event) => {
    if (event.key === "Escape") legacyEscapes += 1;
  };
  window.addEventListener("keydown", legacy);
  const view = await mount(App);
  try {
    byId("open-outer").focus();
    await click(byId("open-outer"));
    await waitFor(() => focused() === "outer-first");
    await key("Escape");
    assert.ok(document.querySelector('[data-dialog="outer"]') == null);
    assert.equal(legacyEscapes, 0, "o Escape ja tratado nao sobe ate a window");
  } finally {
    window.removeEventListener("keydown", legacy);
    await view.unmount();
  }
});

test("foco que escapa para tras do dialogo aberto volta para dentro dele", async () => {
  const view = await mount(App);
  try {
    byId("open-outer").focus();
    await click(byId("open-outer"));
    await waitFor(() => focused() === "outer-first");
    await act(async () => {
      byId("open-outer").focus();
    });
    const outer = document.querySelector('[data-dialog="outer"]');
    assert.ok(outer.contains(document.activeElement), `foco em ${focused()}`);
  } finally {
    await view.unmount();
  }
});

test("Tab e Shift+Tab dao a volta sem parar no botao de um details fechado", async () => {
  const view = await mount(App);
  try {
    byId("open-outer").focus();
    await click(byId("open-outer"));
    await waitFor(() => focused() === "outer-first");

    // Ultimo focavel de verdade: "abrir documento". O botao dentro do details
    // fechado recusa foco no navegador e nao pode ser o fim do ciclo.
    byId("open-inner").focus();
    await key("Tab");
    assert.equal(focused(), "outer-first", "Tab no ultimo volta ao primeiro");
    await key("Tab", { shiftKey: true });
    assert.equal(
      focused(),
      "open-inner",
      "Shift+Tab no primeiro vai ao ultimo",
    );
  } finally {
    await view.unmount();
  }
});

test("dialogo com um controle preserva Tab, Shift+Tab e retorno ao gatilho apos clique", async () => {
  function SingleControlApp() {
    const [open, setOpen] = React.useState(false);
    return h(
      React.Fragment,
      null,
      h("button", { id: "open-single", onClick: () => setOpen(true) }, "como medimos"),
      open && h(
        Dialog,
        { id: "single", onClose: () => setOpen(false) },
        h("button", { id: "single-close", onClick: () => setOpen(false) }, "fechar"),
      ),
    );
  }
  const view = await mount(SingleControlApp);
  try {
    // jsdom does not focus a clicked button. Model that browser behavior;
    // the actual mouse-to-keyboard focus ring is verified in the browser.
    byId("open-single").focus();
    await click(byId("open-single"));
    await waitFor(() => focused() === "single-close");
    await key("Tab");
    assert.equal(focused(), "single-close");
    await key("Tab", { shiftKey: true });
    assert.equal(focused(), "single-close");
    await key("Escape");
    assert.equal(document.querySelector('[data-dialog="single"]') == null, true);
    assert.equal(focused(), "open-single");
  } finally {
    await view.unmount();
  }
});
