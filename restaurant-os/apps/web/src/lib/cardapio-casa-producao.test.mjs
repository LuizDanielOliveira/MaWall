import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input, loadComponent, mount, React, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * PRODUCAO (pacote P6; conceito 4.7, L1-L8, cena 5 e a tarefa "Mandar 6
 * drinks para o Bar"; plano 3, P6 "Pronto quando").
 *
 * As contas, puras (areas/producao/perguntas.ts), com os modulos de verdade:
 *   - a ordem das pracas e a padrao (`pickDefaultStation`: a primeira cozinha
 *     ligada; o `isDefault` do servidor vence quando vem), a mesma para a
 *     pilula "Padrao", a bandeja "Sem praca propria" e a pergunta;
 *   - as bandejas: uma por praca, "Sem praca propria" so quando existe (o
 *     servico fica fora; a praca apagada noutra tela cai nela);
 *   - as perguntas de desligar pela regra de `stationOffEffect` e de
 *     station-sale.js: a ultima ligada com a frase exata da conceito; a
 *     padrao, que trava os dela E passa o papel (e os sem praca propria)
 *     adiante; a comum;
 *   - mover a praca e a padrao que muda com a ordem; a praca nova no fim; o
 *     nome repetido; a entrada do Desfazer de cada pedido;
 * as frases exatas no catalogo pt-BR de verdade (e as mesmas chaves no
 * en-US), e, montado de verdade (jsdom, React real, casa falsa):
 *   - "Mandar 6 drinks para o Bar" em 10 passos: Producao, "Selecionar", 6
 *     caixas, "Mandar para...", "Mandar 6 para Bar"; um lote so da casa
 *     (`bulk.runMany` "station"), a frase do que o servidor aceitou e o
 *     Desfazer;
 *   - "Mudar tempo...": o lote de tempo com a conta no botao; a falha parcial
 *     diz quem e por que e deixa o falho marcado, com "Tentar de novo";
 *   - "Mudar de praca" de uma linha vai pelo lote da casa (nao otimista):
 *     recusada, a linha fica na bandeja com a frase e "Tentar de novo" (e nao
 *     registra a chave que a casa registra); aceita, viaja para a outra;
 *   - desligar a ultima praca ligada pergunta no lugar com a frase de
 *     station-off-effect, foco em "Manter ligada"; "Sim, desligar" grava pela
 *     acao da casa (PATCH /kitchen-stations/:id); a recusa da chave fica na
 *     cabeca e a casa tenta pela chave "catalogo:station:ID:active";
 *   - desligar a padrao com produto sem praca propria diz que os dela param e
 *     quem passa a ser a padrao; com a lente numa loja, a pergunta conta a
 *     filial e diz "em todas as lojas", pela conta unica: a cabeca da praca
 *     (`useBandejas().filial`) e a chave de Produtos (`contasDaPraca`) dizem
 *     os mesmos numeros;
 *   - um dourado por vista: a pergunta de mudar a padrao confirma em tonal e
 *     o lider continua o dourado; o lote aberto faz o lider recuar;
 *   - "Nova praca" abre a bandeja tracejada no fim da fileira e cria por
 *     dentro de `gravacao.acompanhar` (o duble do POST confere
 *     `casa.dentro`); a recusa dela entra nas falhas da casa pelo registro de
 *     verdade (`registrarFalha`, "praca:nova"): o selo diz "Nao foi salvo" e
 *     o "Tentar de novo" da pergunta de saida refaz o mesmo POST; passou,
 *     mudou o nome ou o tipo, ou fechou, a falha sai;
 *   - a largura que troca a arvore (o palco e o celular, no mesmo commit)
 *     traz a bandeja de criacao de volta aberta, com o nome, o tipo, a recusa
 *     e o selo, e o foco volta ao nome so se estava nele; "Fechar" a fecha de
 *     vez; outra visita comeca com ela fechada e sem a recusa de antes.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n): a frase lida
 * da tela e dobrada, e a acentuada exata e montada por codigo (`pt`).
 */
registerTsxHooks();

const perguntas = await import("../features/cardapio/casa/areas/producao/perguntas.ts");
const { stationOffEffect } = await import("./station-off-effect.js");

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

const LETRA = { "a~": 0xe3, "a'": 0xe1, "e'": 0xe9, "e^": 0xea, "E'": 0xc9, "o'": 0xf3, "u'": 0xfa, "c,": 0xe7, "a`": 0xe0, "a_": 0xaa, "...": 0x2026 };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]+", "g");
const dobrar = (texto) => String(texto ?? "").normalize("NFD").replace(MARCAS, "").replace(ESPACOS, " ").trim();
const textoDe = (elemento) => dobrar(elemento?.textContent ?? "");
const exato = (elemento) => String(elemento?.textContent ?? "").replace(ESPACOS, " ").trim();

/* ------------------------------ as contas -------------------------------- */

const praca = (id, name, type, sortOrder, extra = {}) => ({ id, name, type, sortOrder, isActive: true, tenantId: "t", branchId: "b", createdAt: "", updatedAt: "", ...extra });
const prod = (id, name, estacao, extra = {}) => ({
  id,
  name,
  type: "PREPARED",
  sku: null,
  description: "",
  imageUrl: null,
  priceCents: 2400,
  compareAtCents: null,
  costCents: null,
  preparationTimeMinutes: 10,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  categoryId: "cat",
  category: null,
  kitchenStationId: estacao,
  kitchenStation: null,
  builderKind: "NONE",
  tags: [],
  galleryImageUrls: [],
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt: "2026-11-01T12:00:00.000Z",
  modifierGroups: [],
  ...extra,
});

test("a ordem das pracas e a padrao: a regra do servidor, e o isDefault dele vence quando vem", () => {
  const pracas = [praca("bar", "Bar", "BAR", 1), praca("coz", "Cozinha", "KITCHEN", 2), praca("cha", "Chapa", "KITCHEN", 2)];
  assert.deepEqual(perguntas.pracasEmOrdem(pracas).map((p) => p.id), ["bar", "cha", "coz"], "posicao, depois o nome em ordem de byte");
  assert.equal(perguntas.pracaPadrao(pracas)?.id, "cha", "a primeira COZINHA ligada (o Bar vem antes, mas nao e cozinha)");
  assert.equal(perguntas.pracaPadrao(pracas.map((p) => (p.type === "KITCHEN" ? { ...p, isActive: false } : p)))?.id, "bar", "sem cozinha ligada, a primeira ligada");
  assert.equal(perguntas.pracaPadrao(pracas.map((p) => ({ ...p, isActive: false }))), null);

  assert.equal(perguntas.ehPadrao(pracas[2], pracas), true);
  assert.equal(perguntas.ehPadrao(pracas[1], pracas), false);
  const doServidor = pracas.map((p) => ({ ...p, isDefault: p.id === "coz" }));
  assert.equal(perguntas.ehPadrao(doServidor[1], doServidor), true, "o isDefault do servidor vence a regra");
  assert.equal(perguntas.padraoAtual(doServidor)?.id, "coz");
  assert.equal(perguntas.padraoAtual(pracas)?.id, "cha");
});

test("as bandejas: uma por praca, por nome; Sem praca propria so quando existe; servico fica fora", () => {
  const pracas = [praca("bar", "Bar", "BAR", 2), praca("coz", "Cozinha", "KITCHEN", 1)];
  const produtos = [
    prod("p1", "Pizza", "coz"),
    prod("p2", "Calzone", "coz", { isAvailable: false }),
    prod("p3", "Chope", "bar"),
    prod("p4", "Taxa de entrega", null, { type: "SERVICE" }),
    prod("p5", "Fora", "coz", { isActive: false }),
    prod("p6", "Batata", null),
    prod("p7", "Velho", "apagada"),
  ];
  const vende = (p) => p.isAvailable;
  const bandejas = perguntas.bandejasDaProducao({ produtos, pracas, vende });
  assert.deepEqual(
    bandejas.map((b) => [b.id, b.tipo, b.produtos.map((p) => p.id).join(","), b.vendendo, b.tipo === "praca" ? b.padrao : null]),
    [
      ["coz", "praca", "p2,p1", 1, true],
      ["bar", "praca", "p3", 1, false],
      [perguntas.BANDEJA_SEM_PRACA, "sem", "p6,p7", 2, null],
    ],
  );
  assert.equal(perguntas.bandejasDaProducao({ produtos: produtos.slice(0, 3), pracas, vende }).length, 2, "sem solto, nada de Sem praca propria");
  assert.deepEqual(perguntas.pracasDosMarcados(bandejas, new Set(["p1", "p6"])), { nomes: ["Cozinha"], semPraca: true });
});

