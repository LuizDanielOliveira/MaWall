import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O ESPELHO DA LOJA NO CARDAPIO: o celular do painel tem de mostrar o que o
 * cliente ve. As regras foram copiadas do servidor (public-menu.service.ts,
 * builder-pricing.ts) e da loja (product-steps.ts); estes casos sao os MESMOS
 * dos testes de la (menu-vitrine.spec.ts, builder-pricing.spec.ts,
 * product-steps.test.ts), para a copia nao andar sozinha.
 */
registerTsxHooks();
const { aPartirDeCents, antesNaLoja, ehNovo, montadorDe, montarVitrine, SEM_CATEGORIA, trilhosDaSecao } = await import(
  "../features/cardapio/casa/espelho/espelho-vitrine.ts"
);
const { montarEtapas, nomeDaOpcao, nomeDoGrupo, opcoesEmOrdem, regraDoGrupo, vaosHarmonicos } = await import(
  "../features/cardapio/casa/espelho/espelho-etapas.ts"
);

const op = (id, precoCents, extra = {}) => ({ id, nome: id, descricao: null, fotoUrl: null, precoCents, bps: 10000, ativa: true, ...extra });
const gr = (id, { obrigatorio = false, min = 0, max = 1, papel = "STANDARD", cobranca = "ADDITIVE", opcoes = [], nome = id } = {}) => ({
  id,
  nome,
  papel,
  cobranca,
  obrigatorio,
  min,
  max,
  opcoes,
});

test("a partir de: sem grupo vale o proprio preco", () => {
  assert.equal(aPartirDeCents(1290, []), 1290);
});

test("a partir de: grupo obrigatorio soma a opcao mais barata; opcional nao entra", () => {
  const tamanho = gr("tamanho", { obrigatorio: true, min: 1, opcoes: [op("G", 4000), op("P", 2000), op("M", 3000)] });
  const adicionais = gr("adicionais", { max: 5, opcoes: [op("Bacon", 700), op("Cheddar", 500)] });
  assert.equal(aPartirDeCents(3000, [tamanho]), 5000);
  assert.equal(aPartirDeCents(2500, [adicionais]), 2500);
  assert.equal(aPartirDeCents(2000, [gr("t", { obrigatorio: true, min: 1, opcoes: [op("P", 1000), op("G", 1800)] }), adicionais]), 3000);
});

test("a partir de: dois obrigatorios somam os dois minimos, opcao de graca conta zero", () => {
  const tamanho = gr("tamanho", { obrigatorio: true, min: 1, opcoes: [op("P", 1000), op("G", 2000)] });
  const massa = gr("massa", { obrigatorio: true, min: 1, opcoes: [op("Fina", 0), op("Recheada", 900)] });
  assert.equal(aPartirDeCents(3000, [tamanho, massa]), 4000);
});

test("a partir de: minimo 2 multiplica; MAX_OF_SELECTED cobra uma vez; esgotada nao conta", () => {
  const sabores = gr("sabores", { obrigatorio: true, min: 2, max: 2, opcoes: [op("Calabresa", 1500), op("Camarao", 4000)] });
  assert.equal(aPartirDeCents(0, [sabores]), 3000);
  assert.equal(aPartirDeCents(0, [{ ...sabores, cobranca: "MAX_OF_SELECTED" }]), 1500);
  const comEsgotada = gr("s", { obrigatorio: true, min: 1, opcoes: [op("Barata", 100, { ativa: false }), op("Cara", 900)] });
  assert.equal(aPartirDeCents(0, [comEsgotada]), 900);
});

