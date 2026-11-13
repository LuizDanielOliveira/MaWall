import assert from "node:assert/strict";
import test from "node:test";
import { act, click, input, PASSTHROUGH, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, key, OWNER, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";
import { occupied, openMesa, pickAndItems, refused, salao } from "./test-support/salao-fake.mjs";

/*
 * ABAIXO DE 1280 px O MODAL E A PRODUCAO DE 11/11/2026 (decisao do
 * coordenador, 11/11 22:44): o prototipo aprovado da Comanda viva so existe
 * a partir de 1280 px. Um sinal so (`desenhoNovo` = modo largo e largura
 * >= 1280) liga a casca de tres trilhos, o cardapio em cartoes, a busca e as
 * marcas no cabecalho e a montagem em folha (com a comanda a vista).
 *
 * Aqui: o sinal (1279 antigo, 1280 novo, redimensionar com a montagem aberta
 * nao a perde) e os casos da tela larga da main (7848e4af) que o desenho novo tinha
 * trocado, copiados SEM mudar a expectativa, rodando a 1024 px. Os outros
 * casos da main na tela larga rodam a 1024 em `novo-pedido-cardapio` e
 * `novo-pedido-montagem` (cada um a 768 e a 1024).
 */

const setWidth = (width) => {
  globalThis.innerWidth = width;
  window.innerWidth = width;
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  setWidth(1024);
});

test.afterEach(async () => {
  await unmountAll();
  setWidth(1366);
});

const resize = async (width) => {
  setWidth(width);
  await act(async () => {
    window.dispatchEvent(new window.Event("resize"));
  });
};

test("o sinal: 1279 px e a producao (cardapio paginado, Builder, sacola do lado); 1280 e o desenho novo", async () => {
  setWidth(1279);
  const old = setupNovoPedido();
  const v1 = await old.open();
  const modal = $(".np-modal");
  assert.equal(modal.dataset.mode, "wide");
  assert.equal(modal.hasAttribute("data-novo"), false, "1279 px ligou o desenho novo");
  assert.ok($(".np-catalog .np-grid"), "1279 px sem o cardapio paginado");
  assert.ok(!$("#np-cards") && !$(".npc-rail"), "1279 px com o cardapio em cartoes");
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build"), "1279 px nao abriu o Builder");
  assert.ok(!$(".npm"), "1279 px abriu a folha da montagem");
  assert.ok($(".np-cart .np-primary"), "1279 px sem a sacola do lado");
  await v1.unmount();
  document.body.innerHTML = "";

  setWidth(1280);
  const novo = setupNovoPedido();
  const v2 = await novo.open();
  assert.ok($(".np-modal").hasAttribute("data-novo"), "1280 px sem o desenho novo");
  assert.ok($("#np-cards .npc-card") && $(".npc-rail"), "1280 px sem o cardapio em cartoes");
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".npm"), "1280 px nao abriu a folha da montagem");
  assert.ok(!$(".np-build"), "1280 px abriu o Builder");
  await v2.unmount();
});

test("o sinal: redimensionar com a montagem aberta (1366 -> 1024 -> 1366) nao perde a montagem", async () => {
  setWidth(1366);
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".npm"), "a folha nao abriu");
  await click(button("Ao ponto"));
  await resize(1024);
  await waitFor(() => $(".np-build"), "a 1024 a montagem nao virou o Builder");
  assert.equal($(".np-build .np-chip[aria-pressed='true'], .np-build .np-chip[aria-checked='true']")?.textContent.includes("Ao ponto"), true, "a escolha se perdeu ao estreitar");
  await resize(1366);
  await waitFor(() => $(".npm"), "a 1366 a montagem nao voltou a folha");
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "a montagem nao entrou depois de ir e voltar");
  assert.match($(".np-lines .np-line").textContent, /Ao ponto/);
  await view.unmount();
});