test("as perguntas de desligar seguem station-off-effect: a ultima ligada, a padrao que passa o papel e a comum", () => {
  const cozinha = praca("coz", "Cozinha", "KITCHEN", 1);
  const bar = praca("bar", "Bar", "BAR", 2);
  const frase = (saida) => t(saida.key, saida.params);

  /* A ultima ligada: a frase de station-off-effect (LAST_ACTIVE), exata. */
  const sozinha = [cozinha, { ...bar, isActive: false }];
  assert.equal(stationOffEffect(cozinha, sozinha), "LAST_ACTIVE");
  assert.equal(
    t("cardapio.casa.producao.perguntas.desligar", { nome: "Cozinha" }) + " " + frase(perguntas.consequenciaDeDesligar(cozinha, sozinha, 34, 2)),
    pt("Desligar a pra[c,]a Cozinha? [E'] a [u']ltima pra[c,]a ligada: a loja p[u']blica fica toda esgotada, e Vender e gar[c,]om param."),
  );

  /* A padrao com produto sem praca propria: os dela param (praca desligada trava a venda, padrao
     ou nao) E os sem praca propria vao para a nova padrao. Os que param vem primeiro. */
  const duas = [cozinha, bar];
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 34, 2)), pt("Os 34 dela param de vender; os sem pra[c,]a (2) v[a~]o para Bar, a nova padr[a~]o."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 34, 1)), pt("Os 34 dela param de vender; os sem pra[c,]a (1) v[a~]o para Bar, a nova padr[a~]o."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 1, 2)), pt("O produto dela para de vender; os sem pra[c,]a (2) v[a~]o para Bar, a nova padr[a~]o."));
  /* Nenhum dela vendendo: nada para, so a troca da padrao. */
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 0, 2)), pt("Bar passa a ser a padr[a~]o: os 2 produtos sem pra[c,]a pr[o']pria v[a~]o para ela."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 0, 1)), pt("Bar passa a ser a padr[a~]o: o produto sem pra[c,]a pr[o']pria vai para ela."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(cozinha, duas, 34, 0)), pt("Os 34 produtos dela param de vender at[e'] voc[e^] ligar de novo."), "sem solto, a padrao e so mais uma");
  /* O isDefault do servidor manda: aqui a padrao e o Bar, entao desligar a Cozinha e o caso comum. */
  const doServidor = [{ ...cozinha, isDefault: false }, { ...bar, isDefault: true }];
  assert.equal(frase(perguntas.consequenciaDeDesligar(doServidor[0], doServidor, 12, 2)), pt("Os 12 produtos dela param de vender at[e'] voc[e^] ligar de novo."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(bar, duas, 1, 2)), pt("O produto dela para de vender at[e'] voc[e^] ligar de novo."));
  assert.equal(frase(perguntas.consequenciaDeDesligar(bar, duas, 0, 2)), pt("Nenhum produto dela est[a'] vendendo agora."));
});

test("mover a praca: a conta de orderPatches, o lote de catalogo e a padrao que muda com a ordem", () => {
  const pracas = [praca("coz", "Cozinha", "KITCHEN", 1), praca("bar", "Bar", "BAR", 2), praca("cha", "Chapa", "KITCHEN", 3)];
  const troca = perguntas.trocaDeOrdem(pracas, "cha", -1);
  assert.deepEqual(troca, [
    { id: "cha", before: 3, sortOrder: 2 },
    { id: "bar", before: 2, sortOrder: 3 },
  ]);
  assert.deepEqual(perguntas.itensDaTroca(troca, pracas), [
    { entity: "station", id: "cha", name: "Chapa", before: { sortOrder: 3 }, after: { sortOrder: 2 } },
    { entity: "station", id: "bar", name: "Bar", before: { sortOrder: 2 }, after: { sortOrder: 3 } },
  ]);
  assert.equal(perguntas.padraoDepoisDaTroca(pracas, troca), null, "a Cozinha continua a primeira cozinha");
  const depois = pracas.map((p) => ({ ...p, sortOrder: troca.find((x) => x.id === p.id)?.sortOrder ?? p.sortOrder }));
  assert.equal(perguntas.padraoDepoisDaTroca(depois, perguntas.trocaDeOrdem(depois, "cha", -1))?.id, "cha", "a Chapa passa a frente da Cozinha: a padrao muda (pergunta antes)");
  assert.deepEqual(perguntas.trocaDeOrdem(pracas, "coz", -1), [], "a primeira nao vai mais para a esquerda");
  assert.deepEqual(perguntas.trocaDeOrdem(pracas, "nada", 1), []);

  assert.equal(perguntas.posicaoDaNova(pracas), 4, "a praca nova nasce no fim (o servidor poria 0, no comeco)");
  assert.equal(perguntas.posicaoDaNova([]), 1);
  assert.equal(perguntas.nomeRepetido(" Bar ", pracas), true);
  assert.equal(perguntas.nomeRepetido("Bar", pracas, "bar"), false, "renomear com o mesmo nome nao e repetido");
  assert.equal(perguntas.nomeRepetido("bar", pracas), false, "o servidor compara o nome exato");
  assert.deepEqual(perguntas.tiposDoSegmentado("KITCHEN"), ["KITCHEN", "BAR"]);
  assert.deepEqual(perguntas.tiposDoSegmentado("GRILL"), ["KITCHEN", "BAR", "GRILL"], "o tipo de hoje nunca some do segmentado");
});

test("a entrada do Desfazer de cada pedido: a mais antiga depois dele, do mesmo campo ou da mesma acao (a copia de Categorias)", () => {
  const daPraca = (id, praca, after) => ({ id, catalog: { items: [{ entity: "station", id: praca, name: praca, before: {}, after }] } });
  const doLote = (id, action, produtos) => ({ id, bulk: { action, items: produtos.map((productId) => ({ productId })) } });
  const entradas = [doLote(6, "pause", ["d0", "d1"]), daPraca(5, "bar", { type: "KITCHEN" }), doLote(4, "station", ["d0", "d1"]), daPraca(3, "bar", { name: "Bar 2" })];
  /* Renomeou e depois mudou o tipo: o selo do Nome nunca mostra o Desfazer do tipo. */
  assert.equal(perguntas.entradaDepoisDe(entradas, 2, "bar", ["name"])?.id, 3);
  assert.equal(perguntas.entradaDepoisDe(entradas, 3, "bar", ["type"])?.id, 5);
  assert.equal(perguntas.entradaDepoisDe(entradas, 3, "bar", ["name"]), null);
  /* Mandou 6 para o Bar e depois pausou os mesmos: o Desfazer do envio e o do envio. */
  assert.equal(perguntas.loteDepoisDe(entradas, 2, ["d0"], "station")?.id, 4);
  assert.equal(perguntas.loteDepoisDe(entradas, 2, ["d1"], "pause")?.id, 6);
  assert.equal(perguntas.loteDepoisDe(entradas, 4, ["d0"], "station"), null);
});

function chavesDe(no, prefixo = "") {
  if (typeof no !== "object" || no === null) return [prefixo];
  return Object.entries(no).flatMap(([chave, valor]) => chavesDe(valor, prefixo ? `${prefixo}.${chave}` : chave));
}

test("as frases da conceito, exatas, no catalogo pt-BR; o en-US tem as mesmas chaves", () => {
  assert.equal(t("cardapio.casa.producao.pergunta"), "Quem prepara cada produto e em quanto tempo?");
  assert.equal(t("cardapio.casa.producao.nota"), pt("Produto sem pra[c,]a vai para a padr[a~]o (a 1[a_] cozinha ligada). Pra[c,]a desligada trava a venda."));
  assert.equal(dobrar(t("cardapio.casa.producao.ajudaTempo")), "Digite o tempo ou use " + String.fromCharCode(0x2212) + " e +. No Bar, vira o prazo do item.");
  assert.equal(t("cardapio.casa.producao.lote.quantos", { count: 6 }), "6 selecionados");
  assert.equal(t("cardapio.casa.producao.lote.mandarPara"), pt("Mandar para[...]"));
  assert.equal(t("cardapio.casa.producao.lote.mudarTempo"), pt("Mudar tempo[...]"));
  assert.equal(t("cardapio.casa.producao.lote.tempoDe", { count: 6, min: 20 }), "Mudar o tempo de 6 para 20 min");
  assert.equal(t("cardapio.casa.producao.linha.mudarPraca"), pt("Mudar de pra[c,]a"));
  assert.equal(t("cardapio.casa.producao.bandeja.contagem", { produtos: "34 produtos", vendendo: "32 vendendo" }), "34 produtos " + String.fromCharCode(0xb7) + " 32 vendendo");

  const pt1 = chavesDe(ler(catalogo, "cardapio.casa.producao")).sort();
  const en1 = chavesDe(ler(catalogoEn, "cardapio.casa.producao")).sort();
  assert.ok(pt1.length > 90, `o ramo de producao tem ${pt1.length} chaves`);
  assert.deepEqual(en1, pt1, "pt-BR e en-US com as mesmas chaves (plural _one/_other nos dois)");
  for (const chave of pt1.filter((c) => c.endsWith("_one"))) assert.ok(pt1.includes(chave.replace(/_one$/, "_other")), `${chave} sem o _other`);
});

/* ---------------------------- a casa falsa ------------------------------- */

const DRINKS = ["Aperol", "Caipirinha", "Gin Tonica", "Mojito", "Negroni", "Spritz"];
/**
 * A casa falsa. `lente` ({ id, nome, ids }) poe a lente numa loja: a tela ve
 * so os produtos dela (`products` e as vistas), e a filial tem todos.
 */
