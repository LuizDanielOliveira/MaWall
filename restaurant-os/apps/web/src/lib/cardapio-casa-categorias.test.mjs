import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * CATEGORIAS E A ORDEM DOS PRODUTOS (pacote P6; conceito 4.6, 8.1 secao 7 e
 * 11 cena 5; plano 3, P6 "Pronto quando").
 *
 * As contas, puras (areas/categorias/ordem.ts), com os modulos de verdade:
 *   - a ordem da loja; subir e descer sao a conta de `orderPatches`; "Por no
 *     topo" e a mesma conta repetida (so quem muda vai, cada um com o numero
 *     de antes), tambem com categoria escondida pela loja no meio;
 *   - a posicao real dos produtos ("1o") so para quem aparece no link: o
 *     escondido nao empurra o seguinte; o rascunho que deixa de descrever a
 *     secao volta a ordem do servidor;
 *   - onde a categoria nova nasce, "Sem marca" e "Copia da Caserita";
 *   - a entrada do Desfazer e a DESTE pedido: a mais antiga depois dele, do
 *     mesmo campo (ou, no lote, da mesma acao), nunca a de outra gravacao
 *     (a ordem depois do desligar, o texto depois do nome, a pausa depois de
 *     mandar para o Bar);
 * as frases exatas da conceito no catalogo pt-BR de verdade (e as mesmas
 * chaves no en-US), e, montado de verdade (jsdom, React real, casa falsa):
 *   - desligar a categoria pergunta no lugar com a verdade do iFood, o foco
 *     em "Manter ligada"; "Manter" nao grava; "Sim, desligar" grava pela acao
 *     da casa e o resultado diz o que o servidor aceitou; subir a categoria
 *     depois tira a frase (o Desfazer dela nunca desfaz a ordem); a recusa
 *     fica na linha com "Tentar de novo", e a casa sabe tentar pela chave da
 *     falha ("catalogo:category:ID:active");
 *   - "Por no topo" com falha parcial: a recusa e a da casa (category:ID:lote),
 *     na linha de quem falhou, tambem depois de remontar; "Tentar de novo"
 *     reenvia so o item recusado, com o numero pedido;
 *   - "Em quais marcas": a chave de ligar com o nome da loja; com a lente
 *     numa loja, desligar essa loja tira a linha da lista e a frase (com o
 *     Desfazer) ou a recusa (com "Tentar de novo" e a chave da falha) ficam
 *     no topo, que nao desmonta;
 *   - sem permissao de editar, a linha aberta leva a "Ver a ordem dos
 *     produtos";
 *   - a Ordem dos produtos: com o 500 de hoje (antes do conserto S1) a frase
 *     do servidor, o rascunho guardado e "Tentar de novo", sem mexer no
 *     cache; salvo, uma chamada so com a secao inteira (inativos inclusive),
 *     dentro de `gravacao.acompanhar`, o cache com a ordem nova (o celular
 *     acompanha) e o rascunho solto; o 409 traz a ordem de agora e diz isso
 *     no topo, como recusa; a trava de uma secao por vez fica no topo, sem
 *     ambar; o Descartar do "< Categorias" vai com `jaPerguntou` (a casa
 *     falsa guarda o destino e as opcoes de cada ida);
 *   - a previa da ordem (revisao D): cada troca vai ao celular (a vitrine
 *     montada com a previa, como a coluna monta, segue a ordem da tela) e a
 *     previa sai ao desfazer, ao salvar, no 409, ao trocar de secao (o
 *     rascunho nao volta), ao trocar de loja e ao desmontar;
 *   - a pergunta de saida da casa (a guarda de verdade, `useGravacaoDaCasa`
 *     e o `ir` de `useIrPelaGuarda`): com o rascunho, o trilho pergunta no
 *     rodape da Ordem, com a frase da casa e o foco em "Continuar editando",
 *     e o selo nao a desenha; ela e a do "< Categorias" (a mesma frase) nunca
 *     ficam juntas: a que chega fecha a outra, e a fechada nao volta sozinha;
 *     no celular, como o produto, ela fica no topo do palco;
 *   - as ligacoes: "Mudar a ordem" (P3/P4) chega com a secao e o voltar de
 *     quem chamou; "Editar categoria" chega com a linha daquela categoria
 *     aberta.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n): a frase lida
 * da tela e dobrada, e a acentuada exata e montada por codigo (`pt`).
 */
registerTsxHooks();

const ordem = await import("../features/cardapio/casa/areas/categorias/ordem.ts");
const { orderPatches } = await import("../features/cardapio/model/categorias.ts");
/* O que a coluna usa para montar o celular com a previa (a ordem do rascunho). */
const { dadoComPrevia } = await import("../features/cardapio/casa/coluna/previa-de-preco.ts");
const { montarVitrine } = await import("../features/cardapio/casa/espelho/espelho-vitrine.ts");

/* ------------------------------ o catalogo ------------------------------- */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;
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
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = { "a~": 0xe3, "o~": 0xf5, "a'": 0xe1, "e'": 0xe9, "E'": 0xc9, "e^": 0xea, "o'": 0xf3, "u'": 0xfa, "i'": 0xed, "c,": 0xe7, "a`": 0xe0, "o.": 0xba, "<": 0x2039, ">": 0x203a, "--": 0x2014, "...": 0x2026 };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]+", "g");
/** A frase sem acento e com um espaco so (o que se le na tela, para comparar com ASCII). */
const dobrar = (texto) => String(texto ?? "").normalize("NFD").replace(MARCAS, "").replace(ESPACOS, " ").trim();
const textoDe = (elemento) => dobrar(elemento?.textContent ?? "");
const exato = (elemento) => String(elemento?.textContent ?? "").replace(ESPACOS, " ").trim();

/* ------------------------------ as contas -------------------------------- */

const cat = (id, name, sortOrder, extra = {}) => ({ id, name, sortOrder, isActive: true, isFeatured: false, publicNote: null, brands: [], mainStoreHidden: false, ...extra });
/** Aplica as trocas e devolve os nomes na ordem da loja. */
function aplicar(categorias, patches) {
  const novos = new Map(patches.map((patch) => [patch.id, patch.sortOrder]));
  return ordem.categoriasEmOrdem(categorias.map((c) => (novos.has(c.id) ? { ...c, sortOrder: novos.get(c.id) } : c))).map((c) => c.name);
}

test("a ordem da loja e o passo de subir e descer: a conta de orderPatches, com o numero de antes", () => {
  const lista = [cat("c", "Calzones", 3), cat("a", "Pizzas", 1), cat("b", "Doces", 2), cat("d", "Bebidas", 4)];
  assert.deepEqual(ordem.categoriasEmOrdem(lista).map((c) => c.id), ["a", "b", "c", "d"]);
  /* Empate no numero: o nome em ordem de byte decide (a mesma regra da loja). */
  assert.deepEqual(ordem.categoriasEmOrdem([cat("x", "b", 1), cat("y", "B", 1), cat("z", "a", 1)]).map((c) => c.name), ["B", "a", "b"]);

  const desce = ordem.passoDaOrdem(lista, lista, 0, 1);
  assert.deepEqual(desce, orderPatches(lista, lista, 0, 1), "o passo e a conta da casa, nunca outra");
  assert.deepEqual(desce, [
    { id: "a", before: 1, sortOrder: 2 },
    { id: "b", before: 2, sortOrder: 1 },
  ]);
  assert.deepEqual(aplicar(lista, desce), ["Doces", "Pizzas", "Calzones", "Bebidas"]);
  assert.deepEqual(ordem.passoDaOrdem(lista, lista, 0, -1), [], "a primeira nao sobe");
  assert.deepEqual(ordem.passoDaOrdem(lista, lista, 3, 1), [], "a ultima nao desce");

  const itens = ordem.itensDaOrdem(desce, lista);
  assert.deepEqual(itens, [
    { entity: "category", id: "a", name: "Pizzas", before: { sortOrder: 1 }, after: { sortOrder: 2 } },
    { entity: "category", id: "b", name: "Doces", before: { sortOrder: 2 }, after: { sortOrder: 1 } },
  ]);
  assert.equal(ordem.posicaoEscrita(1), "01");
  assert.equal(ordem.posicaoEscrita(12), "12");
});

