import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { sectionAllowsAction, sectionAllowsQuery } from "./section-access.js";
import { act, click, deferred, flush, input, loadComponent, mount, React, waitFor } from "./test-support/component-harness.mjs";

/* O React Query de verdade (o mesmo que o harness carrega): o passo a passo grava por useMutation. */
const { QueryClient, QueryClientProvider } = createRequire(import.meta.url)("@tanstack/react-query");

/**
 * CUSTO E NOTA FISCAL (pacote P8; conceito 5.2, 5.3 e 4.11; plano 3, P8).
 *
 * As contas, com os modulos de verdade da area e o catalogo pt-BR de verdade:
 *   - o custo pela autoridade unica (a ficha vence o digitado) e a margem
 *     sobre o preco: o X-Frangao de R$ 34,90 com a ficha de R$ 11,28 da
 *     "Margem de R$ 23,62 por venda (68 %)." (o exemplo da conceito);
 *   - a ficha: 0,08 kg aparece em 80 g; o digitado com mais de 3 casas e
 *     arredondado e dito ("O sistema guarda ate 3 casas: fica 0,125 kg.");
 *     o corpo do PUT vai na unidade do insumo; quantidade zero, insumo
 *     desligado e repetido barram antes do servidor; numa marca, so os
 *     insumos dela e os da operacao;
 *   - os codigos: o que herda, o proprio e o que falta pelo regime; o NCM
 *     lido em 2106.90.90;
 * e, montado de verdade (jsdom), o comportamento:
 *   - cada linha de permissao da tabela 4.11 (estoque, configuracoes, outra
 *     filial): o que sai, o que fica em leitura e a frase exata; as duas de
 *     so leitura tambem a partir do cargo cru (as permissoes passam pelas
 *     contas do painel, `section-access.js`, e da casa, `podeDaCasa`);
 *   - a ficha que nao grava sozinha: o rascunho entra na casa, "Salvar
 *     ficha" confere o conflito antes, a frase do resultado sai da resposta;
 *     a recusa fica no lugar, e "Tentar de novo" so quando repetir ajuda;
 *     o salvar inteiro (a leitura de agora inclusa) passa por `acompanhar`,
 *     e quem sai do produto no meio da leitura nao grava;
 *   - o rascunho da ficha e dos codigos mora na casa (plano 2.3): o bloco
 *     que remonta na mesma visita (a largura) traz o texto e o resumo de
 *     volta; outra visita comeca do servidor; o foco tambem volta;
 *   - os codigos: "Mudar so neste", a recusa campo a campo, "Voltar a
 *     herdar tudo" que pergunta no lugar; a lista fechada se nomeia pelo
 *     rotulo e pelo valor (`aria-labelledby`, a costura i);
 *   - o codigo (SKU) e o custo gravam pela acao de sempre (`setField`);
 *   - "Copiar da original" so na copia desta visita, com as duas leituras e
 *     os dois PUT numa passagem so pela casa;
 *   - a recusa por fora das acoes da casa ("Voltar a herdar tudo", "Copiar
 *     da original") entra nas falhas da casa pelo registro de verdade
 *     (`registrarFalha`): o selo diz "Nao foi salvo", a pergunta de saida diz
 *     o produto e o "Tentar de novo" dela refaz o mesmo envio; passou, ou a
 *     recusa saiu da tela, a falha sai. A recusa a vista mora na casa nesta
 *     visita: a largura que troca a arvore (o bloco desmonta e monta no mesmo
 *     commit) traz de volta a frase e o selo; outra visita comeca limpa;
 *   - a linha da recusa com "Tentar de novo" (custo.css): o alvo de 44 nao
 *     cresce a linha, nada encosta nele, a frase longa quebra ao lado do
 *     icone e o botao que desce para a fileira de baixo nao cobre a frase;
 *   - a gravacao por fora das acoes da casa passa por `acompanhar` (cada
 *     duble que grava confere `casa.dentro`: o PUT da ficha pelo gravador de
 *     verdade, a copia, os codigos e o salvar do passo a passo, montado com o
 *     GuidedRecipeDialog de verdade), nunca sai na troca de login, e repete
 *     com a mesma chave depois de um tempo esgotado (a recusa nomeada fecha o
 *     gesto).
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n): a frase lida
 * da tela e dobrada antes de comparar, e a acentuada exata e montada por
 * codigo (`pt`).
 */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;

function ler(raiz, caminho) {
  return caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
}

/** O t do app sobre o catalogo real: plural por `count` (o 0 do pt-BR e "one") e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(catalogo, `${chave}_${opcoes.count === 1 || opcoes.count === 0 ? "one" : "other"}`);
  if (typeof texto !== "string") texto = ler(catalogo, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]+", "g");
/* Sem acento; o ponto do meio vira "-", a setinha ">", a seta diagonal "^", o "x" de vezes "x". */
const dobrar = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(MARCAS, "")
    .split(String.fromCharCode(0xb7))
    .join("-")
    .split(String.fromCharCode(0x203a))
    .join(">")
    .split(String.fromCharCode(0x2197))
    .join("^")
    .split(String.fromCharCode(0xd7))
    .join("x")
    .split(String.fromCharCode(0x201c))
    .join('"')
    .split(String.fromCharCode(0x201d))
    .join('"')
    .replace(ESPACOS, " ")
    .trim();
/** O texto como se le: cada pedaco de texto do DOM separado por espaco (o titulo e a frase nao colam). */
function textoDe(elemento) {
  if (!elemento) return "";
  const pedacos = [];
  const andar = elemento.ownerDocument.createTreeWalker(elemento, 4);
  for (let no = andar.nextNode(); no; no = andar.nextNode()) pedacos.push(no.nodeValue);
  return dobrar(pedacos.join(" "));
}

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = { "a~": 0xe3, "o~": 0xf5, "a'": 0xe1, "e'": 0xe9, "e^": 0xea, "o'": 0xf3, "u'": 0xfa, "i'": 0xed, "c,": 0xe7, "a`": 0xe0, ">": 0x203a };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const ESPACO_DURO = new RegExp("[" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]", "g");
const semEspacoDuro = (texto) => texto.replace(ESPACO_DURO, " ");

const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

/* O cliente da API nunca carrega aqui (le `import.meta.env`): nada deste arquivo fala com a rede. */
const erroDaApi = loadComponent("lib/api-error.ts");
const { ApiError } = erroDaApi;
const semRede = async () => {
  throw new Error("o teste nao fala com a rede");
};
const apiFalsa = { api: {}, apiFetch: semRede, fetchBlob: semRede, fetchCsv: semRede, ApiError };

const PASTA = "features/cardapio/casa/areas/custo/";
const valores = loadComponent(`${PASTA}valor-custo.ts`, { "../../../../../ui/formatters": formatadores });
const regras = loadComponent(`${PASTA}regras-do-custo.ts`, { "../../../../../lib/api": apiFalsa, "../../../../../lib/api-error": erroDaApi });
/* Os registros de verdade da casa (as falhas por fora e as tentativas) e a conta do selo: a casa falsa os
   compoe como useGravacaoDaCasa, e a pergunta de saida tenta de novo pelo `tentativas.rodar` de verdade. */
const gravacaoDaCasa = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });

/* ------------------------------ dados de prova ------------------------------ */

const insumo = (id, name, unit, averageCostCents, extra = {}) => ({
  id,
  name,
  unit,
  averageCostCents,
  isActive: true,
  brandId: null,
  brand: null,
  currentStock: 10,
  minimumStock: 1,
  stockValueCents: 0,
  stockStatus: "OK",
  tenantId: "t",
  branchId: "f1",
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  ...extra,
});
const MUSSARELA = insumo("ins-mussarela", "Mussarela", "KG", 3990);
const PAO = insumo("ins-pao", "Pao", "UNIT", 120);
const MOLHO = insumo("ins-molho", "Molho de tomate", "L", 1290);
const DA_DOM = insumo("ins-dom", "Massa da casa", "KG", 690, { brandId: "b-dom", brand: { name: "Dom Vitorio" } });

function produto(extra = {}) {
  return {
    id: "p18",
    tenantId: "t",
    branchId: "f1",
    name: "X-Frangao",
    description: "Frango e catupiry",
    priceCents: 3490,
    compareAtCents: null,
    costCents: 0,
    effectiveCostCents: null,
    costSource: "UNKNOWN",
    sku: null,
    categoryId: "c1",
    category: { id: "c1", name: "Lanches X", brands: [], mainStoreHidden: false },
    isActive: true,
    isAvailable: true,
    type: "SIMPLE",
    tags: [],
    modifierGroups: [],
    kitchenStationId: null,
    preparationTimeMinutes: 20,
    sortOrder: 0,
    updatedAt: "2026-11-27T10:00:00.000Z",
    ...extra,
  };
}

const VERSAO = "2026-11-20T10:00:00.000Z";

function receita(itens, versao = VERSAO) {
  return {
    product: { id: "p18", name: "X-Frangao", priceCents: 3490, manualCostCents: 0 },
    recipe: itens
      ? {
          id: "rec1",
          productId: "p18",
          instructions: null,
          createdAt: VERSAO,
          updatedAt: versao,
          items: itens.map(([ingrediente, quantity], posicao) => ({
            id: `ri${posicao}`,
            ingredientId: ingrediente.id,
            quantity,
            lineCostCents: Math.round(quantity * ingrediente.averageCostCents),
            ingredient: ingrediente,
          })),
        }
      : null,
    recipeCostCents: itens ? Math.round(itens.reduce((soma, [ingrediente, quantity]) => soma + quantity * ingrediente.averageCostCents, 0)) : 0,
    effectiveCostCents: 0,
    costSource: itens ? "RECIPE" : "UNKNOWN",
    marginCents: 0,
    marginPercent: null,
  };
}

/* ------------------------------- as contas ---------------------------------- */

test("o custo pela autoridade unica: a ficha vence o digitado; zero e sem custo", () => {
  const { custoDoProduto } = valores;
  assert.deepEqual(custoDoProduto(produto({ costCents: 900, costSource: "RECIPE", effectiveCostCents: 1128 })), { centavos: 1128, daFicha: true });
  assert.deepEqual(custoDoProduto(produto({ costCents: 900, costSource: "MANUAL", effectiveCostCents: 900 })), { centavos: 900, daFicha: false });
  /* O digitado vale assim que grava (o cache muda o costCents antes de a lista voltar com o custo novo). */
  assert.deepEqual(custoDoProduto(produto({ costCents: 1250, costSource: "MANUAL", effectiveCostCents: 900 })), { centavos: 1250, daFicha: false });
  assert.equal(custoDoProduto(produto({ costCents: 0 })), null);
});

test("a margem do exemplo da conceito: R$ 34,90 com a ficha de R$ 11,28 da R$ 23,62 (68 %)", () => {
  const xFrangao = produto({ costSource: "RECIPE", effectiveCostCents: 1128 });
  assert.deepEqual(valores.margemDoProduto(xFrangao), { centavos: 2362, porcento: 68 });
  const frase = semEspacoDuro(t("cardapio.casa.custo.custo.margem", { valor: formatadores.formatCurrency(2362), porcento: 68 }));
  assert.equal(frase, "Margem de R$ 23,62 por venda (68 %).");
  assert.equal(semEspacoDuro(t("cardapio.casa.custo.custo.daFicha", { valor: formatadores.formatCurrency(1128) })), pt("Custo da ficha t[e']cnica: R$ 11,28."));
  /* A pizza cobrada pelo sabor (preco 0) nao tem uma margem so. */
  assert.equal(valores.margemDoProduto(produto({ priceCents: 0, costSource: "RECIPE", effectiveCostCents: 1087 })), null);
});

test("o valor da parte 'Custo e nota fiscal': margem, custo na pizza montada, sem custo", () => {
  assert.deepEqual(valores.valorCusto(produto({ costSource: "RECIPE", effectiveCostCents: 1128 }), {}), { key: "cardapio.casa.custo.valor.margem", params: { porcento: 68 } });
  assert.equal(t("cardapio.casa.custo.valor.margem", { porcento: 68 }), "margem 68%");
  const montada = valores.valorCusto(produto({ priceCents: 0, costSource: "RECIPE", effectiveCostCents: 1087 }), {});
  assert.equal(montada.key, "cardapio.casa.custo.valor.custo");
  assert.equal(semEspacoDuro(t(montada.key, montada.params)), "custo R$ 10,87");
  assert.deepEqual(valores.valorCusto(produto(), {}), { key: "cardapio.casa.custo.valor.semCusto" });
});

test("a ficha do servidor: a porcao menor que 1 kg aparece em g; a unidade troca sem mudar o que vai ao servidor", () => {
  const base = regras.fichaDoServidor(receita([[MUSSARELA, 0.08], [PAO, 1], [MOLHO, 1.5]]), ",");
  assert.deepEqual(
    base.linhas.map((linha) => [linha.insumoId, linha.texto, linha.miuda]),
    [
      ["ins-mussarela", "80", true],
      ["ins-pao", "1", false],
      ["ins-molho", "1,5", false],
    ],
  );
  assert.equal(base.versao, VERSAO);
  const emKg = regras.trocarUnidade(base.linhas[0], false, ",");
  assert.equal(emKg.texto, "0,08");
  const trocada = { ...base, linhas: [emKg, base.linhas[1], base.linhas[2]] };
  assert.equal(regras.fichaMudou(trocada, base), false, "so mudar a unidade mostrada nao e rascunho");
  assert.deepEqual(regras.corpoDaFicha(base).items, [
    { ingredientId: "ins-mussarela", quantity: 0.08 },
    { ingredientId: "ins-pao", quantity: 1 },
    { ingredientId: "ins-molho", quantity: 1.5 },
  ]);
  assert.equal(regras.custoDaFicha(base), 319 + 120 + 1935);
  /* Duas linhas de R$ 0,0645: cada uma mostra R$ 0,06, e a ficha soma antes de arredondar (R$ 0,13), como o servidor. */
  const OLEO = insumo("ins-oleo", "Oleo", "L", 1290);
  const meioCentavo = { linhas: [regras.linhaNova(MOLHO), regras.linhaNova(OLEO)].map((linha) => ({ ...linha, miuda: false, texto: "0,005" })), instrucoes: "", versao: null };
  assert.deepEqual(
    meioCentavo.linhas.map((linha) => regras.custoDaLinha(linha)),
    [6, 6],
  );
  assert.equal(regras.custoDaFicha(meioCentavo), 13, "a soma arredonda uma vez, como o servidor");
});

