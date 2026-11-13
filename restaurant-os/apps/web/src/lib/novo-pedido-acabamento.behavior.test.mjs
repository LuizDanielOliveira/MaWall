import assert from "node:assert/strict";
import test from "node:test";
import { click, input, loadComponent, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, product, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * ACABAMENTO DO NOVO PEDIDO (revisao W0-W3, achados 12, 15/17, 20/30, 27, 38,
 * 44, 58, 61 e 65).
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const phone = loadComponent("features/novo-pedido/model/phone.ts");
const draftModel = loadComponent("features/novo-pedido/model/draft.ts");

test("12: o telefone nunca termina num separador, entao Backspace sempre apaga um digito", () => {
  assert.equal(phone.formatPhone("1"), "(1");
  assert.equal(phone.formatPhone("15"), "(15");
  assert.equal(phone.formatPhone("159"), "(15) 9");
  for (let n = 1; n <= 11; n += 1) {
    const shown = phone.formatPhone("15998124410".slice(0, n));
    assert.ok(/\d$/.test(shown), `${n} digitos terminam em separador: "${shown}"`);
  }
});

test("B4 (critico): Backspace logo depois de '-' ou ') ' apaga o digito de antes e o cursor fica ali", () => {
  // "(15) 99812-|4410": apaga o 2 e o cursor fica antes do "-".
  const afterDash = phone.backspaceOverSeparator("(15) 99812-4410", 11);
  assert.deepEqual(afterDash, { digits: "1599814410", caretDigits: 6 });
  assert.equal(phone.formatPhone(afterDash.digits), "(15) 9981-4410");
  assert.equal(phone.caretAfterDigits("(15) 9981-4410", 6), 9);
  // "(15) |99812-4410": apaga o 5 do DDD.
  const afterParen = phone.backspaceOverSeparator("(15) 99812-4410", 5);
  assert.deepEqual(afterParen, { digits: "1998124410", caretDigits: 1 });
  assert.equal(phone.caretAfterDigits(phone.formatPhone(afterParen.digits), 1), 2);
  // Depois de um digito, ou no comeco: o navegador cuida.
  assert.equal(phone.backspaceOverSeparator("(15) 99812-4410", 10), null);
  assert.equal(phone.backspaceOverSeparator("(15) 99812-4410", 1), null);
  assert.equal(phone.backspaceOverSeparator("(15) 99812-4410", 0), null);
});

test("B3 (critico): 'nome + telefone' colado no Nome separa; nome com numero curto fica inteiro", () => {
  assert.deepEqual(phone.splitNamePaste("", "Maria Souza +55 15 99812-4410"), { name: "Maria Souza", phone: "15998124410" });
  assert.deepEqual(phone.splitNamePaste("Dona", "Maria (15) 99812-4410"), { name: "Dona Maria", phone: "15998124410" });
  assert.equal(phone.splitNamePaste("", "Mesa 4"), null);
  assert.equal(phone.splitNamePaste("", "Maria Souza"), null);
});

test("58: nome ate 120 e sacola ate 50 linhas, como o servidor (a 51a linha nao entra e avisa)", () => {
  let draft = draftModel.newDraft({ owner: { tenantId: "t", branchId: "b", userId: "u" }, channel: "balcao", brandId: null, key: "k" });
  draft = draftModel.reduceDraft(draft, { type: "customer", patch: { name: "x".repeat(200) } });
  assert.equal(draft.customer.name.length, 120);
  const line = (index) => ({ key: `l${index}`, productId: `p${index}`, name: `P${index}`, qty: 1, modifiers: [], summary: "", note: "", unitCents: 100, baseCents: 100 });
  for (let index = 0; index < 50; index += 1) draft = draftModel.reduceDraft(draft, { type: "add", line: line(index) });
  assert.equal(draft.lines.length, 50);
  const extra = draftModel.addLine(draft, line(50));
  assert.equal(extra.full, true, "a 51a linha nao avisou");
  assert.equal(extra.draft.lines.length, 50);
});

test("20/30: telefone sem DDD (9 digitos) vai no corpo como digitado; comecado (5) trava com Falta", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-phone"), "o passo 1 da retirada nao abriu");
  await input($("#np-who-phone"), "99812");
  await input($("#np-who-name"), "Rita");
  await key($("#np-who-name"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "Enter no Nome pronto nao foi aos itens");
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "saiu com telefone pela metade, calado");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.phoneShort/);
  // Comanda viva: o telefone mora no cartao da comanda (sem passo 1).
  if (!DESENHO_NOVO) await click($("#np-who-sum"));
  await waitFor(() => $("#np-who-phone"));
  await input($("#np-who-phone"), "998124410");
  await key($("#np-who-phone"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct[0].body.customerPhone, "998124410", "o telefone sem DDD sumiu do corpo");
  await view.unmount();
});