test("a partir de: montador do meio a meio (mesmos numeros do builder-pricing.spec)", () => {
  const metades = gr("halves", { papel: "HALVES", cobranca: "MAX_OF_SELECTED", obrigatorio: true, min: 1, max: 2, opcoes: [op("shrimp", 1800)] });
  const lados = gr("sides", { max: 3, opcoes: [op("fries", 600)] });
  const tamanho = gr("size", { papel: "SIZE", obrigatorio: true, min: 1, max: 1, opcoes: [op("p", 0, { bps: 100000 }), op("g", 5000, { bps: 16000 })] });
  const grupos = [metades, lados, tamanho];
  assert.equal(aPartirDeCents(6990, grupos, "HALF_AND_HALF"), 14870);
  assert.equal(aPartirDeCents(6990, grupos), 8790);
  const semTamanho = [metades, lados, { ...tamanho, opcoes: tamanho.opcoes.map((o) => ({ ...o, ativa: false })) }];
  assert.ok(Number.isNaN(aPartirDeCents(6990, semTamanho, "HALF_AND_HALF")));
});

test("montador: papeis invalidos e grupos repetidos", () => {
  const halves = { id: "h", builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", minSelected: 1, maxSelected: 2, isRequired: true, isActive: true };
  const size = { id: "s", builderRole: "SIZE", pricingMode: "ADDITIVE", minSelected: 1, maxSelected: 1, isRequired: true, isActive: true };
  assert.equal(montadorDe("HALF_AND_HALF", [halves, size]).kind, "explicit");
  assert.equal(montadorDe("NONE", [halves, size]).kind, "legacy");
  assert.equal(montadorDe("HALF_AND_HALF", [size]).kind, "invalid");
  assert.equal(montadorDe("HALF_AND_HALF", [{ ...halves, maxSelected: 3 }]).kind, "invalid");
  assert.equal(montadorDe("HALF_AND_HALF", [{ ...halves, isActive: false }]).kind, "invalid");
  assert.equal(montadorDe("HALF_AND_HALF", [halves, { ...halves, id: "h2" }]).kind, "invalid");
});

test("riscado so acima do preco do cartao; selo novo pela janela", () => {
  assert.equal(antesNaLoja(5000, 4000), 5000);
  assert.equal(antesNaLoja(4000, 4000), null);
  assert.equal(antesNaLoja(null, 4000), null);
  const agora = Date.parse("2026-11-29T12:00:00Z");
  assert.equal(ehNovo("2026-11-20T12:00:00Z", agora, 14), true);
  assert.equal(ehNovo("2026-11-01T12:00:00Z", agora, 14), false);
  assert.equal(ehNovo("2026-11-28T12:00:00Z", agora, 0), false);
});

/* A vitrine inteira a partir dos dados da API do painel. */
const agora = Date.parse("2026-11-29T12:00:00Z");
const categoria = (id, extra = {}) => ({ id, name: id, sortOrder: 0, isActive: true, brands: [], mainStoreHidden: false, isFeatured: false, publicNote: null, ...extra });
const produto = (id, extra = {}) => ({
  id,
  name: id,
  description: null,
  imageUrl: null,
  priceCents: 1000,
  compareAtCents: null,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  categoryId: "c1",
  kitchenStationId: null,
  type: "SIMPLE",
  tags: [],
  builderKind: "NONE",
  createdAt: "2026-01-01T00:00:00Z",
  modifierGroups: [],
  ...extra,
});
const praca = { id: "coz", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 0 };
const montar = (entrada) =>
  montarVitrine({ gruposPorId: new Map(), pracas: [praca], marca: null, nomes: { outros: "Outros", unica: "Cardapio" }, agora, ...entrada });

test("vitrine: categorias ativas da loja, destaque primeiro, depois ordem e nome", () => {
  const categorias = [
    categoria("Bebidas", { sortOrder: 2 }),
    categoria("Pizzas", { sortOrder: 1 }),
    categoria("Combos", { sortOrder: 3, isFeatured: true }),
    categoria("Doces", { sortOrder: 1, isActive: false }),
    categoria("So da marca", { sortOrder: 0, mainStoreHidden: true, brands: [{ brandId: "b1" }] }),
  ];
  const produtos = categorias.map((c) => produto(`p-${c.id}`, { categoryId: c.id }));
  const principal = montar({ produtos, categorias });
  assert.deepEqual(principal.categorias.map((c) => c.id), ["Combos", "Pizzas", "Bebidas"]);
  const marca = montar({ produtos, categorias, marca: "b1" });
  assert.deepEqual(marca.categorias.map((c) => c.id), ["So da marca"]);
  assert.deepEqual(marca.produtos.map((p) => p.id), ["p-So da marca"]);
});

test("vitrine: produtos por ordem e nome; sem categoria no fim so na loja principal", () => {
  const categorias = [categoria("c1")];
  const produtos = [
    produto("Zeta", { sortOrder: 0 }),
    produto("Alfa", { sortOrder: 0 }),
    produto("Primeiro", { sortOrder: -1 }),
    produto("Solto", { categoryId: null }),
    produto("Desligado", { isActive: false }),
  ];
  const v = montar({ produtos, categorias });
  assert.deepEqual(v.produtos.map((p) => p.id), ["Primeiro", "Alfa", "Zeta", "Solto"]);
  assert.deepEqual(v.categorias.map((c) => [c.id, c.nome]), [["c1", "c1"], [SEM_CATEGORIA, "Outros"]]);
  const so = montar({ produtos: [produto("Solto", { categoryId: null })], categorias: [] });
  assert.deepEqual(so.categorias.map((c) => c.nome), ["Cardapio"]);
});

test("vitrine: esgotado pelo cadastro, pela escolha impossivel e pela praca", () => {
  const sabores = {
    id: "g1",
    name: "Sabores",
    description: null,
    minSelected: 1,
    maxSelected: 1,
    isRequired: true,
    isActive: true,
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    sortOrder: 0,
    modifiers: [{ id: "o1", name: "Calabresa", description: null, priceCents: 3000, isActive: false, sortOrder: 0 }],
  };
  const gruposPorId = new Map([["g1", sabores]]);
  const vinculo = [{ id: "l1", productId: "x", modifierGroupId: "g1", sortOrder: 0, modifierGroup: sabores }];
  const v = montar({
    categorias: [categoria("c1")],
    gruposPorId,
    produtos: [
      produto("pausado", { isAvailable: false }),
      produto("sem-escolha", { modifierGroups: vinculo }),
      produto("praca-off", { kitchenStationId: "bar" }),
      produto("ok"),
    ],
    pracas: [praca, { id: "bar", name: "Bar", isActive: false, type: "BAR", sortOrder: 1 }],
  });
  const vende = Object.fromEntries(v.produtos.map((p) => [p.id, p.vendendo]));
  assert.deepEqual(vende, { "pausado": false, "sem-escolha": false, "praca-off": false, ok: true });
  const semPraca = montar({ categorias: [categoria("c1")], produtos: [produto("solo"), produto("servico", { type: "SERVICE" })], pracas: [] });
  assert.deepEqual(Object.fromEntries(semPraca.produtos.map((p) => [p.id, p.vendendo])), { servico: true, solo: false });
});

test("vitrine: riscado contra o preco do cartao; selo novo some quando metade e nova", () => {
  const v = montar({
    categorias: [categoria("c1")],
    produtos: [
      produto("promo", { priceCents: 4000, compareAtCents: 5000 }),
      produto("falsa", { priceCents: 4000, compareAtCents: 3000 }),
      produto("novo", { createdAt: "2026-11-25T00:00:00Z" }),
      produto("velho1"),
      produto("velho2"),
    ],
  });
  const por = Object.fromEntries(v.produtos.map((p) => [p.id, p]));
  assert.equal(por.promo.antesCents, 5000);
  assert.equal(por.falsa.antesCents, null);
  assert.equal(por.novo.novo, true);
  const metade = montar({ categorias: [categoria("c1")], produtos: [produto("n1", { createdAt: "2026-11-25T00:00:00Z" }), produto("v1")] });
  assert.equal(metade.produtos.some((p) => p.novo), false);
});

/* O trilho de sabores (pizzaRailsOf da loja). */
const espelhoProduto = (id, extra = {}) => ({ id, nome: id, descricao: null, fotoUrl: null, precoCents: 0, vendendo: true, etiquetas: [], categoriaId: "c", ...extra });
const sabores = (prefixo, lista) => lista.map(([nome, preco, ativa = true]) => op(`${prefixo}-${nome}`, preco, { nome, ativa }));

test("trilho: o montador leva o par broto; sabor custa a broto, ou a pizza sem broto", () => {
  const grande = espelhoProduto("pg", { nome: "Pizza Grande 1 ou 2 sabores", montador: true });
  const broto = espelhoProduto("pb", { nome: "Pizza Broto", precoCents: 1000 });
  const refri = espelhoProduto("x", { nome: "Refrigerante" });
  const grupos = {
    pg: [gr("gm", { papel: "HALVES", max: 2, obrigatorio: true, min: 1, opcoes: sabores("g", [["Calabresa", 3000], ["Mussarela", 2800], ["Atum", 3500, false]]) })],
    pb: [gr("gb", { obrigatorio: true, min: 1, opcoes: sabores("b", [["Calabresa", 900], ["Mussarela", 800]]) })],
  };
  const trilhos = trilhosDaSecao([grande, broto, refri], (id) => grupos[id] ?? []);
  assert.equal(trilhos.length, 1);
  assert.equal(trilhos[0].montadorId, "pg");
  assert.equal(trilhos[0].brotoId, "pb");
  assert.equal(trilhos[0].metades, true);
  assert.deepEqual(
    trilhos[0].sabores.map((s) => [s.nome, s.aPartirDeCents, s.aVenda]),
    [["Calabresa", 1900, true], ["Mussarela", 1800, true], ["Atum", 3500, false]],
  );
});

test("trilho: sem broto, o sabor custa no menor tamanho (multiplicador do tamanho)", () => {
  const pizza = espelhoProduto("p", { nome: "Pizza", precoCents: 500, montador: true });
  const grupos = {
    p: [
      gr("m", { papel: "HALVES", max: 2, obrigatorio: true, min: 1, opcoes: sabores("s", [["Calabresa", 4000]]) }),
      gr("t", { papel: "SIZE", obrigatorio: true, min: 1, opcoes: [op("G", 1000, { bps: 15000 }), op("P", 200, { bps: 5000 })] }),
    ],
  };
  const [trilho] = trilhosDaSecao([pizza], (id) => grupos[id] ?? []);
  assert.equal(trilho.brotoId, null);
  assert.equal(trilho.sabores[0].aPartirDeCents, 500 + 200 + 2000);
  const parado = trilhosDaSecao([{ ...pizza, vendendo: false }], (id) => grupos[id] ?? []);
  assert.equal(parado[0].montadorAVenda, false);
  assert.equal(parado[0].sabores[0].aVenda, false);
});

test("vitrine: trilho por secao so com sabor a venda", () => {
  const sabor = (id, ativo) => ({ id, name: id, description: null, priceCents: 3000, isActive: ativo, sortOrder: 0, priceMultiplierBps: 10000 });
  const metades = (id, ativo) => ({ id, name: "Sabores", description: null, minSelected: 1, maxSelected: 2, isRequired: true, isActive: true, builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", sortOrder: 0, modifiers: [sabor(`${id}-a`, ativo)] });
  const g1 = metades("g1", true);
  const g2 = metades("g2", false);
  const v = montar({
    categorias: [categoria("c1"), categoria("c2")],
    gruposPorId: new Map([["g1", g1], ["g2", g2]]),
    produtos: [
      produto("pizza1", { categoryId: "c1", priceCents: 0, builderKind: "HALF_AND_HALF", modifierGroups: [{ id: "l1", productId: "pizza1", modifierGroupId: "g1", sortOrder: 0, modifierGroup: g1 }] }),
      produto("pizza2", { categoryId: "c2", priceCents: 0, builderKind: "HALF_AND_HALF", modifierGroups: [{ id: "l2", productId: "pizza2", modifierGroupId: "g2", sortOrder: 0, modifierGroup: g2 }] }),
    ],
  });
  assert.deepEqual([...v.trilhos.keys()], ["c1"]);
});

test("etapas: pizza com borda junto, refrigerante e nomes limpos", () => {
  const nomes = { pizzaN: (n) => `${n}a pizza`, pizzaGrande: "Pizza grande", pizzaBroto: "Pizza broto", pizza: "Pizza", brotoDoce: "Broto doce", pizzaDoce: "Pizza doce", refrigerante: "Refrigerante", bebida: "Bebida", borda: "Borda" };
  const metades = gr("m", { nome: "Escolha as Duas Metades da Primeira Pizza", papel: "HALVES", max: 2, obrigatorio: true, min: 1, opcoes: [op("Calabresa", 3000)] });
  /* O ponto do meio pelo codigo (so ASCII neste arquivo), como o nome vem do iFood. */
  const borda = gr("b", { nome: `Deseja Adicionar Borda ${String.fromCharCode(0xb7)} Combo Casal`, obrigatorio: true, min: 1, opcoes: [op("Catupiry", 800), op("sem borda", 0)] });
  const refri = gr("r", { nome: "Escolha o Refrigerante:", obrigatorio: true, min: 1, opcoes: [op("Coca", 0)] });
  const extra = gr("x", { nome: "Adicionais:", max: 3, opcoes: [op("Bacon", 500)] });
  const etapas = montarEtapas([metades, borda, refri, extra], nomes);
  assert.deepEqual(etapas.map((e) => [e.tipo, e.titulo]), [["halves", "Pizza grande"], ["drink", "Refrigerante"], ["options", "Adicionais"]]);
  assert.deepEqual(etapas[0].extras.map((g) => g.id), ["b"]);
  assert.equal(nomeDoGrupo("Escolha o Refrigerante:"), "Escolha o Refrigerante");
  assert.equal(nomeDaOpcao("Pizza Broto Doce de Leite", "pizza1"), "Doce de Leite");
  assert.equal(nomeDaOpcao("Borda de Catupiry", "crust"), "Catupiry");
  assert.equal(nomeDaOpcao("BordaCatupiru", "crust"), "Catupiry");
  assert.equal(nomeDaOpcao("sem borda", "crust"), "Sem borda");
  assert.deepEqual(opcoesEmOrdem(borda).map((o) => o.id), ["sem borda", "Catupiry"]);
});

test("etapas: duas pizzas numeradas, regra do grupo e grade harmonica", () => {
  const nomes = { pizzaN: (n) => `${n}a pizza`, pizzaGrande: "Pizza grande", pizzaBroto: "Pizza broto", pizza: "Pizza", brotoDoce: "Broto doce", pizzaDoce: "Pizza doce", refrigerante: "Refrigerante", bebida: "Bebida", borda: "Borda" };
  const pizza = (id) => gr(id, { nome: "Metades", papel: "HALVES", max: 2, obrigatorio: true, min: 1 });
  assert.deepEqual(montarEtapas([pizza("a"), pizza("b")], nomes).map((e) => e.titulo), ["1a pizza", "2a pizza"]);
  const regra = { opcional: "Opcional", ateUm: "Ate 1", ate: (n) => `Ate ${n}`, um: "Escolha 1", exatos: (n) => `Escolha ${n}`, aoMenos: (n) => `Ao menos ${n}`, deA: (a, b) => `De ${a} a ${b}` };
  assert.equal(regraDoGrupo({ obrigatorio: false, min: 0, max: 3 }, regra), "Ate 3");
  assert.equal(regraDoGrupo({ obrigatorio: true, min: 0, max: 1 }, regra), "Escolha 1");
  assert.equal(regraDoGrupo({ obrigatorio: true, min: 2, max: 4 }, regra), "De 2 a 4");
  assert.equal(regraDoGrupo({ obrigatorio: true, min: 2, max: 0 }, regra), "Ao menos 2");
  assert.deepEqual(vaosHarmonicos(1, 3), [6]);
  assert.deepEqual(vaosHarmonicos(5, 3), [2, 2, 2, 3, 3]);
  assert.deepEqual(vaosHarmonicos(7, 3), [2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(vaosHarmonicos(3, 2), [2, 2, 2]);
  assert.deepEqual(vaosHarmonicos(4, 2), [3, 3, 3, 3]);
});

/*
 * O toque no celular (plano 2.2, rotearToque): a Abobrinha tocada no trilho
 * de sabores da pizza meio a meio e a opcao de um grupo de Metades; quem muda
 * o preco dela e a grade de Sabores, na lista desse grupo, com a linha do
 * sabor em foco, e nao o produto. A mesma Abobrinha num grupo comum
 * (Adicionais) abre o produto no bloco Complementos, com o grupo aberto.
 * Importado aqui dentro: se a rota quebrar, so este caso cai.
 */
test("toque no celular: a Abobrinha de um grupo de Metades vai a Sabores, na lista dela", async () => {
  const { rotearToque } = await import("../features/cardapio/casa/casa-rota.ts");
  const opcao = (id, name, priceCents) => ({ id, name, description: null, priceCents, isActive: true, sortOrder: 0, priceMultiplierBps: 10000 });
  const grupo = (id, name, builderRole, modifiers) => ({
    id,
    name,
    description: null,
    minSelected: builderRole === "HALVES" ? 1 : 0,
    maxSelected: 2,
    isRequired: builderRole === "HALVES",
    isActive: true,
    builderRole,
    pricingMode: builderRole === "HALVES" ? "MAX_OF_SELECTED" : "ADDITIVE",
    sortOrder: 0,
    modifiers,
  });
  const metades = grupo("g-metades", "Escolha as Duas Metades", "HALVES", [opcao("o-abobrinha", "Abobrinha", 6290), opcao("o-atum", "Atum II", 7290)]);
  const adicionais = grupo("g-adicionais", "Adicionais", "STANDARD", [opcao("o-abobrinha-extra", "Abobrinha", 600)]);
  const gruposPorId = new Map([
    [metades.id, metades],
    [adicionais.id, adicionais],
  ]);
  const vinculo = (g, sortOrder) => ({ id: `l-${g.id}`, productId: "pizza-grande", modifierGroupId: g.id, sortOrder, modifierGroup: g });
  const pizza = produto("pizza-grande", {
    name: "Pizza Tradicional Grande",
    priceCents: 0,
    builderKind: "HALF_AND_HALF",
    modifierGroups: [vinculo(metades, 0), vinculo(adicionais, 1)],
  });
  const vitrine = montar({ categorias: [categoria("c1")], gruposPorId, produtos: [pizza] });

  const sabor = rotearToque({ produto: "pizza-grande", parte: "opcao", grupo: "g-metades", opcao: "o-abobrinha" }, vitrine, gruposPorId);
  assert.equal(sabor.area, "sabores");
  assert.equal(sabor.lista, "g-metades");
  assert.equal(sabor.produto ?? null, null);
  assert.equal(sabor.pagina ?? null, null);
  assert.ok(typeof sabor.foco === "string" && sabor.foco.startsWith("sabores.") && sabor.foco.endsWith(":o-abobrinha"), `foco ${sabor.foco}`);

  const extra = rotearToque({ produto: "pizza-grande", parte: "opcao", grupo: "g-adicionais", opcao: "o-abobrinha-extra" }, vitrine, gruposPorId);
  assert.equal(extra.produto, "pizza-grande");
  assert.equal(extra.bloco, "complementos");
  assert.equal(extra.grupo, "g-adicionais");
  assert.notEqual(extra.area, "sabores");
});