test("a ficha guarda ate 3 casas: o arredondado e dito; zero, desligado e repetido barram antes do servidor", () => {
  const lida = regras.lerLinha({ ...regras.linhaNova(MUSSARELA), miuda: false, texto: "0,1254" });
  assert.deepEqual([lida.base, lida.arredondada, lida.valida], [0.125, true, true]);
  const quantidade = t("cardapio.casa.custo.ficha.quantidadeLida", { valor: regras.textoDaQuantidade(lida.base, ","), unidade: "kg" });
  assert.equal(t("cardapio.casa.custo.ficha.tresCasas", { quantidade }), pt("O sistema guarda at[e'] 3 casas: fica 0,125 kg."));
  /* Em gramas: 12,5 g de um insumo em kg vira 0,013 kg (o DTO recusa a quarta casa). */
  const emGramas = regras.lerLinha({ ...regras.linhaNova(MUSSARELA), texto: "12,5" });
  assert.deepEqual([emGramas.base, emGramas.arredondada], [0.013, true]);
  const rascunho = {
    linhas: [
      { ...regras.linhaNova(MUSSARELA), texto: "0" },
      { ...regras.linhaNova({ ...PAO, isActive: false }), texto: "1" },
      { ...regras.linhaNova(MOLHO), texto: "50" },
      { ...regras.linhaNova(MOLHO), texto: "20" },
    ],
    instrucoes: "",
    versao: null,
  };
  assert.deepEqual(
    regras.problemasDaFicha(rascunho).map((problema) => `${problema.tipo}:${problema.insumoId}`),
    ["quantidade:ins-mussarela", "desligado:ins-pao", "repetido:ins-molho"],
  );
  const { repetido } = regras.porInsumo({ linhas: [regras.linhaNova(MOLHO)], instrucoes: "", versao: null }, MOLHO);
  assert.equal(repetido, true, "o mesmo insumo duas vezes nao entra");
});

test("a busca de insumo: so os ligados; numa marca, os dela e os da operacao", () => {
  assert.equal(regras.insumoServe(MUSSARELA, null), true);
  assert.equal(regras.insumoServe({ ...MUSSARELA, isActive: false }, null), false);
  assert.equal(regras.insumoServe(DA_DOM, "b-dom"), true);
  assert.equal(regras.insumoServe(DA_DOM, "b-sab"), false, "insumo de outra marca o servidor recusa");
  assert.equal(regras.insumoServe(DA_DOM, "none"), false, "a loja principal so usa o da operacao");
  assert.equal(regras.insumoServe(MUSSARELA, "b-dom"), true, "o da operacao serve a todas");
  assert.equal(t("cardapio.casa.custo.ficha.daMarca", { marca: pt("Dom Vit[o']rio") }), pt("Mostrando insumos da Dom Vit[o']rio e da opera[c,][a~]o."));
});

test("os codigos: o que herda, o proprio e o que falta pelo regime; o NCM lido em 2106.90.90", () => {
  const detalhe = {
    productId: "p1",
    name: "Pizza Tradicional Grande",
    sku: null,
    isActive: true,
    categoryId: "c1",
    categoryName: "Pizzas Tradicionais",
    own: { ncm: null, cfop: null, csosn: null, cstIcms: null, cest: null, origin: null, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: "7891000000014", source: "MANUAL" },
    effective: { ncm: "21069090", cfop: "5102", csosn: "102", cstIcms: null, cest: null, origin: 0, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: "7891000000014" },
    inherited: ["ncm", "cfop", "csosn", "origin"],
    missing: ["unit"],
    toConfirm: false,
    taxRegime: 1,
    category: null,
  };
  const leitura = regras.lerCodigos(detalhe);
  assert.deepEqual(leitura.herdados, [
    { campo: "ncm", valor: "2106.90.90" },
    { campo: "cfop", valor: "5102" },
    { campo: "csosn", valor: "102" },
    { campo: "origin", valor: "0" },
  ]);
  assert.deepEqual(leitura.proprios, [{ campo: "gtin", valor: "7891000000014" }]);
  assert.deepEqual(leitura.faltam, ["unit"]);
  /* O Simples pede CSOSN; o regime normal, CST do ICMS e os do IBS/CBS. */
  assert.deepEqual(regras.camposDoRegime(1), ["ncm", "cfop", "csosn", "cest", "origin", "unit", "gtin"]);
  assert.deepEqual(regras.camposDoRegime(3), ["ncm", "cfop", "cstIcms", "cest", "origin", "unit", "cClassTrib", "cstIbsCbs", "gtin"]);
  assert.equal(regras.codigoParaLer("cest", "0300700"), "03.007.00");
  assert.equal(regras.tamanhoDoCampo("ncm"), 10, "o NCM aceita os pontos");
  assert.equal(regras.tamanhoDoCampo("icmsRate"), 8);
  assert.equal(t(regras.chaveDoMotivo("NCM_FORMAT")), pt("O NCM tem 8 n[u']meros."));
  assert.equal(t(regras.chaveDoMotivo("QUALQUER_OUTRO")), pt("Confira este c[o']digo."));
});

test("os canais que publicam o produto (o aviso do passo a passo)", () => {
  const conexoes = [
    { publicId: "c1", provedor: "ifood", loja: null, nome: "iFood - Caserita", papel: "publica" },
    { publicId: "c2", provedor: "ifood", loja: "b-dom", nome: "iFood - Dom", papel: "publica" },
    { publicId: "c3", provedor: "ifood", loja: null, nome: "iFood - antigo", papel: "so-pedidos" },
  ];
  assert.deepEqual(regras.canaisDoProduto(produto(), conexoes), ["iFood - Caserita"]);
  assert.deepEqual(regras.canaisDoProduto(produto({ category: { id: "c9", name: "Pizzas", brands: [{ brandId: "b-dom" }], mainStoreHidden: true } }), conexoes), ["iFood - Dom"]);
});

test("os textos da conceito 5.2, 5.3 e 4.11 estao no catalogo, exatos, e os dois idiomas tem as mesmas chaves", () => {
  const exatos = [
    ["cardapio.casa.custo.codigo.rotulo", "C[o']digo (SKU)"],
    ["cardapio.casa.custo.codigo.ajuda", "Usado na nota fiscal e no v[i']nculo com o iFood."],
    ["cardapio.casa.custo.ficha.soVale", "Esta parte s[o'] vale quando voc[e^] toca em 'Salvar ficha'."],
    ["cardapio.casa.custo.ficha.semFicha", "Sem ficha t[e']cnica: vender n[a~]o baixa estoque."],
    ["cardapio.casa.custo.ficha.passoAPasso", "Montar a ficha passo a passo"],
    ["cardapio.casa.custo.ficha.montar", "Montar a ficha"],
    ["cardapio.casa.custo.ficha.carregarMais", "Carregar mais insumos"],
    ["cardapio.casa.custo.ficha.conflito", "A composi[c,][a~]o mudou enquanto voc[e^] editava. Veja a de agora."],
    ["cardapio.casa.custo.ficha.salvar", "Salvar ficha"],
    ["cardapio.casa.custo.ficha.descartar", "Descartar"],
    ["cardapio.casa.custo.ficha.porSabor", "Ficha por sabor"],
    ["cardapio.casa.custo.ficha.porSaborFrase", "Vender sabor ainda n[a~]o baixa estoque nem entra no custo."],
    ["cardapio.casa.custo.fiscal.soVale", "Esta parte s[o'] vale quando voc[e^] toca em 'Salvar c[o']digos'."],
    ["cardapio.casa.custo.fiscal.salvar", "Salvar c[o']digos"],
    ["cardapio.casa.custo.fiscal.cancelar", "Cancelar"],
    ["cardapio.casa.custo.fiscal.mudarSoNeste", "Mudar s[o'] neste"],
    ["cardapio.casa.custo.fiscal.voltarAHerdar", "Voltar a herdar tudo"],
    ["cardapio.casa.custo.copia.nota", "A c[o']pia n[a~]o leva ficha t[e']cnica nem c[o']digos fiscais."],
    ["cardapio.casa.custo.copia.copiar", "Copiar da original [>]"],
    ["cardapio.casa.estado.semEstoque", "A ficha t[e']cnica aparece com acesso ao estoque."],
    ["cardapio.casa.estado.estoqueSoLeitura", "A ficha t[e']cnica muda com acesso ao estoque."],
    ["cardapio.casa.estado.semConfigFiscal", "Os c[o']digos fiscais aparecem com acesso [a`]s configura[c,][o~]es."],
    ["cardapio.casa.estado.fiscalSoLeitura", "Os c[o']digos fiscais mudam com acesso [a`]s configura[c,][o~]es."],
  ];
  for (const [chave, frase] of exatos) assert.equal(t(chave), pt(frase), chave);
  assert.equal(t("cardapio.casa.estado.outraFilial", { filial: "Centro" }), pt("Os c[o']digos fiscais deste produto s[a~]o da filial Centro."));
  assert.equal(t("cardapio.casa.custo.fiscal.herdado", { categoria: "Pizzas Tradicionais" }), "Herdado de Pizzas Tradicionais:");
  const folhas = (raiz, prefixo = "") =>
    Object.entries(raiz).flatMap(([chave, valor]) => (valor && typeof valor === "object" ? folhas(valor, `${prefixo}${chave}.`) : [`${prefixo}${chave}`]));
  const doPt = folhas(catalogo.cardapio.casa.custo).sort();
  assert.ok(doPt.length > 150, "o ramo inteiro foi lido");
  assert.deepEqual(doPt, folhas(catalogoEn.cardapio.casa.custo).sort(), "as mesmas chaves nos dois idiomas");
  for (const chave of doPt) {
    if (!/_(one|other)$/.test(chave)) continue;
    const irma = chave.endsWith("_one") ? chave.replace(/_one$/, "_other") : chave.replace(/_other$/, "_one");
    assert.ok(doPt.includes(irma), `${chave} sem a irma`);
  }
});

/* ---------------------------- montado de verdade ---------------------------- */

const CODIGOS_DA_CATEGORIA = { ncm: "21069090", cfop: "5102", csosn: "102", cstIcms: null, cest: null, origin: 0, unit: "UN", cClassTrib: null, cstIbsCbs: null };

function detalheFiscal(extra = {}) {
  return {
    productId: "p18",
    name: "X-Frangao",
    sku: null,
    isActive: true,
    categoryId: "c1",
    categoryName: "Pizzas Tradicionais",
    own: null,
    effective: { ...CODIGOS_DA_CATEGORIA, gtin: null },
    inherited: ["ncm", "cfop", "csosn", "origin", "unit"],
    missing: [],
    toConfirm: false,
    taxRegime: 1,
    category: { categoryId: "c1", name: "Pizzas Tradicionais", isActive: true, codes: CODIGOS_DA_CATEGORIA, source: "MANUAL", confirmedAt: null, toConfirm: false, updatedAt: null },
    ...extra,
  };
}

function novaCasa() {
  const rascunhosDosCampos = new Map();
  const tentativas = gravacaoDaCasa.criarTentativas();
  const falhasDeFora = gravacaoDaCasa.criarRegistroDeFalhas();
  const casa = {
    /* As falhas por fora (`registrarFalha`) e o "Tentar de novo" delas, nos registros de verdade da casa. */
    falhasDeFora,
    tentativas,
    segundaOnda: false,
    pode: { ver: true, editar: true, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true },
    usuario: { id: "u1", tenantId: "t", branchId: "f1", permissions: [] },
    chamadas: [],
    leituras: [],
    registrados: [],
    acompanhados: 0,
    /* Quantos trabalhos estao dentro de `acompanhar` agora (o selo "Salvando..." aceso e a saida esperando). */
    dentro: 0,
    /* Cada leitura de agora da ficha diz se aconteceu com o selo aceso. */
    lidasDentro: [],
    copias: new Map(),
    nomeDaFilial: null,
    data: { lens: { enabled: true, brands: [], activeBrandId: null }, categories: [], allCategories: [], allProducts: [] },
    lojaDaLente: { id: null, nome: "Caserita", todas: false, cor: null },
    conexoes: [],
    /* A visita ao lugar (`useVisitaDoLugar`): muda a cada troca de destino, pagina ou produto. */
    coluna: { visita: 1 },
    historico: { entries: [], desfazer: () => undefined, desfazerVarios: async () => ({ desfeitas: 0, recusadas: [], falharam: [] }) },
    /* O que a casa guarda dos campos (o rascunho que sobrevive ao bloco que remonta). */
    camposGuardados: rascunhosDosCampos,
    campos: {
      lerRascunho: (chave) => rascunhosDosCampos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhosDosCampos.delete(chave) : rascunhosDosCampos.set(chave, valor)),
      focar: () => undefined,
    },
    actions: {
      setField: (item, campo, mudanca, rotulo) => {
        casa.chamadas.push(["setField", item.id, campo, mudanca, rotulo?.key ?? null]);
        return Promise.resolve(true);
      },
      isPending: () => false,
      errorOf: () => null,
      shortErrorOf: () => null,
    },
    gravacao: {
      estado: "ok",
      hora: null,
      /* As falhas a vista: as chaves que a area registrou por fora (como `falhas` de useGravacaoDaCasa). */
      get falhas() {
        return [...falhasDeFora.ler().keys()];
      },
      terminando: false,
      saida: null,
      registrarTentativa: () => () => undefined,
      /* A mesma composicao de useGravacaoDaCasa: a falha leva junto a tentativa dela, pela mesma chave. */
      registrarFalha: (chave, nome, tentar) => falhasDeFora.registrar(chave, nome, tentativas.registrar(chave, tentar)),
      acompanhar: async (trabalho) => {
        casa.acompanhados += 1;
        casa.dentro += 1;
        try {
          return await trabalho();
        } finally {
          casa.dentro -= 1;
        }
      },
    },
    rascunhos: {
      registrar: (id, rotulo) => {
        casa.registrados.push([id, rotulo.key]);
        return () => {
          casa.registrados = casa.registrados.filter(([outro]) => outro !== id);
        };
      },
    },
    /* As leituras e gravacoes do bloco (use-custo.ts), controladas pelo teste. */
    receita: { data: receita(null), isError: false, refetch: async () => undefined },
    insumos: { data: { pages: [{ data: [MUSSARELA, PAO, MOLHO], page: 1, limit: 50, total: 3 }] }, isError: false, isPending: false, hasNextPage: false, isFetchingNextPage: false, refetch: async () => undefined },
    lerAgora: null,
    gravarFicha: null,
    fiscal: { data: detalheFiscal(), isError: false, refetch: async () => undefined },
    gravarCodigos: null,
    herdar: null,
    copiar: null,
  };
  return casa;
}
let casa = novaCasa();
const contextoFalso = {
  useCasa: () => casa,
  useCasaSeHouver: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};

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