test("C1 (main) a 1024 px nao se cria 'Montando': smash -> opcao -> Esc descarta, a sacola fica como estava e o envio sai", async () => {
  // Escrito com a expectativa da main 7848e4af (la o Esc descartava a montagem).
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"), "a montagem nao abriu");
  await click(button("Ao ponto"));
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => $(".np-catalog"), "o Esc nao voltou ao cardapio");
  await settle(60);
  assert.ok($("[data-hold]") === null, "abaixo de 1280 o Esc criou 'Montando'");
  assert.deepEqual($$(".np-lines .np-line").map((element) => /Coca-Cola Lata/.test(element.textContent)), [true], "a sacola mudou");
  await settle(450);
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o envio travou (montagem guardada criada abaixo do corte)");
  assert.deepEqual(np.calls.direct[0].body.items.map((item) => item.productId), ["coca"]);
  await view.unmount();
});

test("C1 (main) a 1024 px Voltar com montagem em curso descarta (nada de 'Montando')", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"), "a montagem nao abriu");
  await click(button("Ao ponto"));
  await click($("#np-build-back"));
  await waitFor(() => $(".np-catalog"), "o Voltar nao voltou ao cardapio");
  assert.ok($("[data-hold]") === null, "o Voltar abaixo de 1280 criou 'Montando'");
  void np;
  await view.unmount();
});

/* ---- da main (7848e4af), sem mudar a expectativa, a 1024 px ---- */

test("main/modal: produto com grupo abre a montagem no lugar do cardapio; Esc volta ao cardapio sem fechar", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"), "a montagem nao abriu");
  assert.ok($(".np-catalog") === null, "nunca modal sobre modal: o cardapio sai");
  assert.equal($("#np-build-add").getAttribute("aria-disabled"), "true");
  await click(button("Ao ponto"));
  assert.equal($("#np-build-add").getAttribute("aria-disabled"), null);
  await key(document.activeElement ?? document.body, { key: "Escape" });
  assert.ok($(".np-catalog"), "Esc fecha a montagem e volta ao cardapio");
  assert.equal(np.outcomes.length, 0, "Esc na montagem nao fecha o modal");
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"));
  await click(button("Mal passado"));
  await click($("#np-build-add"));
  const line = $(".np-lines .np-line");
  assert.match(line.textContent, /Smash Duplo/);
  assert.match(line.textContent, /Mal passado/);
  await view.unmount();
});

test("main/keyboard B1: Enter na busca abre a montagem com o foco nela, nunca no body", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  await input(search, "smash");
  await key(search, { key: "Enter" });
  await waitFor(() => $(".np-build"), "a montagem nao abriu");
  await waitFor(
    () => document.activeElement !== document.body && $(".np-build")?.contains(document.activeElement),
    "o foco ficou fora da montagem",
  );
  assert.notEqual(document.activeElement?.id, "np-build-back", "o foco parou no Voltar com as escolhas na tela");
  await view.unmount();
});

test("main/menus 66: o grupo das categorias so tem radios; o '+N' nao tem aria-checked", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  // Nenhuma categoria escondida no jsdom (sem medida): o "+N" nao aparece e o grupo de radios so tem radios.
  const group = $(".np-cats [role='radiogroup']");
  assert.ok(group, "o grupo de radios sumiu");
  for (const child of group.children) assert.equal(child.getAttribute("role"), "radio");
  assert.equal($("#np-cats-more")?.getAttribute("aria-checked") ?? null, null);
  await view.unmount();
});