test("Por no topo e a mesma conta repetida ate o topo: so quem muda vai, com o numero de antes", () => {
  const lista = [cat("a", "Pizzas", 1), cat("b", "Doces", 2), cat("c", "Calzones", 3), cat("d", "Bebidas", 4)];
  const topo = ordem.patchesDoTopo(lista, lista, 3);
  assert.deepEqual(aplicar(lista, topo), ["Bebidas", "Pizzas", "Doces", "Calzones"]);
  assert.deepEqual(
    topo.map((patch) => `${patch.id}:${patch.before}->${patch.sortOrder}`).sort(),
    ["a:1->2", "b:2->3", "c:3->4", "d:4->1"],
    "cada uma com o numero que tinha antes do gesto (o Desfazer volta tudo)",
  );
  assert.deepEqual(ordem.patchesDoTopo(lista, lista, 0), [], "a primeira ja esta no topo");
  /* Da segunda para o topo e um passo so: as mesmas trocas de subir. */
  assert.deepEqual(ordem.patchesDoTopo(lista, lista, 1), ordem.passoDaOrdem(lista, lista, 1, -1));

  /* Uma categoria que a loja da lente esconde fica no meio: a conta e sobre a lista crua. */
  const crua = [cat("a", "Pizzas", 1), cat("x", "Da marca", 2), cat("b", "Doces", 3), cat("c", "Bebidas", 4)];
  const aVista = crua.filter((c) => c.id !== "x");
  const comEscondida = ordem.patchesDoTopo(crua, aVista, 2);
  const depois = aplicar(crua, comEscondida);
  assert.deepEqual(depois.filter((nome) => nome !== "Da marca"), ["Bebidas", "Pizzas", "Doces"], "na loja a vista, Bebidas sobe ao topo");
  assert.ok(!comEscondida.some((patch) => patch.id === "x"), "a escondida nao foi mexida");
  for (const patch of comEscondida) assert.equal(patch.before, crua.find((c) => c.id === patch.id).sortOrder);
});

/* Produtos da secao (o PUT /products/reorder pede a secao inteira). */
const prod = (id, name, extra = {}) => ({
  id,
  name,
  type: "PREPARED",
  sku: null,
  description: "",
  imageUrl: null,
  priceCents: 1800,
  compareAtCents: null,
  costCents: null,
  preparationTimeMinutes: 10,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  categoryId: "casc3",
  category: null,
  kitchenStationId: "coz",
  kitchenStation: null,
  builderKind: "NONE",
  tags: [],
  galleryImageUrls: [],
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt: "2026-11-01T12:00:00.000Z",
  modifierGroups: [],
  ...extra,
});