/** A recusa que repete igual (a permissao, o que foi digitado) nao oferece "Tentar de novo". */
const repete = (erro) => !(erro instanceof ApiError) || erro.kind === "network" || erro.kind === "timeout" || erro.kind === "unavailable";
/* O gancho de verdade da falha por fora (o da casa, use-gravacao.ts, que use-custo.ts reexporta): fala com a casa falsa pelo contexto (`registrarFalha`). */
const { useFalhaPorFora } = loadComponent(`${PASTA}use-custo.ts`, {
  "@tanstack/react-query": { useQuery: () => ({ data: undefined }), useInfiniteQuery: () => ({ data: undefined }), useQueryClient: () => ({}) },
  "react-i18next": i18nFalso,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
  "../../../../../lib/api": apiFalsa,
  "../../../../../lib/api-error": erroDaApi,
  "../../../../../lib/authorization-session": loadComponent("lib/authorization-session.ts"),
  "../../../../../lib/fiscal-api": loadComponent("lib/fiscal-api.ts", { "./api": apiFalsa }),
  "../../casa-contexto": contextoFalso,
  "../../../../../ui/formatters": formatadores,
});
const custoFalso = {
  TrocaDeLogin: class TrocaDeLogin extends Error {},
  podeRepetir: repete,
  useFalhaPorFora,
  useAVista: () => [() => undefined, true],
  useFraseDoErro: () => (erro) => (erro?.status === 403 ? t("cardapio.casa.estado.semPermissao") : "sem rede"),
  useErroDoCampoDoProduto: () => null,
  useEntradaDoCampoDoProduto: () => null,
  useReceita: (id, ligado) => {
    casa.leituras.push(["receita", id, ligado]);
    return casa.receita;
  },
  useInsumos: () => casa.insumos,
  useGravadorDaFicha: () => ({
    lerAgora: async () => {
      casa.chamadas.push(["lerAgora"]);
      casa.lidasDentro.push(casa.dentro > 0);
      return casa.lerAgora ? casa.lerAgora() : { ok: true, valor: casa.receita.data };
    },
    gravar: async (corpo) => {
      casa.chamadas.push(["gravarFicha", corpo]);
      casa.lidasDentro.push(casa.dentro > 0);
      return casa.gravarFicha(corpo);
    },
  }),
  useCodigosFiscais: (id, ligado) => {
    casa.leituras.push(["fiscal", id, ligado]);
    return casa.fiscal;
  },
  useGravadorDosCodigos: () => ({
    gravar: async (corpo) => {
      casa.chamadas.push(["gravarCodigos", corpo]);
      return casa.gravarCodigos(corpo);
    },
    herdar: async () => {
      casa.chamadas.push(["herdar"]);
      return casa.herdar();
    },
  }),
  useNomeDaFilial: () => casa.nomeDaFilial,
  useCopiarDaOriginal: () => async (partes) => {
    casa.chamadas.push(["copiar", partes]);
    return casa.copiar(partes);
  },
  useDaMesmaFilial: (item) => item.branchId === casa.usuario.branchId,
};

const STUBS = {
  "../../casa-contexto": contextoFalso,
  "react-i18next": i18nFalso,
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
  "../../../../../i18n": { ensureLocalePart: async () => undefined },
  "../../../../../lib/api": apiFalsa,
  "../../../../../lib/api-error": erroDaApi,
  "./use-custo": custoFalso,
  "../produto/publico": { useCopiaDaVisita: (id) => casa.copias.get(id) ?? null },
};
const { FichaTecnica } = loadComponent(`${PASTA}FichaTecnica.tsx`, STUBS);
const { CodigosFiscais } = loadComponent(`${PASTA}CodigosFiscais.tsx`, STUBS);
const { CodigoECusto } = loadComponent(`${PASTA}CodigoECusto.tsx`, STUBS);
const { CopiarDaOriginal } = loadComponent(`${PASTA}CopiarDaOriginal.tsx`, STUBS);
const { FalhaNoLugar } = loadComponent(`${PASTA}pecas-do-custo.tsx`, STUBS);
/** O bloco como a casa desenha em cada largura: trocar a largura troca a arvore (o que estava desmonta e o outro monta no mesmo commit). */
const NaLargura = ({ celular, Componente, ...props }) => React.createElement(celular ? "section" : "div", null, React.createElement(Componente, props));
/* A conta da casa de verdade (o gancho da conta nao roda aqui: a conta pura recebe o que a conta permite). */
const { podeDaCasa } = loadComponent("features/cardapio/casa/casa-permissoes.ts", { "../../../auth/permissions": { usePermissions: () => ({ can: () => false }) } });

/** O que a casa pode com um cargo: as props como o painel calcula (OperationalDashboard, "menu") e a conta da casa. */
function podeDoCargo(permissoes) {
  const contexto = { permissions: permissoes };
  const props = {
    canView: sectionAllowsQuery("menu", "products", contexto),
    canManage: sectionAllowsAction("menu", "product-manage", contexto),
    canViewInventory: sectionAllowsQuery("menu", "inventory", contexto),
    canManageInventory: sectionAllowsAction("menu", "inventory-manage", contexto),
    canManageBrands: sectionAllowsAction("menu", "brand-manage", contexto),
  };
  return podeDaCasa(props, (permissao) => permissoes.includes(permissao));
}

async function montar(t2, componente, props) {
  const montagem = await mount(componente, props);
  t2.after(() => montagem.unmount());
  return montagem;
}
const botaoCom = (raiz, texto) => [...raiz.querySelectorAll("button")].find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const focar = (elemento) =>
  act(async () => {
    elemento.focus();
  });
const sair = (elemento) =>
  act(async () => {
    elemento.blur();
  });
const campoDaFicha = (raiz, insumoId) => raiz.querySelector(`[data-campo="custo.ficha:${insumoId}"]`);

test("4.11, estoque: sem acesso a ficha sai (nem le o servidor); so leitura mostra a ficha sem controle de mudar", async (t2) => {
  casa = novaCasa();
  casa.pode = { ...casa.pode, verEstoque: false, editarEstoque: false };
  const sem = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  assert.equal(textoDe(sem.element), "Ficha tecnica A ficha tecnica aparece com acesso ao estoque.");
  assert.deepEqual(casa.leituras, [], "sem inventory.view a ficha nem e pedida");
  assert.ok(sem.element.querySelector("[data-inv~='R3.ver']"), "a porta da permissao de ver");
  assert.ok(sem.element.querySelector("a, button, input") === null, "nem o atalho do estoque");

  casa = novaCasa();
  casa.pode = { ...casa.pode, editarEstoque: false };
  casa.receita = { data: receita([[MUSSARELA, 0.08], [PAO, 1]]), isError: false, refetch: async () => undefined };
  const leitura = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  const texto = textoDe(leitura.element);
  assert.match(texto, /Mussarela 80 g R\$ 3,19 Pao 1 un R\$ 1,20/, "a porcao miuda em g, como no editor");
  assert.match(texto, /Custo da ficha: R\$ 4,39 por unidade vendida\. A ficha tecnica muda com acesso ao estoque\.$/);
  assert.ok(botaoCom(leitura.element, "Por insumo") === null, "sem inventory.manage, nada de por insumo");
  assert.ok(leitura.element.querySelector("input, textarea") === null, "sem campo de quantidade");
  assert.ok(leitura.element.querySelector("[data-inv~='R3.mudar']"), "a porta da permissao de mudar");
  assert.deepEqual(casa.leituras, [["receita", "p18", true]]);
});

test("4.11, outra filial: a ficha diz de quem e (sem ler o servidor); codigo e custo ficam em leitura", async (t2) => {
  casa = novaCasa();
  casa.nomeDaFilial = "Centro";
  const ficha = await montar(t2, FichaTecnica, { produto: produto({ branchId: "f9" }), aVista: true });
  assert.equal(textoDe(ficha.element), "Ficha tecnica Cardapio x estoque ^ A ficha tecnica deste produto e da filial Centro.");
  assert.ok(ficha.element.querySelector("[data-inv~='S1']"), "a porta da outra filial");
  assert.deepEqual(casa.leituras, [], "a ficha de outra filial nem e pedida (o servidor responderia 404)");
  const custo = await montar(t2, CodigoECusto, { produto: produto({ branchId: "f9", sku: "XF-01", costCents: 900 }) });
  assert.ok(custo.element.querySelector("input, textarea") === null, "o produto de outra filial so se le");
  assert.match(textoDe(custo.element), /^Codigo \(SKU\) XF-01 Custo R\$ 9,00/);
});

test("a ficha que nao grava sozinha: montar, por insumo, o rascunho na casa, salvar com a frase do servidor", async (t2) => {
  casa = novaCasa();
  casa.gravarFicha = async (corpo) => {
    const valor = { ...receita([[MUSSARELA, corpo.items[0].quantity]]), recipeCostCents: 599 };
    casa.receita = { ...casa.receita, data: valor };
    return { ok: true, valor };
  };
  const { element } = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  assert.match(textoDe(element), /Sem ficha tecnica: vender nao baixa estoque\./);
  assert.ok(botaoCom(element, "Montar a ficha passo a passo"), "o cadastro guiado de hoje, a um toque");
  await click(botaoCom(element, "Montar a ficha"));
  assert.match(textoDe(element), /Esta parte so vale quando voce toca em 'Salvar ficha'\./);
  const achado = [...element.querySelectorAll(".cda-cus-insumo")].find((botao) => textoDe(botao).startsWith("Mussarela"));
  assert.ok(achado, "a busca oferece os insumos");
  assert.equal(element.querySelectorAll(".cda-cus-insumo").length, 3);
  await click(achado);
  const quantidade = campoDaFicha(element, "ins-mussarela");
  assert.ok(quantidade, "a linha do insumo tem a quantidade");
  assert.ok(element.ownerDocument.activeElement === quantidade, "o foco vai a quantidade do insumo que entrou");
  assert.equal(element.querySelectorAll(".cda-cus-insumo").length, 2, "o que ja esta na ficha sai da busca");
  assert.deepEqual(casa.registrados, [["custo:ficha:p18", "cardapio.casa.custo.ficha.rascunho"]], "o rascunho entra no resumo e na guarda de saida");
  await input(quantidade, "150");
  assert.match(textoDe(element), /Mussarela kg g R\$ 5,99 Tirar/, "a linha diz o custo dela (150 g)");
  assert.equal(casa.acompanhados, 0, "digitar nao acende o Salvando");
  await click(botaoCom(element, "Salvar ficha"));
  await flush();
  assert.deepEqual(casa.chamadas, [["lerAgora"], ["gravarFicha", { instructions: null, items: [{ ingredientId: "ins-mussarela", quantity: 0.15 }] }]]);
  assert.equal(casa.acompanhados, 1, "o salvar inteiro passa uma vez pela casa");
  assert.deepEqual(casa.lidasDentro, [true, true], "a leitura de agora e o PUT, os dois com o selo aceso (a saida espera o trabalho inteiro)");
  assert.equal(casa.dentro, 0, "terminou: o selo apaga");
  assert.match(textoDe(element), /Ficha salva: 1 insumo, R\$ 5,99 por unidade\./, "a frase sai da resposta do servidor");
  assert.deepEqual(casa.registrados, [], "gravou: o rascunho sai da casa");
  assert.equal(casa.camposGuardados.size, 0, "e sai do que a casa guarda dos campos");
});

test("Salvar ficha: quem sai do produto no meio da leitura de agora (o Descartar da pergunta de saida) nao grava", async () => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  const leitura = deferred();
  casa.lerAgora = () => leitura.promise;
  casa.gravarFicha = async (corpo) => ({ ok: true, valor: receita([[MUSSARELA, corpo.items[0].quantity]]) });
  const montagem = await mount(FichaTecnica, { produto: produto(), aVista: true });
  await input(campoDaFicha(montagem.element, "ins-mussarela"), "100");
  await click(botaoCom(montagem.element, "Salvar ficha"));
  assert.equal(casa.dentro, 1, "durante a leitura de agora o selo ja diz Salvando (a saida espera, nao pergunta no vazio)");
  /* A pessoa sai do produto e escolhe "Descartar": o bloco desmonta com a leitura ainda no caminho. */
  await montagem.unmount();
  await act(async () => {
    leitura.resolve({ ok: true, valor: casa.receita.data });
  });
  await flush();
  assert.deepEqual(casa.chamadas, [["lerAgora"]], "saiu no meio: o PUT nao sai");
  assert.equal(casa.dentro, 0, "e o selo apaga");
});

