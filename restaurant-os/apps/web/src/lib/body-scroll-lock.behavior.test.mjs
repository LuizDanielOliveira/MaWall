import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A TRAVA DE ROLAGEM DO CORPO E UMA SO, E COMPOE — executada (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `shell-auth-visual-contract.test.mjs` procurava no texto de
 * `dialog-lifecycle.ts` o contador, as variaveis "antes da trava" e a conta
 * `innerWidth - clientWidth`. Aqui `acquireBodyScrollLock` real roda no jsdom:
 * duas camadas abertas, fechadas em qualquer ordem, devolvem ao corpo EXATAMENTE
 * o que ele tinha; soltar duas vezes a mesma trava nao solta a do vizinho; a
 * barra que some e compensada so quando a calha nao esta reservada; e o
 * documento diz que ha camada aberta enquanto houver uma. Que o flyout e a
 * central de modulos do `AppShell` usam esta trava esta em
 * `modules-open-intent.behavior`.
 */
let gutter = "";
globalThis.getComputedStyle = (element) => {
  const style = window.getComputedStyle(element);
  return new Proxy(style, {
    get: (target, key) =>
      key === "scrollbarGutter"
        ? element === document.documentElement
          ? gutter
          : ""
        : Reflect.get(target, key),
  });
};
Object.defineProperty(document.documentElement, "clientWidth", {
  configurable: true,
  get: () => window.innerWidth - 15,
});

const { acquireBodyScrollLock } = loadComponent("ui/dialog-lifecycle.ts");

function body() {
  const style = document.body.style;
  return {
    overflow: style.overflow,
    overscroll: style.overscrollBehavior,
    padding: style.paddingRight,
    overlay: document.documentElement.dataset.overlayOpen ?? null,
  };
}

function reset({
  overflow = "auto",
  overscroll = "contain",
  padding = "7px",
} = {}) {
  document.body.style.overflow = overflow;
  document.body.style.overscrollBehavior = overscroll;
  document.body.style.paddingRight = padding;
  delete document.documentElement.dataset.overlayOpen;
}

test("duas camadas, fechadas em qualquer ordem, devolvem o corpo exatamente como estava", () => {
  gutter = "stable";
  reset();
  const before = body();
  const flyout = acquireBodyScrollLock();
  assert.deepEqual(body(), {
    overflow: "hidden",
    overscroll: "none",
    padding: "7px",
    overlay: "true",
  });
  const modules = acquireBodyScrollLock();
  flyout();
  assert.equal(
    body().overflow,
    "hidden",
    "a central continua aberta: o corpo segue travado",
  );
  assert.equal(body().overlay, "true");
  modules();
  assert.deepEqual(body(), before);
});

test("soltar duas vezes a mesma trava nao solta a do vizinho", () => {
  gutter = "stable";
  reset();
  const first = acquireBodyScrollLock();
  const second = acquireBodyScrollLock();
  first();
  first();
  assert.equal(body().overflow, "hidden");
  second();
  assert.equal(body().overflow, "auto");
  second();
  const third = acquireBodyScrollLock();
  assert.equal(body().overflow, "hidden", "o contador nao ficou negativo");
  third();
  assert.equal(body().overflow, "auto");
});

test("a barra que some e compensada so quando a calha nao esta reservada", () => {
  gutter = "";
  reset({ padding: "7px" });
  const release = acquireBodyScrollLock();
  assert.equal(body().padding, "22px", "7px de antes + 15px da barra");
  release();
  assert.equal(body().padding, "7px");

  gutter = "stable";
  reset({ padding: "7px" });
  const stable = acquireBodyScrollLock();
  assert.equal(
    body().padding,
    "7px",
    "com a calha reservada nao ha pixel a devolver",
  );
  stable();
});