test("a posicao real dos produtos: so quem aparece no link ganha numero; o escondido nao empurra o seguinte", () => {
  const secao = [prod("p1", "Coca", { sortOrder: 1 }), prod("p2", "Fora", { sortOrder: 2, isActive: false }), prod("p3", "Kuat", { sortOrder: 3, isAvailable: false }), prod("p4", "Suco", { sortOrder: 4 })];
  const vitrine = ordem.posicoesDaSecao(secao, true);
  assert.deepEqual(
    vitrine.map((item) => [item.produto.id, item.visibilidade, item.posicao]),
    [
      ["p1", "VISIBLE", 1],
      ["p2", "HIDDEN", null],
      ["p3", "SOLD_OUT", 2],
      ["p4", "VISIBLE", 3],
    ],
  );
  assert.deepEqual(
    ordem.posicoesDaSecao(secao, false).map((item) => item.posicao),
    [null, null, null, null],
    "categoria desligada: ninguem aparece",
  );

  /* A secao inteira, inativos inclusive, na ordem da vitrine. */
  const outros = [prod("q1", "Outra", { categoryId: "casc0" })];
  assert.deepEqual(ordem.secaoDaCategoria([...secao].reverse().concat(outros), "casc3").map((p) => p.id), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(ordem.secaoDaCategoria([prod("s1", "Solto", { categoryId: null }), ...outros], null).map((p) => p.id), ["s1"]);

  /* O rascunho vale so enquanto descreve a secao. */
  assert.deepEqual(ordem.itensDoRascunho(secao, ["p4", "p1", "p2", "p3"]).map((p) => p.id), ["p4", "p1", "p2", "p3"]);
  assert.deepEqual(ordem.itensDoRascunho(secao, ["p4", "p1", "p2"]).map((p) => p.id), ["p1", "p2", "p3", "p4"], "um produto entrou noutra tela: vale a do servidor");
  assert.deepEqual(ordem.itensDoRascunho(secao, ["p4", "p1", "p2", "zz"]).map((p) => p.id), ["p1", "p2", "p3", "p4"], "um sumiu: vale a do servidor");
  assert.deepEqual(ordem.itensDoRascunho(secao, null).map((p) => p.id), ["p1", "p2", "p3", "p4"]);

  assert.deepEqual(ordem.moverItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.equal(ordem.ordemMudou(["a", "b"], ["a", "b"]), false);
  assert.equal(ordem.ordemMudou(["a", "b"], ["b", "a"]), true);
  assert.equal(ordem.secaoSemOrdem([prod("a", "A"), prod("b", "B")]), true, "todos no mesmo numero: nunca organizada");
  assert.equal(ordem.secaoSemOrdem(secao), false);
});

test("onde a categoria nova nasce, Sem marca e Copia da Caserita: a regra de addCategory e de storesOfCategory", () => {
  const lojas = [{ id: "none", name: "Caserita" }, { id: "b-sab", name: "Sabor que Vicia", ownMenuAt: "2026-10-01" }, { id: "b-dom", name: "Dom", ownMenuAt: null }];
  assert.equal(ordem.ondeNasce({ enabled: false, activeBrandId: null, brands: lojas }, true), null, "sem marcas na conta, nada a dizer");
  assert.deepEqual(ordem.ondeNasce({ enabled: true, activeBrandId: null, brands: lojas }, true), { tipo: "todas", quantas: 3 });
  assert.deepEqual(ordem.ondeNasce({ enabled: true, activeBrandId: "b-dom", brands: lojas }, true), { tipo: "soNa", loja: "Dom" });
  assert.deepEqual(ordem.ondeNasce({ enabled: true, activeBrandId: "b-dom", brands: lojas }, false), { tipo: "semFilial", loja: "Caserita" }, "sem branch.manage nada vai sobre lojas");

  assert.equal(ordem.ehSemMarca({ brands: [] }, true), true);
  assert.equal(ordem.ehSemMarca({ brands: [{ brandId: "b-dom" }] }, true), false);
  assert.equal(ordem.ehSemMarca({ brands: [] }, false), false, "sem marcas na conta, nunca 'Sem marca'");
  assert.equal(ordem.lojaDonaDaCopia({ mainStoreHidden: true, brands: [{ brandId: "b-sab" }] }, lojas), "Sabor que Vicia");
  assert.equal(ordem.lojaDonaDaCopia({ mainStoreHidden: true, brands: [{ brandId: "b-dom" }] }, lojas), null, "marca sem cardapio proprio nao tem copia");
  assert.equal(ordem.lojaDonaDaCopia({ mainStoreHidden: false, brands: [{ brandId: "b-sab" }] }, lojas), null);
  assert.deepEqual(ordem.lojasDaCategoria({ mainStoreHidden: false, brands: [{ brandId: "b-dom" }] }, lojas), ["Caserita", "Dom"]);
  assert.deepEqual(ordem.lojasDaPosicao(null, lojas), [null, "b-sab", "b-dom"]);
  assert.deepEqual(ordem.lojasDaPosicao("none", lojas), [null]);
  assert.deepEqual(ordem.lojasDaPosicao("b-dom", lojas), ["b-dom"]);

  const produtos = [prod("a", "A"), prod("b", "B", { isAvailable: false }), prod("c", "C", { isActive: false }), prod("d", "D", { categoryId: "outra" })];
  assert.equal(ordem.vendendoNaCategoria(produtos, "casc3"), 1, "so quem esta no cardapio e disponivel vende");
  assert.deepEqual(ordem.produtosDaCategoria(produtos, "casc3").map((p) => p.id), ["a", "b"]);
});

test("a entrada do Desfazer e a deste pedido: a mais antiga depois dele, do mesmo campo ou da mesma acao, nunca a de outra gravacao", () => {
  const doCatalogo = (id, item, after) => ({ id, catalog: { items: [{ entity: "category", id: item, name: item, before: {}, after }] } });
  const doLote = (id, action, produtos) => ({ id, bulk: { action, items: produtos.map((productId) => ({ productId })) } });
  /* O historico vem do mais novo para o mais velho. */
  const entradas = [
    doLote(12, "pause", ["p1", "p2"]),
    doCatalogo(11, "casc1", { publicNote: "Massa fina" }),
    doCatalogo(10, "casc3", { sortOrder: 1 }),
    doLote(9, "station", ["p1", "p2"]),
    doCatalogo(8, "casc1", { name: "Doces" }),
    doCatalogo(7, "casc3", { isActive: false }),
  ];
  /* Desligou Bebidas (desde 6) e depois subiu Bebidas: o Desfazer do desligar e o do desligar. */
  assert.equal(ordem.entradaDepoisDe(entradas, 6, "casc3", ["isActive"])?.id, 7);
  assert.equal(ordem.entradaDepoisDe(entradas, 6, "casc3", ["sortOrder"])?.id, 10, "a ordem e outro pedido, com a entrada dela");
  /* Renomeou e depois mudou o texto: o selo do Nome nunca mostra a hora nem o Desfazer do texto. */
  assert.equal(ordem.entradaDepoisDe(entradas, 7, "casc1", ["name"])?.id, 8);
  assert.equal(ordem.entradaDepoisDe(entradas, 8, "casc1", ["publicNote"])?.id, 11);
  assert.equal(ordem.entradaDepoisDe(entradas, 8, "casc1", ["name"]), null, "o nome so gravou antes deste pedido");
  assert.equal(ordem.entradaDepoisDe(entradas, 7, "casc3", ["isActive"]), null, "a de antes do pedido nao conta");
  assert.equal(ordem.entradaDepoisDe(entradas, 6, "casc1", ["brandIds", "mainStoreHidden"]), null, "outro campo nao casa");
  /* Mandou para o Bar e depois pausou os mesmos: o Desfazer do envio e o do envio. */
  assert.equal(ordem.loteDepoisDe(entradas, 6, ["p1"], "station")?.id, 9);
  assert.equal(ordem.loteDepoisDe(entradas, 6, ["p2", "p9"], "pause")?.id, 12);
  assert.equal(ordem.loteDepoisDe(entradas, 9, ["p1"], "station"), null);
  assert.equal(ordem.loteDepoisDe(entradas, 6, ["p9"], "station"), null, "outros produtos nao casam");
});

/* ---------------------------- as frases ---------------------------------- */

function chavesDe(no, prefixo = "") {
  if (typeof no !== "object" || no === null) return [prefixo];
  return Object.entries(no).flatMap(([chave, valor]) => chavesDe(valor, prefixo ? `${prefixo}.${chave}` : chave));
}

test("as frases da conceito, exatas, no catalogo pt-BR; o en-US tem as mesmas chaves", () => {
  assert.equal(
    t("cardapio.casa.categorias.chave.pergunta", { nome: "Bebidas" }) + " " + t("cardapio.casa.categorias.chave.consequencia", { count: 4 }),
    pt("Desligar Bebidas? Os 4 param de vender na loja, no balc[a~]o e no gar[c,]om. No iFood, seguem [a`] venda."),
  );
  assert.equal(t("cardapio.casa.categorias.chave.desligou", { nome: "Bebidas", count: 4 }), pt("Desligou Bebidas. No iFood, os 4 continuam [a`] venda."));
  assert.equal(t("cardapio.casa.categorias.chave.manterLigada"), "Manter ligada");
  assert.equal(t("cardapio.casa.categorias.chave.simDesligar"), "Sim, desligar");
  assert.equal(t("cardapio.casa.categorias.nota"), pt("Esta [e'] a ordem do link de pedidos. O iFood e o gar[c,]om ordenam por nome."));
  assert.equal(t("cardapio.casa.categorias.ordem.servidor"), pt("N[a~]o salvou: depende de uma mudan[c,]a no servidor. A ordem de hoje continua."));
  assert.equal(t("cardapio.casa.categorias.ordem.salvou", { nome: "Bebidas" }), "Salvou a ordem de Bebidas.");
  /* O nome da categoria e livre ("Lanches", "Combos"): a frase nunca concorda com ele no feminino. */
  assert.equal(
    t("cardapio.casa.categorias.chave.pergunta", { nome: "Lanches" }) + " " + t("cardapio.casa.categorias.chave.consequenciaNenhum"),
    pt("Desligar Lanches? Nenhum produto desta categoria vende agora. No iFood, nada muda."),
  );
  assert.equal(t("cardapio.casa.categorias.ordem.desligada", { nome: "Combos" }), pt("A categoria Combos est[a'] desligada: a ordem vale quando ela voltar."));
  assert.equal(t("cardapio.casa.categorias.aberta.saiuDaLente", { nome: "Pizzas Doces", loja: "Dom" }), pt("A categoria Pizzas Doces n[a~]o aparece mais na Dom."));
  assert.equal(t("cardapio.casa.categorias.aberta.verOrdem"), pt("Ver a ordem dos produtos [>]"));

  const pt1 = chavesDe(ler(catalogo, "cardapio.casa.categorias")).sort();
  const en1 = chavesDe(ler(catalogoEn, "cardapio.casa.categorias")).sort();
  assert.ok(pt1.length > 100, `o ramo de categorias tem ${pt1.length} chaves`);
  assert.deepEqual(en1, pt1, "pt-BR e en-US com as mesmas chaves (plural _one/_other nos dois)");
  for (const chave of pt1.filter((c) => c.endsWith("_one"))) assert.ok(pt1.includes(chave.replace(/_one$/, "_other")), `${chave} sem o _other`);
});

/* ---------------------------- a casa falsa ------------------------------- */

const PRACAS = [{ id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1 }];
const CATEGORIAS = [cat("casc0", "Pizzas Tradicionais", 1), cat("casc1", "Pizzas Doces", 2), cat("casc2", "Calzones", 3), cat("casc3", "Bebidas", 4)];
function dadosDaCaserita() {
  const produtos = [
    prod("p0", "Pizza Tradicional Grande", { categoryId: "casc0", sortOrder: 0 }),
    prod("p1", "Pizza Tradicional Pequena", { categoryId: "casc0", sortOrder: 1 }),
    prod("p2", "Pizza Doce Grande", { categoryId: "casc1", sortOrder: 0 }),
    prod("p3", "Pizza Doce Pequena", { categoryId: "casc1", sortOrder: 1 }),
    prod("p4", "Calzone Tradicional", { categoryId: "casc2", sortOrder: 0 }),
    prod("p5", "Calzone Doce", { categoryId: "casc2", sortOrder: 1 }),
    prod("b0", "Coca-Cola Zero 2 litros", { sortOrder: 0 }),
    prod("b1", "Coca-Cola 2 litros", { sortOrder: 1 }),
    prod("b2", "Kuat 2 litros", { sortOrder: 2 }),
    prod("b3", "Suco de Uva 1 litro", { sortOrder: 3 }),
    prod("b4", "Refri de Ontem", { sortOrder: 4, isActive: false }),
  ].map((p) => ({ ...p, kitchenStation: PRACAS[0] }));
  return { produtos, categorias: CATEGORIAS.map((c) => ({ ...c })) };
}

let casa;
/* As lojas da conta com marcas: a principal e duas marcas (a lente pode ficar numa delas). */
const LOJAS = [
  { id: "none", name: "Caserita" },
  { id: "b-dom", name: "Dom Vitorio" },
  { id: "b-sab", name: "Sabor que Vicia" },
];
/** A categoria esta na loja da lente (`categoryInBrand`). */
function naLente(categoria, lente) {
  if (!lente) return true;
  if (lente === "none") return categoria.mainStoreHidden !== true;
  return (categoria.brands ?? []).some((ligacao) => ligacao.brandId === lente);
}
function novaCasa(lugar = {}, chegada = {}, { lente = null, marcas = null } = {}) {
  const { produtos } = dadosDaCaserita();
  const categorias = CATEGORIAS.map((c) => ({ ...c, brands: marcas ? marcas.map((brandId) => ({ brandId })) : c.brands }));
  const nova = {
    /* `idas` guarda o destino de cada ir (em texto); `irCom`, o destino e as opcoes; `previas`, cada previa da coluna. */
    chamadas: { patch: [], patchMany: [], itensDoLote: [], notas: [], idas: [], irCom: [], marcas: [], previas: [], reorder: [], dentro: [], tentativas: [], setQueryData: [], invalidar: [] },
    registrados: [],
    /* Quantos rodapes desenham a pergunta de saida da casa agora (`receberSaida`). */
    lugares: 0,
    /* A recusa de um campo de catalogo: { entidade, id, campo, texto }. */
    falha: null,
    /* Quem o servidor recusa num lote de catalogo (`patchMany`), e as recusas a vista ("entidade:id"). */
    recusarNoLote: () => false,
    errosDoLote: new Map(),
    /* Quantas gravacoes por fora correm dentro de `gravacao.acompanhar` agora. */
    dentro: 0,
    reorder: async () => [],
    segundaOnda: true,
    data: {
      lens: lente
        ? { enabled: true, activeBrandId: lente, activeBrand: LOJAS.find((loja) => loja.id === lente), brands: LOJAS, canManage: true }
        : { enabled: false, activeBrandId: null, brands: [{ id: "none", name: "Caserita" }], canManage: true },
      products: produtos,
      allProducts: produtos,
      categories: categorias.filter((c) => naLente(c, lente)),
      allCategories: categorias,
      stations: PRACAS,
      groupsById: new Map(),
      views: new Map(),
      sources: [],
      hasData: true,
    },
    actions: { setField: async () => true, errorOf: () => null, shortErrorOf: () => null, isPending: () => false },
    bulk: { enabled: true, busy: null, errorKeys: [], errorOf: () => null, runServer: async () => ({ keepIds: [], lines: [] }), runMany: async () => ({ keepIds: [], lines: [] }) },
    catalog: {
      patch: async (alvo, antes, depois, campo) => {
        nova.chamadas.patch.push([alvo.entity, alvo.id, JSON.stringify(antes), JSON.stringify(depois), campo]);
        if (nova.falha && nova.falha.id === alvo.id && nova.falha.campo === campo) return false;
        /* O cache como o do gancho: as lojas viram `brands`, e a lente recorta de novo. */
        const { brandIds, ...resto } = depois;
        const mudar = (lista) => lista.map((c) => (c.id === alvo.id ? { ...c, ...resto, ...(brandIds ? { brands: brandIds.map((brandId) => ({ brandId })) } : {}) } : c));
        const todas = mudar(nova.data.allCategories);
        nova.data = { ...nova.data, categories: todas.filter((c) => naLente(c, nova.data.lens.activeBrandId)), allCategories: todas };
        const item = { entity: alvo.entity, id: alvo.id, name: alvo.name, before: antes, after: depois };
        nova.historico.entries = [{ id: nova.historico.entries.length + 1, kind: "catalog", catalog: { undoable: true, items: [item] }, at: Date.now(), status: "open" }, ...nova.historico.entries];
        return true;
      },
      /* O lote de catalogo como o do gancho: so o que passou muda o cache e entra no historico. */
      patchMany: async (itens) => {
        nova.chamadas.patchMany.push(itens.map((item) => item.id));
        nova.chamadas.itensDoLote.push(itens.map((item) => `${item.id}:${JSON.stringify(item.after)}`));
        const falhos = itens.filter((item) => nova.recusarNoLote(item));
        const feitos = itens.filter((item) => !falhos.includes(item));
        for (const item of feitos) nova.errosDoLote.delete(`${item.entity}:${item.id}`);
        for (const item of falhos) nova.errosDoLote.set(`${item.entity}:${item.id}`, "Sem rede agora.");
        if (feitos.length) {
          const mudar = (lista) => lista.map((c) => ({ ...c, ...(feitos.find((item) => item.id === c.id)?.after ?? {}) }));
          nova.data = { ...nova.data, categories: mudar(nova.data.categories), allCategories: mudar(nova.data.allCategories) };
          nova.historico.entries = [{ id: nova.historico.entries.length + 1, kind: "catalog", catalog: { undoable: true, items: feitos }, at: Date.now(), status: "open" }, ...nova.historico.entries];
        }
        return { done: feitos, failed: falhos, reason: falhos.length ? "Sem rede agora." : null };
      },
      errorOf: (entidade, id, campo) => {
        if (campo === "lote") return nova.errosDoLote.get(`${entidade}:${id}`) ?? null;
        return nova.falha && nova.falha.entidade === entidade && nova.falha.id === id && nova.falha.campo === campo ? nova.falha.texto : null;
      },
      isPending: () => false,
      note: (rotulo, alvo) => nova.chamadas.notas.push([rotulo.key, alvo.id]),
      messageOf: () => "Sem rede agora.",
    },
    pagina: { addCategory: async () => ({ ok: false }) },
    historico: { entries: [], desfazer: () => undefined },
    pode: { ver: true, editar: true, marcas: true, verEstoque: true, editarEstoque: true, verConfig: true, editarConfig: true, canais: true },
    lugar: { area: "categorias", pagina: null, produto: null, categoria: null, ...lugar },
    chegada: { veioDe: null, foco: null, ...chegada },
    ir: (destino, opcoes) => {
      nova.chamadas.idas.push(JSON.stringify(destino));
      nova.chamadas.irCom.push([destino, opcoes ?? null]);
    },
    coluna: {
      marca: null,
      marcar: (marca) => nova.chamadas.marcas.push(JSON.stringify(marca)),
      setPrevia: (previa) => nova.chamadas.previas.push(previa),
      seguirCategoria: () => undefined,
      setRecolhida: () => undefined,
    },
    gravacao: {
      estado: "ok",
      falhas: [],
      saidaNoLugar: null,
      receberSaida: () => {
        nova.lugares += 1;
        let solto = false;
        return () => {
          if (solto) return;
          solto = true;
          nova.lugares -= 1;
        };
      },
      /* A casa guarda cada tentativa pela chave da falha: a pergunta de saida roda a que estiver registrada. */
      registrarTentativa: (chave, tentar) => (nova.chamadas.tentativas.push([chave, tentar]), () => undefined),
      acompanhar: async (trabalho) => {
        nova.dentro += 1;
        try {
          return await trabalho();
        } finally {
          nova.dentro -= 1;
        }
      },
    },
    rascunhos: {
      registrar: (id) => {
        nova.registrados.push(id);
        return () => {
          nova.registrados = nova.registrados.filter((outro) => outro !== id);
        };
      },
    },
    campos: { lerRascunho: () => undefined, guardarRascunho: () => undefined, focar: () => undefined },
  };
  return nova;
}

const contextoFalso = {
  useCasa: () => casa,
  useCasaSeHouver: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};
const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { ApiError } = loadComponent("lib/api-error.ts");
const PRODUCTS_KEY = ["products", "menu", "all"];
const clienteFalso = {
  setQueryData: (chave, mudar) => {
    const antes = casa.data.allProducts;
    casa.chamadas.setQueryData.push(JSON.stringify(chave));
    const depois = mudar(antes);
    casa.data = { ...casa.data, products: depois, allProducts: depois };
  },
  invalidateQueries: async (filtro) => {
    casa.chamadas.invalidar.push(JSON.stringify(filtro.queryKey));
  },
};

/* As fronteiras da area (o resto e o codigo de verdade). */
const FRONTEIRAS = {
  "../../casa-contexto": contextoFalso,
  "../../casa-registro": { areaDe: (id) => ({ id, tom: "cat2", rotulo: `cardapio.casa.${id}.rotulo`, pergunta: `cardapio.casa.${id}.pergunta` }) },
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": {
    ApiError,
    api: {
      reorderProducts: async (token, corpo) => {
        casa.chamadas.reorder.push(JSON.stringify(corpo));
        /* A chamada saiu por dentro de `gravacao.acompanhar` (o selo diz "Salvando" e a saida espera)? */
        casa.chamadas.dentro.push(casa.dentro > 0);
        return casa.reorder(corpo);
      },
    },
  },
  "../../../hooks/use-cardapio-data": { PRODUCTS_KEY },
  "@tanstack/react-query": { useQueryClient: () => clienteFalso },
  "react-i18next": i18nFalso,
};
const PalcoCategorias = loadComponent("features/cardapio/casa/areas/categorias/PalcoCategorias.tsx", FRONTEIRAS).default;
const PaginaOrdemDosProdutos = loadComponent("features/cardapio/casa/areas/categorias/PaginaOrdemDosProdutos.tsx", FRONTEIRAS).default;

/* O jsdom nao tem matchMedia: sem movimento e sem ponteiro fino (as setas, sem arrasto). */
window.matchMedia = (consulta) => ({ matches: false, media: consulta, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });

async function montar(t2, Componente, lugar, chegada, opcoes) {
  casa = novaCasa(lugar, chegada, opcoes);
  const montagem = await mount(Componente);
  t2.after(() => montagem.unmount());
  return montagem;
}
/* A guarda do polegar: a seta so aceita o toque 300 ms depois de cada aparicao. */
async function armar() {
  await act(async () => {
    await new Promise((pronto) => setTimeout(pronto, 360));
  });
  await flush();
}
const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);
const botaoCom = (raiz, texto) => tudo("button", raiz).find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const linhaDa = (raiz, id) => um(`[data-categoria="${id}"]`, raiz);