test("B3 (critico): colar 'nome + telefone' no NOME da retirada separa, como no Telefone", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-name"), "o passo 1 da retirada nao abriu");
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "Maria Souza +55 15 99812-4410" } });
  $("#np-who-name").dispatchEvent(paste);
  await settle(30);
  assert.equal($("#np-who-name").value, "Maria Souza");
  assert.equal($("#np-who-phone").value, "(15) 99812-4410", "o telefone colado no Nome ficou no Nome");
  await view.unmount();
});

test("B4 (critico): no campo, Backspace depois do '-' apaga o 2 e o cursor nao pula para o fim", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-phone"), "o passo 1 da retirada nao abriu");
  const field = $("#np-who-phone");
  await input(field, "15998124410");
  assert.equal(field.value, "(15) 99812-4410");
  field.focus();
  field.setSelectionRange(11, 11);
  await key(field, { key: "Backspace" });
  await settle(40);
  assert.equal($("#np-who-phone").value, "(15) 9981-4410", "o Backspace depois do '-' nao apagou nada");
  assert.equal($("#np-who-phone").selectionStart, 9, "o cursor pulou para o fim");
  await view.unmount();
});

test("27: colar 'nome + telefone' no Telefone separa: letras no Nome, digitos no Telefone", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-phone"), "o passo 1 da retirada nao abriu");
  const field = $("#np-who-phone");
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "Marcos +55 15 99812-4410" } });
  field.dispatchEvent(paste);
  await settle(30);
  assert.equal($("#np-who-name").value, "Marcos");
  assert.equal($("#np-who-phone").value, "(15) 99812-4410", "os digitos colados se perderam");
  await view.unmount();
});

test("15/17: a observacao da entrega acima de 200 nao corta calada: o contador avisa e o envio espera", async () => {
  const np = setupNovoPedido({ delivery: true });
  const view = await np.open();
  // 260 caracteres escritos no balcao (teto 300) e a troca para a entrega.
  await click(tile("Batata Trufada"));
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"));
  await input($("#np-note"), "a".repeat(260));
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  assert.equal(np.calls.delivery.length, 0);
  // O texto continua inteiro e o campo conta contra o teto da entrega.
  if (!$("#np-note")) await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"));
  assert.equal($("#np-note").value.length, 260, "trocar de canal cortou a observacao");
  assert.match($("#np-note-count")?.textContent ?? "", /novoPedido\.extras\.noteCount 260 200/);
  assert.equal($("#np-note-count").hasAttribute("data-over"), true);
  await view.unmount();
  // A regra com a entrega completa: o que falta e encurtar (-60), nao outra coisa.
  const rules = loadComponent("features/novo-pedido/model/rules.ts");
  const ready = {
    ...draftModel.newDraft({ owner: { tenantId: "t", branchId: "b", userId: "u" }, channel: "entrega", brandId: null, key: "k2" }),
    note: "a".repeat(260),
    customer: { name: "Juliana Prado", phone: "15996302214", customerId: null },
    payment: { mode: "depois", method: "cartao", cardKind: null, cashCents: null, editing: false },
    lines: [{ key: "l", productId: "p", name: "P", qty: 1, modifiers: [], summary: "", note: "", unitCents: 100, baseCents: 100 }],
    address: {
      query: "",
      place: { id: "x", label: "Rua A, 10", street: "Rua A", houseNumber: "10", lat: -23.5, lng: -47.4, whole: true, kind: "address" },
      number: "10",
      noNumber: false,
      complement: "",
      reference: "",
      pin: null,
      approxOk: true,
      confirmed: true,
      tried: false,
      quote: { state: "ready", feeCents: 500, km: 2, out: false, label: "Rua A, 10", lat: -23.5, lng: -47.4, etaMinutes: 10 },
      force: false,
      reason: "",
    },
  };
  // Endereco curto: sobram os 200 da porta; nos outros canais, 300 (A3).
  assert.equal(rules.noteLimit(ready), 200);
  assert.equal(rules.noteLimit({ channel: "balcao", address: null }), 300);
  assert.deepEqual(rules.missing(ready, { canReceive: true, changeLimit: 10_000 }), { code: "noteLong", count: 60, focus: "note" });
  assert.equal(rules.missing({ ...ready, note: "a".repeat(200) }, { canReceive: true, changeLimit: 10_000 }), null);
});