function novaCasa({ pracas, produtos, lente = null }) {
  const daLente = lente ? produtos.filter((p) => lente.ids.has(p.id)) : produtos;
  const vistas = (lista) => new Map(lista.map((p) => [p.id, { state: { state: p.isAvailable ? "SELLING" : "PAUSED" } }]));
  /* As falhas por fora (`registrarFalha`) e o "Tentar de novo" delas, nos registros de verdade da casa. */
  const tentativas = gravacaoDaCasa.criarTentativas();
  const falhasDeFora = gravacaoDaCasa.criarRegistroDeFalhas();
  /* O que a casa guarda dos campos (o nome, a recusa e a bandeja aberta sobrevivem a arvore que remonta). */
  const camposGuardados = new Map();
  const nova = {
    falhasDeFora,
    tentativas,
    camposGuardados,
    chamadas: { patch: [], runMany: [], runServer: [], marcas: [], tentativas: [], criadas: [], dentro: [], notas: [] },
    /* O POST /kitchen-stations recusado (o erro que o duble lanca), ou null. */
    falhaDaPraca: null,
    respostaDoLote: null,
    /* As recusas a vista do lote da casa ("acao:ID" e o motivo), como `useLoteDaCasa`. */
    recusasDoLote: new Map(),
    /* A recusa de um campo de catalogo: { entidade, id, campo, texto }. */
    falha: null,
    /* Quantas gravacoes por fora correm dentro de `gravacao.acompanhar` agora. */
    dentro: 0,
    segundaOnda: true,
    data: {
      lens: lente
        ? { enabled: true, activeBrandId: lente.id, brands: [{ id: "none", name: "Caserita" }, { id: lente.id, name: lente.nome }], canManage: true }
        : { enabled: false, activeBrandId: null, brands: [{ id: "none", name: "Caserita" }], canManage: true },
      products: daLente,
      allProducts: produtos,
      categories: [],
      allCategories: [],
      stations: pracas,
      groupsById: new Map(),
      views: vistas(daLente),
      sources: [],
      hasData: true,
    },
    actions: { setField: async () => true, errorOf: () => null, shortErrorOf: () => null, isPending: () => false },
    bulk: {
      enabled: true,
      busy: null,
      get errorKeys() {
        return [...nova.recusasDoLote.keys()];
      },
      errorOf: (id) => [...nova.recusasDoLote].find(([chave]) => chave.endsWith(`:${id}`))?.[1] ?? null,
      runServer: async (acao, lista) => (nova.chamadas.runServer.push([acao, lista.map((p) => p.id)]), { keepIds: [], lines: [] }),
      /* Como o lote de verdade: nada otimista; so o que passou muda (e entra no historico). */
      runMany: async (acao, lista, valor, alvo) => {
        nova.chamadas.runMany.push([acao, lista.map((p) => p.id).join(","), lista.map((p) => valor(p)).join(","), alvo]);
        const resposta = nova.respostaDoLote ? nova.respostaDoLote(lista) : { keepIds: [], lines: [] };
        const feitos = lista.filter((p) => !resposta.keepIds.includes(p.id));
        const motivo = resposta.lines.find((linha) => linha.tone === "bad")?.params?.reason ?? "";
        for (const p of lista) nova.recusasDoLote.delete(`${acao}:${p.id}`);
        for (const id of resposta.keepIds) nova.recusasDoLote.set(`${acao}:${id}`, motivo);
        if (acao === "station" && feitos.length) {
          const destino = new Map(feitos.map((p) => [p.id, valor(p)]));
          const mudar = (lista2) => lista2.map((p) => (destino.has(p.id) ? { ...p, kitchenStationId: destino.get(p.id) } : p));
          nova.data = { ...nova.data, products: mudar(nova.data.products), allProducts: mudar(nova.data.allProducts) };
        }
        nova.historico.entries = [{ id: nova.historico.entries.length + 1, kind: "bulk", bulk: { action: acao, items: feitos.map((p) => ({ productId: p.id })) }, at: Date.now(), status: "open" }, ...nova.historico.entries];
        return resposta;
      },
    },
    catalog: {
      patch: async (alvo, antes, depois, campo) => {
        nova.chamadas.patch.push([alvo.entity, alvo.id, JSON.stringify(antes), JSON.stringify(depois), campo]);
        return !(nova.falha && nova.falha.id === alvo.id && nova.falha.campo === campo);
      },
      patchMany: async () => ({ failed: [], reason: null }),
      errorOf: (entidade, id, campo) => (nova.falha && nova.falha.entidade === entidade && nova.falha.id === id && nova.falha.campo === campo ? nova.falha.texto : null),
      isPending: () => false,
      note: (rotulo, alvo) => nova.chamadas.notas.push([rotulo.key, alvo.id]),
      messageOf: () => "Sem rede agora.",
    },
    historico: { entries: [], desfazer: () => undefined },
    pode: { ver: true, editar: true, marcas: true, verEstoque: true, editarEstoque: true, verConfig: true, editarConfig: true, canais: true },
    lugar: { area: "producao", pagina: null, produto: null, categoria: null },
    chegada: { veioDe: null, foco: null },
    ir: () => undefined,
    /* A visita ao lugar (`useVisitaDoLugar`): muda a cada troca de destino, pagina ou produto, nunca com a largura. */
    coluna: { marca: null, marcar: (marca) => nova.chamadas.marcas.push(JSON.stringify(marca)), setRecolhida: () => undefined, visita: 1 },
    gravacao: {
      estado: "ok",
      /* As falhas a vista: as chaves que a area registrou por fora (como `falhas` de useGravacaoDaCasa). */
      get falhas() {
        return [...falhasDeFora.ler().keys()];
      },
      /* A casa guarda cada tentativa pela chave da falha: a pergunta de saida roda a que estiver registrada. */
      registrarTentativa: (chave, tentar) => (nova.chamadas.tentativas.push([chave, tentar]), () => undefined),
      /* A mesma composicao de useGravacaoDaCasa: a falha leva junto a tentativa dela, pela mesma chave. */
      registrarFalha: (chave, nome, tentar) => falhasDeFora.registrar(chave, nome, tentativas.registrar(chave, tentar)),
      acompanhar: async (trabalho) => {
        nova.dentro += 1;
        try {
          return await trabalho();
        } finally {
          nova.dentro -= 1;
        }
      },
    },
    rascunhos: { registrar: () => () => undefined },
    campos: {
      lerRascunho: (chave) => camposGuardados.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? camposGuardados.delete(chave) : camposGuardados.set(chave, valor)),
      focar: () => undefined,
    },
  };
  return nova;
}

let casa;
const contextoFalso = {
  useCasa: () => casa,
  useCasaSeHouver: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};
const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { ApiError } = loadComponent("lib/api-error.ts");
/* Os registros de verdade da casa (as falhas por fora e as tentativas) e a conta do selo: a casa falsa os
   compoe como useGravacaoDaCasa, e a pergunta de saida tenta de novo pelo `tentativas.rodar` de verdade. */
const gravacaoDaCasa = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });
/** O selo do resumo com as falhas de agora (a conta de verdade): "bad" e o "Nao foi salvo". */
const seloDe = (alvo) => gravacaoDaCasa.estadoDoSelo({ podeEditar: true, gravando: false, falhas: alvo.gravacao.falhas.length, rascunhos: 0 });
/** Os nomes que a pergunta de saida diz das falhas por fora. */
const nomesDaSaida = (alvo) => [...alvo.falhasDeFora.ler().values()].map((falha) => falha.nome);
/** O "Tentar de novo" da pergunta de saida: roda as tentativas das falhas a vista, uma de cada vez. */
async function tentarDaSaida(alvo) {
  await act(async () => {
    await alvo.tentativas.rodar(alvo.gravacao.falhas);
  });
  await flush();
}
const FRONTEIRAS = {
  "../../casa-contexto": contextoFalso,
  "../../casa-registro": { areaDe: (id) => ({ id, tom: "cat2", rotulo: `cardapio.casa.${id}.rotulo`, pergunta: `cardapio.casa.${id}.pergunta` }) },
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": {
    ApiError,
    api: {
      createKitchenStation: async (token, corpo) => {
        casa.chamadas.criadas.push(JSON.stringify(corpo));
        /* O POST saiu por dentro de `gravacao.acompanhar` (o selo diz "Salvando" e a saida espera)? */
        casa.chamadas.dentro.push(casa.dentro > 0);
        assert.ok(casa.dentro > 0, "o POST da praca nova saiu dentro de acompanhar");
        if (casa.falhaDaPraca) throw casa.falhaDaPraca;
        return { id: "nova", name: corpo.name, type: corpo.type, isActive: true, sortOrder: corpo.sortOrder, tenantId: "t", branchId: "b", createdAt: "", updatedAt: "" };
      },
    },
  },
  "@tanstack/react-query": { useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: async () => undefined }) },
  "react-i18next": i18nFalso,
};
const PalcoProducao = loadComponent("features/cardapio/casa/areas/producao/PalcoProducao.tsx", FRONTEIRAS).default;