/* ---------------------------- o comportamento ----------------------------- */

test("desligar a categoria: pergunta no lugar com a verdade do iFood, Manter nao grava, Sim desligar grava e diz o resultado", async (t2) => {
  const tela = await montar(t2, PalcoCategorias);
  assert.deepEqual(tudo(".cda-cat-item", tela.element).map((li) => li.getAttribute("data-categoria")), ["casc0", "casc1", "casc2", "casc3"]);
  assert.equal(textoDe(um(".cda-cat-nota", tela.element)), "Esta e a ordem do link de pedidos. O iFood e o garcom ordenam por nome.");
  const bebidas = linhaDa(tela.element, "casc3");
  assert.equal(textoDe(um(".cda-cat-segunda", bebidas)), "4 produtos", "a segunda linha conta o que esta no cardapio (o inativo fica fora)");

  await click(um(".cda-cat-chave input", bebidas));
  const pergunta = um(".cdk-ask", bebidas);
  assert.ok(pergunta, "desligar pergunta antes, no lugar");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), "Desligar Bebidas?");
  assert.equal(exato(um(".cdk-ask__consequencia", pergunta)), pt("Os 4 param de vender na loja, no balc[a~]o e no gar[c,]om. No iFood, seguem [a`] venda."));
  assert.equal(textoDe(document.activeElement), "Manter ligada", "o foco fica em Manter");
  assert.equal(casa.chamadas.patch.length, 0, "perguntar nao grava");

  await click(botaoCom(pergunta, "Manter ligada"));
  assert.ok(!um(".cdk-ask", bebidas), "Manter fecha a pergunta");
  assert.equal(casa.chamadas.patch.length, 0, "Manter nao grava");

  await click(um(".cda-cat-chave input", bebidas));
  await click(botaoCom(um(".cdk-ask", bebidas), "Sim, desligar"));
  await waitFor(() => um(".cda-cat-resultado", linhaDa(tela.element, "casc3")), "o resultado aparece na linha");
  assert.deepEqual(casa.chamadas.patch, [["category", "casc3", '{"isActive":true}', '{"isActive":false}', "active"]], "uma gravacao pela acao da casa, a chave da falha category:ID:active");
  assert.equal(exato(um(".cda-cat-frase", linhaDa(tela.element, "casc3"))), pt("Desligou Bebidas. No iFood, os 4 continuam [a`] venda."));
  assert.ok(botaoCom(um(".cda-cat-resultado", linhaDa(tela.element, "casc3")), "Desfazer"), "com o Desfazer da casa, da entrada que nasceu deste pedido");

  await tela.render();
  assert.ok(linhaDa(tela.element, "casc3").classList.contains("cda-cat-item--desligada"), "a desligada risca o nome (estado, nao alerta)");
  assert.ok(!um(".cdk-note--warn", tela.element), "nada de ambar por estar desligada");

  /* Subir Bebidas e outra gravacao da linha: a frase do desligar sai, e o Desfazer dela nunca desfaz a ordem. */
  await armar();
  await click(um('button[aria-label="Subir Bebidas"]', linhaDa(tela.element, "casc3")));
  await waitFor(() => casa.chamadas.patchMany.length === 1, "a ordem grava pelo lote de catalogo");
  assert.ok(!um(".cda-cat-resultado", linhaDa(tela.element, "casc3")), "a frase do desligar sai quando outra gravacao da linha comeca");
  assert.ok(!botaoCom(linhaDa(tela.element, "casc3"), "Desfazer"), "nenhum Desfazer ao lado de uma frase que nao e a dele");
});