test("38: a pizza meio a meio diz na linha que cobra o sabor mais caro", async () => {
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
  if (DESENHO_NOVO) {
    // >= 1280 px: a montagem e a folha (Comanda viva, 13/11/2026); "Meio a meio" e os cartoes dos sabores.
    await waitFor(() => $("#npm-hf-meio"), "a montagem nao abriu");
    await click($("#npm-hf-meio"));
    for (const name of ["Calabresa", "Quatro queijos"]) {
      const row = () => $$(".npm [data-flv]").find((element) => element.textContent.includes(name));
      await waitFor(row, `o sabor ${name} nao apareceu`);
      await click(row());
    }
  } else {
    // Abaixo de 1280 px: o Builder da main (7848e4af), a expectativa de la.
    await waitFor(() => $(".np-build"), "a montagem nao abriu");
    const half = $$(".np-build button").find((element) => /novoPedido\.build\.half/.test(element.textContent) && !/Short/.test(element.textContent));
    if (half) await click(half);
    for (const name of ["Calabresa", "Quatro queijos"]) {
      const chip = await waitFor(() => $$(".np-build button").find((element) => element.textContent.includes(name)), `o sabor ${name} nao apareceu`);
      void chip;
      await click($$(".np-build button").find((element) => element.textContent.includes(name)));
    }
  }
  await click($("#np-build-add"));
  await waitFor(() => $(".np-lines .np-line"), "a pizza nao entrou");
  assert.match($(".np-lines .np-line").textContent, /novoPedido\.cart\.pizzaRule/, "a linha nao diz que cobra o sabor mais caro");
  await view.unmount();
});

test("65: esvaziar a sacola diz 'tirados da sacola', nao 'na troca de marca'", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(tile("Coca-Cola Lata"));
  const menu = $("#np-cartmenu") ?? $$("button").find((element) => /novoPedido\.cart\.menu/.test(element.getAttribute("aria-label") ?? ""));
  await click(menu);
  const empty = () => $$("button").find((element) => element.textContent.trim() === "novoPedido.cart.empty");
  await waitFor(empty, "o Esvaziar nao apareceu");
  await click(empty());
  const doIt = () => $$("button").find((element) => element.textContent.includes("novoPedido.cart.emptyDo"));
  await waitFor(doIt, "a confirmacao do Esvaziar nao apareceu");
  await click(doIt());
  await waitFor(() => /novoPedido\.cart\.emptied 2/.test($(".np-removed")?.textContent ?? ""), "o desfazer nao disse 'tirados da sacola'");
  assert.doesNotMatch($(".np-removed").textContent, /novoPedido\.brand\.removed/);
  await view.unmount();
});