test("main/acabamento 38: a pizza meio a meio diz na linha que cobra o sabor mais caro", async () => {
  const option = (id, priceCents = 0, extra = {}) => ({ id, name: id, priceCents, isActive: true, ...extra });
  const group = (id, modifiers, extra = {}) => ({
    id,
    name: id,
    isActive: true,
    isRequired: false,
    minSelected: 0,
    maxSelected: 1,
    pricingMode: "ADDITIVE",
    builderRole: "STANDARD",
    modifiers,
    ...extra,
  });
  const tamanho = group("tamanho", [option("Grande", 0, { priceMultiplierBps: 10000 })], {
    builderRole: "SIZE",
    isRequired: true,
    minSelected: 1,
    maxSelected: 1,
  });
  const sabores = group("sabores", [option("Calabresa", 5400), option("Quatro queijos", 4900)], {
    builderRole: "HALVES",
    pricingMode: "MAX_OF_SELECTED",
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
  });
  const pizza = {
    id: "pz",
    name: "Pizza salgada",
    priceCents: 0,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    categoryId: "lanches",
    category: { id: "lanches", name: "Lanches", sortOrder: 1, isActive: true, brands: [] },
    kitchenStationId: "k",
    kitchenStation: { id: "k", isActive: true },
    builderKind: "HALF_AND_HALF",
    modifierGroups: [{ modifierGroup: tamanho }, { modifierGroup: sabores }],
  };
  const np = setupNovoPedido({ products: [pizza] });
  const view = await np.open();
  await click(tile("Pizza salgada"));
  await waitFor(() => $(".np-build"), "a montagem nao abriu");
  const half = $$(".np-build button").find((element) => /novoPedido\.build\.half/.test(element.textContent) && !/Short/.test(element.textContent));
  if (half) await click(half);
  for (const name of ["Calabresa", "Quatro queijos"]) {
    const chip = await waitFor(() => $$(".np-build button").find((element) => element.textContent.includes(name)), `o sabor ${name} nao apareceu`);
    void chip;
    await click($$(".np-build button").find((element) => element.textContent.includes(name)));
  }
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "a pizza nao entrou");
  assert.match($(".np-lines .np-line").textContent, /novoPedido\.cart\.pizzaRule/, "a linha nao diz que cobra o sabor mais caro");
  await view.unmount();
});

const coca = (method, path, body) => method === "POST" && /\/items$/.test(path) && body?.productId === "coca";

test("main/mesa-revisao 47: mesa que ja recebeu parte do pedido: o passo diz 'Ver mesa' e o cartao diz por que nao troca", async () => {
  const sal = salao(occupied());
  sal.fail(coca, refused("Produto indisponível: Coca-Cola Lata."));
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"));
  assert.match($("#np-step1").textContent, /novoPedido\.mesa\.seeTable/, "o passo ainda oferece Trocar");
  assert.match($("#np-who-sum").getAttribute("aria-label"), /novoPedido\.mesa\.whoAriaSeen/);
  await click($("#np-step1"));
  await waitFor(() => $("#np-started"), "o cartao nao disse por que a mesa nao troca");
  assert.match($("#np-started").textContent, /novoPedido\.mesa\.startedHere 03/);
  await view.unmount();
});

/* ---- 3a revisao (A1-A4, B6): o que vazava do desenho novo para baixo de 1280 ---- */

const drinks = { id: "bebidas", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] };
const LATA = product("lata", "Coca-Cola Lata", 800, { category: drinks, isAvailable: false });
const ZERO = product("zero", "Coca-Cola Zero", 900, { category: drinks });

test("A1 (main) 'coca' + Enter com a Coca Lata pausada poe a Coca Zero; o pausado fica no FIM da grade", async () => {
  const np = setupNovoPedido({ products: [LATA, ZERO] });
  const view = await np.open();
  const titles = $$(".np-grid .np-tile").map((element) => element.getAttribute("title") ?? element.textContent);
  assert.match(titles.at(-1), /Coca-Cola Lata/, `o pausado nao foi para o fim: ${titles.join(" | ")}`);
  const search = $("#np-search");
  search.focus();
  await input(search, "coca");
  await key(search, { key: "Enter" });
  await waitFor(() => $(".np-lines .np-line"), "o Enter nao pos nada (caiu no pausado)");
  assert.match($(".np-lines .np-line").textContent, /Coca-Cola Zero/);
  void np;
  await view.unmount();
});

test("A2 (main) produto de preco 0 com grupo obrigatorio (nao pizza) mostra o preco do cadastro no ladrilho", async () => {
  const molho = { id: "molho", name: "Molho", isActive: true, isRequired: true, minSelected: 1, maxSelected: 1, pricingMode: "ADDITIVE", modifiers: [{ id: "m1", name: "Barbecue", priceCents: 300, isActive: true }] };
  const LANCHE = product("ln", "Lanche do dia", 0, { modifierGroups: [{ modifierGroup: molho }] });
  const np = setupNovoPedido({ products: [LANCHE, ZERO] });
  const view = await np.open();
  const lanche = tile("Lanche do dia");
  assert.match(lanche.textContent, /0,00/, `abaixo de 1280 o ladrilho ficou sem o preco do cadastro: ${lanche.textContent}`);
  void np;
  await view.unmount();
});