test("a recusa de desligar fica na linha, com Tentar de novo que grava outra vez; a casa tenta pela chave da falha", async (t2) => {
  const tela = await montar(t2, PalcoCategorias);
  casa.falha = { entidade: "category", id: "casc1", campo: "active", texto: "O servidor recusou: a categoria mudou noutra tela." };
  const linha = () => linhaDa(tela.element, "casc1");
  await click(um(".cda-cat-chave input", linha()));
  await click(botaoCom(um(".cdk-ask", linha()), "Sim, desligar"));
  await waitFor(() => um(".cda-cat-recusa", linha()), "a recusa aparece na linha");
  assert.equal(textoDe(um(".cda-cat-recusa span", linha())), "O servidor recusou: a categoria mudou noutra tela.", "a frase do servidor, na linha");
  assert.equal(textoDe(um(".cda-cat-recusa .cda-cat-tentar", linha())), "Tentar de novo");
  assert.equal(um(".cda-cat-recusa", linha()).getAttribute("role"), "alert");
  assert.ok(um(".cda-cat-recusa > svg", linha()), "com o circulo da recusa, como a de Canais e a do campo");
  assert.ok(!um(".cda-cat-resultado", linha()), "sem frase de sucesso quando o servidor recusou");
  /* A frase e a da categoria recusada, da chave dela: as vizinhas nao mostram nada. */
  assert.equal(tudo(".cda-cat-recusa", tela.element).length, 1);
  assert.deepEqual(
    casa.chamadas.tentativas.map(([chave]) => chave),
    ["catalogo:category:casc1:active"],
    "a casa sabe tentar de novo pela chave da falha (a da pergunta de saida: catalogo:entidade:ID:campo)",
  );

  casa.falha = null;
  await click(botaoCom(um(".cda-cat-recusa", linha()), "Tentar de novo"));
  await waitFor(() => !um(".cda-cat-recusa", linha()), "a recusa sai quando grava");
  assert.equal(casa.chamadas.patch.length, 2, "Tentar de novo grava outra vez, a mesma mudanca");
  assert.deepEqual(casa.chamadas.patch[0], casa.chamadas.patch[1]);

  /* O "Tentar de novo" da pergunta de saida e o mesmo envio: roda o que a linha registrou. */
  await tela.render();
  assert.ok(linha().classList.contains("cda-cat-item--desligada"), "desligada de verdade depois do Tentar de novo");
  casa.falha = { entidade: "category", id: "casc1", campo: "active", texto: "Sem rede agora." };
  await click(um(".cda-cat-chave input", linha()));
  await waitFor(() => um(".cda-cat-recusa", linha()), "a segunda recusa (ligar)");
  const [, tentarDaSaida] = casa.chamadas.tentativas.at(-1);
  casa.falha = null;
  await act(async () => {
    await tentarDaSaida();
  });
  await flush();
  assert.deepEqual(casa.chamadas.patch.at(-1), casa.chamadas.patch.at(-2), "a saida manda o mesmo pedido que a linha mandou");
  await waitFor(() => !um(".cda-cat-recusa", linha()), "e a recusa sai");
});

test("Por no topo com falha parcial: a recusa e a da casa, na linha de quem falhou; Tentar de novo reenvia so o recusado, tambem depois de remontar", async (t2) => {
  const tela = await montar(t2, PalcoCategorias);
  /* O servidor aceita as vizinhas e recusa Bebidas: a ordem fica meio aplicada (Bebidas empata com Calzones). */
  casa.recusarNoLote = (item) => item.id === "casc3";
  await armar();
  await click(botaoCom(linhaDa(tela.element, "casc3"), "Por no topo"));
  await waitFor(() => casa.chamadas.patchMany.length === 1, "o gesto grava num lote so");
  await tela.render();
  assert.deepEqual([...casa.chamadas.itensDoLote[0]].sort(), ['casc0:{"sortOrder":2}', 'casc1:{"sortOrder":3}', 'casc2:{"sortOrder":4}', 'casc3:{"sortOrder":1}']);
  const recusa = () => um(".cda-cat-recusa", linhaDa(tela.element, "casc3"));
  assert.ok(recusa(), "a recusa da ordem fica na linha da categoria recusada");
  assert.equal(textoDe(um("span", recusa())), "Sem rede agora.");
  assert.equal(tudo(".cda-cat-recusa", tela.element).length, 1, "as vizinhas passaram: nada nelas");

  /* Sair e voltar a area: a recusa e a da casa, entao volta com a linha, com o mesmo Tentar de novo. */
  await tela.unmount();
  const outra = await mount(PalcoCategorias);
  t2.after(() => outra.unmount());
  const recusaDepois = um(".cda-cat-recusa", linhaDa(outra.element, "casc3"));
  assert.ok(recusaDepois, "a linha remontada mostra a recusa");
  casa.recusarNoLote = () => false;
  await click(botaoCom(recusaDepois, "Tentar de novo"));
  await waitFor(() => casa.chamadas.patchMany.length === 2, "Tentar de novo grava");
  assert.deepEqual(casa.chamadas.itensDoLote[1], ['casc3:{"sortOrder":1}'], "so o item recusado, com o numero pedido no gesto (nunca a troca recontada sobre a ordem meio aplicada)");
  await outra.render();
  assert.ok(!um(".cda-cat-recusa", outra.element), "a recusa sai quando passa");
  assert.deepEqual(tudo(".cda-cat-item", outra.element).map((li) => li.getAttribute("data-categoria")), ["casc3", "casc0", "casc1", "casc2"], "Bebidas no topo");
});

test("Em quais marcas: a chave de ligar com o nome da loja; com a lente numa loja, desligar essa loja diz o resultado no topo", async (t2) => {
  const tela = await montar(t2, PalcoCategorias, { categoria: "casc1" }, {}, { lente: "b-dom", marcas: ["b-dom"] });
  const aberta = () => um(".cda-cat-item--aberta", tela.element);
  assert.ok(aberta(), "a linha aberta pelo endereco");
  assert.ok(!um(".cda-cat-marcas .cdk-sale", aberta()), "aparecer numa loja nao e venda: nada da chave de venda");
  const chaves = tudo(".cda-cat-marcas__chave", aberta());
  assert.deepEqual(chaves.map((chave) => textoDe(chave)), ["Caserita", "Dom Vitorio", "Sabor que Vicia"], "o nome da loja, igual nos dois estados");
  assert.deepEqual(chaves.map((chave) => um('input[role="switch"]', chave).checked), [true, true, false]);
  assert.equal(um('[data-loja="b-dom"] input', aberta()).getAttribute("aria-label"), "Mostrar na Dom Vitorio");

  await click(um('[data-loja="b-dom"] input', aberta()));
  await waitFor(() => um(".cda-cat-lente", tela.element), "o resultado aparece no topo");
  assert.deepEqual(casa.chamadas.patch, [["category", "casc1", '{"brandIds":["b-dom"],"mainStoreHidden":false}', '{"brandIds":[],"mainStoreHidden":false}', "stores"]]);
  assert.ok(!linhaDa(tela.element, "casc1"), "a categoria saiu da lente: a linha saiu da lista");
  const faixa = um(".cda-cat-lente", tela.element);
  assert.ok(faixa.closest(".cda-cat-topo"), "no topo, que nao desmonta");
  assert.equal(exato(um(".cda-cat-frase", faixa)), pt("A categoria Pizzas Doces n[a~]o aparece mais na Dom Vitorio."));
  assert.ok(botaoCom(faixa, "Desfazer"), "com o Desfazer da entrada deste pedido");
});