test("R3 (#546): o rascunho retomado com um produto que virou sobra (fora da grade) nao volta marcado 'acabou'", async () => {
  // A categoria da loja virou sobra (escondida da principal, sem marca) depois
  // que o rascunho foi para a espera: a grade de varias marcas tira o orfao,
  // mas ele existe, esta ativo e o servidor aceita. A reconferencia nao mente.
  const intake = { features: [], store: null, prepMinutes: null, brands: [{ id: "burger", name: "Burger" }, { id: "pizza", name: "Pizzaria" }] };
  const loja = { id: "c-pz", name: "Pizzas", sortOrder: 1, isActive: true, mainStoreHidden: false, brands: [{ brandId: "pizza" }] };
  const sobra = { ...loja, mainStoreHidden: true, brands: [] };
  const bebidas = { id: "c-beb", name: "Bebidas", sortOrder: 2, isActive: true, brands: [{ brandId: "burger" }, { brandId: "pizza" }] };
  const menu = (cat) => [product("calab", "Calabresa", 4700, { category: cat }), product("coca", "Coca Lata", 800, { category: bebidas })];
  const first = setupNovoPedido({ products: menu(loja), intake });
  const view = await first.open();
  await click(tile("Calabresa"));
  await settle(60);
  await click($("#np-close"));
  await view.unmount();
  const [held] = first.store.readHeld({ tenantId: "t1", branchId: "b1", userId: "u1" });
  assert.ok(held?.lines?.length === 1, "o rascunho nao foi para a espera com a Calabresa");
  const again = setupNovoPedido({ products: menu(sobra), intake });
  const back = await again.open({ resumeKey: held.key });
  await settle(120);
  const text = document.body.textContent;
  assert.ok(!/novoPedido\.cart\.recheckGone/.test(text), "a reconferencia disse que o orfao acabou");
  assert.ok(!/novoPedido\.cart\.soldout/.test(text), "a linha do orfao ficou marcada 'acabou'");
  await back.unmount();
});

test("61: o endereco recente guarda o numero conferido e nao pede conferir de novo", () => {
  const recent = loadComponent("features/novo-pedido/model/recent-places.ts");
  const entrega = loadComponent("features/novo-pedido/model/entrega.ts");
  const storage = new Map();
  const fake = {
    getItem: (name) => (storage.has(name) ? storage.get(name) : null),
    setItem: (name, value) => storage.set(name, String(value)),
    removeItem: (name) => storage.delete(name),
  };
  const owner = { tenantId: "t", branchId: "b", userId: "u" };
  const place = { id: "rua", label: "Rua Dom Aguirre", street: "Rua Dom Aguirre", houseNumber: null, lat: -23.5, lng: -47.4, approx: true, whole: false, kind: "street", city: "Sorocaba", state: "SP", district: "Centro" };
  const address = { ...entrega.emptyAddress?.() ?? {}, query: "", place, number: "1502", noNumber: false, complement: "", reference: "", pin: null, approxOk: true, confirmed: true, tried: false, quote: null, force: false, reason: "" };
  recent.rememberPlace(owner, { address }, { storage: fake, now: 1 });
  const [back] = recent.readRecent(owner, { storage: fake, now: 2 });
  assert.equal(back.place.houseNumber, "1502", "o numero conferido nao ficou no lugar recente");
});

void key;

async function inPortrait(run) {
  const before = window.innerWidth;
  window.innerWidth = 820;
  globalThis.innerWidth = 820;
  try {
    await run();
  } finally {
    window.innerWidth = before;
    globalThis.innerWidth = before;
  }
}

const cartTab = () => $$(".np-tabs [role='tab']").at(-1);

test("L2-6: fora do largo, Enter no Nome/Telefone da retirada vai ao que falta, ou ao botao", async () => {
  await inPortrait(async () => {
    const np = setupNovoPedido();
    const view = await np.open();
    await click(button("novoPedido.channel.retirada"));
    // Sacola vazia: falta um produto, e o Enter leva ao Cardapio (a busca).
    await click(cartTab());
    await waitFor(() => $("#np-who-name"), "a aba Sacola nao mostrou o Nome");
    await input($("#np-who-name"), "Rita");
    await key($("#np-who-name"), { key: "Enter" });
    await waitFor(() => document.activeElement?.id === "np-search", "Enter com a sacola vazia nao levou a busca");
    // Com o item e nada faltando, o Enter poe o foco no botao (o teclado fecha).
    await click(tile("Batata Trufada"));
    await click(cartTab());
    await waitFor(() => $("#np-who-phone"));
    await input($("#np-who-phone"), "15998124410");
    await key($("#np-who-phone"), { key: "Enter" });
    await waitFor(() => document.activeElement?.classList.contains("np-primary"), "Enter com tudo pronto nao foi ao botao");
    await view.unmount();
  });
});