test("a ficha: a quantidade que nao vale barra antes; o conflito ao salvar nao grava por cima", async (t2) => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  const montagem = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  const { element } = montagem;
  await input(campoDaFicha(element, "ins-mussarela"), "0");
  await click(botaoCom(element, "Salvar ficha"));
  assert.match(textoDe(element), /Digite a quantidade, a partir de 0,001\./);
  assert.deepEqual(casa.chamadas, [], "nada vai ao servidor");

  await input(campoDaFicha(element, "ins-mussarela"), "100");
  /* Outra pessoa salvou a ficha enquanto esta editava: a leitura de agora traz outra versao. */
  casa.lerAgora = () => {
    casa.receita = { ...casa.receita, data: receita([[MUSSARELA, 0.09]], "2026-11-30T10:00:00.000Z") };
    return { ok: true, valor: casa.receita.data };
  };
  await click(botaoCom(element, "Salvar ficha"));
  await flush();
  assert.deepEqual(casa.chamadas, [["lerAgora"]], "a ficha mudou no servidor: o PUT nao sai");
  /* A leitura de agora entra no cache da ficha, e quem le a ficha (o useQuery) desenha de novo com ela. */
  await montagem.render({ produto: produto(), aVista: true });
  assert.match(textoDe(element), /A composicao mudou enquanto voce editava\. Veja a de agora\./);
  assert.ok(botaoCom(element, "Salvar ficha") === null, "com conflito, nao grava por cima");
  await click(botaoCom(element, "Descartar"));
  assert.ok(!/A composicao mudou/.test(textoDe(element)), "Descartar mostra a de agora");
  assert.ok(campoDaFicha(element, "ins-mussarela").value === "90", "a ficha de agora: 90 g");
  assert.deepEqual(casa.registrados, []);
});

test("a ficha: a recusa da rede repete com Tentar de novo; a da permissao fica dita, sem repetir", async (t2) => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  const respostas = [{ ok: false, erro: new ApiError("rede", 0, null) }];
  casa.gravarFicha = async (corpo) => {
    const proxima = respostas.shift();
    if (proxima) return proxima;
    casa.receita = { ...casa.receita, data: receita([[MUSSARELA, corpo.items[0].quantity]]) };
    return { ok: true, valor: casa.receita.data };
  };
  const { element } = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  await input(campoDaFicha(element, "ins-mussarela"), "100");
  await click(botaoCom(element, "Salvar ficha"));
  await flush();
  assert.match(textoDe(element), /A ficha nao foi salva: sem rede/, "a recusa no lugar");
  assert.ok(element.querySelector(".cda-cus-erro.cda-cus-erro--tentar .cdf-field__retry"), "a linha com Tentar de novo leva o respiro do alvo (custo.css)");
  await click(botaoCom(element, "Tentar de novo"));
  await flush();
  assert.equal(casa.chamadas.filter(([nome]) => nome === "gravarFicha").length, 2, "Tentar de novo repete o envio");
  assert.match(textoDe(element), /Ficha salva: 1 insumo, R\$ 3,99 por unidade\./);

  respostas.push({ ok: false, erro: new ApiError("proibido", 403, null) });
  await input(campoDaFicha(element, "ins-mussarela"), "120");
  await click(botaoCom(element, "Salvar ficha"));
  await flush();
  assert.match(textoDe(element), /A ficha nao foi salva: Seu perfil nao pode mudar isto\./);
  assert.ok(botaoCom(element, "Tentar de novo") === null, "repetir a mesma recusa nao ajuda");
  assert.ok(element.querySelector(".cda-cus-erro") && element.querySelector(".cda-cus-erro--tentar") === null, "sem o botao, a linha fica sem o respiro do alvo");
  assert.ok(botaoCom(element, "Descartar"), "o rascunho continua, com Descartar");
});

/** As declaracoes do primeiro bloco da folha com este seletor exato (comentarios fora). */
function declaracoes(folha, seletor) {
  const semComentario = folha.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const bloco of semComentario.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!bloco[1].split(",").map((parte) => parte.trim()).includes(seletor)) continue;
    return Object.fromEntries(
      bloco[2]
        .split(";")
        .map((declaracao) => declaracao.split(":").map((parte) => parte.trim()))
        .filter(([propriedade, valor]) => propriedade && valor),
    );
  }
  return null;
}
/* A regua unica escreve espaco por token (--ros-space-N, tokens.css, densidade confortavel): o token vale o
   seu rem, para a conta da margem e do vao continuar a mesma. */
const ESPACO_EM_REM = { 0: 0, 1: 0.25, 2: 0.5, 3: 0.75, 4: 1, 5: 1.25, 6: 1.5, 8: 2, 10: 2.5, 12: 3 };
const emRem = (valor) => {
  if (typeof valor !== "string") return Number.NaN;
  const token = /^var\(--ros-space-(\d+)\)$/.exec(valor.trim());
  if (token) return ESPACO_EM_REM[token[1]] ?? Number.NaN;
  return valor.endsWith("rem") ? Number(valor.slice(0, -3)) : valor.trim() === "0" ? 0 : Number.NaN;
};

test("o Tentar de novo da recusa nao cresce a linha e nada encosta no alvo: a margem negativa e o respiro de cada caixa (custo.css)", async (t2) => {
  const folha = readFileSync(new URL(`../${PASTA}custo.css`, import.meta.url), "utf8");
  const botao = declaracoes(folha, ".cda-cus-erro .cdf-field__retry");
  assert.equal(botao?.["margin-block"], "-0.875rem", "o alvo de 44 devolve a linha do erro (12/700 x 1,4 = 16,8): 44 - 28 = 16 <= 16,8 (regra E5)");
  /* O quanto o alvo passa por cima e por baixo da linha: o que a margem negativa devolve. */
  const passa = -emRem(botao["margin-block"]);
  const margem = (seletor) => emRem(declaracoes(folha, seletor)?.["margin-block"]);
  const vao = (seletor) => emRem(declaracoes(folha, seletor)?.gap);
  const comum = margem(".cda-cus-erro.cda-cus-erro--tentar");
  for (const caixa of [".cda-cus-parte", ".cda-cus-ficha", ".cda-cus-fiscal"]) assert.ok(vao(caixa) + comum > passa, `${caixa}: o alvo nao encosta no vizinho`);
  assert.ok(vao(".cda-cus-busca") + margem(".cda-cus-busca .cda-cus-erro--tentar") > passa, "na busca de insumo");
  const naCopia = margem(".cda-cus-copia .cda-cus-erro--tentar");
  assert.ok(vao(".cda-cus-copia") + naCopia > passa, "na copia, depois da frase");
  assert.ok(vao(".cda-cus-copia") + 2 * naCopia > 2 * passa, "na copia, entre a recusa da ficha e a dos codigos (dois alvos)");
  assert.ok(emRem(declaracoes(folha, ".cda-cus-copia").padding.split(/\s+/)[0]) + naCopia > passa, "na copia, ate a borda da caixa");

  /* A frase longa (a 360, com o motivo do servidor) leva o botao para uma fileira propria: o vao entre
     as fileiras passa dos 14 que o alvo sobe, e ele nao cobre a ultima linha da frase. */
  const fileiras = emRem(declaracoes(folha, ".cda-cus-erro.cda-cus-erro--tentar")?.["row-gap"]);
  assert.ok(fileiras > passa, "o alvo na fileira de baixo nao encosta na frase");
  /* E a frase divide a fileira com o icone: sem isto ela descia inteira para baixo dele, e o vao das
     fileiras os separava. O tamanho dela para no que sobra do icone e do vao da peca. A regra mora so
     no kit (casa-campos.css, `.cdf-field__error > span`, por token: a copia local do custo saiu na
     regua unica); a conta resolve os tokens (o --ros-icon-sm lido de tokens.css, o --ros-space-N
     pelo ESPACO_EM_REM). */
  const daCasa = readFileSync(new URL("../features/cardapio/casa/casa-campos.css", import.meta.url), "utf8");
  const vaoDoIcone = emRem(declaracoes(daCasa, ".cdf-field__error")?.gap.split(/\s+/)[1]);
  const frase = declaracoes(daCasa, ".cdf-field__error > span");
  assert.ok(frase?.["min-width"] === "0", "a frase encolhe e quebra por dentro");
  const sobra = /^calc\(100% - var\(--ros-icon-sm\) - (var\(--ros-space-\d+\))\)$/.exec(frase?.["max-inline-size"] ?? "");
  assert.ok(sobra, `a frase para no que sobra da fileira (o icone e o vao, por token): ${frase?.["max-inline-size"]}`);
  const tokens = readFileSync(new URL("../design-system/v2/tokens.css", import.meta.url), "utf8");
  const iconeSm = /--ros-icon-sm:\s*([\d.]+)rem\s*;/.exec(tokens);
  assert.ok(iconeSm, "o --ros-icon-sm em rem (tokens.css)");
  const tira = Number(iconeSm[1]) + emRem(sobra[1]);
  assert.ok(Number.isFinite(tira) && tira > 0, `a conta da sobra resolve: ${tira}`);
  const { element } = await montar(t2, FalhaNoLugar, { texto: "Os codigos nao foram salvos: sem rede", aoTentar: () => undefined });
  const icone = element.querySelector(".cdf-field__error > svg");
  assert.ok(icone && element.querySelector(".cdf-field__error > span"), "o icone e a frase sao filhos da linha");
  assert.ok(tira >= Number(icone.getAttribute("width")) / 16 + vaoDoIcone, "o que sobra cabe o icone e o vao: a frase fica ao lado dele");
});

test("a ficha com conflito vindo de fora (a leitura nova) mostra a frase e so oferece Descartar", async (t2) => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  const montagem = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  await input(campoDaFicha(montagem.element, "ins-mussarela"), "100");
  casa.receita = { ...casa.receita, data: receita([[MUSSARELA, 0.08]], "2026-11-30T12:00:00.000Z") };
  await montagem.render({ produto: produto(), aVista: true });
  assert.match(textoDe(montagem.element), /A composicao mudou enquanto voce editava\. Veja a de agora\./);
  assert.ok(botaoCom(montagem.element, "Salvar ficha") === null);
  await click(botaoCom(montagem.element, "Descartar"));
  assert.ok(!/A composicao mudou/.test(textoDe(montagem.element)));
});

test("o rascunho da ficha mora na casa: o bloco que remonta na mesma visita (a largura) traz o texto e o resumo; outra visita comeca do servidor", async (t2) => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  const antes = await mount(FichaTecnica, { produto: produto(), aVista: true });
  await input(campoDaFicha(antes.element, "ins-mussarela"), "150");
  assert.deepEqual(casa.registrados, [["custo:ficha:p18", "cardapio.casa.custo.ficha.rascunho"]]);
  /* Cruzar 767 troca a arvore do produto (editor e celular): o bloco desmonta e monta de novo. */
  await antes.unmount();
  assert.deepEqual(casa.registrados, [], "desmontado, o bloco nao segura o resumo");
  const depois = await mount(FichaTecnica, { produto: produto(), aVista: true });
  assert.ok(campoDaFicha(depois.element, "ins-mussarela").value === "150", "o texto digitado volta");
  assert.deepEqual(casa.registrados, [["custo:ficha:p18", "cardapio.casa.custo.ficha.rascunho"]], "e o resumo volta a dizer Alteracao nao salva");
  assert.ok(botaoCom(depois.element, "Salvar ficha"), "com Salvar ficha e Descartar");
  await click(botaoCom(depois.element, "Descartar"));
  assert.equal(casa.camposGuardados.has("custo:ficha:p18"), false, "Descartar tira o rascunho da casa");
  assert.ok(campoDaFicha(depois.element, "ins-mussarela").value === "80", "a ficha do servidor");

  /* Outra visita (saiu do produto com "Descartar" e voltou): o rascunho de antes nao volta. */
  await input(campoDaFicha(depois.element, "ins-mussarela"), "120");
  assert.ok(casa.camposGuardados.has("custo:ficha:p18"));
  await depois.unmount();
  casa.coluna = { visita: 2 };
  const outraVisita = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  assert.ok(campoDaFicha(outraVisita.element, "ins-mussarela").value === "80", "outra visita mostra o que o servidor guardou");
  assert.deepEqual(casa.registrados, [], "sem rascunho para perguntar");
  assert.equal(casa.camposGuardados.has("custo:ficha:p18"), false, "e o rascunho velho sai da casa");
});

test("o editor dos codigos mora na casa: remontar na mesma visita volta com o que foi digitado; Cancelar tira", async (t2) => {
  casa = novaCasa();
  const antes = await mount(CodigosFiscais, { produto: produto(), aVista: true });
  await click(botaoCom(antes.element, "Mudar so neste"));
  const ncm = () => [...document.querySelectorAll("input")].find((campo) => campo.getAttribute("data-campo") === "custo.fiscal-ncm:p18") ?? null;
  await input(ncm(), "2202.10.00");
  assert.deepEqual(casa.registrados, [["custo:fiscal:p18", "cardapio.casa.custo.fiscal.rascunho"]]);
  await click(botaoCom(antes.element, "Aliquotas e impostos"));
  await antes.unmount();
  const depois = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.match(textoDe(depois.element), /Esta parte so vale quando voce toca em 'Salvar codigos'\./, "o editor volta aberto");
  assert.ok(ncm() && ncm().value === "2202.10.00", "com o NCM digitado");
  assert.ok(botaoCom(depois.element, "Aliquotas e impostos").getAttribute("aria-expanded") === "true", "e as aliquotas abertas como estavam");
  assert.deepEqual(casa.registrados, [["custo:fiscal:p18", "cardapio.casa.custo.fiscal.rascunho"]], "o resumo volta a dizer Alteracao nao salva");
  await click(botaoCom(depois.element, "Cancelar"));
  assert.equal(casa.camposGuardados.has("custo:fiscal:p18"), false, "Cancelar tira o editor da casa");
  assert.ok(botaoCom(depois.element, "Mudar so neste"), "de volta aos codigos lidos");
  assert.deepEqual(casa.registrados, []);
});

