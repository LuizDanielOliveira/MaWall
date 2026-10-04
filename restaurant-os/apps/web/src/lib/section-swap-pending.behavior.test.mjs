import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * A BARRA "CARREGANDO" DA TROCA DE SECAO NAO RE-RENDERIZA A TELA QUE SAI
 * (04/10/2026, auditoria/desktop-mac-20261004-desempenho/lisura-painel.md).
 *
 * O `isPending` vivia no OperationalDashboard: virar `true` no toque do trilho
 * re-renderizava o painel e, com ele, a tela que estava saindo — 120-380 ms
 * antes do primeiro quadro num Mac Intel emulado. Agora ele mora na moldura
 * `SectionSwap`: a barra acende so nela, e a tela antiga segue intacta ate a
 * nova fazer commit. Este teste segura a tela nova num Suspense para olhar o
 * meio da transicao.
 */
const { SectionSwap } = loadComponent("components/layout/SectionSwap.tsx");

test("a barra acende na moldura sem re-renderizar a tela que sai, e apaga no commit da nova", async () => {
  let oldRenders = 0;
  function Old() {
    oldRenders += 1;
    return React.createElement("p", null, "tela antiga");
  }
  let ready = false;
  let release = () => {};
  const gate = new Promise((done) => {
    release = done;
  });
  function Next() {
    if (!ready) throw gate;
    return React.createElement("p", null, "tela nova");
  }
  const handle = { current: null };
  let goTo = () => {};
  function Host() {
    const [section, setSection] = React.useState("old");
    goTo = setSection;
    return React.createElement(
      React.Suspense,
      { fallback: React.createElement("p", null, "carregando") },
      React.createElement(
        SectionSwap,
        { handleRef: handle, sectionKey: section },
        section === "old"
          ? React.createElement(Old)
          : React.createElement(Next),
      ),
    );
  }

  const view = await mount(Host);
  try {
    const swap = () => view.element.querySelector(".app-section-swap");
    assert.equal(oldRenders, 1);
    assert.equal(swap().className, "app-section-swap");
    assert.equal(typeof handle.current, "function", "a moldura entrega o startTransition dela");

    await act(async () => {
      handle.current(() => goTo("next"));
    });
    // A tela nova ainda carrega: a antiga fica na frente, com a barra acesa.
    assert.equal(swap().className, "app-section-swap is-pending");
    assert.equal(swap().getAttribute("aria-busy"), "true");
    assert.match(view.element.textContent, /tela antiga/);
    assert.equal(oldRenders, 1, "acender a barra nao re-renderiza a tela que sai");

    ready = true;
    await act(async () => {
      release();
      await gate;
    });
    await flush();
    assert.match(view.element.textContent, /tela nova/);
    assert.equal(swap().className, "app-section-swap");
    assert.equal(swap().getAttribute("aria-busy"), "false");
  } finally {
    await view.unmount();
  }
});