test("A3 atravessar o corte com a folha aberta (1366 -> 1024 -> 1366 -> 1024): o 1o Esc a 1024 sai da montagem", async () => {
  // A gaveta da sacola saiu com a folha da Comanda viva (13/11/2026): a 1366
  // a comanda fica a vista; o que segue valendo e o Esc a 1024 sair de primeira.
  setWidth(1366);
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".npm"), "a folha nao abriu");
  assert.ok(!$("#np-pill") && !$("#npq-drawer"), "a gaveta da sacola voltou");
  await settle(400);
  await resize(1024);
  await waitFor(() => $(".np-build"), "a 1024 a montagem nao virou o Builder");
  await resize(1366);
  await waitFor(() => $(".npm"), "a 1366 a folha nao voltou");
  await resize(1024);
  await waitFor(() => $(".np-build"), "a 1024 a montagem nao virou o Builder de novo");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => !$(".np-build"), "o 1o Esc nao saiu da montagem");
  assert.ok($(".np-catalog"), "o Esc nao voltou ao cardapio");
  void np;
  await view.unmount();
});

test("A4/C1 guardada ACIMA de 1280 e a tela encolheu: continua na sacola, o Retomar foca o 1o grupo e o Esc guarda de novo", async () => {
  setWidth(1366);
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".npm"), "a folha nao abriu");
  await settle(400);
  await click(button("Ao ponto"));
  await click($("#np-build-back"));
  await waitFor(() => $("[data-hold]"), "a 1366 nao guardou");
  await resize(1024);
  await waitFor(() => $(".np-catalog"), "a 1024 o cardapio nao virou o paginado");
  assert.ok($("[data-hold] .np-held-resume"), "encolher tirou a guardada da sacola");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $(".np-build") && document.activeElement && document.activeElement !== document.body, "o foco nao chegou na retomada");
  await settle(60);
  assert.notEqual(document.activeElement?.id, "np-build-add", "o Retomar pos o foco no Adicionar (um Enter adicionaria)");
  assert.ok($(".np-build")?.contains(document.activeElement), "o foco saiu da montagem");
  // Mexe na retomada abaixo do corte (Mal passado) e sai: a mudanca e guardada.
  await click(button("Mal passado"));
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => $(".np-catalog"), "o Esc nao voltou ao cardapio");
  await waitFor(() => $("[data-hold]"), "a que nasceu 'Montando' foi descartada pelo Esc abaixo do corte");
  await click($("[data-hold] .np-held-resume"));
  await waitFor(() => $(".np-build .np-chip"), "o Retomar nao reabriu");
  const pressed = (name) => ["true"].includes(button(name)?.getAttribute("aria-pressed") ?? button(name)?.getAttribute("aria-checked"));
  assert.ok(pressed("Mal passado") && !pressed("Ao ponto"), "a mudanca na retomada abaixo do corte nao foi guardada");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => $("[data-hold]"), "o 2o Esc descartou");
  // E continua travando o envio: terminar ou descartar.
  await settle(450);
  await click($(".np-primary"));
  await settle(100);
  assert.equal(np.calls.direct.length, 0, "o envio saiu com a montagem guardada");
  await view.unmount();
});

test("B6 sacola cheia no Builder antigo, produto que nao e pizza: o Adicionar nao fecha e diz por que, junto dele", async () => {
  const seed = setupNovoPedido();
  const v0 = await seed.open();
  await click(tile("Coca-Cola Lata"));
  await click($("#np-close"));
  await v0.unmount();
  document.body.innerHTML = "";
  const [saved] = seed.store.readHeld(OWNER);
  const base = saved.lines[0];
  const full = { ...saved, lines: Array.from({ length: 50 }, (_, i) => ({ ...base, key: `l${i}`, note: `n${i}` })) };
  seed.store.dropDraft(OWNER, saved.key);
  assert.ok(seed.store.holdDraft(full), "nao deu para semear o rascunho cheio");

  for (const width of [1024, 768]) {
    setWidth(width);
    const np = setupNovoPedido();
    const view = await np.open({ resumeKey: saved.key });
    await click(tile("Smash Duplo"));
    await waitFor(() => $(".np-build .np-chip"), `a montagem nao abriu (${width})`);
    await click(button("Ao ponto"));
    await click($("#np-build-add"));
    await settle(60);
    assert.ok($(".np-build"), `a sacola cheia fechou a montagem (${width})`);
    assert.match($("#np-build-falta").textContent, /novoPedido\.catalog\.warnFull/, `o Adicionar nao disse por que (${width})`);
    await view.unmount();
    document.body.innerHTML = "";
    clearHeld();
    assert.ok(seed.store.holdDraft(full), "nao deu para semear de novo");
  }
});