test("o rascunho guardado na casa: so o desta visita e so com a forma certa", () => {
  const rascunho = regras.fichaDoServidor(receita([[MUSSARELA, 0.08]]), ",");
  const guardado = regras.guardarFicha(3, rascunho);
  assert.deepEqual(regras.lerFichaGuardada(guardado, 3), rascunho);
  assert.equal(regras.lerFichaGuardada(guardado, 4), null, "de outra visita nao volta");
  assert.equal(regras.lerFichaGuardada(undefined, 3), null);
  assert.equal(regras.lerFichaGuardada("{nao e json", 3), null);
  assert.equal(regras.lerFichaGuardada(JSON.stringify({ visita: 3, rascunho: { linhas: [{ insumoId: "x" }], instrucoes: "", versao: null } }), 3), null, "linha sem insumo nao volta");
  const codigos = { rascunho: { ncm: "22021000", cfop: "" }, impostos: true };
  assert.deepEqual(regras.lerCodigosGuardados(regras.guardarCodigos(3, codigos), 3), codigos);
  assert.equal(regras.lerCodigosGuardados(regras.guardarCodigos(3, codigos), 2), null);
  assert.equal(regras.lerCodigosGuardados(JSON.stringify({ visita: 3, rascunho: { ncm: 22021000 } }), 3), null, "codigo que nao e texto nao volta");
  assert.deepEqual([regras.chaveDaFicha("p18"), regras.chaveDosCodigos("p18")], ["custo:ficha:p18", "custo:fiscal:p18"], "as chaves do registro do resumo");
});

test("a recusa a vista e o resultado da copia guardados na casa: so os desta visita e so com a forma certa", () => {
  const recusa = { frase: "sem rede", repete: true };
  const guardada = regras.guardarRecusa(3, recusa);
  assert.deepEqual(regras.lerRecusaGuardada(guardada, 3), recusa);
  assert.equal(regras.lerRecusaGuardada(guardada, 4), null, "de outra visita nao volta");
  assert.equal(regras.lerRecusaGuardada(undefined, 3), null);
  assert.equal(regras.lerRecusaGuardada("{nao e json", 3), null);
  assert.equal(regras.lerRecusaGuardada(JSON.stringify({ visita: 3, recusa: { frase: "", repete: true } }), 3), null, "sem a frase nao volta");
  assert.equal(regras.lerRecusaGuardada(JSON.stringify({ visita: 3, recusa: { frase: "sem rede" } }), 3), null, "sem dizer se repete nao volta");
  assert.notEqual(regras.chaveDaRecusaDeHerdar("p18"), regras.chaveDosCodigos("p18"), "a recusa nao pisa no editor guardado dos codigos");

  const copia = { ficha: { tipo: "copiou", itens: 4 }, codigos: { tipo: "falhou", frase: "sem rede", repete: true } };
  assert.deepEqual(regras.lerCopiaGuardada(regras.guardarCopia(3, copia), 3), copia);
  assert.equal(regras.lerCopiaGuardada(regras.guardarCopia(3, copia), 4), null, "de outra visita nao volta");
  assert.deepEqual(regras.partesRecusadas(copia), { ficha: false, codigos: true }, "a saida refaz so a parte recusada");
  assert.deepEqual(regras.partesRecusadas(null), { ficha: false, codigos: false });
  const soFicha = { ficha: { tipo: "semPermissao" }, codigos: null };
  assert.deepEqual(regras.lerCopiaGuardada(regras.guardarCopia(3, soFicha), 3), soFicha);
  assert.equal(regras.lerCopiaGuardada(JSON.stringify({ visita: 3, ficha: { tipo: "falhou", erro: {} }, codigos: null }), 3), null, "a recusa sem a frase dita nao volta");
  assert.equal(regras.lerCopiaGuardada(JSON.stringify({ visita: 3, ficha: { tipo: "copiou" }, codigos: null }), 3), null, "a ficha copiada sem o numero nao volta");
  assert.equal(regras.lerCopiaGuardada(JSON.stringify({ visita: 3, ficha: null, codigos: null }), 3), null, "sem parte nenhuma nao ha o que mostrar");
});

test("a busca de insumo: a pagina seguinte que nao veio e dita no lugar; 'Nenhum insumo' so sem mais paginas", async (t2) => {
  casa = novaCasa();
  casa.receita = { data: receita([[MUSSARELA, 0.08]]), isError: false, refetch: async () => undefined };
  /* Numa marca, a primeira pagina so trouxe o que ja esta na ficha e o insumo de outra marca: o servidor tem mais. */
  casa.data = { ...casa.data, lens: { ...casa.data.lens, activeBrandId: "b-sab" } };
  const pedidas = [];
  const busca = (extra = {}) => ({
    data: { pages: [{ data: [MUSSARELA, DA_DOM], page: 1, limit: 2, total: 4 }] },
    isError: false,
    isPending: false,
    hasNextPage: true,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: async () => {
      pedidas.push("seguinte");
    },
    refetch: async () => undefined,
    ...extra,
  });
  casa.insumos = busca();
  const montagem = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  const { element } = montagem;
  const desenhar = async (extra) => {
    casa.insumos = busca(extra);
    await montagem.render({ produto: produto(), aVista: true });
  };
  await click(botaoCom(element, "Por insumo"));
  assert.equal(element.querySelectorAll(".cda-cus-insumo").length, 0, "nada desta pagina serve");
  assert.ok(!/Nenhum insumo/.test(textoDe(element)), "com mais paginas no servidor, nao diz que nao ha insumo");
  await click(botaoCom(element, "Carregar mais insumos"));
  assert.deepEqual(pedidas, ["seguinte"]);

  /* A pagina seguinte nao veio: a frase toma o lugar do botao, com "Tentar de novo". */
  await desenhar({ isError: true, isFetchNextPageError: true });
  assert.match(textoDe(element), /Nao deu para buscar os insumos\. Tentar de novo/);
  assert.ok(botaoCom(element, "Carregar mais insumos") === null, "a frase no lugar do botao, nao junto");
  await click(botaoCom(element, "Tentar de novo"));
  assert.deepEqual(pedidas, ["seguinte", "seguinte"], "Tentar de novo pede a mesma pagina");

  /* Pedindo de novo: o botao volta em espera e a frase sai. */
  await desenhar({ isError: true, isFetchNextPageError: true, isFetchingNextPage: true });
  assert.ok(!/Nao deu para buscar os insumos/.test(textoDe(element)));
  const emEspera = botaoCom(element, "Carregar mais insumos");
  assert.ok(emEspera, "o botao de novo, em espera");
  assert.equal(emEspera.getAttribute("aria-busy"), "true");

  /* Sem mais paginas e nada que sirva: agora a frase e verdade. */
  await desenhar({ hasNextPage: false });
  assert.match(textoDe(element), /Nenhum insumo ligado nesta filial\./);
  assert.ok(botaoCom(element, "Carregar mais insumos") === null);
});

test("4.11, configuracoes e outra filial: sem acesso sai; so leitura sem controle; outra filial diz de quem e", async (t2) => {
  casa = novaCasa();
  casa.pode = { ...casa.pode, verConfig: false, editarConfig: false };
  const sem = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.equal(textoDe(sem.element), "Codigos fiscais Os codigos fiscais aparecem com acesso as configuracoes.");
  assert.ok(sem.element.querySelector("[data-inv~='R5.ver']"));
  assert.deepEqual(casa.leituras, [], "sem settings.view os codigos nem sao pedidos");

  casa = novaCasa();
  casa.pode = { ...casa.pode, editarConfig: false };
  const leitura = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.equal(
    textoDe(leitura.element),
    "Codigos fiscais Herdado de Pizzas Tradicionais: NCM 2106.90.90 CFOP 5102 CSOSN 102 Origem 0 - Nacional Unidade UN Os codigos fiscais mudam com acesso as configuracoes.",
  );
  assert.ok(leitura.element.querySelector("button, input") === null, "sem settings.manage, nada de mudar");
  assert.ok(leitura.element.querySelector("[data-inv~='R5.mudar']"));

  casa = novaCasa();
  casa.nomeDaFilial = "Centro";
  const outra = await montar(t2, CodigosFiscais, { produto: produto({ branchId: "f9" }), aVista: true });
  assert.equal(textoDe(outra.element), "Codigos fiscais Os codigos fiscais deste produto sao da filial Centro.");
  assert.ok(outra.element.querySelector("[data-inv~='S1']"));
  assert.deepEqual(casa.leituras, [], "o produto de outra filial nao pede os codigos (o servidor recusa)");
  casa.nomeDaFilial = null;
  await outra.render({ produto: produto({ branchId: "f9" }), aVista: true });
  assert.equal(textoDe(outra.element), "Codigos fiscais Os codigos fiscais deste produto sao de outra filial.", "sem ler a lista de filiais, sem o nome");
});

test("4.11 pelo cargo cru: o gerente sem inventory.manage le a ficha; sem settings.manage, le os codigos", async (t2) => {
  /* Os dois cargos que a bancada ainda nao tem (pedido ao P0), pelas mesmas contas que ela e o painel fazem. */
  const GERENTE = ["system.access", "branch.manage", "product.view", "product.manage", "menu.manage", "inventory.view", "inventory.manage", "settings.view", "settings.manage"];
  const semA = (permissao) => GERENTE.filter((outra) => outra !== permissao);
  const comFicha = () => ({ data: receita([[MUSSARELA, 0.08], [PAO, 1]]), isError: false, refetch: async () => undefined });

  casa = novaCasa();
  casa.pode = podeDoCargo(semA("inventory.manage"));
  casa.receita = comFicha();
  const fichaLida = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  assert.match(textoDe(fichaLida.element), /Mussarela 80 g R\$ 3,19 Pao 1 un R\$ 1,20 Custo da ficha: R\$ 4,39 por unidade vendida\. A ficha tecnica muda com acesso ao estoque\.$/);
  assert.ok(fichaLida.element.querySelector("input, textarea, button") === null, "sem inventory.manage, nada de mudar a ficha");
  assert.ok(fichaLida.element.querySelector("[data-inv~='R3.mudar']"), "a porta da linha");
  assert.deepEqual(casa.leituras, [["receita", "p18", true]], "a ficha e lida do servidor");
  const codigosDele = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.ok(botaoCom(codigosDele.element, "Mudar so neste"), "com settings.manage os codigos continuam mudando");

  casa = novaCasa();
  casa.pode = podeDoCargo(semA("settings.manage"));
  casa.receita = comFicha();
  const codigosLidos = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.match(textoDe(codigosLidos.element), /^Codigos fiscais Herdado de Pizzas Tradicionais: NCM 2106\.90\.90 .*Os codigos fiscais mudam com acesso as configuracoes\.$/);
  assert.ok(codigosLidos.element.querySelector("input, textarea, button") === null, "sem settings.manage, nada de mudar os codigos");
  assert.ok(codigosLidos.element.querySelector("[data-inv~='R5.mudar']"), "a porta da linha");
  const fichaDele = await montar(t2, FichaTecnica, { produto: produto(), aVista: true });
  assert.ok(botaoCom(fichaDele.element, "Por insumo"), "com inventory.manage a ficha continua mudando");
  assert.ok(campoDaFicha(fichaDele.element, "ins-mussarela"), "com a quantidade de cada insumo");
});

test("os codigos: Mudar so neste, o rascunho, a recusa campo a campo e os codigos salvos", async (t2) => {
  casa = novaCasa();
  const recusa = new ApiError("recusa", 400, { code: "FISCAL_CODES_INVALID", fields: [{ field: "ncm", reason: "NCM_FORMAT" }] });
  const respostas = [{ ok: false, erro: recusa }, { ok: true, valor: { ...detalheFiscal({ own: { ncm: "22021000", source: "MANUAL" } }), action: "CREATE" } }];
  casa.gravarCodigos = async () => respostas.shift();
  const { element } = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  await click(botaoCom(element, "Mudar so neste"));
  assert.match(textoDe(element), /Esta parte so vale quando voce toca em 'Salvar codigos'\./);
  const ncm = [...element.querySelectorAll("input")].find((campo) => campo.getAttribute("placeholder") === "Herda: 2106.90.90");
  assert.ok(ncm, "o NCM vazio mostra o herdado");
  assert.equal(ncm.getAttribute("maxlength"), "10");
  assert.equal(textoDe(element.querySelector(`label[for="${ncm.id}"]`)), "NCM");
  assert.equal(element.querySelectorAll("select").length, 0, "lista fechada sem seletor nativo");
  await input(ncm, "2202.10.0");
  assert.deepEqual(casa.registrados, [["custo:fiscal:p18", "cardapio.casa.custo.fiscal.rascunho"]]);
  await click(botaoCom(element, "Salvar codigos"));
  await flush();
  assert.equal(casa.chamadas[0][0], "gravarCodigos");
  assert.equal(casa.chamadas[0][1].ncm, "2202.10.0", "o corpo leva o digitado (o servidor normaliza)");
  assert.equal(casa.chamadas[0][1].cfop, null, "o vazio continua herdando");
  assert.match(textoDe(element), /O NCM tem 8 numeros\./, "a recusa no campo");
  assert.match(textoDe(element), /Confira os codigos marcados\./);
  assert.ok(botaoCom(element, "Tentar de novo") === null, "a recusa campo a campo se resolve no campo");
  assert.equal(ncm.getAttribute("aria-invalid"), "true");
  await input(ncm, "2202.10.00");
  assert.ok(!/O NCM tem 8 numeros/.test(textoDe(element)), "mudar o campo tira a marca dele");
  await click(botaoCom(element, "Salvar codigos"));
  await flush();
  assert.match(textoDe(element), /Codigos salvos: valem so para este produto\./, "a frase sai da acao do servidor");
  assert.deepEqual(casa.registrados, []);
});