window.matchMedia = (consulta) => ({ matches: false, media: consulta, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });

const COZINHA = praca("coz", "Cozinha", "KITCHEN", 1);
const BAR = praca("bar", "Bar", "BAR", 2);
function cardapioDoBar() {
  return [...DRINKS.map((nome, i) => prod(`d${i}`, nome, "coz")), prod("f1", "Pizza Grande", "coz", { preparationTimeMinutes: 25 }), prod("b1", "Chope", "bar", { preparationTimeMinutes: 5 })];
}
async function montar(t2, dados) {
  casa = novaCasa(dados);
  const montagem = await mount(PalcoProducao);
  t2.after(() => montagem.unmount());
  return montagem;
}
const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);
const botaoCom = (raiz, texto) => tudo("button", raiz).find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const bandejaDa = (raiz, id) => um(`.cda-prd-bandeja[data-praca="${id}"]`, raiz);

/* ---------------------------- o comportamento ----------------------------- */

test("Mandar 6 drinks para o Bar em 10 passos: um lote so da casa, a frase do servidor e o Desfazer", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  let passos = 1; /* 1: o destino Producao no trilho (a casa abre esta area) */
  assert.deepEqual(tudo(".cda-prd-bandeja", tela.element).map((b) => b.getAttribute("data-praca")), ["coz", "bar"], "as bandejas na ordem das pracas, sem Sem praca propria");
  assert.equal(textoDe(um(".cda-prd-cabeca__conta", bandejaDa(tela.element, "coz"))), "7 produtos " + String.fromCharCode(0xb7) + " 7 vendendo");
  assert.ok(um(".cdk-pill", bandejaDa(tela.element, "coz")), "a Cozinha tem a pilula Padrao");
  assert.ok(!um(".cdk-pill", bandejaDa(tela.element, "bar")));

  await click(botaoCom(tela.element, "Selecionar"));
  passos += 1;
  const lote = () => um(".cda-prd-lote", tela.element);
  assert.ok(lote(), "Selecionar abre a barra do lote");
  for (let i = 0; i < DRINKS.length; i += 1) {
    await click(um(`[data-produto="d${i}"] .cda-prd-linha__marcar input`, tela.element));
    passos += 1;
  }
  assert.equal(textoDe(um(".cdk-lote__quantos", lote())), "6 selecionados");
  assert.equal(textoDe(um(".cdk-lote__impacto", lote())), "6 produtos " + String.fromCharCode(0xb7) + " Cozinha", "a linha de impacto diz por onde passam");

  await click(botaoCom(lote(), "Mandar para"));
  passos += 1;
  const itens = tudo('[role="menuitemradio"]');
  assert.deepEqual(itens.map((item) => textoDe(item)), ["Mandar 6 para Cozinha", "Mandar 6 para Bar"], "cada praca com a conta");
  await click(itens[1]);
  passos += 1;
  await waitFor(() => um(".cda-prd-resultado", lote()), "o resultado aparece no lote");

  assert.equal(passos, 10, "a tarefa da conceito cabe em 10 passos");
  assert.deepEqual(casa.chamadas.runMany, [["station", "d0,d1,d2,d3,d4,d5", "bar,bar,bar,bar,bar,bar", "Bar"]], "um lote so da casa, com a praca de destino");
  assert.equal(exato(um(".cda-prd-frase", lote())), "Mandou 6 para Bar.");
  assert.ok(botaoCom(um(".cda-prd-resultado", lote()), "Desfazer"), "com o Desfazer do lote");
  assert.equal(tudo(".cda-prd-linha__marcar input", tela.element).filter((c) => c.checked).length, 0, "quem foi, sai da selecao");
});

test("Mudar tempo: o lote de tempo com a conta no botao; a falha parcial diz quem e por que e deixa o falho marcado", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  await click(botaoCom(tela.element, "Selecionar"));
  for (let i = 0; i < DRINKS.length; i += 1) await click(um(`[data-produto="d${i}"] .cda-prd-linha__marcar input`, tela.element));
  casa.respostaDoLote = () => ({ keepIds: ["d3"], lines: [{ tone: "bad", params: { reason: "o produto mudou noutra tela" } }] });

  const lote = um(".cda-prd-lote", tela.element);
  await click(botaoCom(lote, "Mudar tempo"));
  const aplicar = tudo("button").find((botao) => textoDe(botao) === "Mudar o tempo de 6 para 20 min");
  assert.ok(aplicar, "o botao diz a conta");
  assert.ok(aplicar.classList.contains("ds-btn-primary"), "o dourado da vez e o do lote");
  await click(aplicar);
  await waitFor(() => um(".cda-prd-recusa", um(".cda-prd-lote", tela.element)), "a recusa do lote aparece");

  assert.deepEqual(casa.chamadas.runMany, [["prep", "d0,d1,d2,d3,d4,d5", "20,20,20,20,20,20", "20"]]);
  const noLote = um(".cda-prd-lote", tela.element);
  assert.equal(exato(um(".cda-prd-frase", noLote)), "Mudou o tempo de 5 para 20 min.");
  assert.equal(textoDe(um(".cda-prd-recusa span", noLote)), "5 de 6 feitos. Mojito: o produto mudou noutra tela", "diz quem falhou e por que");
  assert.ok(botaoCom(um(".cda-prd-recusa", noLote), "Tentar de novo"), "com Tentar de novo");
  assert.deepEqual(
    tudo(".cda-prd-linha__marcar input", tela.element).filter((c) => c.checked).map((c) => c.closest("[data-produto]").getAttribute("data-produto")),
    ["d3"],
    "o falho continua marcado",
  );

  casa.respostaDoLote = null;
  await click(botaoCom(um(".cda-prd-recusa", noLote), "Tentar de novo"));
  await waitFor(() => !um(".cda-prd-recusa", um(".cda-prd-lote", tela.element)), "a recusa sai quando grava");
  assert.deepEqual(casa.chamadas.runMany[1], ["prep", "d3", "20", "20"], "Tentar de novo manda so o que falhou");
});

test("desligar a ultima praca ligada: a frase de station-off-effect no lugar, foco em Manter; Sim grava pela acao da casa", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, { ...BAR, isActive: false }], produtos: cardapioDoBar() });
  const cozinha = () => bandejaDa(tela.element, "coz");
  assert.ok(bandejaDa(tela.element, "bar").classList.contains("cda-prd-bandeja--desligada"), "a desligada risca, sem ambar");
  assert.equal(textoDe(um(".cda-prd-cabeca__aviso", bandejaDa(tela.element, "bar"))), "Desligada " + String.fromCharCode(0xb7) + " o produto nao vende");

  await click(um(".cda-prd-cabeca__chave input", cozinha()));
  const pergunta = um(".cdk-ask", cozinha());
  assert.ok(pergunta, "desligar pergunta antes, no lugar");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), pt("Desligar a pra[c,]a Cozinha?"));
  assert.equal(exato(um(".cdk-ask__consequencia", pergunta)), pt("[E'] a [u']ltima pra[c,]a ligada: a loja p[u']blica fica toda esgotada, e Vender e gar[c,]om param."));
  assert.equal(textoDe(document.activeElement), "Manter ligada", "o foco fica em Manter");
  await click(botaoCom(pergunta, "Manter ligada"));
  assert.deepEqual(casa.chamadas.patch, [], "Manter nao grava");

  await click(um(".cda-prd-cabeca__chave input", cozinha()));
  await click(botaoCom(um(".cdk-ask", cozinha()), "Sim, desligar"));
  await waitFor(() => casa.chamadas.patch.length === 1, "grava");
  assert.deepEqual(casa.chamadas.patch, [["station", "coz", '{"isActive":true}', '{"isActive":false}', "active"]], "PATCH /kitchen-stations/:id pela acao da casa");
});

test("desligar a padrao com produto sem praca propria diz que os dela param e quem passa a ser a padrao; a bandeja Sem praca propria diz para onde vao", async (t2) => {
  const produtos = [...cardapioDoBar(), prod("s1", "Batata Trufada", null), prod("s2", "Onion Rings", null)];
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos });
  const sem = um(".cda-prd-bandeja--sem", tela.element);
  assert.ok(sem, "a bandeja tracejada aparece porque ha solto");
  assert.equal(textoDe(um(".cda-prd-cabeca__tipo", sem)), "vao para a praca padrao, Cozinha");
  assert.equal(tudo(".cda-prd-bandeja", tela.element).length, 3);

  await click(um(".cda-prd-cabeca__chave input", bandejaDa(tela.element, "coz")));
  const pergunta = um(".cdk-ask", bandejaDa(tela.element, "coz"));
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), pt("Desligar a pra[c,]a Cozinha?"), "sem lente, a tela e a filial: nada de alcance a dizer");
  assert.equal(
    exato(um(".cdk-ask__consequencia", pergunta)),
    pt("Os 7 dela param de vender; os sem pra[c,]a (2) v[a~]o para Bar, a nova padr[a~]o."),
    "os 7 da Cozinha param (praca desligada trava a venda) e os 2 soltos vao para o Bar",
  );
  await click(botaoCom(pergunta, "Manter ligada"));
  assert.deepEqual(casa.chamadas.patch, []);
});