test("com a lente numa loja, a recusa de tirar a categoria dela fica no topo com Tentar de novo e a chave da falha", async (t2) => {
  const tela = await montar(t2, PalcoCategorias, { categoria: "casc1" }, {}, { lente: "b-dom", marcas: ["b-dom"] });
  casa.falha = { entidade: "category", id: "casc1", campo: "stores", texto: "Sem rede agora." };
  await click(um('.cda-cat-item--aberta [data-loja="b-dom"] input', tela.element));
  await waitFor(() => um(".cda-cat-recusa.cda-cat-lente", tela.element), "a recusa aparece no topo");
  const recusa = um(".cda-cat-recusa.cda-cat-lente", tela.element);
  assert.equal(textoDe(um("span", recusa)), "A categoria Pizzas Doces continua na Dom Vitorio: Sem rede agora.");
  assert.ok(casa.chamadas.tentativas.some(([chave]) => chave === "catalogo:category:casc1:stores"), "quem nao desmonta registra o Tentar de novo da saida");
  casa.falha = null;
  await click(botaoCom(recusa, "Tentar de novo"));
  await waitFor(() => um(".cda-cat-resultado.cda-cat-lente", tela.element), "passou: a frase no topo");
  assert.equal(casa.chamadas.patch.length, 2, "Tentar de novo manda o mesmo pedido");
  assert.deepEqual(casa.chamadas.patch[0], casa.chamadas.patch[1]);
});

test("sem permissao de editar, a linha aberta leva a Ver a ordem dos produtos (a pagina tem o modo de leitura)", async (t2) => {
  casa = novaCasa({ categoria: "casc3" });
  casa.pode = { ...casa.pode, editar: false };
  const tela = await mount(PalcoCategorias);
  t2.after(() => tela.unmount());
  const ver = botaoCom(um(".cda-cat-item--aberta", tela.element), "Ver a ordem dos produtos");
  assert.ok(ver, "o mesmo botao, com o rotulo de leitura");
  await click(ver);
  assert.deepEqual(casa.chamadas.idas, ['{"pagina":"ordem","categoria":"casc3"}']);
});

test("ligacao (c): Editar categoria chega com a linha daquela categoria aberta", async (t2) => {
  const tela = await montar(t2, PalcoCategorias, { categoria: "casc2" });
  const abertas = tudo(".cda-cat-item--aberta", tela.element);
  assert.equal(abertas.length, 1, "uma aberta por vez");
  assert.equal(abertas[0].getAttribute("data-categoria"), "casc2");
  assert.ok(um('[data-campo="categorias.marcas:casc2"], [data-inv~="3.texto"]', abertas[0]), "com os campos da linha aberta");
  await click(botaoCom(abertas[0], "Fechar"));
  assert.deepEqual(casa.chamadas.idas, ['{"categoria":null}'], "Fechar tira a categoria do endereco");
});

const ordemNaTela = (raiz) => tudo(".cda-cat-ordem__nome", raiz).map((e) => textoDe(e));