test("os codigos: Voltar a herdar tudo pergunta no lugar, com o foco em Manter; confirmar volta a herdar", async (t2) => {
  casa = novaCasa();
  const proprios = { ncm: "22021000", cfop: null, csosn: null, cstIcms: null, cest: null, origin: null, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: null, source: "MANUAL" };
  casa.fiscal = {
    data: detalheFiscal({ own: proprios, effective: { ...CODIGOS_DA_CATEGORIA, ncm: "22021000", gtin: null }, inherited: ["cfop", "csosn", "origin", "unit"] }),
    isError: false,
    refetch: async () => undefined,
  };
  casa.herdar = async () => ({ ok: true, valor: { ...detalheFiscal(), action: "CLEAR" } });
  const { element } = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  assert.match(textoDe(element), /So neste produto: NCM 2202\.10\.00/);
  /* O herdado (quatro codigos) e o proprio (um) tem tamanhos diferentes: a regua de simetria nao compara um com o outro. */
  const listas = [...element.querySelectorAll(".cda-cus-codigos")];
  assert.equal(listas.length, 2, "o herdado e o proprio");
  assert.ok(
    listas.every((lista) => lista.getAttribute("data-simetria") === "propria"),
    "cada lista com a altura dela (data-simetria propria; os chips de dentro seguem conferidos)",
  );
  await click(botaoCom(element, "Voltar a herdar tudo"));
  assert.match(textoDe(element), /Voltar a herdar tudo\? Os codigos so deste produto saem; valem os de Pizzas Tradicionais\./);
  const manter = botaoCom(element, "Manter os codigos");
  assert.ok(manter && element.ownerDocument.activeElement === manter, "o foco nasce em Manter");
  await click(botaoCom(element, "Sim, voltar a herdar"));
  await flush();
  assert.deepEqual(casa.chamadas, [["herdar"]]);
  assert.match(textoDe(element), /Volta a herdar de Pizzas Tradicionais\./);
  assert.deepEqual(casa.gravacao.falhas, [], "passou de primeira: nada no selo");
});

test("Voltar a herdar tudo recusado: a recusa no lugar acende o selo (custo:fiscal:ID); o Tentar de novo da saida refaz o mesmo envio e, passando, a falha sai", async (t2) => {
  casa = novaCasa();
  const proprios = { ncm: "22021000", cfop: null, csosn: null, cstIcms: null, cest: null, origin: null, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: null, source: "MANUAL" };
  casa.fiscal = {
    data: detalheFiscal({ own: proprios, effective: { ...CODIGOS_DA_CATEGORIA, ncm: "22021000", gtin: null }, inherited: ["cfop", "csosn", "origin", "unit"] }),
    isError: false,
    refetch: async () => undefined,
  };
  const respostas = [{ ok: false, erro: new ApiError("rede", 0, null) }, { ok: true, valor: { ...detalheFiscal(), action: "CLEAR" } }];
  casa.herdar = async () => respostas.shift();
  const { element } = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  await click(botaoCom(element, "Voltar a herdar tudo"));
  await click(botaoCom(element, "Sim, voltar a herdar"));
  await flush();
  assert.match(textoDe(element), /Os codigos nao foram salvos: sem rede Tentar de novo/, "a recusa no lugar, com Tentar de novo");
  assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"], "e nas falhas da casa, pela chave do contrato");
  assert.equal(seloDe(casa), "bad", "o selo diz Nao foi salvo, nunca Tudo salvo ao lado da recusa");
  assert.deepEqual(nomesDaSaida(casa), ["X-Frangao"], "a pergunta de saida diz o produto");

  /* O "Tentar de novo" da pergunta de saida: o mesmo envio (o DELETE de voltar a herdar). */
  await tentarDaSaida(casa);
  assert.deepEqual(casa.chamadas, [["herdar"], ["herdar"]], "o Tentar de novo da saida refaz o mesmo envio");
  assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
  assert.equal(seloDe(casa), "ok");
  assert.match(textoDe(element), /Volta a herdar de Pizzas Tradicionais\./, "e o lugar diz o resultado");

  /* Recusada pela permissao: sem Tentar de novo no lugar, mas a recusa a vista segue no selo. */
  respostas.push({ ok: false, erro: new ApiError("proibido", 403, null) });
  await click(botaoCom(element, "Voltar a herdar tudo"));
  await click(botaoCom(element, "Sim, voltar a herdar"));
  await flush();
  assert.match(textoDe(element), /Os codigos nao foram salvos: Seu perfil nao pode mudar isto\./);
  assert.ok(botaoCom(element, "Tentar de novo") === null, "repetir a mesma recusa nao ajuda");
  assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"]);
  /* A pessoa vai mudar os codigos ela mesma: os codigos lidos saem da tela e a falha sai com eles. */
  await click(botaoCom(element, "Mudar so neste"));
  assert.deepEqual(casa.gravacao.falhas, [], "a recusa saiu da tela: sai do selo");
});

test("Voltar a herdar tudo recusado e a largura que troca a arvore: a recusa volta ao lugar e ao selo, e a saida tenta o mesmo envio; Mudar so neste a tira; outra visita comeca limpa", async () => {
  casa = novaCasa();
  const proprios = { ncm: "22021000", cfop: null, csosn: null, cstIcms: null, cest: null, origin: null, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: null, source: "MANUAL" };
  casa.fiscal = {
    data: detalheFiscal({ own: proprios, effective: { ...CODIGOS_DA_CATEGORIA, ncm: "22021000", gtin: null }, inherited: ["cfop", "csosn", "origin", "unit"] }),
    isError: false,
    refetch: async () => undefined,
  };
  const semRede = () => ({ ok: false, erro: new ApiError("rede", 0, null) });
  const respostas = [semRede(), { ok: true, valor: { ...detalheFiscal(), action: "CLEAR" } }];
  casa.herdar = async () => respostas.shift();
  const props = { Componente: CodigosFiscais, produto: produto(), aVista: true };
  const recusar = async (raiz) => {
    await click(botaoCom(raiz, "Voltar a herdar tudo"));
    await click(botaoCom(raiz, "Sim, voltar a herdar"));
    await flush();
  };
  const recusada = /Os codigos nao foram salvos: sem rede Tentar de novo/;
  const tela = await mount(NaLargura, { ...props, celular: false });
  try {
    await recusar(tela.element);
    assert.match(textoDe(tela.element), recusada);
    assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"]);

    /* Cruzar 767: o bloco desmonta e monta na outra arvore, no mesmo commit, na mesma visita. */
    await tela.render({ ...props, celular: true });
    assert.ok(tela.element.querySelector("section .cda-cus-fiscal"), "a outra arvore");
    assert.match(textoDe(tela.element), recusada, "a recusa volta ao lugar, com Tentar de novo");
    assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"], "e ao selo: nunca Tudo salvo depois da falha");
    assert.equal(seloDe(casa), "bad");
    assert.deepEqual(nomesDaSaida(casa), ["X-Frangao"], "a pergunta de saida diz o produto");
    await tentarDaSaida(casa);
    assert.deepEqual(casa.chamadas, [["herdar"], ["herdar"]], "o Tentar de novo da saida refaz o mesmo envio");
    assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
    assert.equal(casa.camposGuardados.has("custo:herdar-recusado:p18"), false, "e a recusa sai da casa");
    await tela.render({ ...props, celular: false });
    assert.ok(!/nao foram salvos/.test(textoDe(tela.element)), "de volta, sem a recusa que ja passou");
    assert.deepEqual(casa.gravacao.falhas, []);

    /* Recusada de novo, "Mudar so neste": a pessoa vai mudar ela mesma; a recusa sai e nao volta com o Cancelar. */
    respostas.push(semRede());
    await recusar(tela.element);
    assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"]);
    await click(botaoCom(tela.element, "Mudar so neste"));
    assert.deepEqual(casa.gravacao.falhas, []);
    assert.equal(casa.camposGuardados.has("custo:herdar-recusado:p18"), false, "Mudar so neste tira a recusa da casa");
    await click(botaoCom(tela.element, "Cancelar"));
    assert.ok(botaoCom(tela.element, "Mudar so neste"), "de volta aos codigos lidos");
    assert.ok(!/nao foram salvos/.test(textoDe(tela.element)), "sem a recusa de antes");
    assert.deepEqual(casa.gravacao.falhas, []);

    /* Recusada de novo e saiu do produto (o bloco desmonta): a falha sai com ele. */
    respostas.push(semRede());
    await recusar(tela.element);
    assert.deepEqual(casa.gravacao.falhas, ["custo:fiscal:p18"]);
  } finally {
    await tela.unmount();
  }
  assert.deepEqual(casa.gravacao.falhas, [], "saiu do produto: a falha sai com os codigos lidos");
  /* Voltou ao produto: outra visita. A recusa de antes nao volta, nem ao selo. */
  casa.coluna = { visita: 2 };
  const outra = await mount(CodigosFiscais, { produto: produto(), aVista: true });
  try {
    assert.ok(botaoCom(outra.element, "Voltar a herdar tudo"), "os codigos lidos");
    assert.ok(!/nao foram salvos/.test(textoDe(outra.element)), "outra visita comeca limpa");
    assert.deepEqual(casa.gravacao.falhas, []);
    assert.equal(casa.camposGuardados.has("custo:herdar-recusado:p18"), false, "e a recusa velha sai da casa");
  } finally {
    await outra.unmount();
  }
});