test("L2-7: fora do largo, Esc no Conferir aberto pela Sacola fecha o Conferir e volta a Sacola", async () => {
  await inPortrait(async () => {
    const np = setupNovoPedido();
    const view = await np.open();
    await click(tile("Batata Trufada"));
    await click(cartTab());
    await waitFor(() => $("#np-cartmenu"), "a aba Sacola nao abriu");
    await click($("#np-cartmenu"));
    await click(button("novoPedido.cart.conferir"));
    await waitFor(() => $(".np-cf-who"), "o Conferir nao abriu");
    await key(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => !$(".np-cf-who"), "o 1o Esc nao fechou o Conferir");
    assert.equal(cartTab().getAttribute("aria-selected"), "true", "o Esc caiu no Cardapio, nao na Sacola de onde veio");
    await waitFor(() => document.activeElement?.id === "np-cartmenu", "o foco nao voltou ao menu da Sacola");
    assert.deepEqual(np.outcomes, []);
    await view.unmount();
  });
});

test("53: nome longo: mede na forma normal, guarda por linha e largura e nao oscila", () => {
  const { markPriceBelow } = loadComponent("features/novo-pedido/ui/price-below.ts");
  let measured = 0;
  const row = (key, name, size) => {
    const line = document.createElement("div");
    line.className = "np-line";
    line.setAttribute("data-k", key);
    const nm = document.createElement("span");
    nm.className = "np-nm";
    nm.textContent = name;
    // Marcada (valor embaixo), o nome vira um bloco so: uma caixa.
    nm.getClientRects = () => {
      measured += 1;
      return { length: line.hasAttribute("data-pb") ? 1 : size.lines };
    };
    line.append(nm);
    return line;
  };
  const cache = new Map();
  const longSize = { lines: 3 };
  const long = row("a", "Combo Familia Smash Duplo com Batata Trufada e Refrigerante", longSize);
  const short = row("b", "Coca", { lines: 1 });
  markPriceBelow([long, short], cache, "464|wide");
  assert.equal(long.hasAttribute("data-pb"), true);
  assert.equal(short.hasAttribute("data-pb"), false);
  // Mesma largura: nao mede de novo (marcada, a medida diria 1 linha).
  const before = measured;
  markPriceBelow([long, short], cache, "464|wide");
  assert.equal(measured, before, "mediu de novo na mesma largura");
  assert.equal(long.hasAttribute("data-pb"), true, "a marcacao oscilou");
  // Outra largura em que ainda nao cabe: mede na forma normal e continua marcada.
  markPriceBelow([long], cache, "500|wide");
  assert.equal(long.hasAttribute("data-pb"), true, "mediu marcada e tirou o valor de baixo");
  // Sacola larga em que cabe em 2: o valor volta ao lado.
  longSize.lines = 2;
  markPriceBelow([long], cache, "900|wide");
  assert.equal(long.hasAttribute("data-pb"), false);
});

test("4 (retirada): a lista vinda do Nome nao vem marcada e o Enter segue; com o telefone completo o Nome nao busca", async () => {
  const MARIANA = { id: "c-mariana", name: "Mariana Costa", phone: "15991112222", lastDelivery: null };
  const np = setupNovoPedido({ customers: [MARIANA] });
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-name"), "o passo 1 da retirada nao abriu");
  await input($("#np-who-name"), "Ana");
  await settle(300);
  await waitFor(() => $(".np-sugcard .np-pop-item"), "a busca pelo nome nao listou");
  assert.ok($(".np-sugcard [aria-selected='true']") === null, "a lista do Nome veio com um marcado");
  await key($("#np-who-name"), { key: "Enter" });
  await waitFor(() => tile("Batata Trufada"), "o Enter no Nome nao seguiu aos itens");
  // Comanda viva: o proprio campo no cartao da comanda (sem resumo).
  const who = () => (DESENHO_NOVO ? $("#np-who-name").value : $("#np-who-sum").textContent);
  assert.match(who(), /Ana/);
  assert.doesNotMatch(who(), /Mariana/, "o Enter aceitou um cliente que ninguem escolheu");
  // Telefone completo digitado: o Nome nao busca.
  if (!DESENHO_NOVO) await click($("#np-who-sum"));
  await waitFor(() => $("#np-who-phone"));
  await input($("#np-who-phone"), "15996302214");
  await input($("#np-who-name"), "Mar");
  await settle(300);
  assert.ok($(".np-sugcard") === null, "o Nome buscou com o telefone completo digitado");
  await view.unmount();
});