test("a Ordem dos produtos com o 500 de hoje: a frase do servidor, o rascunho guardado e Tentar de novo; depois salva a secao inteira", async (t2) => {
  const tela = await montar(t2, PaginaOrdemDosProdutos, { pagina: "ordem", categoria: "casc3" }, { veioDe: "produtos" });
  assert.equal(textoDe(um(".cda-cat-ordem__voltar", tela.element)), pt("[<] Produtos"), "o voltar diz de onde veio (ligacao b)");
  assert.equal(textoDe(um(".cda-cat-ordem__trocar", tela.element)), "Bebidas", "a secao da categoria pedida");
  assert.deepEqual(ordemNaTela(tela.element), ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros", "Suco de Uva 1 litro", "Refri de Ontem"]);
  assert.deepEqual(
    tudo(".cda-cat-ordem__pos", tela.element).map((e) => textoDe(e)),
    [pt("1[o.]"), pt("2[o.]"), pt("3[o.]"), pt("4[o.]"), pt("[--]")].map(dobrar),
    "a posicao real so para quem aparece",
  );
  assert.ok(casa.chamadas.marcas.includes('{"tipo":"categoria","categoria":"casc3"}'), "o celular vai a secao");
  assert.ok(!botaoCom(tela.element, "Salvar ordem"), "sem rascunho, nada a salvar");

  await click(um('[data-produto="b0"] [data-seta="descer"]', tela.element));
  assert.deepEqual(ordemNaTela(tela.element).slice(0, 2), ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros"], "a seta que acabou de aparecer ainda nao aceita o toque");
  await armar();
  await click(um('[data-produto="b0"] [data-seta="descer"]', tela.element));
  assert.deepEqual(ordemNaTela(tela.element).slice(0, 2), ["Coca-Cola 2 litros", "Coca-Cola Zero 2 litros"]);
  assert.deepEqual(casa.registrados, ["ordem:casc3"], "o rascunho entra na casa (o selo e a pergunta de saida)");
  assert.ok(casa.chamadas.marcas.includes('{"tipo":"produto","produto":"b0"}'), "o celular acompanha o produto que mexeu");

  casa.reorder = async () => {
    throw new ApiError("falhou", 500, { code: "IDEMPOTENT_AMBIENT_CONTEXT_REQUIRED" });
  };
  await click(botaoCom(tela.element, "Salvar ordem"));
  await waitFor(() => um(".cda-cat-recusa", tela.element), "a recusa do servidor aparece no rodape");
  assert.equal(exato(um(".cda-cat-recusa span", tela.element)), pt("N[a~]o salvou: depende de uma mudan[c,]a no servidor. A ordem de hoje continua."));
  assert.deepEqual(casa.chamadas.reorder, ['{"categoryId":"casc3","productIds":["b1","b0","b2","b3","b4"]}'], "uma chamada so, com a secao inteira (o inativo inclusive)");
  assert.deepEqual(casa.chamadas.dentro, [true], "a chamada sai por dentro de gravacao.acompanhar (o selo diz Salvando e a saida espera)");
  assert.deepEqual(ordemNaTela(tela.element).slice(0, 2), ["Coca-Cola 2 litros", "Coca-Cola Zero 2 litros"], "o rascunho fica na tela");
  assert.deepEqual(casa.registrados, ["ordem:casc3"], "e continua registrado (sair ainda pergunta)");
  assert.deepEqual(casa.chamadas.setQueryData, [], "a ordem de hoje continua: nada muda no cache");
  assert.deepEqual(
    casa.data.allProducts.filter((p) => p.categoryId === "casc3").map((p) => `${p.id}:${p.sortOrder}`),
    ["b0:0", "b1:1", "b2:2", "b3:3", "b4:4"],
  );

  casa.reorder = async (corpo) => corpo.productIds.map((id, indice) => ({ ...casa.data.allProducts.find((p) => p.id === id), sortOrder: indice }));
  await click(botaoCom(um(".cda-cat-recusa", tela.element), "Tentar de novo"));
  await waitFor(() => !um(".cda-cat-recusa", tela.element), "a recusa sai quando salva");
  assert.equal(textoDe(um(".cda-cat-ordem__aviso", tela.element)), "Salvou a ordem de Bebidas.");
  assert.equal(casa.chamadas.reorder.length, 2);
  assert.equal(casa.chamadas.reorder[1], casa.chamadas.reorder[0], "Tentar de novo manda o mesmo rascunho");
  assert.deepEqual(casa.chamadas.dentro, [true, true], "o Tentar de novo tambem sai por dentro de acompanhar");
  assert.deepEqual(casa.chamadas.setQueryData, [JSON.stringify(PRODUCTS_KEY)], "o cache da casa recebe a ordem nova");
  assert.deepEqual(
    casa.data.allProducts.filter((p) => p.categoryId === "casc3").map((p) => `${p.id}:${p.sortOrder}`),
    ["b0:1", "b1:0", "b2:2", "b3:3", "b4:4"],
    "o celular le a ordem nova do cache",
  );
  assert.deepEqual(casa.registrados, [], "salvo, o rascunho sai da casa");
  assert.deepEqual(casa.chamadas.notas, [["cardapio.casa.categorias.historico.ordem", "casc3"]], "a mudanca entra no historico");
});

test("a Ordem dos produtos com o 409: a ordem de agora vence e o rascunho sai; o voltar sem rascunho volta para quem chamou", async (t2) => {
  const tela = await montar(t2, PaginaOrdemDosProdutos, { pagina: "ordem", categoria: "casc3" }, { veioDe: "produtos" });
  await armar();
  await click(um('[data-produto="b2"] [data-seta="topo"]', tela.element));
  assert.deepEqual(ordemNaTela(tela.element).slice(0, 2), ["Kuat 2 litros", "Coca-Cola Zero 2 litros"], "Por no topo leva ao primeiro lugar");
  casa.reorder = async () => {
    throw new ApiError("conflito", 409, { code: "CONFLICT" });
  };
  await click(botaoCom(tela.element, "Salvar ordem"));
  await waitFor(() => um('[data-inv="J8"]', tela.element), "o aviso do conflito");
  assert.deepEqual(ordemNaTela(tela.element).slice(0, 2), ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros"], "a ordem de agora vence");
  assert.deepEqual(casa.chamadas.invalidar, ['["products"]'], "rele os produtos");
  assert.deepEqual(casa.registrados, []);
  /* No topo (conceito 4.6), como recusa: 13/650 de perigo com o circulo, sem Tentar de novo; nada de ambar. */
  const conflito = um('.cda-cat-ordem__notas [data-inv="J8"] .cda-cat-recusa', tela.element);
  assert.ok(conflito, "o conflito mora no topo, nas notas");
  assert.equal(exato(um("span", conflito)), pt("O card[a']pio mudou enquanto voc[e^] ordenava. Trouxemos a ordem de agora."));
  assert.equal(conflito.getAttribute("role"), "alert");
  assert.ok(!um(".cda-cat-tentar", conflito), "a ordem velha saiu: nada a tentar de novo");
  assert.ok(!um(".cdk-foot", tela.element), "o rodape so existe com o que dizer: o conflito nao vai para ele");
  assert.ok(!um(".cda-cat-ordem__aviso--alerta", tela.element), "nada de aviso ambar sem triangulo");

  await click(um(".cda-cat-ordem__voltar", tela.element));
  assert.deepEqual(casa.chamadas.idas, ['{"pagina":null,"area":"produtos","categoria":null}'], "volta para Produtos (ligacao b)");
  assert.ok(casa.chamadas.irCom.at(-1)[1] === null, "sem rascunho, o voltar vai pela guarda da casa, sem jaPerguntou");
});

test("sair da Ordem com rascunho pergunta no lugar; descartar volta para Categorias com a linha da secao", async (t2) => {
  const tela = await montar(t2, PaginaOrdemDosProdutos, { pagina: "ordem", categoria: "casc3" });
  assert.equal(textoDe(um(".cda-cat-ordem__voltar", tela.element)), pt("[<] Categorias"));
  await armar();
  await click(um('[data-produto="b0"] [data-seta="descer"]', tela.element));
  /* Uma secao por vez: trocar de secao com rascunho trava, no topo, em 14 suave (nao impede vender). */
  await click(um(".cda-cat-ordem__trocar", tela.element));
  await click(tudo('[role="menuitemradio"]').find((item) => textoDe(item) === "Calzones"));
  const trava = um('.cda-cat-ordem__notas [data-inv="J7"]', tela.element);
  assert.ok(trava, "a trava aparece no topo");
  assert.equal(exato(trava), pt("Salve ou desfa[c,]a a ordem desta antes de abrir outra."));
  assert.ok(trava.classList.contains("cda-cat-ordem__aviso") && !trava.classList.contains("cda-cat-ordem__aviso--alerta"), "na letra suave da nota, nunca no ambar");
  assert.deepEqual(casa.chamadas.idas, [], "a trava nao troca de secao");
  await click(um(".cda-cat-ordem__voltar", tela.element));
  assert.deepEqual(casa.chamadas.idas, [], "com rascunho, voltar pergunta antes");
  const pergunta = um(".cdk-ask", tela.element);
  assert.ok(pergunta, "a pergunta de saida");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), t("cardapio.casa.estado.descartarPergunta"), "a frase da casa (conceito 4.11; GUIA 5.2)");
  assert.equal(exato(um("[data-manter]", pergunta)), t("cardapio.casa.estado.continuarEditando"));
  assert.ok(document.activeElement === um("[data-manter]", pergunta), "o foco em Continuar editando");
  await click(botaoCom(pergunta, dobrar(t("cardapio.casa.estado.descartar"))));
  assert.deepEqual(casa.chamadas.idas, ['{"pagina":null,"area":"categorias","categoria":"casc3"}']);
  /* A prova da guarda: a pergunta ja foi feita aqui, entao a ida diz `jaPerguntou` e a casa nao pergunta de novo. */
  const [, opcoesDoDescartar] = casa.chamadas.irCom.at(-1);
  assert.ok(opcoesDoDescartar !== null && opcoesDoDescartar.jaPerguntou === true, "o Descartar vai com jaPerguntou");
  assert.deepEqual(casa.chamadas.reorder, [], "descartar nao grava");
  await flush();
});

/* ------------------------ a previa da ordem no celular ------------------------ */

/** A secao no celular como a coluna a monta (ObjetoLoja): a vitrine da loja com a previa trocada no dado. */
function secaoNoCelular(previa, categoria) {
  const dado = dadoComPrevia(casa.data.allProducts, casa.data.groupsById, previa);
  const vitrine = montarVitrine({
    produtos: dado.produtos,
    categorias: casa.data.allCategories,
    gruposPorId: dado.gruposPorId,
    pracas: casa.data.stations,
    marca: null,
    nomes: { outros: "Outros", unica: "Cardapio" },
    agora: 0,
  });
  return vitrine.produtos.filter((produto) => produto.categoriaId === categoria).map((produto) => produto.nome);
}

test("a previa da ordem: cada troca vai ao celular na ordem da tela; sai ao desfazer, ao salvar, no 409, ao trocar de secao ou de loja e ao desmontar", async (t2) => {
  const tela = await montar(t2, PaginaOrdemDosProdutos, { pagina: "ordem", categoria: "casc3" });
  const ultima = () => casa.chamadas.previas.at(-1);
  const descerOPrimeiro = async () => {
    await armar();
    await click(um('.cda-cat-ordem__item [data-seta="descer"]', tela.element));
  };
  assert.deepEqual(casa.chamadas.previas, [], "sem rascunho, nada de previa");
  assert.deepEqual(secaoNoCelular(null, "casc3"), ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros", "Suco de Uva 1 litro"]);

  /* Cada troca vai ao celular: a secao inteira (o inativo inclusive), na ordem do rascunho. */
  await armar();
  await click(um('[data-produto="b0"] [data-seta="descer"]', tela.element));
  assert.deepEqual(ultima(), { origem: "ordem", categoria: "casc3", ids: ["b1", "b0", "b2", "b3", "b4"] });
  await armar();
  await click(um('[data-produto="b3"] [data-seta="topo"]', tela.element));
  assert.deepEqual(ultima(), { origem: "ordem", categoria: "casc3", ids: ["b3", "b1", "b0", "b2", "b4"] });
  const naLoja = ordemNaTela(tela.element).filter((nome) => nome !== "Refri de Ontem");
  assert.deepEqual(secaoNoCelular(ultima(), "casc3"), naLoja, "o celular mostra a ordem da tela (o produto fora do cardapio nao aparece na loja)");
  assert.deepEqual(naLoja, ["Suco de Uva 1 litro", "Coca-Cola 2 litros", "Coca-Cola Zero 2 litros", "Kuat 2 litros"]);
  assert.deepEqual(secaoNoCelular(ultima(), "casc0"), secaoNoCelular(null, "casc0"), "as outras secoes ficam como estao");

  /* Desfazer a ordem: a previa sai. */
  await click(botaoCom(tela.element, dobrar(t("cardapio.casa.categorias.ordem.desfazer"))));
  assert.equal(ultima(), null, "desfazer tira a previa");

  /* Salvar: a previa sai quando o servidor aceita (o celular passa a ler a ordem nova do cache). */
  await descerOPrimeiro();
  assert.equal(ultima()?.origem, "ordem");
  casa.reorder = async (corpo) => corpo.productIds.map((id, indice) => ({ ...casa.data.allProducts.find((p) => p.id === id), sortOrder: indice }));
  await click(botaoCom(tela.element, "Salvar ordem"));
  await waitFor(() => um(".cda-cat-ordem__aviso", tela.element), "salvou");
  assert.equal(ultima(), null, "salvou: a previa sai");
  assert.deepEqual(secaoNoCelular(null, "casc3"), ordemNaTela(tela.element).filter((nome) => nome !== "Refri de Ontem"), "e o celular segue o cache");

  /* O 409: a ordem de agora vence, e a previa sai. */
  await descerOPrimeiro();
  assert.equal(ultima()?.origem, "ordem");
  casa.reorder = async () => {
    throw new ApiError("conflito", 409, { code: "CONFLICT" });
  };
  await click(botaoCom(tela.element, "Salvar ordem"));
  await waitFor(() => um('[data-inv="J8"]', tela.element), "o conflito");
  assert.equal(ultima(), null, "o 409 tira a previa");

  /* Outra secao (o voltar do navegador depois do Descartar da casa): a previa sai e o rascunho nao volta. */
  const antesDaTroca = ordemNaTela(tela.element);
  await descerOPrimeiro();
  assert.equal(ultima()?.origem, "ordem");
  casa.lugar = { ...casa.lugar, categoria: "casc2" };
  await tela.render();
  assert.equal(ultima(), null, "outra secao: a previa sai");
  assert.deepEqual(casa.registrados, [], "o rascunho da secao de antes sai da casa");
  casa.lugar = { ...casa.lugar, categoria: "casc3" };
  await tela.render();
  assert.deepEqual(ordemNaTela(tela.element), antesDaTroca, "o rascunho descartado nao volta sozinho");
  assert.ok(!botaoCom(tela.element, "Salvar ordem"));

  /* Outra loja (a troca de marca ja perguntou): o rascunho e a previa saem. */
  await descerOPrimeiro();
  assert.equal(ultima()?.origem, "ordem");
  assert.deepEqual(casa.registrados, ["ordem:casc3"]);
  casa.data = { ...casa.data, lens: { enabled: true, activeBrandId: "b-dom", activeBrand: LOJAS[1], brands: LOJAS, canManage: true } };
  await tela.render();
  assert.equal(ultima(), null, "outra loja: a previa sai");
  assert.deepEqual(casa.registrados, [], "e o rascunho tambem");
  assert.deepEqual(ordemNaTela(tela.element), antesDaTroca);

  /* Fora da pagina: a previa sai. */
  await descerOPrimeiro();
  assert.equal(ultima()?.origem, "ordem");
  await tela.unmount();
  assert.equal(ultima(), null, "a pagina saiu: sem previa");
});

/* --------------- a pergunta de saida da casa, com a guarda de verdade --------------- */

const gravacaoDaCasa = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });
const rotaDaCasa = loadComponent("features/cardapio/casa/casa-rota.ts");
const PARADAS = Object.freeze({ saving: false, errorKeys: [], hasErrors: false, clearErrors: () => undefined });
const LOTE_PARADO = Object.freeze({ busy: null, errorKeys: [], hasErrors: false, clearErrors: () => undefined });
const PAGINA_PARADA = Object.freeze({ saving: false, errorKeys: [], hasErrors: false, nameOf: () => null, clearError: () => undefined });
const SEM_ENTRADAS = Object.freeze([]);
const SEM_NOMES = Object.freeze({ produtos: [], categorias: [], pracas: [], grupos: new Map() });