test("os codigos: cada campo so aponta para a ajuda ou o erro que esta na tela; a lista fechada tambem", async (t2) => {
  casa = novaCasa();
  const recusa = new ApiError("recusa", 400, { code: "FISCAL_CODES_INVALID", fields: [{ field: "csosn", reason: "CSOSN_UNKNOWN" }] });
  casa.gravarCodigos = async () => ({ ok: false, erro: recusa });
  const { element } = await montar(t2, CodigosFiscais, { produto: produto(), aVista: true });
  await click(botaoCom(element, "Mudar so neste"));
  await click(botaoCom(element, "Aliquotas e impostos"));
  const documento = element.ownerDocument;
  const pelaEtiqueta = (rotulo) => {
    const etiqueta = [...element.querySelectorAll("label")].find((no) => textoDe(no) === rotulo);
    return etiqueta ? documento.getElementById(etiqueta.htmlFor) : null;
  };
  /* Toda referencia aponta para o que existe (a aliquota sem herdado nao tem ajuda nem erro embaixo). */
  const soltas = () =>
    [...element.querySelectorAll("[aria-describedby]")].flatMap((no) =>
      no
        .getAttribute("aria-describedby")
        .split(/\s+/)
        .filter((id) => !documento.getElementById(id)),
    );
  /* Cada controle descreve exatamente o que esta embaixo dele: a ajuda, o erro, ou nada. */
  const descompassos = () => {
    const campos = [...element.querySelectorAll(".cda-cus-campo")];
    const vistos = campos.map((campo) => {
      const controle = campo.querySelector("input, textarea, button[aria-haspopup]");
      const embaixo = campo.querySelector(".cdf-field__error[id], .cdf-field__hint[id]");
      return { campo: textoDe(campo.querySelector("label")), descreve: controle ? controle.getAttribute("aria-describedby") : "sem controle", embaixo: embaixo ? embaixo.id : null };
    });
    return { conferidos: vistos.length, fora: vistos.filter((visto) => visto.descreve !== visto.embaixo).map((visto) => visto.campo) };
  };
  const antes = descompassos();
  assert.ok(antes.conferidos >= 20, `os campos do regime e das aliquotas foram conferidos (${antes.conferidos})`);
  assert.deepEqual(antes.fora, [], "cada campo descreve so o que esta embaixo dele");
  assert.deepEqual(soltas(), [], "nenhum campo aponta para o que nao esta na tela");
  const icms = pelaEtiqueta("Aliquota do ICMS (%)");
  assert.ok(icms, "a aliquota do ICMS");
  assert.equal(icms.getAttribute("aria-describedby"), null, "sem ajuda nem erro, nada a descrever");
  const csosn = pelaEtiqueta("CSOSN");
  assert.ok(csosn && csosn.tagName === "BUTTON", "o CSOSN e lista fechada");
  assert.equal(textoDe(documento.getElementById(csosn.getAttribute("aria-describedby"))), "Simples Nacional", "a lista fechada leva a ajuda dela");

  /* A costura i: o botao de lista fechada se nomeia pelo rotulo e pelo proprio texto ("ID-rotulo ID"), e o
     leitor de tela ouve o valor ("CSOSN, Herda: 102"), nao so o nome do campo. */
  const listas = [...element.querySelectorAll(".cda-cus-campo button[aria-haspopup]")];
  assert.ok(listas.length >= 3, `as listas fechadas do regime e das aliquotas (${listas.length})`);
  for (const botao of listas) {
    const rotulo = [...element.querySelectorAll("label")].find((no) => no.htmlFor === botao.id) ?? null;
    assert.ok(rotulo, "a lista fechada tem rotulo");
    const ids = (botao.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    assert.deepEqual(ids, [rotulo.id, botao.id], `${textoDe(rotulo)}: nomeado pelo rotulo e pelo proprio texto`);
    assert.ok(
      ids.every((id) => documento.getElementById(id) !== null),
      "todo id do nome existe",
    );
    assert.equal(ids.map((id) => textoDe(documento.getElementById(id))).join(" "), `${textoDe(rotulo)} ${textoDe(botao)}`);
  }
  assert.equal(
    (csosn.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => textoDe(documento.getElementById(id)))
      .join(" "),
    "CSOSN Herda: 102",
    "o nome que o leitor ouve leva o valor",
  );

  /* A recusa do servidor no CSOSN: o botao passa a apontar para o erro e se diz invalido. */
  await click(botaoCom(element, "Salvar codigos"));
  await flush();
  assert.deepEqual(descompassos().fora, [], "com a recusa, o campo recusado descreve o erro");
  assert.deepEqual(soltas(), []);
  assert.equal(textoDe(documento.getElementById(csosn.getAttribute("aria-describedby"))), "CSOSN fora da tabela.");
  assert.equal(csosn.getAttribute("aria-invalid"), "true");
});

test("codigo (SKU) e custo gravam pela acao de sempre; com a ficha, o custo e leitura com a margem", async (t2) => {
  casa = novaCasa();
  const { element } = await montar(t2, CodigoECusto, { produto: produto() });
  const codigo = element.querySelector('[data-campo="custo.codigo:p18"]');
  assert.ok(codigo, "o campo do codigo");
  await focar(codigo);
  await input(codigo, " XF-01 ");
  await sair(codigo);
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p18", "sku", { sku: "XF-01" }, "cardapio.casa.custo.historico.codigo"]]);
  casa.chamadas.length = 0;
  const custo = element.querySelector('[data-campo="custo.custo:p18"]');
  await focar(custo);
  await input(custo, "12,50");
  await sair(custo);
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p18", "cost", { costCents: 1250 }, "cardapio.casa.custo.historico.custo"]]);

  const daFicha = await montar(t2, CodigoECusto, { produto: produto({ costSource: "RECIPE", effectiveCostCents: 1128 }) });
  assert.match(textoDe(daFicha.element), /Custo Custo da ficha tecnica: R\$ 11,28\. Margem de R\$ 23,62 por venda \(68 %\)\.$/);
  assert.ok(daFicha.element.querySelector('[data-campo="custo.custo:p18"]') === null, "a ficha vence o digitado: sem campo");

  casa.pode = { ...casa.pode, editar: false };
  const lido = await montar(t2, CodigoECusto, { produto: produto({ sku: "XF-01", costCents: 900 }) });
  assert.equal(textoDe(lido.element), "Codigo (SKU) XF-01 Custo R$ 9,00 Margem de R$ 25,90 por venda (74 %).");
  assert.ok(lido.element.querySelector("input, textarea") === null, "sem product.manage os campos viram texto");
});

test("Copiar da original so na copia desta visita, com a frase de cada parte", async (t2) => {
  casa = novaCasa();
  const nada = await montar(t2, CopiarDaOriginal, { produto: produto() });
  assert.equal(textoDe(nada.element), "", "fora da copia, nada");

  casa.copias.set("p18", { origem: "p17", semCodigo: false, incompleta: false });
  casa.copiar = async () => ({ ficha: { tipo: "copiou", itens: 4 }, codigos: { tipo: "sem" } });
  const { element } = await montar(t2, CopiarDaOriginal, { produto: produto() });
  assert.equal(textoDe(element), "A copia nao leva ficha tecnica nem codigos fiscais. - Copiar da original >");
  await click(botaoCom(element, "Copiar da original"));
  await flush();
  assert.deepEqual(casa.chamadas, [["copiar", { ficha: true, codigos: true }]]);
  assert.equal(
    textoDe(element),
    "A copia nao leva ficha tecnica nem codigos fiscais. Copiou a ficha tecnica: 4 insumos. A original herda os codigos da categoria, como a copia.",
  );

  /* So com a ficha a mao (sem configuracoes): pede so a ficha; a recusa de permissao nao repete. */
  casa = novaCasa();
  casa.pode = { ...casa.pode, verConfig: false, editarConfig: false };
  casa.copias.set("p18", { origem: "p17", semCodigo: false, incompleta: false });
  casa.copiar = async () => ({ ficha: { tipo: "falhou", erro: new ApiError("proibido", 403, null) }, codigos: null });
  const soFicha = await montar(t2, CopiarDaOriginal, { produto: produto() });
  await click(botaoCom(soFicha.element, "Copiar da original"));
  await flush();
  assert.deepEqual(casa.chamadas, [["copiar", { ficha: true, codigos: false }]]);
  assert.match(textoDe(soFicha.element), /A ficha nao veio: Seu perfil nao pode mudar isto\.$/);
  assert.ok(botaoCom(soFicha.element, "Tentar de novo") === null);
  assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"], "sem Tentar de novo no lugar, a recusa a vista segue no selo");
});

test("Copiar da original recusado: a recusa entra no selo (custo:copia:ID); o Tentar de novo da saida refaz so a parte recusada e, passando, a falha sai; sair do produto solta", async () => {
  casa = novaCasa();
  casa.copias.set("p18", { origem: "p17", semCodigo: false, incompleta: false });
  const semRede = () => ({ tipo: "falhou", erro: new ApiError("rede", 0, null) });
  const respostas = [
    { ficha: { tipo: "copiou", itens: 4 }, codigos: semRede() },
    { ficha: null, codigos: semRede() },
    { ficha: null, codigos: { tipo: "copiou", itens: 0 } },
  ];
  casa.copiar = async () => respostas.shift();
  const montagem = await mount(CopiarDaOriginal, { produto: produto() });
  await click(botaoCom(montagem.element, "Copiar da original"));
  await flush();
  assert.match(textoDe(montagem.element), /Copiou a ficha tecnica: 4 insumos\. Os codigos nao vieram: sem rede Tentar de novo$/);
  assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"], "a parte recusada entra nas falhas da casa, pela chave do contrato");
  assert.equal(seloDe(casa), "bad");
  assert.deepEqual(nomesDaSaida(casa), ["X-Frangao"], "a pergunta de saida diz o produto");

  /* O "Tentar de novo" da linha, recusado de novo: a falha continua (trocada pela nova). */
  await click(botaoCom(montagem.element, "Tentar de novo"));
  await flush();
  assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"]);

  /* O "Tentar de novo" da pergunta de saida: o mesmo envio do da linha, so da parte recusada. */
  await tentarDaSaida(casa);
  assert.deepEqual(
    casa.chamadas,
    [
      ["copiar", { ficha: true, codigos: true }],
      ["copiar", { ficha: false, codigos: true }],
      ["copiar", { ficha: false, codigos: true }],
    ],
    "a saida refaz o envio da parte recusada, como o Tentar de novo da linha",
  );
  assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
  assert.equal(seloDe(casa), "ok");
  assert.match(textoDe(montagem.element), /Copiou a ficha tecnica: 4 insumos\. Copiou os codigos fiscais da original\.$/);
  await montagem.unmount();

  /* As duas partes recusadas: uma falha so; a saida tenta as duas; sair do produto solta. */
  casa = novaCasa();
  casa.copias.set("p18", { origem: "p17", semCodigo: false, incompleta: false });
  casa.copiar = async (partes) => ({ ficha: partes.ficha ? semRede() : null, codigos: partes.codigos ? semRede() : null });
  const outra = await mount(CopiarDaOriginal, { produto: produto() });
  await click(botaoCom(outra.element, "Copiar da original"));
  await flush();
  assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"]);
  await tentarDaSaida(casa);
  assert.deepEqual(casa.chamadas.at(-1), ["copiar", { ficha: true, codigos: true }], "a saida refaz as duas");
  assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"], "recusadas de novo: seguem no selo");
  await outra.unmount();
  assert.deepEqual(casa.gravacao.falhas, [], "saiu do produto: a nota desmonta e a falha sai com ela");
});

test("Copiar da original recusado e a largura que troca a arvore: a frase de cada parte e o selo voltam, e a saida refaz so a recusada; outra visita comeca do zero", async () => {
  casa = novaCasa();
  casa.copias.set("p18", { origem: "p17", semCodigo: false, incompleta: false });
  const respostas = [
    { ficha: { tipo: "copiou", itens: 4 }, codigos: { tipo: "falhou", erro: new ApiError("rede", 0, null) } },
    { ficha: null, codigos: { tipo: "copiou", itens: 0 } },
  ];
  casa.copiar = async () => respostas.shift();
  const props = { Componente: CopiarDaOriginal, produto: produto() };
  const recusada = /Copiou a ficha tecnica: 4 insumos\. Os codigos nao vieram: sem rede Tentar de novo$/;
  const passou = /Copiou a ficha tecnica: 4 insumos\. Copiou os codigos fiscais da original\.$/;
  const tela = await mount(NaLargura, { ...props, celular: false });
  try {
    await click(botaoCom(tela.element, "Copiar da original"));
    await flush();
    assert.match(textoDe(tela.element), recusada);
    assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"]);

    /* Cruzar 767: a nota desmonta e monta na outra arvore, no mesmo commit, na mesma visita. */
    await tela.render({ ...props, celular: true });
    assert.ok(tela.element.querySelector("section .cda-cus-copia"), "a outra arvore");
    assert.match(textoDe(tela.element), recusada, "a frase de cada parte volta, com o Tentar de novo da recusada");
    assert.ok(botaoCom(tela.element, "Copiar da original") === null, "e sem o ir de novo: a copia ja foi pedida");
    assert.deepEqual(casa.gravacao.falhas, ["custo:copia:p18"], "o selo segue com a parte recusada");
    assert.equal(seloDe(casa), "bad");
    assert.deepEqual(nomesDaSaida(casa), ["X-Frangao"]);
    await tentarDaSaida(casa);
    assert.deepEqual(casa.chamadas.at(-1), ["copiar", { ficha: false, codigos: true }], "a saida refaz so a parte recusada");
    assert.deepEqual(casa.gravacao.falhas, [], "passou: a falha sai");
    assert.match(textoDe(tela.element), passou);
    await tela.render({ ...props, celular: false });
    assert.match(textoDe(tela.element), passou, "o resultado desta visita continua a vista");
    assert.deepEqual(casa.gravacao.falhas, [], "sem parte recusada, nada no selo");
  } finally {
    await tela.unmount();
  }
  /* Saiu do produto e voltou: outra visita. A nota comeca do zero. */
  casa.coluna = { visita: 2 };
  const outra = await mount(CopiarDaOriginal, { produto: produto() });
  try {
    assert.equal(textoDe(outra.element), "A copia nao leva ficha tecnica nem codigos fiscais. - Copiar da original >");
    assert.deepEqual(casa.gravacao.falhas, []);
    assert.equal(casa.camposGuardados.has("custo:copia:p18"), false, "o resultado de antes sai da casa");
  } finally {
    await outra.unmount();
  }
});

test("Copiar da original: um trabalho so pela casa (as leituras inclusas); a troca de login no meio da leitura nao deixa gravar na copia", async (t2) => {
  casa = novaCasa();
  let troca = false;
  let trocarNaLeitura = true;
  const gravados = [];
  const lidas = [];
  const PROPRIOS = { ncm: "22021000", cfop: null, csosn: null, cstIcms: null, cest: null, origin: null, unit: null, cClassTrib: null, cstIbsCbs: null, gtin: null, source: "MANUAL" };
  /* Cada leitura da original responde (e diz se o selo ja estava aceso); no caminho dela, a troca de login comeca. */
  const lida = (qual, valor) => {
    lidas.push([qual, casa.dentro > 0]);
    if (trocarNaLeitura) troca = true;
    return valor;
  };
  const fiscalDeVerdade = loadComponent("lib/fiscal-api.ts", { "./api": apiFalsa });
  const sessaoDeVerdade = loadComponent("lib/authorization-session.ts");
  const usoReal = loadComponent(`${PASTA}use-custo.ts`, {
    "@tanstack/react-query": {
      useQuery: () => ({ data: undefined }),
      useInfiniteQuery: () => ({ data: undefined }),
      useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: async () => undefined, fetchQuery: async () => undefined }),
    },
    "react-i18next": i18nFalso,
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
    "../../../../../lib/api": {
      ...apiFalsa,
      api: {
        /* A ficha pelo cliente de lib/api.ts (o contrato de rotas confere o caminho), nunca por apiFetch cru. */
        productRecipe: async (_token, id) => lida("ficha", id === "p17" ? receita([[MUSSARELA, 0.08], [PAO, 1]]) : null),
        updateProductRecipe: async (_token, id, corpo) => {
          gravados.push(["ficha", id, corpo.items.length, casa.dentro > 0]);
          assert.ok(casa.dentro > 0, "o PUT da ficha copiada saiu dentro de acompanhar");
          return receita(corpo.items.map((item) => [item.ingredientId === PAO.id ? PAO : MUSSARELA, item.quantity]));
        },
      },
    },
    "../../../../../lib/api-error": erroDaApi,
    "../../../../../lib/authorization-session": { ...sessaoDeVerdade, authenticationTransitionPending: () => troca },
    "../../../../../lib/fiscal-api": {
      ...fiscalDeVerdade,
      readProductFiscalCodes: async () => lida("codigos", detalheFiscal({ productId: "p17", own: PROPRIOS })),
      putProductFiscalCodes: async (_token, id) => {
        gravados.push(["codigos", id, casa.dentro > 0]);
        assert.ok(casa.dentro > 0, "o PUT dos codigos copiados saiu dentro de acompanhar");
        return { ...detalheFiscal({ own: PROPRIOS }), action: "CREATE" };
      },
    },
    "../../casa-contexto": contextoFalso,
    "../../../../../ui/formatters": formatadores,
  });
  let copiar = null;
  const Sonda = () => {
    copiar = usoReal.useCopiarDaOriginal("p18", "p17");
    return null;
  };
  await montar(t2, Sonda, {});
  const naTroca = await copiar({ ficha: true, codigos: true });
  assert.deepEqual(gravados, [], "a troca comecou durante a leitura: nada grava na copia");
  assert.deepEqual(
    lidas,
    [
      ["ficha", true],
      ["codigos", true],
    ],
    "as duas leituras da original ja correm com o selo aceso (a saida espera o trabalho inteiro)",
  );
  assert.equal(casa.acompanhados, 1, "o trabalho inteiro passa uma vez pela casa");
  assert.equal(casa.dentro, 0, "e o selo apaga no fim");
  assert.ok(naTroca.ficha?.tipo === "falhou" && naTroca.ficha.erro instanceof usoReal.TrocaDeLogin, "a ficha diz que a conta esta sendo confirmada");
  assert.ok(naTroca.codigos?.tipo === "falhou" && naTroca.codigos.erro instanceof usoReal.TrocaDeLogin, "os codigos tambem");
  assert.ok(usoReal.podeRepetir(naTroca.ficha.erro), "depois da troca, Tentar de novo vale");

  /* Com a troca ja em curso no toque, nada comeca (nem acende o Salvando). */
  troca = true;
  trocarNaLeitura = false;
  const parada = await copiar({ ficha: true, codigos: true });
  assert.equal(casa.acompanhados, 1, "a troca ja em curso nao acende o Salvando");
  assert.ok(parada.ficha?.erro instanceof usoReal.TrocaDeLogin && parada.codigos?.erro instanceof usoReal.TrocaDeLogin);

  /* Sem troca, a mesma copia grava as duas partes numa passagem so pela casa, e cada frase sai do que o servidor guardou. */
  troca = false;
  lidas.length = 0;
  const feita = await copiar({ ficha: true, codigos: true });
  assert.deepEqual(gravados, [
    ["ficha", "p18", 2, true],
    ["codigos", "p18", true],
  ]);
  assert.deepEqual(lidas, [
    ["ficha", true],
    ["codigos", true],
  ]);
  assert.equal(casa.acompanhados, 2, "uma passagem por copia: entre a ficha e os codigos o selo nao volta a Tudo salvo");
  assert.deepEqual([feita.ficha, feita.codigos], [{ tipo: "copiou", itens: 2 }, { tipo: "copiou", itens: 0 }]);
});