test("com a lente numa loja, a pergunta de desligar conta todas as lojas (a praca e da filial) e diz o alcance primeiro", async (t2) => {
  /* A Dom ve o Aperol na Cozinha e o Chope no Bar; a filial tem os 7 da Cozinha, 3 no Bar e 1 sem praca (de outra loja). */
  const produtos = [...cardapioDoBar(), prod("b2", "Chope Escuro", "bar"), prod("b3", "Caipirinha da Casa", "bar"), prod("s1", "Batata da Sabor", null)];
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos, lente: { id: "b-dom", nome: "Dom Vitorio", ids: new Set(["d0", "b1"]) } });
  assert.equal(textoDe(um(".cda-prd-cabeca__conta", bandejaDa(tela.element, "bar"))), "1 produto " + String.fromCharCode(0xb7) + " 1 vendendo", "a bandeja mostra a lente");
  assert.ok(!um(".cda-prd-bandeja--sem", tela.element), "na lente nao ha produto sem praca");

  await click(um(".cda-prd-cabeca__chave input", bandejaDa(tela.element, "bar")));
  const doBar = um(".cdk-ask", bandejaDa(tela.element, "bar"));
  assert.equal(exato(um(".cdk-ask__pergunta", doBar)), pt("Desligar a pra[c,]a Bar em todas as lojas?"), "o alcance vem primeiro");
  assert.equal(exato(um(".cdk-ask__consequencia", doBar)), pt("Os 3 produtos dela param de vender at[e'] voc[e^] ligar de novo."), "a conta e a da filial, nao a da lente (1)");
  await click(botaoCom(doBar, "Manter ligada"));

  await click(um(".cda-prd-cabeca__chave input", bandejaDa(tela.element, "coz")));
  const daCozinha = um(".cdk-ask", bandejaDa(tela.element, "coz"));
  assert.equal(
    exato(um(".cdk-ask__consequencia", daCozinha)),
    pt("Os 7 dela param de vender; os sem pra[c,]a (1) v[a~]o para Bar, a nova padr[a~]o."),
    "a padrao tambem: os 7 da filial e o solto de outra loja",
  );
  await click(botaoCom(daCozinha, "Manter ligada"));
  assert.deepEqual(casa.chamadas.patch, []);
});

test("Mudar de praca de uma linha vai pelo lote da casa: recusada, a linha fica na bandeja com a frase e Tentar de novo; aceita, viaja", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.respostaDoLote = () => ({ keepIds: ["d0"], lines: [{ key: "cardapio.bulk.failed", tone: "bad", params: { reason: "Alguem mudou o produto agora." } }] });
  const linha = () => um('[data-produto="d0"]', tela.element);
  await click(botaoCom(linha(), "Mudar de praca"));
  await click(tudo('[role="menuitemradio"]').find((item) => textoDe(item) === "Bar"));
  await waitFor(() => um(".cda-prd-recusa", linha()), "a recusa aparece na linha");
  assert.deepEqual(casa.chamadas.runMany, [["station", "d0", "bar", "Bar"]], "o lote da casa com este produto so (nao otimista)");
  assert.ok(um('.cda-prd-bandeja[data-praca="coz"] [data-produto="d0"]', tela.element), "recusada, a linha continua na bandeja de origem (a mesma montagem)");
  assert.equal(textoDe(um(".cda-prd-recusa span", linha())), "Alguem mudou o produto agora.", "a frase do servidor, na linha");
  assert.ok(um(".cda-prd-recusa > svg", linha()), "com o circulo da recusa");
  assert.ok(
    !casa.chamadas.tentativas.some(([chave]) => chave.startsWith("lote:") || chave.endsWith(":station")),
    "a linha nao registra tentativa: a casa registra a do lote (lote:station:ID), que sobrevive a linha",
  );

  casa.respostaDoLote = null;
  await click(botaoCom(um(".cda-prd-recusa", linha()), "Tentar de novo"));
  await waitFor(() => casa.chamadas.runMany.length === 2, "Tentar de novo manda de novo");
  assert.deepEqual(casa.chamadas.runMany[1], ["station", "d0", "bar", "Bar"], "o mesmo pedido");
  await tela.render();
  assert.ok(um('.cda-prd-bandeja[data-praca="bar"] [data-produto="d0"]', tela.element), "aceita, a linha viaja para a bandeja do Bar");
  assert.ok(!um(".cda-prd-recusa", tela.element), "e nenhuma recusa sobra");
});

test("a recusa da chave da praca fica na cabeca com Tentar de novo; a casa tenta pela chave catalogo:station:ID:active", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.falha = { entidade: "station", id: "bar", campo: "active", texto: "Alguem mudou a praca agora." };
  const bar = () => bandejaDa(tela.element, "bar");
  await click(um(".cda-prd-cabeca__chave input", bar()));
  await click(botaoCom(um(".cdk-ask", bar()), "Sim, desligar"));
  await waitFor(() => um(".cda-prd-cabeca .cda-prd-recusa", bar()), "a recusa aparece na cabeca");
  assert.equal(textoDe(um(".cda-prd-recusa span", bar())), "Alguem mudou a praca agora.");
  assert.deepEqual(
    casa.chamadas.tentativas.map(([chave]) => chave),
    ["catalogo:station:bar:active"],
    "registrada pela chave da falha (a que a pergunta de saida tenta), so a da praca recusada",
  );

  casa.falha = null;
  const [, tentarDaSaida] = casa.chamadas.tentativas[0];
  await act(async () => {
    await tentarDaSaida();
  });
  await flush();
  assert.equal(casa.chamadas.patch.length, 2, "o Tentar de novo da saida grava outra vez");
  assert.deepEqual(casa.chamadas.patch[1], casa.chamadas.patch[0], "o mesmo pedido: PATCH /kitchen-stations/:id com isActive false");
  await waitFor(() => !um(".cda-prd-recusa", bar()), "a recusa sai quando grava");
});

test("um dourado por vista: a pergunta de mudar a praca padrao confirma em tonal e o lider Nova praca continua o dourado; o lote aberto faz o lider recuar", async (t2) => {
  const CHAPA = praca("cha", "Chapa", "KITCHEN", 2);
  const tela = await montar(t2, { pracas: [COZINHA, CHAPA, { ...BAR, sortOrder: 3 }], produtos: cardapioDoBar() });
  const lider = () => um(".cda-prd-cabeca-da-area__nova", tela.element);
  assert.ok(lider().classList.contains("ds-btn-primary"), "sem tarefa aberta, o lider e o dourado");
  await click(botaoCom(bandejaDa(tela.element, "cha"), "Editar"));
  await click(botaoCom(bandejaDa(tela.element, "cha"), "Mover para a esquerda"));
  const pergunta = um(".cdk-ask", bandejaDa(tela.element, "cha"));
  assert.ok(pergunta, "a Chapa antes da Cozinha troca a padrao: pergunta antes");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), pt("Mudar a pra[c,]a padr[a~]o?"));
  const sim = botaoCom(pergunta, "Sim, mudar");
  assert.ok(sim && sim.classList.contains("ds-btn-secondary"), "o confirmar sem perigo e tonal (nao toma o dourado)");
  assert.ok(lider().classList.contains("ds-btn-primary"), "com a pergunta aberta, o lider continua o dourado");
  assert.equal(tudo(".ds-btn-primary", tela.element).length, 1, "um dourado por vista: o lider");
  await click(botaoCom(pergunta, "Manter"));
  assert.ok(!um(".cdk-ask", bandejaDa(tela.element, "cha")), "Manter fecha a pergunta");
  assert.ok(lider().classList.contains("ds-btn-primary"));

  /* O lote e a tarefa local com o dourado da vez: o lider recua para tonal enquanto ele esta aberto. */
  const selecionar = () => um(".cda-prd-cabeca-da-area__selecionar", tela.element);
  await click(selecionar());
  assert.ok(lider().classList.contains("ds-btn-secondary"), "com o lote aberto, o lider recua para tonal");
  await click(selecionar());
  assert.ok(lider().classList.contains("ds-btn-primary"), "fechou o lote, o lider volta a ser o dourado");
});

