import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, loadComponent, mount } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, key, setupNovoPedido, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * OS MENUS DO NOVO PEDIDO (revisao W0-W3, achado 66): a camada flutuante e um
 * `menu` so quando tem itens de menu (e as setas andam entre eles); a dica
 * vira a descricao do menu; a confirmacao e um grupo.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

test("66: o menu da sacola anda com as setas, a dica vira descricao e a confirmacao e um grupo", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const menuButton = $("#np-cartmenu") ?? $$("button").find((element) => /novoPedido\.cart\.menu/.test(element.getAttribute("aria-label") ?? ""));
  await click(menuButton);
  const pop = $(".np-pop");
  assert.equal(pop.getAttribute("role"), "menu");
  const items = [...pop.querySelectorAll("[role='menuitem']")];
  assert.ok(items.length >= 3);
  await act(async () => items[0].focus());
  await key(items[0], { key: "ArrowDown" });
  assert.equal(document.activeElement, items[1], "a seta nao andou no menu");
  await key(items[1], { key: "End" });
  assert.equal(document.activeElement, items.at(-1));
  await key(items.at(-1), { key: "ArrowDown" });
  assert.equal(document.activeElement, items[0], "a seta nao deu a volta");
  await key(items[0], { key: "ArrowUp" });
  assert.equal(document.activeElement, items.at(-1));
  const hint = pop.querySelector(":scope > .np-pop-hint");
  assert.equal(hint?.getAttribute("aria-hidden"), "true", "a dica ficou como filho do menu");
  assert.equal(pop.getAttribute("aria-describedby"), hint.id);
  // A confirmacao "Descartar?" nao e um menu (nao tem item de menu).
  await click(items.at(-1));
  assert.equal($(".np-pop").getAttribute("role"), "group");
  assert.equal($(".np-pop").getAttribute("aria-describedby"), null);
  for (const text of $$(".np-pop p")) assert.notEqual(text.getAttribute("aria-hidden"), "true", "a pergunta sumiu do leitor");
  await view.unmount();
});

test("66: a dica escondida no menu volta para o leitor quando o mesmo paragrafo fica numa confirmacao", async () => {
  const { PopFrame } = loadComponent("features/novo-pedido/ui/bits.tsx", {
    "../np-context": { useNp: () => ({ ui: { popAnchor: null }, setUi() {} }) },
  });
  const h = React.createElement;
  const Frame = ({ menu }) =>
    h(
      PopFrame,
      { label: "Menu", focusKey: "x" },
      h("p", { className: "np-pop-hint" }, "Dica"),
      menu ? h("button", { type: "button", role: "menuitem" }, "Item") : h("button", { type: "button" }, "Sim"),
    );
  const view = await mount(Frame, { menu: true });
  const hint = view.element.querySelector(".np-pop-hint");
  assert.equal(view.element.querySelector(".np-pop").getAttribute("role"), "menu");
  assert.equal(hint.getAttribute("aria-hidden"), "true");
  await view.render({ menu: false });
  assert.equal(view.element.querySelector(".np-pop-hint"), hint, "o React trocou o paragrafo (o caso nao e o mesmo)");
  assert.equal(view.element.querySelector(".np-pop").getAttribute("role"), "group");
  assert.equal(hint.getAttribute("aria-hidden"), null, "a dica ficou escondida fora do menu");
  await view.unmount();
});

test("66: o grupo das categorias so tem radios; o '+N' nao tem aria-checked", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  // Nenhuma categoria escondida no jsdom (sem medida): o "+N" nao aparece e o grupo de radios so tem radios.
  const group = $(".np-cats [role='radiogroup']");
  assert.ok(group, "o grupo de radios sumiu");
  for (const child of group.children) assert.equal(child.getAttribute("role"), "radio");
  assert.equal($("#np-cats-more")?.getAttribute("aria-checked") ?? null, null);
  await view.unmount();
});