test("24: espera cheia: a lista fica compacta e sem a dica, para caber abaixo do botao", async () => {
  const np = setupNovoPedido();
  const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
  const { newDraft } = loadComponent("features/novo-pedido/model/draft.ts");
  const now = Date.now();
  for (let index = 0; index < 10; index += 1) {
    const draft = newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: now - 60_000 + index, key: `cheia-${index}` });
    np.store.holdDraft({ ...draft, customer: { ...draft.customer, name: `Cliente ${index + 1}` } }, { now: now - 60_000 + index });
  }
  const view = await np.open();
  await waitFor(() => $("#np-espera"), "o botao Em espera nao apareceu");
  await click($("#np-espera"));
  await waitFor(() => $(".np-held"), "a lista em espera nao abriu");
  assert.ok($(".np-held").hasAttribute("data-full"), "a espera cheia nao compactou");
  assert.equal($$(".np-held .np-pop-hint").some((element) => element.textContent.includes("novoPedido.held.hint")), false, "a dica ocupou a linha que faltava");
  assert.equal($$(".np-held .np-pop-line").length, 10);
  await view.unmount();
});

test("68: observacao aberta: o pagamento vira uma linha; 'Trocar' e a falta da forma fecham a observacao (o texto fica)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"), "a observacao nao abriu");
  await input($("#np-note"), "Separar os molhos");
  assert.ok($("#np-pay-compact"), "o pagamento continuou inteiro com a observacao aberta");
  assert.ok($(".np-payopts") === null);
  assert.match($("#np-pay-compact").textContent, /novoPedido\.conferir\.payLater/);
  await click($("#np-pay-compact #np-pay-first"));
  await waitFor(() => $(".np-payopts"), "o 'Trocar' nao voltou as opcoes");
  assert.ok($("#np-note") === null, "a observacao continuou aberta");
  // Cobrar agora em dinheiro, sem o valor: a falta leva ao valor e fecha a observacao.
  await click(button("novoPedido.pay.cash"));
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-pay-compact"));
  assert.equal($("#np-note").value, "Separar os molhos", "o texto da observacao se perdeu");
  await click($(".np-primary"));
  await waitFor(() => document.activeElement?.id === "np-cash-first", "a falta do valor nao levou as notas");
  assert.ok($("#np-note") === null);
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});

test("B8 (critico): o passo 1 da retirada diz 'Para quem' uma vez e a dica uma vez; a sacola diz 'Quem retira'", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => $("#np-who-name"), "o passo 1 da retirada nao abriu");
  const text = $(".np-modal").textContent;
  const count = (needle) => text.split(needle).length - 1;
  assert.equal(count("novoPedido.who.pickupHelp"), 1, "a dica 'Um dos dois basta' saiu mais de uma vez");
  if (DESENHO_NOVO) {
    // Comanda viva: sem passo 1; o cartao da comanda diz "Quem retira" e a previsao, uma vez.
    assert.equal(count("novoPedido.who.forWhomPickup"), 0, "o rotulo do passo 1 voltou");
    assert.equal(count("novoPedido.who.pickupTitle"), 1, "'Quem retira' repetido");
    assert.match($(".npk-wt").textContent, /novoPedido\.who\.pickupTitle/);
    assert.match($(".npk-wt").textContent, /novoPedido\.extras\.ready/);
  } else {
    assert.equal(count("novoPedido.who.forWhomPickup"), 1, "'Para quem · nome ou telefone' repetido");
    assert.match($("#np-who-sum").textContent, /novoPedido\.who\.pickupTitle/);
  }
  await view.unmount();
});