test("Nova praca abre a bandeja tracejada no fim da fileira e cria por dentro de gravacao.acompanhar", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  const quadro = um(".cda-prd-quadro", tela.element);
  assert.ok(quadro.lastElementChild.classList.contains("cda-prd-bandeja--nova"), "a bandeja de criacao e a ultima do quadro (o fim da fileira)");
  assert.equal(quadro.getAttribute("data-bandejas"), "3", "e conta como mais uma bandeja na grade lado a lado");
  assert.ok(!um(".cda-prd-topo .cda-prd-bandeja--nova", tela.element), "nada de faixa no topo");
  const campo = um('[data-campo="producao.nova"]', tela.element);
  assert.ok(document.activeElement === campo, "o foco vai ao nome (e traz a bandeja a vista)");
  assert.equal(textoDe(um(".cda-prd-nova__rotulo", tela.element)), "Nome da praca");

  await input(campo, "Chapa");
  await click(botaoCom(um(".cda-prd-bandeja--nova", tela.element), "Criar"));
  await waitFor(() => um(".cda-prd-nova__criou", tela.element), "a frase da praca criada");
  assert.deepEqual(casa.chamadas.criadas, ['{"name":"Chapa","type":"KITCHEN","isActive":true,"sortOrder":3}'], "depois de todas, ligada, com o tipo");
  assert.deepEqual(casa.chamadas.dentro, [true], "o POST saiu por dentro de gravacao.acompanhar (o selo diz Salvando e a saida espera)");
  assert.equal(textoDe(um(".cda-prd-nova__criou", tela.element)), "Criou Chapa. Escreva a proxima ou feche.");
  assert.deepEqual(casa.chamadas.notas, [["cardapio.casa.producao.historico.criou", "nova"]], "entra no historico, sem Desfazer");
  assert.deepEqual(casa.gravacao.falhas, [], "passou de primeira: nada no selo");
});

test("Nova praca recusada: a recusa na bandeja acende o selo (praca:nova) com o nome digitado; o Tentar de novo da saida refaz o mesmo POST e, passando, a falha sai", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.falhaDaPraca = new Error("sem rede");
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  const nova = () => um(".cda-prd-bandeja--nova", tela.element);
  await input(um('[data-campo="producao.nova"]', tela.element), "Grelha");
  await click(tudo('[role="radio"]', nova()).find((botao) => textoDe(botao) === "Bar"));
  await click(botaoCom(nova(), "Criar"));
  await waitFor(() => um(".cda-prd-recusa", nova()), "a recusa aparece na bandeja");
  assert.equal(textoDe(um(".cda-prd-recusa span", nova())), "Sem rede agora.", "a frase do servidor, no lugar");
  assert.ok(botaoCom(um(".cda-prd-recusa", nova()), "Tentar de novo"), "com Tentar de novo");
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"], "e nas falhas da casa, pela chave do contrato");
  assert.equal(seloDe(casa), "bad", "o selo diz Nao foi salvo, nunca Tudo salvo ao lado da recusa");
  assert.deepEqual(nomesDaSaida(casa), ["Grelha"], "a pergunta de saida diz o nome digitado");

  /* O "Tentar de novo" da pergunta de saida: o mesmo POST. */
  casa.falhaDaPraca = null;
  await tentarDaSaida(casa);
  const corpo = '{"name":"Grelha","type":"BAR","isActive":true,"sortOrder":3}';
  assert.deepEqual(casa.chamadas.criadas, [corpo, corpo], "o Tentar de novo da saida refaz o mesmo POST (o mesmo nome e o mesmo tipo)");
  assert.deepEqual(casa.chamadas.dentro, [true, true], "os dois por dentro de gravacao.acompanhar");
  assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
  assert.equal(seloDe(casa), "ok");
  assert.equal(textoDe(um(".cda-prd-nova__criou", tela.element)), "Criou Grelha. Escreva a proxima ou feche.");
  assert.ok(!um(".cda-prd-recusa", nova()), "e a recusa sai do lugar");
});

