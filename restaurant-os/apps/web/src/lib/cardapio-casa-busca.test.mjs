import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { act, click, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A BUSCA DO TRILHO (pacote P9a; conceito 4.10, 3.1 e 9; plano 3, P9a
 * "Pronto quando").
 *
 * A conta, pura (casa/indice/busca.ts), com os modulos de verdade (a grade
 * de sabores, o `fold` do Novo pedido, os grupos da loja, os atalhos):
 *   - a palavra de pizzaria: mussarela e mucarela, calabreza e calabresa,
 *     catupiri e catupiry viram uma so; "calabrezza" continua outra (como no
 *     "O que acabou?");
 *   - antes de digitar, os 7 destinos e os 14 atalhos de EM OUTRAS TELAS;
 *   - "calabreza" acha Calabresa (sabor em 3 listas); "refri" acha os
 *     refrigerantes pelo nome de cada um; "borda" acha o grupo Bordas;
 *   - os sinonimos da conceito: "modificador", "adicional" e "opcao" levam a
 *     Complementos; "estacao" a Producao; "nota", "NCM" e "CFOP" aos codigos
 *     fiscais (antes da ficha tecnica, que so mora "em Custo e nota
 *     fiscal"); "esgotar" ao "O que acabou?" com o resto do termo; "foto" as
 *     fotos dos produtos;
 *   - o onde de cada linha (sem numero no zero) e o que a permissao tira
 *     (a ficha, os codigos fiscais, o preco e o nome por canal);
 *   - a ida de cada item: o destino dele, com o foco no campo certo;
 *   - a busca e pedaco sob demanda: as chaves de chegada moram em focos.ts
 *     (folha sem import) e ninguem novo importa busca.ts.
 * Montada de verdade (jsdom, React real, catalogo pt-BR real, casa falsa):
 *   - abre com o foco no campo; os atalhos com o endereco e o data-inv-fora;
 *   - Enter abre o primeiro resultado no destino dele (produto, sabor,
 *     opcao, categoria e praca), e e o mesmo que tocar no item;
 *   - o campo do produto com o produto aberto leva a parte e ao campo; sem
 *     produto, a busca pede o produto no lugar ("Escolha o produto. A ficha
 *     tecnica fica em Custo e nota fiscal.") e abre o escolhido na parte;
 *   - nada achado, as setas, o Esc que devolve o foco, o celular (o foco
 *     fica preso na camada) e as portas do inventario do destino "busca".
 * A casa de verdade em volta da busca (costura KE-casca) mora em
 * cardapio-casa-casca.test.mjs.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n): a frase
 * acentuada exata e montada por codigo (`pt`).
 */
registerTsxHooks();

const busca = await import("../features/cardapio/casa/indice/busca.ts");
const fora = await import("../features/cardapio/casa/casa-fora.ts");
const { INVENTARIO_CARDAPIO } = await import("../features/cardapio/casa/inventario-cardapio.ts");

/* ------------------------------ o catalogo ------------------------------- */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const ler = (raiz, caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
const plural = new Intl.PluralRules("pt-BR");
/** O t do app sobre o catalogo real: plural por `count` (regra do pt-BR) e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(catalogo, `${chave}_${plural.select(opcoes.count)}`) ?? ler(catalogo, `${chave}_other`);
  if (typeof texto !== "string") texto = ler(catalogo, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const traduzir = (texto) => t(texto.key, texto.params);
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = {
  "a~": 0xe3,
  "a'": 0xe1,
  "A'": 0xc1,
  "e'": 0xe9,
  "i'": 0xed,
  "I'": 0xcd,
  "o'": 0xf3,
  "o~": 0xf5,
  "u'": 0xfa,
  "c,": 0xe7,
  "a`": 0xe0,
  "<": 0x2039,
  ">": 0x203a,
  "<<": 0x201c,
  ">>": 0x201d,
  x: 0xd7,
  ".": 0xb7,
};
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + "]+", "g");
const exato = (elemento) => String(elemento?.textContent ?? "").replace(ESPACOS, " ").trim();

/* ------------------------------ a pizzaria ------------------------------- */

const mod = (id, name, extra = {}) => ({ id, name, description: null, priceCents: 1000, isActive: true, sortOrder: 0, ...extra });
const grupo = (id, name, sortOrder, opcoes, extra = {}) => ({
  id,
  name,
  description: null,
  builderRole: "STANDARD",
  minSelected: 0,
  maxSelected: 1,
  isRequired: false,
  isActive: true,
  sortOrder,
  modifiers: opcoes.map((opcao, indice) => ({ ...opcao, modifierGroupId: id, sortOrder: indice })),
  ...extra,
});
const liga = (...ids) => ids.map((id, indice) => ({ id: `l-${id}`, modifierGroupId: id, sortOrder: indice, modifierGroup: { id } }));
const prod = (id, name, extra = {}) => ({
  id,
  name,
  sku: null,
  type: "PREPARED",
  categoryId: null,
  kitchenStationId: "s1",
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  priceCents: 1000,
  modifierGroups: [],
  ...extra,
});

const GRUPOS = [
  grupo("gMetades", "Sabores tradicionais (grande)", 1, [mod("m1", "Calabresa", { description: "Calabresa fatiada e cebola" }), mod("m2", "Abobrinha"), mod("m3", pt("Mu[c,]arela"))], {
    builderRole: "HALVES",
  }),
  grupo("gPequena", "Sabores tradicionais (pequena)", 2, [mod("m4", "Calabresa"), mod("m5", "Abobrinha")]),
  grupo("gCalzone", "Sabores calzone", 3, [mod("m7", "Calabresa")]),
  grupo("gDoce", "Sabores doces", 4, [mod("m6", "Chocolate")], { builderRole: "HALVES" }),
  grupo("gBordas", "Bordas", 5, [mod("m8", "Borda de Catupiry"), mod("m9", "Borda de Cheddar"), mod("m10", "Sem borda")]),
  grupo("gBordas2", "Bordas da broto", 6, [mod("m11", "Borda de Catupiri")]),
  grupo("gRefri", "Quer adicionar refrigerante?", 7, [mod("m12", "Coca-Cola 2 L"), mod("m13", "Sem refrigerante")]),
  grupo("gTamanho", "Tamanho", 8, [mod("m14", "Broto"), mod("m15", "Grande")], { builderRole: "SIZE" }),
  grupo("gSolto", "Molhos", 9, [mod("m16", "Molho de alho")]),
];
const GRUPOS_POR_ID = new Map(GRUPOS.map((item) => [item.id, item]));

const CATEGORIAS = [
  { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true },
  { id: "c1", name: "Pizzas Tradicionais", sortOrder: 1, isActive: true },
  { id: "c3", name: "Doces", sortOrder: 3, isActive: true },
  { id: "c4", name: "Calzones", sortOrder: 4, isActive: false },
];
const PRACAS = [
  { id: "s2", name: "Bar", type: "BAR", sortOrder: 2, isActive: true },
  { id: "s1", name: "Cozinha", type: "KITCHEN", sortOrder: 1, isActive: true },
  { id: "s3", name: "Forno 2", type: "KITCHEN", sortOrder: 3, isActive: false },
];
const PRODUTOS = [
  prod("p3", "Coca-Cola 2 litros", { categoryId: "c2", kitchenStationId: "s2", sortOrder: 1 }),
  prod("p1", "Pizza Tradicional Grande", { categoryId: "c1", sortOrder: 1, modifierGroups: liga("gMetades", "gBordas", "gTamanho", "gRefri") }),
  prod("p9", "Pizza Tradicional Broto", { categoryId: "c1", sortOrder: 2, modifierGroups: liga("gPequena", "gBordas2") }),
  prod("p8", "Calzone", { categoryId: "c1", sortOrder: 3, sku: "CZ-01", modifierGroups: liga("gCalzone", "gBordas2") }),
  prod("p2", "Calzone de Calabresa", { categoryId: "c1", sortOrder: 4 }),
  prod("p10", "Pizza Doce Grande", { categoryId: "c1", sortOrder: 5, modifierGroups: liga("gDoce") }),
  prod("p4", "Kuat 2 litros", { categoryId: "c2", kitchenStationId: "s2", sortOrder: 2, isAvailable: false }),
  prod("p5", pt("Vedete Guaran[a'] 2 L"), { categoryId: "c2", kitchenStationId: "s2", sortOrder: 3 }),
  prod("p6", pt("[A']gua sem g[a']s"), { categoryId: "c2", kitchenStationId: "s2", sortOrder: 4, isActive: false, isAvailable: false }),
  prod("p7", "Brownie", { categoryId: null }),
];

/* Os 7 destinos com as chaves do registro (as mesmas que o registro da casa escreve). */
const AREAS = ["inicio", "produtos", "sabores", "complementos", "categorias", "producao", "canais"].map((id) => ({
  id,
  rotulo: `cardapio.casa.${id}.rotulo`,
  pergunta: `cardapio.casa.${id}.pergunta`,
}));

function fonte(extra = {}) {
  return {
    areas: AREAS,
    produtos: PRODUTOS,
    categorias: CATEGORIAS,
    pracas: PRACAS,
    gruposPorId: GRUPOS_POR_ID,
    naLoja: false,
    pode: { verEstoque: true, verConfig: true, editarConfig: true },
    ...extra,
  };
}
const INDICE = busca.montarIndice(fonte(), traduzir);
const achar = (termo, indice = INDICE) => busca.buscar(indice, termo);
const doGrupo = (resultado, grupo) => resultado.grupos.find((item) => item.grupo === grupo)?.itens ?? [];
const ids = (itens) => itens.map((item) => item.id);
const CONTEXTO = { produtoAberto: null, achados: [], nomeDaSerie: "com x", conexaoDoPreco: null, conexaoDoAtalho: null };

/* ------------------------------- a conta --------------------------------- */

test("a palavra de pizzaria: as grafias viram uma so, e calabrezza continua outra palavra", () => {
  assert.equal(busca.palavraDaBusca("Calabreza"), "calabresa");
  assert.equal(busca.palavraDaBusca("calabresa"), "calabresa");
  assert.equal(busca.palavraDaBusca(pt("Mu[c,]arela")), "mussarela");
  assert.equal(busca.palavraDaBusca("Mussarela"), "mussarela");
  assert.equal(busca.palavraDaBusca("Mozzarella"), "mussarela");
  assert.equal(busca.palavraDaBusca("Catupiri"), "catupiry");
  assert.equal(busca.palavraDaBusca("Portugueza"), busca.palavraDaBusca("Portuguesa"), "o z entre vogais e o s de sempre");
  assert.notEqual(busca.palavraDaBusca("calabrezza"), "calabresa", "calabrezza nao vira calabresa (o O que acabou? tambem nao acha)");
  assert.equal(busca.palavraDaBusca("pizza"), "pizza", "o zz da pizza fica");
  assert.equal(busca.textoDaBusca(pt("Coca-Cola 2 L")), "coca cola 2 l");
  assert.equal(busca.textoDaBusca(pt("Op[c,][o~]es")), "opcoes");
});

test("antes de digitar: os 7 destinos, na ordem do trilho, e os 14 atalhos de EM OUTRAS TELAS", () => {
  const vazio = achar("   ");
  assert.deepEqual(
    vazio.grupos.map((item) => item.grupo),
    ["partes", "fora"],
  );
  assert.deepEqual(ids(doGrupo(vazio, "partes")), AREAS.map((area) => `destino:${area.id}`));
  assert.deepEqual(
    ids(doGrupo(vazio, "fora")),
    fora.ATALHOS_DA_LISTA.map((atalho) => `fora:${atalho.id}`),
  );
  assert.equal(doGrupo(vazio, "fora").length, 14);
  assert.ok(vazio.primeiro === null, "antes de digitar, o Enter nao abre nada");
  assert.equal(vazio.total, 0);
});

test("calabreza acha Calabresa, o sabor em 3 listas, e o produto que tem Calabresa no nome", () => {
  const resultado = achar("calabreza");
  const sabores = doGrupo(resultado, "sabores");
  assert.equal(sabores[0]?.id, "sabor:calabresa");
  assert.deepEqual(sabores[0].nome, { nome: "Calabresa" });
  assert.deepEqual(sabores[0].onde, { key: "cardapio.casa.busca.onde.sabor", params: { count: 3 } });
  assert.equal(traduzir(sabores[0].onde), "sabor em 3 listas");
  assert.deepEqual(ids(doGrupo(resultado, "produtos")), ["produto:p2"]);
  /* A mesma busca escrita certo acha o mesmo. */
  assert.deepEqual(
    achar("calabresa").grupos.map((item) => ids(item.itens)),
    resultado.grupos.map((item) => ids(item.itens)),
  );
  /* calabrezza (dois z) nao e grafia de pizzaria: nada achado. */
  assert.equal(achar("calabrezza").total, 0);
});

test("mussarela acha a Mucarela; catupiri acha a Borda de Catupiry, uma opcao so em 2 grupos", () => {
  /* A linha do sabor e a da grade (a chave dela dobra so o acento: "mucarela"). */
  assert.deepEqual(ids(doGrupo(achar("mussarela"), "sabores")), ["sabor:mucarela"]);
  assert.deepEqual(ids(doGrupo(achar("Mozzarella"), "sabores")), ["sabor:mucarela"]);
  const borda = doGrupo(achar("catupiri"), "complementos");
  assert.deepEqual(ids(borda), ["opcao:borda de catupiry"]);
  assert.deepEqual(borda[0].onde, { key: "cardapio.casa.busca.onde.opcaoEmGrupos", params: { count: 2 } });
  assert.equal(traduzir(borda[0].onde), "op" + String.fromCharCode(0xe7, 0xe3) + "o em 2 grupos");
});

test("refri acha os refrigerantes pelo nome de cada um, e o grupo que oferece refrigerante", () => {
  const resultado = achar("refri");
  assert.deepEqual(ids(doGrupo(resultado, "produtos")), ["produto:p3", "produto:p4", "produto:p5"], "Coca-Cola, Kuat e Guarana, na ordem da loja");
  assert.ok(!ids(doGrupo(resultado, "produtos")).includes("produto:p1"), "a pizza nao e refrigerante");
  assert.ok(ids(doGrupo(resultado, "complementos")).includes("grupo:gRefri"));
  assert.deepEqual(ids(doGrupo(achar("refrigerantes"), "produtos")), ["produto:p3", "produto:p4", "produto:p5"], "o plural tambem");
});

test("borda acha o grupo Bordas primeiro; bordas (plural) tambem, e o nome igual vem antes", () => {
  const borda = doGrupo(achar("borda"), "complementos");
  assert.equal(borda[0]?.id, "grupo:gBordas", "o grupo Bordas e o primeiro dos complementos");
  assert.ok(ids(borda).includes("grupo:gBordas2"));
  assert.ok(ids(borda).includes("opcao:borda de catupiry"));
  const bordas = doGrupo(achar("bordas"), "complementos");
  assert.equal(bordas[0]?.id, "grupo:gBordas");
  assert.ok(ids(bordas).includes("opcao:borda de cheddar"), "o plural acha o singular");
  /* O nome igual, depois o que comeca com o termo, depois o que o contem. */
  assert.deepEqual(ids(doGrupo(achar("calzone"), "produtos")), ["produto:p8", "produto:p2"]);
});

test("os sinonimos da conceito levam ao lugar certo, que e o primeiro resultado", () => {
  for (const termo of ["modificador", "adicional", pt("op[c,][a~]o"), "Modificadores"]) {
    assert.equal(achar(termo).primeiro?.id, "destino:complementos", termo);
  }
  assert.equal(achar(pt("esta[c,][a~]o")).primeiro?.id, "destino:producao");
  for (const termo of ["nota", "NCM", "cfop"]) assert.equal(achar(termo).primeiro?.id, "campo:codigos", termo);
  assert.equal(achar("esgotar").primeiro?.id, "lugar:acabou");
  assert.deepEqual(achar("esgotar").primeiro.alvo, { tipo: "acabou", termo: null });
  assert.deepEqual(achar("Esgotar calabresa").primeiro.alvo, { tipo: "acabou", termo: "calabresa" }, "o resto do termo vira a busca do O que acabou?");
  assert.equal(achar("foto").primeiro?.id, "lugar:fotos");
  assert.equal(achar("fotos").primeiro?.id, "lugar:fotos");
  /* O codigo do produto (SKU) acha o produto. */
  assert.equal(achar("cz-01").primeiro?.id, "produto:p8");
});

test("o onde de cada linha: pausado, fora, sem categoria; zero sem numero; desligada e estado, nao conta", () => {
  const itens = new Map(INDICE.entradas.map((entrada) => [entrada.item.id, entrada.item]));
  const onde = (id) => traduzir(itens.get(id).onde);
  assert.deepEqual(itens.get("produto:p3").onde, { nome: "Bebidas" });
  assert.equal(onde("produto:p4"), pt("pausado [.] Bebidas"));
  assert.equal(onde("produto:p6"), pt("fora do card[a']pio"));
  assert.equal(onde("produto:p7"), "sem categoria");
  assert.equal(onde("categoria:c2"), "categoria com 3 produtos", "o fora do cardapio nao conta");
  assert.equal(onde("categoria:c3"), "categoria sem produtos", "zero sem numero (nunca '0 produto')");
  assert.equal(onde("categoria:c4"), "categoria desligada");
  assert.equal(onde("praca:s2"), pt("pra[c,]a com 3 produtos"));
  assert.equal(onde("praca:s3"), pt("pra[c,]a desligada"));
  assert.equal(onde("grupo:gBordas"), "grupo em 1 produto");
  assert.equal(onde("grupo:gBordas2"), "grupo em 2 produtos");
  assert.equal(onde("campo:ficha"), pt("em cada produto [>] Custo e nota fiscal"));
});

test("a permissao tira o que a pessoa nao ve: a ficha tecnica sem estoque, os codigos fiscais sem configuracoes, o preco e o nome por canal sem settings.manage", () => {
  const semEstoque = busca.montarIndice(fonte({ pode: { verEstoque: false, verConfig: true, editarConfig: true } }), traduzir);
  assert.ok(!ids(doGrupo(achar("ficha", semEstoque), "noProduto")).includes("campo:ficha"));
  const semConfig = busca.montarIndice(fonte({ pode: { verEstoque: true, verConfig: false, editarConfig: true } }), traduzir);
  assert.ok(!ids(doGrupo(achar("nota", semConfig), "noProduto")).includes("campo:codigos"));
  assert.ok(ids(doGrupo(achar("nota", semConfig), "fora")).includes("fora:notaFiscal"), "a nota fiscal da categoria continua em EM OUTRAS TELAS");
  /* Sem settings.manage a parte Canais do produto so mostra a nota (BlocoCanaisDoProduto) e as conexoes nem
     sao lidas: os dois campos de canal saem, e o Enter de "preco" nao leva a esse beco. */
  const semCanais = busca.montarIndice(fonte({ pode: { verEstoque: true, verConfig: true, editarConfig: false } }), traduzir);
  const noProduto = (termo, indice) => ids(doGrupo(achar(termo, indice), "noProduto"));
  assert.deepEqual(noProduto("ifood", INDICE), ["campo:precoIfood", "campo:nomeCanais"], "com a permissao, os dois campos de canal");
  assert.deepEqual(noProduto("ifood", semCanais), [], "sem settings.manage, nenhum");
  assert.equal(achar("preco").primeiro?.id, "campo:precoIfood");
  assert.equal(achar("preco", semCanais).primeiro?.id, "campo:precoAntes", "o preco de antes fica (mora em Nome e preco)");
  assert.ok(ids(doGrupo(achar("ifood", semCanais), "fora")).includes("fora:vinculoIfood"), "os atalhos do iFood continuam em EM OUTRAS TELAS");
});

test("a lente numa loja: so os grupos que os produtos dela usam; em todas, os da filial", () => {
  const bebidas = PRODUTOS.filter((produto) => produto.categoryId === "c2");
  const naLoja = busca.montarIndice(fonte({ produtos: bebidas, naLoja: true }), traduzir);
  assert.equal(doGrupo(achar("calabresa", naLoja), "sabores").length, 0, "nenhuma lista de sabores e usada pelas bebidas");
  assert.equal(achar("molho", naLoja).total, 0, "o grupo solto nao e da loja");
  assert.ok(ids(doGrupo(achar("molho"), "complementos")).includes("grupo:gSolto"), "em todas as marcas, o grupo da filial aparece");
});

test("a ida de cada item: o destino dele, com o foco no campo certo", () => {
  const ida = (alvo, contexto = {}) => busca.idaDaBusca(alvo, { ...CONTEXTO, ...contexto });
  assert.deepEqual(ida({ tipo: "destino", area: "producao" }), {
    tipo: "ir",
    destino: { area: "producao", pagina: null, produto: null, bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
  });
  assert.deepEqual(ida({ tipo: "sabor", lista: "gMetades", opcao: "m2" }), { tipo: "ir", destino: { area: "sabores", lista: "gMetades" }, chegada: { foco: "sabores.preco:m2" } });
  assert.deepEqual(ida({ tipo: "opcao", grupo: "gBordas", opcao: "m9" }), { tipo: "ir", destino: { area: "complementos", grupo: "gBordas" }, chegada: { foco: "complementos.opcao:m9" } });
  assert.deepEqual(ida({ tipo: "grupo", grupo: "gBordas" }), { tipo: "ir", destino: { area: "complementos", grupo: "gBordas" }, chegada: { foco: "complementos.grupoNome:gBordas" } });
  assert.deepEqual(ida({ tipo: "categoria", categoria: "c2" }), { tipo: "ir", destino: { area: "categorias", categoria: "c2" }, chegada: { foco: "categorias.nome:c2" } });
  assert.deepEqual(ida({ tipo: "praca", praca: "s2" }), { tipo: "ir", destino: { area: "producao" }, chegada: { foco: "producao.nome:s2" } });
  assert.deepEqual(ida({ tipo: "acabou", termo: "calabresa" }), { tipo: "ir", destino: { area: "inicio" }, chegada: { foco: "inicio.acabou", termo: "calabresa" } });
  assert.deepEqual(ida({ tipo: "fotos" }), { tipo: "ir", destino: { area: "produtos" }, chegada: { foco: "produtos.fotos" } });
  /* O produto: a serie do "Proximo" pelos achados, so com mais de um. */
  assert.deepEqual(ida({ tipo: "produto", produto: "p3" }, { achados: ["p3", "p4"], nomeDaSerie: "com refri" }), {
    tipo: "produto",
    produto: "p3",
    serie: { ids: ["p3", "p4"], tipo: "busca", nome: "com refri" },
  });
  assert.deepEqual(ida({ tipo: "produto", produto: "p4" }, { achados: ["p4"] }), { tipo: "produto", produto: "p4", serie: null });
  /* O campo do produto: com o produto aberto, a parte e o campo; sem produto, a busca pede o produto. */
  assert.deepEqual(ida({ tipo: "campo", campo: "custo" }, { produtoAberto: "p8" }), { tipo: "campo", bloco: "custo", foco: "custo.custo:p8" });
  assert.deepEqual(ida({ tipo: "campo", campo: "ficha" }, { produtoAberto: "p8" }), { tipo: "campo", bloco: "custo", foco: null });
  assert.deepEqual(ida({ tipo: "campo", campo: "galeria" }, { produtoAberto: "p8" }), { tipo: "campo", bloco: null, foco: "produto.foto:p8" });
  assert.deepEqual(ida({ tipo: "campo", campo: "precoIfood" }, { produtoAberto: "p8", conexaoDoPreco: "ifood-cas" }), {
    tipo: "campo",
    bloco: "canais",
    foco: "canais.preco:ifood-cas:p8",
  });
  assert.deepEqual(ida({ tipo: "campo", campo: "tempo" }), { tipo: "escolher", campo: "tempo" });
  /* O atalho: o endereco de casa-fora.ts; o de Integracoes chega a aba da conexao quando ela e uma so. */
  assert.deepEqual(ida({ tipo: "fora", atalho: "horario" }), { tipo: "fora", href: "/app/settings/storefront" });
  assert.deepEqual(ida({ tipo: "fora", atalho: "divergencias" }, { conexaoDoAtalho: "ifood-cas" }), { tipo: "fora", href: "/app/integrations/ifood-cas/activity" });
  assert.deepEqual(ida({ tipo: "fora", atalho: "divergencias" }), { tipo: "fora", href: "/app/integrations" });
});

test("a conexao dos atalhos: a unica do iFood da loja da lente; com duas, a secao (sem adivinhar)", () => {
  const conexoes = [
    { publicId: "ifood-cas", provedor: "ifood", loja: null },
    { publicId: "ifood-dom", provedor: "ifood", loja: "b-dom" },
    { publicId: "99-cas", provedor: "99food", loja: null },
  ];
  assert.equal(busca.conexaoDoAtalho(conexoes, { id: "b-dom", todas: false }, true), "ifood-dom");
  assert.equal(busca.conexaoDoAtalho(conexoes, { id: "none", todas: false }, true), "ifood-cas", "a loja principal e a conexao sem marca");
  assert.equal(busca.conexaoDoAtalho(conexoes, { id: null, todas: true }, true), null, "em todas as marcas ha duas: a secao");
  assert.equal(busca.conexaoDoPreco(conexoes, { id: null, todas: true }, true), "ifood-cas", "o campo do preco fica com a primeira");
  assert.equal(busca.conexaoDoAtalho([], { id: null, todas: false }, false), null);
});

test("escolher o produto: todos na ordem da loja antes de digitar; os achados digitando", () => {
  const todos = busca.produtosParaEscolher(INDICE, "");
  assert.deepEqual(todos.grupos.map((item) => item.grupo), ["produtos"]);
  assert.equal(doGrupo(todos, "produtos")[0]?.id, "produto:p1", "a primeira categoria, o primeiro da vitrine");
  assert.ok(todos.primeiro === null);
  const calz = busca.produtosParaEscolher(INDICE, "calz");
  assert.deepEqual(ids(doGrupo(calz, "produtos")), ["produto:p8", "produto:p2"]);
  assert.equal(calz.primeiro?.id, "produto:p8");
});

test("os textos exatos da conceito no catalogo pt-BR", () => {
  const ramo = ler(catalogo, "cardapio.casa.busca");
  assert.equal(ramo.campo.ficha.rotulo, pt("Ficha t[e']cnica"));
  assert.equal(ramo.campo.codigos.rotulo, pt("C[o']digos fiscais (NCM, CFOP, CSOSN)"));
  assert.equal(ramo.ondeNoProduto.custo, pt("em cada produto [>] Custo e nota fiscal"));
  assert.deepEqual(
    ["nome", "preparo", "canais", "foto"].map((parte) => ramo.ondeNoProduto[parte]),
    [pt("em cada produto [>] Nome e pre[c,]o"), pt("em cada produto [>] Preparo"), pt("em cada produto [>] Canais"), pt("em cada produto [>] Foto")],
  );
  assert.equal(ramo.campo.ficha.escolha, pt("Escolha o produto. A ficha t[e']cnica fica em Custo e nota fiscal."));
  assert.deepEqual(
    ["custo", "codigo", "precoIfood", "nomeCanais", "tempo", "praca", "tipo", "etiquetas", "precoAntes", "galeria"].map((id) => ramo.campo[id].rotulo),
    [
      "Custo e margem",
      pt("C[o']digo (SKU)"),
      pt("Pre[c,]o s[o'] no iFood"),
      "Nome no iFood e na 99Food",
      "Tempo de preparo",
      "Quem prepara",
      pt("Tipo (Simples, Combo, Servi[c,]o)"),
      "Etiquetas",
      pt("Pre[c,]o de antes"),
      pt("Galeria e v[i']deo"),
    ],
  );
  assert.equal(ler(catalogo, "cardapio.casa.buscarNoCardapio"), pt("Buscar no card[a']pio"));
  assert.equal(ler(catalogo, "cardapio.casa.buscaMarcador"), pt("Produto, sabor, op[c,][a~]o, categoria, pra[c,]a ou campo"));
  assert.equal(t("cardapio.casa.buscaVazia", { termo: "x" }), pt("Nada com [<<]x[>>] no card[a']pio."));
  assert.equal(ramo.lugar.acabou.rotulo, "O que acabou?");
});

/*
 * A busca so baixa no "/" ou no botao (plano 1.6): importar busca.ts de outro
 * pedaco sob demanda poe a busca inteira (indice, sinonimos, grafias) num
 * pedaco comum que baixa com ele. As chaves de chegada que outras partes leem
 * moram em focos.ts, folha sem import, e a busca nao as reexporta. REGISTRO:
 * quem ainda importa busca.ts fora do BuscaDoCardapio (vazio desde que o palco
 * de Produtos passou a ler FOCO_DAS_FOTOS de ../../indice/focos). Outro
 * arquivo que passe a importar a busca reprova.
 */
const QUEM_AINDA_IMPORTA_A_BUSCA = [];

test("a busca e pedaco sob demanda: fora do BuscaDoCardapio ninguem novo importa busca.ts; as chaves de chegada moram numa folha sem import", async (t2) => {
  const focos = await import("../features/cardapio/casa/indice/focos.ts");
  assert.deepEqual([focos.FOCO_DO_ACABOU, focos.FOCO_DAS_FOTOS], ["inicio.acabou", "produtos.fotos"]);
  assert.ok(!("FOCO_DO_ACABOU" in busca) && !("FOCO_DAS_FOTOS" in busca), "a busca nao reexporta as chaves (quem as le importa de focos.ts)");
  const raiz = fileURLToPath(new URL("../features/cardapio/", import.meta.url));
  const lerCodigo = (arquivo) =>
    readFileSync(arquivo, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  const especificadores = (codigo) => [...codigo.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]+)\1/g)].map((m) => m[2]);
  /* So o import de valor poe o modulo no pedaco: o `import type` some no build. */
  const deValor = (codigo) => codigo.replace(/\b(?:import|export)\s+type\b[^;]*;/g, " ");
  const arquivosEm = (pasta) =>
    readdirSync(pasta).flatMap((nome) => {
      const caminho = join(pasta, nome);
      if (statSync(caminho).isDirectory()) return arquivosEm(caminho);
      return /\.tsx?$/.test(nome) ? [caminho] : [];
    });
  assert.deepEqual(especificadores(lerCodigo(join(raiz, "casa/indice/focos.ts"))), [], "a folha das chaves nao importa nada");
  const daBusca = join(raiz, "casa/indice/busca");
  const puxaABusca = (arquivo) =>
    especificadores(deValor(lerCodigo(arquivo))).some((de) => de.startsWith(".") && resolve(dirname(arquivo), de).replace(/\.tsx?$/, "") === daBusca);
  const quemImporta = arquivosEm(raiz)
    .filter((arquivo) => !arquivo.endsWith("BuscaDoCardapio.tsx") && arquivo !== `${daBusca}.ts`)
    .filter(puxaABusca)
    .map((arquivo) => relative(raiz, arquivo).split(sep).join("/"));
  /* Caso de prova: o import de valor da busca e pego; o de tipo, nao. */
  assert.deepEqual(
    especificadores(deValor('import type { ItemDaBusca } from "../../indice/busca";\nimport { FOCO_DAS_FOTOS } from "../../indice/busca";')),
    ["../../indice/busca"],
  );
  assert.ok(arquivosEm(raiz).length > 100, "a varredura achou o codigo do Cardapio");
  assert.deepEqual(
    quemImporta.filter((arquivo) => !QUEM_AINDA_IMPORTA_A_BUSCA.includes(arquivo)),
    [],
    "importe as chaves de chegada de indice/focos, nunca da busca",
  );
  for (const velho of QUEM_AINDA_IMPORTA_A_BUSCA.filter((arquivo) => !quemImporta.includes(arquivo))) {
    t2.diagnostic(`${velho} ja nao importa a busca: pode sair do registro`);
  }
});

/* ------------------------------ montada --------------------------------- */

let casa;
function novaCasa({ lugar = {}, pode = {}, conexoes = [], largura = "larga", lente = null } = {}) {
  const nova = {
    chamadas: { ir: [], abrirProduto: [], focar: [], fechar: 0 },
    data: {
      lens: { enabled: lente !== null, activeBrandId: lente },
      products: PRODUTOS,
      categories: CATEGORIAS,
      stations: PRACAS,
      groupsById: GRUPOS_POR_ID,
      hasData: true,
    },
    pode: { ver: true, editar: true, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true, ...pode },
    lugar: { area: "produtos", pagina: null, produto: null, bloco: null, ...lugar },
    conexoes,
    lojaDaLente: { id: lente, nome: "Caserita", todas: false, cor: null },
    largura,
    ir: (destino, opcoes) => nova.chamadas.ir.push(JSON.stringify([destino, opcoes ?? null])),
    abrirProduto: (id, opcoes) => nova.chamadas.abrirProduto.push(JSON.stringify([id, opcoes ?? null])),
    campos: { focar: (chave) => nova.chamadas.focar.push(chave), lerRascunho: () => undefined, guardarRascunho: () => undefined },
    busca: {
      aberta: true,
      abrir: () => undefined,
      fechar: () => {
        nova.chamadas.fechar += 1;
      },
    },
  };
  return nova;
}

const contextoFalso = { useCasa: () => casa, useCasaSeHouver: () => casa, useSegundaOnda: () => false, CasaProvedor: ({ children }) => children };
const BuscaDoCardapio = loadComponent("features/cardapio/casa/indice/BuscaDoCardapio.tsx", {
  "../casa-contexto": contextoFalso,
  "react-i18next": i18nFalso,
}).default;

/* O jsdom nao tem matchMedia: sem movimento e sem ponteiro fino. */
window.matchMedia = (consulta) => ({ matches: false, media: consulta, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });

async function montar(t2, opcoes = {}) {
  casa = novaCasa(opcoes);
  const montagem = await mount(BuscaDoCardapio, opcoes.props ?? {});
  t2.after(() => montagem.unmount());
  return montagem;
}
const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);
const campoDa = (tela) => um(".cdk-index__search input", tela.element);
async function tecla(alvo, key, extra = {}) {
  await act(async () => {
    alvo.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  });
  await flush();
}
async function buscarNaTela(tela, termo) {
  await input(campoDa(tela), termo);
}
const olhos = (tela) => tudo(".cda-bus-olho", tela.element).map(exato);

test("abre com o foco no campo; antes de digitar, os 7 destinos e os 14 atalhos, cada um com o endereco e o data-inv-fora", async (t2) => {
  const tela = await montar(t2);
  const campo = campoDa(tela);
  assert.ok(document.activeElement === campo, "o foco entra no campo da busca");
  assert.equal(campo.getAttribute("data-inv"), "G3", "o campo e a porta do Buscar categoria (G3)");
  assert.equal(campo.getAttribute("placeholder"), pt("Produto, sabor, op[c,][a~]o, categoria, pra[c,]a ou campo"));
  assert.equal(exato(um(".cdk-index__head h2", tela.element)), pt("Buscar no card[a']pio"));
  assert.deepEqual(olhos(tela), [pt("Partes do card[a']pio"), "Em outras telas"]);
  const destinos = tudo(".cda-bus-grupo", tela.element)[0];
  assert.equal(tudo("button.cda-bus-item", destinos).length, 7);
  const atalhos = tudo("a.cda-bus-item", tela.element);
  assert.equal(atalhos.length, 14);
  assert.deepEqual(
    atalhos.map((a) => a.getAttribute("data-inv-fora").split(" ")[0]),
    fora.ATALHOS_DA_LISTA.map((atalho) => atalho.id),
    "cada atalho leva o id dele primeiro no data-inv-fora, na ordem da conceito",
  );
  assert.deepEqual(
    atalhos.map((a) => a.getAttribute("href")),
    fora.ATALHOS_DA_LISTA.map((atalho) => fora.enderecoDoAtalho(atalho)),
  );
  assert.ok(atalhos.every((a) => a.querySelector("svg")), "com a seta de outra tela");
  assert.equal(exato(um(".cda-bus-nome", atalhos[0])), pt("Hor[a']rio, pausa da loja, pedido m[i']nimo e frete"));
  assert.equal(exato(um(".cda-bus-onde", atalhos[0])), pt("Configura[c,][o~]es [>] Loja p[u']blica [>] Pedidos e entrega"));
  assert.ok(!um(".cda-bus-item--primeiro", tela.element), "antes de digitar, nenhum resultado e o do Enter");
  assert.ok(
    tudo(".cda-bus-grupo", tela.element).every((grupo) => grupo.getAttribute("data-simetria") === "propria"),
    "cada grupo tem a altura dos itens dele (a regua de simetria nao compara grupos)",
  );
});

test("as portas do destino busca: cada item de onda fora do inventario tem o atalho a vista", async (t2) => {
  const tela = await montar(t2);
  const escritos = new Set(tudo("[data-inv-fora]", tela.element).flatMap((no) => no.getAttribute("data-inv-fora").split(/\s+/)));
  const doDestino = INVENTARIO_CARDAPIO.filter((item) => item.destino === "busca");
  const faltam = doDestino.filter((item) => (item.onda === "fora" ? !escritos.has(item.id) : !um(`[data-inv~="${item.id}"]`, tela.element))).map((item) => item.id);
  assert.deepEqual(faltam, []);
  assert.ok(doDestino.length >= 12);
});

for (const [caso, termo, esperado] of [
  ["produto", "kuat", { abrirProduto: [JSON.stringify(["p4", null])] }],
  ["sabor", "abobrinha", { ir: [JSON.stringify([{ area: "sabores", lista: "gMetades" }, { chegada: { foco: "sabores.preco:m2" } }])] }],
  ["opcao", "cheddar", { ir: [JSON.stringify([{ area: "complementos", grupo: "gBordas" }, { chegada: { foco: "complementos.opcao:m9" } }])] }],
  ["categoria", "bebidas", { ir: [JSON.stringify([{ area: "categorias", categoria: "c2" }, { chegada: { foco: "categorias.nome:c2" } }])] }],
  ["praca", "bar", { ir: [JSON.stringify([{ area: "producao" }, { chegada: { foco: "producao.nome:s2" } }])] }],
]) {
  test(`Enter abre o primeiro resultado no destino dele, com o foco certo: ${caso}`, async (t2) => {
    const tela = await montar(t2);
    await buscarNaTela(tela, termo);
    const primeiro = um(".cda-bus-item--primeiro", tela.element);
    assert.ok(primeiro, "o primeiro resultado tem o anel neutro");
    assert.ok(tudo(".cda-bus-item--primeiro", tela.element).length === 1);
    await tecla(campoDa(tela), "Enter");
    assert.deepEqual(casa.chamadas.ir, esperado.ir ?? []);
    assert.deepEqual(casa.chamadas.abrirProduto, esperado.abrirProduto ?? []);
    assert.equal(casa.chamadas.fechar, 1, "a busca fecha ao ir");
  });
}

test("tocar no item e o mesmo que o Enter; o produto achado leva a serie do Proximo", async (t2) => {
  const tela = await montar(t2);
  await buscarNaTela(tela, "refri");
  const coca = tudo("button.cda-bus-item", tela.element).find((botao) => exato(um(".cda-bus-nome", botao)) === "Coca-Cola 2 litros");
  await click(coca);
  assert.deepEqual(casa.chamadas.abrirProduto, [
    JSON.stringify(["p3", { serie: { ids: ["p3", "p4", "p5"], tipo: "busca", nome: pt("com [<<]refri[>>]") } }]),
  ]);
  assert.equal(casa.chamadas.fechar, 1);
});

test("Enter sem nada escrito nao abre nada", async (t2) => {
  const tela = await montar(t2);
  await tecla(campoDa(tela), "Enter");
  assert.deepEqual([casa.chamadas.ir.length, casa.chamadas.abrirProduto.length, casa.chamadas.fechar], [0, 0, 0]);
});

test("com o produto aberto, o campo do produto leva a parte e ao campo dele", async (t2) => {
  const tela = await montar(t2, { lugar: { area: "produtos", pagina: "produto", produto: "p8" } });
  await buscarNaTela(tela, "custo");
  assert.equal(exato(um(".cda-bus-item--primeiro .cda-bus-nome", tela.element)), "Custo e margem");
  await tecla(campoDa(tela), "Enter");
  assert.deepEqual(casa.chamadas.ir, [JSON.stringify([{ bloco: "custo" }, null])]);
  assert.deepEqual(casa.chamadas.focar, ["custo.custo:p8"]);
  assert.equal(casa.chamadas.fechar, 1);
});

test("sem produto aberto, a busca pede o produto no lugar e abre o escolhido na parte certa", async (t2) => {
  const tela = await montar(t2);
  await buscarNaTela(tela, "ficha");
  await tecla(campoDa(tela), "Enter");
  const frase = um(".cda-bus-escolha__frase", tela.element);
  assert.equal(exato(frase), pt("Escolha o produto. A ficha t[e']cnica fica em Custo e nota fiscal."));
  const campo = campoDa(tela);
  assert.equal(campo.value, "", "o campo fica limpo para o nome do produto");
  assert.ok(document.activeElement === campo, "com o foco no campo");
  assert.equal(campo.getAttribute("aria-describedby"), frase.id, "o campo e descrito pela frase");
  assert.equal(exato(um('[role="status"]', tela.element)), exato(frase), "o leitor de tela ouve a frase quando ela chega");
  assert.deepEqual(olhos(tela), ["Produtos"], "a lista mostra so os produtos");
  assert.equal(tudo("button.cda-bus-item", tela.element).length, PRODUTOS.length);
  assert.equal(casa.chamadas.fechar, 0, "pedir o produto nao fecha a busca");

  await buscarNaTela(tela, "calz");
  await tecla(campoDa(tela), "Enter");
  assert.deepEqual(casa.chamadas.abrirProduto, [JSON.stringify(["p8", { bloco: "custo" }])]);
  assert.deepEqual(casa.chamadas.focar, [], "a ficha nao tem um campo so: a pagina rola ate a parte");
  assert.equal(casa.chamadas.fechar, 1);
});

test("escolher o produto para o custo abre na parte e da o foco ao campo; Voltar a busca desiste", async (t2) => {
  const tela = await montar(t2);
  await buscarNaTela(tela, "margem");
  await tecla(campoDa(tela), "Enter");
  assert.equal(exato(um(".cda-bus-escolha__frase", tela.element)), "Escolha o produto. O custo e a margem ficam em Custo e nota fiscal.");
  const voltar = tudo(".cda-bus-escolha button", tela.element)[0];
  assert.equal(exato(voltar), pt("[<] Voltar [a`] busca"));
  await click(voltar);
  assert.ok(!um(".cda-bus-escolha", tela.element), "volta a busca de tudo");
  assert.deepEqual(olhos(tela), [pt("Partes do card[a']pio"), "Em outras telas"]);

  await buscarNaTela(tela, "margem");
  await tecla(campoDa(tela), "Enter");
  await buscarNaTela(tela, "kuat");
  await click(um(".cda-bus-item--primeiro", tela.element));
  assert.deepEqual(casa.chamadas.abrirProduto, [JSON.stringify(["p4", { bloco: "custo" }])]);
  assert.deepEqual(casa.chamadas.focar, ["custo.custo:p4"]);
});

test("nada achado: a frase da conceito, no lugar dos grupos, e o leitor de tela ouve a mesma", async (t2) => {
  const tela = await montar(t2);
  await buscarNaTela(tela, "xyzzy");
  assert.equal(tudo(".cda-bus-grupo", tela.element).length, 0);
  const frase = pt("Nada com [<<]xyzzy[>>] no card[a']pio.");
  assert.equal(exato(um(".cda-bus-vazio", tela.element)), frase);
  assert.equal(exato(um('[role="status"]', tela.element)), frase);
  await buscarNaTela(tela, "kuat");
  assert.equal(exato(um('[role="status"]', tela.element)), "1 resultado");
});

test("as setas andam pelos itens e voltam ao campo; o / volta ao campo", async (t2) => {
  const tela = await montar(t2);
  await buscarNaTela(tela, "refri");
  const itens = tudo(".cda-bus-item", tela.element);
  await tecla(campoDa(tela), "ArrowDown");
  assert.ok(document.activeElement === itens[0], "a seta para baixo leva ao primeiro item");
  await tecla(itens[0], "ArrowDown");
  assert.ok(document.activeElement === itens[1]);
  await tecla(itens[1], "ArrowUp");
  await tecla(itens[0], "ArrowUp");
  assert.ok(document.activeElement === campoDa(tela), "acima do primeiro, o campo");
  itens[2].focus();
  await tecla(itens[2], "/");
  assert.ok(document.activeElement === campoDa(tela), "o / leva ao campo");
});

test("Esc fecha a busca e devolve o foco a quem abriu", async (t2) => {
  const botao = document.createElement("button");
  botao.type = "button";
  document.body.append(botao);
  t2.after(() => botao.remove());
  botao.focus();
  const tela = await montar(t2);
  assert.ok(document.activeElement === campoDa(tela));
  await tecla(campoDa(tela), "Escape");
  assert.equal(casa.chamadas.fechar, 1);
  assert.ok(document.activeElement === botao, "o foco volta a quem abriu");
  await click(tudo(".cdk-index__head button", tela.element)[0]);
  assert.equal(casa.chamadas.fechar, 2, "Fechar tambem fecha");
});

test("aberta pelo / com o foco solto na pagina, o Esc devolve o foco ao botao do trilho", async (t2) => {
  const trilho = document.createElement("button");
  trilho.type = "button";
  trilho.setAttribute("data-barra", "trilho");
  document.body.append(trilho);
  t2.after(() => trilho.remove());
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  assert.ok(document.activeElement === document.body);
  const tela = await montar(t2);
  await tecla(campoDa(tela), "Escape");
  assert.ok(document.activeElement === trilho, "o foco vai ao Buscar no cardapio do trilho");
});

test("no celular a camada cobre a tela: aria-modal e o Tab da a volta dentro dela", async (t2) => {
  const tela = await montar(t2, { largura: "celular" });
  const camada = um(".cdk-index", tela.element);
  assert.equal(camada.getAttribute("aria-modal"), "true");
  const focaveis = tudo("input, button, a[href]", camada);
  focaveis[focaveis.length - 1].focus();
  await tecla(focaveis[focaveis.length - 1], "Tab");
  assert.ok(document.activeElement === focaveis[0], "do ultimo, o Tab volta ao primeiro");
  await tecla(focaveis[0], "Tab", { shiftKey: true });
  assert.ok(document.activeElement === focaveis[focaveis.length - 1], "do primeiro, o Shift+Tab vai ao ultimo");
});

test("no computador a busca nao prende o foco (cobre so o palco)", async (t2) => {
  const tela = await montar(t2);
  assert.equal(um(".cdk-index", tela.element).getAttribute("aria-modal"), "false");
});

/* So o endereco: se a aba abre de fato (o manifesto do iFood, o modo de gestao) e o teste de rota que diz
   (cardapio-casa-fora.test.mjs). */
test("os atalhos de Integracoes levam o endereco da aba da conexao quando a loja da lente tem uma so", async (t2) => {
  const tela = await montar(t2, { conexoes: [{ publicId: "ifood-dom", provedor: "ifood", loja: "b-dom" }], lente: "b-dom" });
  const divergencias = tudo("a.cda-bus-item", tela.element).find((a) => a.getAttribute("data-inv-fora").startsWith("divergencias"));
  assert.equal(divergencias.getAttribute("href"), "/app/integrations/ifood-dom/activity");
  assert.equal(divergencias.getAttribute("data-inv-fora"), "divergencias 11.divergencias V7.divergencias");
});

test("o termo de quem abre a busca vem escrito", async (t2) => {
  const tela = await montar(t2, { props: { termoInicial: "kuat" } });
  assert.equal(campoDa(tela).value, "kuat");
  assert.equal(exato(um(".cda-bus-item--primeiro .cda-bus-nome", tela.element)), "Kuat 2 litros");
});
