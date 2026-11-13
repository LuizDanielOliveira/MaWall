import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, loadComponent, mount } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, DESENHO_NOVO, key, setupNovoPedido, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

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
  assert.ok(document.activeElement === items[1], "a seta nao andou no menu");
  await key(items[1], { key: "End" });
  assert.ok(document.activeElement === items.at(-1));
  await key(items.at(-1), { key: "ArrowDown" });
  assert.ok(document.activeElement === items[0], "a seta nao deu a volta");
  await key(items[0], { key: "ArrowUp" });
  assert.ok(document.activeElement === items.at(-1));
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
  assert.ok(view.element.querySelector(".np-pop-hint") === hint, "o React trocou o paragrafo (o caso nao e o mesmo)");
  assert.equal(view.element.querySelector(".np-pop").getAttribute("role"), "group");
  assert.equal(hint.getAttribute("aria-hidden"), null, "a dica ficou escondida fora do menu");
  await view.unmount();
});

test("66: o grupo das categorias so tem radios; o '+N' nao tem aria-checked", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  // Nenhuma categoria escondida no jsdom (sem medida): o "+N" nao aparece e o grupo de radios so tem radios.
  // >= 1280 px as categorias sao o trilho da Comanda viva (`.npc-rail`), com a
  // mesma regra (o cabecalho de marca da Mesa e escondido do leitor de tela);
  // abaixo, os chips da main (`.np-cats`).
  const group = $(DESENHO_NOVO ? ".npc-rail [role='radiogroup']" : ".np-cats [role='radiogroup']");
  assert.ok(group, "o grupo de radios sumiu");
  for (const child of group.children) {
    if (child.getAttribute("aria-hidden") === "true") continue;
    assert.equal(child.getAttribute("role"), "radio");
  }
  assert.ok(group.querySelector("[role='radio']"), "o grupo ficou sem radio");
  assert.equal($("#np-cats-more")?.getAttribute("aria-checked") ?? null, null);
  await view.unmount();
});

/* ---------------- onde o menu fica (critico A, M3: "Em espera") ---------------- */

const rectOf = (r) => ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON() {} });

test("M3: a conta do lugar usa a caixa do MODAL, e nao a janela (o menu nunca passa da borda dele)", () => {
  const { popBox, popPlacement } = loadComponent("features/novo-pedido/ui/pop-place.ts");
  // 1366x768: o modal vai de 132 a 1223 e de 46 a 722.
  const box = popBox({ left: 132, top: 46, right: 1223, bottom: 722 }, { width: 1366, height: 768 });
  assert.deepEqual(box, { left: 140, top: 54, right: 1215, bottom: 714 });
  // Gatilho no alto, a direita: alinhado pela direita dele, embaixo.
  assert.deepEqual(popPlacement({ left: 1160, top: 60, right: 1204, bottom: 104 }, { width: 400, height: 300 }, box), { left: 804, top: 110 });
  // Embaixo cabia na JANELA (436 + 300 < 760), mas passava do modal (714): sobe.
  assert.deepEqual(popPlacement({ left: 900, top: 386, right: 944, bottom: 430 }, { width: 400, height: 300 }, box), { left: 544, top: 80 });
  // Gatilho perto da borda esquerda: alinha pela esquerda dele, dentro da caixa.
  assert.deepEqual(popPlacement({ left: 150, top: 60, right: 194, bottom: 104 }, { width: 400, height: 300 }, box), { left: 150, top: 110 });
  // Sem lugar nem em cima nem embaixo: fica colado no alto da caixa, sem sair dela pelo lado.
  const tight = popPlacement({ left: 1100, top: 300, right: 1210, bottom: 344 }, { width: 400, height: 500 }, box);
  assert.equal(tight.top, 54);
  assert.ok(tight.top + 500 <= box.bottom && tight.left >= box.left && tight.left + 400 <= box.right);
});

test("M3: dentro do modal com transform (o bloco do fixed), o menu cai onde a conta mandou, e nao deslocado da origem do modal", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const trigger = $("#np-cartmenu");
  assert.ok(trigger, "faltou o botao do menu da sacola");
  const modal = { left: 132, top: 46, right: 1223, bottom: 722 };
  const anchor = { left: 1160, top: 60, right: 1204, bottom: 104 };
  // O navegador: com o transform da entrada, o `position: fixed` conta a
  // partir do canto do modal; a sonda irma do menu mede exatamente isso.
  const nativeRect = window.HTMLElement.prototype.getBoundingClientRect;
  const nativeWidth = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "offsetWidth");
  const nativeHeight = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "offsetHeight");
  window.HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (this.classList?.contains("np-modal")) return rectOf(modal);
    if (this === trigger) return rectOf(anchor);
    if (this.tagName === "SPAN" && this.style.position === "fixed") return rectOf({ left: modal.left, top: modal.top, right: modal.left, bottom: modal.top });
    return nativeRect.call(this);
  };
  Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return this.classList?.contains("np-pop") ? 400 : nativeWidth.get.call(this);
    },
  });
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("np-pop") ? 300 : nativeHeight.get.call(this);
    },
  });
  const { innerWidth, innerHeight } = window;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1366 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  try {
    await click(trigger);
    const pop = $(".np-pop");
    assert.ok(pop, "o menu nao abriu");
    // O que o navegador desenha: o deslocamento do estilo + a origem do modal.
    const left = Number.parseFloat(pop.style.left) + modal.left;
    const top = Number.parseFloat(pop.style.top) + modal.top;
    assert.equal(left, anchor.right - 400, "o menu nao ficou alinhado pela direita do gatilho");
    assert.equal(top, anchor.bottom + 6);
    assert.ok(left + 400 <= modal.right - 8, `o menu passou da borda direita do modal (${left + 400} > ${modal.right - 8})`);
    assert.equal(document.querySelectorAll(".np-modal span[style*='position']").length, 0, "a sonda ficou no DOM");
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = nativeRect;
    Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", nativeWidth);
    Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", nativeHeight);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  }
  await view.unmount();
});