test("Nova praca: a recusa sai do selo quando sai do lugar (mudar o nome ou o tipo) e no Fechar; o nome curto e daqui e nunca vai ao selo", async (t2) => {
  const tela = await montar(t2, { pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.falhaDaPraca = new Error("sem rede");
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  const nova = () => um(".cda-prd-bandeja--nova", tela.element);
  const campo = () => um('[data-campo="producao.nova"]', tela.element);
  const criarRecusada = async () => {
    await click(botaoCom(nova(), "Criar"));
    await waitFor(() => um(".cda-prd-recusa", nova()), "a recusa aparece na bandeja");
  };
  /* O nome curto e recusado aqui, sem ir ao servidor: nada no selo. */
  await input(campo(), "C");
  await click(botaoCom(nova(), "Criar"));
  assert.equal(textoDe(um(".cda-prd-recusa span", nova())), "O nome precisa de pelo menos 2 letras.");
  assert.deepEqual(casa.chamadas.criadas, []);
  assert.deepEqual(casa.gravacao.falhas, [], "o nome curto nao e gravacao: fica fora do selo");
  /* Recusada pelo servidor; mudar o nome tira a recusa do lugar e do selo. */
  await input(campo(), "Chapa");
  await criarRecusada();
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"]);
  await input(campo(), "Chapa 2");
  assert.ok(!um(".cda-prd-recusa", nova()));
  assert.deepEqual(casa.gravacao.falhas, [], "mudou o nome: a recusa saiu do lugar e do selo");
  /* Mudar o tipo, o mesmo. */
  await criarRecusada();
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"]);
  await click(tudo('[role="radio"]', nova()).find((botao) => textoDe(botao) === "Bar"));
  assert.deepEqual(casa.gravacao.falhas, [], "mudou o tipo: o mesmo");
  /* Fechar a bandeja solta. */
  await criarRecusada();
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"]);
  await click(botaoCom(nova(), "Fechar"));
  assert.ok(!nova(), "a bandeja fechou");
  assert.deepEqual(casa.gravacao.falhas, [], "Fechar: a falha sai");
  /* Reaberta na mesma visita: a recusa que o Fechar soltou nao volta (nem o nome). */
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  assert.ok(nova() && !um(".cda-prd-recusa", nova()), "reaberta, sem a recusa de antes");
  assert.ok(campo().value === "", "e sem o nome de antes");
  assert.deepEqual(casa.gravacao.falhas, []);
});

test("Nova praca: a area que sai (desmonta) com a recusa a vista solta a falha", async () => {
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  const tela = await mount(PalcoProducao);
  casa.falhaDaPraca = new Error("sem rede");
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  await input(um('[data-campo="producao.nova"]', tela.element), "Grelha");
  await click(botaoCom(um(".cda-prd-bandeja--nova", tela.element), "Criar"));
  await waitFor(() => um(".cda-prd-bandeja--nova .cda-prd-recusa", tela.element), "a recusa aparece na bandeja");
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"]);
  await tela.unmount();
  assert.deepEqual(casa.gravacao.falhas, [], "a area saiu (outro destino): a falha sai com a bandeja");
});

/* O palco e o celular no mesmo grafo, com a MESMA NovaPraca (como no app): a casa desenha o palco acima
   de 767 e o celular ate 767, e trocar a largura troca a arvore num commit so. */
const NovaPracaDoApp = loadComponent("features/cardapio/casa/areas/producao/NovaPraca.tsx", FRONTEIRAS);
const COM_A_MESMA_NOVA = { ...FRONTEIRAS, "./NovaPraca": NovaPracaDoApp };
const PalcoDaLargura = loadComponent("features/cardapio/casa/areas/producao/PalcoProducao.tsx", COM_A_MESMA_NOVA).default;
const CelularDaLargura = loadComponent("features/cardapio/casa/areas/producao/CelularProducao.tsx", COM_A_MESMA_NOVA).default;
const Largura = ({ celular }) => React.createElement(celular ? CelularDaLargura : PalcoDaLargura);

test("a largura que troca a arvore (o palco e o celular) traz a bandeja de criacao de volta aberta, com o nome, o tipo, a recusa e o selo; o Tentar de novo da saida refaz o mesmo POST", async (t2) => {
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  const tela = await mount(Largura, { celular: false });
  t2.after(() => tela.unmount());
  casa.falhaDaPraca = new Error("sem rede");
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  const nova = () => um(".cda-prd-bandeja--nova", tela.element);
  const campo = () => um('[data-campo="producao.nova"]', tela.element);
  await input(campo(), "Grelha");
  await click(tudo('[role="radio"]', nova()).find((botao) => textoDe(botao) === "Bar"));
  await click(botaoCom(nova(), "Criar"));
  await waitFor(() => um(".cda-prd-recusa", nova()), "a recusa aparece na bandeja");
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"]);
  /* A pessoa segue no nome quando a janela cruza 767 (girar o celular, encolher a janela). */
  await act(async () => {
    campo().focus();
  });

  await tela.render({ celular: true });
  assert.ok(um(".cda-prd-celular", tela.element), "agora e o celular");
  assert.ok(nova(), "a bandeja de criacao volta aberta: mora na casa nesta visita");
  assert.ok(campo().value === "Grelha", "com o nome digitado");
  const bar = tudo('[role="radio"]', nova()).find((botao) => textoDe(botao) === "Bar");
  assert.equal(bar.getAttribute("aria-checked"), "true", "e o tipo que ela mandou");
  assert.equal(textoDe(um(".cda-prd-recusa span", nova())), "Sem rede agora.", "a recusa volta ao lugar");
  assert.ok(botaoCom(um(".cda-prd-recusa", nova()), "Tentar de novo"), "com Tentar de novo");
  assert.deepEqual(casa.gravacao.falhas, ["praca:nova"], "e ao selo: nunca Tudo salvo depois da falha");
  assert.equal(seloDe(casa), "bad");
  assert.deepEqual(nomesDaSaida(casa), ["Grelha"], "a pergunta de saida diz o nome");
  assert.ok(document.activeElement === campo(), "o foco estava no nome e volta a ele");

  /* O "Tentar de novo" da pergunta de saida, ja no celular: o mesmo POST. */
  casa.falhaDaPraca = null;
  await tentarDaSaida(casa);
  const corpo = '{"name":"Grelha","type":"BAR","isActive":true,"sortOrder":3}';
  assert.deepEqual(casa.chamadas.criadas, [corpo, corpo], "o mesmo nome e o mesmo tipo");
  assert.deepEqual(casa.chamadas.dentro, [true, true], "os dois por dentro de gravacao.acompanhar");
  assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
  assert.equal(casa.camposGuardados.has("producao.nova.recusa"), false, "e a recusa sai da casa");

  /* De volta ao palco: a bandeja segue aberta para a proxima, sem a recusa que ja passou. */
  await tela.render({ celular: false });
  assert.ok(um(".cda-prd-quadro:not(.cda-prd-quadro--pilha)", tela.element) && nova(), "o palco, com a bandeja aberta");
  assert.ok(campo().value === "", "o nome saiu com a praca criada");
  assert.ok(!um(".cda-prd-recusa", nova()), "sem a recusa de antes");
  assert.deepEqual(casa.gravacao.falhas, []);
});

test("a bandeja que volta pela largura so toma o foco se ele estava no nome; Fechar a fecha de vez", async (t2) => {
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  const tela = await mount(Largura, { celular: false });
  t2.after(() => tela.unmount());
  await click(um(".cda-prd-cabeca-da-area__nova", tela.element));
  const campo = () => um('[data-campo="producao.nova"]', tela.element);
  assert.ok(document.activeElement === campo(), "aberta agora, o foco vai ao nome");
  await input(campo(), "Chapa");
  /* O foco sai do nome (a pessoa foi a outra parte da tela): a troca de largura nao o puxa de volta
     (no celular, o teclado nao sobe sozinho). */
  await act(async () => {
    um(".cda-prd-cabeca-da-area__selecionar", tela.element).focus();
  });
  await tela.render({ celular: true });
  assert.ok(campo() && campo().value === "Chapa", "a bandeja volta aberta, com o nome");
  assert.ok(document.activeElement !== campo(), "sem o foco no nome antes, a bandeja que voltou nao o toma");
  await click(botaoCom(um(".cda-prd-bandeja--nova", tela.element), "Fechar"));
  assert.ok(!um(".cda-prd-bandeja--nova", tela.element), "fechou");
  await tela.render({ celular: false });
  assert.ok(!um(".cda-prd-bandeja--nova", tela.element), "fechada de proposito, a largura nao a reabre");
  assert.equal(casa.camposGuardados.has("producao.nova.aberta"), false);
  assert.equal(casa.camposGuardados.has("producao.nova.nome"), false, "e o nome sai com ela");
});

test("outra visita (sair da area e voltar): a bandeja comeca fechada e a recusa de antes nao volta, nem ao selo", async () => {
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  const antes = await mount(PalcoProducao);
  casa.falhaDaPraca = new Error("sem rede");
  await click(um(".cda-prd-cabeca-da-area__nova", antes.element));
  await input(um('[data-campo="producao.nova"]', antes.element), "Grelha");
  await click(botaoCom(um(".cda-prd-bandeja--nova", antes.element), "Criar"));
  await waitFor(() => um(".cda-prd-bandeja--nova .cda-prd-recusa", antes.element), "a recusa aparece na bandeja");
  await antes.unmount();
  assert.deepEqual(casa.gravacao.falhas, [], "a area saiu: a falha sai com a bandeja");
  casa.coluna = { ...casa.coluna, visita: 2 };
  const depois = await mount(PalcoProducao);
  try {
    assert.ok(!um(".cda-prd-bandeja--nova", depois.element), "outra visita: a bandeja comeca fechada");
    await click(um(".cda-prd-cabeca-da-area__nova", depois.element));
    const nova = um(".cda-prd-bandeja--nova", depois.element);
    assert.ok(um('[data-campo="producao.nova"]', nova).value === "Grelha", "o nome digitado continua na casa, como antes");
    assert.ok(!um(".cda-prd-recusa", nova), "mas a recusa de antes nao volta");
    assert.deepEqual(casa.gravacao.falhas, [], "nem ao selo");
    assert.equal(casa.camposGuardados.has("producao.nova.recusa"), false, "e sai da casa");
  } finally {
    await depois.unmount();
  }
});

test("a recusa da praca nova guardada na casa: so a desta visita e so com a forma certa", () => {
  const recusa = { texto: "Ja existe uma estacao com esse nome", envio: { nome: "Grelha", tipo: "BAR" } };
  const guardada = perguntas.guardarRecusaDaNova(3, recusa);
  assert.deepEqual(perguntas.lerRecusaDaNova(guardada, 3), recusa);
  assert.equal(perguntas.lerRecusaDaNova(guardada, 4), null, "de outra visita nao volta");
  assert.equal(perguntas.lerRecusaDaNova(undefined, 3), null);
  assert.equal(perguntas.lerRecusaDaNova("{nao e json", 3), null);
  assert.equal(perguntas.lerRecusaDaNova(JSON.stringify({ visita: 3, texto: "x", envio: { nome: "", tipo: "BAR" } }), 3), null, "sem o nome nao volta");
  assert.equal(perguntas.lerRecusaDaNova(JSON.stringify({ visita: 3, texto: "", envio: { nome: "Grelha", tipo: "BAR" } }), 3), null, "sem a frase nao volta");
  assert.equal(perguntas.lerRecusaDaNova(JSON.stringify({ visita: 3, texto: "x" }), 3), null, "sem o envio nao volta");
});

const publicoDaProducao = loadComponent("features/cardapio/casa/areas/producao/publico.ts");
const usoDaProducao = loadComponent("features/cardapio/casa/areas/producao/use-producao.ts", FRONTEIRAS);

test("uma conta so: a cabeca da praca (useBandejas().filial) e a chave da praca em Produtos (contasDaPraca) dizem os mesmos numeros, sem lente e com a lente numa loja", async () => {
  /* A filial: 7 vendendo na Cozinha; no Bar, 2 vendendo e 1 pausado; 1 sem praca propria. A Dom ve o Aperol e o Chope. */
  const produtos = [...cardapioDoBar(), prod("b2", "Chope Escuro", "bar"), prod("b3", "Caipirinha da Casa", "bar", { isAvailable: false }), prod("s1", "Batata da Sabor", null)];
  const casos = [
    { lente: null, esperado: [7, 2, 1, false] },
    { lente: { id: "b-dom", nome: "Dom Vitorio", ids: new Set(["d0", "b1"]) }, esperado: [7, 2, 1, true] },
  ];
  for (const { lente, esperado } of casos) {
    casa = novaCasa({ pracas: [COZINHA, BAR], produtos, lente });
    let filial = null;
    const Sonda = () => {
      filial = usoDaProducao.useBandejas().filial;
      return null;
    };
    const vista = await mount(Sonda);
    const rotulo = lente ? "com a lente na Dom" : "sem lente";
    assert.deepEqual([filial.vendendo.get("coz"), filial.vendendo.get("bar"), filial.soltos, filial.recortada], esperado, `${rotulo}: a filial inteira, nunca a lente`);
    for (const id of ["coz", "bar", "nenhuma"]) {
      assert.deepEqual(
        publicoDaProducao.contasDaPraca(casa.data, id),
        { vendendo: filial.vendendo.get(id) ?? 0, soltos: filial.soltos, todasAsLojas: filial.recortada },
        `${rotulo}, ${id}: a chave de Produtos diz o mesmo que a cabeca da Producao`,
      );
    }
    await vista.unmount();
  }
});

/* ------------------------- a chegada da busca ------------------------- */

/*
 * A busca do cardapio (grupo PRACAS) chega com o foco "producao.nome:ID": a
 * cabeca da praca abre (o Nome so existe aberta) e a bandeja vem a vista; a
 * casa foca o Nome (focarCampo, que espera o campo nascer: fora daqui).
 * Prova de mutacao (rodada em 30/11; cada uma derruba o teste dito):
 *   - sem `useChegadaDaPraca(...)` no palco: o 1o teste para em "a bandeja
 *     pedida vem a vista" (nada abre, nada rola);
 *   - sem a guarda `PRACAS_ATENDIDAS.has(chegada)`: o 2o teste reabre o Bar
 *     quando a praca sai e volta nos dados ("fechada pela pessoa, fica");
 *   - o registro das atendidas por componente (um useRef, nao o modulo): o
 *     4o teste reabre o Bar quando a largura troca a arvore ("a largura nao
 *     revive a chegada");
 *   - sem o `existe` (atender a praca que ainda nao chegou): o 2o teste para
 *     em "o Bar chegou e vem a vista" (a chegada ja foi gasta no vazio);
 *   - `behavior` fixo em "smooth": o 1o teste cai no modo leve ("auto");
 *   - sem o `useChegadaDaPraca(...)` no celular: o 3o teste para na espera.
 */

/** O jsdom nao rola: cada scrollIntoView fica gravado (quem pediu e como), e o original volta no fim. */
function gravarRolagens(t2) {
  const antes = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  const rolagens = [];
  HTMLElement.prototype.scrollIntoView = function (opcoes) {
    rolagens.push({ alvo: this, opcoes });
  };
  t2.after(() => {
    if (antes) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", antes);
    else delete HTMLElement.prototype.scrollIntoView;
  });
  return rolagens;
}
/** Espera o quadro de animacao (o jsdom visual roda a uns 16 ms) sem nada a conferir no meio. */
const esperar = (ms) =>
  act(async () => {
    await new Promise((pronto) => setTimeout(pronto, ms));
  });
const chegadaNo = (foco) => ({ veioDe: null, foco });

test("a busca chega numa praca (producao.nome:ID): a cabeca dela abre, a bandeja vem a vista e o Nome nasce para a casa focar; cada chegada abre uma vez", async (t2) => {
  const rolagens = gravarRolagens(t2);
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.chegada = chegadaNo("producao.nome:bar");
  const tela = await mount(PalcoProducao);
  t2.after(() => tela.unmount());
  const nome = (id) => um(`[data-campo="producao.nome:${id}"]`, tela.element);
  const editar = (id) => um(".cda-prd-cabeca__editar", bandejaDa(tela.element, id));

  await waitFor(() => rolagens.length > 0, "a bandeja pedida vem a vista");
  assert.ok(nome("bar"), "a cabeca do Bar abriu: o campo Nome que a casa foca existe");
  assert.equal(editar("bar").getAttribute("aria-expanded"), "true");
  assert.equal(editar("coz").getAttribute("aria-expanded"), "false", "so a praca pedida abre");
  assert.equal(rolagens.length, 1, "uma rolagem por chegada");
  assert.ok(rolagens[0].alvo === bandejaDa(tela.element, "bar"), "rola ate a bandeja do Bar ([data-praca=bar])");
  assert.equal(rolagens[0].opcoes.block, "start", "a bandeja do comeco: a cabeca com o Nome a vista");
  assert.equal(rolagens[0].opcoes.behavior, "smooth", "com movimento, rola macio");

  /* A pessoa fecha: a mesma chegada nao reabre (a tela redesenha, os dados relidos). */
  await click(botaoCom(bandejaDa(tela.element, "bar"), "Fechar"));
  assert.ok(!nome("bar"), "fechou");
  await tela.render();
  await esperar(50);
  assert.ok(!nome("bar"), "a mesma chegada nao reabre o que a pessoa fechou");
  assert.equal(rolagens.length, 1, "nem rola de novo");

  /* A chegada nova (outro resultado, com Producao ja na tela): abre a outra, no modo leve rola seco. */
  document.documentElement.setAttribute("data-ros-power", "lite");
  t2.after(() => document.documentElement.removeAttribute("data-ros-power"));
  casa.chegada = chegadaNo("producao.nome:coz");
  await tela.render();
  await waitFor(() => rolagens.length === 2, "a Cozinha vem a vista");
  assert.ok(nome("coz") && !nome("bar"), "abre a Cozinha (uma cabeca aberta por vez)");
  assert.ok(rolagens[1].alvo === bandejaDa(tela.element, "coz"));
  assert.equal(rolagens[1].opcoes.behavior, "auto", "no modo leve (e no movimento reduzido), seco");

  /* Praca que nao existe, ou outro foco: nada abre, nada rola. */
  await click(botaoCom(bandejaDa(tela.element, "coz"), "Fechar"));
  for (const foco of ["producao.nome:sumiu", "producao.nome:", "producao.tipo:bar", "complementos.opcao:bar"]) {
    casa.chegada = chegadaNo(foco);
    await tela.render();
    await esperar(40);
    assert.equal(tudo(".cda-prd-cabeca--aberta", tela.element).length, 0, `${foco}: nenhuma cabeca abre`);
    assert.equal(rolagens.length, 2, `${foco}: nada rola`);
  }
});

test("a chegada antes da praca existir espera por ela; a praca fechada pela pessoa que some e volta nos dados nao reabre", async (t2) => {
  const rolagens = gravarRolagens(t2);
  casa = novaCasa({ pracas: [COZINHA], produtos: cardapioDoBar() });
  casa.chegada = chegadaNo("producao.nome:bar");
  const tela = await mount(PalcoProducao);
  t2.after(() => tela.unmount());
  const nome = () => um('[data-campo="producao.nome:bar"]', tela.element);
  await esperar(40);
  assert.ok(!bandejaDa(tela.element, "bar") && rolagens.length === 0, "o Bar ainda nao chegou: nada abre, nada rola");

  /* O Bar chega do servidor (a lista de pracas relida): a chegada que esperava abre e rola. */
  casa.data = { ...casa.data, stations: [COZINHA, BAR] };
  await tela.render();
  await waitFor(() => rolagens.length === 1, "o Bar chegou e vem a vista");
  assert.ok(nome(), "a cabeca do Bar abriu");
  assert.ok(rolagens[0].alvo === bandejaDa(tela.element, "bar"));

  /* Fechada pela pessoa; o Bar some e volta nos dados com a mesma chegada: fica fechada. */
  await click(botaoCom(bandejaDa(tela.element, "bar"), "Fechar"));
  casa.data = { ...casa.data, stations: [COZINHA] };
  await tela.render();
  casa.data = { ...casa.data, stations: [COZINHA, BAR] };
  await tela.render();
  await esperar(50);
  assert.ok(bandejaDa(tela.element, "bar"), "o Bar voltou");
  assert.ok(!nome(), "fechada pela pessoa, fica: a chegada ja foi atendida");
  assert.equal(rolagens.length, 1, "e nao rola de novo");
});

test("no celular a mesma chegada abre a praca e traz a secao a vista", async (t2) => {
  const rolagens = gravarRolagens(t2);
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.chegada = chegadaNo("producao.nome:bar");
  const tela = await mount(CelularDaLargura);
  t2.after(() => tela.unmount());
  await waitFor(() => rolagens.length > 0, "a secao do Bar vem a vista");
  assert.ok(um(".cda-prd-celular", tela.element), "e o celular");
  assert.ok(um('[data-campo="producao.nome:bar"]', tela.element), "a cabeca do Bar abriu");
  assert.ok(rolagens[0].alvo === bandejaDa(tela.element, "bar"));
});

/* O palco e o celular com o MESMO chegada-da-praca (como no app, um modulo so): as chegadas atendidas
   moram no modulo, e a arvore que remonta pela largura le o mesmo registro. */
const chegadaDaPracaDoApp = loadComponent("features/cardapio/casa/areas/producao/chegada-da-praca.ts");
const COM_A_MESMA_CHEGADA = { ...COM_A_MESMA_NOVA, "./chegada-da-praca": chegadaDaPracaDoApp };
const PalcoDaChegada = loadComponent("features/cardapio/casa/areas/producao/PalcoProducao.tsx", COM_A_MESMA_CHEGADA).default;
const CelularDaChegada = loadComponent("features/cardapio/casa/areas/producao/CelularProducao.tsx", COM_A_MESMA_CHEGADA).default;
const LarguraDaChegada = ({ celular }) => React.createElement(celular ? CelularDaChegada : PalcoDaChegada);

test("a largura que troca a arvore com a mesma chegada nao reabre a praca que a pessoa fechou, nem rola de novo", async (t2) => {
  const rolagens = gravarRolagens(t2);
  casa = novaCasa({ pracas: [COZINHA, BAR], produtos: cardapioDoBar() });
  casa.chegada = chegadaNo("producao.nome:bar");
  const tela = await mount(LarguraDaChegada, { celular: false });
  t2.after(() => tela.unmount());
  const nome = () => um('[data-campo="producao.nome:bar"]', tela.element);
  await waitFor(() => rolagens.length === 1, "o Bar vem a vista no palco");
  assert.ok(nome(), "a cabeca do Bar abriu no palco");

  /* A pessoa fecha o Bar; a janela cruza 767 (a casa troca o palco pelo celular): a mesma chegada. */
  await click(botaoCom(bandejaDa(tela.element, "bar"), "Fechar"));
  assert.ok(!nome(), "fechou");
  await tela.render({ celular: true });
  await esperar(50);
  assert.ok(um(".cda-prd-celular", tela.element), "agora e o celular");
  assert.ok(!nome(), "a largura nao revive a chegada: o Bar fica fechado");
  assert.equal(rolagens.length, 1, "e nada rola de novo");

  /* E de volta ao palco, o mesmo. */
  await tela.render({ celular: false });
  await esperar(50);
  assert.ok(!nome(), "de volta ao palco, fechado");
  assert.equal(rolagens.length, 1);

  /* Uma chegada nova, ja no palco: abre e rola. */
  casa.chegada = chegadaNo("producao.nome:bar");
  await tela.render({ celular: false });
  await waitFor(() => rolagens.length === 2, "a chegada nova traz o Bar de novo");
  assert.ok(nome(), "a chegada nova abre o Bar");
});