/**
 * A casa com a guarda de verdade: a gravacao (`useGravacaoDaCasa`, com o
 * registro dos rascunhos, a guarda de saida e `receberSaida`) e o `ir` que a
 * casa monta (`useIrPelaGuarda`); o resto e o duble de sempre. A pagina so
 * fica na tela enquanto o lugar e o dela, como na casa.
 */
function CasaComAGuarda() {
  const [tentativas] = React.useState(gravacaoDaCasa.criarTentativas);
  const raiz = React.useRef(null);
  const real = gravacaoDaCasa.useGravacaoDaCasa({
    pode: { editar: true },
    actions: PARADAS,
    catalog: PARADAS,
    bulk: LOTE_PARADO,
    pagina: PAGINA_PARADA,
    entradas: SEM_ENTRADAS,
    raiz,
    lente: null,
    tentativas,
    desfazer: async () => true,
    nomes: SEM_NOMES,
  });
  const [lugar, setLugar] = React.useState(casa.lugar);
  const lugarAgora = React.useRef(lugar);
  const irAgora = React.useCallback((destino, opcoes) => {
    casa.chamadas.idas.push(JSON.stringify(destino));
    casa.chamadas.irCom.push([destino, opcoes ?? null]);
    const depois = rotaDaCasa.lugarDoDestino(lugarAgora.current, destino);
    lugarAgora.current = depois;
    setLugar(depois);
  }, []);
  const ir = rotaDaCasa.useIrPelaGuarda(lugarAgora, irAgora, real.gravacao.andar);
  casa.gravacao = real.gravacao;
  casa.rascunhos = real.rascunhos;
  casa.ir = ir;
  casa.lugar = lugar;
  return lugar.pagina === "ordem" ? React.createElement(PaginaOrdemDosProdutos) : null;
}

async function montarComAGuarda(t2, largura) {
  casa = novaCasa();
  casa.largura = largura;
  casa.lugar = { ...rotaDaCasa.LUGAR_PADRAO, area: "categorias", pagina: "ordem", categoria: "casc3" };
  const montagem = await mount(CasaComAGuarda);
  t2.after(() => montagem.unmount());
  await armar();
  await click(um('[data-produto="b0"] [data-seta="descer"]', montagem.element));
  assert.equal(casa.rascunhos.ler().size, 1, "o rascunho da Ordem esta na casa");
  return montagem;
}

test("a pergunta de saida da casa por rascunho mora no rodape da Ordem, com a frase da casa e o foco em Continuar editando; o selo nao a desenha", async (t2) => {
  const tela = await montarComAGuarda(t2, "larga");
  /* O trilho (outro destino) com o rascunho: a guarda pergunta antes, no rodape da pagina. */
  await act(async () => casa.ir({ area: "produtos" }));
  await flush();
  assert.ok(casa.gravacao.saida === null, "o selo do resumo nao desenha a pergunta por rascunho");
  assert.equal(casa.gravacao.saidaNoLugar?.motivo, "rascunho");
  const pergunta = um(".cdk-foot--pergunta", tela.element);
  assert.ok(pergunta, "a pergunta toma o rodape da Ordem (GUIA 5.2)");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), t("cardapio.casa.estado.descartarPergunta"), "a frase da casa, a mesma do produto e do Trazer (conceito 4.11)");
  assert.equal(exato(um("[data-manter]", pergunta)), t("cardapio.casa.estado.continuarEditando"));
  assert.ok(document.activeElement === um("[data-manter]", pergunta), "o foco nasce em Continuar editando");
  assert.equal(casa.lugar.pagina, "ordem", "a pergunta vem antes: o lugar nao mudou");

  await click(um("[data-manter]", pergunta));
  assert.ok(!um(".cdk-foot--pergunta", tela.element), "Continuar editando fecha a pergunta");
  assert.ok(casa.gravacao.saidaNoLugar === null);
  assert.equal(casa.lugar.pagina, "ordem");
  assert.ok(botaoCom(tela.element, "Salvar ordem"), "o rascunho continua, com Salvar ordem");

  /* De novo, agora com Descartar: a ida pedida segue e a pagina sai. */
  await act(async () => casa.ir({ area: "produtos" }));
  await flush();
  await click(botaoCom(um(".cdk-foot--pergunta", tela.element), dobrar(t("cardapio.casa.estado.descartar"))));
  assert.deepEqual([casa.lugar.area, casa.lugar.pagina], ["produtos", null], "Descartar segue a ida pedida");
  assert.ok(!um(".cda-cat-ordem", tela.element), "a pagina saiu");
  assert.equal(casa.rascunhos.ler().size, 0, "com o rascunho");
});

test("a pergunta da casa e a do < Categorias nunca ficam juntas: a que chega fecha a outra, e a fechada nao volta sozinha", async (t2) => {
  const tela = await montarComAGuarda(t2, "larga");
  const perguntas = () => tudo(".cdk-foot--pergunta", tela.element);

  /* O "< Categorias" daqui abre a pergunta dele (a casa nao pergunta: e um gesto da pagina). */
  await click(um(".cda-cat-ordem__voltar", tela.element));
  assert.equal(perguntas().length, 1, "a pergunta do < Categorias");
  assert.ok(casa.gravacao.saidaNoLugar === null, "a da casa nao esta aberta");

  /* A da casa (o trilho) chega e toma o rodape: a daqui fecha. */
  await act(async () => casa.ir({ area: "produtos" }));
  await flush();
  assert.equal(perguntas().length, 1, "uma pergunta so na tela");
  assert.equal(casa.gravacao.saidaNoLugar?.motivo, "rascunho", "agora e a da casa");
  assert.ok(document.activeElement === um("[data-manter]", perguntas()[0]), "o foco nasce de novo em Continuar editando");

  /* Continuar editando fecha a da casa, e a do < Categorias nao reaparece no lugar dela. */
  await click(um("[data-manter]", perguntas()[0]));
  assert.equal(perguntas().length, 0, "nenhuma pergunta fica na tela");
  assert.ok(casa.gravacao.saidaNoLugar === null);
  assert.ok(botaoCom(tela.element, "Salvar ordem"), "o rascunho continua, com Salvar ordem");
  assert.equal(casa.lugar.pagina, "ordem");

  /* O caminho inverso: com a da casa aberta, o < Categorias fecha a da casa e abre a dele. */
  await act(async () => casa.ir({ area: "produtos" }));
  await flush();
  assert.equal(casa.gravacao.saidaNoLugar?.motivo, "rascunho");
  await click(um(".cda-cat-ordem__voltar", tela.element));
  assert.ok(casa.gravacao.saidaNoLugar === null, "a da casa fechou");
  assert.equal(perguntas().length, 1, "uma pergunta so: a do < Categorias");
  /* E e mesmo a daqui: Descartar volta para Categorias, com a linha da secao e `jaPerguntou` (nao segue a ida do trilho). */
  await click(botaoCom(perguntas()[0], dobrar(t("cardapio.casa.estado.descartar"))));
  assert.deepEqual([casa.lugar.area, casa.lugar.pagina, casa.lugar.categoria], ["categorias", null, "casc3"]);
  const [, opcoes] = casa.chamadas.irCom.at(-1);
  assert.ok(opcoes !== null && opcoes.jaPerguntou === true, "o Descartar daqui vai com jaPerguntou");
  assert.equal(casa.rascunhos.ler().size, 0);
});

test("no celular, como o produto aberto, o rodape da Ordem nao recebe a pergunta da casa: ela fica com a casa, no topo do palco", async (t2) => {
  const tela = await montarComAGuarda(t2, "celular");
  await act(async () => casa.ir({ area: "produtos" }));
  await flush();
  assert.equal(casa.gravacao.saida?.motivo, "rascunho", "a pergunta e a da casa (o topo do palco no celular)");
  assert.ok(casa.gravacao.saidaNoLugar === null);
  assert.ok(!um(".cdk-foot--pergunta", tela.element), "o rodape da Ordem nao a desenha");
  assert.equal(casa.lugar.pagina, "ordem");
  await act(async () => casa.gravacao.saida.ficar());
  assert.ok(casa.gravacao.saida === null);
});