test("(main) a 1024 px '2 smash' + Enter abre a montagem com 1 (a quantidade da busca abrindo a montagem e so do desenho novo)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const search = $("#np-search");
  search.focus();
  await input(search, "2 smash");
  await key(search, { key: "Enter" });
  await waitFor(() => $(".np-build .np-step .np-n"), "a montagem nao abriu");
  assert.equal($(".np-build .np-step .np-n").textContent, "1", "abaixo de 1280 a montagem abriu com a quantidade da busca");
  void np;
  await view.unmount();
});

test("C3 (1024) o pedaco do Builder que nao chega: barreira com o foco no 'Tentar de novo'; volta com o foco na montagem; a sacola fica", async () => {
  const quiet = console.error;
  console.error = () => {};
  let offline = true;
  try {
    const np = setupNovoPedido({
      modules: {
        get "./ui/Builder"() {
          if (offline) throw new Error("Failed to fetch dynamically imported module");
          return PASSTHROUGH;
        },
      },
    });
    const view = await np.open();
    await click(tile("Coca-Cola Lata"));
    await click(tile("Smash Duplo"));
    await waitFor(() => $("#npb-fail-retry"), "a barreira da montagem nao apareceu");
    await waitFor(() => document.activeElement === $("#npb-fail-retry"), "o foco nao foi ao 'Tentar de novo'");
    offline = false;
    await click($("#npb-fail-retry"));
    await waitFor(() => $(".np-build .np-chip"), "o 'Tentar de novo' nao abriu o Builder");
    await waitFor(() => $(".np-build")?.contains(document.activeElement), "o foco nao voltou a montagem");
    assert.ok(document.activeElement !== document.body, "o foco caiu no body");
    assert.match($(".np-lines").textContent, /Coca-Cola Lata/, "a sacola perdeu a Coca");
    void np;
    await view.unmount();
  } finally {
    console.error = quiet;
  }
});

test("PgUp/PgDn com o foco numa linha da Sacola paginam o cardapio, como na producao (so as linhas da Comanda viva rolam)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await waitFor(() => $(".np-lines .np-line button"), "a linha nao entrou na sacola");
  const line = $(".np-lines .np-line button");
  line.focus();
  const event = new window.KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true });
  await act(async () => {
    line.dispatchEvent(event);
  });
  assert.equal(event.defaultPrevented, true, "abaixo de 1280 o PgDn na Sacola deixou de paginar o cardapio");
  void np;
  await view.unmount();
});

test("'Pedido criado' na tela e a janela reduzida abaixo de 1280: a tela segue (sem 'Em espera'), o N abre outro pedido", async () => {
  setWidth(1366);
  const np = setupNovoPedido();
  const created = [];
  const view = await np.open({ onCreated: (outcome) => created.push(outcome) });
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.later"));
  await click($(".np-primary"));
  await waitFor(() => $(".npd"), "a tela 'Pedido criado' nao apareceu");
  await resize(1100);
  await settle(30);
  assert.ok($(".npd"), "a 1100 px a tela 'Pedido criado' sumiu (voltou a sacola)");
  assert.ok(!$("#np-espera") && !$(".np-head .np-seg"), "a 1100 px o cabecalho voltou com a espera ou o canal");
  await key($("#np-again"), { key: "n" });
  await waitFor(() => !$(".npd"), "a 1100 px o N nao abriu um pedido novo");
  assert.deepEqual(np.outcomes, []);
  assert.equal(created.length, 1, "o pouso veio em dobro");
  await view.unmount();
});