test("o foco volta ao campo do bloco que remonta (a largura), e so no mesmo produto", async () => {
  const fiscalDeVerdade = loadComponent("lib/fiscal-api.ts", { "./api": apiFalsa });
  const sessaoDeVerdade = loadComponent("lib/authorization-session.ts");
  const usoReal = loadComponent(`${PASTA}use-custo.ts`, {
    "@tanstack/react-query": { useQuery: () => ({ data: undefined }), useInfiniteQuery: () => ({ data: undefined }), useQueryClient: () => ({}) },
    "react-i18next": i18nFalso,
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
    "../../../../../lib/api": apiFalsa,
    "../../../../../lib/api-error": erroDaApi,
    "../../../../../lib/authorization-session": sessaoDeVerdade,
    "../../../../../lib/fiscal-api": fiscalDeVerdade,
    "../../casa-contexto": contextoFalso,
    "../../../../../ui/formatters": formatadores,
  });
  const h = React.createElement;
  function Bloco({ produtoId }) {
    const raiz = React.useRef(null);
    usoReal.useFocoQueSobrevive(raiz, produtoId);
    return h("div", { ref: raiz }, h("input", { "data-campo": "custo.ficha:ins-mussarela", defaultValue: "150" }), h("input", { "data-campo": "custo.instrucoes:" + produtoId }));
  }
  const campo = (raiz) => raiz.querySelector('[data-campo="custo.ficha:ins-mussarela"]');
  const antes = await mount(Bloco, { produtoId: "p18" });
  await act(async () => {
    campo(antes.element).focus();
    campo(antes.element).setSelectionRange(1, 2);
  });
  await antes.unmount();
  const depois = await mount(Bloco, { produtoId: "p18" });
  assert.ok(document.activeElement === campo(depois.element), "o campo que tinha o foco o recebe de volta");
  assert.deepEqual([campo(depois.element).selectionStart, campo(depois.element).selectionEnd], [1, 2], "com a selecao");

  /* Saiu do produto com o foco no campo e abriu outro: o foco nao pula para o bloco do outro. */
  await depois.unmount();
  const outro = await mount(Bloco, { produtoId: "p19" });
  assert.ok(document.activeElement !== campo(outro.element), "outro produto nao pega o foco");
  await outro.unmount();
});

/* ------------------- a gravacao por fora das acoes da casa ------------------- */

test("a gravacao do bloco passa pela casa, nunca na troca de login, e repete com a mesma chave", async (t2) => {
  casa = novaCasa();
  let troca = false;
  const chaves = [];
  /* Cada envio dos codigos (o PUT e o DELETE de voltar a herdar) diz se saiu dentro de acompanhar. */
  const dentro = [];
  const falhas = [new ApiError("tempo", 0, null, "timeout", "timeout"), new ApiError("recusa", 400, { code: "FISCAL_CODES_INVALID", fields: [] })];
  const fiscalDeVerdade = loadComponent("lib/fiscal-api.ts", { "./api": apiFalsa });
  const sessaoDeVerdade = loadComponent("lib/authorization-session.ts");
  const usoReal = loadComponent(`${PASTA}use-custo.ts`, {
    "@tanstack/react-query": {
      useQuery: () => ({ data: undefined }),
      useInfiniteQuery: () => ({ data: undefined }),
      useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: async () => undefined, fetchQuery: async () => undefined }),
    },
    "react-i18next": i18nFalso,
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
    "../../../../../lib/api": apiFalsa,
    "../../../../../lib/api-error": erroDaApi,
    "../../../../../lib/authorization-session": { ...sessaoDeVerdade, authenticationTransitionPending: () => troca },
    "../../../../../lib/fiscal-api": {
      ...fiscalDeVerdade,
      putProductFiscalCodes: async (_token, _id, _corpo, chave) => {
        chaves.push(chave);
        dentro.push(casa.dentro > 0);
        assert.ok(casa.dentro > 0, "o PUT dos codigos saiu dentro de acompanhar");
        const falha = falhas.shift();
        if (falha) throw falha;
        return { ...detalheFiscal(), action: "UPDATE" };
      },
      clearProductFiscalCodes: async () => {
        dentro.push(casa.dentro > 0);
        assert.ok(casa.dentro > 0, "o DELETE de voltar a herdar saiu dentro de acompanhar");
        return { ...detalheFiscal(), action: "CLEAR" };
      },
    },
    "../../casa-contexto": contextoFalso,
    "../../../../../ui/formatters": formatadores,
  });
  let gravador = null;
  const Sonda = () => {
    gravador = usoReal.useGravadorDosCodigos("p18");
    return null;
  };
  await montar(t2, Sonda, {});
  troca = true;
  const naTroca = await gravador.gravar({ ncm: "22021000" });
  assert.equal(naTroca.ok, false);
  assert.ok(naTroca.erro instanceof usoReal.TrocaDeLogin, "na troca de login nada sai");
  assert.equal(casa.acompanhados, 0);
  assert.equal(chaves.length, 0);
  troca = false;
  const primeira = await gravador.gravar({ ncm: "22021000" });
  const segunda = await gravador.gravar({ ncm: "22021000" });
  const terceira = await gravador.gravar({ ncm: "22021000" });
  assert.deepEqual([primeira.ok, segunda.ok, terceira.ok], [false, false, true]);
  assert.equal(casa.acompanhados, 3, "cada envio passa por acompanhar (o selo e a saida esperam)");
  assert.equal(chaves.length, 3);
  assert.ok(chaves[0] === chaves[1], "depois do tempo esgotado (sem codigo), a mesma chave");
  assert.ok(chaves[1] !== chaves[2], "a recusa nomeada fecha o gesto: a chave seguinte e nova");
  /* "Voltar a herdar tudo" (o DELETE) pelo mesmo caminho. */
  const herdou = await gravador.herdar();
  assert.equal(herdou.ok, true, "voltou a herdar (o assert de dentro do DELETE nao caiu)");
  assert.equal(casa.acompanhados, 4);
  assert.deepEqual(dentro, [true, true, true, true], "o PUT e o DELETE sairam dentro de acompanhar");
  assert.equal(casa.dentro, 0);

  /* "Tentar de novo" so quando repetir pode dar certo. */
  const { podeRepetir, TrocaDeLogin } = usoReal;
  assert.deepEqual(
    [
      podeRepetir(new ApiError("rede", 0, null)),
      podeRepetir(new ApiError("tempo", 0, null, "timeout", "timeout")),
      podeRepetir(new ApiError("fora", 503, null)),
      podeRepetir(new ApiError("pendente", 409, { code: "IDEMPOTENCY_COMMAND_PENDING" })),
      podeRepetir(new TrocaDeLogin()),
      podeRepetir(new ApiError("proibido", 403, null)),
      podeRepetir(new ApiError("recusa", 400, { code: "FISCAL_CODES_INVALID" })),
      podeRepetir(new ApiError("sessao", 401, null)),
    ],
    [true, true, true, true, true, false, false, false],
  );
});

test("o PUT da ficha pelo gravador de verdade (useGravadorDaFicha) sai dentro de acompanhar; ler a de agora nao acende o Salvando; na troca de login nada sai", async (t2) => {
  casa = novaCasa();
  let troca = false;
  /* Cada PUT da ficha diz se saiu dentro de acompanhar (o produto, quantos insumos, dentro). */
  const puts = [];
  const fiscalDeVerdade = loadComponent("lib/fiscal-api.ts", { "./api": apiFalsa });
  const sessaoDeVerdade = loadComponent("lib/authorization-session.ts");
  const usoReal = loadComponent(`${PASTA}use-custo.ts`, {
    "@tanstack/react-query": {
      useQuery: () => ({ data: undefined }),
      useInfiniteQuery: () => ({ data: undefined }),
      /* A leitura de agora passa pelo cache de sempre (fetchQuery com a mesma queryFn). */
      useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: async () => undefined, fetchQuery: async ({ queryFn }) => queryFn() }),
    },
    "react-i18next": i18nFalso,
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
    "../../../../../lib/api": {
      ...apiFalsa,
      api: {
        productRecipe: async () => receita([[MUSSARELA, 0.08]]),
        updateProductRecipe: async (_token, id, corpo) => {
          puts.push([id, corpo.items.length, casa.dentro > 0]);
          assert.ok(casa.dentro > 0, "o PUT da ficha saiu dentro de acompanhar");
          return receita(corpo.items.map((item) => [MUSSARELA, item.quantity]));
        },
      },
    },
    "../../../../../lib/api-error": erroDaApi,
    "../../../../../lib/authorization-session": { ...sessaoDeVerdade, authenticationTransitionPending: () => troca },
    "../../../../../lib/fiscal-api": fiscalDeVerdade,
    "../../casa-contexto": contextoFalso,
    "../../../../../ui/formatters": formatadores,
  });
  let gravador = null;
  const Sonda = () => {
    gravador = usoReal.useGravadorDaFicha("p18");
    return null;
  };
  await montar(t2, Sonda, {});
  const agora = await gravador.lerAgora();
  assert.equal(agora.ok, true, "a ficha de agora veio do servidor");
  assert.equal(casa.acompanhados, 0, "ler nao acende o Salvando (quem salva embrulha o trabalho inteiro)");
  const salva = await gravador.gravar({ instructions: null, items: [{ ingredientId: "ins-mussarela", quantity: 0.1 }] });
  assert.equal(salva.ok, true, "gravou (o assert de dentro do PUT nao caiu)");
  assert.deepEqual(puts, [["p18", 1, true]], "o PUT saiu dentro de acompanhar");
  assert.equal(casa.acompanhados, 1);
  assert.equal(casa.dentro, 0, "terminou: o selo apaga");
  troca = true;
  const naTroca = await gravador.gravar({ instructions: null, items: [{ ingredientId: "ins-mussarela", quantity: 0.1 }] });
  assert.ok(naTroca.ok === false && naTroca.erro instanceof usoReal.TrocaDeLogin, "na troca de login a ficha diz que a conta esta sendo confirmada");
  assert.deepEqual(puts, [["p18", 1, true]], "e nada sai");
  assert.equal(casa.acompanhados, 1);
});

test("o passo a passo (o GuidedRecipeDialog de verdade, num portal) salva a ficha por dentro de acompanhar: o selo diz Salvando e a saida espera", async (t2) => {
  casa = novaCasa();
  /* Cada PUT do cadastro guiado: o produto, os itens e se saiu dentro de acompanhar. */
  const salvos = [];
  let fechou = 0;
  const PassoAPasso = loadComponent(`${PASTA}PassoAPasso.tsx`, {
    "../../casa-contexto": contextoFalso,
    "react-i18next": i18nFalso,
    "../../../../../ui/formatters": formatadores,
    /* O texto do Estoque (unitLabel) le o i18n do app: aqui, a chave. */
    "../../../../../i18n": { ensureLocalePart: async () => undefined, t: (chave) => chave },
    "../../../../../lib/api-error": erroDaApi,
    "../../../../../lib/api": {
      ...apiFalsa,
      api: {
        ingredients: async (_token, consulta) => ({ data: [MUSSARELA], total: 1, page: consulta.page, limit: consulta.limit }),
        updateProductRecipe: async (_token, id, corpo) => {
          salvos.push([id, corpo.items, casa.dentro > 0]);
          assert.ok(casa.dentro > 0, "o salvar do passo a passo saiu dentro de acompanhar");
          return receita(corpo.items.map((item) => [MUSSARELA, item.quantity]));
        },
      },
    },
  }).default;
  /* Sem prazo de limpeza (gcTime infinito): a mutacao terminada nao arma um relogio de 5 min que seguraria o processo. */
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const vista = await mount(
    PassoAPasso,
    { aberto: true, token: "tk", produto: { id: "p18", name: "X-Frangao" }, canais: [], aoFechar: () => (fechou += 1) },
    (filho) => React.createElement(QueryClientProvider, { client: cliente }, filho),
  );
  /* Desmontado, o cliente solta o cache. */
  t2.after(async () => {
    await vista.unmount();
    cliente.clear();
  });
  const folha = document.querySelector(".cda-cus-passo-folha");
  assert.ok(folha && folha.parentElement === document.body, "o cadastro guiado mora num portal no body");
  /* "Sim, consome insumo" > o insumo > 10 g > Salvar. */
  await click(folha.querySelector(".grd__option"));
  await waitFor(() => folha.querySelector(".grd__chips .grd__add"), "os insumos chegam");
  await click(folha.querySelector(".grd__chips .grd__add"));
  await click(folha.querySelector(".grd__presets button"));
  const salvar = folha.querySelector(".grd__choices .grd__btn.is-primary");
  assert.ok(salvar && !salvar.disabled, "com a quantidade, Salvar vale");
  assert.equal(casa.acompanhados, 0, "montar a ficha nao acende o Salvando");
  await click(salvar);
  await waitFor(() => fechou === 1, "salvou e fechou");
  assert.deepEqual(salvos, [["p18", [{ ingredientId: "ins-mussarela", quantity: 0.01 }], true]], "o PUT saiu dentro de acompanhar, na unidade do insumo");
  assert.equal(casa.acompanhados, 1, "o salvar passou uma vez pela casa (trackSave)");
  assert.equal(casa.dentro, 0, "terminou: o selo apaga");
});
